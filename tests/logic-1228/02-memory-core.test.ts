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
import * as cog from "../../lib/memory-cognition";
import * as core from "../../lib/core-memory-builder";
import * as version from "../../lib/core-memory-versions";
import * as types from "../../lib/memory-types";
import {withMemoryDate} from "../../lib/memory-date-edit";
const run=(id:string)=>core.runCoreMemoryPipeline(id,"阿澈");
const latest=async(id:string)=>version.previousCoreText(await db.loadMemoryEntriesByType(id,"core"));
test("ME84 提煉時改過上一版核心不應再用舊內容取代",async()=>{
 const {id}=newChar();const a=await put(id,"mem_core_"+id,"舊核心",{type:"core",metadata:{coreVersion:1}});
 await put(id,id,"一起買了花");setModel(async p=>{if(kind(p)!=="core")return '{"promises":[]}';
  await db.saveMemoryEntry({...a,content:"人工修正",metadata:{...a.metadata,origin:"user_edited",editedByUser:true}});return "照舊核心寫的"});
 await run(id);assert.equal(await latest(id),"人工修正");
});
test("ME85 提煉時改了紀念日也要擋下舊日期",async()=>{
 const {id}=newChar();const a=await put(id,id,"紀念日",{createdAt:"2024-02-28T10:00:00Z"});
 setModel(async p=>{if(kind(p)!=="core")return '{"promises":[]}';
 await db.saveMemoryEntry(withMemoryDate(a,"2024-02-29","Asia/Taipei",new Date().toISOString()));return "紀念日是二月二十八"});
 await run(id);assert.doesNotMatch(await latest(id),/二十八/);
});
test("ME86 認知整理失敗，重試卻不補欠的部分",async()=>{
 const {id}=newChar();await put(id,id,"我還欠一個約定");let n=0;
 setModel(p=>kind(p)==="core"?"新的核心":++n===1?"invalid":'{"promises":["我還欠一個約定"]}');
 await run(id);if(db.getCognitionBehind(id)===null)throw Error("未設落後");
 await run(id);assert.equal(db.getCognitionBehind(id),null);
});
test("ME87 清空核心後達門檻仍不自動重建",async()=>{
 const {id}=newChar({},{autoBuildCoreEnabled:true,coreSummarizationInterval:1});await put(id,id,"我和小滿約好看海");
 db.setLastCoreSummarizedTimestamp(id,new Date().toISOString());
 setModel(p=>kind(p)==="core"?"看海":'{"promises":[]}');await core.maybeRunCoreMemoryPipeline(id,"阿澈");
 assert.equal(await latest(id),"看海");
});
test("ME88 第 21 筆搬家記憶不能因為排在前 20 筆前面就永遠跳過",async()=>{
 const {id}=newChar();for(let i=0;i<21;i++)await put(id,id+"-"+i,"原文第"+i+"號",{createdAt:new Date(Date.UTC(2024,0,i+1)).toISOString(),importance:i/20,metadata:{origin:"import",importId:"x"}});
 const prompts:string[]=[];setModel(p=>{if(kind(p)!=="core")return '{"promises":[]}';prompts.push(p);return "新核心"});
 await run(id);await run(id);assert.ok(prompts.some(p=>p.includes("原文第0號")));
});
test("ME89 改變喜好為反義不該沿用九次印證",()=>{
 const a=cog.mergeCognitionBlock([{text:"我很喜歡在晚上喝紅茶",seen:9}],["我很不喜歡在晚上喝紅茶"],8);
 assert.equal(a[0].seen,1);
});
test("ME90 空物件不能讓整批約定清空",async()=>{
 const {id}=newChar();await cog.saveCognitionBlock(id,"promises",[{text:"一起登山"}]);setModel(()=>'{"promises":[{}]}');
 await cog.rewriteCognition(id,"甲","- 我在上課");assert.equal((await cog.loadCognitionState(id)).promises.length,1);
});
test("ME91 引用編號存在但原文完全無關，不能變成承諾",async()=>{
 const {id}=newChar();setModel(()=>'{"promises":[{"text":"小滿答應帶我去冰島","from":["N1"]}]}');
 await cog.rewriteCognition(id,"甲","- 我在陽台澆花");assert.deepEqual((await cog.loadCognitionState(id)).promises,[]);
});
test("ME92 沒附出處的反義新說法不應覆蓋舊偏好",async()=>{
 const {id}=newChar();const text="小滿喜歡在晚上喝紅茶";
 await cog.saveCognitionBlock(id,"user_likes",[{text}]);setModel(()=>'{"user_likes":["小滿不喜歡在晚上喝紅茶"]}');
 await cog.rewriteCognition(id,"甲","- 我在陽台澆花");assert.equal((await cog.loadCognitionState(id)).user_likes[0].text,text);
});
test("ME93 側寫只送單欄更新不能清掉省略的舊欄",async()=>{
 const {id}=newChar();await cog.saveProfile(id,{habits:"走樓梯",values:"重視誠實"});
 setModel(()=>'{"promises":[],"profile":{"habits":"走樓梯"}}');await cog.rewriteCognition(id,"甲","- 走樓梯");
 assert.equal((await cog.loadProfile(id)).profile.values,"重視誠實");
});
test("ME94 側寫清掉一個字的偏好也該擋住",async()=>{
 const {id}=newChar();await cog.saveProfile(id,{values:"愛"});await cog.saveProfile(id,{}, {by:"values"});
 await cog.saveProfile(id,{values:"愛"});assert.equal((await cog.loadProfile(id)).profile.values,undefined);
});
test("ME95 手動輸入可到 200 字，重開不該少成 120 字",async()=>{
 const {id}=newChar(),text="文".repeat(200);await cog.saveCognitionBlock(id,"user_now",[{text,manual:true}]);
 assert.equal((await cog.loadCognitionState(id)).user_now[0].text,text);
});
function panel(over:any={}){
 const notices:any[]=[];const v=mount("memory-cognition-panel.tsx","MemoryCognitionPanel",{"@/lib/memory-types":types,
  "@/lib/memory-cognition":{loadCognitionState:async()=>cog.readCognitionState([]),...over}});
 const show=(characterId="a")=>v.render({characterId,onNotice:(n:string)=>notices.push(n)});
 const editor=(id="a")=>show(id).find(x=>x.props.onDraft)?.props;
 const add=async()=>{show();await tick();show().find(x=>x.props["aria-label"]==="新增使用者近況").props.onClick();editor().onDraft("甲的私事")};
 return {show,editor,add,notices};
}
test("ME96 常駐清單載入失敗不能永遠顯示載入中",async()=>{
 const v=panel({loadCognitionState:async()=>{throw Error("失敗")}});v.show();await tick();
 assert.ok(v.notices.length||!v.show().some(x=>x.props.children==="載入中..."));
});
test("ME97 常駐認知新增失敗仍要留草稿",async()=>{
 const v=panel({saveCognitionBlock:async()=>{throw Error("失敗")}});await v.add();await v.editor().onSubmit();
 if(!v.notices.length)throw Error("未提交");assert.equal(v.editor()?.draft,"甲的私事");
});
test("ME98 同一元件換角色不能把甲的內容存給乙",async()=>{
 const saved:any[]=[];const v=panel({saveCognitionBlock:async(...x:any[])=>saved.push(x)});await v.add();
 v.show("b");await tick();await v.editor("b")?.onSubmit();assert.deepEqual(saved,[]);
});
test("ME99 中文輸入法確認選字的 Enter 不能直接存檔",()=>{
 let n=0;const v=mount("memory-cognition-panel.tsx","TextEditor",{});
 v.render({draft:"ㄅ",onSubmit:()=>n++}).find(x=>x.type==="input").props.onKeyDown({key:"Enter",isComposing:true,nativeEvent:{isComposing:true}});
 assert.equal(n,0);
});
test("ME100 角色名含 $& 時不能被替代成巨集",async()=>{
 const {id}=newChar();let prompt="";setModel(p=>{prompt=p;return '{"user_now":[]}'});
 await cog.rewriteCognition(id,"花$&草","- 我在澆花");assert.doesNotMatch(prompt,/花\{\{char\}\}草/);
});
test("對照 手動保留、明確空陣列、側寫歷史保留 3 筆",async()=>{
 const {id}=newChar();await cog.saveCognitionBlock(id,"promises",[{text:"手動",manual:true},{text:"自動"}]);
 setModel(()=>'{"promises":[]}');await cog.rewriteCognition(id,"甲","- 我在澆花");
 assert.deepEqual((await cog.loadCognitionState(id)).promises.map(x=>x.text),["手動"]);
 for(let i=0;i<=4;i++)await cog.saveProfile(id,{habits:"第"+i},{by:"habits"});
 assert.equal((await cog.loadProfile(id)).history.length,3);
});
