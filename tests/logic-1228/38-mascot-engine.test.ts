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

import {IDBFactory} from "fake-indexeddb";
import * as k from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as tools from "../../lib/mascot-tools";
import * as exe from "../../lib/tool-executor";
import * as clip from "../../lib/clip-text";
test.before(async()=>{globalThis.fetch=async()=>{throw Error("offline")};await k.hydrateKvDb();await chat.hydrateChatStorage();await settings.ensureSettingsStorageHydrated()});
const c={page:"worldbook",mode:"editing",label:"世界書 · 雨季",fields:{worldbookName:"雨季",boundCharacters:"江雨城",characterProfiles:"【江雨城】\n說話不用逗號"}};
const nav={id:"a",name:tools.getMascotNativeToolName("導航"),args:{page:"chat"}};
const ord='[執行動作:導航({"page":"chat"})]';
const load={id:"p",name:tools.getMascotNativeLoaderName("worldbook_pack"),args:{}};
const tool={role:"tool",text:"測試",toolName:nav.name,toolCallId:"a"};
const bot={role:"mascot",text:"",toolCalls:[nav]};
const user={role:"user",text:"問"};
const img="data:image/gif;base64,YQ==";
const round=(...toolCalls:any[])=>({content:"",toolCalls});
function lab(options:any={}){
 const db=options.db??new IDBFactory(),queue:any[]=[],requests:any[]=[],calls:any[]=[],notes:string[]=[];
 const win={dispatchEvent(e:any){if(e.type==="global-notice")notes.push(e.detail)}};
 const e=unit("lib/mascot-engine.ts",{
 "./settings-storage":{resolveAuxiliaryApiConfig:()=>({enableImageRecognition:options.images!==false})},
 "./mascot-settings":{getMascotPersonaPrompt:()=>"小卷"},"./mascot-feature-knowledge":{loadMascotFeatureKnowledgePrompt:async()=>""},
 "./mascot-tools":tools,"./tool-executor":exe,
 "./llm-provider-adapter":{nativeToolProtocolForConfig:()=>!options.text,buildProviderRequest:(cfg:any,p:any,m:any)=>({body:m}),parseProviderStreamDelta:(_:any,d:any)=>d,stripHallucinatedTimestamps:(x:string)=>x},
 "./chat-engine":{sendLLMToolStreamRequest:async(...a:any[])=>{requests.push(a[2]);const next=queue.shift();if(next instanceof Error)throw next;return next??{content:"好",toolCalls:[]}}},
 "./provider-error-text":{isStreamingUnsupportedError:()=>false}},
 {fetch:async(url:any,opt:any)=>{requests.push(JSON.parse(opt.body));return new Response(queue.shift()??'data: {"content":"好"}\n\n')}});
 const s=unit("lib/mascot-chat-store.ts",{"./clip-text":clip,"./mascot-prompts":{PAGE_GREETINGS:{}},"./mascot-tools":{...tools,executeMascotToolCall:async(call:any,x:any)=>{calls.push(call);return options.real?tools.executeMascotToolCall(call,x):options.result??{success:true,data:"完成"}}},
 "./mascot-state":{isMascotPanelOpen:()=>false},"./mascot-context":{getMascotContext:()=>c},"./mascot-events":{mascotFillField(){}}, "./mascot-engine":e,"./storage-health":{reportStorageFailure(){notes.push("存檔失敗")}}},
 {indexedDB:db,requestAnimationFrame:(fn:Function)=>{if(options.stop)s.stopMascotGeneration();fn()},window:win});
 const ask=(text="請處理")=>s.sendMascotMessage({text});
 const direct=(history:any[],ctx=c)=>e.mascotChatWithTools(ctx,history,[]);
 return {db,e,s,queue,requests,calls,notes,ask,direct,snap:()=>s.getMascotChatSnapshot()};
}
async function hidden(){
 const x=lab({real:true}),book=settings.createWorldBook("雨季");
 book.entries=[{uid:"t",comment:"約定",content:"碼頭星期五",key:"回家",constant:true,position:0,disable:false,insertion_order:100,use_regex:false,hiddenFromChar:true}];
 settings.saveWorldBooks([book]);
 x.queue.push(round(load),round({name:"mascot_read_worldbook_entry",args:{worldbook:"雨季",entryComment:"約定"},id:"r"}));
 await x.ask("看約定");assert.equal(x.calls[0]?.name,"讀取詞條");assert.equal(x.requests.length,3);return x;
}
test("MA85 隱藏條目進入下一次模型請求",async()=>{const x=await hidden();assert.doesNotMatch(JSON.stringify(x.requests[2].filter((m:any)=>m.role==="tool").at(-1)),/碼頭星期五/)});
test("MA86 刪書後舊工具結果仍帶入",async()=>{const x=await hidden();settings.saveWorldBooks([]);await x.ask("下一題");assert.doesNotMatch(JSON.stringify(x.requests[3].slice(1)).match(/碼頭星期五/)?.[0]||"",/碼頭星期五/)});
for(const [id,text] of [["MA87",true],["MA88",false]] as const)test(id+" 當頁綁定角色 "+text,async()=>{const x=lab({text});await x.direct([user]);assert.ok(JSON.stringify(x.requests[0]).includes("江雨城"))});
test("MA89 編輯中的人設缺席",async()=>{const x=lab();await x.direct([{...user,text:"請檢查剛打的內容"}],{page:"character",mode:"editing",label:"角色編輯 · 晴",fields:{_characterId:"2",persona:"只在星期三吃冰"}} as any);assert.match(x.requests[0][0].content,/只在星期三吃冰/)});
test("MA90 取 40 則切散原生結果",async()=>{const x=lab();x.s.setMascotMessages([bot,tool,...Array(39).fill(user)]);await x.direct(x.snap().messages);assert.notEqual(x.requests[0][1].role,"tool")});
test("MA91 文本轉原生帶無編號工具",async()=>{const x=lab();await x.direct([user,{role:"mascot",text:ord},{role:"tool",toolName:"導航",text:"已導航"},user]);assert.ok(!x.requests[0].some((m:any)=>m.role==="tool"&&!m.toolCallId))});
test("MA92 多工具中間插入圖片",async()=>{const x=lab();await x.direct([{...bot,toolCalls:[nav,{...nav,id:"b"}]},{...tool,images:[img]},{...tool,toolCallId:"b"}]);assert.deepEqual(x.requests[0].slice(2,4).map((m:any)=>m.role),["tool","tool"])});
async function photo(){const x=lab({text:true});await x.direct([{...user,text:"以下是系統處理結果：我的截圖",images:[img]},user]);return x.requests[0]}
test("MA93 文字前綴導致丟圖",async()=>{assert.match(JSON.stringify((await photo())[1]),/YQ==/)});
test("MA94 圖片被挪到下一句",async()=>{assert.doesNotMatch(JSON.stringify((await photo())[2]),/YQ==/)});
for(const [id,raw] of [["MA95",'{"content":"回覆"}'],["MA96",'data: {"content":\ndata: "回覆"}\n\n']])test(id+" 文字回應格式",async()=>{
 const x=lab({text:true});x.queue.push(raw);await x.ask();assert.equal(x.snap().messages.at(-1)?.text,"回覆");
});
test("MA97 同動作雙通道",async()=>{const x=lab();x.queue.push({...round(nav),content:ord});await x.ask();assert.equal(x.calls.length,1)});
test("MA98 思考區裡提到動作",async()=>{const x=lab({text:true});x.queue.push("data: "+JSON.stringify({content:"<think>不要執行"+ord+"</think>好的"})+"\n\n");await x.ask();assert.equal(x.calls.length,0)});
test("MA99 同輪展開加導航",async()=>{const x=lab();x.queue.push(round(load,nav));await x.ask();assert.equal(x.calls.length,1)});
test("MA100 兩個同名展開",async()=>{const x=lab();x.queue.push(round(load,{...load,id:"q"}));await x.ask();assert.deepEqual(x.requests[1].filter((m:any)=>m.role==="tool").map((m:any)=>m.toolCallId),["p","q"])});
test("MA101 正在呼叫時按停止",async()=>{const x=lab({stop:true});x.queue.push(round(nav));await x.ask();assert.match(x.notes.at(-1)!,/中止/);assert.equal(x.calls.length,0)});
test("MA102 連續八次工具仍稱完成",async()=>{const x=lab();for(let i=0;i<8;i++)x.queue.push(round({...nav,id:String(i)}));await x.ask();assert.equal(x.calls.length,8);assert.doesNotMatch(x.notes.at(-1)!,/已完成/)});
test("MA103 唯一動作失敗仍稱完成",async()=>{const x=lab({result:{success:false,error:"操作失敗"}});x.queue.push({...round(nav),content:"我來處理"},round());await x.ask();assert.equal(x.snap().messages.find((m:any)=>m.role==="tool").toolSuccess,false);assert.doesNotMatch(x.notes.at(-1)!,/已完成/)});
test("MA104 清除工具紀錄仍重送原始指令",async()=>{const x=lab();const a=x.s.clearMascotToolHistoryMessages([user,{role:"mascot",text:"好"+ord,displayText:"好"},{role:"tool",toolName:"導航",text:"完成"}]);assert.equal(a.deletedMessages,1);await x.direct(a.messages);assert.doesNotMatch(JSON.stringify(x.requests[0].slice(1)),/執行動作/)});
test("對照 載入、導航呼叫結果對應",async()=>{const x=lab();x.queue.push(round(load),round(nav));await x.ask();assert.equal(x.calls.length,1);assert.deepEqual(x.requests[2].filter((m:any)=>m.role==="tool").map((m:any)=>m.toolCallId),["p","a"]);assert.equal(x.snap().messages.at(-1).text,"好")});
test("對照 離線提示及保留使用者文字",async()=>{const x=lab();x.queue.push(new Error("斷線"));await x.ask(" 原話 ");assert.equal(x.snap().messages.at(-2).text,"原話");assert.match(x.snap().messages.at(-1).text,/斷線/);assert.match(x.notes.at(-1)!,/失敗/);assert.equal(x.requests.length,1)});
test("對照 文本圖及關閉影像",async()=>{for(const images of [false,true]){const x=lab({text:true,images});await x.direct([{...user,images:[img]}]);assert.equal(JSON.stringify(x.requests[0]).includes("YQ=="),images)}});
const drain=async()=>{for(let i=0;i<20;i++)await tick()};
async function reopen(db:any){await drain();const x=lab({db});await x.s.hydrateMascotChat();return x}
test("MA105 兩個分頁寫入不同對話",async()=>{const x=await reopen(new IDBFactory());const y=await reopen(x.db);x.s.createMascotSession();await x.s.appendMascotMessage({text:"甲頁新增"});await drain();await y.s.appendMascotMessage({text:"乙頁新增"});const z=await reopen(x.db);assert.match(JSON.stringify(z.snap().sessions),/甲頁新增/)});
test("MA106 已刪會話被另一頁還原",async()=>{const x=await reopen(new IDBFactory());await x.s.appendMascotMessage({text:"已刪字句"});const id=x.snap().activeSessionId;x.s.createMascotSession();const y=await reopen(x.db);assert.ok(x.s.deleteMascotSession(id));await drain();await y.s.appendMascotMessage({text:"乙頁新增"});const z=await reopen(x.db);assert.doesNotMatch(JSON.stringify(z.snap().sessions),/已刪字句/)});
test("MA107 開庫同步失敗後無法重試",async()=>{let fail=true;const db=new IDBFactory();const x=lab({db:{open:(...a:any[])=>{if(fail)throw Error("不可用");return db.open(...a as [string])}}});await x.s.hydrateMascotChat().catch(()=>{});fail=false;await x.s.hydrateMascotChat().catch(()=>{});assert.ok(x.snap().hydrated)});
test("MA108 兩次同步傳送",async()=>{const x=await reopen(new IDBFactory());await Promise.all([x.ask("同一句"),x.ask("同一句")]);assert.equal(x.snap().messages.filter((m:any)=>m.role==="user").length,1)});
test("MA109 開啟舊會話帶入別串展開的套件",async()=>{const x=await reopen(new IDBFactory());const id=x.snap().activeSessionId;x.s.createMascotSession();tools.saveExpandedPackages(["character_pack"]);try{assert.ok(x.s.switchMascotSession(id));assert.deepEqual(tools.loadExpandedPackages(),[])}finally{tools.clearExpandedPackages()}});
test("MA110 只剩工具的尾端",async()=>{const x=await reopen(new IDBFactory());x.s.setMascotMessages([{...bot,toolCalls:Array.from({length:50},(_,i)=>({...nav,id:String(i)}))},...Array.from({length:50},(_,i)=>({...tool,toolCallId:String(i)}))]);assert.notEqual(x.snap().messages[0]?.role,"tool")});
test("MA111 舊版知識不刷新",async()=>{
 const indexedDB=new IDBFactory();const q=unit("lib/mascot-feature-knowledge.ts",{},{indexedDB});
 assert.match(await q.loadMascotFeatureKnowledgePrompt(),/打字速度、回覆則數/);
 const r=indexedDB.open("AiPhoneMascotKnowledgeDB");await new Promise<void>((resolve,reject)=>{r.onerror=()=>reject(r.error);r.onsuccess=()=>{const tx=r.result.transaction("knowledge","readwrite"),st=tx.objectStore("knowledge"),g=st.get("owner-custom-features");g.onsuccess=()=>{const prev=JSON.parse(JSON.stringify(g.result).replace("、打字速度、回覆則數對私聊","對私聊"));prev.revision="2026-09-22.1";st.put(prev)};tx.oncomplete=()=>{r.result.close();resolve()}}});
 assert.ok((await q.loadMascotFeatureKnowledgePrompt()).includes("打字速度、回覆則數"));
});
test("對照 30 與 31，刪目前和最後一串，50 與 51",async()=>{const x=await reopen(new IDBFactory());const old=x.snap().activeSessionId;for(let i=1;i<30;i++)x.s.createMascotSession();assert.equal(x.snap().sessions.length,30);x.s.createMascotSession();assert.equal(x.snap().sessions.length,30);assert.equal(x.s.switchMascotSession(old),false);for(const s of x.snap().sessions)assert.ok(x.s.deleteMascotSession(s.id));assert.equal(x.snap().sessions.length,1);for(const n of [50,51]){x.s.setMascotMessages(Array.from({length:n},(_,i)=>({...user,text:String(i)})));assert.equal(x.snap().messages[0].text,String(n-50))}});
test("對照 閏日、跨月、跨年、週日與週一、時區和同分",async()=>{
 const x=await reopen(new IDBFactory()),old=Date.now;const ids:string[]=[];
 try{for(const t of ["2024-02-29T23:59:59+08:00","2024-03-01T00:00:00+08:00","2026-12-27T23:59:59-05:00","2026-12-28T00:00:00-05:00","2027-01-01T00:00:00+09:00","2026-12-31T15:00:00Z"]){Date.now=()=>Date.parse(t);ids.unshift(x.s.createMascotSession())}}finally{Date.now=old}
 const y=await reopen(x.db);assert.deepEqual(y.snap().sessions.filter((v:any)=>ids.includes(v.id)).map((v:any)=>v.id),ids)
});
