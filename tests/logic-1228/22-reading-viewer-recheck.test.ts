import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as marksLib from "../../lib/reading-marks";
import * as spots from "../../lib/reading-spot";
import {DEFAULT_READING_APPEARANCE} from "../../lib/reading-appearance";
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
  let slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
    useMemo:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={value:fn(),deps};return slots[i].value;},useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      const active=slots; return [active[i],(next:any)=>active[i]=typeof next==="function"?next(active[i]):next];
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
    remount(){const old=slots;slots=[]; for(const slot of old)slot?.cleanup?.()},close(){for(const slot of slots) slot?.cleanup?.();}
  };
}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as db from "../../lib/reading-storage";
import * as e from "../../lib/reading-engine";
import * as num from "../../lib/number-draft";
import * as parser from "../../lib/reading-parser";
import * as lang from "../../lib/bilingual-text";
import * as characterView from "../../lib/character-view";
import * as wrap from "../../lib/reading-line-wrap";
import {parseAIResponse} from "../../lib/rich-message-parser";
const file="components/reading/reading-viewer.tsx";
const one={id:"A",title:"第一本",format:"txt",totalChapters:1},two={id:"B",title:"第二本",format:"txt",totalChapters:1},pdf={...one,format:"pdf"};
const chapter=(bookId:string,index=0,paragraphs=["在這條路上散步。"])=>({id:bookId+"-"+index,bookId,index,paragraphs,title:bookId+"第"+(index+1)+"章"});
const note=(bookId="A",content="上一句",id="n")=>({id,bookId,chapterIndex:0,paragraphIndex:0,content,characterId:"a",characterName:"甲",createdAt:"2024-02-29T16:00:00Z"});
const chaptersPdf=(n=6)=>Array.from({length:Math.ceil(n/5)},(_,k)=>({...chapter("A",k,Array.from({length:Math.min(n-5*k,5)},(_,i)=>"這是第"+(5*k+i+1)+"頁的內容。")),pageStart:k*5+1,pageEnd:Math.min(n,k*5+5),paragraphPages:Array.from({length:Math.min(n-5*k,5)},(_,i)=>5*k+i+1)}));
const change=(p:any,s:string)=>p.onChange({target:{value:s}});
const button=(nodes:any[],label:string)=>nodes.find(n=>n.type==="button"&&JSON.stringify(n.props.children)?.includes('"'+label+'"'))?.props;
const dialog=(nodes:any[],s:string)=>nodes.find(n=>n.props.title===s&&n.props.onConfirm)?.props;
const input=(n:any[])=>n.find(x=>x.props.placeholder==="輸入訊息...")?.props;
const msgs=(n:any[])=>n.filter(x=>x.props.msg).map(x=>x.props.msg);
const numFields=(n:any[])=>n.filter(x=>x.props.inputMode==="numeric").map(x=>x.props);
const renderer=(n:any[])=>n.find(x=>x.props.onCurrentPage)?.props;
const pos=(companionCharacterId="a",chapterIndex=0,scrollPosition=0)=>({companionCharacterId,chapterIndex,scrollPosition,readingMode:"scroll"});
const event=(x=0,y=0)=>({target:{closest:()=>null},currentTarget:{getBoundingClientRect:()=>({left:0,width:320})},clientX:x,clientY:y,pointerId:1,pointerType:"touch",preventDefault(){},stopPropagation(){}});
function viewer(opts:any={}){
 let book=opts.book??one,writingMode="horizontal";
 const chars=opts.chars??[{id:"a",name:"甲"},{id:"b",name:"乙"}];
 const store={marks:opts.marks??[] as any[],skips:new Set<string>(),messages:opts.messages??[] as any[],notes:opts.notes??[] as any[],progress:[] as any[],chapters:[] as any[],requests:[] as any[],annotations:[] as any[],settings:{...db.DEFAULT_READING_INTERACTION_CONFIG,readingMode:"scroll",annotationRetryCount:0,...opts.config},sessions:[] as string[],updated:[] as any[]};
 const storage={...db,loadMarks:async()=>store.marks,loadNoteSkips:async()=>store.skips,clearNoteSkips:async()=>{store.skips.clear()},loadBookAnnotations:async()=>store.notes,
  removeAnnotationsForGood:async(_:string,ids:string[])=>{store.notes=store.notes.filter((x:any)=>!ids.includes(x.id));store.skips.add("0:0")},
  saveMark:async(x:any,gone:string[]=[])=>{if(opts.markSave&&!await opts.markSave(x))return false;store.marks=[...store.marks.filter((m:any)=>m.id!==x.id&&!gone.includes(m.id)),x];return true},
  deleteMarks:async(ids:string[])=>{await opts.markDelete?.();store.marks=store.marks.filter((m:any)=>!ids.includes(m.id))},loadReadingInteractionConfig:()=>store.settings,saveReadingInteractionConfig:(cfg:any)=>store.settings=cfg,
  saveProgress:async(x:any)=>{store.progress.push(x);await opts.write?.(x)},loadProgress:opts.progress??(async(id:string)=>pos()),
  loadChapters:opts.chapters??(async(id:string)=>[chapter(id)]),saveChapters:async(...args:any[])=>{store.chapters.push(args)},updateBook:async(x:any)=>{store.updated.push(x)},
  loadAnnotations:opts.loadNotes??(async(id:string,i:number)=>store.notes.filter((x:any)=>x.bookId===id&&x.chapterIndex===i)),
  saveAnnotation:async(x:any)=>{await opts.save?.(x);store.notes=[...store.notes.filter((n:any)=>n.id!==x.id),x]},
  saveAnnotations:async(x:any[])=>{await opts.batch?.(x);store.notes=[...store.notes,...x]},
  deleteAnnotation:async(id:string)=>{store.notes=store.notes.filter((x:any)=>x.id!==id)},
  loadRawFileBlob:async()=>opts.raw??null};
 const engine={...e,generateReadingChat:async(...args:any[])=>{store.requests.push(args);return opts.reply?await opts.reply(...args):"知道了。"},
 generateAnnotationBatch:async(...args:any[])=>{store.annotations.push(args);return opts.annotate?await opts.annotate(...args):[note(args[0].id)]}};
 const chat={hydrateChatStorage:async()=>{},loadChatContacts:()=>chars.map((x:any)=>({characterId:x.id})),
  createOrGetSession:(id:string)=>{store.sessions.push(id);return {id,characterId:id}},
  loadChatMessages:(id:string)=>store.messages.filter((x:any)=>x.sessionId===id),isReadingDiscussMessage:(x:any)=>x.origin==="reading_discuss"||x.mediaType==="reading_discuss",
  pushChatMessage:(x:any)=>{if(opts.noWrite)throw Error("儲存失敗");const m={...x,id:"m"+store.messages.length};store.messages.push(m);return m},
  deleteChatMessage:(id:string)=>store.messages=store.messages.filter((x:any)=>x.id!==id),editChatMessage:(id:string,text:string)=>{const x=store.messages.find((v:any)=>v.id===id);if(x)x.content=text}};
 const imports={"@/lib/reading-marks":marksLib,"@/lib/settings-storage":{resolveUserIdentity:()=>({name:"滿"})},"@/components/reading/reading-marks.module.css":{default:{}},"@/lib/reading-spot":spots,"@/lib/reading-storage":storage,"@/lib/reading-engine":engine,"@/lib/chat-storage":chat,
  "@/lib/kv-db":{hydrateKvDb:async()=>{}},"@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/character-view":characterView,
  "@/components/ui/use-character-view":{useCharacterView:characterView.characterViewSnapshot},"@/lib/rich-message-parser":{parseAIResponse},
  "@/lib/reading-parser":{...parser,...opts.parser},"@/lib/number-draft":num,"@/lib/reading-line-wrap":wrap,"@/lib/bilingual-text":lang};
 const win=Object.assign(new EventTarget(),{innerWidth:opts.width??390,innerHeight:780,requestAnimationFrame:(fn:any)=>setImmediate(fn),cancelAnimationFrame:clearImmediate,
 getComputedStyle:()=>({lineHeight:"20",height:"10",fontSize:"16",paddingTop:"0",paddingLeft:"0",paddingRight:"0"})});
 const doc={querySelector:()=>null,createElement:()=>({getContext:()=>({measureText:(t:string)=>({width:Array.from(t).length*16})})})};
 const body=Object.assign(new EventTarget(),{clientWidth:240,clientHeight:200,scrollHeight:1000,scrollWidth:240,scrollLeft:0,scrollTop:0,closest:()=>null,querySelector:()=>null,scrollTo(){},getBoundingClientRect:()=>({top:0})});
 const content={querySelector:()=>null,querySelectorAll:()=>Array.from({length:opts.blocks??1},(_,i)=>({getAttribute:()=>String(i),getBoundingClientRect:()=>({height:1000,top:1000*i-body.scrollTop})}))};
 const attach=(p:any)=>p["data-ui"]==="body"?body:p.className==="reading-scroll-content"?content:p.className==="reading-annotation"?{querySelector:()=>({}),offsetHeight:opts.noteHeight??40}:p.className==="reading-line"||p.className==="reading-line-gap"?{}:null;
 const h=mount(file,"ReadingViewer",imports,{attach,window:win,getComputedStyle:win.getComputedStyle,document:doc,ResizeObserver:class{observe(){}disconnect(){}},setTimeout:(fn:Function)=>setImmediate(()=>fn()),clearTimeout:clearImmediate});
 const view=()=>h.render({book,onBack:()=>{},appearance:{...DEFAULT_READING_APPEARANCE,writingMode},previewing:false,onSaveLayout:()=>{},onPreview:()=>{}});
 const flush=async(n=5)=>{for(let i=0;i<n;i++){view();await tick()}return view()};
 const choose=async(i:number)=>{if(aria(view(),"收起聊天視窗"))aria(view(),"收起聊天視窗").onClick();aria(view(),"選擇陪讀角色").onClick();view().filter(x=>x.props.className==="chat-contact-item")[i].props.onClick();await flush(2);cls(view(),"reading-chat-float-trigger").onClick();await flush(2)};
 const expand=()=>{aria(view(),"開啟聊天懸浮窗").onClick();cls(view(),"reading-chat-float-trigger").onClick();return view()};
 const send=(s="你怎麼看？")=>{change(input(view()),s);return aria(view(),"傳送").onClick()};
 const act=(label:string)=>button(view(),label).onClick();
 const gen=async(size:string,auto=false)=>{act(auto?"自動批註":"請他批註");change(numFields(view())[0],size);dialog(view(),auto?"開啟自動批註":"請他批註").onConfirm();await tick()};
 const settings=(cfg:any)=>{store.settings={...store.settings,...cfg};win.dispatchEvent(new Event("reading-interaction-config-changed"))};
 return {view,body,win,store,flush,choose,expand,send,act,gen,settings,swap:(b:any)=>{if(b.id!==book.id && readFileSync("components/reading/reading-app.tsx","utf8").includes("<ReadingViewer key={lastBookRef.current.id}"))h.remount();book=b;return view()},mode:(s:string)=>{writingMode=s;return view()},close:h.close};
}
async function open(opts:any={}){const app=viewer(opts);await app.flush();return app}
const line=(content:string,extra:any={})=>({sessionId:"a",role:"user",origin:"reading_discuss",mediaData:{readingBookTitle:"第一本"},content,id:"first",...extra});
test("對照 首次輸入、失敗重試、選角與保留書稿",async()=>{
 let n=0;const a=await open({reply:async()=>{if(!n++)throw Error("離線");return "補答"}});a.expand();assert.equal(aria(a.view(),"傳送").disabled,true);await a.send("  ０🍁  ");
 assert.equal(a.store.messages[0].content,"０🍁");btn(a.view(),"再試一次").onClick();await a.flush();assert.equal(a.store.messages.length,2);assert.equal(a.store.messages[1].content,"補答");
 await a.choose(1);assert.equal(cls(a.view(),"reading-chat-float-title").children.join(""),"和乙討論該章節");change(input(a.view()),"未送的");
 a.swap(two);await a.flush();a.expand();assert.equal(input(a.view()).value,"");a.swap(one);await a.flush();a.expand();await a.choose(1);assert.equal(input(a.view()).value,"未送的");
});
test("RE49 中文選字按 Enter 提早傳送",async()=>{
 const a=await open();a.expand();change(input(a.view()),"ㄕ");input(a.view()).onKeyDown({key:"Enter",nativeEvent:{isComposing:true},preventDefault(){}});await tick();assert.equal(a.store.messages.length,0);
});
test("RE50 同一本書換人沿用原稿",async()=>{
 const a=await open();a.expand();change(input(a.view()),"甲才知道的事");await a.choose(1);assert.equal(input(a.view()).value,"");
});
test("RE51 舊回答出現在乙的畫面",async()=>{
 const gate=wait(),a=await open({reply:()=>gate.pending});a.expand();const request=a.send();await a.choose(1);assert.equal(msgs(a.view()).length,0);gate.finish("甲的私事");await request;assert.equal(a.store.messages.at(-1).sessionId,"a");assert.ok(!msgs(a.view()).some(x=>x.content==="甲的私事"));
});
test("RE52 舊回答的錯誤使新角色出現重試",async()=>{
 const gate=wait(),a=await open({messages:[line("乙的上次提問",{sessionId:"b"})],reply:async()=>{await gate.pending;throw Error("甲離線")}});a.expand();const request=a.send();await a.choose(1);gate.finish();await request;assert.ok(!btn(a.view(),"再試一次"));
});
test("RE53 刪除正在等的提問後仍回覆",async()=>{
 const gate=wait(),a=await open({reply:()=>gate.pending});a.expand();const request=a.send();cls(a.view(),"chat-msg-wrapper").onContextMenu(event());btn(a.view(),"刪除").onClick();dialog(a.view(),"刪除這則共讀訊息？").onConfirm();assert.equal(a.store.messages.length,0);gate.finish("仍舊回覆");await request;assert.equal(a.store.messages.length,0);
});
test("RE54 連按兩次重複寫入",async()=>{
 const a=await open();a.expand();change(input(a.view()),"只說一次");const v=aria(a.view(),"傳送");await Promise.all([v.onClick(),v.onClick()]);assert.equal(a.store.messages.filter((m:any)=>m.role==="user").length,1);
});
test("RE55 收到空結果無提示",async()=>{
 const a=await open({reply:()=>null});a.expand();await a.send();assert.ok(btn(a.view(),"再試一次"));
});
test("RE56 回應只有失效動作，無回覆無提示",async()=>{
 const a=await open({reply:()=>"【刪除批註 ID=沒有】"});a.expand();await a.send();assert.equal(a.store.messages.length,1);assert.ok(btn(a.view(),"再試一次"));
});
test("RE57 回應中的批註寫入失敗，不顯示錯誤",async()=>{
 const a=await open({reply:()=>"好啊\n【新增批註 段落=1】試試",save:async()=>{throw Error("磁碟忙碌")}});a.expand();await a.send();assert.equal(a.store.messages.length,2);assert.ok(a.view().some(x=>x.props.role==="alert"||x.props.children==="他改的批註沒有存進手機"));
});
test("RE58 先清空再存，儲存拒絕後已無輸入",async()=>{
 const a=await open({noWrite:true});a.expand();await a.send("別弄丟").catch(()=>{});assert.equal(input(a.view()).value,"別弄丟");
});
test("RE59 相同角色換書仍顯示另一本的討論",async()=>{
 const a=await open({messages:[line("另一本的結局",{mediaData:{readingBookTitle:"第二本"}})]});a.expand();assert.equal(msgs(a.view()).length,0);
});
test("RE60 已收回的討論原文還可進入編輯框",async()=>{
 const a=await open({messages:[line("已撤回文字",{isRetracted:true,retractedUnseen:true})]});a.expand();const item=cls(a.view(),"chat-msg-wrapper");if(item){item.onContextMenu(event());btn(a.view(),"編輯")?.onClick()}assert.notEqual(cls(a.view(),"ui-textarea reading-discuss-edit-textarea")?.value,"已撤回文字");
});
test("RE61 存檔指向已刪角色仍為他開會話",async()=>{
 const a=await open({progress:async()=>pos("gone")});assert.ok(!a.store.sessions.includes("gone"));
});
test("RE62 批註跨書出現",async()=>{
 const gate=wait(),a=await open({annotate:()=>gate.pending});await a.gen("1");a.swap(two);await a.flush();gate.finish([note()]);await a.flush();assert.ok(!a.view().some(x=>x.props.text==="上一句"));
});
test("RE63 讀甲較慢覆蓋乙內容",async()=>{
 const gate=wait(),a=viewer({chapters:async(id:string)=>id==="A"?gate.pending:[chapter("B")]});a.view();a.swap(two);await a.flush();assert.equal(cls(a.view(),"reading-header-title").children,"B第1章");gate.finish([chapter("A")]);await a.flush();assert.equal(cls(a.view(),"reading-header-title").children,"B第1章");
});
test("RE64 換書瞬間把甲進度寫進乙",async()=>{
 const gate=wait(),a=await open({chapters:async(id:string)=>id==="A"?[chapter(id)]:gate.pending});a.swap(two);await tick();const writes=a.store.progress.filter(p=>p.bookId==="B");gate.finish([chapter("B")]);await a.flush();assert.equal(writes.length,0);
});
test("RE65 換書前的同伴與章節被繼承",async()=>{
 const a=await open({chapters:async(id:string)=>[chapter(id),chapter(id,1)],progress:async(id:string)=>id==="A"?pos("a",1):null});assert.equal(cls(a.view(),"reading-header-title").children,"A第2章");a.swap(two);await a.flush();assert.equal(cls(a.view(),"reading-header-title").children,"B第1章");
});
test("RE66 捲動 0% 被記成第 1/100",async()=>{
 const a=await open();assert.equal(a.store.progress.at(-1).progressFraction,0);assert.equal(a.store.progress.at(-1).progressCurrent,0);
});
test("RE67 設定從翻頁切換捲動再切回，原書停在載入中",async()=>{
 const a=await open({config:{readingMode:"page"}});assert.ok(cls(a.view(),"reading-page-content"));a.settings({readingMode:"scroll"});await a.flush();assert.ok(cls(a.view(),"reading-scroll-content"));a.settings({readingMode:"page"});await a.flush();assert.ok(cls(a.view(),"reading-page-content"));
});
test("RE68 翻頁同長度批註修改後還顯示舊版",async()=>{
 const a=await open({config:{readingMode:"page"},notes:[note()],reply:()=>"好\n【修改批註 ID=n】下一句"});a.expand();await a.send();await a.flush();assert.equal(a.store.notes[0].content,"下一句");assert.ok(a.view().some(n=>n.props.text==="下一句"));
});
test("RE69 雙擊在最後頁越界",async()=>{
 const a=await open({config:{readingMode:"page"},chapters:async()=>[chapter("A",0,["甲".repeat(165)])]});const hit=()=>a.view().find(x=>x.props["data-ui"]==="body")!.props.onClick;
 assert.equal(a.store.progress.at(-1).progressTotal,2);const go=hit();go(event(300));go(event(300));await a.flush();const p=a.store.progress.at(-1);assert.ok(p.progressCurrent<=p.progressTotal);
});
test("RE70 翻頁首屏進度與書架不同",async()=>{
 const a=await open({config:{readingMode:"page"},chapters:async()=>[chapter("A",0,["甲".repeat(165)])]});const p=a.store.progress.at(-1);const slider=aria(a.view(),"跳轉閱讀進度");assert.equal(p.progressTotal,2);assert.equal(slider.style["--slider-progress"],String(p.progressFraction*100)+"%");
});
test("RE71 PDF 跨到第六頁後仍存第一章",async()=>{
 const a=await open({book:pdf,chapters:async()=>chaptersPdf()});const r=renderer(a.view());r.onTotalPages(6);r.onCurrentPage(6);await a.flush();assert.ok(!btn(a.view(),"上一章").disabled);assert.equal(a.store.progress.at(-1).chapterIndex,1);
});
test("RE72 PDF 七頁變兩章書目仍一章",async()=>{
 const a=await open({book:pdf,chapters:async()=>chaptersPdf(5)});renderer(a.view()).onTotalPages(7);await a.flush();assert.ok(a.store.chapters.some(x=>x[1].length===2));assert.equal(a.store.updated.at(-1)?.totalChapters,2);
});
test("RE73 舊 PDF 的頁數和文字存進新一本",async()=>{
 const a=await open({book:pdf,chapters:async(id:string)=>id==="A"?chaptersPdf(6):[{...chapter("B",0,[]),pageStart:1,pageEnd:0}]});renderer(a.view()).onTotalPages(6);await a.flush();a.swap({...two,format:"pdf"});await a.flush();
 assert.ok(!a.store.chapters.some(([id,cs])=>id==="B"&&cs.length===2));
});
test("RE74 PDF 第一份沒有進度時沿用另一本頁碼",async()=>{
 const a=await open({book:pdf,chapters:async()=>chaptersPdf(),progress:async(id:string)=>id==="A"?pos():null});renderer(a.view()).onTotalPages(6);renderer(a.view()).onCurrentPage(5);await a.flush();a.swap({...two,format:"pdf"});await a.flush();assert.equal(a.store.progress.at(-1).progressCurrent,1);
});
test("RE75 讀下個段落卻往回批",async()=>{
 const a=await open({chapters:async()=>[chapter("A",0,Array.from({length:11},(_,i)=>"段"+i))],progress:async()=>pos("a",0,.5)});await a.gen("1");assert.equal(a.store.annotations[0][2][0].paragraphIndex,5);
});
test("RE76 自動批註開啟時抓錯目前批次",async()=>{
 const a=await open({chapters:async()=>[chapter("A",0,Array.from({length:11},(_,i)=>"段"+i))],progress:async()=>pos("a",0,.5)});await a.gen("5",true);assert.equal(a.store.annotations[0][2][0].paragraphIndex,5);
});
test("RE77 自動批註重試 0 次仍再次發出請求",async()=>{
 const a=await open({config:{annotationRetryCount:0},annotate:async()=>{throw Error("斷線")}});await a.gen("1",true);await a.flush(4);assert.equal(a.store.annotations.length,1);
});
test("RE78 自動批註存檔失敗後當作已完成",async()=>{
 const a=await open({batch:async()=>{throw Error("寫入失敗")}});await a.gen("1",true);await a.flush();a.settings({annotationRetryCount:1});await a.flush();assert.equal(a.store.notes.length,0);assert.ok(a.store.annotations.length>1);
});
test("RE79 PDF 無文字頁重複解析",async()=>{
 let n=0;const a=await open({book:pdf,raw:new Blob(["x"]),chapters:async()=>[{...chapter("A",0,[]),pageStart:1,pageEnd:1}],parser:{parsePdfPageRange:async()=>{n++;return {chunks:[{title:"一",startPage:1,endPage:1,paragraphs:[],pdfMeta:[]}]}}}});
 renderer(a.view()).onTotalPages(1);await a.flush();await a.gen("1",true);await a.flush(4);const before=n;await a.flush(4);assert.equal(n,before);
});
test("RE80 長段落使討論帶入超過上限的下一段",async()=>{
 const a=await open({chapters:async()=>[chapter("A",0,[...Array(7).fill("短句"),"遠".repeat(3000)])]});a.expand();await a.send();assert.ok(a.store.requests[0][2].chapterContent.length<1800);
});
test("RE81 單頁含 17 段時討論突破 16 段",async()=>{
 const a=await open({book:pdf,chapters:async()=>[{...chapter("A",0,Array(17).fill("一段")),paragraphPages:Array(17).fill(1),pageStart:1,pageEnd:1}]});a.expand();await a.send();assert.ok(a.store.requests[0][2].paragraphIndexes.length<=16);
});
test("RE82 書中註腳切換後留在另一冊",async()=>{
 const a=await open({chapters:async(id:string)=>id==="A"?[{...chapter(id),footnotes:[{paragraphIndex:0,offset:1,label:"1",text:"甲書註釋"}]}]:[chapter(id)]});aria(a.view(),"註釋 1").onClick(event());a.swap(two);await a.flush();assert.ok(!cls(a.view(),"reading-footnote-popover-text"));
});
test("RE83 拖曳懸浮球後放開誤開聊天",async()=>{
 const a=await open();const launch=()=>aria(a.view(),"開啟聊天懸浮窗");launch().onPointerDown(event());launch().onPointerMove(event(100,-50));launch().onPointerUp(event(100,-50));launch().onClick();assert.ok(launch());
});
test("RE84 切換設定時雙語即時寫入而縮放取消",async()=>{
 const a=await open({book:pdf,chapters:async()=>chaptersPdf()});a.act("設定");const n=a.view();n.find(x=>x.props.checked===true)!.props.onChange(false);change(n.find(x=>x.props.min===.5)!.props,"1.5");cls(a.view(),"reading-settings-close").onClick();assert.equal(a.store.settings.pdfZoom,1);assert.equal(a.store.settings.bilingualTranslationEnabled,true);
});
test("RE85 目錄把一個表情算兩字",async()=>{
 const a=await open({chapters:async()=>[chapter("A",0,["🌟"])]});aria(a.view(),"目錄").onClick();assert.equal(cls(a.view(),"reading-nav-chapter-meta").children,"1字");
});
test("RE86 懸浮球顯示半個名字表情",async()=>{
 const a=await open({chars:[{id:"a",name:"🐱咪"}]});assert.equal(aria(a.view(),"開啟聊天懸浮窗").children.props.children,"🐱");
});
const large=()=>Promise.resolve([chapter("A",0,Array(230).fill("字"))]);
for(const [id,s] of [["RE87",""],["RE88","0"],["RE89","-3"],["RE90","1.5"],["RE91"," １．５ "],["RE92","1,2"],["RE93","1\n2"],["RE94","1🌿9"],["RE95","9".repeat(400)]]){
 test(id+" 不合法數量仍生成 "+s.slice(0,9).replace(/\s/g," "),async()=>{const a=await open({chapters:large});await a.gen(s);assert.equal(a.store.annotations.length,0)});
}
test("對照 批註數量、整數限制、重試次數、三十筆界線",async()=>{
 let n=0;const a=await open({chapters:large,config:{annotationRetryCount:2},annotate:async()=>{if(++n<=2)throw Error("離線");return [note()]},messages:Array.from({length:31},(_,i)=>line("問"+i,{id:"m"+i}))});await a.gen(" ２００ ");await a.flush();assert.equal(n,3);assert.equal(a.store.annotations.at(-1)[2].length,200);await a.gen("201");assert.equal(a.store.annotations.at(-1)[2].length,200);a.expand();assert.equal(msgs(a.view()).length,30);assert.equal(msgs(a.view())[0].content,"問1");
});
test("RE96 同次討論突破最近 30 則顯示",async()=>{
 const a=await open({messages:Array.from({length:30},(_,i)=>line("問"+i,{id:"m"+i}))});a.expand();await a.send();assert.equal(msgs(a.view()).length,30);
});
test("RE97 回覆中途換頁再重試使用新章",async()=>{
 const a=await open({chapters:async()=>[chapter("A",0,["舊章"]),chapter("A",1,["新章"])],blocks:2,reply:async()=>{throw Error("離線")}});a.expand();await a.send("這句是什麼意思？");btn(a.view(),"下一章").onClick();await a.flush();btn(a.view(),"再試一次").onClick();await tick();assert.match(a.store.requests[1][2].chapterContent,/舊章/);
});
test("RE98 對話中刪掉批註被稍後修改復活",async()=>{
 const gate=wait(),a=await open({notes:[note()],reply:()=>gate.pending});a.expand();const req=a.send();const pin=cls(a.view(),"reading-annotation reading-annotation-interactive");pin.onPointerDown(event());await tick();a.view().find(x=>x.props.press)?.props.onDelete();dialog(a.view(),"刪除這則批註？").onConfirm();await tick();assert.equal(a.store.notes.length,0);gate.finish("好\n【修改批註 ID=n】回來了");await req;assert.equal(a.store.notes.length,0);
});
async function pre(start:string,end:string){
 const a=await open({book:pdf,chapters:async()=>chaptersPdf(31)});renderer(a.view()).onTotalPages(31);await a.flush();a.act("預批註");const fields=numFields(a.view());change(fields[0],start);change(fields[1],end);dialog(a.view(),"PDF 預批註").onConfirm();await a.flush();return a;
}
test("對照 PDF 預批註 30 與 31 頁",async()=>{
 const a=await pre("１","３０");assert.equal(a.store.annotations[0][2].length,30);
 const b=await pre("1","31");assert.equal(b.store.annotations.length,0);assert.ok(dialog(b.view(),"PDF 預批註"));
});
for(const [id,start,end] of [["RE157","12","3"],["RE158","-2","3"],["RE159","1.5","16"],["RE160","",""],["RE161","99","99"]])test(id+" 預批註範圍自動改動",async()=>{
 const a=await pre(start,end);assert.equal(a.store.annotations.length,0);
});
test("RE162 捲到章末時下一章跳到結尾",async()=>{
 const a=await open({chapters:async()=>[chapter("A",0),chapter("A",1)],blocks:2});a.body.scrollHeight=2000;a.body.scrollTop=800;a.body.dispatchEvent(new Event("scroll"));await tick();await a.flush();const p=a.store.progress.at(-1);assert.equal(p.chapterIndex,1);assert.equal(p.scrollPosition,0);
});
test("RE163 點目錄當前章無法回到章首",async()=>{
 const a=await open();a.body.scrollTop=400;a.body.dispatchEvent(new Event("scroll"));await tick();await a.flush();aria(a.view(),"目錄").onClick();cls(a.view(),"reading-nav-chapter-item is-active").onClick();await a.flush();assert.equal(a.body.scrollTop,0);
});
test("RE164 例句真的刪掉批註",async()=>{
 const a=await open({notes:[note()],reply:()=>"例如這樣寫【刪除批註 ID=n】\n但不要真的刪。"});a.expand();await a.send();assert.equal(a.store.notes.length,1);
});
test("RE165 舊批註讀取覆蓋新書",async()=>{
 const gate=wait(),a=await open({loadNotes:async(id:string)=>id==="A"?gate.pending:[]});a.swap(two);await a.flush();gate.finish([note()]);await a.flush();assert.ok(!a.view().some(x=>x.props.text==="上一句"));
});

for(const [key,s] of [["QZ01","我不會刪除，例如：\n【刪除批註 ID=n】"],["QZ02","請不要這樣寫：\n【修改批註 ID=n】寄錯人"],["QZ03","舉例： [批註:1]這只是示範[/批註]"],["QZ04","我不想刪【刪除批註 ID=n】"],["QZ05","範例：【刪除批註 ID=n】【刪除批註 ID=n】"]]){
 test(key+" 說明和否定不應更動書中批註",async()=>{const a=await open({notes:[note()],reply:()=>s});a.expand();await a.send("只要講解，不要改動");assert.deepEqual(a.store.notes,[note()])});
}
test("對照 同行拒絕和真的刪除",async()=>{for(const [p,n] of [["不要",1],["好，刪掉了。",0]] as const){const a=await open({notes:[note()],reply:()=>p+"【刪除批註 ID=n】"});a.expand();await a.send();assert.equal(a.store.notes.length,n)}});
test("QZ06 超過末頁也要提醒",async()=>{const a=await pre("30","32");assert.equal(a.store.annotations.length,0);assert.ok(dialog(a.view(),"PDF 預批註"))});

const selectText=(a:any,s:string)=>{a.view().find((x:any)=>x.props.onNote).props.onNote({chapterIndex:0,paragraphIndex:0,start:0,end:2});change(aria(a.view(),"批註"),s);return dialog(a.view(),"寫批註").onConfirm};
test("對照 空白與寫入失敗保留原文",async()=>{
 const a=await open({markSave:async()=>false});selectText(a,"　\n")();assert.ok(a.view().some(x=>x.props.role==="alert"));const text=" ０🥕\n再來 ";change(aria(a.view(),"批註"),text);dialog(a.view(),"寫批註").onConfirm();await a.flush();assert.equal(aria(a.view(),"批註").value,text);assert.equal(a.store.marks.length,0);
});
test("QZ15 寫自己的批註，連按儲存",async()=>{const g=wait();const a=await open({markSave:()=>g.pending});const save=selectText(a,"新筆記");save();save();g.finish(true);await a.flush();assert.equal(a.store.marks.length,1)});
for(const [id,success] of [["QZ16",true],["QZ17",false]] as const)test(id+" 慢存檔不能丟掉後來補的字",async()=>{const gate=wait();const a=await open({markSave:()=>gate.pending});selectText(a,"前文")();change(aria(a.view(),"批註"),"前文後文");gate.finish(success);await a.flush();assert.equal(aria(a.view(),"批註")?.value,"前文後文")});
test("QZ18 拿掉 31 頁 PDF 的重複書籤前連點",async()=>{
 const g=wait();const a=await open({book:pdf,chapters:async()=>chaptersPdf(31),markSave:()=>g.pending});renderer(a.view()).onTotalPages(31);await a.flush();const go=aria(a.view(),"夾書籤").onClick;go();go();g.finish(true);await a.flush();assert.equal(a.store.marks.length,1)
});
test("QZ19 書已被刪，夾書籤沒有提示",async()=>{const a=await open({book:pdf,chapters:async()=>chaptersPdf(),markSave:async()=>false});aria(a.view(),"夾書籤").onClick();await a.flush();assert.equal(a.store.marks.length,0);assert.ok(a.view().some(x=>x.props.role==="alert"))});
test("QZ20 書籤把表情截斷",async()=>{const a=await open({book:pdf,chapters:async()=>[{...chaptersPdf(1)[0],paragraphs:["一".repeat(59)+"🌿"]}]});aria(a.view(),"夾書籤").onClick();await a.flush();const quote=a.store.marks[0].quote;assert.equal(quote,quote.toWellFormed())});
const my={id:"my",kind:"text",bookId:"A",chapterIndex:0,paragraphIndex:0,start:0,end:2,color:"sky",content:"私人的話",quote:"在這",createdAt:"2024-02-29T16:00:00Z"};
async function removeMine(a:any,both=false){
 aria(a.view(),"目錄").onClick();btn(a.view(),"筆記").onClick();await a.flush();a.view().find((x:any)=>x.props.onJump&&x.props.marks).props.onDelete([{id:my.id,from:"mine"},...both?[{id:"n",from:"his"}]:[]]);dialog(a.view(),both?"刪除 2 則？":"刪除這則批註？").onConfirm();await a.flush();aria(a.view(),"關閉").onClick();await a.flush()
}
test("QZ21 離線後刪自己寫的話，再試還送原文",async()=>{
 const a=await open({marks:[my],reply:async()=>{throw Error("斷線")}});a.expand();await a.send();await removeMine(a);assert.equal(a.store.marks.length,0);btn(a.view(),"再試一次").onClick();await a.flush();assert.equal(a.store.requests.length,2);const c=a.store.requests[1][2];assert.doesNotMatch(marksLib.marksForPrompt(c.marks,"滿",(ch,p)=>ch===c.focusChapterIndex&&c.paragraphIndexes.includes(p)?p+1:0),/私人的話/);
});
test("QZ22 混刪到一半失敗不應說沒有刪掉",async()=>{const a=await open({marks:[my],notes:[note()],markDelete:async()=>{throw Error("滿了")}});await removeMine(a,true);assert.equal(a.store.marks.length,1);assert.ok(a.store.notes.length===1||!a.view().some(x=>x.props.children==="沒有刪掉，再試一次"))});
