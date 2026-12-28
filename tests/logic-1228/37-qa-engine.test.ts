import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};

import {createStreamMetaCollector} from "../../lib/usage-log";
import {parseToolCalls} from "../../lib/tool-executor";
import {createSseJsonParser} from "../../lib/sse-json";
import {llmCutReason} from "../../lib/llm-cut";
import {QA_FAQ_DOC_MD,readQaFaqPage} from "../../lib/qa-faq";
import {setQaPageChars} from "../../lib/qa-prefs";
import {pushApiLog,getQaApiLogs} from "../../lib/api-log-store";
import {hydrateKvDb} from "../../lib/kv-db";
const command="[執行動作:清單({})]";
const event={id:"t",name:"list_items",args:{}};
const answer={content:"結束"};
function agent(native:boolean,max:number,...queue:any[]){
 const calls:any[]=[],messages:any[]=[],ctx:any[]=[];let text="";
 const e=unit('lib/qa-agent-engine.ts',{
 "./settings-storage":{loadApiConfigs:()=>[{id:'a',defaultModel:'test'}],loadBindingConfig:()=>({globalDefaults:{}})},
 "./qa-prefs":{getQaMaxRounds:()=>max,getQaMaxOutputTokens:()=>500},
 "./llm-provider-adapter":{nativeToolProtocolForConfig:()=>native,buildProviderRequest:(cfg:any,p:any,m:any,o:any)=>({messagesForLog:m}),stripHallucinatedTimestamps:(x:any)=>x,parseProviderResponse:(_:any,d:any)=>d,parseProviderStreamDelta:()=>({})},
 "./qa-knowledge":{buildQaSystemPrompt:()=>""},
 "./qa-agent-tools":{buildQaToolsPrompt:()=>"",buildQaNativeNameMap:()=>new Map([["list_items","清單"]]),getQaNativeToolDefinitions:()=>[],runQaToolCall:async(c:any)=>{calls.push(c);return {name:c.name,success:true,resultForModel:"好"}}},
 "./chat-engine":{sendLLMToolStreamRequest:async(...a:any[])=>{messages.push(a[2]);const d=queue.shift()??answer;await a.at(-1).onDelta(d.content);return d}},
 "./llm-http":{fetchLlmPayload:async(req:any)=>{messages.push(req.messagesForLog);return new Response(JSON.stringify(queue.shift()??answer))}},
 "./api-log-store":{pushApiLog(){}}, "./api-helpers":{extractFinishReason:(d:any)=>d.finishReason},"./usage-log":{createStreamMetaCollector},"./sse-json":{createSseJsonParser},"./tool-executor":{parseToolCalls},"./llm-cut":{llmCutReason},"./provider-error-text":{isStreamingUnsupportedError:()=>false}});
 const run=()=>e.callQaAgent([{role:"user",content:"查一下"}],{callbacks:{onDelta:(x:string)=>{text+=x}},onContext:(x:any)=>ctx.push(x)});
 return {run,e,calls,messages,ctx,shown:()=>text};
}
for(const [native,a,b,c] of [[false,"QW86","QW87","QW88"],[true,"QW89","QW90","QW91"]] as const){
 const req=native?{content:"",toolCalls:[event]}:{content:command};
 for(const [id,n] of [[a,1],[b,2]] as const)test(id+" 上限 "+n+" 輪",async()=>{
 const f=agent(native,n,req,req,answer);await f.run();assert.equal(f.calls.length,n,f.shown());
 });
 test(c+" 普通長文被截斷",async()=>{const f=agent(native,3,{content:"第一步先",finishReason:"length"},answer);await f.run();assert.equal(f.messages.length,2)});
 test("對照 正常 "+native,async()=>{const f=agent(native,3,req,answer);await f.run();assert.equal(f.calls.length,1);assert.equal(f.shown().trim(),"結束")});
}
test("QW92 同一個要求同時寫在內文及原生呼叫",async()=>{
 const f=agent(true,3,{content:command,toolCalls:[event]},answer);await f.run();assert.equal(f.calls.length,1);
});
for(const [id,s] of [["QW93","請看[工具呼叫]說明"],["QW94","請看[如何執行動作](#help)，接著開設定"]])test(id+" 普通文字",async()=>{
 const f=agent(false,2,{content:s});await f.run();assert.equal(f.shown(),s);
});
for(const [id,es] of [
 ["QW95",[{role:"user",content:"字".repeat(4000)+"不要送出"}]],
 ["QW96",[{role:"user",content:"見附件",files:[{name:"說明",content:"字".repeat(4000)+"不要送出"}]}]],
 ["QW97",[{role:"user",content:"不要送出"},...Array.from({length:39},()=>({role:"tool",content:"字".repeat(4000)}))]],
] as const)test(id+" 摘要輸入保留限制",async()=>{const f=agent(false,3,answer);await f.e.compactQaContext(es);assert.ok(f.messages[0][1].content.includes("不要送出"))});
test("對照 串流跨段隱藏呼叫",async()=>{
 let out="";const filter=agent(false,1).e.createQaStreamFilter((v:string)=>{out+=v});
 for(const c of "甲"+command+"乙")await filter.push(c);await filter.flush();assert.equal(out,"甲乙");
});
test("QW98 逾時後是否自動重送",()=>assert.ok(!QA_FAQ_DOC_MD.includes("停滯超 90 秒會自動中斷並改用整段獲取")));
test("QW99 FAQ 最後一頁",()=>{setQaPageChars(2000);assert.doesNotMatch(readQaFaqPage(1000),/還有內容/)});
function errors(){
 const cb:any={};const m=unit("lib/qa-error-log.ts",{},{window:{addEventListener:(k:string,f:any)=>cb[k]=f}});return {cb,m};
}
test("QW100 拒絕原因 BigInt",()=>{const {cb}=errors();assert.doesNotThrow(()=>cb.unhandledrejection({reason:1n}))});
test("QW101 iframe 拒絕類別",()=>{const {cb,m}=errors();cb.message({data:{source:"ai-phone-iframe-error",kind:"unhandledrejection",message:"斷線"}});assert.equal(m.getQaErrorEntries()[0].kind,"unhandledrejection")});
test("對照 第 50 和 51 筆",()=>{const {cb,m}=errors();for(let i=0;i<50;i++)cb.error({message:String(i)});assert.equal(m.getQaErrorEntries().length,50);cb.error({message:"50"});assert.equal(m.getQaErrorEntries()[0].message,"1")});
test("QW102 日誌分割表情",async()=>{
 await hydrateKvDb();pushApiLog({characterName:"工坊",source:"qa",channel:"qa",model:"test",messages:[{role:"user",content:"甲".repeat(3999)+"😀"}],rawResponse:"好"});
 assert.ok(getQaApiLogs()[0].messages[0].content.isWellFormed());
});
function format(at:string,now:string){
 const t=srcTime();return Function("Date","ts",t+"\nreturn formatRelativeTime(ts)")({now:()=>Date.parse(now)},Date.parse(at));
}
function srcTime(){const str=readFileSync("components/phone-qa-app.tsx","utf8").match(/function formatRelativeTime[\s\S]*?\n}/)![0];return ts.transpileModule(str,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText}
test("QW103 未來標剛剛",()=>assert.notEqual(format("2027-01-01T12:00Z","2026-12-31T23:59Z"),"剛剛"));
test("對照 跨午夜、閏日、週一、跨年、時區",()=>{
 for(const [a,b] of [["2024-02-29T23:59+08:00","2024-03-01T00:00+08:00"],["2023-12-31T15:59Z","2024-01-01T00:00+08:00"]])assert.equal(format(a,b),"1 分鐘前");
});
