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
import * as THREE from "three";
import * as store from "../../components/world-builder/scene-store";
const path="components/world-builder/";
const panel=(getModelSize=async()=>[1,2,3])=>{
 const c=mount(path+"PropertyPanel.tsx","PropertyPanel",{three:THREE,"./scene-store":{getModelSize}});
 const calls:any[]=[];const o=store.createSceneObject("blob:object","桌");
 const render=()=>c.render({selected:o,onArray:(...x:any[])=>calls.push(x)});
 cls(render(),"wb-array-toggle").onClick();return {o,calls,render};
};
test("WD60 先選 Y 軸後才載入尺寸",async()=>{
 const w=wait(),a=panel(()=>w.pending);btn(a.render(),"Y").onClick();a.render();w.finish([1,2,3]);await tick();
 cls(a.render(),"wb-array-apply").onClick({});assert.deepEqual(a.calls[0].slice(1),[1,3,2]);
});
test("WD61 旋轉後仍顯示原外框",async()=>{
 const a=panel();a.o.rotation=[0,0,Math.PI/2];a.render();await tick();const dims=a.render().filter(n=>n.props.className==="wb-size-tag").map(n=>n.props.children.at(-1));assert.deepEqual(dims,["2.00","1.00","3.00"]);
});
test("WD62 間距顯示與套用不一致",async()=>{
 const a=panel(async()=>[1.234,2,3]);await tick();const r=a.render();cls(r,"wb-array-apply").onClick({});assert.equal(a.calls[0].at(-1),Number(cls(r,"wb-spacing-input num-field").value));
});
test("WD63 觸控中斷後面板仍移動",async()=>{
 const a=panel();const h=cls(a.render(),"wb-float-header");h.onPointerDown({pointerId:1,clientX:10,clientY:10,target:{setPointerCapture(){}}});h.onPointerCancel?.({pointerId:1});h.onPointerMove({clientX:20,clientY:20,buttons:0});assert.equal(cls(a.render(),"wb-float-panel").style.transform,"translate(0px, 0px)");
});
test("WD64 單軸最小值收起後超界",()=>{
 const a=panel();a.o.scale=[0.05,1,1];const p=cls(a.render(),"wb-scale-slider");assert.ok(p.value>=p.min);
});
test("WD65 極大間距使末端超出可表示範圍",()=>{
 const a=panel();cls(a.render(),"wb-spacing-input num-field").onChange({target:{value:"1e308"}});cls(a.render(),"wb-array-apply").onClick({});assert.ok(a.calls.every(x=>Number.isFinite(x[3]*(x[2]-1))));
});
test("WD66 面板移動後取消選取再選仍超出螢幕",()=>{
 const a=panel();const h=cls(a.render(),"wb-float-header");h.onPointerDown({pointerId:1,clientX:175,clientY:129,target:{setPointerCapture(){}}});h.onPointerMove({clientX:359,clientY:659});h.onPointerUp();a.o.id="other";assert.notEqual(cls(a.render(),"wb-float-panel").style.transform,"translate(184px, 530px)");
});
for(const [k,x] of [["WD67","1,000"],["WD68","１２"],["WD69","2\n3"]])test(k+" 非標準數字間距 "+x.trim().replace("\n","↲"),()=>{
 const a=panel();cls(a.render(),"wb-spacing-input num-field").onChange({target:{value:x}});cls(a.render(),"wb-array-apply").onClick({currentTarget:{}});assert.equal(a.calls.length,0);
});
const response=(x:any,init?:any)=>Response.json(x,init);
function route(dir:string,reply:any={data:{task_id:"t",image_token:"u"}}){
 const list:any[]=[];
 const m=unit("app/api/tripo/"+dir+"/route.ts",{"next/server":{NextResponse:{json:response}},...Object.fromEntries(["../proxy-fetch","../../proxy-fetch"].map(key=>[key,{tripoFetch:async(u:string,o:any)=>{list.push(o);return response(reply)}}]))});
 return {list,post:(body:any)=>m.POST(new Request("http://localhost",{method:"POST",body:body instanceof FormData?body:JSON.stringify(body)}),{params:Promise.resolve({taskId:"t"})})};
}
test("對照 0 不限面數，中文檔名與多視角，一般動畫缺任務應擋",async()=>{
 const r=route("generate");const form=new FormData();form.set("apiKey","test");form.set("faceLimit","0");for(const name of ["正面😀.jpg","側面.jpg"])form.append("files",new File(["file"],name,{type:"image/jpeg"}));
 await r.post(form);assert.equal(r.list[0].body.get("file").name,"image_0.jpg");assert.deepEqual(JSON.parse(r.list[2].body),{type:"multiview_to_model",files:Array(2).fill({type:"jpg",file_token:"u"})});
 assert.equal((await route("animate").post({mode:"rig",apiKey:"test"})).status,400);
});
for(const [k,n] of [["WD70",1],["WD71",2]] as const)test(k+" PNG 上傳類型",async()=>{
 const q=route("generate"),f=new FormData();f.append("apiKey","test");
 for(let i=0;i<n;i++)f.append("files",new File([Uint8Array.of(137,80,78,71)],"圖.png",{type:"image/png"}));
 await q.post(f);const p=JSON.parse(q.list.at(-1).body);assert.equal((p.file??p.files[0]).type,"png");
});
test("WD72 查詢餘額與狀態去空白方式不一致",async()=>{
 const a=route("verify"),b=route("status/[taskId]");await a.post({apiKey:"  test  "});await b.post({apiKey:"  test  "});assert.equal(a.list[0].headers.Authorization,b.list[0].headers.Authorization);
});
test("WD73 查詢服務未授權被顯示任務不存在",async()=>{
 const r=route("status/[taskId]",{code:401,message:"invalid key"});const res=await r.post({apiKey:"wrong"});assert.notEqual((await res.json()).error,"任務不存在");
});
test("WD74 空白描述不應送單",async()=>{
 const r=route("generate");await r.post({apiKey:"test",prompt:"  "});assert.equal(r.list.length,0);
});
test("WD75 節省額度的輸入攔截要一致",async()=>{
 const r=route("generate");const f=new FormData();f.append("files",new File(["png"],"a.png"));f.append("faceLimit","1,000");f.append("apiKey","test");await r.post(f);assert.notEqual(JSON.parse(r.list.at(-1)?.body??"{}").face_limit,1);
});
