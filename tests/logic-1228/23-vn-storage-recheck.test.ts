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
import * as chapter from "../../lib/vn-chapter";
import Dexie from "dexie";
import * as durable from "../../lib/durable-table";
import * as prompt from "../../lib/llm-prompt-assembler";
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
const ready=async(fn:()=>boolean)=>{for(let i=0;i<150&&!fn();i++)await new Promise(r=>setTimeout(r,3));assert.ok(fn())};
const flushed=async()=>assert.equal(await durable.waitForWrites(),0);
function tab(id:string,opts:any={}){
 let db:any;const got=wait();
 class Local extends Dexie{constructor(name:string){super(name+"-"+id);db=this}}
 const deleted=unit("lib/vn-deleted.ts",{"./durable-table":durable});
 const module=unit("lib/vn-storage.ts",{"./vn-deleted":deleted,"./vn-chapter":chapter,dexie:{default:Local},"./durable-table":durable,"./llm-prompt-assembler":prompt});
 const get=db.config.toArray.bind(db.config);
 db.config.toArray=async()=>{const x=await get();got.finish();await opts.pause?.();return x};
 return Object.assign(module,{db,ready:async()=>{await got.pending;await ready(module.isVnHydrated);await new Promise(r=>setImmediate(r))}});
}
const boot=async(id:string)=>{const a=tab(id);await a.ready();return a};
const row=(sessionId:string,id:string,createdAt="2024-02-29T23:59:59Z",chapterIndex=0)=>({sessionId,id,createdAt,rawContent:id,role:"user",chapterIndex});
const scene=(a:any,who="a")=>{const x=a.createOrGetVnSession(who);a.startNewChapter(x.id,"第一章");
 const push=(rawContent="我拒絕",chapterIndex=0,role="user")=>a.pushVnMessage({sessionId:x.id,role,rawContent,chapterIndex});
 return {id:x.id,push,session:()=>a.createOrGetVnSession(who),ch:()=>a.createOrGetVnSession(who).chapters[0],read:()=>a.loadVnMessages(x.id)}};
const early="2025-01-01T00:01:00+08:00",late="2024-12-31T23:30:00Z";
test("對照 VN1–3 同毫秒、跨會話與重複，閏日跨月跨週、正常存取",async()=>{
 const a=await boot("ok"),v=scene(a);const y=row(v.id,"2");
 a.restoreVnMessages([row(v.id,"1"),y,y,row("x","3")]);assert.equal(v.read().length,2);a.deleteVnMessagesFrom(v.id,"3");assert.equal(v.read().length,2);a.deleteVnMessagesFrom(v.id,"2");assert.deepEqual(v.read().map((x:any)=>x.id),["1"]);
 a.restoreVnMessages([row(v.id,"4","2024-03-04T00:00:00Z"),row(v.id,"5","2024-03-03T23:59:59Z"),row(v.id,"6","2024-03-01T00:00:00Z")]);a.saveVnConfig("theme","moss");
 await flushed();const b=await boot("ok");assert.deepEqual(b.loadVnMessages(v.id).map((x:any)=>x.id),["1","6","5","4"]);assert.equal(b.loadVnConfig("theme"),"moss");
});
test("VN47 同毫秒重開倒序",async()=>{const a=await boot("tie"),v=scene(a);a.restoreVnMessages([row(v.id,"z"),row(v.id,"a")]);await flushed();const b=await boot("tie");assert.deepEqual(b.loadVnMessages(v.id).map((x:any)=>x.id),["z","a"])});
test("VN48 同毫秒重開刪除以下誤刪前句",async()=>{const a=await boot("tie2"),v=scene(a);a.restoreVnMessages([row(v.id,"z"),row(v.id,"a")]);await flushed();const b=await boot("tie2");b.deleteVnMessagesFrom(v.id,"a");assert.equal(b.loadVnMessages(v.id).length,1)});
for(const [key,method] of [["VN49","loadVnMessages"],["VN50","loadVnMessagesForChapter"]])test(key+" 跨時區跨年排序",async()=>{
 const a=await boot(key),v=scene(a);a.restoreVnMessages([row(v.id,"早",early),row(v.id,"晚",late)]);assert.equal(a[method](v.id,0)[0].id,"早");
});
test("VN51 跨年刪除誤傷前一則",async()=>{const a=await boot("year"),v=scene(a);a.restoreVnMessages([row(v.id,"早",early),row(v.id,"晚",late)]);a.deleteVnMessagesFrom(v.id,"晚");assert.equal(v.read().length,1)});
test("VN52 跨時區歸檔結尾指錯",async()=>{const a=await boot("arch"),v=scene(a);a.restoreVnMessages([row(v.id,"早",early),row(v.id,"晚",late)]);a.archiveChapter(v.id,0);assert.equal(v.ch().endMessageId,"晚")});
test("VN53 歸檔後編輯仍輸出舊承諾",async()=>{const a=await boot("edit"),v=scene(a);const m=v.push("我答應搬家");a.archiveChapter(v.id,0);a.updateChapterSummary(v.id,0,"小滿答應搬家");a.editVnMessage(m.id,"我拒絕搬家");assert.ok(!JSON.stringify(a.loadVnProjectionEntries("a")).includes("答應搬家"))});
test("VN54 歸檔後刪除仍輸出承諾",async()=>{const a=await boot("del"),v=scene(a);const m=v.push("我答應搬家");a.archiveChapter(v.id,0);a.updateChapterSummary(v.id,0,"小滿答應搬家");a.deleteVnMessage(m.id);assert.equal(a.loadVnProjectionEntries("a").length,0)});
test("VN55 刪除以下後面空章繼續輸出舊情節",async()=>{const a=await boot("below"),v=scene(a);const m=v.push();a.archiveChapter(v.id,0);a.startNewChapter(v.id,"第二章");v.push("已搬家",1);a.archiveChapter(v.id,1);a.updateChapterSummary(v.id,1,"已搬家");a.deleteVnMessagesFrom(v.id,m.id);assert.equal(v.read().length,0);assert.equal(a.loadVnProjectionEntries("a").length,0)});
test("VN56 刪首句無法更換起點",async()=>{const a=await boot("start"),v=scene(a);const m=v.push();a.updateChapterStartMessageId(v.id,0,m.id);a.deleteVnMessage(m.id);const n=v.push();a.updateChapterStartMessageId(v.id,0,n.id);assert.equal(v.ch().startMessageId,n.id)});
test("VN57 刪掉末句後預覽還在",async()=>{const a=await boot("last"),v=scene(a);const m=v.push("這是我家的地址");a.deleteVnMessage(m.id);assert.ok(!v.session().lastMessagePreview?.includes("地址"))});
test("VN58 編輯末句沒有更新預覽",async()=>{const a=await boot("prev"),v=scene(a);const m=v.push("地址");a.editVnMessage(m.id,"告別");assert.equal(v.session().lastMessagePreview,"告別")});
test("VN59 刪除後章末指向不存在的訊息",async()=>{const a=await boot("last2"),v=scene(a);const m=v.push();a.archiveChapter(v.id,0);a.deleteVnMessage(m.id);assert.ok(!v.ch().endMessageId)});
test("VN60 更新對白殘留舊音訊",async()=>{const a=await boot("audio"),v=scene(a);const m=v.push("私事",0,"assistant");a.updateVnMessageFrameAudio(m.id,0,{synthesizedFromText:"私事",audioDataUrl:"data:audio/wav;base64,eA=="});a.editVnMessage(m.id,"普通");assert.ok(!v.read()[0].frameAudio?.[0])});
test("VN61 預覽第 64 位切半個表情",async()=>{const a=await boot("utf"),v=scene(a);v.push("花".repeat(63)+"🍒");assert.ok(v.session().lastMessagePreview.isWellFormed())});
test("VN62 記憶第 500 位切半個表情",async()=>{const a=await boot("utf2"),v=scene(a);v.push();a.archiveChapter(v.id,0);a.updateChapterSummary(v.id,0,"風".repeat(499)+"🍒");assert.ok(a.loadVnProjectionEntries("a")[0].content.isWellFormed())});
test("VN63 小於大於之間的文字消失",async()=>{const a=await boot("ineq"),v=scene(a);v.push();a.archiveChapter(v.id,0);a.updateChapterSummary(v.id,0,"溫度 < 0 拒絕，溫度 > 10 可以去");assert.match(a.loadVnProjectionEntries("a")[0].content,/拒絕/)});
test("VN64 記憶門檻跨年不同時區",async()=>{const a=await boot("zone"),v=scene(a);v.push();a.archiveChapter(v.id,0);a.updateChapterSummary(v.id,0,"新年");v.ch().summaryTimestamp=early;assert.equal(a.loadVnProjectionEntries("a",{afterTimestamp:late}).length,0)});
test("VN65 記憶門檻漏掉新事件",async()=>{const a=await boot("zone2"),v=scene(a);v.push();a.archiveChapter(v.id,0);a.updateChapterSummary(v.id,0,"新年");v.ch().summaryTimestamp=late;assert.equal(a.loadVnProjectionEntries("a",{afterTimestamp:early}).length,1)});
test("VN66 兩個分頁同一人開章，重開只剩一條線",async()=>{
 const a=await boot("fork"),b=await boot("fork"),x=scene(a),y=scene(b);x.push("第一扇門");y.push("第二扇門");await flushed();const c=await boot("fork");const stories=c.loadVnSessions().flatMap((v:any)=>c.loadVnMessages(v.id));assert.equal(stories.length,2);
});
test("VN67 分頁歸檔被另一頁發言取消",async()=>{
 const a=await boot("branch"),x=scene(a);x.push();await flushed();const b=await boot("branch");a.archiveChapter(x.id,0);await flushed();b.pushVnMessage({sessionId:x.id,role:"user",chapterIndex:0,rawContent:"晚安"});await flushed();const c=await boot("branch");assert.ok(c.createOrGetVnSession("a").chapters[0].archived);
});
test("VN68 分頁刪除被另一頁補音訊復活",async()=>{
 const a=await boot("undo"),x=scene(a),m=x.push("私事",0,"assistant");await flushed();const b=await boot("undo");a.deleteVnMessage(m.id);await flushed();b.updateVnMessageFrameAudio(m.id,0,{synthesizedFromText:"私事",audioDataUrl:"data:"});await flushed();const c=await boot("undo");assert.equal(c.loadVnMessages(x.id).length,0);
});
test("VN69 進入時主題慢讀蓋掉新寫入",async()=>{const a=await boot("slow");a.saveVnConfig("theme","noir");await flushed();const gate=wait(),start=wait(),b=tab("slow",{pause:()=>{start.finish();return gate.pending}});await start.pending;b.saveVnConfig("theme","moss");await flushed();gate.finish();await new Promise(r=>setImmediate(r));const c=await boot("slow");assert.equal(c.loadVnConfig("theme"),"moss");assert.equal(b.loadVnConfig("theme"),"moss")});
test("VN70 回顧訊息更新後二次初始化仍是舊內容",async()=>{const a=await boot("stay"),x=scene(a);const m=x.push("甲");await flushed();const b=await boot("stay");a.editVnMessage(m.id,"乙");await flushed();await b.hydrateVnStorage();assert.equal(b.loadVnMessages(x.id)[0].rawContent,"乙")});
test("VN71 舊分頁改節拍覆寫新摘要",async()=>{const a=await boot("beat"),x=scene(a);x.push();await flushed();const b=await boot("beat");a.archiveChapter(x.id,0);a.updateChapterSummary(x.id,0,"重要");await flushed();b.updateChapterBeats(x.id,0,[{id:"1",title:"結局"}]);await flushed();const c=await boot("beat");assert.equal(c.createOrGetVnSession("a").chapters[0].summaryContent,"重要")});
test("VN72 空白角色編號產生兩個會話",async()=>{const a=await boot("trim");const s=a.createOrGetVnSession("a");assert.equal(a.createOrGetVnSession(" a ").id,s.id)});
test("VN73 空白標題也可直接新增",async()=>{const a=await boot("title"),v=scene(a);assert.equal(a.startNewChapter(v.id,"  "),null)});
test("VN74 節拍索引超界",async()=>{const a=await boot("step"),v=scene(a);a.updateChapterBeats(v.id,0,[{id:"1",title:"唯一節拍"}]);a.setActiveBeatIndex(v.id,0,1);assert.equal(a.formatBeatsForPrompt(v.ch()).currentBeat,"唯一節拍")});
test("VN75 同角色同時兩分頁允許重複請求",async()=>{
 const held=new Set<string>();const navigator={locks:{request:async(k:string,o:any,cb:any)=>{if(held.has(k))return cb(null);held.add(k);try{return await cb({name:k})}finally{held.delete(k)}}}};
 const build=()=>{const g=unit("lib/generation-runs.ts",{},{navigator});const t=unit("lib/vn-reply-tracker.ts",{"./generation-runs":g});return {g,t}};
 const a=build(),b=build();const release=await a.g.claimAcrossTabs("vn-summary:s");assert.equal(await b.g.claimAcrossTabs("vn-summary:s"),null);release();
 assert.equal(a.t.beginVnReply("s:0"),true);assert.equal(a.t.beginVnReply("s:0"),false);assert.equal(b.t.beginVnReply("s:0"),false);
});
