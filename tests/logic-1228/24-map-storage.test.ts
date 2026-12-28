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
  Function("exports","require",...Object.keys(global),js+"\nexports.hydrated=()=>_hydrated;")(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}
import Dexie from "dexie";
import * as durable from "../../lib/durable-table";
import * as prompt from "../../lib/llm-prompt-assembler";
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
const ready=async(fn:()=>boolean)=>{for(let i=0;i<150&&!fn();i++)await new Promise(r=>setTimeout(r,3));assert.ok(fn())};
const flushed=async()=>assert.equal(await durable.waitForWrites(),0);
import * as kv from "../../lib/kv-db";
import * as up from "../../lib/map-prompt-compat";
function tab(id:string,slow=false){
 let db:any;const got=wait(),d=wait();
 class Local extends Dexie{constructor(name:string){super(name+"-qa-"+id);db=this}}
 const m=unit("lib/map-storage.ts",{dexie:{default:Local},"./durable-table":{...durable,async readWithReopen(...args:any[]){const r=await (durable.readWithReopen as any)(...args);got.finish();if(slow)await d.pending;return r}},"./llm-prompt-assembler":prompt,"./map-prompt-compat":up,"./kv-db":kv});
 return Object.assign(m,{db,got:got.pending,release:d.finish,ready:async()=>{await ready(m.hydrated);await new Promise(r=>setImmediate(r))}});
}
const boot=async(id:string)=>{const a=tab(id);await a.ready();return a};
const world=(id="w",updatedAt="2024-02-29T23:59:59.999Z")=>({id,createdAt:updatedAt,updatedAt});
const add=async(a:any,id="w")=>{a.saveMapWorld(world(id));const save=a.addAgentToSave(a.createInitialSave(id,"a"),"A","");a.saveGame(save);await flushed();return save};
test("對照 首建、重開、刪除、單人與多人、同一時刻不重收",async()=>{const a=await boot("c");const s=await add(a,"c");const b=await boot("c");assert.equal(b.getLatestSave("c").id,s.id);const timestamp="2024-02-29T16:00:00.000Z";b.saveAdventureSummary("c",{text:"港口",timestamp,journalCount:1});assert.equal(b.loadMapProjectionEntries("A",{afterTimestamp:timestamp}).length,0);assert.equal(b.loadMapProjectionEntries("B").length,0);b.saveGame(b.addAgentToSave(s,"B",""));assert.equal(b.loadMapProjectionEntries("A").length,0);assert.equal(b.loadMapSharedProjectionEntries(["A","B"]).length,1);assert.equal(b.loadMapSharedProjectionEntries(["C"]).length,0);b.deleteMapWorld("c");await flushed();assert.equal((await boot("c")).getLatestSave("c"),null)});
test("AV107 讀取慢於寫入",async()=>{const a=tab("slow",true);await a.got;await add(a);a.release();await a.ready();assert.ok(await a.db.worlds.get("w"));assert.ok(a.getMapWorld("w"))});
test("AV108 讀取晚到復活",async()=>{const a=await boot("late");await add(a);const b=tab("late",true);await b.got;a.deleteMapWorld("w");await flushed();b.release();await b.ready();assert.equal(b.getMapWorld("w"),null)});
test("AV109 另一分頁存檔仍在",async()=>{const a=await boot("two");await add(a);const b=await boot("two");a.deleteMapWorld("w");await flushed();await b.hydrateMapStorage();assert.equal(b.getLatestSave("w"),null)});
test("AV110 另一頁晚寫",async()=>{const a=await boot("old");await add(a);const b=await boot("old");const s=b.getLatestSave("w");a.deleteMapWorld("w");await flushed();b.saveGame({...s,hp:70});await flushed();const c=await boot("old");assert.equal(c.getMapWorld("w"),null);assert.equal(c.getLatestSave("w"),null)});
test("AV111 刪除設定檔仍有字型實體",async()=>{const a=await boot("fonts");await add(a,"fonts");a.saveWorldTheme("fonts",{customFont:"qafont",fontScale:1.4});let saved=false;await ready(()=>{void a.db.themeBlobs.count().then((n:number)=>saved=n===1);return saved});a.deleteMapWorld("fonts");await flushed();assert.equal(await a.db.themeBlobs.count(),0)});
test("AV112 同世界兩個進度重複投影",async()=>{const a=await boot("repeat");const s=await add(a,"r");a.saveGame({...s,id:s.id+"2"});a.saveAdventureSummary("r",{text:"兩筆",timestamp:new Date().toISOString(),journalCount:1});assert.equal(a.loadMapProjectionEntries("A").length,1)});
test("AV113 同世界不同進度可看錯人",async()=>{const a=await boot("mix");await add(a,"mix");a.saveAdventureSummary("mix",{text:"甲的私密冒險",timestamp:new Date().toISOString(),journalCount:1});a.saveGame(a.addAgentToSave(a.createInitialSave("mix","b"),"B",""));assert.equal(a.loadMapProjectionEntries("B").length,0)});
test("AV114 同時排序舊在前",async()=>{const a=await boot("tie");const s=await add(a);a.saveGame({...s,id:"new",hp:30});assert.equal(a.getLatestSave("w").hp,30)});
test("AV115 時區與跨年",async()=>{const a=await boot("year");a.saveMapWorld(world("早","2025-01-01T00:30:00+08:00"));a.saveMapWorld(world("晚","2024-12-31T17:00:00Z"));assert.equal(a.loadMapWorlds()[0].id,"晚")});
test("AV116 閏日摘要被略過",async()=>{const a=await boot("leap");await add(a,"leap");a.saveAdventureSummary("leap",{text:"閏日",timestamp:"2024-02-29T17:10:00Z",journalCount:1});assert.equal(a.loadMapProjectionEntries("A",{afterTimestamp:"2024-03-01T01:00:00+08:00"}).length,1)});
test("AV117 日週一交界錯誤排序",async()=>{const a=await boot("week");const s=await add(a);a.saveGame({...s,timestamp:"2024-03-04T00:10:00+08:00"});a.saveGame({...s,id:"latest",timestamp:"2024-03-03T16:20:00Z"});assert.equal(a.getLatestSave("w").id,"latest")});
test("對照 過去與未來 UTC、刪除目前存檔",async()=>{const a=await boot("future");const s=await add(a);a.saveGame({...s,id:"future",timestamp:"2099-03-01T00:00:00.000Z"});assert.equal(a.getLatestSave("w").id,"future");a.deleteSave("future");assert.equal(a.getLatestSave("w").id,s.id)});
