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
const item=(id:string)=>({id,name:"書信"+id,preview:"一張紙"});
const desk=(id="desk",items=[item(id+"1"),item(id+"2")])=>({id,label:"書桌",en:"table",icon:"🖋",position:"center",items});
const room=(id="room")=>({id,name:"臥室",en:"bed",description:"有風",furniture:[desk(),desk("lamp")]});
const home=():any=>({rooms:[room()]});

import * as e from "../../lib/dwelling-engine";
import * as db from "../../lib/dwelling-storage";
import * as regen from "../../lib/dwelling-regenerate";
import * as pg from "../../lib/dwelling-item-page";
import * as img from "../../lib/dwelling-image";
const roomProps=(v:any[])=>v.find(n=>n.type==="Room")?.props;
const all=(v:any[],name:string)=>v.filter(n=>n.props.className===name).map(n=>n.props);
const detail=(v:any[])=>cls(v,"dwelling-detail-name")?.children;
const html=(v:any[])=>v.find(n=>n.type==="Html")?.props.content;
async function app(layout:any=home(),opts:any={}){
 const state:any={data:layout,chars:[{id:"a",name:"甲"}],writes:[],cleared:[],images:[],deleted:[],explored:[],called:[],cache:{},idle:0,...opts};
 const props={visible:true,onClose(){},onIdle(){state.idle++}};
 const storage={...db,loadDwellingImageEnabled:()=>!!opts.enabled,
 loadDwellingLayout:async(id:string)=>state.load?await state.load(id):state.data?{layout:state.data}:null,
 saveDwellingLayout:async(id:string,l:any)=>{state.writes.push([id,structuredClone(l)]);if(state.write)await state.write(id,l);state.data=l},
 replaceDwellingData:async(id:string,l:any)=>{if(state.write)await state.write(id,l);state.data=l;state.cache={}},
 clearDwellingData:async(id:string)=>{state.cleared.push(id);if(state.clear)await state.clear(id);state.data=null;state.cache={}},
 saveItemHtml:async(...args:any[])=>{state.explored.push(args);state.cache[db.dwellingItemKey(args[1],args[2])]=args[3]},
 loadAllItemHtmlForChar:()=>state.cache};
 const engine={generateDwellingLayout:async(id:string,mode:string)=>{state.called.push([id,mode]);return state.go?await state.go(id,mode):{layout:home()}},
 generateItemHtml:async(...args:any[])=>state.explore?await state.explore(...args):{html:"探索內容"}};
 const m=mount("components/dwelling/dwelling-app.tsx","DwellingApp",{
 "@/lib/character-storage":{loadCharacters:()=>state.chars},"@/lib/character-view":{visibleIdIn:(_:any,id:any)=>id},
 "@/components/ui/use-character-view":{useVisibleCharacters:(_:any,list:any[])=>list.filter(c=>c.id!==state.hidden)},
 "@/lib/dwelling-engine":engine,"@/lib/dwelling-storage":storage,"@/lib/dwelling-regenerate":regen,"@/lib/dwelling-item-page":pg,
 "@/lib/dwelling-image":{getDwellingImageAvailability:(id:string)=>({configured:state.config?state.config(id):!!opts.enabled}),
 generateDwellingRoomImage:async(id:string,r:any)=>{state.images.push([id,r.id]);return state.draw?await state.draw():{assetId:"img"}}},
 "@/lib/media-cache-storage":{deleteMediaRef:async(id:string)=>{state.deleted.push(id)},loadMediaObjectUrl:async(id:string)=>state.url?await state.url(id):"blob:"+id},
 "./room-view":{RoomView:"Room"},"@/components/ui/story-html-renderer":{StoryHtmlRenderer:"Html"},"@/lib/desktop-config":{APP_PLAIN_DESCRIPTIONS:{dwelling:"棲所"}}});
 const view=()=>{m.render(props);m.render(props);return m.render(props)};
 const change=(idx:number)=>all(view(),"dwelling-char-chip")[idx].onClick();
 const tab=(idx:number)=>all(view(),"dwelling-room-tab")[idx].onClick();
 const refresh=(mode="full")=>{cls(view(),"dw-tab-action").onClick();all(view(),"dw-confirm-option")[mode==="items"?0:1].onClick()};
 const ask=()=>cls(view(),"dw-tab-action dw-tab-action-danger").onClick();
 const remove=()=>{ask();btn(view(),"揮手告別").onClick()};
 const active=()=>roomProps(view());
 const explore=(idx=0)=>{const p=active(),f=p.room.furniture[0];return p.onExploreItem(f,f.items[idx])};
 view();await tick();view();await tick();view();return {view,active,explore,tab,change,ask,remove,refresh,state,props};
}
test("對照 0 角色、同名換角、晚到探索留原角、失敗保留房子",async()=>{
 const x=await app(null,{chars:[]});assert.ok(cls(x.view(),"dwelling-empty"));
 const w=wait(),y=await app(home(),{chars:[{id:"a",name:"甲"},{id:"b",name:"甲"}],explore:()=>w.pending,go:async()=>({layout:null,error:"斷線"})});y.change(0);const p=y.explore();y.change(1);y.view();w.finish({html:"原角"});await p;
 assert.equal(detail(y.view()),undefined);assert.equal(y.state.explored[0][0],"a");y.refresh();await tick();assert.ok(cls(y.view(),"dw-error-msg")||cls(y.view(),"dw-confirm-msg dw-error-msg"));assert.equal(y.state.cleared.length,0);assert.ok(y.active());
});
test("DH46 從最後一房完全重建後房間消失",async()=>{
 const l=home();l.rooms.push(room("r2"));const x=await app(l);x.tab(1);assert.equal(x.active().room.id,"r2");x.refresh();await tick();assert.equal(all(x.view(),"dwelling-room-tab").length,1);assert.equal(x.active()?.room.id,"room");
});
test("DH47 首次生成連按兩下",async()=>{
 const w=wait(),x=await app(null,{go:()=>w.pending});const hit=cls(x.view(),"dwelling-generate-btn").onClick;const a=hit(),b=hit();w.finish({layout:home()});await Promise.all([a,b]);assert.equal(x.state.called.length,1);
});
test("DH48 背景生成失敗回來不見錯誤",async()=>{
 const w=wait(),x=await app(null,{go:()=>w.pending});const p=cls(x.view(),"dwelling-generate-btn").onClick();x.props.visible=false;x.view();w.finish({layout:null,error:"斷線"});await p;assert.ok(cls(x.view(),"dw-confirm-msg dw-error-msg"));x.props.visible=true;assert.ok(cls(x.view(),"dw-confirm-msg dw-error-msg"));
});
test("DH49 背景生成結束沒通知卸載",async()=>{
 const w=wait(),x=await app(null,{go:()=>w.pending});const p=cls(x.view(),"dwelling-generate-btn").onClick();x.props.visible=false;x.view();w.finish({layout:home()});await p;assert.equal(x.state.idle,1);
});
test("DH50 重新開啟角色清單沒有同步",async()=>{
 const x=await app();x.props.visible=false;x.view();x.state.chars=[];x.props.visible=true;assert.equal(!!x.active(),false);
});
test("DH51 原本刪甲變成刪乙",async()=>{
 const x=await app(home(),{chars:[{id:"a",name:"甲"},{id:"b",name:"乙"}]});x.change(0);x.ask();x.props.visible=false;x.state.hidden="a";x.view();x.props.visible=true;const confirm=btn(x.view(),"揮手告別");confirm?.onClick();await tick();assert.ok(!x.state.cleared.includes("b"));
});
test("DH52 刪除後仍存探索",async()=>{
 const w=wait(),x=await app(home(),{explore:()=>w.pending});const p=x.explore();x.remove();await tick();assert.equal(x.active(),undefined);w.finish({html:"已刪物件"});await p;assert.equal(x.state.explored.length,0);
});
test("DH53 完全重建後舊探索覆蓋新屋",async()=>{
 const w=wait(),l=home(),x=await app(l,{explore:()=>w.pending});const p=x.explore();x.refresh();await tick();assert.notEqual(x.active().room,l.rooms[0]);w.finish({html:"舊屋物品"});await p;assert.equal(html(x.view()),undefined);
});
test("DH54 兩件先按後到",async()=>{
 const w=wait(),x=await app(home(),{explore:async(...args:any[])=>args[3]==="書信desk1"?w.pending:{html:"第二件"}});const p=x.explore();await x.explore(1);assert.equal(html(x.view()),"第二件");w.finish({html:"第一件"});await p;assert.equal(html(x.view()),"第二件");
});
test("DH55 未讀錯誤被較晚成功蓋掉",async()=>{
 const w=wait(),x=await app(home(),{explore:async(...args:any[])=>args[3]==="書信desk1"?w.pending:{error:"另一筆斷線"}});const p=x.explore();await x.explore(1);assert.ok(cls(x.view(),"dw-confirm-msg dw-error-msg"));w.finish({html:"第一件"});await p;assert.ok(cls(x.view(),"dw-confirm-msg dw-error-msg"));
});
test("DH56 圖片回來時舊房間已更換物件",async()=>{
 const w=wait(),x=await app(home(),{enabled:true,draw:()=>w.pending});const p=x.active();assert.equal(p.imageStatus,"generating");p.onMoveMarker("desk",{x:.2,y:.4});x.view();w.finish({assetId:"newpic"});await tick();assert.equal(x.active().room.imageAssetId,"newpic");
});
test("DH57 生圖失敗被舊圖掩蓋",async()=>{
 const l=home();l.rooms[0].imageAssetId="old";const x=await app(l,{enabled:true,draw:async()=>({error:"斷線"})});x.active().onRetryImage();await tick();const p=x.active();assert.equal(p.imageError,"斷線");assert.equal(p.imageStatus,"failed");
});
test("DH58 載入圖片網址慢於刪除",async()=>{
 const w=wait(),x=await app(home(),{enabled:true,url:()=>w.pending});assert.equal(x.state.images.length,1);x.remove();await tick();assert.equal(x.state.data,null);w.finish("blob:img");await tick();assert.equal(x.state.data,null);
});
test("DH59 角色設定可用卻沒有啟動生圖",async()=>{
 const x=await app(home(),{enabled:true,config:(id:string)=>id==="a"});assert.equal(x.state.images.length,1);
});
test("DH60 已有圖遺失後沒有重生",async()=>{
 const l=home();l.rooms[0].imageAssetId="missing";const x=await app(l,{enabled:true,url:async()=>null});assert.equal(x.active().room.imageAssetId,undefined);assert.equal(x.state.images.length,1);
});
test("DH61 先載入的舊屋最後回來",async()=>{
 const w=wait();let n=0;const x=await app(null,{load:async()=>++n===1?w.pending:null});await cls(x.view(),"dwelling-generate-btn").onClick();assert.equal(x.active().room.name,"臥室");const l=home();l.rooms[0].name="舊屋";w.finish({layout:l});await tick();assert.equal(x.active().room.name,"臥室");
});
test("DH62 重建寫入失敗後舊資料已移除",async()=>{
 const x=await app(home(),{write:async()=>{throw Error("空間已滿")}});x.refresh();await tick();assert.ok(cls(x.view(),"dw-confirm-msg dw-error-msg"));assert.ok(x.state.data);
});
test("DH63 整理後舊物品詳情留在儲存",async()=>{
 const n=home();n.rooms[0].furniture[0].items=[item("new")];const x=await app(home(),{go:async()=>({layout:n}),cache:{[db.dwellingItemKey("room","desk1")]:"舊資料"}});x.refresh("items");await tick();assert.equal(x.active().itemHtmlCache[db.dwellingItemKey("room","desk1")],undefined);assert.equal(x.state.cache[db.dwellingItemKey("room","desk1")],undefined);
});
test("DH64 整理物品沿用 ID 後顯示錯資料",async()=>{
 const n=home();n.rooms[0].furniture[0].items[0].name="新花瓶";const x=await app(home(),{go:async()=>({layout:n}),cache:{[db.dwellingItemKey("room","desk1")]:"舊書信"}});x.refresh("items");await tick();assert.equal(x.active().itemHtmlCache[db.dwellingItemKey("room","desk1")],undefined);
});
test("DH65 清屋正在寫入時換角重設別人的房間",async()=>{
 const w=wait(),l=home();l.rooms.push(room("r2"));const x=await app(l,{chars:[{id:"a",name:"甲"},{id:"b",name:"乙"}],clear:()=>w.pending});x.change(0);x.remove();x.change(1);x.tab(1);assert.equal(x.active().room.id,"r2");w.finish();await tick();assert.equal(x.active().room.id,"r2");
});
function stage(override:any={}){
 const timers=new Map<number,Function>();let id=0;
 const wnd={setTimeout:(fn:Function)=>{timers.set(++id,fn);return id},clearTimeout:(key:number)=>timers.delete(key)};
 const moves:any[]=[],opened:any[]=[];
 const props:any={room:room(),itemHtmlCache:{},loadingItemKeys:new Set(),imageStatus:"ambient",imageEnabled:true,imageConfigured:true,
 onMoveMarker:(...args:any[])=>moves.push(args),onOpenItem:(...args:any[])=>opened.push(args),...override};
 const m=mount("components/dwelling/room-view.tsx","RoomView",{"@/lib/dwelling-engine":e,"@/lib/dwelling-image":img,"@/lib/dwelling-storage":db},{window:wnd,setTimeout:wnd.setTimeout,clearTimeout:wnd.clearTimeout});
 const v=()=>{m.render(props);const nodes=m.render(props);cls(nodes,"dw2-stage").ref.current={getBoundingClientRect:()=>({width:100,height:100,left:0,top:0})};return nodes};
 const pt=(n=0)=>all(v(),"dw2-pt")[n];
 const evt=(x:number,y:number,pointerId=1)=>({clientX:x,clientY:y,pointerId,currentTarget:{setPointerCapture(){}}});
 const fire=()=>{for(const fn of timers.values())fn();timers.clear()};
 return {pt,moves,v,evt,fire,opened,props};
}
test("對照 拖出畫面、10 與 11 像素、取消和正常點開",()=>{
 const s=stage(),b=s.pt();b.onPointerDown(s.evt(40,40));b.onPointerMove(s.evt(51,40));s.fire();b.onPointerUp(s.evt(51,40));assert.equal(s.moves.length,0);
 b.onPointerDown(s.evt(40,40));b.onPointerMove(s.evt(50,40));s.fire();b.onPointerMove(s.evt(150,-20));b.onPointerUp(s.evt(150,-20));assert.deepEqual(s.moves,[["desk",{x:.92,y:.24}]]);b.onClick();
 b.onPointerDown(s.evt(20,60));s.fire();b.onPointerCancel(s.evt(20,60));b.onClick();assert.ok(cls(s.v(),"dw2-sheet"));assert.equal(s.moves.length,1);
});
test("DH66 長按後沒合成 click 吃掉下一次點擊",()=>{
 const s=stage(),b=s.pt();b.onPointerDown(s.evt(50,50));s.fire();b.onPointerUp(s.evt(50,50));const n=s.pt(1);n.onPointerDown(s.evt(40,40));n.onPointerUp(s.evt(40,40));n.onClick();assert.ok(cls(s.v(),"dw2-sheet"));
});
test("DH67 放開位置不同於最後移動",()=>{
 const s=stage(),b=s.pt();b.onPointerDown(s.evt(50,50));s.fire();b.onPointerMove(s.evt(51,51));b.onPointerUp(s.evt(60,60));assert.deepEqual(s.moves[0][1],{x:.6,y:.6});
});
test("DH68 同 ID 換房延續物品面板",()=>{
 const s=stage();s.pt().onClick();all(s.v(),"dw2-srow")[0].onClick();s.props.room=room();s.props.room.furniture[0].label="新桌";assert.ok(!cls(s.v(),"dw2-sheet"));
});
test("DH69 總開關關掉卻不能隱藏舊圖",()=>{
 const s=stage({imageStatus:"ready",imageUrl:"blob:old",imageConfigured:false});const v=s.v();assert.ok(cls(v,"dw2-img"));btn(v,"✦").onClick();assert.ok(btn(s.v(),"確認"));
});
test("DH70 物品清單頁沒有切換入口",()=>{
 const s=stage();assert.ok(s.v().some(n=>n.type==="button"&&/清單/.test(n.props.title||n.props["aria-label"]||n.props.children)));
});
test("DH71 兩件同 ID 一起展開",()=>{
 const l=room();l.furniture[0].items[1].id=l.furniture[0].items[0].id;const s=stage({room:l});s.pt().onClick();all(s.v(),"dw2-srow")[0].onClick();assert.equal(all(s.v(),"dw2-cta").length,1);
});
test("DH72 空白家具編號按了沒作用",()=>{
 const l=room();l.furniture[0].id="";const s=stage({room:l});s.pt().onClick();assert.ok(cls(s.v(),"dw2-sheet"));
});
test("DH73 重新生成確認框切房沒有取消",()=>{
 const s=stage({imageStatus:"ready",imageUrl:"blob:old"});btn(s.v(),"↻").onClick();s.props.room=room("other");assert.ok(!btn(s.v(),"確認"));
});
import Dexie from "dexie";
import * as health from "../../lib/storage-health";
import * as durable from "../../lib/durable-table";
function dbTab(){
 let handle:any;
 class Storage extends Dexie {constructor(name:string){super(name);handle=this}}
 const tab=unit("lib/dwelling-storage.ts",{dexie:{default:Storage},"./durable-table":durable,"./storage-health":health});
 return {tab,handle};
}
test("DH74 載入晚到還原舊存檔",async()=>{
 const {tab,handle}=dbTab();const w=wait(),old=home();old.rooms[0].name="舊版";handle.layouts.get=()=>w.pending;const p=tab.loadDwellingLayout("slow");await tick();await tab.saveDwellingLayout("slow",home());w.finish({characterId:"slow",data:old,updatedAt:"2024-01-01T00:00:00Z"});await p;
 assert.equal(tab.readDwellingLayoutCache("slow").layout.rooms[0].name,"臥室");
});
test("DH75 初始化晚到覆蓋探索",async()=>{
 const {tab,handle}=dbTab(),w=wait();handle.itemHtml.toArray=()=>w.pending;const p=tab.hydrateDwellingStorage();await tick();await tab.saveItemHtml("slow2","room","letter","新頁");w.finish([{id:"slow2_room_letter",characterId:"slow2",html:"舊頁"}]);await p;assert.equal(tab.readItemHtmlCache("slow2","room","letter"),"新頁");
});
test("DH76 兩分頁一邊刪掉另一邊仍讀到",async()=>{
 const a=dbTab().tab,b=dbTab().tab;await a.saveDwellingLayout("twotabs",home());assert.ok(await b.loadDwellingLayout("twotabs"));await a.clearDwellingData("twotabs");assert.equal(await dbTab().tab.loadDwellingLayout("twotabs"),null);assert.equal(await b.loadDwellingLayout("twotabs"),null);
});
test("DH77 刪除後補寫恢復已刪物品",async()=>{
 const {tab,handle}=dbTab();const old=handle.itemHtml.put;handle.itemHtml.put=async()=>{throw Object.assign(Error("已滿"),{name:"QuotaExceededError"})};
 await tab.saveItemHtml("retry","r","i","舊的探索");handle.itemHtml.put=old;assert.ok(durable.pendingWriteCount()>0);
 await tab.clearDwellingData("retry");await durable.retryPendingWrites();const fresh=dbTab().tab;await fresh.hydrateDwellingStorage();assert.equal(fresh.readItemHtmlCache("retry","r","i"),null);
});
test("DH78 讀取失敗當作沒有舊屋",async()=>{
 const {tab,handle}=dbTab();await db.saveDwellingLayout("err",home());handle.layouts.get=async()=>{throw Object.assign(Error("故障"),{name:"QuotaExceededError"})};await assert.rejects(tab.loadDwellingLayout("err"));
});
test("DH79 清除失敗畫面以為已刪",async()=>{
 const {tab,handle}=dbTab();await tab.saveItemHtml("oops","r","i","留在資料庫");handle.itemHtml.where=()=>({equals:()=>({delete:async()=>{throw Error("斷線")}})});
 let failed=false;try{await tab.clearDwellingData("oops")}catch{failed=true}const fresh=dbTab().tab;await fresh.hydrateDwellingStorage();assert.ok(failed||!fresh.readItemHtmlCache("oops","r","i"));
});

test("HZ04 探索途中整理物品將舊書信換成新杯子",async()=>{
 const w=wait(),n=home();n.rooms[0].furniture[0].items=[{...item("new"),name:"新杯子"}];
 const x=await app(home(),{explore:()=>w.pending,go:async()=>({layout:n})});const p=x.explore();x.refresh("items");await tick();
 if(x.active().room.furniture[0].items[0].id!=="new")throw Error("尚未整理");
 w.finish({html:"舊信"});await p;assert.equal(html(x.view()),undefined);
});
test("HZ05 舊格式物品鍵同角兩個房名組合重疊",async()=>{
 const {tab,handle}=dbTab();await handle.itemHtml.put({id:"old_hall_east_letter",characterId:"old",html:"書房信件"});
 await tab.hydrateDwellingStorage();assert.equal(tab.readItemHtmlCache("old","hall_east","letter"),"書房信件");assert.equal(tab.readItemHtmlCache("old","hall","east_letter"),null);
});
test("HZ06 舊佈局同時有 null 物件和缺少 items 的桌子",async()=>{
 const {tab,handle}=dbTab(),l=home();l.rooms[0].furniture[0].items.push(null);delete l.rooms[0].furniture[1].items;
 await handle.layouts.put({characterId:"mixed",data:l,updatedAt:new Date().toISOString()});
 const loaded=await tab.loadDwellingLayout("mixed").catch(()=>null);assert.equal(loaded?.layout.rooms[0].furniture[0].items.length,2);
});
