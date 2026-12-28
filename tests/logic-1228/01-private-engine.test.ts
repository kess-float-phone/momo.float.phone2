import {newChar} from "../memory/helpers/memory-kit";
import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {applyVisionImagePromptLimit,sendLLMRequest,sendLLMStreamRequest,sendLLMToolStreamRequest,sendLLMToolRequest,previewPromptPayload,previewPromptRequestSnapshot,generateOfflineChatCompletion,appendEmptyGenerateGuardMessage} from "../../lib/chat-engine";
import {loadChatMessages,loadChatSessions,pushChatMessage,retractChatMessage} from "../../lib/chat-storage";
import {extractLLMContent,extractUsage,simpleLLMCall} from "../../lib/api-helpers";
import {parseProviderResponse,parseProviderStreamDelta} from "../../lib/llm-provider-adapter";
import {readLlmJson,LlmStreamBrokenError} from "../../lib/llm-stream-collect";
import {saveApiConfigs} from "../../lib/settings-storage";

const cfg=(provider="Custom")=>({provider,baseUrl:provider==="Anthropic"?"":"https://private.test/v1",apiKey:"test-fixture",defaultModel:"test",id:"api1"} as never);
const req=[{role:"user" as const,content:"早"}];
const full=(content:any,reason="stop")=>({choices:[{message:{role:"assistant",content},finish_reason:reason}],usage:{prompt_tokens:11,completion_tokens:1,total_tokens:12}});
const chunk=(content:any)=>({choices:[{delta:{content}}]});
const sse=(...items:any[])=>items.map(item=>"data: "+JSON.stringify(item)+"\n\n").join("")+"data: [DONE]\n\n";
function reply(t:TestContext,body:string){
  const calls:any[]=[];
  t.mock.method(globalThis,"fetch",async (_:string,init:any)=>{
    calls.push(JSON.parse(init.body));
    return new Response(body);
  });
  return calls;
}
test("對照 圖片上限為 0、1、2",()=>{
  const {sid}=newChar();
  for(const mediaUrl of ["a","b"])pushChatMessage({role:"user",sessionId:sid,mediaType:"image",content:"",mediaUrl});
  for(const n of [0,1,2])assert.equal(applyVisionImagePromptLimit([...loadChatMessages(sid)],n).filter(m=>m.mediaUrl).length,n);
});
test("P52 未讀就收回的圖不應吃掉唯一的圖片名額",()=>{
  const {sid}=newChar();
  for(const mediaUrl of ["a","b"])pushChatMessage({role:"user",sessionId:sid,mediaType:"image",content:"",mediaUrl});
  retractChatMessage(loadChatMessages(sid)[1].id);
  const history=loadChatMessages(sid);
  assert.ok(history[1].retractedUnseen);
  assert.equal(applyVisionImagePromptLimit([...history],1)[0].mediaUrl,"a");
});
test("P53 自己按停止不該被說成等了 500 秒",async t=>{
  const stop=new AbortController();
  t.mock.method(globalThis,"fetch",async(_:string,init:any)=>{stop.abort();init.signal.throwIfAborted()});
  await assert.rejects(sendLLMRequest(cfg(),null,req,[],undefined,{signal:stop.signal}),(error:any)=>{assert.equal(error.name,"AbortError",error.rawMessage);return true});
});
test("P54 原生工具串流和整份讀取都要套用相同的輸出規則",async t=>{
  const rules=[{rules:[{placement:[2],findRegex:"草稿",replaceString:"晚安"}]}] as never;
  const tools=[{name:"local",description:"test",parameters:{type:"object"}}];
  const bodies=[JSON.stringify(full("草稿")),sse(chunk("草稿"))];
  t.mock.method(globalThis,"fetch",async()=>new Response(bodies.shift()));
  const plain=await sendLLMToolRequest(cfg(),null,req,tools,rules);
  assert.equal(plain.content,"晚安");
  assert.equal((await sendLLMToolStreamRequest(cfg(),null,req,tools,rules)).content,plain.content);
});
test("對照 上游要求串流卻傳整份 JSON 時不能遺失長度截斷原因",async t=>{
  const calls=reply(t,JSON.stringify(full("只收到前半","length"),null,2));
  let why;
  const out=await sendLLMStreamRequest(cfg(),null,req,[],undefined,{onFinishReason:r=>{why=r}});
  assert.equal(out.content,"只收到前半");assert.equal(calls.length,1);
  assert.equal(why,"length");
});
test("P56 中途報錯後才收到 DONE 不代表回覆成功",async t=>{
  const body=sse(chunk("前半"),{error:{message:"服務中途失敗"}});
  await assert.rejects(readLlmJson(new Response(body),"openai-compatible","partial"),LlmStreamBrokenError);
  reply(t,body);
  const out=await sendLLMStreamRequest(cfg(),null,req,[],undefined,{keepPartial:true});
  assert.equal(out.content,"前半");
  assert.equal(out.interrupted,true);
});
test("P57 Gemini 兩個分開到的動作不能互相覆蓋",async t=>{
  const call=(name:string)=>({candidates:[{content:{parts:[{functionCall:{name,args:{name}}}]}}]});
  reply(t,sse(call("one"),call("two")));
  const found=await sendLLMToolStreamRequest(cfg("Google"),null,req,["one","two"].map(name=>({name,description:"test",parameters:{type:"object"}})),[]);
  assert.deepEqual(found.toolCalls.map(c=>c.name),["one","two"]);
});
test("P58 Gemini 非串流不可把標記為思考的片段送進正文",()=>{
  const data={candidates:[{content:{parts:[{type:"thinking",text:"內部標記"},{text:"晚安"}]}}]};
  assert.equal(parseProviderStreamDelta("gemini",data).content,"晚安");
  assert.equal(extractLLMContent(data),"晚安");
  assert.equal(parseProviderResponse("gemini",data).content,"晚安");
});
test("P59 分段文字回覆的內部片段不可當成一般對話",()=>{
  const data=full([{type:"reasoning",text:"內部標記"},{type:"text",text:"晚安"}]);
  assert.equal(extractLLMContent(data),"晚安");
  assert.equal(parseProviderResponse("openai-compatible",data).content,"晚安");
});
test("P60 Gemini 頂層使用量不能在兩種讀取路徑裡消失",()=>{
  const data={usageMetadata:{promptTokenCount:7,candidatesTokenCount:3,totalTokenCount:10}};
  assert.equal(parseProviderResponse("gemini",data).usage?.total_tokens,10);
  assert.equal(extractUsage(data)?.total_tokens,10);
});
test("P61 續寫判斷不能忽略收回前仍在等答覆的上一句",()=>{
  const {sid}=newChar();
  for(const content of ["明天幾點？","打錯了"])pushChatMessage({sessionId:sid,role:"user",content});
  retractChatMessage(loadChatMessages(sid)[1].id);
  const messages:any[]=[];
  appendEmptyGenerateGuardMessage(messages,{preventEmptyGenerateRambling:true} as never,loadChatMessages(sid));
  assert.equal(messages.length,0);
});
function rounds(){
  const {sid}=newChar();
  saveApiConfigs([cfg()]);
  const now=Date.now();
  for(const [i,content] of ["第一次","追問一","第二次","追問二"].entries())
    pushChatMessage({sessionId:sid,role:i%2?"assistant":"user",content,followUpIndex:i%2?1:undefined,
      createdAt:new Date(now-(4-i)*60000).toISOString()});
  return {session:loadChatSessions()[0],history:loadChatMessages(sid)};
}
test("P62 兩次對話的追問間隔不能變成負秒數",async t=>{
  reply(t,JSON.stringify(full("晚安")));
  const {session,history}=rounds();
  const out=await previewPromptPayload(session,history,{followUpCount:2,noLiveLocation:true});
  const marks=JSON.stringify(out.messages).match(/距上次回覆已過約-?\d+秒/g)??[];
  assert.ok(marks.length>0);
  assert.ok(!marks.some(s=>s.includes("-")),marks.join(","));
});
test("P63 使用者回話後，第二次追問的第一輪還要有自己的提示",async t=>{
  reply(t,JSON.stringify(full("晚安")));
  const {session,history}=rounds();
  const out=await previewPromptRequestSnapshot(session,history,{followUpCount:2,noLiveLocation:true});
  const marks=JSON.stringify(out.messages).match(/距上次回覆已過約-?\d+秒/g)??[];
  assert.ok(marks.length>0);
  assert.equal(marks.length,3);
});
test("P64 空的線下正文不應自動多花一次摘要請求",async t=>{
  const calls=reply(t,JSON.stringify(full("<content></content>")));
  const {session,history}=rounds();
  const result=await generateOfflineChatCompletion({...session,offlineSummaryRetry:true},history);
  assert.equal(calls.length,1,"沒有正文仍送了 "+calls.length+" 次，正文="+JSON.stringify(result.content));
});
test("P65 共用請求組裝要保留第二段系統指令",async t=>{
  const calls=reply(t,JSON.stringify({content:[{type:"text",text:"好"}]}));
  const out=await simpleLLMCall(cfg("Anthropic"),[{role:"system",content:"角色規則"},{role:"system",content:"另一段世界觀"},...req]);
  assert.equal(out.content,"好");
  assert.ok(JSON.stringify(calls[0]).includes("角色規則"));
  assert.ok(JSON.stringify(calls[0]).includes("另一段世界觀"));
});
test("P66 原生工具串流收到前半，上游出錯不能留下可執行動作",async t=>{
  const action={index:0,id:"test",function:{name:"stub",arguments:"{}"}};
  const body=sse({choices:[{delta:{content:"前半",tool_calls:[action]}}]},{error:{message:"中斷"}});
  reply(t,body);
  const out=await sendLLMToolStreamRequest(cfg(),null,req,[{name:"stub",description:"test",parameters:{type:"object"}}],[],undefined,{keepPartial:true});
  assert.equal(out.content,"前半");
  assert.deepEqual(out.toolCalls,[]);
});
test("對照 接收一段後連線真的中斷，標為未收完，不多發請求",async t=>{
  let calls=0;
  t.mock.method(globalThis,"fetch",async()=>{
    calls++;
    let first=true;
    return new Response(new ReadableStream({pull(c){
      if(first){first=false;c.enqueue(new TextEncoder().encode("data: "+JSON.stringify(chunk("一半"))+"\n\n"))}
      else c.error(new Error("offline"));
    }}));
  });
  const out=await sendLLMStreamRequest(cfg(),null,req,[],undefined,{keepPartial:true});
  assert.deepEqual([out.content,out.interrupted,calls],["一半",true,1]);
});
test("P55 串流文字分段格式也要讀出純正文",()=>{
  const parts=[{type:"text",text:"早"},{type:"text",text:"安"}];
  const out=parseProviderStreamDelta("openai-compatible",chunk(parts));
  assert.equal(out.content,"早安");
});
