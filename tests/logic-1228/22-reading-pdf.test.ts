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
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>{if(props.ref && typeof props.ref==="object" && !props.ref.current)props.ref.current=env.attach?.(props)??null;return {type,props}};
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
        nodes.push(node); walk(node.props.children);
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
import * as lang from "../../lib/bilingual-text";
class El extends EventTarget {
 dataset:any={};style:any={};children:any[]=[];className="";clientWidth=350;clientHeight=600;scrollLeft=0;scrollTop=0;scrollHeight=4800;parent?:El;
 constructor(public tag="div"){super()}
 getContext(){return {}}
 getBoundingClientRect(){const top=this.dataset.page?(Number(this.dataset.page)-1)*700:0;const height=this.dataset.page?700:this.clientHeight;return {top,left:0,width:this.clientWidth,height,bottom:top+height}}
 appendChild(x:any){x.parent=this;this.children.push(x)}
 append(...xs:any[]){xs.forEach(x=>this.appendChild(x))}
 replaceChildren(...xs:any[]){this.children=[];this.append(...xs.flatMap(x=>x.tag==="frag"?x.children:[x]))}
 querySelector(s:string){return this.children.find(x=>s.startsWith("canvas")?x.tag==="canvas":x.dataset.page===s.split('"')[1])}
 querySelectorAll(s:string){return this.children.filter(x=>x.className===s.slice(1))}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this)}
}
const touch=(type:string,n:number)=>Object.assign(new Event(type),{touches:[{clientX:0,clientY:0},{clientX:n,clientY:0}]});
function pdf(opts:any={}){
 const log={destroy:0,rendered:[] as number[],obs:[] as any[],total:[] as number[],seen:[] as number[],jumps:0,scrolls:[] as any[],scripts:[] as any[]};
 const wrapper=new El(),root=Object.assign(new El(),{scrollTo:(o:any)=>log.scrolls.push(o)}),container=Object.assign(new El(),{closest:()=>root});
 const doc={numPages:6,destroy:()=>{log.destroy++},getPage:async(n:number)=>{
 await opts.page?.(n);
 return {getViewport:({scale}:any)=>({width:350*scale,height:700*scale}),render:()=>{log.rendered.push(n);return {promise:Promise.resolve()}}}}};
 const lib={getDocument:()=>({promise:opts.load?opts.load(doc):Promise.resolve(doc)})};
 const scroll=unit("lib/dom-scroll.ts",{"./power-save":{isPowerSaving:()=>!!opts.power}});
 const win=Object.assign(new EventTarget(),{devicePixelRatio:1,pdfjsLib:opts.script?undefined:lib,setTimeout:setImmediate,clearTimeout:clearImmediate});
 const env={window:win,requestAnimationFrame:setImmediate,cancelAnimationFrame:clearImmediate,document:{head:{appendChild:(el:any)=>log.scripts.push(el)},createElement:(t:string)=>new El(t),createDocumentFragment:()=>new El("frag")},
 attach:(p:any)=>p.className==="w-full"?wrapper:container,IntersectionObserver:class{ended=false;constructor(public cb:any,public cfg:any){log.obs.push(this)}observe(){}disconnect(){this.ended=true}}};
 const h=mount("components/reading/reading-pdf-viewer.tsx","PdfPageRenderer",{"@/lib/dom-scroll":scroll,"@/lib/reading-storage":{loadRawFileBlob:opts.raw??(async()=>new Blob(["a"]))},"@/lib/bilingual-text":lang},env);
 const props:any={bookId:"a",preloadEnabled:false,onCurrentPage:(n:number)=>log.seen.push(n),onTotalPages:(n:number)=>log.total.push(n),onJumpComplete:()=>log.jumps++};
 const view=(patch:any={})=>h.render(Object.assign(props,patch));
 const flush=async(n=4)=>{for(let i=0;i<n;i++){view();await tick()}return view()};
 const pinch=(end="touchend")=>{wrapper.dispatchEvent(touch("touchstart",50));wrapper.dispatchEvent(touch("touchmove",100));wrapper.dispatchEvent(touch(end,0))};
 return {log,view,flush,pinch,container,win,wrapper,close:h.close};
}
test("對照 正常與省電跳頁、降動效、斷線重試",async()=>{
 const {prefersStill}=unit("components/reading/reading-book-flight.tsx",{}, {window:{matchMedia:()=>({matches:false})}});
 for(const power of [false,true]){
 assert.equal(prefersStill({closest:(q:string)=>q==='[data-ui-motion="off"]'&&power}),power);
 const a=pdf({power});await a.flush();assert.deepEqual(a.log.rendered,[1]);a.view({jumpToPage:2});assert.deepEqual(a.log.scrolls.at(-1),{top:700,behavior:power?"auto":"smooth"});a.close()}
 const a=pdf({script:true});await a.flush();a.log.scripts[0].onerror();await tick();btn(a.view(),"再試一次").onClick();await a.flush();assert.equal(a.log.scripts.length,2);
});
for(const [id,power] of [["RE145",false],["RE146",true]] as const)test(id+" 關預載仍畫視窗外第二頁",async()=>{
 const a=pdf({power});await a.flush();const obs=a.log.obs.at(-1);const target=a.container.children[1];const top=target.getBoundingClientRect().top;assert.ok(top>obs.cfg.root.clientHeight);
 obs.cb([{target,isIntersecting:top<obs.cfg.root.clientHeight+parseFloat(obs.cfg.rootMargin??0)}]);await tick();assert.deepEqual(a.log.rendered,[1]);
});
test("RE147 載入腳本缺少物件無法再試",async()=>{const a=pdf({script:true});await a.flush();a.log.scripts[0].onload();await tick();btn(a.view(),"再試一次").onClick();await a.flush();assert.equal(a.log.scripts.length,2)});
test("RE148 離開閱讀未銷毀文件",async()=>{const a=pdf();await a.flush();a.close();await tick();assert.equal(a.log.destroy,1)});
test("RE149 中途離開後才開好的文件亦未銷毀",async()=>{const gate=wait(),a=pdf({load:async(d:any)=>{await gate.pending;return d}});await a.flush();a.close();gate.finish();await tick();assert.equal(a.log.total.length,0);assert.equal(a.log.destroy,1)});
test("RE150 換到缺檔書仍見前書畫布",async()=>{const a=pdf({raw:async(id:string)=>id==="a"?new Blob(["x"]):null});await a.flush();a.view({bookId:"b"});await a.flush();assert.ok(btn(a.view(),"再試一次"));assert.equal(a.container.children.length,0)});
test("RE151 換書中舊目標被當成跳頁成功",async()=>{const gate=wait(),a=pdf({raw:async(id:string)=>id==="a"?new Blob(["x"]):gate.pending});await a.flush();a.view({bookId:"b",jumpToPage:4});await tick();const count=a.log.jumps;gate.finish(null);await tick();assert.equal(count,0)});
test("RE152 手勢結束仍用原解析度",async()=>{const a=pdf();await a.flush();a.pinch();await a.flush();assert.equal(cls(a.view(),"flex flex-col gap-1").style.transform,"scale(2)");assert.equal(a.container.children[0].children[0].width,700)});
test("RE153 手勢被中斷無法按恢復",async()=>{const a=pdf();await a.flush();a.pinch("touchcancel");await a.flush();assert.ok(a.container.style.transform==="scale(1)"||a.view().some(x=>x.props.children==="點選恢復原始大小"))});
test("RE154 取第一頁等待時離開留下觀察器",async()=>{const gate=wait(),a=pdf({page:()=>gate.pending});await a.flush();a.close();gate.finish();await tick();assert.equal(a.log.obs.filter(o=>!o.ended).length,0)});
test("RE155 橫豎屏切換沒有重排",async()=>{const a=pdf();await a.flush();a.wrapper.clientWidth=550;const win=a.log.obs[0].cfg.root;win.clientWidth=550;a.win.dispatchEvent(new Event("resize"));await a.flush();assert.equal(a.container.children[0].style.width,"550px")});
test("RE156 同位置批註釘重疊",async()=>{const a=pdf();await a.flush();a.view({chapter:{paragraphPages:[1],paragraphYPositions:[.25]},annotations:[0,1].map(i=>({id:String(i),paragraphIndex:0,characterName:"名字"+i,content:"正文"+i}))});const pins=a.container.children[0].querySelectorAll(".reading-ann-pin");assert.ok(pins.length<=1||new Set(pins.map((x:any)=>x.style.top)).size===2)});
