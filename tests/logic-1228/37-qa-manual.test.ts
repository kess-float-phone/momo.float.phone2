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
import * as clip from "../../lib/clip-text";
const ok=async(o:any)=>{o.callbacks.onDelta("完成");o.onContext({role:"assistant",content:"完成"})};
const proposal=(name="卡片")=>({message:name,files:[{path:"a.txt",content:"測試"}]});
const result={sha:"fixture",branch:"work",htmlUrl:"https://fixture.invalid"};
const stage=async(o:any)=>{o.callbacks.onStageCommit(proposal());await ok(o)};
const fail=async()=>{throw Error("offline")};
function store(db:any=undefined){
 const local=new Map();const opts:any={agent:ok,compact:async()=>"舊約定",repo:{repo:"a",owner:"test"},commit:async()=>result,revert:async()=>{},errors:[],calls:[]};
 const s=unit("lib/qa-chat-store.ts",{
 "./clip-text":clip,"./storage-health":{reportStorageFailure:(...args:any[])=>opts.errors.push(args)},
 "./qa-agent-engine":{callQaAgent:async(h:any,o:any)=>{opts.calls.push(o.context);return opts.agent(o)},compactQaContext:(e:any)=>opts.compact(e),formatQaErrorMessage:String},
 "./qa-agent-tools":{findQaTool:()=>null,formatQaToolSubtitle:()=>""},
 "./qa-github":{loadQaGithubConfig:()=>opts.repo},"./qa-github-write":{commitQaFiles:(c:any)=>opts.commit(c),revertQaCommit:(c:any)=>opts.revert(c)}
 },{indexedDB:db,localStorage:{getItem:(k:string)=>local.get(k),setItem:(k:string,v:string)=>local.set(k,v)}});
 const snap=s.getQaChatSnapshot, active=()=>snap().sessions.find((x:any)=>x.id===snap().activeSessionId),last=()=>active().messages.at(-1);
 return {s,snap,active,last,opts};
}
test("QW31 新增第31個置頂對話消失",()=>{
 const {s,snap}=store();const a=s.createQaSession();s.toggleQaSessionPin(a);for(let i=0;i<30;i++)s.createQaSession();
 assert.ok(snap().sessions.find((x:any)=>x.id===a));
});
test("QW32 新增後立刻結束生成仍寫空白助手",async()=>{
 const {s,opts,active}=store();opts.agent=async(o:any)=>{s.stopQaGeneration();throw Error("abort")};await s.sendQaMessage("題目");
 assert.equal(active().messages.filter((x:any)=>x.role==="assistant"&&!x.content&&!x.tools).length,0);
});
test("QW33 重試沒內容的失敗回覆後改原提問",async()=>{
 const {s,opts,active,last}=store();opts.agent=fail;await s.sendQaMessage("問題");opts.agent=ok;await s.retryQaMessage(last().id);
 const a=active();assert.ok(s.updateQaMessageContent(a.id,a.messages[0].id,"改了").ok);assert.equal(active().context[0].content,"改了");
});
test("QW34 重試後修改並重送刪乾淨舊意圖",async()=>{
 const {s,opts,active,last}=store();opts.agent=fail;await s.sendQaMessage("舊約定");opts.agent=ok;await s.retryQaMessage(last().id);
 const a=active();s.editAndResendQaMessage(a.id,a.messages[0].id,"新的");await tick();
 assert.doesNotMatch(JSON.stringify(opts.calls.at(-1)),/舊約定/);
});
test("QW35 壓縮後重送仍帶回已改掉的內容",async()=>{
 const {s,opts,active}=store();s.setQaContextBudgetChars(2000);await s.sendQaMessage("舊約定"+"x".repeat(2000));const a=active();assert.match(a.context[0].content,/壓縮摘要/);
 s.editAndResendQaMessage(a.id,a.messages[0].id,"取消");await tick();assert.doesNotMatch(JSON.stringify(opts.calls.at(-1)),/舊約定/);
});
test("QW36 重試舊錯誤接到其他話題",async()=>{
 const {s,opts,last}=store();opts.agent=fail;await s.sendQaMessage("船票");const id=last().id;opts.agent=ok;await s.sendQaMessage("換題目");await s.retryQaMessage(id);
 assert.doesNotMatch(JSON.stringify(opts.calls.at(-1)),/換題目.*上一輪執行中途失敗/);
});
test("QW37 失敗後修改重送丟掉完整回覆",async()=>{
 const {s,opts,active}=store();await s.sendQaMessage("甲");const a=active();opts.agent=fail;s.editAndResendQaMessage(a.id,a.messages[0].id,"乙");await tick();
 assert.ok(active().messages.some((x:any)=>x.content==="完成"));
});
test("QW38 刪除時中止",async()=>{
 const {s,opts,active}=store();let aborted=false;opts.agent=async(o:any)=>{s.deleteQaSession(active().id);aborted=o.signal.aborted};await s.sendQaMessage("甲");assert.ok(aborted);
});
test("QW39 壓縮前刪掉對話不再送",async()=>{
 const {s,opts,active}=store();s.setQaContextBudgetChars(2000);await s.sendQaMessage("甲");const w=wait();opts.compact=()=>w.pending;
 const p=s.sendQaMessage("x".repeat(2000));s.deleteQaSession(active().id);w.finish("摘要");await p;assert.equal(opts.calls.length,1);
});
test("QW40 單次超限連按",async()=>{
 const {s,opts}=store();s.setQaContextBudgetChars(2000);const w=wait();opts.agent=()=>w.pending;const p=s.sendQaMessage("x".repeat(2000)),q=s.sendQaMessage("x".repeat(2000));w.finish();await Promise.all([p,q]);assert.equal(opts.calls.length,1);
});
test("QW41 重試與壓縮重疊",async()=>{
 const {s,opts,active,last}=store();s.setQaContextBudgetChars(2000);opts.agent=fail;await s.sendQaMessage("甲");const id=last().id;
 const w=wait();opts.compact=()=>w.pending;opts.agent=ok;const p=s.sendQaMessage("x".repeat(2000));await s.retryQaMessage(id);
 const kept=active().messages.some((x:any)=>x.id===id&&x.error);w.finish("摘要");await p;assert.ok(kept);
});
test("QW42 取消提案後串流結束不應復活",async()=>{
 const {s,opts,last}=store();opts.agent=async(o:any)=>{o.callbacks.onStageCommit(proposal());s.cancelQaCommit(last().id);await ok(o)};
 await s.sendQaMessage("甲");assert.equal(last().pendingCommit.status,"canceled");
});
test("QW43 提案執行完成後不應變回待辦",async()=>{
 const {s,opts,last}=store();opts.agent=async(o:any)=>{o.callbacks.onStageCommit(proposal());await s.applyQaCommit(last().id);await ok(o)};
 await s.sendQaMessage("甲");assert.equal(last().pendingCommit.status,"applied");
});
test("QW44 同輪提案只留最後一張",async()=>{
 const {s,opts,active}=store();opts.agent=async(o:any)=>{o.callbacks.onStageCommit(proposal("甲"));o.callbacks.onStageCommit(proposal("乙"));await ok(o)};
 await s.sendQaMessage("兩張");assert.match(JSON.stringify(active().messages.map((x:any)=>x.pendingCommit)),/甲/);
});
test("QW45 失敗後重試成功不應仍掛錯誤",async()=>{
 const {s,opts,last}=store();opts.agent=stage;await s.sendQaMessage("甲");opts.commit=fail;await s.applyQaCommit(last().id);opts.commit=async()=>result;await s.applyQaCommit(last().id);
 assert.equal(last().pendingCommit.status,"applied");assert.equal(last().pendingCommit.error,undefined);
});
test("QW46 斷開後撤銷無提示",async()=>{
 const {s,opts,last}=store();opts.agent=stage;await s.sendQaMessage("甲");await s.applyQaCommit(last().id);opts.repo=null;await s.revertQaAppliedCommit(last().id);
 assert.ok(last().pendingCommit.error);
});
test("QW47 提案不是目前連線的作品",async()=>{
 const {s,opts,last}=store();opts.agent=stage;await s.sendQaMessage("甲");opts.repo={repo:"b",owner:"test"};let used="";opts.commit=async(c:any)=>{used=c.repo;return result};
 await s.applyQaCommit(last().id);assert.notEqual(used,"b");
});
test("QW48 工具結果被清理後又出現在壓縮摘要",async()=>{
 const {s,opts,active}=store();s.setQaContextBudgetChars(2000);opts.agent=async(o:any)=>{o.onContext({role:"tool",name:"讀取",content:"舊資料"});await ok(o)};await s.sendQaMessage("甲");
 const w=wait();opts.compact=async(e:any[])=>{await w.pending;return e.find(t=>t.role==="tool")?.content};opts.agent=ok;const p=s.sendQaMessage("x".repeat(1998));await tick();
 assert.ok(s.getQaChatSnapshot().isCompacting);s.clearQaToolHistory();w.finish();await p;assert.doesNotMatch(JSON.stringify(active().context),/舊資料/);
});
test("QW49 工具完成前中斷仍標示成功樣式",async()=>{
 const {s,opts,last}=store();opts.agent=async(o:any)=>{o.callbacks.onToolStart("讀取",{});throw Error("offline")};await s.sendQaMessage("甲");assert.equal(last().tools[0].success,false);
});
test("對照 一般連按只執行一次，切換後仍回原對話",async()=>{
 const {s,opts,snap,active}=store();const w=wait();opts.agent=async(o:any)=>{await w.pending;await ok(o)};
 const a=s.createQaSession();const p=s.sendQaMessage("甲");await s.sendQaMessage("甲");s.createQaSession();w.finish();await p;
 assert.equal(opts.calls.length,1);assert.equal(active().messages.length,0);assert.equal(snap().sessions.find((x:any)=>x.id===a).messages[1].content,"完成");
});
test("對照 工具輪不能修改重送，雙按套用只跑一次",async()=>{
 const {s,opts,active,last}=store();let n=0;opts.agent=stage;opts.commit=async()=>{n++;return result};await s.sendQaMessage("甲");
 assert.ok(s.getQaEditAndResendBlockReason(active().id,active().messages[0].id));await Promise.all([s.applyQaCommit(last().id),s.applyQaCommit(last().id)]);assert.equal(n,1);
});
const flush=async()=>{for(let i=0;i<25;i++)await tick()};
test("QW50 雙分頁後寫覆蓋",async()=>{
 const db=new IDBFactory();const a=store(db),b=store(db);await Promise.all([a.s.hydrateQaChat(),b.s.hydrateQaChat()]);a.s.createQaSession();await flush();b.s.createQaSession();await flush();
 const c=store(db);await c.s.hydrateQaChat();assert.equal(c.snap().sessions.length,2);
});
test("QW51 初始讀取較慢",async()=>{
 const db=new IDBFactory();const a=store(db);a.s.createQaSession();await flush();const b=store(db);const p=b.s.hydrateQaChat();const id=b.s.createQaSession();await p;await flush();
 assert.ok(b.snap().sessions.some((x:any)=>x.id===id));
});
test("QW52 同步開庫失敗後靜默覆蓋",async()=>{
 const db=new IDBFactory();const a=store(db);const id=a.s.createQaSession();await flush();const b=store(db);const old=db.open;
 db.open=()=>{throw Error("offline")};await b.s.hydrateQaChat();db.open=old;b.s.createQaSession();await flush();const c=store(db);await c.s.hydrateQaChat();assert.ok(c.snap().sessions.some((x:any)=>x.id===id));
});
test("對照 30 個對話、200 則與同名切換",async()=>{
 const {s,active,snap}=store();for(let i=0;i<30;i++)s.createQaSession();assert.equal(snap().sessions.length,30);const id=active().id;
 for(let i=0;i<100;i++)await s.sendQaMessage(String(i));assert.equal(active().messages.length,200);
 s.switchQaSession(snap().sessions.at(-1).id);s.switchQaSession(id);assert.equal(active().messages.length,200);
});
