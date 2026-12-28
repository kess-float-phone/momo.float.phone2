import "fake-indexeddb/auto";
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
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as kv from "../../lib/kv-db";
import * as st from "../../lib/music-storage";
import * as bg from "../../lib/music-bg";
import * as q from "../../lib/music-queue";
import * as ly from "../../lib/music-lyrics";
import * as bridge from "../../lib/music-control-bridge";
import * as defaults from "../../lib/music-api-defaults";
import * as color from "../../lib/cover-color";
import * as pos from "../../lib/float-position";
import {localFn} from "./extract";
const timeline=unit("lib/cross-app-timeline.ts",{"./kv-db":kv});
const recent=()=>timeline.loadCrossAppItems("A",{userName:"小滿",enabled:{music:true}});
const song=(id=1,name="測試"+id)=>({id,name,duration:60000,artists:"甲",album:"範例"});
const track=(id="a",over:any={})=>({id,title:"測試"+id,artist:"甲",liked:false,addedAt:"2024-02-29T16:00:00Z",duration:60,...over});
const many=(n:number)=>Array.from({length:n},(_,i)=>track(String(i)));
const content=(x:any):string=>Array.isArray(x)?x.map(content).join(""):x?.props?content(x.props.children):typeof x==="string"||typeof x==="number"?String(x):"";
const m="components/music/",page=m+"music-app.tsx",comment=m+"music-comments.tsx",screen=m+"music-player.tsx";
const press={stopPropagation(){},preventDefault(){},pointerId:1,clientX:10,clientY:5,target:{closest:()=>null,setPointerCapture(){}},currentTarget:{setPointerCapture(){}}};
const closed:Function[]=[];
const put=(field:any,value:string)=>field.onChange({target:{value}});
test.beforeEach(()=>{for(const key of ["music-","float_music","float_listen","ai_phone_music","ai_phone_track","ai_phone_netease"])for(const k of kv.kvKeysWithPrefix(key))kv.kvRemove(k)});
test.afterEach(()=>{for(const end of closed.splice(0))end();bridge.registerMusicControlBridge(null)});
const service=(data:any={},tracks:any[]=[])=>unit("lib/music-service.ts",{"./kv-db":kv,"./music-storage":{loadAllTracks:async()=>tracks},"./music-api-defaults":{...defaults,DEFAULT_NETEASE_API_BASE:"https://unit.invalid"}},{fetch:async(url:string)=>({ok:true,json:async()=>typeof data==="function"?data(url):data})});
function component(filename:string,name:string,props:any={},o:any={}){
 const pl=o.player??{currentTrack:null,queue:[],playMode:"sequence",isPlaying:false,currentTime:0,duration:0};
 const host=mount(filename,name,{"@/lib/music-context":{useMusicControls:()=>pl,useMusicPlayer:()=>pl,useMusicControlsOptional:()=>pl},
  "@/lib/music-storage":o.storage??st,"@/lib/music-service":{isNeteaseConfigured:()=>true,getUserPlaylists:async()=>[],getSongCommentPage:async()=>({total:0}),...o.api},
  "@/lib/music-queue":q,"@/lib/music-bg":{...bg,...o.bg},"@/lib/kv-db":kv,"@/lib/music-lyrics":ly,
  "@/lib/cover-color":color,"@/lib/float-position":pos,"@/lib/theme-storage":{readThemeProfile:()=>({})},
  "@/lib/chat-engine":o.chat??{}, "@/lib/storage-health":o.health??{}},o.env);
 closed.push(host.close);const render=()=>host.render(props);render();
 const c=(s:string)=>cls(render(),s);
 const all=(s:string)=>render().filter(n=>n.props.className===s).map(n=>n.props);
 const click=(s:string)=>{const obj=render().find(n=>n.type==="button"&&(content(n)===s||n.props.title===s||n.props["aria-label"]===s));if(!obj?.props.onClick||obj.props.disabled)throw Error("不可點 "+s);return obj.props.onClick(press)};
 return {render,c,all,click,pl,host};
}
const online=()=>track("netease_1");
function full(api:any={},t=online()){
 return component(screen,"MusicPlayer",{},{api:{getUserPlaylists:async()=>[{id:7,name:"本機測試",trackCount:1}],...api},player:{currentTrack:t,queue:[t],playMode:"sequence",duration:60,currentTime:12}});
}
function settings(api:any={},chat:any={},background:any={}){
 const timers=new Map<number,Function>();let saved=0,id=0;
 const r=component(page,"MusicSettingsTab",{onSaved(){saved++},onBack(){}},{api:{...service(),checkLoginStatus:async()=>({loggedIn:false}),getQrKey:async()=>"unit",getQrImage:async()=>"unit:1",...api},chat,bg:background,
 env:{setInterval:(f:Function)=>{timers.set(++id,f);return id},clearInterval:(n:number)=>timers.delete(n)}});
 return {...r,timers,poll:()=>Array.from(timers.values())[0](),saved:()=>saved};
}
test("MZ01 舊的登入狀態慢回覆蓋新暱稱",async()=>{
 const d=wait(),r=settings({checkLoginStatus:()=>d.pending,checkQrStatus:async()=>({code:803,nickname:"乙",cookie:"dummy"})});
 await r.click("掃碼登入");await r.poll();assert.equal(r.c("music-qr-nickname").children,"乙");
 d.finish({loggedIn:true,nickname:"甲"});await tick();assert.equal(r.c("music-qr-nickname").children,"乙");
});
test("MZ02 輪詢先報過期又收到舊等待狀態",async()=>{
 const d=wait();let i=0;const r=settings({checkQrStatus:()=>++i===1?d.pending:Promise.resolve({code:800})});
 await r.click("掃碼登入");const t=r.poll();await r.poll();assert.match(r.c("music-qr-status").children,/過期/);
 d.finish({code:802});await t;assert.match(r.c("music-qr-status").children,/過期/);
});
test("MZ03 收藏選單同一首連按兩下",async()=>{
 const d=wait(),sent:any[]=[];const r=full({addTracksToPlaylist:async(_:any,ids:any[])=>{sent.push(...ids);return d.pending},recordTrackPlaylist:()=>{}});
 await r.click("喜歡");await tick();const a=r.c("music-playlist-picker-item").onClick();const b=r.c("music-playlist-picker-item").onClick();
 d.finish({ok:true});await Promise.all([a,b]);assert.equal(sent.length,1);
});
test("MZ04 換歌另開收藏選單，舊操作完成不能關閉新選單",async()=>{
 const d=wait();const r=full({addTracksToPlaylist:()=>d.pending,recordTrackPlaylist:()=>{}});
 await r.click("喜歡");await tick();const task=r.c("music-playlist-picker-item").onClick();r.c("music-playlist-picker-close").onClick();
 r.pl.currentTrack=track("netease_2");r.render();await r.click("喜歡");await tick();
 if(!r.c("music-playlist-picker-item"))throw Error("第二個選單未開");
 d.finish({ok:true});await task;assert.ok(r.c("music-playlist-picker-item"));
});
test("MZ05 關閉設定後略過舊掃碼回應",async()=>{
 const d=wait(),r=settings({getQrKey:()=>d.pending});const t=r.click("掃碼登入");r.host.close();d.finish("unused");await t;assert.equal(r.timers.size,0);
});
