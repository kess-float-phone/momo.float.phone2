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
  const react={startTransition:(fn:Function)=>fn(),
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
import * as imp from "../../lib/memory-import";
import * as runner from "../../lib/memory-import-runner";
import * as sc from "../../lib/memory-scoring";
import * as rooms from "../../lib/memory-rooms";
import * as cons from "../../lib/memory-consolidation";
import {saveCharacters} from "../../lib/character-storage";
import {markCharacterDeleted} from "../../lib/gone";
const model=JSON.stringify([{content:"我去南投拍星空",importance:3}]);
const start=(id:string)=>runner.startMemoryImport(id,"甲","我去南投拍星空");
const fresh=()=>newChar({},{vectorRecallEnabled:false});
test("ME31 搬家混用 text 和 content 不能拿走別條日期",()=>{
 const list=imp.parseImportItems('[{"text":"早","date":"2024-01-01"},{"content":"晚","date":"2025-02-01"}]');
 assert.deepEqual(list!.map(x=>x.date),["2024-01-01","2025-02-01"]);
});
test("ME32 搬家不收平年二月二十九",()=>assert.equal(imp.parseImportItems('[{"content":"早","date":"2025-02-29"}]')![0].date,undefined));
test("ME33 搬家清理不要拆掉家庭表情",()=>assert.equal(imp.cleanImportText(" 👩‍👩‍👧‍👧 "),"👩‍👩‍👧‍👧"));
test("ME34 搬家四千字切點不拆表情",()=>assert.ok(imp.chunkImportText("甲".repeat(3999)+"😀").every(s=>s.isWellFormed())));
test("ME35 搬家等模型時刪角色，不能再寫長期記憶",async()=>{
 const {id}=fresh();setModel(()=>{markCharacterDeleted(id);saveCharacters([]);return model});
 await start(id);assert.equal((await db.loadMemoryEntries(id)).length,0);
});
test("ME36 搬家時讀既有記憶失敗不能重覆建檔",async()=>{
 const {id}=fresh();await put(id,id,"我去南投拍星空");
 idbFaults.open=()=>true;setModel(()=>{delete idbFaults.open;return model});
 try{await start(id)}catch{}finally{delete idbFaults.open}
 assert.equal((await db.loadMemoryEntries(id)).length,1);
});
test("ME37 同一人兩次開始搬家不能因為都先讀到空而重複",async()=>{
 const {id}=fresh();let n=0,release:any;
 const gate=new Promise<void>(r=>release=r);
 const timer=setTimeout(()=>release(),1000);
 setModel(async()=>{if(++n===2)release();await gate;return model});
 await Promise.allSettled([start(id),start(id)]);clearTimeout(timer);
 assert.equal((await db.loadMemoryEntries(id)).length,1);
});
test("ME38 移除搬家刪除失敗時不能先把記憶從盒中踢掉",async()=>{
 const {id}=fresh();const a=await put(id,id,"一",{metadata:{origin:"import",importId:"batch"}});
 await put(id,id+"box","盒",{metadata:{origin:"box",memberIds:[a.id]}});
 idbFaults.op=op=>{if(op==="delete")throw Error("失敗")};
 try{await assert.rejects(()=>runner.removeMemoryImport(id,"batch"),/失敗/)}finally{delete idbFaults.op}
 assert.deepEqual((await db.loadMemoryEntries(id)).find(x=>x.content==="盒")?.metadata?.memberIds,[a.id]);
});
const paste="甲".repeat(4000)+"\n\n第二批";
async function form(result:any){
 let end:any;const done=new Promise(r=>end=r);
 const view=mount("memory-import-row.tsx","MemoryImportRow",{"@/lib/ui-accent-colors":{BINDING_ACCENTS:{}},
  "@/lib/memory-storage":db,"@/lib/memory-import":imp,"@/lib/memory-import-runner":{resolveImportApiConfig:()=>({}),startMemoryImport:async()=>result}});
 const show=(id="a")=>view.render({characterId:id,characterName:id,onNotice:end});
 const field=(id="a")=>show(id).find(x=>x.type==="textarea");
 show().find(x=>x.type==="button").props.onClick();field().props.onChange({target:{value:paste}});
 const confirm=async()=>{show().find(x=>x.props.children==="開始整理").props.onClick();
  show().find(x=>x.props.confirmLabel==="開始").props.onConfirm();return done};
 return {field,show,confirm};
}
test("ME39 搬家部分失敗要保留可重試的原文",async()=>{
 const v=await form({success:true,added:1,failedParts:1});await v.confirm();
 assert.match(v.field().props.value,/第二批/);
});
test("ME40 沿用元件換人後不能把甲的搬家草稿帶給乙",async()=>{
 const v=await form({});v.show("b");assert.ok(!v.field("b")?.props.value);
});
test("對照 搬家全部失敗保留原文，全部成功清空",async()=>{
 for(const success of [false,true]){const v=await form({success,added:Number(success),failedParts:0});await v.confirm();assert.equal(v.field().props.value,success?"":paste)}
 assert.equal(imp.cleanImportText("  \r\n　"),"");assert.equal(imp.cleanImportText("字".repeat(50001)).length,50000);
 assert.deepEqual(imp.chunkImportText("字".repeat(4001)).map(s=>s.length),[4000,1]);
});
test("ME41 外部清除搜尋後，舊輸入不能又被送出",()=>{
 let job:any=null;const commits:string[]=[];
 const v=mount("memory-search-input.tsx","MemorySearchInput",{},{setTimeout:(fn:any)=>job=fn,clearTimeout:()=>job=null});
 const input=(value:string)=>v.render({value,onCommit:(s:string)=>commits.push(s)}).find(x=>x.type==="input");
 input("甲").props.onChange({target:{value:"甲的秘密"}});input("");input("");job?.();assert.deepEqual(commits,[]);
});
test("ME42 反芻放不下時不能先犧牲原有名額",async()=>{
 const {id}=fresh(),now=Date.now();const a=await put(id,id,"早",{createdAt:new Date(now).toISOString()});
 const b=await put(id,id+"B","甲".repeat(200),{metadata:{room:"unresolved"}});
 const picked=sc.rankLongTermMemories([a,b],{limit:1,tokenBudget:10,estimateTokens:s=>s.length,now,rng:()=>0,ruminationChance:1});
 assert.deepEqual(picked.map(x=>x.id),[id]);
});
test("ME43 空白重要度不應把同批的一分推到最高",()=>{
 const items=sc.parseSummaryItems('[{"content":"甲","importance":1},{"content":"乙","importance":"  "}]')!;
 assert.deepEqual(items.map(x=>x.importance),[0,0.5]);
});
test("ME44 去掉 JSON 尾逗號不能連正文裡的逗號也拿掉",()=>{
 assert.equal(sc.parseSummaryItems('[{"content":"[蘋果,]"},]')![0].content,"[蘋果,]");
});
test("ME45 過長記憶分段切點不能留半顆表情",()=>{
 const parts=sc.splitLongItems([{content:"a".repeat(2999)+"😀",tags:[],importance:0.5}]);
 assert.ok(parts.every(p=>p.content.isWellFormed()));
});
test("ME46 非空而全部無效的認知項目不應轉成明確清空",()=>{
 assert.equal(sc.parseCognitionBlocks('{"promises":[{"wrong":1}]}',["promises"]),null);
});
test("ME47 沒有真正搬動的記憶不能算已搬",async()=>{
 const {id}=fresh(),a=await put(id,id,"早",{importance:1});await db.deleteMemoryEntry(id);
 assert.equal((await cons.consolidateRooms(id,[a],{background:true})).moved,0);
});
test("ME48 尚未發生的想起紀錄不應擠掉真正的關鍵字命中",async()=>{
 const {id}=fresh(),a=await put(id,id,"觀星旅行"),b=await put(id,id+"B","下雨");const now=Date.now();
 const list=sc.pickRelatedForSummary([a,b],"觀星旅行",{now,limit:1,recall:{[b.id]:{days:1,last:now+86400000}}});
 assert.equal(list[0].id,a.id);
});
test("ME49 無效時間不能變成已盼了七天",async()=>{
 const {id}=fresh();const a=await put(id,id,"想旅行",{createdAt:"",metadata:{room:"hopes"}});
 assert.equal(cons.planConsolidation([a],{},Date.now()).result.anchored,0);
});
test("ME50 標籤內的空值不能變成字串",()=>{
 assert.deepEqual(sc.parseSummaryItems('[{"content":"蘭花","tags":[null,{},"小夏"]}]')![0].tags,["小夏"]);
});
test("對照 置頂、近況晉升和反芻臨界值",async()=>{
 const {id}=fresh(),now=Date.now();const a=await put(id,id,"想旅行",{importance:0.5,createdAt:new Date(now-86400000).toISOString(),metadata:{pinnedUntil:new Date(now).toISOString()}});
 assert.equal(rooms.isPinned(a,now-1),true);assert.equal(rooms.isPinned(a,now),false);
 assert.deepEqual([0,1].map(t=>cons.planConsolidation([a],{},now+t).result.moved),[0,1]);
 assert.equal(rooms.pickRumination([{...a,metadata:{room:"unresolved"}}],new Set(),()=>0.2,0.2),null);
});
