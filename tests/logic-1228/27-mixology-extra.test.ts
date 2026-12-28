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
import * as db from "../../lib/mixology/storage";
import * as v from "../../lib/mixology/types";
import * as x from "../../lib/mixology/state";
import * as a from "../../lib/mixology/assembler";
import * as builtin from "../../lib/mixology/builtin";
const mat=(kind:string,id=kind,more:any={}):any=>({id,name:id,kind,content:"內容",createdAt:1,updatedAt:1,...more});
const card=(more:any={})=>mat("character","c",{charName:"可晴",openings:["嗨","晚上好"],...more});
const ticket=(id="t",more:any={})=>mat("ticket",id,{contract:"分數：數字",renderHtml:"<p>{{RAW}}</p>",vars:[{name:"分數",initial:"5"}],...more});
const pair=(id:string,cond?:any)=>({materialId:id,when:cond});
const recipe=(slots:any={},id="r")=>({id,name:id,createdAt:1,updatedAt:1,slots:{character:[pair("c")],...slots}});
const reset=()=>{for(const k of ["sessions","recipes","cabinet","connectors"])kvSet("mixology_"+k+"_v1","[]")};
test.beforeEach(reset);
import * as tools from "../../lib/mixology/mascot-tools";
import * as p from "../../lib/mixology/prose";
import * as free from "../../lib/mixology/card-freeform";
import * as e from "../../lib/mixology/engine";
import * as trusted from "../../lib/mixology/trusted-runtime";
import * as parts from "../../lib/mixology/hall-parts";
import * as hall from "../../lib/mixology/hall-client";
const tool=tools.mixToolUpdateMaterial;
const get=():any=>db.getMixMaterial("c");
test("MT151 表單切一框式補一欄，沿用已刪的舊分框",()=>{
 db.saveMixMaterial(card({personality:"舊性格"}));assert.ok(tool({id:"c",profileText:"新性格"}).success);
 assert.equal(get().personality,undefined);
});
test("MT152 一框改回分框同時補性格，整段世界消失",()=>{
 db.saveMixMaterial(card({profileMode:"freeform",profileText:"## 性格\n舊",worldText:"## 世界觀\n海島"}));assert.ok(tool({id:"c",profileMode:"form",personality:"新"}).success);
 assert.equal(free.mixCardWorldText(get()).includes("海島"),true);
});
test("MT153 一框改回表單只改模式，仍殘留一框正文",()=>{
 db.saveMixMaterial(card({profileMode:"freeform",profileText:"## 性格\n甲"}));assert.ok(tool({id:"c",profileMode:"form"}).success);assert.equal(get().profileText,undefined);
});
test("MT154 表單有資料仍允許填無效的一框正文",()=>{
 db.saveMixMaterial(card({personality:"甲"}));const r=tool({id:"c",profileMode:"form",profileText:"乙"});assert.ok(!r.success||free.mixCardProfileText(get()).includes("乙"));
});
test("MT155 材料名與角色本名不同，讀取缺本名",()=>{
 db.saveMixMaterial(card({name:"午夜電台"}));assert.match(String(tools.mixToolReadMaterial({id:"c"}).data),/可晴/);
});
test("MT156 只改卡名改掉角色本名",()=>{
 db.saveMixMaterial(card({name:"午夜電台"}));tool({id:"c",name:"週末電台"});assert.equal(get().charName,"可晴");
});
test("MT157 序言標題物件",()=>{
 assert.equal(tools.mixToolCreateMaterial({kind:"preface",content:"序",name:"導讀",sectionTitles:{base:"我的總綱"}}).success,true);
});
test("MT158 小票初值為數字零，成功卻未記",()=>{
 assert.ok(tools.mixToolCreateMaterial({...ticket(),vars:[{name:"分數",initial:0}]}).success);
 assert.equal((db.listMixMaterials("ticket")[0] as any).vars[0].initial,"0");
});
test("MT159 重名配方直接蓋掉一份",()=>{
 for(const id of ["甲","乙"])db.saveMixRecipe({...recipe({},id),name:"重名"});db.saveMixMaterial(card({id:"新"}));
 const result=tools.mixToolSaveRecipe({name:"重名",slots:[{kind:"character",material:"新"}]});
 assert.deepEqual(db.loadMixRecipes().map(r=>v.mixSlotFirstId(r.slots,"character")),["c","c"]);
});
test("MT160 配方遇重名材料沒有列出候選編號",()=>{
 for(const id of ["甲","乙"])db.saveMixMaterial(card({id,name:"相同"}));const res=tools.mixToolSaveRecipe({name:"杯",slots:[{kind:"character",material:"相同"}]});
 assert.match(String(res.error),/甲.*乙|乙.*甲/);
});
test("MT161 聯結器名稱不合規清掉原設定",()=>{
 db.saveMixMaterial(mat("mechanism","c",{script:"//說明",connectors:["tts"]}));tool({id:"c",connectors:"錯誤名稱"});assert.deepEqual(get().connectors,["tts"]);
});
test("MT162 聯結器地址的測試用金鑰出現在工具列表",()=>{
 db.saveMixConnector({id:"c",name:"tts",url:"https://example.invalid/?key=QA_FAKE_ONLY",method:"GET",response:"json",headers:{},body:"",createdAt:1,updatedAt:1});
 assert.doesNotMatch(String(tools.mixToolListConnectors().data),/QA_FAKE_ONLY/);
});
test("對照 封存、同名選擇、一般金鑰欄打碼",()=>{
 db.saveMixMaterial(card({imported:true,personality:"封存資料"}));assert.doesNotMatch(String(tools.mixToolReadMaterial({id:"c"}).data),/封存資料/);assert.equal(tool({id:"c",hook:"改"}).success,false);
 db.saveMixMaterial(card({id:"b"}));assert.equal(tools.mixToolReadMaterial({name:"c"}).success,false);
 db.saveMixConnector({id:"c",name:"tts",url:"https://example.invalid/",method:"GET",response:"json",headers:{Authorization:"QA_FAKE_ONLY"},body:"",createdAt:1,updatedAt:1});assert.doesNotMatch(String(tools.mixToolListConnectors().data),/QA_FAKE_ONLY/);
});
function edit(initial:any){
 let saved:any;const ui=mount("components/mixology/mixology-editor.tsx","MixMaterialEditor",{"@/lib/mixology/types":v,"@/lib/mixology/builtin":builtin,"@/lib/mixology/prose":p,"@/lib/mixology/card-freeform":free},{document:{querySelector:()=>null}});
 const draw=()=>ui.render({kind:initial.kind,initial,onSave:(m:any)=>saved=m});btn(draw(),"儲存入櫃").onClick();return {saved,error:cls(draw(),"mix-form-error")?.children};
}
test("MT163 原卡開啟再存就改名",()=>assert.equal(edit(card({name:"故事名"})).saved.charName,"可晴"));
test("MT164 單條開場白含水平線",()=>assert.deepEqual(edit(card({openings:["甲\n---\n乙"]})).saved.openings,["甲\n---\n乙"]));
test("MT165 機括欄位全空",()=>assert.equal(edit(mat("mechanism")).saved,undefined));
test("MT166 信任模式無程式",()=>assert.equal(edit(mat("mechanism","m",{trusted:true,panelHtml:"原稿"})).saved,undefined));
test("MT167 濾網編輯儲存改變比對結果",()=>{
 const rules=[{find:" 好 ",replace:"改",mode:"display"}] as any;
 const saved=edit(mat("filter","f",{rules})).saved;assert.equal(p.applyMixFilterRules("很好",saved.rules,"display"),p.applyMixFilterRules("很好",rules,"display"));
});
test("MT168 空行後的無效規則報錯行號",()=>assert.match(edit(mat("filter","f",{rules:["","("].map(find=>({find,replace:"",mode:"display"}))})).error,/第 2/));
const meta=unit("components/mixology/mixology-shared.tsx",{"@/lib/mixology/types":v,"react/jsx-runtime":{jsx:(_:string,p:any)=>p}});
test("MT169 作者 emoji",()=>assert.equal(meta.AuthorAvatar({name:"🙂阿文"}).children,"🙂"));
test("MT170 不同年份同一月日時分",()=>assert.notEqual(meta.formatMixTime(+new Date(2025,0,1)),meta.formatMixTime(+new Date(2026,0,1))));
test("MT171 無效時間",()=>assert.doesNotMatch(meta.formatMixTime(NaN),/NaN/));
test("對照 閏日午夜與跨年，週日到週一",()=>{
 const old=process.env.TZ;try{
 const t=Date.parse("2024-02-29T16:00:00Z");assert.equal(meta.formatMixTime(t),"3/1 00:00");assert.equal(meta.formatMixTime(t-1),"2/29 23:59");
 assert.equal(meta.formatMixTime(Date.parse("2023-12-31T16:00:00Z")),"1/1 00:00");
 process.env.TZ="UTC";assert.equal(meta.formatMixTime(t),"2/29 16:00");
 }finally{process.env.TZ=old}
});
let dump="";
const tr=unit("lib/mixology/transfer.ts",{"@/lib/download-utils":{downloadFile:async(b:Blob)=>{dump=await b.text()}},"./types":v,"./storage":db,"./card-freeform":free});
test("MT172 自己的配方帶出封存角色正文",async()=>{
 db.saveMixMaterial(card({imported:true,personality:"模擬封存正文"}));dump="";await tr.exportMixRecipeFile(recipe());assert.doesNotMatch(dump,/模擬封存正文/);
});
test("MT173 單件匯出含發布識別",async()=>{
 dump="";await tr.exportMixMaterial(card({publishedId:"測試關聯",publishedAt:5}));assert.doesNotMatch(dump,/測試關聯/);
});
test("MT174 配方入櫃廣播時尚未寫入配方",()=>{
 let count=0;const on=()=>count=db.loadMixRecipes().length;window.addEventListener(db.MIX_CABINET_UPDATED_EVENT,on);try{tr.importMixRecipePack({recipe:recipe(),materials:[card()]});assert.equal(count,1)}finally{window.removeEventListener(db.MIX_CABINET_UPDATED_EVENT,on)}
});
test("MT175 配方沒有引用的角色仍回報已入吧檯",()=>{
 const pack=tr.parseMixRecipeFile(JSON.stringify({mark:"float-mixology-recipe",recipe:recipe(),materials:[]}));
 assert.doesNotMatch(tr.importMixRecipePack(pack),/已入吧檯/);
});
test("MT176 缺外觀欄仍可匯入，封面渲染異常",()=>{
 const [g]=tr.parseMixMaterialsFromJson(JSON.stringify({kind:"garnish",name:"雨"}));const preview=unit("components/mixology/mixology-preview.tsx",{"@/lib/mixology/types":v});
 assert.doesNotThrow(()=>preview.mixMatHasAutoCover(g));
});
test("MT177 缺濾網規則匯入後無法編輯",()=>{
 const [f]=tr.parseMixMaterialsFromJson(JSON.stringify({kind:"filter",name:"雨"}));assert.doesNotThrow(()=>edit(f));
});
test("MT178 缺小票契約匯入後無法編輯",()=>{
 const [f]=tr.parseMixMaterialsFromJson(JSON.stringify({kind:"ticket",name:"雨"}));assert.doesNotThrow(()=>edit(f));
});
for(const [key,type] of [["MT179","material"],["MT180","recipe"]])test(key+" 上架等待中又改本機 "+type,async()=>{
 const material=type==="material",save:any=material?db.saveMixMaterial:db.saveMixRecipe,mark=material?db.markMixMaterialSynced:db.markMixRecipeSynced;
 const r=material?card():recipe();save(r);const f=wait(),upload=f.pending.then(()=>mark(r.id,"pub"));save({...r,name:"本機後改"});f.finish();await upload;assert.equal(v.mixCloudState((material?get():db.getMixRecipe(r.id))!),"dirty");
});
test("MT181 時鐘調回後再改已上架卡",()=>{
 const now=Date.now;try{Date.now=()=>1234;db.saveMixMaterial(card());db.markMixMaterialSynced("c","pub");Date.now=()=>1001;db.saveMixMaterial({...get(),name:"編輯"});assert.equal(v.mixCloudState(get()),"dirty")}finally{Date.now=now}
});
const opt={materialKinds:v.MIX_SLOT_ORDER,maxPayload:1e6};
const refs=(n:number,when?:any)=>[card(),...Array.from({length:n-1},(_,i)=>({id:"b"+i,name:"酒",kind:"base",when}))];
test("對照 200、201 和單一角色限制",()=>{
 assert.ok("parts" in parts.normalizeRecipeParts(refs(200),opt));assert.ok("error" in parts.normalizeRecipeParts(refs(201),opt));assert.ok("error" in parts.normalizeRecipeParts([card(),card()],opt));
});
for(const [key,when] of [
 ["MT182",{type:"keyword",words:Array.from({length:13},(_,i)=>"詞"+i)}],
 ["MT183",{type:"turn",after:10000}],
 ["MT184",{type:"keyword",words:["要".repeat(40)+"走"]}],
 ["MT185",{type:"var",name:"狀態",value:"前".repeat(80)+"後",op:"="}]
] as const)test(key+" 上架的條件必須保留或提示",()=>{
 const out=parts.normalizeRecipeParts(refs(2,when),opt);if("parts" in out)assert.deepEqual(out.parts[1].when,when);
});
for(const [key,fn] of [
 ["MT186",()=>hall.removeHallEntry("material","甲")],
 ["MT187",()=>hall.toggleHallLike("material","甲")],
 ["MT188",()=>hall.markHallSaved("recipe","甲")],
 ["MT189",()=>hall.fetchHallComments("recipe","甲")],
 ["MT190",()=>hall.updateHallRecipe("甲",{name:"乙",partNames:[],parts:[]})],
 ["MT191",()=>hall.fetchHallMaterials()]
] as const)test(key+" 非 JSON 的 200",async()=>{
 const old=globalThis.fetch;let sent=false;try{globalThis.fetch=async()=>{sent=true;return new Response("<html>連線失敗</html>")};await assert.rejects(fn);assert.ok(sent)}finally{globalThis.fetch=old}
});
function start(){
 const m=mat("mechanism","m",{trusted:true,script:"mix.on('sessionStart',()=>({state:{開始:1}}))"});[card(),m].forEach(db.saveMixMaterial);const id=e.startMixSession(recipe({mechanism:[pair("m")]})).id;
 return {id,register:()=>trusted.ensureMixTrusted(id,m,{toast:()=>{}} as any)};
}
test("MT192 先跑開局再掛載信任式機括",async()=>{
 const {id,register}=start();const job=e.runMixSessionStart(id);register();await job;assert.equal(db.getMixSession(id)?.state?.開始,1);
});
test("對照 先登記再開局",async()=>{
 const {id,register}=start();register();await e.runMixSessionStart(id);assert.equal(db.getMixSession(id)?.state?.開始,1);
});
