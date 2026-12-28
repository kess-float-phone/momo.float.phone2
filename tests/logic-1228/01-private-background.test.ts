import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {loadChatMessages,loadChatSessions,pushChatMessage,saveChatSessions,getLatestCharacterStateValues} from "../../lib/chat-storage";
import {parseAndSaveResponse,requestBackgroundChatReply,cancelBackgroundGeneration} from "../../lib/follow-up-service";
import {parseAIResponse} from "../../lib/rich-message-parser";
import {recoverInterruptedGenerations} from "../../lib/generation-recovery";
import {beginGenerationJournal,flushGenerationJournals,takeRecoveredInput} from "../../lib/generation-journal";
import {isAccidentalStop,runGenerationOnce,GenerationBusyError} from "../../lib/generation-runs";
import {saveApiConfigs} from "../../lib/settings-storage";
import {retractMessage,settleTransfer} from "../../lib/chat-money";
const parse=(s:string)=>parseAIResponse(s,[],{splitLines:true});
const save=(sid:string,text:string,history=loadChatMessages(sid))=>parseAndSaveResponse(text,sid,0,1,history,{silent:true});
test("對照 0 與上限、同名狀態最後值，家庭表情不拆",()=>{
  const x=parse("[焦慮值:80][焦慮值:0][開心:101]👨‍👩‍👧");
  assert.deepEqual(x.stateValues,[{name:"焦慮值",value:0},{name:"開心",value:100}]);
  assert.equal(x.parts[0].content,"👨‍👩‍👧");
});
test("P67 純數字語音條不是角色狀態值",()=>{
  assert.equal(parse("[語音條:你好]").parts[0]?.mediaType,"audio");
  assert.equal(parse("[語音條:123]").parts[0]?.mediaType,"audio");
});
test("P68 角色說已經改了備註，背景存檔也要更新",async()=>{
  const {sid}=newChar();
  const text="[給使用者備註:小月]";
  assert.equal(parse(text).characterRemarkForUser,"小月");
  await save(sid,text);
  assert.match(loadChatMessages(sid)[0].content,/小月/);
  assert.equal(loadChatSessions()[0].characterRemarkForUser,"小月");
});
test("P69 只更新狀態的靜默追問也要保存本輪值",async()=>{
  const {sid,id}=newChar();
  const x=await save(sid,"[焦慮值:0]");
  assert.deepEqual(x.stateValues,[{name:"焦慮值",value:0}]);
  assert.equal(x.hasVisible,false);
  assert.deepEqual(getLatestCharacterStateValues(id),x.stateValues);
});
test("P70 等回覆時刪除的會話不能再寫入殘留訊息",async()=>{
  const {sid}=newChar();
  saveChatSessions([]);
  await save(sid,"回來了");
  assert.equal(loadChatSessions().length,0);
  assert.equal(loadChatMessages(sid).length,0);
});
function sendMoney(sid:string,amount:number) {
  return pushChatMessage({role:"user",sessionId:sid,content:"",mediaType:"transfer",mediaData:{status:"pending",amount}});
}
test("對照 同一則轉帳收下後重按與退回不能再生效",()=>{
  const {sid}=newChar();
  const m=sendMoney(sid,3.25);
  assert.equal(settleTransfer(m,true)?.data.status,"received");
  assert.equal(settleTransfer(m,true),null);
  assert.equal(settleTransfer(m,false),null);
});
test("P71 等待中收回最新轉帳不能自動改收更早的另一筆",async()=>{
  const {sid}=newChar();
  const first=sendMoney(sid,300);
  const latest=sendMoney(sid,1);
  const snapshot=structuredClone(loadChatMessages(sid));
  retractMessage(latest);
  await save(sid,"[接受轉帳]",snapshot);
  assert.equal(loadChatMessages(sid).find(m=>m.id===first.id)?.mediaData?.status,"pending");
});
test("P72 隱藏內心裡的邀請不應變成真正的見面邀請",()=>{
  const x=parse("晚安\n[內心]還在想要不要[邀請見面]標題=散步[/邀請見面][/內心]");
  assert.equal(x.parts[0]?.content,"晚安");
  assert.equal(x.parts.some(p=>p.mediaType==="meeting_invite"),false);
});
test("P73 引用後接 HTML 區塊時不能保留內部佔位字串",()=>{
  const code="```html\n<b>早安</b>\n```";
  assert.equal(parse(code).parts[0].content,code);
  assert.equal(parse("[引用:昨天]"+code).parts[0].content,code);
});
test("P74 AI 的無效金額不可直接存成待領的轉帳",async()=>{
  const {sid}=newChar();
  await save(sid,"[轉帳:0:零]\n[轉帳:0.001:太小]");
  assert.deepEqual(loadChatMessages(sid).filter(m=>m.mediaType==="transfer"&&m.mediaData?.status==="pending").map(m=>m.mediaData?.amount),[]);
});
test("P75 轉帳金額上限溢位不能得到無限大的待領金額",()=>{
  const x=parse("[轉帳:"+"9".repeat(400)+":大]");
  assert.equal(x.parts.some(p=>p.mediaType==="transfer"&&!Number.isFinite(p.mediaData?.amount)),false);
});
test("P76 狀態欄位數值前後空白應保留零值",()=>{
  const out=parseAIResponse("晚安[焦慮值： 0 ]",[{name:"焦慮值",value:99}]);
  assert.equal(out.stateValues[0].value,0);
});
test("對照 連點 599 與 600 毫秒，同時啟動只執行一次",async()=>{
  assert.equal(isAccidentalStop(1000,1599),true);
  assert.equal(isAccidentalStop(1000,1600),false);
  let calls=0;
  const go=()=>runGenerationOnce("chat:t",async()=>++calls);
  const first=go();await assert.rejects(go(),GenerationBusyError);await first;
  assert.equal(calls,1);
});
function interrupted(sid:string,kind:string,text:string,extra={}){
  const key=kind+":"+sid;
  localStorage.setItem("float_generation_journal_v1:"+key,JSON.stringify({key,kind,ownerId:sid,text,startedAt:Date.now()-10000,...extra}));
}
test("P77 生成底稿清空換輪後不應仍被標為斷線",()=>{
  const {sid}=newChar();
  const j=beginGenerationJournal("chat",sid);
  try{
    j.append("半句");j.markPartial();j.reset();j.received("第二輪完整");
    flushGenerationJournals();
    assert.equal(!!JSON.parse(localStorage.getItem("float_generation_journal_v1:chat:"+sid)!).partial,false);
  }finally{j.end()}
});
test("P78 恢復不能用另一批剛好相同的回話抵消缺少的那一則",async t=>{
  t.mock.method(globalThis,"fetch",async()=>new Response("{}"));
  const {sid}=newChar();
  interrupted(sid,"chat","收到",{receivedAt:Date.now()-5000});
  pushChatMessage({role:"user",sessionId:sid,content:"下一個問題",createdAt:new Date(Date.now()-2000).toISOString()});
  pushChatMessage({role:"assistant",sessionId:sid,content:"收到",responseBatchId:"another"});
  await recoverInterruptedGenerations();
  assert.equal(loadChatMessages(sid).filter(m=>m.content==="收到").length,2);
});
test("P79 僅收到線下標籤就關頁，重開要還回她打的字",async()=>{
  const {sid}=newChar();
  interrupted(sid,"offline","<content>",{input:"我還沒講完"});
  await recoverInterruptedGenerations();
  assert.equal(takeRecoveredInput("offline:"+sid),"我還沒講完");
});
test("P80 後臺生成取消後，開始與結束事件要成對",async t=>{
  const {sid}=newChar();
  saveApiConfigs([{provider:"Custom",baseUrl:"https://private.test/v1",apiKey:"test-fixture",defaultModel:"test",id:"api1"}] as never);
  const events:string[]=[];
  const note=(e:Event)=>{if((e as CustomEvent).detail.sessionId===sid)events.push(e.type)};
  for(const name of ["followup-started","followup-fired"])window.addEventListener(name,note);
  t.mock.method(globalThis,"fetch",async(url:string)=>{
    if(String(url).startsWith("https://private.test/"))cancelBackgroundGeneration(sid);
    return Response.json({choices:[{message:{content:"晚安"},finish_reason:"stop"}]});
  });
  try{
    const result=await requestBackgroundChatReply(sid);
    assert.equal(result.skipped,"cancelled");
    assert.deepEqual(events,["followup-started","followup-fired"]);
  }finally{for(const name of ["followup-started","followup-fired"])window.removeEventListener(name,note)}
});
