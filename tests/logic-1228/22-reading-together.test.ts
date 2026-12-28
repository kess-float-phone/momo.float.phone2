import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as together from "../../lib/reading-together";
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

import * as kv from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import {loadReadingTogetherEntries} from "../../lib/short-term-assembler";
const {loadReadingTogether:read,recordReadingTogether:save,ReadingSession:Session}=together;
const u={bookId:"b",characterId:"a",title:"春  🍓  日",chapterIndex:0,chapter:"序言",notes:[]};
const time=(min=0)=>new Date(Date.UTC(2024,1,29,3,min));
const note=(i:number,text="評語"+i)=>({id:"n"+i,chapter:u.chapter,text,at:time(i).toISOString()});
const state=()=>{kv.kvSet(together.READING_TOGETHER_KEY,"[]");kv.kvSet(together.READING_PICKED_KEY,"[]")};
test("QZ07 記憶只整理到 11:05 卻講出 11:10 才看的章名",()=>{
 state();save({...u,notes:[note(0)]},time());save({...u,chapterIndex:4,chapter:"結局是雪",notes:[note(10)]},time(10));
 const text=loadReadingTogetherEntries("a",{limit:4,untilTimestamp:"2024-02-29T11:05:00+08:00",userName:"滿",timeAware:false})[0].content;
 assert.match(text,/評語0/);assert.doesNotMatch(text,/評語10/);assert.doesNotMatch(text,/結局是雪/);
});
test("QZ08 編輯後上限仍應為 300",()=>{
 state();save({...u,notes:Array.from({length:7},(_,i)=>note(i))},time(8));assert.equal(read("a")[0].notes.length,6);
 for(let i=1;i<7;i++)together.refreshReadingNote({id:"n"+i,content:"界".repeat(200)});
 assert.equal(read("a")[0].notes.reduce((a,n)=>a+n.text.length,0)<=300,true);
});
test("QZ09 第一章看了14秒，結局閃過1秒",()=>{
 state();const s=new Session(u,time());
 const chapters=[{index:0,title:"序"},{index:9,title:"結局"}];for(let i=0;i<15;i++)s.tick({chapterIndex:i===14?9:0,key:i<10?"p1":i<14?"p2":"p3",ends:[]},new Date(+time()+1000*i));
 const result=s.update(u.title,chapters,[],new Date(+time()+15000));if(result)save(result,new Date(+time()+15000));
 assert.notEqual(read("a")[0]?.chapter,"結局");
});
test("QZ10 已刪除筆記在另一個仍開著的畫面又被記入",()=>{
 state();const session=new Session(u,time());for(let i=0;i<60;i++)session.tick({chapterIndex:0,key:"p",ends:[{chapterIndex:0,paragraphIndex:0}]},time(0));
 const old={...u,id:"gone",paragraphIndex:0,content:"刪掉的地址",createdAt:time().toISOString()};
 const refresh=(i:number)=>save(session.update("春日",[{index:0,title:"序"}],[old] as any,time(i))!,time(i));
 refresh(1);together.forgetReadingNote("gone");assert.deepEqual(read("a")[0].notes,[]);refresh(2);assert.deepEqual(read("a")[0].notes,[]);
});
test("QZ11 壞筆記不應拖垮其他紀錄",()=>{
 state();save(u,time());const a=read("a")[0];kv.kvSet(together.READING_TOGETHER_KEY,JSON.stringify([a,{...a,id:"bad",notes:[null]}]));
 assert.doesNotThrow(()=>read("a"));
});
test("QZ12 更新過的書比其他299本新，新增第301本",()=>{
 state();for(let i=0;i<300;i++)save({...u,bookId:"b"+i},time(i));save({...u,bookId:"b0",chapterIndex:5},time(301));assert.equal(read("a").at(-1)?.bookId,"b0");save(u,time(302));assert.equal(read("a").length,300);assert.ok(read("a").some(x=>x.bookId==="b0"));
});
function timer(msgs:any[],chosen=false){
 state();if(chosen)together.pickReadingCompanion("a","new");
 let step!:()=>void;
 const mod=unit("components/reading/use-reading-together.ts",{react:{useRef:(current:any)=>({current}),useEffect:(f:any)=>f()},"@/lib/gone":{isCharacterGone:()=>false},"@/lib/chat-storage":{...chat,loadChatSessions:()=>[{id:"s",contactId:"a"}],loadChatMessages:()=>msgs},"@/lib/reading-storage":{hasAnnotationBy:async()=>false},"@/lib/reading-together":together},{document:{hidden:false},window:{setInterval:(fn:()=>void)=>{step=fn}}});
 mod.useReadingTogether({book:{id:"new",title:"同名"},companionId:"a",chapters:[{index:0,title:"全新內容"}],chapterIndex:0,annotations:[],body:{current:{clientHeight:450,closest:()=>null}},mode:"page",page:0,pages:[[{chapterIndex:0,paragraphIndex:0}]]});for(let i=0;i<59;i++)step();assert.equal(read("a").length,0);step();return read("a");
}
const discussed={id:"m",origin:"reading_discuss",role:"user",mediaData:{readingBookTitle:"同名"}};
test("對照 自動帶第一人、明選這本書、非同名書",()=>{assert.deepEqual(timer([]),[]);assert.equal(timer([],true).length,1);assert.deepEqual(timer([{...discussed,mediaData:{readingBookTitle:"不同名"}}]),[])});
test("QZ13 唯一的陪讀提問已收回且未讀",()=>assert.deepEqual(timer([{...discussed,isRetracted:true,retractedUnseen:true}]),[]));
test("QZ14 新書與原書同名，自動帶入的人也算陪讀",()=>assert.deepEqual(timer([discussed]),[]));
test("對照 跨月、跨年、過午夜、時間界線和刪角色",()=>{
 state();for(const d of ["2024-02-29","2024-12-31"]){const t=new Date(d+"T23:59:59.900+08:00");assert.equal(new Session(u,t).matches("a","b",new Date(+t+200)),false)}
 save({...u,notes:[note(0),note(1)]},time());assert.deepEqual(read("a",time().toISOString()),[]);assert.deepEqual(read("b"),[]);assert.deepEqual(read("a",undefined,time().toISOString())[0].notes,[note(0)]);
 together.pickReadingCompanion("a","b");together.forgetReadingCharacter("a");assert.deepEqual(read("a"),[]);assert.ok(!together.isReadingCompanionPicked("a","b"));
});
