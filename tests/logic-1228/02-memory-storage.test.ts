import "../memory/helpers/env";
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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>={}) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync(file.includes("/")?file:"components/memory/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??fallback,...Object.values(env));
  return {
    render(props:Record<string,any>) {
      cursor=0;
      const root=out[name](props);
      for(const fn of effects.splice(0)) fn();
      const nodes:any[]=[];
      function walk(node:any) {
        if(Array.isArray(node)) return node.forEach(walk);
        if(!node?.props) return;
        nodes.push(node); walk(node.props.children);
      }
      walk(root);return nodes;
    },
    close(){for(const slot of slots) slot?.cleanup?.();}
  };
}
import {newChar,put,setModel,kind} from "../memory/helpers/memory-kit";
import {idbFaults} from "../memory/helpers/fake-idb";
import * as db from "../../lib/memory-storage";
import {localFn} from "./extract";
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import * as undo from "../../lib/memory-delete-backup";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
import {saveIfUnchanged,coreOrder} from "../../lib/memory-patch";
import * as busy from "../../lib/memory-busy";
import {maintenanceDue} from "../../lib/memory-maintenance";
const deps={remove:db.deleteMemoryEntry,save:db.saveMemoryEntry,removeAll:db.deleteMemoryEntries};
const entry=(id:string,n:string)=>put(id,id+n,n);
const current=(id:string)=>db.loadMemoryEntries(id);
async function broken(fn:()=>Promise<any>){
 idbFaults.open=()=>true;try{await fn();return "ok"}catch{return "error"}finally{delete idbFaults.open}
}
test("對照 嚴格讀取拒絕開庫失敗",async()=>assert.equal(await broken(()=>db.loadMemoryEntries("gone",{strict:true})),"error"));
test("ME01 單筆開庫失敗不能當已刪除",async()=>{
 const {id}=newChar(),a=await entry(id,"A");
 const result=await broken(()=>db.deleteMemoryEntry(a.id));
 assert.deepEqual([result,(await current(id)).length],["error",1]);
});
test("ME02 整批開庫失敗不能當已刪除",async()=>{
 const {id}=newChar(),a=await entry(id,"A"),b=await entry(id,"B");
 const result=await broken(()=>undo.deleteWithBackup(id,[a,b],deps));
 assert.deepEqual([result,(await current(id)).length],["error",2]);
});
test("ME03 整批刪角色記憶前讀不到，應停下來",async()=>{
 const {id}=newChar();await entry(id,"A");
 const result=await broken(()=>cleanupDeletedCharacter({id,name:"甲"},true,{...deps,load:db.loadMemoryEntries,cleanup:async()=>{}}));
 assert.deepEqual([result,(await current(id)).length],["error",1]);
});
test("ME04 交易失敗還留下不存在的復原記錄",async()=>{
 const {id}=newChar(),a=await entry(id,"A");
 idbFaults.op=op=>{if(op==="delete")throw Error("刪除中止")};
 try{await assert.rejects(()=>undo.deleteWithBackup(id,[a],deps),/刪除中止/)}finally{delete idbFaults.op}
 assert.deepEqual([(await current(id)).length,undo.loadDeleteRecords(id).length],[1,0]);
});
test("ME05 復原第一批時新刪一批，第二批備份不能消失",async()=>{
 const {id}=newChar(),a=await entry(id,"A"),b=await entry(id,"B");
 await undo.deleteWithBackup(id,[a],deps);
 await undo.restoreDeleted(id,{...deps,save:async x=>{await undo.deleteWithBackup(id,[b],deps);return deps.save(x)}});
 assert.deepEqual(undo.loadDeleteRecords(id).flatMap(r=>r.entries.map(e=>e.content)),["B"]);
});
test("ME06 復原中途失敗，重試不能覆蓋已手動修正的第一筆",async()=>{
 const {id}=newChar(),a=await entry(id,"A"),b=await entry(id,"B");
 await undo.deleteWithBackup(id,[a,b],deps);
 await assert.rejects(()=>undo.restoreDeleted(id,{...deps,save:x=>x.id===b.id?Promise.resolve(false):deps.save(x)}));
 if((await current(id)).length===0)return;
 await db.saveMemoryEntry({...a,content:"新 A",updatedAt:new Date().toISOString()});
 await undo.restoreDeleted(id,deps);assert.equal((await current(id)).find(x=>x.id===a.id)?.content,"新 A");
});
test("ME07 兩次同時復原不能都報成功",async()=>{
 const {id}=newChar(),a=await entry(id,"A");await undo.deleteWithBackup(id,[a],deps);
 const results=await Promise.all([undo.restoreDeleted(id,deps),undo.restoreDeleted(id,deps)]);
 assert.equal(results.reduce((s,x)=>s+x.restored,0),1);
});
test("ME08 復原視窗開著時別處又刪一筆，要依視窗那次復原",async()=>{
 const {id}=newChar(),a=await entry(id,"A"),b=await entry(id,"B");
 await undo.deleteWithBackup(id,[a],deps);
 const v=mount("delete-restore-row.tsx","DeleteRestoreRow",{"@/lib/ui-accent-colors":{BINDING_ACCENTS:{}},
  "@/lib/memory-storage":db,"@/lib/memory-delete-backup":undo});
 let finish:any;const notice=new Promise(r=>finish=r);const show=()=>v.render({characterId:id,onNotice:finish});
 show();show().find(x=>x.type==="button").props.onClick();
 const dlg=show().find(x=>x.props.onConfirm);await undo.deleteWithBackup(id,[b],deps);
 dlg.props.onConfirm();await notice;
 assert.deepEqual((await current(id)).map(x=>x.content),["A"]);
});
test("ME09 切換刪除目標時數量讀失敗，不顯示上一位的數字",async()=>{
 const v=mount("components/character/delete-memories-option.tsx","DeleteMemoriesOption",{"@/lib/memory-storage":{
  getMemoryCount:async(id:string)=>{if(id==="a")return 39;throw Error("讀不到")}}});
 const show=(characterId:string)=>v.render({characterId});
 show("a");await tick();assert.ok(show("a").length);show("b");await tick();assert.equal(show("b").length,0);
});
test("ME10 同一批對同一筆的兩次更新都要保留",async()=>{
 const {id}=newChar(),a=await entry(id,"A");
 await db.saveMemoryBatch([],[{id:a.id,change:x=>({...x,tags:["新"]})},{id:a.id,change:x=>({...x,importance:1})}]);
 const [s]=await current(id);assert.deepEqual([s.tags,s.importance],[["新"],1]);
});
test("ME11 只提供 more 時不能成功卻沒存",async()=>{
 const {id}=newChar(),a=await entry(id,"A");
 const ok=await db.saveMemoryBatch([],[],()=>[{...a,id:a.id+"B"}]);
 assert.ok(!ok||(await current(id)).length===2);
});
const early="2025-01-01T00:00:00+08:00",late="2024-12-31T17:00:00.000Z";
test("ME12 混時區記憶要按真正時間排",async()=>{
 const {id}=newChar();await put(id,id+"A","早",{createdAt:early});await put(id,id+"B","晚",{createdAt:late});
 assert.deepEqual((await current(id)).map(x=>x.content),["早","晚"]);
});
test("ME13 核心提煉不能漏掉跨時區的較新編輯",async()=>{
 const {id}=newChar(),a=await entry(id,"A");
 assert.equal(coreOrder({...a,createdAt:early,metadata:{contentEditedAt:late}}),late);
});
test("ME14 日期被修正後，舊快照不能把日期蓋回去",async()=>{
 const {id}=newChar(),a=await entry(id,"A");
 await db.saveMemoryEntry({...a,createdAt:early});
 await saveIfUnchanged({...a,importance:1},a);
 assert.equal((await current(id))[0].createdAt,early);
});
test("對照 忙碌可巢狀，到期前一毫秒和剛好滿一小時",()=>{
 busy.markMemoryBusy("a");busy.markMemoryBusy("a");busy.unmarkMemoryBusy("a");
 assert.equal(busy.isMemoryBusy("a"),true);busy.unmarkMemoryBusy("a");assert.equal(busy.isMemoryBusy("a"),false);
 assert.deepEqual([0,3599999,3600000].map(d=>maintenanceDue(1,d+1)),[false,false,true]);
});
test("對照 0、1、10、11 批及找不到批號，拒絕覆蓋新文字",async()=>{
 const {id}=newChar();assert.equal(await undo.deleteWithBackup(id,[],deps),null);
 for(let i=1;i<=11;i++){
  const a=await entry(id,String(i));await undo.deleteWithBackup(id,[a],deps);
  assert.equal(undo.loadDeleteRecords(id).length,Math.min(i,10));
 }
 assert.equal((await undo.restoreDeleted(id,deps,"gone")).restored,0);
 const a=await entry(id,"A");await db.saveMemoryEntry({...a,content:"B"});assert.equal(await saveIfUnchanged(a,a),false);
});
