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
import * as db from "../../lib/reading-storage";
import * as parser from "../../lib/reading-parser";
import * as art from "../../components/reading/reading-book-art";
import * as look from "../../lib/reading-appearance";
const styles={default:new Proxy({},{get:(_,k)=>k})};
const one={id:"A",format:"txt",title:"風的故事",author:"林森",totalChapters:1};
const two={...one,id:"B",title:"雪",author:"李安"};
const pct=(lastReadAt="2024-02-29T16:00:00Z",progressFraction=.8)=>({chapterIndex:0,progressFraction,lastReadAt});
const spine=(n:any[],id="A")=>n.find(x=>x.props["data-book"]===id)?.props;
const recent=(n:any[])=>n.find(x=>x.type==="strong")?.props.children;
async function shelf(opts:any={}){
 let active=true;
 const box={books:opts.books??[one,two],opened:[] as string[],saved:[] as any[],removed:[] as string[],alerts:[] as string[],log:""};
 const storage={...db,loadReadingInteractionConfig:()=>({...db.DEFAULT_READING_INTERACTION_CONFIG,txtEncoding:"utf-8"}),loadBooks:()=>box.books,loadProgress:opts.progress??(async()=>null),
 addBook:async(x:any)=>box.books=[x,...box.books],saveChapters:async(id:string,ch:any[])=>{await opts.save?.();box.saved.push(ch)},saveRawFile:opts.raw??(async()=>{}),
 countBookNotes:async()=>({notes:0,marks:0}),deleteBook:async(id:string)=>{box.removed.push(id);await opts.del?.();box.books=box.books.filter((b:any)=>b.id!==id)}};
 const row={clientWidth:390,clientHeight:310,closest:()=>({clientWidth:390,clientHeight:720,getBoundingClientRect:()=>({width:390,top:0})}),getBoundingClientRect:()=>({top:100}),scrollLeft:0};
 const imports={"./reading-shelf.module.css":styles,"./reading-book-art":art,"./reading-book-flight":{prefersStill:()=>true},"@/lib/reading-storage":storage,"@/lib/reading-parser":parser,
 "@/lib/kv-db":{kvGet:()=>box.log,kvRemove:()=>box.log="",kvSet:(_:string,v:string)=>{box.log=v}}};
 const h=mount("components/reading/reading-shelf.tsx","ReadingShelf",imports,{window:{setTimeout:()=>1,clearTimeout(){}},ResizeObserver:class{observe(){}disconnect(){}},attach:(p:any)=>p.className==="ruler"?{offsetHeight:260}:p["data-shelf-row"]===""?row:null,confirm:()=>true,alert:(x:string)=>box.alerts.push(x)});
 const view=()=>h.render({onOpenBook:(b:any)=>box.opened.push(b.id),active});
 const upload=async(name:string,text:string)=>{const target={files:[new File([text],name)],value:name};await view().find(x=>x.props.type==="file")!.props.onChange({target});await tick();assert.equal(target.value,"")};
 const find=(s:string)=>{aria(view(),"搜尋書籍").onChange({target:{value:s}});return view()};
 const info=()=>{spine(view()).onContextMenu({preventDefault(){}});return aria(view(),"刪除《風的故事》")};
 view();await tick();view();
 return {box,view,info,upload,find,switch:(x:boolean)=>{active=x;view()}};
}
test("對照 閏日跨月、週日跨週、跨年、時差與同分",async()=>{
 for(const [a,b,winner] of [["2024-02-29T23:59:59+08:00","2024-03-01T00:00:00+08:00","雪"],["2024-03-03T23:59:59Z","2024-03-04T00:00:00Z","雪"],["2024-12-31T22:00:00-05:00","2025-01-01T01:00:00+08:00","風的故事"],["2024-02-29T16:00:00Z","2024-03-01T00:00:00+08:00","風的故事"]]){
 const s=await shelf({progress:async(id:string)=>pct(id==="A"?a:b)});assert.equal(recent(s.view()),winner)}
});
test("對照 空架、單書、空搜尋、格式、刪書和 PDF 原檔回滾",async()=>{
 const s=await shelf({books:[]});assert.ok(!spine(s.view()));await s.upload("雪.csv","1");assert.equal(s.box.alerts.length,1);await s.upload("雨.TXT","一段文字");assert.equal(s.box.books.length,1);assert.ok(spine(s.find("  "),s.box.books[0].id));
 const t=await shelf({books:[one]});t.info().onClick();await tick();assert.equal(t.box.books.length,0);assert.ok(!spine(t.view()));
 const x=await shelf({books:[],raw:async()=>{throw Error("QuotaExceededError")}});await x.upload("雨.pdf","%PDF");assert.equal(x.box.books.length,0);assert.ok(aria(x.view(),"匯入失敗"));btn(x.view(),"知道了").onClick();assert.equal(x.box.log,"");
});
for(const [key,q] of [["RE124"," 風的故事 "],["RE125","　林森　"]])test(key+" 前後多空白",async()=>{const s=await shelf();assert.ok(spine(s.find(q.trim())));assert.ok(spine(s.find(q)))});
for(const [key,s] of [["RE126",""],["RE127","    \n \t"],["RE128","第一章 開場\n第二章 返回"]])test(key+" 缺正文仍成功",async()=>{const a=await shelf({books:[]});await a.upload("無.TXT",s);assert.equal(a.box.books.length,0)});
test("RE129 寫章節失敗後書目留下",async()=>{const a=await shelf({books:[],save:async()=>{throw Error("DB 失敗")}});await a.upload("有.txt","完整的正文");assert.ok(aria(a.view(),"匯入失敗"));assert.equal(a.box.books.length,0)});
test("RE130 非 PDF 直接上架",async()=>{const a=await shelf({books:[]});await a.upload("壞.pdf","這是純文字");assert.equal(a.box.books.length,0)});
test("RE131 PDF 初始範圍倒置",async()=>{const a=await shelf({books:[]});await a.upload("雨.pdf","%PDF-1.4");const p=a.box.saved[0][0];assert.ok(p.pageEnd==null||p.pageEnd>=p.pageStart)});
test("RE132 同檔重複匯入",async()=>{const a=await shelf({books:[]});for(let i=0;i<2;++i)await a.upload("雪.txt","書的內容");assert.equal(a.box.books.length,1)});
test("RE133 進度慢讀蓋掉新值",async()=>{let n=0;const gate=wait(),a=await shelf({books:[one],progress:async()=>++n===1?gate.pending:pct()});a.switch(false);a.switch(true);await tick();assert.equal(aria(a.view(),"閱讀進度")["aria-valuenow"],80);gate.finish(pct("2023-01-01",.1));await tick();assert.equal(aria(a.view(),"閱讀進度")["aria-valuenow"],80)});
test("RE134 一筆卡住整架不顯示",async()=>{const gate=wait(),a=await shelf({progress:async(id:string)=>id==="B"?gate.pending:pct()});const shown=!!spine(a.view());gate.finish(null);await tick();assert.ok(spine(a.view()));assert.ok(shown)});
test("RE135 連按刪除",async()=>{const gate=wait(),a=await shelf({del:()=>gate.pending});a.info().onClick();aria(a.view(),"刪除《風的故事》").onClick();gate.finish();await tick();assert.equal(a.box.removed.length,1)});
test("RE136 滑動後收到 click",async()=>{const a=await shelf();const s=spine(a.view());s.onPointerDown({clientX:1,clientY:1});s.onPointerMove({clientX:60,clientY:2});s.onPointerUp();s.onClick({detail:1});assert.equal(a.box.opened.length,0)});
test("RE137 讀取失敗被標成未開始",async()=>{const a=await shelf({progress:async()=>{throw Error("斷線")}});a.info();assert.ok(!a.view().some(n=>n.props.children==="未開始閱讀"))});
test("RE138 未來位置固定排最前",async()=>{const a=await shelf({progress:async(id:string)=>pct(id==="A"?"2999-12-31T00:00:00Z":new Date().toISOString())});assert.equal(recent(a.view()),"雪")});
test("RE139 搜尋時匯入成功卻看不到",async()=>{const a=await shelf();a.find("月光");await a.upload("雪.txt","新的一本");assert.ok(spine(a.view(),a.box.books[0].id))});
async function root(opts:any={}){
 const log={font:null as any,bg:null as any,config:look.DEFAULT_READING_APPEARANCE,revoked:[] as string[],loaded:[] as any[]};
 const imports={"@/lib/reading-storage":{hydrateReadingStorage:opts.hydrate??(async()=>{})},"./reading-book.module.css":styles,"./reading-shelf.module.css":styles,"./reading-chrome.module.css":styles,
 "./reading-book-flight":{prefersStill:()=>true},"@/lib/reading-appearance":{...look,loadReadingAppearance:()=>log.config,saveReadingAppearance:(v:any)=>log.config=v,
 loadReadingBackground:opts.background??(async()=>null),loadReadingCustomFont:async()=>null,saveReadingBackground:async(b:any)=>{await opts.save?.(b);log.bg=b},saveReadingCustomFont:async(b:any)=>{log.font=b}}};
 const h=mount("components/reading/reading-app.tsx","ReadingApp",imports,{URL:{createObjectURL:(f:any)=>f.name,revokeObjectURL:(v:string)=>log.revoked.push(v)},document:{fonts:{add:(f:any)=>log.loaded.push(f)}},FontFace:class{constructor(public name:string,public src:string){}async load(){await opts.font?.(this.src)}}});
 const view=()=>h.render({onClose(){}});view();await tick();const page=()=>view().find(x=>x.props.onSaveAppearance)?.props;
 const save=async(extra:any,cfg:any={})=>page().onSaveAppearance({...log.config,...cfg},extra);
 return {log,page,view,save,close:h.close};
}
test("對照 書架回來再開會延用同一閱讀元件的位置",async()=>{
 const a=await root();a.page().onOpenBook(one);const viewer=()=>a.view().find(x=>x.props.book)?.props;assert.equal(viewer().book.id,"A");viewer().onBack();assert.equal(a.page().active,true);assert.equal(viewer().book.id,"A");a.page().onOpenBook(two);assert.equal(viewer().book.id,"B");
});
test("RE140 舊背景讀取晚到",async()=>{const gate=wait(),a=await root({background:()=>gate.pending});await a.save({backgroundFile:new File(["x"],"新")});assert.equal(a.page().backgroundUrl,"新");gate.finish(new File(["y"],"舊"));await tick();assert.equal(a.page().backgroundUrl,"新")});
test("RE141 離開後仍產生背景網址未清",async()=>{const gate=wait(),a=await root({background:()=>gate.pending});a.close();gate.finish(new File(["x"],"舊"));await tick();assert.ok(a.log.revoked.includes("舊"))});
test("RE142 無法載入的字體被保存且回傳成功",async()=>{const a=await root({font:async()=>{throw Error("壞掉")}});await a.save({customFontFile:new File(["x"],"壞.ttf")}).catch(()=>{});assert.equal(a.log.loaded.length,0);assert.ok(!a.log.font)});
test("RE143 外觀保存僅部分成功",async()=>{const a=await root({save:async()=>{throw Error("磁碟滿")}});const size=a.log.config.fontSize;await assert.rejects(a.save({backgroundFile:new File(["x"],"新")},{fontSize:size+1}));assert.equal(a.log.config.fontSize,size)});
test("RE144 讀取書架錯誤沒有出口",async()=>{
 const f=Promise.reject(Error("讀不到書架"));f.catch(()=>{});const a=await root({hydrate:()=>({then:(...args:any[])=>{const p=f.then(...args);p.catch(()=>{});return p}})});assert.ok(a.view().some(x=>x.props.role==="alert"||x.type==="button"));
});
