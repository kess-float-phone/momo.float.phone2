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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>={}) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
    useMemo:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={value:fn(),deps};return slots[i].value;},useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && prev.deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  Object.assign(react,{default:react,useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>{if(props.ref && typeof props.ref==="object" && !props.ref.current)props.ref.current=env.attach?.(props)??null;return {type,props}};
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  modules["@/lib/use-page-draft"]=unit("lib/use-page-draft.ts",{react});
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
        nodes.push(node); walk(node.props.children); if(node.props.rightAction)walk(node.props.rightAction);
      }
      walk(root);return nodes;
    },
    close(){for(const slot of slots) slot?.cleanup?.();}
  };
}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as flow from "../../components/world-builder/generate-flow";
const path="components/world-builder/";
const json=(x:any)=>Response.json(x);
const field=(nodes:any[],type:string)=>nodes.find(n=>n.type==="input"&&n.props.type===type).props;
const click=(n:any[],s:string)=>btn(n,s).onClick();
const change=(n:any,v:any)=>n.onChange({target:{value:v}});
const char=[{id:"a",name:"甲"},{id:"b",name:"乙"}];
function generate(status:any={status:"success",modelUrl:"mock.glb"},opts:any={}){
 const calls:any[]=[],saved:any[]=[],urls=new Set<string>();
 let hidden=false,delay=0;
 const props={characters:char,open:true,categories:["結構","角色"],onClose(){hidden=true},onModelAdded(){}};
 const c=mount(path+"GenerateModal.tsx","GenerateModal",{
  "./generate-flow":flow,"@/lib/kv-db":{kvSet(){},kvGet:()=>"synthetic"},
  "./model-db":{saveModel:async(m:any)=>{saved.push(m);await opts.writing}},
  "./model-optimize":{optimizeModelBlob:async(b:any,o:any)=>{o.onProgress("打包…");return b}},
 },{
  URL:{createObjectURL(){const u="blob:"+urls.size;urls.add(u);return u},revokeObjectURL(u:string){urls.delete(u)}},
  setTimeout:(r:Function,t:number)=>{delay+=t;r()},document:{hidden:false},
  fetch:async(url:string,o:any)=>{
   calls.push({url,body:o?.body});if(opts.fetch)return opts.fetch(url,o,calls);
   if(url.endsWith("/verify"))return json({ok:true,balance:12});
   if(url.includes("/status/"))return json(status);
   if(url==="mock.glb")return new Response("data",{status:opts.dl??200});
   return json({taskId:"task"});
  }
 });
 const render=()=>c.render({...props,open:!hidden}),press=(s:string)=>click(render(),s);
 render();change(render().find(n=>n.props.placeholder?.includes("描述")).props,"  小屋😀\n台北  ");
 const select=(id:string)=>change(render().find(n=>n.type==="select").props,id);
 const image=()=>field(render(),"file").onChange({target:{files:[new File(["input"],"甲.png",{type:"image/png"})]}});
 return {press,select,render,saved,calls,urls,image,delay:()=>delay,show(){hidden=false},avatar(){press("角色化身");select("a");image()},progress:()=>cls(render(),"wb-modal-progress")?.children,run:()=>press("開始生成")};
}
test("對照 連按、收合及重開不重送，去首尾保留中間換行和表情，成品關閉會確認",async()=>{
 const c=generate();const start=btn(c.render(),"開始生成").onClick;const p=start();void start();click(c.render(),"✕");await p;c.show();
 assert.equal(c.calls.filter(x=>x.url.endsWith("/generate")).length,1);assert.equal(JSON.parse(c.calls[0].body).prompt,"小屋😀\n台北");
 c.press("丟棄");assert.ok(c.render().some(n=>n.props.confirmLabel==="丟棄"));
});
for(const [k,status] of [
 ["WD23",{status:"expired"}],["WD24",{status:"banned"}],["WD25",{error:"任務不存在"}],["WD26",{status:"success"}]
] as const)test(k+" 一般任務應處理終止或連續錯誤",async()=>{
 const c=generate(status);await c.run();assert.ok(c.delay()<=24000,String(c.delay())+" "+c.progress());
});
test("對照 動畫任務連續三次無狀態停止，取消後普通任務停止",async()=>{
 const c=generate({error:"任務不存在"});c.avatar();await c.run();assert.equal(c.delay(),24000);assert.match(c.progress(),/任務不存在/);
 const b=generate({status:"cancelled"});await b.run();assert.equal(b.delay(),8000);
});
test("WD27 完成後仍顯示處理中",async()=>{
 const c=generate();await c.run();assert.ok(btn(c.render(),"新增到庫"));assert.doesNotMatch(c.progress()||"",/打包|下載|生成中/);
});
test("WD28 先文字再化身",async()=>{
 const c=generate();await c.run();if(!btn(c.render(),"角色化身").disabled)c.avatar();await c.press("新增到庫");assert.equal(c.saved[0].characterId,undefined);
});
test("WD29 化身切回文字",async()=>{
 const c=generate();c.avatar();await c.run();if(!btn(c.render(),"文字生成").disabled)c.press("文字生成");await c.press("新增到庫");assert.equal(c.saved[0].characterId,"a");
});
test("WD30 化身入庫的分類選擇無效",async()=>{
 const c=generate();c.avatar();await c.run();if(!btn(c.render(),"結構"))return;c.press("結構");await c.press("新增到庫");assert.equal(c.saved[0].category,"結構");
});
test("WD31 連按新增到庫",async()=>{
 const w=wait(),c=generate(undefined,{writing:w.pending});await c.run();const p=c.press("新增到庫");const q=c.press("新增到庫");w.finish();await Promise.all([p,q]);assert.equal(c.saved.length,1);
});
test("WD32 驗證舊 Key 慢回",async()=>{
 const w=wait(),c=generate(undefined,{fetch:()=>w.pending});const p=c.press("驗證");change(field(c.render(),"password"),"new");w.finish(json({ok:true,balance:8}));await p;
 assert.equal(c.render().some(n=>n.props.children==="已連線"),false);
});
test("WD33 改 Key 後仍顯示舊餘額",async()=>{
 const c=generate();await c.press("驗證");change(field(c.render(),"password"),"new");assert.doesNotMatch(c.progress()||"",/12/);
});
test("WD34 切到圖片仍顯示舊任務下載連結",async()=>{
 const c=generate(undefined,{dl:404});await c.run();c.press("圖片生成");assert.equal(cls(c.render(),"wb-modal-link")?.href,undefined);
});
test("WD35 換成另一項生成失敗卻指向原下載",async()=>{
 let n=0;const c=generate(undefined,{fetch:async(url:string)=>url.endsWith("generate")?json(++n===1?{taskId:"1"}:{error:"提交失敗"}):url.includes("/status/")?json({status:"success",modelUrl:"old"}):new Response("",{status:403})});
 await c.run();change(c.render().find(x=>x.props.placeholder?.includes("描述")).props,"另一項");await c.press("重新生成");assert.equal(cls(c.render(),"wb-modal-link")?.href,undefined);
});
test("WD36 同圖預覽反覆建立網址",()=>{
 const c=generate();c.press("圖片生成");c.image();for(let i=0;i<5;i++)c.render();assert.ok(c.urls.size<=1,String(c.urls.size));
});
test("WD37 立繪切人後留在新角色",async()=>{
 const c=generate();c.avatar();c.select("b");await c.run();assert.equal(c.calls.filter(x=>x.url.endsWith("generate")).length,0);
});
test("WD38 中文輸入選字按 Enter",async()=>{
 const c=generate();await c.render().find(x=>x.props.placeholder?.includes("描述")).props.onKeyDown({key:"Enter",isComposing:true,nativeEvent:{isComposing:true}});assert.equal(c.calls.length,0);
});
test("WD39 下載失敗仍有完成的動畫任務可取回",async()=>{
 const c=generate(undefined,{dl:403});c.avatar();await c.run();assert.equal(cls(c.render(),"wb-modal-link")?.href,"mock.glb");
});
test("WD40 生成後入庫名稱只有全形空白",async()=>{
 const c=generate();await c.run();change(c.render().find(n=>n.type==="input"&&n.props.value==="小屋😀\n台北"&&!n.props.placeholder).props,"　");await c.press("新增到庫");assert.notEqual(c.saved[0]?.name.trim(),"");
});
