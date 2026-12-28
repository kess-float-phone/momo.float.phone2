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
import * as serial from "../../lib/data-management/serializers";
const fail=async()=>{throw Error("transaction aborted")};
const old="2000-01-01T00:00:00Z",mid="mc_123_abc",ref="media-store://"+mid;
const picture={id:"1",mediaType:"image",mediaUrl:ref,createdAt:old,content:"已刪原文"};
const note={id:"1",createdAt:old,imageAssetId:"chat_bg_a",imageAssetIds:["chat_bg_a","chat_bg_b"]};
const pdfList=async()=>[{bookId:"pdf",bytes:8}];
function space(opt:any={}){
  const removed:string[]=[],writes:any[]=[],messages=opt.messages??[],posts=opt.posts??[];
  const now=Date.parse("2026-01-01T00:00:00Z");
  class Clock extends Date{static now(){return now}}
  let state={notes:opt.notes??[]},flags=new Map<string,string>();
  const table=(items:any[])=>({toArray:async()=>items,each:async(fn:Function)=>items.forEach(x=>fn(x)),put:async(x:any)=>writes.push(x)});
  const deps:any={
   "./chat-db":{chatDb:{messages:table(messages)},dbWriteMessage:opt.write??(async(x:any)=>writes.push(x))},
   "./chat-storage":{updateChatMessage:opt.update??(()=>null)},
   "./data-management/modules":{DATA_MODULES:[{sources:[{type:"indexeddb",dbName:"AiPhoneChatDB"}]}]},
   "./data-management/serializers":serial,"./dwelling-storage":{listDwellingLayouts:async()=>[]},
   "./kv-db":{registerKvMigration(){},kvEntries:()=>opt.kv??[],isKvHydrated:()=>opt.ready!==false,hydrateKvDb:async()=>{},kvGet:(k:string)=>flags.get(k),kvSet:(k:string,v:string)=>flags.set(k,v)},
   "./media-cache-storage":{listMediaCacheSummaries:async()=>opt.media??[],MEDIA_STORE_PROTOCOL:"media-store://",
    isMediaStoreRef:(x:string)=>x.startsWith("media-store://"),loadMediaBlob:async()=>({category:"image",blob:new Blob(["12345678"])}),
    deleteMediaRef:opt.drop??(async(x:string)=>removed.push(x))},
   "./moments-storage":{hydrateMomentsStorage:async()=>{},updateMomentPost:()=>null},"./moments-db":{momentsDb:{posts:table(posts)}},
   "./music-storage":{loadAllTracks:async()=>opt.tracks??[],getAudioBlob:async()=>new Blob(["1234"]),deleteTrack:opt.music??(async(x:string)=>removed.push(x))},
   "./reading-storage":{hydrateReadingStorage:opt.books??(async()=>{}),loadBooks:()=>opt.catalog??[],listRawFileSummaries:opt.raw??(async()=>[]),deleteRawFile:async(x:string)=>removed.push(x)},
   "./xiaohongshu-storage":{loadXiaohongshuState:()=>state,saveXiaohongshuState:(v:any)=>state=v},
   "./theme-storage":{collectThemeAssetIds:()=>[],readThemeProfile:()=>({}),deleteThemeAsset:async(x:string)=>removed.push(x)},
   "./idb-open":{openExistingIndexedDb:async()=>({db:null,missing:!messages.length}),openIndexedDbAtLeast:async()=>null}
  };
  const env={indexedDB:{open(){const r:any={};queueMicrotask(()=>r.onerror());return r}},Date:Clock};
  const mm=unit("lib/media-maintenance.ts",deps,env);
  const ss=unit("lib/storage-space.ts",{...deps,"./media-maintenance":{...mm,listThemeAssetSummaries:async()=>[{id:"chat_bg_a",bytes:5},{id:"chat_bg_b",bytes:7}]}},env);
  return {mm,ss,removed,writes,state:()=>state,clear:(id:string,d=7)=>ss.clearStorageCategory(id,{keepDays:d})};
}
const media=[{id:mid,bytes:8,createdAt:1}];
test("對照 已知 PDF 留著，KV 引用保護檔案，新音樂保留",async()=>{
  const q=space({catalog:[{id:"pdf",format:"pdf"}],raw:pdfList,kv:[{key:"x",value:JSON.stringify({url:ref})}],media,tracks:[{id:"a",addedAt:"2025-12-31T23:59:00Z"}]});
  for(const key of ["reading_raw_files","orphan_media","local_music"])await q.clear(key);
  assert.deepEqual(q.removed,[]);
});
test("SET218 書目讀不到就刪 PDF 原檔",async()=>{
  const q=space({books:fail,raw:pdfList});await q.clear("reading_raw_files").catch((e:Error)=>{if(!/aborted/.test(e.message))throw e});assert.deepEqual(q.removed,[]);
});
test("SET219 來源打不開就把聊天圖當無引用",async()=>{
  const q=space({messages:[picture],media});await q.clear("orphan_media").catch((e:Error)=>{if(!/無法開啟資料庫|還沒讀完/.test(e.message))throw e});assert.deepEqual(q.removed,[]);
});
test("SET220 KV 還沒就緒就做殘留媒體清理",async()=>{
  const q=space({media,ready:false});await q.clear("orphan_media").catch((e:Error)=>{if(!/無法開啟資料庫|還沒讀完/.test(e.message))throw e});assert.deepEqual(q.removed,[]);
});
test("SET221 多圖只統計首張",async()=>{
  const q=space({notes:[note]});const rows=await q.ss.scanStorageSpace();
  assert.equal(rows.find((x:any)=>x.id==="xiaohongshu_images").bytes,12);
});
test("SET222 清理多圖後陣列仍在",async()=>{
  const q=space({notes:[note]});const r=await q.clear("xiaohongshu_images");
  assert.equal(r.cleared,1);assert.equal(q.state().notes[0].imageAssetIds?.length??0,0);
});
test("對照 自動維護會清同一篇所有圖",async()=>{
  const q=space({notes:[note]});await q.mm.runMediaMaintenance({force:true});
  assert.equal(q.state().notes[0].imageAssetIds,undefined);
});
test("SET223 舊聊天圖和新圖參照相同，保留七天仍刪實體",async()=>{
  const q=space({messages:[picture,{...picture,id:"2",createdAt:"2025-12-31T23:59:00Z"}]});await q.clear("chat_images");assert.deepEqual(q.removed,[]);
});
test("SET224 同一媒體兩個氣泡統計兩倍",async()=>{
  const q=space({media,messages:[picture,{...picture,id:"2"}]});const rows=await q.ss.scanStorageSpace();
  assert.equal(rows.find((x:any)=>x.id==="chat_images").bytes,8);
});
test("SET225 清理等待途中已刪的聊天被寫回",async()=>{
  const w=wait();let live:any=picture;
  const q=space({messages:[picture],drop:()=>w.pending,update:()=>live});
  const p=q.clear("chat_images");await tick();live=null;w.finish();await p;
  assert.deepEqual(q.writes.map(x=>x.content),[]);
});
test("SET226 刪音樂失敗仍顯示已釋放",async()=>{
  const q=space({tracks:[{id:"x",addedAt:old}],music:fail});
  assert.deepEqual(await q.clear("local_music"),{cleared:0,freedBytes:0,failed:1});
});
test("SET227 自動維護刪曲失敗仍報成功",async()=>{
  const q=space({tracks:[{id:"x",addedAt:old}],music:fail});
  const r=await q.mm.runMediaMaintenance({auto:true});
  assert.deepEqual([r.musicTracksCleaned,r.freedBytes],[0,0]);
});
test("SET228 聊天圖片回寫失敗仍計一筆",async()=>{
  const q=space({messages:[picture],write:fail});assert.equal((await q.clear("chat_images")).cleared,0);
});
test("SET229 朋友圈快取查無資料仍算清掉",async()=>{
  const q=space({posts:[{id:"p",createdAt:old,photoUrl:"data:image/png;base64,AQID"}]});
  assert.equal((await q.clear("moments_images")).cleared,0);
});
test("SET230 恰滿七天手動和自動清理結果不同",async()=>{
  const tracks=[{id:"x",addedAt:"2025-12-25T00:00:00Z"}];const q=space({tracks}),r=space({tracks});
  await q.clear("local_music");await r.mm.runMediaMaintenance({force:true});
  assert.deepEqual(q.removed,r.removed);
});
test("SET231 時間讀不懂手動仍當過期",async()=>{
  const q=space({tracks:[{id:"x",addedAt:"日期未知"}]});await q.clear("local_music",30);assert.deepEqual(q.removed,[]);
});
test("SET232 語音實體刪除失敗仍算釋放",async()=>{
  const q=space({messages:[{...picture,mediaType:"audio"}],drop:fail});
  assert.equal((await q.clear("chat_voice")).freedBytes,0);
});
test("SET233 清除音樂清單時讀取失敗沒提示",async()=>{
  const clear=localFn("lib/storage-space.ts","clearLocalMusic",{loadAllTracks:fail,cutoffMs:()=>1});
  await assert.rejects(clear(30));
});
test("SET234 聊天實體刪除失敗仍移除唯一引用",async()=>{
  const q=space({messages:[picture],drop:fail});await q.clear("chat_images");
  assert.equal(q.writes.length,0);
});
test("SET235 聊天圖自動清理失敗計數也增加",async()=>{
  const q=space({messages:[picture],write:fail});const r=await q.mm.runMediaMaintenance({auto:true});assert.equal(r.chatImagesCleaned,0);
});
test("SET236 舊語音處理時把同訊息新錄音清掉",async()=>{
  const w=wait();let live={...picture,mediaType:"audio"};
  const q=space({messages:[live],drop:()=>w.pending,update:(_:any,patch:any)=>live={...live,...patch}});
  const p=q.clear("chat_voice");await tick();live={...live,mediaUrl:"media-store://mc_456_bcd"};w.finish();await p;
  assert.equal(live.mediaUrl,"media-store://mc_456_bcd");
});
