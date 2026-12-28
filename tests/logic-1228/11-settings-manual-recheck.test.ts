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
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any,key:any)=>({type,props,key});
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
import * as clip from "../../lib/clip-text";
import * as nv from "../../lib/number-draft";
import * as view from "../../lib/character-view";
import * as line from "../../lib/line-list";
const file=(s:string)=>"components/settings/"+s+".tsx";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
const home="components/phone-settings-app.tsx";
function status(time:string,at:string) {
 return localFn(home,"readSettingsStatus",{Date:class extends Date{constructor(d?:any){super(d??time)} static now(){return Date.parse(time)}},loadBindingConfig:()=>({globalDefaults:{}}),loadCloudBackupState:()=>({lastCreatedAt:at})})().cloud;
}
test("SET01 閏日跨月晚一分鐘已是隔天",()=>assert.equal(status("2024-03-01T00:00:00+08:00","2024-02-29T15:59:00Z"),"1 天前備份"));
test("SET02 跨年顯示少一天",()=>assert.equal(status("2027-01-01T00:00:00+08:00","2026-12-30T15:59:00Z"),"2 天前備份"));
test("SET03 裝置時鐘比備份早",()=>assert.notEqual(status("2026-01-01","2026-01-10"),"今天備份過"));
test("對照 當天和無備份，正常和省電、跨分頁更新與本機失敗回傳",()=>{
 assert.equal(status("2026-01-02T01:20:00Z","2026-01-02T00:20:00Z"),"今天備份過");
 assert.equal(status("2026-01-01",""),undefined);
 const win:any=new EventTarget();let mark=false,sub:any;const store=new Map();
 win.localStorage={setItem:(k:string,v:string)=>store.set(k,v),removeItem:(k:string)=>store.delete(k),getItem:(k:string)=>store.get(k)};
 const power=unit("lib/power-save.ts",{"./power-save-boot":unit("lib/power-save-boot.ts",{}),react:{useSyncExternalStore:(f:any,g:any)=>{sub=f(()=>{});return g()}}},
 {window:win,document:{documentElement:{toggleAttribute:(_:any,on:boolean)=>mark=on,hasAttribute:()=>mark}}});
 assert.equal(power.usePowerSave(),false);
 for(const next of [true,false,true]){assert.ok(power.savePowerSave(next));assert.equal(power.isPowerSaving(),next);assert.equal(power.readPowerSave(),next)}
 store.clear();win.dispatchEvent(Object.assign(new Event("storage"),{key:null}));assert.equal(power.isPowerSaving(),false);
 win.localStorage.setItem=()=>{throw Error("full")};assert.equal(power.savePowerSave(true),false);assert.equal(power.isPowerSaving(),false);sub();
});
function drag(save=false,move=2.1) {
 const window=new EventTarget(),body={style:{touchAction:"auto",overflow:"auto"}},document=Object.assign(new EventTarget(),{body,documentElement:{hasAttribute:()=>save}});
 let frames=0,clean:Function=()=>{};const changed:any[]=[];
 const react={useCallback:(f:Function)=>f,useRef:(value:any)=>({current:value}),useEffect:(f:Function)=>{clean=f()}};
 const sort=unit("lib/use-touch-sort.ts",{react},{window,document,navigator:{},requestAnimationFrame:()=>++frames,cancelAnimationFrame:()=>--frames}).useTouchSort((...v:any[])=>changed.push(v),0);
 const children=[0,1,2].map(i=>({style:{} as any,getBoundingClientRect:()=>({top:50*i,height:50})}));
 const scroll={style:{overflowY:"auto",touchAction:"pan-y"},scrollTop:0};
 sort.containerRef.current={children,closest:()=>scroll};
 const touch=(n:number)=>({touches:[{clientX:0,clientY:n*50+20}]});
 sort.onTouchStart(0,touch(0));sort.onTouchMove(touch(move));
 return {window,body,scroll,sort,changed,clean,children,frames:()=>frames,touch};
}
test("對照 兩種模式放手只排序一次",()=>{
 for(const mode of [false,true]){
  const h=drag(mode);h.sort.onTouchEnd();h.window.dispatchEvent(new Event("touchend"));h.clean();
  assert.deepEqual(h.changed,[[0,2]]);assert.equal(h.frames(),0);assert.equal(h.body.style.touchAction,"auto");
 }
});
test("SET04 拖曳中卸載沒還原觸控",()=>{
 const h=drag();h.clean();assert.equal(h.body.style.touchAction,"auto");
});
test("SET05 離頁後排程仍在",()=>{
 const h=drag(true);h.clean();assert.equal(h.frames(),0);
});
test("SET06 系統取消拖曳仍儲存",()=>{
 const h=drag();h.window.dispatchEvent(new Event("touchcancel"));assert.deepEqual(h.changed,[]);
});
test("SET07 雙指按下放開後仍鎖滑動",()=>{
 const h=drag();h.sort.onTouchStart(1,h.touch(1));h.sort.onTouchEnd();assert.equal(h.body.style.touchAction,"auto");
});
test("對照 隱藏、移除、相同名字、循環、無人、單人、套用全部",()=>{
 const rows=[{id:"a",name:"冬"},{id:"b",name:"冬"},{id:"c",name:"秋"}];const store=new Map();
 const v=unit("lib/character-view.ts",{"./character-storage":{loadCharacters:()=>rows},"./kv-db":{kvGet:(k:string)=>store.get(k),kvSet:(k:string,v:string)=>store.set(k,v),kvRemove:(k:string)=>store.delete(k),registerKvMigration(){}}});
 v.saveCharacterOrder(["b","a","c","a"]);v.setHiddenIn("story","c",true);v.setHiddenIn("story","a",true);assert.equal(v.visibleIdIn("story","c",rows),"b");
 v.applyHiddenToAll("story");for(const a of v.VIEW_APPS)assert.deepEqual(v.visibleCharacters(a.id,rows),[rows[1]]);
 v.forgetCharacterView("c");assert.deepEqual(v.hiddenIdsIn("story"),["a"]);v.showAllEverywhere();assert.ok(!v.visibleCharacters("story",[]).length);assert.deepEqual(v.visibleCharacters("story",[rows[1]]),[rows[1]]);
});
test("SET08 同名角色顯示開關都只有同一段文字",()=>{
 const win=new EventTarget(); const app=mount(file("character-view-page"),"CharacterViewPage",{"@/lib/character-view":view,"@/lib/use-touch-sort":{useTouchSort:()=>({})},
 "@/lib/character-storage":{loadCharacters:()=>[{id:"a",name:"夏",avatar:"甲"},{id:"b",name:"夏",avatar:"乙"}]}},{window:win});
 const draw=()=>app.render({});cls(draw(),"auto-api-open").onClick();const names=draw().filter(n=>n.props.label).map(n=>n.props.label);assert.equal(names.length,2);assert.equal(new Set(names).size,2);
});
function ball() {
 const window=new EventTarget();let state:any={image:"舊圖",color:null,opacity:"normal"};const notes:string[]=[];
 const app=mount(file("float-ball-appearance"),"FloatBallAppearance",{"@/lib/float-ball-style":{DEFAULT_FLOAT_BALL_STYLE:state,FLOAT_BALL_OPACITY_LABELS:{low:"低調",normal:"一般",high:"清楚"},
 loadFloatBallStyle:()=>state,saveFloatBallStyle:(v:any)=>state=v,cropImageToBallDataUrl:(f:any)=>f,FLOAT_BALL_STYLE_UPDATED_EVENT:"up"}},{window});
 const draw=()=>app.render({onNotice:(s:string)=>notes.push(s)});draw();
 const send=(read:Promise<string>)=>draw().find(x=>x.props.type==="file")!.props.onChange({target:{files:[read]}});
 return {draw,send,get:()=>state,notes};
}
test("SET09 慢圖蓋掉新透明度",async()=>{
 const h=ball(),g=wait();h.send(g.pending);btn(h.draw(),"低調").onClick();assert.equal(h.get().opacity,"low");g.finish("新圖");await tick();assert.equal(h.get().opacity,"low");
});
test("SET10 懸浮球刪圖後舊讀取復活",async()=>{
 const h=ball(),g=wait();h.send(g.pending);btn(h.draw(),"移除圖片").onClick();g.finish("新圖");await tick();assert.equal(h.get().image,null);
});
test("SET11 先選的圖最後蓋掉新圖",async()=>{
 const h=ball(),g=wait();h.send(g.pending);h.send(Promise.resolve("後選"));await tick();g.finish("先選");await tick();assert.equal(h.get().image,"後選");
});
test("對照 懸浮球讀不到仍有舊圖並提示",async()=>{
 const h=ball();h.send(Promise.reject(Error("無效")));await tick();assert.equal(h.get().image,"舊圖");assert.equal(h.notes.length,1);
});
test("SET12 主動功能計入已取消工作",()=>{
 newChar();const count=()=>auto.listAutoApiFeatures().find(f=>f.id==="apps")!.status;const before=count();
 const task=tasks.scheduleCustomAppTask({id:"qa"} as any,{id:"later",delayMs:120000,action:{type:"noop"}});
 assert.ok(tasks.cancelCustomAppTask("qa",task.id));assert.equal(count(),before);
});
function autoPage(feature:any){
 const page=mount(file("auto-api-page"),"AutoApiPage",{"@/lib/auto-api":{...auto,listAutoApiFeatures:()=>[feature],isAutoApiPaused:()=>false,loadAutoMemory:()=>({on:false})},
 "@/lib/character-view":view,"@/lib/auto-api-pause":{autoApiCloudPending:()=>false}});
 const draw=()=>page.render({});cls(draw(),"auto-api-open").onClick();return draw;
}
const everyone=(nodes:any[])=>nodes.find(n=>n.props.label?.startsWith("全部角色"))!.props;
const confirm=(nodes:any[])=>nodes.find(n=>n.props.confirmLabel==="全部一起改")!.props;
test("SET13 全部打開，保留每個人的間隔時計數",()=>{
 const draw=autoPage({id:"letter",group:"reach",name:"主動寫信",people:[0,0,20].map((value,i)=>({id:String(i),value})),days:{max:60,preset:7,keep:(id:string)=>id==="2"?20:7}});
 everyone(draw()).onChange(true);assert.match(confirm(draw()).message,/改到 2 位/);
});
test("SET14 開啟全部時把無須更動的人也算在其中",()=>{
 const draw=autoPage({id:"invite",group:"reach",name:"主動約你",people:[0,0,0,5,6,7,8].map((value,i)=>({id:String(i),value})),days:{max:60,preset:5}});
 assert.equal(everyone(draw()).checked,false);
 everyone(draw()).onChange(true);assert.match(confirm(draw()).message,/其中 3 位/);
});
test("SET15 取消全部角色的天數修改後，仍顯示沒有存的值",()=>{
 const value={min:1,max:4};const draw=autoPage({id:"moments",group:"life",name:"朋友圈",people:["a","b"].map(id=>({id,value:1})),range:{of:()=>value,common:value,max:70}});
 let last:any;const props=()=>{const item=draw().find(n=>n.props.limit===70)!;if(item.key!==last)field=mount(file("day-range"),"DayRange",{});last=item.key;return item.props};
 let field=mount(file("day-range"),"DayRange",{});const lower=()=>{const p=props();return field.render(p).find(n=>n.props.integer)!.props};
 lower().onCommit(2);confirm(draw()).onCancel();assert.equal(lower().value,1);
});
test("SET16 字數兩邊頁面各改一欄蓋掉另一欄",()=>{
 const open=()=>{const app=mount(file("length-settings"),"LengthSettings",{"@/lib/length-limits":length});return app.render({}).filter(n=>n.props.optional)};
 const a=open(),b=open();a[0].props.onCommit(750);b[1].props.onCommit(1200);
 assert.deepEqual(length.loadLengthLimits().offline,{minChars:750,maxChars:1200});
});
test("SET17 最高低於最低仍顯示無效上限",()=>{
 length.saveLengthLimit("diary",{minChars:950,maxChars:500});const rows=mount(file("length-settings"),"LengthSettings",{"@/lib/length-limits":length}).render({});
 const max=rows.filter(n=>n.props.optional)[2*length.LENGTH_APPS.findIndex(x=>x.id==="diary")+1].props.value;
 assert.ok(max===length.effectiveLengthLimit("diary")?.maxChars||rows.some(n=>n.props.role==="alert"));
});
test("對照 數字、空白、換行、極長、前後空白、全形、逗號及文字清單",()=>{
 const range={min:1,max:70,integer:true};for(const [s,v] of [["",3],["   ",3],["0",1],[" -4 ",1],["4.9",4],["70",70],["71",70],["１",3],["1,000",3],["1\n2",3],["🌑",3],["9".repeat(500),3]] as const)assert.equal(nv.settleNumberDraft(s,3,range),v);
 assert.deepEqual(line.parseStripTexts("  春 \n \n🌑"),["春","🌑"]);assert.deepEqual(line.parseTrimStrings("   \n\n 🌑"),["   "," 🌑"]);
 assert.equal(length.lengthTokenCap("diary",200),2700);
});
test("SET18 剛好對齊下一列中心時沒有移動",()=>{
 const h=drag(false,1);h.sort.onTouchEnd();assert.deepEqual(h.changed,[[0,1]]);
});
test("SET19 主動功能取消後再改最大天數，會把已取消的最少也送出",()=>{
 const value={min:1,max:4};const draw=autoPage({id:"moments",group:"life",name:"朋友圈",people:["a","b"].map(id=>({id,value:1})),range:{of:()=>value,common:value,max:70}});
 let last:any;const props=()=>{const item=draw().find(n=>n.props.limit===70)!;if(item.key!==last)field=mount(file("day-range"),"DayRange",{});last=item.key;return item.props};let field=mount(file("day-range"),"DayRange",{});
 const rows=()=>{const p=props();return field.render(p).filter(n=>n.props.integer)};
 rows()[0].props.onCommit(2);confirm(draw()).onCancel();rows()[1].props.onCommit(5);
 assert.match(confirm(draw()).title,/隔 1～5 天/);
});
function storeFixture(){
 const ls=new Map<string,string>(), rows:Record<string,any[]>={presets:[],worldBooks:[],regexes:[]};
 const gates:any={};
 const tables=Object.fromEntries(Object.keys(rows).map(k=>[k,{
  change:async(v:any[],d:string[])=>{if(gates.fail===k)throw Error("quota");rows[k]=[...rows[k].filter(x=>!d.includes(x.id)&&!v.some(y=>x.id===y.id)),...structuredClone(v)]},
  toArray:async()=>{const snap=structuredClone(rows[k]);await gates[k]?.pending;return snap},
  bulkPut:async(v:any[])=>{if(gates.fail===k)throw Error("quota");rows[k].push(...v)},
  replace:async(v:any[])=>{if(gates.fail===k)throw Error("quota");rows[k]=structuredClone(v)}
 }]));
 class Dex {version(){return {stores:()=>Object.assign(this,tables)}}}
 class Writer {constructor(_:any,public table:any){} change(v:any,d:any){return this.table.change(v,d)} putMany(v:any){return this.table.bulkPut(v)} replaceAll(v:any){return this.table.replace(v)}}
 const localStorage={getItem:(k:string)=>ls.get(k)??null,setItem:(k:string,v:string)=>ls.set(k,v),removeItem:(k:string)=>ls.delete(k)};
 const tab=()=>unit("lib/settings-db.ts",{dexie:{default:Dex},"./durable-table":{DurableTable:Writer,readWithReopen:(_:any,f:any)=>f()}},{window:{localStorage}});
 return {ls,rows,tab,gates};
}
const migration="ai_phone_settings_idb_migrated_v1",worldKey="ai_phone_worldbooks_v1";
test("SET20 遷移一半中斷，重開應能取回剩下兩表",async()=>{
 const {ls,tab,gates}=storeFixture();
 for(const k of ["presets","worldbooks","regexes"])ls.set("ai_phone_"+k+"_v1",JSON.stringify([{id:k}]));
 gates.fail="worldBooks";const a=tab();await a.hydrateSettingsDb();assert.equal(a.readWorldBooksCache().length,1);
 gates.fail="";const b=tab();await b.hydrateSettingsDb();assert.deepEqual([b.readPresetsCache(),b.readWorldBooksCache(),b.readRegexesCache()].map(x=>x.length),[1,1,1]);
});
test("SET21 舊世界書損壞應保留原文供救援",async()=>{
 const {ls,tab}=storeFixture();ls.set(worldKey,'[{"id":"half"');await tab().hydrateSettingsDb().catch(()=>{});
 assert.equal(ls.get(worldKey),'[{"id":"half"');
});
test("SET22 可解析但不是陣列時不該完成遷移",async()=>{
 const {ls,tab}=storeFixture();ls.set(worldKey,'{"id":"only"}');const p=tab();await p.hydrateSettingsDb().catch(()=>{});
 assert.equal(p.isSettingsHydrated()&&!Array.isArray(p.readWorldBooksCache()),false);
});
test("SET23 慢讀完成後不該讓下一次儲存洗掉先新增的世界書",async()=>{
 const {ls,tab,gates,rows}=storeFixture();ls.set(migration,"1");rows.worldBooks=[{id:"old"}];
 const a=tab();gates.worldBooks=wait();const read=a.hydrateSettingsDb();
 a.writeWorldBooksCache([{id:"early"}]);await tick();assert.equal(rows.worldBooks.length,2);
 gates.worldBooks.finish();await read;a.writeWorldBooksCache([...a.readWorldBooksCache(),{id:"late"}]);await tick();
 assert.deepEqual(rows.worldBooks.map(x=>x.id).sort(),["early","late","old"]);
});
test("SET24 兩頁分別新增預設，先寫的應保留",async()=>{
 const {ls,tab}=storeFixture();ls.set(migration,"1");const a=tab(),b=tab();
 await Promise.all([a.hydrateSettingsDb(),b.hydrateSettingsDb()]);
 await a.writePresetsCacheAsync([...a.readPresetsCache(),{id:"a"}]);await b.writePresetsCacheAsync([...b.readPresetsCache(),{id:"b"}]);
 const c=tab();await c.hydrateSettingsDb();assert.deepEqual(c.readPresetsCache().map((x:any)=>x.id).sort(),["a","b"]);
});
test("SET25 清掉的正則不應因另一頁新增一條而再現",async()=>{
 const {ls,tab,rows}=storeFixture();ls.set(migration,"1");rows.regexes=[{id:"old"}];const a=tab(),b=tab();
 await Promise.all([a.hydrateSettingsDb(),b.hydrateSettingsDb()]);
 a.writeRegexesCache([]);await tick();b.writeRegexesCache([...b.readRegexesCache(),{id:"new"}]);await tick();
 const c=tab();await c.hydrateSettingsDb();assert.deepEqual(c.readRegexesCache(),[{id:"new"}]);
});
test("對照 遺失遷移標記不覆蓋已有資料，正常佇列依序寫入",async()=>{
 const {tab,rows}=storeFixture();rows.worldBooks=[{id:"old"}];const a=tab();await a.hydrateSettingsDb();assert.deepEqual(a.readWorldBooksCache(),[{id:"old"}]);
 await Promise.all(["a","b"].map(id=>a.writePresetsCacheAsync([{id}])));assert.deepEqual(rows.presets,[{id:"b"}]);
});
function usageFixture(){
 const map=new Map<string,string>();let now=10000000;
 const tab=()=>unit("lib/usage-log.ts",{"./kv-db":{kvGet:(k:string)=>map.get(k),kvSet:(k:string,v:string)=>map.set(k,v),kvRemove:(k:string)=>map.delete(k)}},{window:new EventTarget(),Date:{now:()=>now}});
 return {tab,advance:(t:number)=>now+=t};
}
test("SET26 供應商只回合計，聊天有數字，設定也要有",()=>{
 const a=usageFixture().tab();a.recordUsageSuccess({sessionId:"s",meta:a.metaFromResponse({usage:{total_tokens:37}}),promptChars:9});
 assert.match(a.formatMetaLine(a.takeResponseMeta("s"),true),/37/);
 assert.match(localFn(file("usage-log-panel"),"tokenLabel",{})(a.getUsageLog()[0]),/37/);
});
test("SET27 清空之後另一頁再寫一筆不應帶回前次角色名",()=>{
 const {tab}=usageFixture();const a=tab();a.pushUsageLog({t:1,c:"舊角色",l:0,r:"ok"});const b=tab();b.getUsageLog();a.clearUsageLog();
 b.pushUsageLog({t:2,c:"新角色",l:0,r:"ok"});assert.deepEqual(tab().getUsageLog().map((x:any)=>x.c),["新角色"]);
});
test("SET28 清空後不要留有上次拆分與角色名",()=>{
 const a=usageFixture().tab();a.savePromptSplit({t:1,c:"已清除",history:1,worldBook:1,memory:1,persona:1,other:1});a.clearUsageLog();assert.equal(a.loadPromptSplit(),null);
});
test("SET29 等滿十分鐘不應借用過期型號",()=>{
 const {tab,advance}=usageFixture(),a=tab();a.noteResponseMeta("s",{model:"過期",usage:{total:10}},true);
 advance(600000);a.noteResponseMeta("s",{usage:{total:20}});assert.equal(a.takeResponseMeta("s").model,undefined);
});
test("SET30 清單損壞一筆不應導致用量頁掛掉",()=>{
 const a=usageFixture().tab();a.pushUsageLog(null);
 const p=mount(file("usage-log-panel"),"UsageLogPanel",{"@/lib/usage-log":a,"@/lib/chat-storage":{loadChatAppSettings:()=>({})}},{window:new EventTarget()});
 p.render({});assert.doesNotThrow(()=>p.render({}));
});
test("對照 0、1、50、51 筆、同分、串流分段用量、時間邊界及取用清除",()=>{
 const {tab,advance}=usageFixture(),a=tab();assert.equal(a.getUsageLog().length,0);
 for(let i=1;i<=51;i++){a.pushUsageLog({t:1,l:i,r:"ok"});assert.equal(a.getUsageLog().length,Math.min(i,50))}
 assert.equal(tab().getUsageLog()[0].l,2);
 const c=a.createStreamMetaCollector();c.push({message:{model:"m",usage:{input_tokens:4}}});c.push({usage:{output_tokens:0}});
 a.noteResponseMeta("s",c.result(),true);advance(599999);a.noteResponseMeta("s",{usage:{prompt:1,completion:2}});
 assert.deepEqual(a.takeResponseMeta("s").usage,{prompt:5,completion:2,total:7});assert.equal(a.takeResponseMeta("s"),undefined);
});
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as think from "../../lib/thinking-level";
import * as secret from "../../lib/plain-error";
import * as reason from "../../lib/provider-error-text";
import {determineBaseUrl} from "../../lib/api-helpers";
import {describeDeleteImpact} from "../../lib/settings-delete-notice";
const sample={id:"id",name:"甲",provider:"OpenAI",apiKey:"fixture",defaultModel:"m"} as any;
function apiForm(opt:any={}){
 let add:any;
 const page=mount(file("api-settings"),"ApiSettings",{
  "../phone-settings-app":{SettingsContext:{val:{setSubpageRightAction:(_:string,el:any)=>add=el}}},
  "@/lib/clip-text":clip,"@/lib/settings-storage":store,"@/lib/settings-drafts":drafts,"@/lib/settings-delete-notice":{describeDeleteImpact},
  "@/lib/api-helpers":{determineBaseUrl,simpleLLMCall:opt.call??(async()=>({content:"好"}))},
  "@/lib/memory-embedding":{isEmbeddingModelName:()=>false},"@/lib/thinking-level":think,
  "@/lib/plain-error":secret,"@/lib/provider-error-text":reason,
 },{fetch:opt.fetch??(async()=>Response.json({data:[{id:"m"}]})),localStorage:opt.storage??{getItem:()=>null,setItem:()=>{}}});
 const draw=()=>page.render({}),open=()=>aria(draw(),"編輯 甲").onClick();
 const change=(value:string,key="gpt-4o, claude-3-opus...")=>draw().find(n=>n.props.placeholder===key).props.onChange({target:{value}});
 const press=(title:string)=>draw().find(n=>n.type==="button"&&n.props.children?.includes?.(title)).props.onClick();
 const note=()=>cls(draw(),"break-all leading-[1.5]")?.children;
 draw();return {draw,open,change,press,note,add:()=>add.props.onClick(),save:()=>aria(draw(),"儲存").onClick(),cancel:()=>aria(draw(),"取消").onClick()};
}
function apiStart(opt:any={}){
 store.saveApiConfigs([sample]);const p=apiForm(opt);p.open();return p;
}
test("SET31 慢回的成功不應掛在新模型上",async()=>{
 const d=wait(),p=apiStart({call:()=>d.pending});const req=p.press("測試連線");p.change("另一個");d.finish({content:"舊回覆"});await req;
 assert.doesNotMatch(p.note()??"",/可以用了/);
});
test("SET32 取消已測過的草稿，開回原設定不應有草稿測試結論",async()=>{
 const p=apiStart();p.change("不同型號");await p.press("測試連線");p.cancel();p.open();assert.equal(p.note(),undefined);
});
test("SET33 更換端點後不能選到之前站台的專用型號",async()=>{
 const d=wait(),p=apiStart({fetch:()=>d.pending});const req=p.press("抓取模型列表");
 p.change("https://new.example.invalid/v1","預設用官方端點，留空即可");d.finish(Response.json({data:[{id:"old-only"}]}));await req;
 assert.ok(!p.draw().some(n=>n.type==="option"&&n.props.value==="old-only"));
});
test("SET34 模型清單只計可選且不重複的項目",async()=>{
 const p=apiStart({fetch:async()=>Response.json({data:[{id:"m"},{id:"m"},{},{id:""}]})});await p.press("抓取模型列表");assert.match(p.note(),/拿到 1 個/);
});
test("SET35 回覆預覽第 80 位是表情",async()=>{
 const p=apiStart({call:async()=>({content:"好".repeat(79)+"😀!"})});await p.press("測試連線");assert.ok(p.note().isWellFormed());
});
test("SET36 手動模型名稱前後留白",()=>{
 const p=apiStart();p.change("  model-1  ");p.save();assert.equal(store.loadApiConfigs()[0].defaultModel,"model-1");
});
test("SET37 已刪方案不應被舊編輯器直接新增回來",()=>{
 const p=apiStart();p.change("M2");store.saveApiConfigs([]);p.save();assert.equal(store.loadApiConfigs().length,0);
});
test("SET38 儲存模型名時別蓋掉同筆已更新的設定名稱",()=>{
 const p=apiStart();p.change("M2");store.saveApiConfigs([{...sample,name:"改過名"}]);p.save();assert.equal(store.loadApiConfigs()[0].name,"改過名");
});
test("SET39 載入不完整 API 清單時別覆寫尚能救回的原文",()=>{
 const key="ai_phone_api_configs_v1",raw=JSON.stringify([sample,null]);kvSet(key,raw);apiForm();assert.equal(kvGet(key),raw);
});
test("SET40 搜尋設定儲存失敗應提示",()=>{
 const p=apiStart({storage:{getItem:()=>"old",setItem:()=>{throw Error("quota")}}});p.change("new","BSA-...");
 assert.ok(p.draw().some(x=>x.props.variant==="danger"||x.props.role==="alert"||String(x.props.children).includes("失敗")));
});
test("SET41 先手動填入官方網址，推理參數應與原本官方一致",()=>{
 const c={...sample,thinkingLevel:"high",defaultModel:"gpt-5"},body={temperature:.4,max_tokens:1200};
 assert.deepEqual(think.withThinkingLevel(body,"openai",{...c,baseUrl:determineBaseUrl(c)}),think.withThinkingLevel(body,"openai",c));
});
test("SET42 角色的聊天特例刪除後實際走 App 預設",()=>{
 const configs=["全域","聊天","特例"].map(id=>({...sample,id,name:id}));store.saveApiConfigs(configs);
 store.saveBindingConfig({globalDefaults:{apiConfigId:"全域"},appDefaults:{chat:{apiConfigId:"聊天"}},characterBindings:[{characterId:"小夏",defaults:{},appOverrides:{chat:{apiConfigId:"特例"}}}]} as any);
 const notice=describeDeleteImpact("api","特例");store.saveApiConfigs(configs.slice(0,2));store.removeApiConfigReferences("特例");store.ensureGlobalBindingDefaults();
 const active=store.resolveBinding(store.loadBindingConfig(),"小夏","chat").apiConfigId;assert.equal(active,"聊天");assert.ok(notice.includes(active));
});
test("對照 未填先警告，再按才存，取消不寫，其他方案保留，測試離線不丟草稿",async()=>{
 const p=apiStart({call:async()=>{throw Error("Failed to fetch")}});p.change("草稿");await p.press("測試連線");assert.ok(p.note());
 assert.ok(p.draw().some(n=>n.props.value==="草稿"));p.cancel();assert.equal(store.loadApiConfigs()[0].defaultModel,"m");
 p.add();p.save();assert.equal(store.loadApiConfigs().length,1);p.save();assert.equal(store.loadApiConfigs().length,2);
 p.open();p.change("M2");p.save();assert.equal(store.loadApiConfigs().length,2);
});

test("EX01 模型清單有一行 null",async()=>{
 const p=apiStart({fetch:async()=>Response.json({data:[{id:"m"},null]})});await p.press("抓取模型列表");assert.match(p.note(),/拿到 1 個/);
});
test("EX02 API 設定缺模型欄，按儲存",()=>{
 kvSet("ai_phone_api_configs_v1",JSON.stringify([{...sample,defaultModel:undefined}]));const p=apiForm();p.open();assert.doesNotThrow(()=>p.save());
});
test("EX03 模型名稱前後空白應在測試時就去掉",async()=>{
 let sent="";const p=apiStart({call:async(c:any)=>{sent=c.defaultModel;return {content:"好"}}});
 p.change("  model-1  ");await p.press("測試連線");p.save();assert.equal(sent,store.loadApiConfigs()[0].defaultModel);
});
test("EX04 清單中的空白不該讓同模型重複",async()=>{
 const p=apiStart({fetch:async()=>Response.json({data:[{id:"m"},{id:" m "}]})});await p.press("抓取模型列表");assert.match(p.note(),/拿到 1 個/);
});
test("EX05 移轉時重複同一編號的世界書",async()=>{
 const {ls,tab}=storeFixture();ls.set(worldKey,JSON.stringify([{id:"one",name:"甲"},{id:"one",name:"乙"}]));
 const a=tab();await a.hydrateSettingsDb();
 const ids=a.readWorldBooksCache().map((x:any)=>x.id);assert.equal(new Set(ids).size,ids.length);
});
