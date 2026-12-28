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
  const react={Component:class {},startTransition:(fn:Function)=>fn(),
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
import {runDigest,undoLastDigest,planDigest,parseDigestOutput,loadDigestReports,collectDigestMaterial} from "../../lib/memory-digest";
import {loadLinks} from "../../lib/memory-links";
import * as types from "../../lib/memory-types";
import * as room from "../../lib/memory-rooms";
import * as boxes from "../../lib/memory-boxes";
import * as dates from "../../lib/memory-date-edit";
import * as patch from "../../lib/memory-patch";
import * as how from "../../lib/memory-how-known";
import * as links from "../../lib/memory-links";
const bank="components/memory/memory-bank-page.tsx",timeline="components/memory/memory-timeline.tsx";
const run=(id:string)=>runDigest(id,"阿澈",{force:true});
async function start(){
 const {id}=newChar({},{vectorRecallEnabled:false});
 const one=await put(id,id+"a","看月亮",{metadata:{room:"recent"}});
 const two=await put(id,id+"b","買書",{metadata:{room:"recent"}});
 return {id,one,two};
}
test("ME151 撤銷消化後材料應可重試",async()=>{
 const {id}=await start();
 setModel(()=>JSON.stringify({worry:[{content:"怕下雨",from:["E1"]}]}));
 assert.equal((await run(id)).success,true);assert.equal((await undoLastDigest(id)).success,true);
 assert.equal((await run(id)).success,true);
});
test("ME152 撤銷消化要退回因果連結",async()=>{
 const {id}=await start();setModel(()=>JSON.stringify({causes:[["E1","E2"]]}));
 await run(id);await undoLastDigest(id);assert.deepEqual(loadLinks(id),{});
});
test("ME153 錯誤回傳不能消耗本次材料",async()=>{
 const {id}=await start();setModel(()=>'{"error":"offline"}');
 assert.equal((await run(id)).success,false);
});
test("ME154 無效來源不應創造新的擔心",async()=>{
 const {id}=await start();setModel(()=>JSON.stringify({worry:[{content:"她要離開",from:["E42"]}]}));
 await run(id);assert.equal((await db.loadMemoryEntries(id)).some(e=>e.content==="她要離開"),false);
});
test("ME155 重複動作不能重複加重一次",async()=>{
 const {id}=newChar();const a=await put(id,"worried","擔心",{metadata:{room:"unresolved"}});
 const action={id:"A1",action:"deepen"};
 const plan=planDigest(id,{episodes:[],unresolved:[a],hopes:[]},parseDigestOutput(JSON.stringify({unresolved:[action,action]}))!,"log",Date.now());
 assert.equal(plan.updates[0].metadata?.deepenCount,1);
});
test("ME156 等消化時刪掉的記憶不應出現在紀錄",async()=>{
 const {id}=newChar();await put(id,"lost","私人秘密",{metadata:{room:"unresolved",unresolvedState:"open"}});
 setModel(async()=>{await db.deleteMemoryEntry("lost");return JSON.stringify({unresolved:[{id:"A1",action:"resolve"}]})});
 await run(id);assert.doesNotMatch(JSON.stringify(loadDigestReports(id)),/私人秘密/);
});
test("ME157 回傳錯誤物件不能存成文字",()=>{
 assert.equal(parseDigestOutput('{"worry":[{"content":{}}]}')?.worry.length,0);
});
test("ME158 消化不應讀到未來記下的事",async()=>{
 const {id}=newChar();const a=await put(id,"future","明天才知道",{createdAt:new Date(Date.now()+86400000).toISOString(),metadata:{room:"recent"}});
 assert.equal(collectDigestMaterial([a],undefined,Date.now()).episodes.length,0);
});
test("對照 消化被截斷、失敗與讀回",async()=>{
 const {id}=await start();
 for(const reply of [{truncated:"{}"},{status:503}]){setModel(()=>reply);assert.equal((await run(id)).success,false)}
 assert.equal((await db.loadMemoryEntries(id)).length,2);assert.equal(loadDigestReports(id).length,0);
});
const parse=localFn(timeline,"readEntry",{splitInner:(message:string)=>({message})});
test("ME159 群聊同名成員不是使用者",()=>{
 assert.equal(parse({sourceApp:"chat",sourceDetail:"group",content:"[群聊「同事」] 阿禾: 下班"},"阿禾").isUser,false);
});
test("ME160 改名後私聊本人仍是本人",()=>{
 assert.equal(parse({sourceApp:"chat",authorType:"user",content:"[私聊] 舊名: 下班",byUser:true},"新名").isUser,true);
});
test("ME161 姓名含冒號不能侵入正文",()=>{
 assert.equal(parse({sourceApp:"chat",content:"[私聊] 小名: 阿禾: 下班",byUser:true},"小名: 阿禾").message,"下班");
});
const buildCluster=localFn(timeline,"buildCluster",{withoutStickerTags:(s:string)=>s});
const clusters=localFn(timeline,"clusterByTimeGap",{buildCluster,CLUSTER_GAP_MS:1800000});
const ev=(timestamp:string,message="好")=>({id:timestamp,timestamp,message,type:"chat"});
test("ME162 不同時區差八小時應分兩段",()=>{
 assert.equal(clusters([ev("2026-12-31T23:59:00-08:00"),ev("2027-01-01T00:01:00+00:00")]).length,2);
});
test("ME163 35 字摘錄不應切半表情",()=>assert.ok(buildCluster([ev("2026-12-01","字".repeat(34)+"😀")]).excerpts[0].isWellFormed()));
test("對照 時間線分段 0、1、30 分、超過 1 毫秒",()=>{
 assert.equal(clusters([]).length,0);
 const list=[0,1800000,3600001].map(t=>ev(new Date(t).toISOString()));
 for(const n of [1,2,3])assert.equal(clusters(list.slice(0,n)).length,n===3?2:1);
});
function view(data:any={}){
 const original={id:"entry",type:"long_term",characterId:"a",content:"初稿",createdAt:"2026-05-05T00:00:00Z",importance:0.61,metadata:{},...data.original};
 const chars=[{id:"a",name:"甲"},{id:"b",name:"乙"}];
 const out:any={chars,original,notices:[],rows:data.rows??[original],saved:[],config:{...types.DEFAULT_MEMORY_CONFIG,vectorRecallEnabled:false}};
 const storage={loadMemoryConfig:()=>out.config,saveMemoryConfig:(x:any)=>out.config=x,getAllCharacterIdsWithMemories:async()=>[],
 getSummaryDoneAt:()=>null,getLastSummarizedTimestamp:()=>null,getLastCoreSummarizedTimestamp:()=>null,
 loadMemoryEntriesByType:async(id:string,t:string)=>t==="long_term"?(data.load?data.load(id):out.rows):[],
 saveMemoryEntry:async e=>{out.saved.push(e);return true},
 patchMemoryEntry:async(_,fn)=>{const e=fn({...original,...data.current});out.saved.push(e);return e}};
 const v=mount(bank,"MemoryBankPage",{
 "@/lib/memory-storage":storage,"@/lib/memory-types":types,"@/lib/memory-rooms":room,"@/lib/memory-date-edit":dates,"@/lib/memory-links":links,"@/lib/memory-boxes":boxes,"@/lib/memory-how-known":how,"@/lib/memory-patch":patch,
 "@/lib/character-storage":{loadCharacters:()=>chars},"@/lib/character-view":{visibleCharacters:(_,items)=>items},"@/lib/ui-accent-colors":{BINDING_ACCENTS:{}},
 "./embedding-api-row":{useEmbeddingSetup:()=>({setup:null})},"@/lib/short-term-assembler":{loadNativeTimeline:()=>[],filterTimelineByAllowedSources:()=>[]},
 "@/lib/memory-timeline-text":{withOldInnerThoughts:()=>[]},"@/lib/chat-storage":{hydrateChatStorage:async()=>{},loadChatSessions:()=>[]},
 "@/lib/memory-dynamics":{loadRecallStats:()=>({})},"@/lib/character-time":{normalizeTimeZone:()=>undefined,getSystemTimeZone:()=>"Asia/Taipei"},
 "@/lib/memory-digest":{lastDigestRun:()=>null,loadDigestReports:()=>[],isDigestEntry:()=>false},
 "./memory-room-grid":{countByRoom:()=>({}),MemoryShowAll:"all"}
 });
 out.props={selectedCharId:"a",openTab:"long",view:"detail",onNotice:(msg:string)=>out.notices.push(msg),...data.props};
 out.draw=()=>v.render(out.props);
 out.find=(key:string,wanted:any)=>out.draw().find(n=>n.props[key]===wanted)?.props;
 out.click=(key:string,wanted:any)=>out.find(key,wanted).onClick({stopPropagation(){}});
 out.open=async()=>{out.draw();await tick();out.draw();out.draw().find(n=>n.type==="all").props.onClick();};
 out.edit=async()=>{await out.open();out.click("title","編輯")};
 out.save=()=>out.click("children","儲存記憶");
 return out;
}
test("ME164 只改內容不應量化舊重要度",async()=>{
 const x=view();await x.edit();x.draw().find(n=>n.type==="textarea").props.onChange({target:{value:"改字"}});await x.save();
 assert.equal(x.saved[0].importance,0.61);
});
test("ME165 編輯器沒有動標籤，應保留背景最新標籤",async()=>{
 const x=view({current:{tags:["新標籤"]}});await x.edit();await x.save();assert.deepEqual(x.saved[0].tags,["新標籤"]);
});
test("ME166 便利貼在編輯時過期，未選續期不應重貼",async()=>{
 const until=new Date(Date.now()+300000).toISOString();
 const x=view({original:{metadata:{pinnedUntil:until}}});await x.edit();
 const real=Date.now;Date.now=()=>Date.parse(until)+1;try{await x.save()}finally{Date.now=real}
 assert.equal(x.saved[0].metadata.pinnedUntil,until);
});
test("ME167 清空日期不可無提示忽略",async()=>{
 const x=view();await x.edit();x.find("type","date").onChange({target:{value:""}});await x.save();
 assert.equal(x.notices.includes("長期記憶已儲存")&&x.saved[0]?.createdAt===x.original.createdAt,false);
});
test("ME168 兩次快速儲存新增只寫一次",async()=>{
 const x=view({rows:[]});x.draw();await tick();x.click("className","mem-empty-add-btn");
 x.draw().find(n=>n.type==="textarea").props.onChange({target:{value:"初稿"}});
 const buttons=x.draw().filter(n=>n.props.onClick?.name==="handleSaveManualMemory");
 await Promise.all(buttons.map(n=>n.props.onClick()));assert.equal(x.saved.length,1);
});
test("ME169 較慢的甲不應取代現在看的乙",async()=>{
 let release:any;const wait=new Promise(r=>release=r);
 const x=view({load:async id=>{if(id==="a")await wait;return [{...x.original,characterId:id,content:id==="a"?"甲的密語":"乙的事情"}]}});
 x.draw();await tick();x.props.selectedCharId="b";await x.open();release();await tick();
 const texts=x.draw().map(n=>n.props.children).filter(v=>typeof v==="string");
 assert.ok(texts.includes("乙的事情")&&!texts.includes("甲的密語"),JSON.stringify(texts));
});
test("ME170 選定後被刪除的角色不應使按鈕拋錯",async()=>{
 const x=view({props:{view:"list"}});x.draw();await tick();x.click("className","ui-chip");x.chars.shift();
 assert.doesNotThrow(()=>x.click("className","ui-chip ui-chip-lg"));
});
test("ME171 空白提示詞不能存成有效自訂值",async()=>{
 const x=view({props:{view:"settings",selectedCharId:undefined}});x.draw();await tick();
 x.draw().filter(n=>n.props.className==="menu-item settings-row settings-row-link").at(-1).props.onClick();
 x.draw().find(n=>n.type==="textarea").props.onChange({target:{value:"   \n"}});
 x.draw().find(n=>n.props.onClick?.name==="handleSavePrompt").props.onClick();
 assert.ok(x.config.summarizationPrompt.trim());
});
test("ME172 多選全選應包含第 61 筆",async()=>{
 const rows=Array.from({length:61},(_,i)=>({id:String(i),content:"文字",createdAt:"2026-12-01",type:"long_term",importance:.5}));
 const x=view({rows});await x.open();x.click("className","mem-select-btn");x.click("children","全選");
 assert.equal(x.find("className","mem-undo-text").children.join(""),"已選 61 條");
});
test("對照 新增拒空白及過長，含換行完整輸入會保留",async()=>{
 const x=view({rows:[]});x.draw();await tick();x.click("className","mem-empty-add-btn");
 const type=(value:string)=>x.draw().find(n=>n.type==="textarea").props.onChange({target:{value}});
 for(const v of [" \n","字".repeat(3001)]){type(v);assert.equal(x.find("children","儲存記憶").disabled,true)}
 type("  ０\n😀  ");await x.save();assert.equal(x.saved[0].content,"０\n😀");assert.equal(x.saved.length,1);
});
