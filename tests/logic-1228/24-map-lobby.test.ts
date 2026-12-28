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
import * as db from "../../lib/map-storage";
import * as e from "../../lib/map-rpg-engine";
import * as tp from "../../lib/map-types";
import * as round from "../../lib/map-round";
import * as gr from "../../lib/generation-runs";
const api={id:"api",apiKey:"stub",defaultModel:"m",baseUrl:"https://example.invalid",provider:"openai"} as any;
test.before(async()=>await db.hydrateMapStorage());
const edit=(el:any,value:string)=>el.onChange({target:{value}});
const button=(a:any[],label:string)=>a.find(n=>n.type==="button"&&(n.props.children===label||Array.isArray(n.props.children)&&n.props.children.some((c:any)=>c===label||c?.props?.children===label)))?.props;

const row=(id:string,t="2024-01-01T00:00:00Z")=>({id,updatedAt:t,skeleton:{world:{name:id,lore:"山脈"}},renderedMap:{l1Nodes:[{id:"a",nameCn:"城"}],l2Nodes:[],l3Nodes:[]}});
async function lobby(rows:any[]=[]){
 const world=new Map<string,any>(rows.map(w=>[w.id,w])),save=new Map<string,any>(),listeners=new Set<Function>(),calls:any[]=[],selected:any[]=[];
 const mock:any={people:[{name:"甲",id:"A"},{name:"乙",id:"B"}],hidden:false,geo:async()=>({ok:true,json:async()=>({})}),configs:[api,{...api,id:"第一人私聊"}],gen:async()=>row("真實世界").skeleton};
 const ui=mount("components/map/map-lobby.tsx","MapLobby",{
 "@/lib/map-storage":{...db,hydrateMapStorage:async()=>{},loadMapWorlds:()=>Array.from(world.values()),getMapWorld:(id:string)=>world.get(id),saveMapWorld:(v:any)=>world.set(v.id,v),deleteMapWorld:(id:string)=>world.delete(id),loadSavesForWorld:(id:string)=>save.has(id)?[save.get(id)]:[],saveGame:(v:any)=>save.set(v.worldId,v),getLatestSave:(id:string)=>save.get(id)},
 "@/lib/map-rpg-engine":{...e,generateWorldSkeleton:(...params:any[])=>{calls.push(params);return mock.gen()}},
 "@/lib/map-engine":{generateMap:()=>row("真實世界").renderedMap},"@/lib/provider-error-text":{NO_API_MESSAGE:"缺 API"},"@/lib/generation-runs":gr,"./map-renderer":{goalOf:()=>undefined},
 "@/lib/character-storage":{loadCharacters:()=>mock.people},"@/components/ui/use-character-view":{useVisibleCharacters:()=>mock.hidden?mock.people.slice(1):mock.people},
 "@/lib/settings-storage":{loadApiConfigs:()=>mock.configs,loadBindingConfig:()=>({}),resolveBinding:(_:any,id:string,app:string)=>({apiConfigId:app==="chat"&&id==="A"?"第一人私聊":"api"})}
 },{fetch:()=>mock.geo(),setInterval:(fn:Function)=>{listeners.add(fn);return fn},clearInterval:(fn:Function)=>listeners.delete(fn)});
 const v=()=>ui.render({onStartGame:(w:any,s:any)=>selected.push([w,s]),onClose:()=>{}});
 const settle=async()=>{for(let i=0;i<4;i++){v();await tick()}return v()};
 const press=(name:string)=>button(v(),name).onClick();
 const hit=(name:string)=>aria(v(),name).onClick();
 const fill=(value:string)=>edit(v().find(n=>n.type==="textarea").props,value);
 const create=(value="小屋")=>{hit("建立冒險世界");fill(value)};
 const submit=()=>cls(v(),"adv-main").onClick();
 const refresh=()=>{for(const f of [...listeners])f();v()};
 const back=()=>v().find(n=>n.props.onBack).props.onBack();
 await settle();return {v,ui,world,save,calls,mock,selected,settle,press,hit,fill,create,submit,refresh,back};
}
test("對照 空白禁止、換行長文、下載失敗前沒收請求、失敗卡可還原",async()=>{
 const r=await lobby();r.create(" \n ");assert.ok(cls(r.v(),"adv-main").disabled);const q="  ０，1,500\n"+"😀".repeat(2000);r.fill(q);r.mock.geo=async()=>({ok:false});await r.submit();await r.settle();assert.equal(r.calls.length,0);assert.equal([...r.world.values()][0].skeleton.world.lore,q);assert.equal([...r.world.values()][0].status,"failed");
});
for(const [k,select] of [["AV90",false],["AV91",true]] as const)test(k+" 誤用隱藏甲的私聊 API",async()=>{const r=await lobby();r.mock.hidden=true;r.create("私密世界");if(select)r.press("乙");await r.submit();assert.equal(r.calls[0][2].id,"api")});
test("AV92 刪世界仍送",async()=>{const r=await lobby(),d=wait();r.mock.geo=()=>d.pending;r.create();const p=r.submit();await r.settle();r.press("所有旅程");r.hit("刪除這個世界");r.press("刪除");assert.equal(r.world.size,0);d.finish({ok:true,json:async()=>({})});await p;assert.equal(r.world.size,0);assert.equal(r.calls.length,0)});
for(const [k,key] of [["AV93","請求"],["AV94","隊伍"]])test(k+" 讀地圖時刪角 "+key,async()=>{const r=await lobby(),d=wait();r.mock.geo=()=>d.pending;r.create();r.press("乙");const p=r.submit();await r.settle();r.mock.people=r.mock.people.slice(0,1);d.finish({ok:true,json:async()=>({})});await p;assert.deepEqual(key==="請求"?r.calls[0][1]:[...r.save.values()][0].agents.map((a:any)=>a.characterId),[])});
test("AV95 外部移除最後一筆",async()=>{const r=await lobby([row("舊")]);r.world.clear();r.refresh();assert.ok(!cls(r.v(),"adv-all"))});
test("AV96 筆數相同時間相同",async()=>{const r=await lobby([row("甲")]);r.world.clear();r.world.set("乙",row("乙"));r.refresh();assert.equal(r.v().find(n=>n.type==="h2").props.children,"乙")});
test("AV97 最近遊玩未刷新",async()=>{const r=await lobby([row("甲"),row("乙","2023-01-01T00:00:00Z")]);r.save.set("乙",db.createInitialSave("乙","a"));r.refresh();assert.equal(r.v().find(n=>n.type==="h2").props.children,"乙")});
test("AV98 背景結果把正在編輯的表單留下",async()=>{const r=await lobby();r.create("遠行");r.press("乙");await r.submit();r.hit("建立冒險世界");assert.equal(r.v().find(n=>n.type==="textarea").props.value,"")});
test("AV99 設定顯示以 JSON 生成",async()=>{const r=await lobby();r.hit("冒險設定");r.press("世界生成");assert.ok(!r.v().some(n=>typeof n.props.children==="string"&&n.props.children.includes("dm_dossier 的 JSON")))});
test("AV100 總結提示詞清空復原",async()=>{const r=await lobby();r.hit("冒險設定");r.press("總結提示詞");edit(aria(r.v(),"總結提示詞"),"");assert.equal(aria(r.v(),"總結提示詞").value,"")});
test("AV101 未展開也重設",async()=>{db.saveDMPrompts({worldGen:"",scene:"場景勿動",ending:"",resolve:""});const r=await lobby();r.hit("冒險設定");r.press("重置目前提示詞");r.press("儲存");assert.equal(db.loadDMPrompts().scene,"場景勿動")});
test("AV102 開設定沿用舊間隔",async()=>{db.saveAdventureSummaryConfig({interval:20,prompt:""});const r=await lobby();db.saveAdventureSummaryConfig({interval:0,prompt:""});r.hit("冒險設定");r.press("儲存");assert.equal(db.loadAdventureSummaryConfig().interval,0)});
test("AV103 取消變更只取消一半",async()=>{db.saveAdventureSummaryConfig({interval:20,prompt:""});const r=await lobby();r.hit("冒險設定");edit(aria(r.v(),"自動總結間隔"),"5");r.back();r.hit("冒險設定");assert.equal(aria(r.v(),"自動總結間隔").value,20)});
test("AV104 輸入世界描述前後空白夾表情",async()=>{const r=await lobby(),d=wait();r.mock.geo=()=>d.pending;r.create(" "+"天".repeat(18)+"🌸 ");const p=r.submit();await r.settle();const v=[...r.world.values()][0].skeleton.world.name;d.finish({ok:false});await p;assert.ok(v.isWellFormed())});
test("AV105 刪除後重開建立，隱藏隊員還在",async()=>{const r=await lobby();r.create();r.press("甲");r.back();r.mock.hidden=true;r.hit("建立冒險世界");assert.ok(!button(r.v(),"甲"));await r.submit();assert.deepEqual(r.calls[0][1],[])});
test("AV106 空地圖仍請求",async()=>{const r=await lobby();r.mock.geo=async()=>({ok:true,json:async()=>({features:[]})});r.create();await r.submit();assert.equal(r.calls.length,0)});
