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
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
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
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  hookApi=react;modules["@/lib/use-page-draft"]=drafts;modules["@/lib/use-generation-running"]=unit("lib/use-generation-running.ts",{react,"./generation-runs":modules["@/lib/generation-runs"]});
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync(file.includes("/")?file:"components/memory/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??fallback,...Object.values(env));
  return {
    react,render(props:Record<string,any>) {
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
import * as a from "../../lib/dream-story";
import * as d from "../../lib/dream-theatre";
import * as pos from "../../lib/dream-read-position";
import * as j from "../../lib/generation-journal";
import * as runs from "../../lib/generation-runs";
let hookApi:any;
const drafts=unit("lib/use-page-draft.ts",{react:new Proxy({},{get:(_,key)=>hookApi[key]})});
const env={document:new EventTarget()};
const base={"@/lib/chat-offline-bridge":{OFFLINE_STYLE_LABELS:{inner:"內心",action:"動作"}},"@/lib/dream-story":a,"@/lib/dream-theatre":d,"@/lib/dream-read-position":pos,"@/lib/generation-runs":runs,"@/lib/generation-journal":j,"./dream-writer":{DreamWriter:"writer"}};
function open(file:string,name:string,props:any,overrides:any={},globals:any={}){
 const m=mount("components/dreams/"+file+".tsx",name,{...base,...overrides},{...env,...globals});
 const view=()=>{hookApi=(m as any).react;m.render(props);return m.render(props)};
 return {view,close:m.close};
}
const line=(text:string,role="char")=>({role,text,at:1} as a.DreamStoryTurn);
const sample=(characterId:string,id="A",turns=[line("舊正文")])=>({id,characterId,turns,style:"inner",seed:id,aware:false,createdAt:1,updatedAt:1} as a.DreamStory);
const page=(characterId:string,story:a.DreamStory|null,generateDreamStoryTurn:any=async()=>{throw Error("離線")},modules:any={})=>{
 const o=open("dream-writer","DreamWriter",{characterId,story,characterName:"甲",onClose:()=>o.close()},{"@/lib/dream-story":{...a,generateDreamStoryTurn},...modules});
 return o;
};
const input=(v:any[])=>cls(v,"dream-input dream-turn-input");
const seed=(v:any[])=>cls(v,"dream-input dream-seed-input");
const button=(v:any[],label:string)=>v.find(x=>x.type==="button"&&x.props.children?.[1]===label)?.props;
const enter=(el:any,value:string)=>el.onChange({target:{value}});
const put="收好第一場的門票";
test("對照 重新進入仍保留主題，連按兩次只送一次，頁內失敗保留輸入並報錯",async()=>{
 const x=page("control",null);enter(seed(x.view()),"紅茶");x.close();const y=page("control",null);assert.equal(seed(y.view()).value,"紅茶");y.close();
 let sent=0;const z=page("ctrl",sample("ctrl"),async()=>{sent++;throw Error("離線")});enter(input(z.view()),put);const hit=button(z.view(),"送出").onClick;await Promise.all([hit(),hit()]);assert.equal(sent,1);const v=z.view();z.close();assert.equal(input(v).value,put);assert.ok(cls(v,"dream-error"));
});
test("DM38 既有夢未送出就返回",()=>{
 const c="unsent",t=sample(c),x=page(c,t);enter(input(x.view()),put);aria(x.view(),"返回").onClick();const y=page(c,t),v=y.view();y.close();assert.equal(input(v).value,put);
});
for(const [k,target] of [["DM39","另一場"],["DM40","開新夢"],["DM41","結束頁"],["DM42","有草稿"]])test(k+" 離開後失敗，退到"+target,async()=>{
 const c=k,w=wait(),t=sample(c),x=page(c,t,async()=>{await w.pending;throw Error("離線")});enter(input(x.view()),put);const p=button(x.view(),"送出").onClick();await tick();x.close();
 const b=target==="開新夢"?null:sample(c,"B",target==="結束頁"?[line("正文"),line("收尾","wake")]:undefined);
 const y=page(c,b);y.view();w.finish();await p;if(target==="有草稿"){
 // 這輪另外在已輸入新稿的畫面送達重開後的恢復通知
 y.view();enter(input(y.view()),"新的草稿");j.giveBackInput("dream:"+c,put);
 }
 const v=y.view();y.close();
 if(target==="另一場")return assert.equal(input(v).value,"");
 if(target==="開新夢")return assert.equal(seed(v).value,"");
 const z=page(c,t),back=z.view();z.close();assert.equal(input(back).value,put);
});
test("DM43 已有草稿，開場失敗的退稿遭清掉",()=>{
 const c="lostSeed",x=page(c,null);enter(seed(x.view()),"另一篇主題");j.giveBackInput("dream:"+c,put);assert.equal(seed(x.view()).value,"另一篇主題");x.close();assert.equal(j.peekRecoveredInput("dream:"+c),put);
});
test("DM44 接回背景那一場時筆法不一致",async()=>{
 const c="style-return",t={...sample(c),style:"action" as const};a.saveDreamStyle("inner");
 const w=wait(),x=page(c,t,async()=>{await w.pending;a.saveDreamStory(t);return t});
 const p=button(x.view(),"繼續").onClick();await tick();x.close();const y=page(c,null);y.view();w.finish();await p;const v=y.view();y.close();assert.ok(input(v));assert.equal(btn(v,"動作")["aria-checked"],true);
});
test("DM45 子頁改筆法後回首頁",()=>{
 const c="style";a.saveDreamStyle("inner");const x=open("dream-theatre","DreamTheatre",{characterId:c,characterName:"甲"});
 button(x.view(),"寫一場夢").onClick();const writer=x.view().find(n=>n.type==="writer").props;
 const y=page(c,writer.story);btn(y.view(),"動作").onClick();y.close();writer.onClose();const v=x.view();x.close();assert.equal(a.loadDreamStyle(),"action");assert.equal(btn(v,"動作")["aria-checked"],true);
});
for(const [k,label] of [["DM46","繼續"],["DM47","醒來"],["DM48","接著寫"]])test(k+" 編輯時按"+label,async()=>{
 const t=sample(k,"A",[{...line("原文"),cut:"length"}]);let sent="";
 const x=page(k,t,async(story:any)=>{sent=story.turns[0].text;return story});cls(x.view(),"dream-turn dream-prose-char").onContextMenu({preventDefault(){}});btn(x.view(),"編輯").onClick();enter(aria(x.view(),"編輯這一段"),"新文");
 const b=button(x.view(),label);if(b&&!b.disabled)await b.onClick();x.close();assert.notEqual(sent,"原文");
});
test("DM49 醒來讓未送內容消失",async()=>{
 const c="lost",t=sample(c),x=page(c,t,async()=>({...t,turns:[...t.turns,line("睡醒","wake")]}));enter(input(x.view()),put);
 const b=button(x.view(),"醒來");if(!b.disabled)await b.onClick();const v=x.view();x.close();assert.equal(input(v)?.value,put);
});
test("DM50 已取消的雙指長按",()=>{
 const timers=new Map<number,Function>();let i=0;const wnd={...window,setTimeout:(f:Function)=>{timers.set(++i,f);return i},clearTimeout:(n:number)=>timers.delete(n)};
 const x=open("dream-writer","DreamWriter",{characterId:"finger",characterName:"甲",story:sample("finger")},{},{window:wnd});
 const evt=cls(x.view(),"dream-turn dream-prose-char");evt.onPointerDown({clientX:1,clientY:1});evt.onPointerDown({clientX:2,clientY:2});evt.onPointerCancel();evt.onPointerCancel();
 for(const f of timers.values())f();const v=x.view();x.close();assert.equal(!!btn(v,"編輯"),false);
});
function tabs(){
 const locks=new Set<string>(),navigator={locks:{request:async(key:string,o:any,cb:Function)=>{
  if(locks.has(key))return cb(null);locks.add(key);try{await cb({})}finally{locks.delete(key)}
 }}};
 const tab=()=>{const run=unit("lib/generation-runs.ts",{},{navigator}),journal=unit("lib/generation-journal.ts",{"./generation-runs":run});return {run,journal,modules:{"@/lib/generation-runs":run,"@/lib/generation-journal":journal}}};
 return {a:tab(),b:tab()};
}
for(const [k,check] of [["DM51","重開誤取仍在寫的底稿"],["DM52","第二頁未獲鎖卻清掉第一頁底稿"]])test(k+" "+check,async()=>{
 const {a,b}=tabs(),t=sample(k),w=wait(),x=page(k,t,async()=>{await w.pending;return t},a.modules);
 enter(input(x.view()),put);const p=button(x.view(),"送出").onClick();await tick();const key="float_generation_journal_v1:dream:"+t.id;
 try{
  assert.equal(JSON.parse(localStorage.getItem(key)!).input,put);assert.ok(await b.run.isOtherTabWriting("dream-write:"+k));
  if(k==="DM51"){const taken=await b.journal.takeInterruptedGenerations();assert.equal(taken.some((v:any)=>v.ownerId===t.id),false)}
  else{let called=false;const y=page(k,t,async()=>{called=true;return t},b.modules);enter(input(y.view()),"第二頁");await button(y.view(),"送出").onClick();y.close();assert.equal(called,false);assert.equal(JSON.parse(localStorage.getItem(key)??"{}").input,put)}
 }finally{w.finish();await p;x.close()}
});
const dream={id:"play",characterId:"x",createdAt:1,fragments:["A","B","C"].map(t=>({type:"subtitle",lines:[t]})),wake:{label:"和平",line:"晴天"},wakeStory:"第一句。\n第二句。\n第三句。"};
const skip=(v:any[])=>cls(v,"dream-skip-btn").onClick({stopPropagation(){}});
function stage(){
 let timer:Function=()=>{};const x=open("dream-theatre","DreamStage",{dream,onExit:()=>{}},{},{window:{setTimeout:(f:Function)=>{timer=f;return 1},clearTimeout(){}}});return {...x,fire:()=>timer()};
}
test("DM53 醒來分頁上限",()=>{
 const x=stage();skip(x.view());const v=x.view();x.close();assert.ok(v.filter(n=>n.type==="p").length<=2);
});
test("DM54 點擊換頁同時自動換頁",()=>{
 const x=stage(),v=x.view();x.fire();cls(v,"dream-stage").onClick();const next=x.view();x.close();assert.equal(cls(next,"dream-fragment-text").children,"B");
});
test("DM55 播放時刪正在看的夢",()=>{
 kvSet("float_dreams_v1",JSON.stringify([dream]));const x=open("dream-theatre","DreamTheatre",{characterId:"x",characterName:"甲"});cls(x.view(),"dream-item-play").onClick();assert.ok(x.view().some(n=>n.props.dream?.id===dream.id));d.deleteDream(dream.id);const v=x.view();x.close();assert.equal(d.loadDreams().length,0);assert.ok(!v.some(n=>n.props.dream?.id===dream.id));
});
test("DM56 偷看回來強制蓋過正在看的舊夢",async()=>{
 const pending=wait();kvSet("float_dreams_v1",JSON.stringify([dream]));const x=open("dream-theatre","DreamTheatre",{characterId:"x",characterName:"甲"},{"@/lib/dream-theatre":{...d,generateDream:async()=>pending.pending}});
 const p=aria(x.view(),"偷看一場夢").onClick();cls(x.view(),"dream-item-play").onClick();assert.ok(x.view().some(n=>n.props.dream?.id===dream.id));pending.finish({...dream,id:"new"});await p;const v=x.view();x.close();assert.ok(v.some(n=>n.props.dream?.id===dream.id));
});
test("DM57 偷看時進舊的續寫，回應後疊兩層對話框",async()=>{
 kvSet("float_dreams_v1","[]");a.saveDreamStory(sample("stack"));const x=open("dream-theatre","DreamTheatre",{characterId:"stack",characterName:"甲"},{"@/lib/dream-theatre":{...d,generateDream:async()=>({...dream,characterId:"stack"})}});
 const p=aria(x.view(),"偷看一場夢").onClick();cls(x.view(),"dream-item-play").onClick();await p;const v=x.view();x.close();assert.equal(v.filter(n=>n.props.dream||n.type==="writer").length,1);
});
function scenes(){
 localStorage.removeItem("float_dreams_last_char");
 const x=open("dreams-app","DreamsApp",{},{"@/lib/character-storage":{loadCharacters:()=>[{id:"c",name:"甲"},{id:"d",name:"甲"}]},"@/lib/character-view":{visibleIdIn:(_:any,s:string)=>s},"@/components/ui/use-character-view":{useVisibleCharacters:(_:any,a:any)=>a}});
 const body=()=>cls(x.view(),"dream-scenes");
 const begin=(...xs:number[])=>body().onTouchStart({target:{closest:()=>true},touches:xs.map(clientX=>({clientX,clientY:0}))});
 const end=(clientX:number,clientY=0)=>body().onTouchEnd({changedTouches:[{clientX,clientY}]});
 return {body,begin,end,current:()=>x.view().find(n=>n.props.characterId).props.characterId,close:x.close};
}
test("對照 同名角色按編號切換，43／44、垂直、取消、首尾",()=>{
 const x=scenes();x.begin(100);x.end(57);assert.equal(x.current(),"c");x.begin(100);x.end(56,45);assert.equal(x.current(),"c");x.begin(100);x.body().onTouchCancel();x.end(1);assert.equal(x.current(),"c");x.begin(100);x.end(56);assert.equal(x.current(),"d");x.begin(100);x.end(56);assert.equal(x.current(),"c");x.close();
});
test("DM58 多指觸控換角",()=>{
 const x=scenes();x.begin(100);x.begin(100,20);x.end(20);const id=x.current();x.close();assert.equal(id,"c");
});
test("對照 播放、跳過、再看一次",()=>{
 const x=stage();x.view();x.fire();assert.equal(cls(x.view(),"dream-fragment-text").children,"B");skip(x.view());assert.ok(cls(x.view(),"dream-wake-story"));skip(x.view());btn(x.view(),"再看一次").onClick();assert.equal(cls(x.view(),"dream-fragment-text").children,"A");x.close();
});

test("DZ01 回到同一場有新稿，舊稿退回不可消失",()=>{
 const t=sample("DZ01","DZ01-old"),x=page(t.characterId,t);enter(input(x.view()),"另一份文字");j.giveBackInput("dream:"+t.id,put);
 assert.equal(input(x.view()).value,"另一份文字");x.close();assert.equal(j.peekRecoveredInput("dream:"+t.id),put);
});
