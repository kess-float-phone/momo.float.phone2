import "../memory/helpers/env";
import * as qa0 from "../../lib/number-draft";
const modulesForReview:Record<string,any>={"./number-draft":qa0,"@/lib/number-draft":qa0};
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??modulesForReview[id]??{},...Object.values(global));
  return out;
}
function memory(){
  const data=new Map<string,string>();
  return {registerKvMigration(){},kvGet:(k:string)=>data.get(k)??null,kvSet:(k:string,v:string)=>data.set(k,v)};
}
function tracker(){
  const kv=memory(),calls:any[]=[],queries:string[]=[];
  const history=[{role:"assistant",id:"tool",content:"未公開指令",mediaType:"tool_call"},{role:"assistant",id:"end",content:"謝謝你"}];
  const flags={result:"基調：1\n冷淡：無",gate:Promise.resolve()};
  const m=unit("lib/mood-tracker.ts",{"./tool-flow-message":unit("lib/tool-flow-message.ts",{}),
    "./kv-db":kv,"./chat-storage":{loadChatMessages:()=>history},"./auto-api-pause":{isAutoApiPaused:()=>false},
    "./settings-storage":{resolveAuxiliaryApiConfig:()=>({}),resolveUserIdentity:()=>({})},
    "./character-storage":{loadCharacters:()=>[{id:"a",name:"A"}]},"./real-world/prompt":{isAiSelfCharacter:()=>false},
    "./user-macro":{cardPersonaText:()=>"設定"},"./chat-alive":{buildInnerThoughtCarryLine:()=>""},
    "./now-moment":{formatStateValues:()=>"",getLatestStateValues:()=>[]},
    "./memory-dynamics":{loadRecallStats:()=>({})},"./memory-storage":{loadMemoryEntriesByType:async()=>[]},"./memory-mood-context":{pickMoodMemories:(_:any,text:string)=>{queries.push(text);return []}},
    "./gone":{isCharacterGone:()=>false},"./api-helpers":{simpleLLMCall:async(_:any,p:any)=>{calls.push(p);await flags.gate;return {content:flags.result}}}
  },{window:new EventTarget()});
  m.setMoodTrackEnabled("a",true);return {kv,m,flags,calls,history,queries};
}
test("P333 兩位數基調不能只拿第一位",()=>{
  const b=tracker().m.parseMoodOutput("基調：12")?.baseline;assert.ok(b==null||b===3);
});
test("P334 隱藏工具文字不可成為心情評估的最近對話",async()=>{
  const r=tracker();await r.m.assessMood("a","s");assert.equal(r.calls.length,1);assert.doesNotMatch(r.calls[0][1].content,/未公開指令/);
});
test("P335 隱藏工具文字不可當作心情查長期記憶的關鍵字",async()=>{
  const r=tracker();await r.m.assessMood("a","s");assert.deepEqual(r.queries,["謝謝你"]);
});
test("P336 評估期間刪除最新回覆，舊評估不應寫回",async()=>{
  const r=tracker();let done!:()=>void;r.flags.gate=new Promise(resolve=>done=resolve);const work=r.m.assessMood("a","s");
  await new Promise(resolve=>setImmediate(resolve));assert.equal(r.calls.length,1);r.history.length=0;done();await work;
  assert.equal(r.m.getMoodState("a").lastMsgId,undefined);
});
test("P337 只有冷淡結果不應改動基調",async()=>{
  const r=tracker();await r.m.assessMood("a","s");const before=r.m.getMoodState("a").baseline;
  r.history.push({role:"assistant",id:"b",content:"到家了"});r.flags.result="冷淡：無";await r.m.assessMood("a","s");
  assert.equal(r.m.getMoodState("a").baseline,before);
});
test("P338 未來的心情不可帶進現在對話",()=>{
  const r=tracker();r.kv.kvSet(r.m.MOOD_TRACK_KEY,JSON.stringify({a:{enabled:true,baseline:2,updatedAt:90000000}}));assert.equal(r.m.buildMoodPromptLine("a",0),"");
});
test("對照 關閉不評估、重新啟用同一則只評估一次、逾十二小時不再放入",async()=>{
  const r=tracker();r.m.setMoodTrackEnabled("a",false);await r.m.assessMood("a","s");assert.equal(r.calls.length,0);
  r.m.setMoodTrackEnabled("a",true);await r.m.assessMood("a","s");await r.m.assessMood("a","s");assert.equal(r.calls.length,1);
  assert.equal(r.m.buildMoodPromptLine("a",r.m.getMoodState("a").updatedAt+43200001),"");
});
const days=unit("lib/date-anchors.ts",{"./letter-post":unit("lib/letter-post.ts",{})});
test("P339 這週已過的星期不能當未來日",()=>{
  assert.deepEqual(days.futureDaysIn("這週一","2024-03-01"),[]);
});
test("P340 年月日連字號不應漏掉完整日期",()=>{
  assert.equal(days.futureDaysIn("2025-01-02","2024-12-31")[0]?.day,"2025-01-02");
});
test("P341 分數不應當未來約定日期",()=>{
  assert.deepEqual(days.futureDaysIn("這部片我打 8/10 分","2024-03-01"),[]);
});
test("對照 跨年、跨週與閏日",()=>{
  assert.equal(days.futureDaysIn("下週一","2023-12-31")[0].day,"2024-01-01");
  assert.equal(days.futureDaysIn("1/2","2024-12-31")[0].day,"2025-01-02");
  assert.equal(days.futureDaysIn("明天","2024-02-28")[0].day,"2024-02-29");
});
test("P342 虛擬曆標籤遇關閉時間應移除",()=>{
  const t=unit("lib/prompt-time.ts",{});const opts={timeZone:"UTC",era:{name:"星年",offset:10,ancientHours:false}};
  const s=t.formatPromptEventLabel("私聊","2024-02-29T09:00:00Z",true,opts);
  assert.equal(t.stripPromptEventTimestamps(s),"[私聊]");
});
function shop(){
  const state={orders:["a","b"].map(id=>({id,paymentRequestId:"r"+id,paymentStatus:"payment_requested"})),settings:{}};
  const a=unit("lib/shopping-payment-request.ts",{"./number-draft":unit("lib/number-draft.ts",{}),"./shopping-storage":{loadShoppingState:()=>state,saveShoppingState:(v:any)=>Object.assign(state,v)}});
  return {state,a};
}
test("P343 訂單與代付編號矛盾不可同時改兩筆",()=>{
  const {a,state}=shop();a.settleShoppingPaymentRequest({orderId:"a",requestId:"rb",accepted:true});
  assert.equal(state.orders.filter(x=>x.paymentStatus==="paid_by_character").length,0);
});
test("P344 已付款後遲來的拒絕不能推翻結果",()=>{
  const {a,state}=shop();for(const accepted of [true,false])a.settleShoppingPaymentRequest({orderId:"a",requestId:"ra",accepted});
  assert.equal(state.orders[0].paymentStatus,"paid_by_character");
});
test("P345 已取消代付不應被舊回覆改成付款成功",()=>{
  const {a,state}=shop();state.orders[0].paymentStatus="payment_canceled";
  a.settleShoppingPaymentRequest({orderId:"a",requestId:"ra",accepted:true});assert.equal(state.orders[0].paymentStatus,"payment_canceled");
});
test("P346 代付歷史進位與輸入一致",()=>assert.equal(shop().a.formatShoppingPaymentAmountForHistory(1.005),"1.01"));
test("P347 只開檢視網頁不應要求先呼叫關閉的搜尋",()=>{
  const p=unit("lib/tool-prompt.ts",{});assert.doesNotMatch(p.formatToolsForPrompt([{name:"檢視網頁",description:"讀"}]),/必須先用「網頁搜尋」/);
});
test("對照 角色名叫工坊和工坊通道分流，150、151 筆",()=>{
  const store=unit("lib/api-log-store.ts",{"./kv-db":memory()},{window:{}});
  for(let i=0;i<=150;i++)store.pushApiLog({characterName:"工坊",messages:[],rawResponse:String(i)});
  store.pushApiLog({channel:"qa",messages:[],rawResponse:"isolated"});
  assert.equal(store.getApiLogs().length,150);assert.equal(store.getApiLogs()[0].rawResponse,"1");assert.equal(store.getQaApiLogs().length,1);
});
