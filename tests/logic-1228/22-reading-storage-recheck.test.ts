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
import Dexie from "dexie";
import * as kv from "../../lib/kv-db";
import * as lang from "../../lib/bilingual-prompt-defaults";
const early="2025-01-01T00:01:00+08:00",late="2024-12-31T23:30:00Z";
function tab(){
 let db:any;
 class Local extends Dexie{constructor(name:string){super(name);db=this}}
 const storage=unit("lib/reading-storage.ts",{"./reading-together":together,dexie:{default:Local},"./kv-db":kv,"./bilingual-prompt-defaults":lang});
 return Object.assign(storage,{db});
}
const book=(id:string,createdAt=early)=>({id,title:"藍色"+id,totalChapters:1,createdAt,format:"txt"});
const ch=(bookId:string,text="舊文",id=bookId+"-chapter")=>({id,bookId,title:"春",index:0,paragraphs:[text]});
const note=(bookId:string,n=1)=>({id:bookId+"-"+n,bookId,chapterIndex:0,paragraphIndex:0,characterId:"a",characterName:"甲",content:"注"+n,createdAt:early});
const pos=(bookId:string,scrollPosition=0)=>({bookId,scrollPosition,chapterIndex:0,lastReadAt:late});
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
test("對照 新開兩實例、主檔、章節、進度、註解、原始檔一起刪",async()=>{
 const a=tab(),id="clean";await a.addBook(book(id));await a.saveChapters(id,[ch(id)]);await a.saveProgress(pos(id));await a.saveAnnotations([note(id),note(id,2)]);await a.saveRawFile(id,new ArrayBuffer(12));
 assert.equal((await a.loadRawFile(id)).byteLength,12);await a.deleteBook(id);const b=tab();await b.hydrateReadingStorage();
 assert.deepEqual(b.loadBooks(),[]);assert.deepEqual(await b.loadChapters(id),[]);assert.equal(await b.loadProgress(id),null);assert.deepEqual(await b.loadAnnotations(id,0),[]);assert.equal(await b.loadRawFile(id),null);
});
test("RE32 匯入當下與重開書架排序顛倒",async()=>{
 const a=tab();await a.addBook(book("early"));await a.addBook(book("late",late));const ids=()=>a.loadBooks().map((x:any)=>x.id);const first=ids();await a.hydrateReadingStorage();assert.deepEqual(ids(),["late","early"]);assert.deepEqual(first,ids());
});
test("RE33 只存一筆新批註會讓原有的暫時不見",async()=>{
 const id="cold";const a=tab(),b=tab();await a.addBook(book(id));await a.saveAnnotation(note(id));await b.saveAnnotation(note(id,2));
 const fresh=await tab().loadAnnotations(id,0);assert.equal(fresh.length,2);assert.equal((await b.loadAnnotations(id,0)).length,2);
});
test("RE34 讀取慢於寫入導致進度回退",async()=>{
 const id="slow",a=tab(),b=tab(),start=wait(),gate=wait();await a.addBook(book(id));await a.saveProgress(pos(id,1));
 const get=b.db.progress.get.bind(b.db.progress);b.db.progress.get=async(key:string)=>{const value=await get(key);start.finish();await gate.pending;return value};
 const loading=b.loadProgress(id);await start.pending;await b.saveProgress(pos(id,6));gate.finish();await loading;assert.equal((await tab().loadProgress(id)).scrollPosition,6);assert.equal((await b.loadProgress(id)).scrollPosition,6);
});
test("RE35 刪書後另一頁進度仍在",async()=>{
 const id="tpos",a=tab(),b=tab();await a.addBook(book(id));await a.saveProgress(pos(id,7));await b.deleteBook(id);await a.hydrateReadingStorage();assert.ok(!a.loadBooks().some((x:any)=>x.id===id));assert.equal(await a.loadProgress(id),null);
});
test("RE36 刪書後另一頁仍有舊章節",async()=>{
 const id="tch",a=tab(),b=tab();await a.addBook(book(id));await a.saveChapters(id,[ch(id)]);await b.deleteBook(id);await a.hydrateReadingStorage();assert.deepEqual(await a.loadChapters(id),[]);
});
test("RE37 刪批註後另一頁仍能讀到",async()=>{
 const id="tn",a=tab(),b=tab();await a.addBook(book(id));await a.saveAnnotation(note(id));await b.deleteAnnotation(note(id).id);await a.hydrateReadingStorage();assert.deepEqual(await tab().loadAnnotations(id,0),[]);assert.deepEqual(await a.loadAnnotations(id,0),[]);
});
test("RE38 批註晚到重建已刪書資料",async()=>{
 const id="gone-note",a=tab();await a.addBook(book(id));await a.deleteBook(id);await a.saveAnnotations([note(id)]).catch(()=>{});assert.deepEqual(await tab().loadAnnotations(id,0),[]);
});
test("RE39 晚到的進度重建已刪書資料",async()=>{
 const id="gone-prog",a=tab();await a.addBook(book(id));await a.deleteBook(id);await a.saveProgress(pos(id,9)).catch(()=>{});assert.equal(await tab().loadProgress(id),null);
});
test("RE40 晚到的頁面重建已刪書資料",async()=>{
 const id="gone-ch",a=tab();await a.addBook(book(id));await a.deleteBook(id);await a.saveChapters(id,[ch(id)]).catch(()=>{});assert.deepEqual(await tab().loadChapters(id),[]);
});
test("RE41 改書名把已刪的書放回來",async()=>{
 const id="gone",a=tab();await a.addBook(book(id));await a.deleteBook(id);await a.updateBook({...book(id),title:"晚到的書名"}).catch(()=>{});await a.hydrateReadingStorage();assert.ok(!a.loadBooks().some((x:any)=>x.id===id));
});
test("RE42 刪書第二階段失敗、書與內容分離",async()=>{
 const id="partial",a=tab();await a.addBook(book(id));await a.saveChapters(id,[ch(id)]);a.db.chapters.where=()=>{throw Error("模擬 I/O 失敗")};
 await assert.rejects(a.deleteBook(id),/I\/O/);const b=tab();await b.hydrateReadingStorage();assert.equal((await b.loadChapters(id)).length,1);assert.ok(b.loadBooks().some((x:any)=>x.id===id));
});
test("RE43 原始檔刪除失敗還回報成功",async()=>{
 const id="pdf-left",a=tab();await a.addBook({...book(id),format:"pdf"});await a.saveRawFile(id,new ArrayBuffer(32));
 const open=indexedDB.open;let failed=false;
 try{
  indexedDB.open=function(name:string,...args:any[]){if(name==="reading-raw-files")throw Error("原始檔忙碌");return (open as any).call(this,name,...args)} as any;
  await a.deleteBook(id).catch(()=>{failed=true});
 }finally{indexedDB.open=open}
 assert.equal((await tab().loadRawFile(id)).byteLength,32);assert.ok(failed);
});
test("RE44 章節排序同分，重建重複出現",async()=>{
 const a=tab(),id="dup";await a.addBook(book(id));await a.saveChapters(id,[ch(id),ch(id,"新版","dup2")]);assert.equal((await tab().loadChapters(id)).length,1);
});
test("RE45 含冒號的書號批次儲存後顯示空",async()=>{
 const a=tab(),id="lib:8";await a.addBook(book(id));await a.saveAnnotations([note(id)]);assert.equal((await tab().loadAnnotations(id,0)).length,1);assert.equal((await a.loadAnnotations(id,0)).length,1);
});
test("RE46 批註被原陣列原地修改",async()=>{
 const a=tab(),id="same-array";await a.addBook(book(id));await a.saveAnnotation(note(id));const before=await a.loadAnnotations(id,0);await a.saveAnnotation(note(id,2));assert.equal(before.length,1);
});
test("RE47 讀取回來的設定不限制重試次數",()=>{
 const a=tab();a.saveReadingInteractionConfig({...a.DEFAULT_READING_INTERACTION_CONFIG,annotationRetryCount:"3"});assert.equal(a.loadReadingInteractionConfig().annotationRetryCount,3);
});
test("RE48 載入重試數沒有界限",()=>{
 const a=tab();a.saveReadingInteractionConfig({...a.DEFAULT_READING_INTERACTION_CONFIG,annotationRetryCount:6});assert.ok(a.loadReadingInteractionConfig().annotationRetryCount<=5);
});
