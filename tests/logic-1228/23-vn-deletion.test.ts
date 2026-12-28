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

const start=async(k:string)=>{const a=await boot(k),v=scene(a);const m=v.push("我去");await flushed();const b=await boot(k);const q=await a.readVnDeleteScope("a",v.ch().id);return {a,b,v,m,q}};
const commit=async(a:any,q:any)=>{const n=await a.readVnDeleteScope(q.characterId,q.chapterId);return !!n&&n.stamp===q.stamp&&a.deleteVnScope(q)};
test("對照 新增訊息後舊確認失效，刪章再創不能復活",async()=>{
 const {a,b,v,m,q}=await start("guard");v.push("改口");await flushed();assert.equal(await commit(a,q),false);
 const fresh=await a.readVnDeleteScope("a",q.chapterId);assert.equal(fresh.messages,2);assert.equal(await commit(a,fresh),true);await flushed();b.restoreVnMessages([m]);assert.deepEqual(b.loadVnMessages(v.id),[]);assert.equal(a.startNewChapter(v.id,"第一章").index,1);await flushed();
});
for(const [id,kind] of [["NZ01","改原句"],["NZ02","補語音"],["NZ03","補摘要"],["NZ04","改節拍"]])test(id+" 刪除確認時另頁"+kind,async()=>{
 const {a,b,v,m,q}=await start(id);
 if(kind==="改原句")b.editVnMessage(m.id,"我不要去");
 if(kind==="補語音")b.updateVnMessageFrameAudio(m.id,0,{synthesizedFromText:"我去",audioDataUrl:"data:audio/wav;base64,YQ=="});
 if(kind==="補摘要"){b.archiveChapter(v.id,0);b.updateChapterSummary(v.id,0,"記得我的話")}
 if(kind==="改節拍")b.updateChapterBeats(v.id,0,[{id:"n",title:"新轉折"}]);
 await flushed();const again=await a.readVnDeleteScope("a",q.chapterId);if(kind==="補摘要"){assert.equal(q.summarized,false);assert.equal(again.summarized,true)}
 assert.equal(await commit(a,q),false);
});
test("NZ05 舊分頁沒有看過後來增刪的章，仍可重用編號",async()=>{
 const {a,b,v}=await start("old");a.archiveChapter(v.id,0);await flushed();await b.readVnDeleteScope("a");
 const ch=a.startNewChapter(v.id,"第二章");await flushed();const old=await a.readVnDeleteScope("a",ch.id);assert.equal(await commit(a,old),true);await flushed();
 const added=b.startNewChapter(v.id,"第二章");assert.equal(b.isVnChapterGone(v.id,added.index),false);
});
test("NZ06 同一舊分頁開新章後送出一句，重開仍要有字",async()=>{
 const {a,b,v}=await start("old2");a.archiveChapter(v.id,0);await flushed();await b.readVnDeleteScope("a");const ch=a.startNewChapter(v.id,"第二章");await flushed();const old=await a.readVnDeleteScope("a",ch.id);assert.equal(await commit(a,old),true);await flushed();
 const added=b.startNewChapter(v.id,"第二章");b.pushVnMessage({rawContent:"我回來了",chapterIndex:added.index,sessionId:v.id,role:"user"});await flushed();const c=await boot("old2");assert.equal(c.loadVnMessagesForChapter(v.id,added.index).length,1);
});
test("NZ07 同 ID 改字後刪整篇",async()=>{const {a,b,m}=await start("whole");const q=await a.readVnDeleteScope("a");b.editVnMessage(m.id,"全新的對話");await flushed();assert.equal(await commit(a,q),false)});
test("NZ08 另一頁新增、讀取比較慢，剛送的話從記憶體消失",async()=>{
 const {a,v}=await start("slow2");const t=a.db.messages.where.bind(a.db.messages);const began=wait(),end=wait();a.db.messages.where=(key:string)=>{const w=t(key);const orig=w.anyOf.bind(w);w.anyOf=(x:any)=>{const col=orig(x),all=col.toArray.bind(col);col.toArray=async()=>{const got=await all();began.finish();await end.pending;return got};return col};return w};
 const scope=a.readVnDeleteScope("a");await began.pending;v.push("後補");await flushed();end.finish();await scope;assert.equal((await a.db.messages.toArray()).length,2);assert.equal(v.read().length,2)
});
test("NZ09 失敗一次後收不到別頁的刪除",()=>{
 const box=new Map<string,string>();let full=true;const mod=()=>unit("lib/vn-deleted.ts",{"./durable-table":durable},{window:{localStorage:{getItem:(k:string)=>box.get(k)??null,setItem:(k:string,v:string)=>{if(full)throw Error("滿了");box.set(k,v)}}}});const a=mod(),b=mod();a.markVnDeleted(["1"],[]);full=false;b.markVnDeleted(["2"],[]);assert.ok(a.readVnDeleted().sessions.includes("2"));
});
test("NZ10 上次失敗，容量恢復後把別頁的刪除洗掉",()=>{
 const box=new Map<string,string>();let full=true;const mod=()=>unit("lib/vn-deleted.ts",{"./durable-table":durable},{window:{localStorage:{getItem:(k:string)=>box.get(k)??null,setItem:(k:string,v:string)=>{if(full)throw Error("滿了");box.set(k,v)}}}});const a=mod(),b=mod();a.markVnDeleted(["1"],[]);full=false;b.markVnDeleted(["2"],[]);a.markVnDeleted(["3"],[]);assert.deepEqual(b.readVnDeleted().sessions.sort(),["1","2","3"]);
});
test("NZ11 第 501 項以後晚回覆可以寫回",async()=>{
 const {a,v,q,m}=await start("limit");assert.equal(await commit(a,q),true);await flushed();const log=unit("lib/vn-deleted.ts",{"./durable-table":durable});const marks=Array.from({length:500},(_,i)=>({id:"gone"+i,index:i,sessionId:"x"}));log.markVnDeleted([],marks.slice(0,499));a.restoreVnMessages([m]);assert.equal(v.read().length,0);log.markVnDeleted([],marks.slice(-1));a.restoreVnMessages([m]);assert.equal(v.read().length,0)
});
test("NZ12 刪去一章後跨年末句預覽錯置",async()=>{
 const {a,v,q}=await start("zone");a.startNewChapter(v.id,"第二章");a.restoreVnMessages([row(v.id,"先",early,1),row(v.id,"後",late,1)]);await flushed();assert.equal(await commit(a,q),true);assert.equal(v.session().lastMessagePreview,"後");
});
test("NZ13 最後一則只取半個表情",async()=>{const {v}=await start("emoji");v.push("甲".repeat(63)+"🧡");const t=v.session().lastMessagePreview;assert.equal(t,t.toWellFormed())});
test("對照 刪除第一章後剩下的章仍能寫總結且不串角色",async()=>{
 const {a,v,q}=await start("chap");const other=scene(a,"b");other.push("乙");const n=a.startNewChapter(v.id,"第二章");v.push("新的一章",n.index);await flushed();assert.equal(await commit(a,q),true);a.archiveChapter(v.id,n.index);a.updateChapterSummary(v.id,n.index,"新摘要");assert.equal(v.ch().title,"第一章");assert.equal(v.ch().index,1);assert.equal(v.ch().summaryContent,"新摘要");assert.equal(other.read().length,1);
});
