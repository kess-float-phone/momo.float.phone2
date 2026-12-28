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
import {kvGet,kvSet} from "../../lib/kv-db";
import * as auto from "../../lib/auto-api";
import * as tasks from "../../lib/custom-app-host-api";
import * as length from "../../lib/length-limits";
import * as nv from "../../lib/number-draft";
import * as view from "../../lib/character-view";
import * as line from "../../lib/line-list";
const file=(s:string)=>"components/settings/"+s+".tsx";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
const controls=(nodes:any[],type:string)=>nodes.filter(n=>n.type===type).map(n=>n.props);
const change=(el:any,value:string)=>el.onChange({target:{value}});
const input=(n:any[])=>controls(n,"input")[0];
const select=(n:any[],idx=0)=>controls(n,"select")[idx];
const report={status:"pending",contentPreview:"等待處理",id:"a",createdAt:0};
function admin(extra:any={},share:any={}){
  const m=mount(file("moderation-center"),"ModerationCenter",{
    "@/lib/moderation-client":{fetchReports:async()=>[],...extra},
    "@/lib/resource-hub-review":{canManageShareRepo:async()=>false,fetchAutoApprove:async()=>false,
      listShareSubmissions:async()=>[1,2].map(number=>({number,title:String(number),createdAt:0})),parseShareClaim:()=>null,...share}
  });return ()=>m.render({});
}
test("SET237 檢舉切已處理，慢到的待處理仍可下架",async()=>{
  const w=wait(),show=admin({fetchReports:async(s:string)=>s==="pending"?w.pending:[]});
  btn(show(),"已處理").onClick();show();await tick();w.finish([report]);await tick();
  assert.equal(!!btn(show(),"下架內容"),false);
});
test("SET238 已處理查詢失敗，舊待處理留下",async()=>{
  const show=admin({fetchReports:async(s:string)=>{if(s==="pending")return [report];throw Error("斷線")}});
  show();await tick();btn(show(),"已處理").onClick();show();await tick();
  assert.equal(!!btn(show(),"駁回"),false);
});
test("SET239 從 A 切 B 拒絕投稿，理由會送給 B",async()=>{
  const sent:any[]=[],show=admin({}, {rejectShareSubmission:async(...args:any[])=>sent.push(args)});
  btn(show(),"集市審核").onClick();show();await tick();
  btn(show(),"拒絕").onClick();change(input(show()),"僅 A 的細節");
  btn(show(),"拒絕").onClick();btn(show(),"確認拒絕").onClick();await tick();
  assert.deepEqual(sent,[[2,""]]);
});
test("SET240 A 審核回來清掉 B 剛打的理由",async()=>{
  const w=wait(),show=admin({},{approveShareSubmission:()=>w.pending});
  btn(show(),"集市審核").onClick();show();await tick();
  btn(show(),"通過並上架").onClick();
  controls(show(),"button").filter(x=>x.children==="拒絕")[1].onClick();
  change(input(show()),"保留");w.finish();await tick();assert.equal(input(show())?.value,"保留");
});
test("SET241 重新整理後同號投稿仍是舊預覽",async()=>{
  let value="原文";
  const show=admin({},{fetchShareSubmissionFiles:async()=>[{path:"a",textPreview:value}]});
  btn(show(),"集市審核").onClick();show();await tick();
  btn(show(),"檢視內容").onClick();await tick();assert.equal(controls(show(),"pre")[0].children,"原文");
  value="新版";controls(show(),"button").find(x=>x.children?.includes?.("重新整理")).onClick();await tick();
  btn(show(),"收起內容").onClick();btn(show(),"檢視內容").onClick();await tick();assert.equal(controls(show(),"pre")[0].children,"新版");
});
const enter=(show:any,name:string)=>{change(input(show()),name);input(show()).onKeyDown({key:"Enter"})};
const who=(username:string)=>({user:{username,id:username,status:"active"}});
test("SET242 Enter 可重送使用者搜尋，慢回的舊人蓋掉新結果",async()=>{
  const w=wait(),show=admin({moderationApi:async({username}:any)=>username==="a"?w.pending:who("b")});
  btn(show(),"使用者管理").onClick();enter(show,"a");enter(show,"b");await tick();
  w.finish(who("a"));await tick();assert.equal(controls(show(),"strong")[0]?.children,"b");
});
test("SET243 查下一人失敗，停權按鈕仍指向上一人",async()=>{
  const show=admin({moderationApi:async({username}:any)=>{if(username==="a")return who("a");throw Error("斷線")}});
  btn(show(),"使用者管理").onClick();enter(show,"a");await tick();enter(show,"b");await tick();
  assert.equal(!!btn(show(),"停權"),false);
});
test("SET244 市場清單回傳截半內容當空清單",async()=>{
  const api=unit("lib/custom-app-market-client.ts",{"./connection-error-text":{connectionErrorText:()=>null}},{fetch:async()=>new Response("{")});
  await assert.rejects(api.fetchCustomAppMarketAdminItems({view:"pending",adminKey:""}));
});
test("SET245 第 51 件無法出現在待審列表",async()=>{
  const api=unit("lib/resource-hub-review.ts",{"./resource-hub-client":{loadResourceHubSource:()=>({owner:"demo",repo:"demo"})},"./resource-hub-upload":{loadUploadConfig:()=>({githubToken:"stub"})}},{
    fetch:async(url:string)=>{const u=new URL(url),n=Number(u.searchParams.get("per_page")),p=Number(u.searchParams.get("page")??1);return Response.json(Array.from({length:51},(_,number)=>({number})).slice((p-1)*n,p*n))}
  });
  assert.equal((await api.listShareSubmissions()).length,51);
});

import * as clip from "../../lib/clip-text";
import * as registry from "../../components/debug-prompt-registry";
const chars=[{id:"a",name:"小甲"},{id:"b",name:"小乙"}];
const fakeResult=(content:string)=>({characterName:"小甲",model:"m",presetName:"p",messages:[{role:"system",content}]});
function preview(mods:any={}){
  const m=mount("components/debug-prompt-panel.tsx","DebugPromptPanel",{
    "@/lib/clip-text":clip,"@/lib/debug-store":{getDebugChatState:()=>null,getDebugPromptSnapshot:()=>null},
    "@/lib/floating-dock-store":{getFloatingDockState:()=>({})},
    "@/lib/calendar-utils":{getWeekStartIso:()=>"2024-02-26"},
    "@/lib/chat-storage":{CHAT_APP_SETTINGS_UPDATED_EVENT:"fixture",loadChatAppSettings:()=>({promptViewerEnabled:true}),
      hydrateChatStorage:async()=>{},loadChatContacts:()=>[],loadChatSessions:()=>chars.map(x=>({id:x.id,contactId:x.id})),loadChatMessages:()=>[]},
    "@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/character-view":{orderCharacters:(x:any)=>x},
    "@/lib/reading-storage":{loadBooks:()=>[]},"@/lib/map-storage":{loadMapWorlds:()=>[]},
    "@/lib/moments-storage":{getAllPosts:()=>[]},
    "@/components/debug-prompt-registry":registry,"@/lib/diary-entry-storage":{loadDiaryEntries:()=>[]},
    ...mods
  },{requestAnimationFrame:()=>0,document:{addEventListener(){},removeEventListener(){}}});
  const show=()=>m.render({});
  show();aria(show(),"開啟提示詞檢視器").onClick({stopPropagation(){}});
  return Object.assign(show,{choose:(tab:string)=>{btn(show(),tab).onClick();show();show()},run:()=>btn(show(),"預覽").onClick(),body:()=>cls(show(),"pv-msg-body")?.children});
}
test("對照 切離已完成的日記預覽後不顯示舊內容",async()=>{
  const p=preview({"@/lib/diary-entry-engine":{previewDiaryEntryPromptPayload:async()=>fakeResult("日記")}});
  p.choose("日記");await p.run();assert.equal(p.body(),"日記");p.choose("購物");assert.equal(p.body(),undefined);
});
test("SET246 讀日記時切到購物，日記提示詞跑進購物頁",async()=>{
  const w=wait(),p=preview({"@/lib/diary-entry-engine":{previewDiaryEntryPromptPayload:()=>w.pending}});
  p.choose("日記");const task=p.run();p.choose("購物");w.finish(fakeResult("私人日記"));await task;assert.equal(p.body(),undefined);
});
test("SET247 切換角色仍看到上一人的日曆提示",async()=>{
  const p=preview({"@/lib/calendar-engine":{previewCalendarPromptPayload:async()=>fakeResult("私人行程")}});
  p.choose("日曆");await p.run();change(select(p()),"b");p();assert.equal(p.body(),undefined);
});
test("SET248 朋友圈第二次預覽失敗，第一次結果仍在",async()=>{
  let result:any=fakeResult("甲的貼文");const p=preview({"@/lib/moments-engine":{previewMomentsPostPrompt:async()=>result}});
  p.choose("朋友圈");change(select(p(),1),"a");await p.run();result=null;change(select(p(),1),"b");await p.run();assert.equal(p.body(),undefined);
});
test("SET249 線下待傳字換到另一個會話",()=>{
  const p=preview();btn(p(),"線下 OFF").onClick();
  change(input(p()),"只給甲");change(select(p()),"b");p();assert.equal(input(p()).value,"");
});
test("SET250 換書的等待時間，用新書配舊章",async()=>{
  const w=wait(),received:any[]=[];
  const p=preview({"@/lib/reading-storage":{loadBooks:()=>[{id:"a"},{id:"b"}],hydrateReadingStorage:async()=>{},
    loadAnnotations:async()=>[],loadChapters:async(id:string)=>id==="a"?[{index:0,title:"甲第一章"}]:w.pending},
    "@/lib/reading-engine":{previewReadingAnnotationPrompt:async(b:any,c:any)=>{received.push([b.id,c.title]);return fakeResult("ok")}}});
  p.choose("閱讀");await tick();p();await tick();change(select(p(),2),"b");p();
  if(!btn(p(),"預覽").disabled)await p.run();w.finish([]);await tick();assert.deepEqual(received,[]);
});
test("SET251 119 字接表情預覽切半",async()=>{
  const p=preview({"@/lib/calendar-engine":{previewCalendarPromptPayload:async()=>fakeResult("a".repeat(119)+"💬b")}});
  p.choose("日曆");await p.run();assert.ok(p.body().isWellFormed());
});
test("SET252 預覽線下同時開追發仍忽略追發",async()=>{
  const calls:any[]=[];
  const p=preview({"@/lib/chat-engine":{previewPromptRequestSnapshot:async(_:any,h:any,opt:any)=>calls.push(opt)},
    "@/lib/chat-offline-storage":{loadChatOfflineTurns:()=>[]},"@/lib/offline-prompt-builder":{buildOfflinePromptHistory:()=>[]}});
  btn(p(),"追發 OFF").onClick();btn(p(),"線下 OFF").onClick();await btn(p(),"預覽 Prompt").onClick();
  assert.ok(calls[0].followUpAuto||!btn(p(),"追發 ON"));
});
