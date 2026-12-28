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
import * as builtin from "../../lib/mixology/builtin";
import * as cc from "../../lib/mixology/connectors";
import * as numbers from "../../lib/number-draft";
import * as prose from "../../lib/mixology/prose";
const cname="components/mixology/connector-sheet.tsx",panel="components/mixology/mechanism-panel.tsx";
const mods={"@/lib/mixology/types":v,"@/lib/mixology/connectors":cc,"@/lib/mixology/storage":db,"@/lib/number-draft":numbers,"@/lib/mixology/prose":prose};
const conn=(name="tts")=>({...cc.MIX_CONNECTOR_PRESETS[0].build(),id:name,name,url:"https://example.invalid/"+name,headers:{Authorization:"SYNTHETIC-ONLY"},createdAt:1,updatedAt:1});
test.beforeEach(()=>kvSet("mixology_connectors_v1","[]"));
import * as modules from "../../lib/data-management/modules";
import * as serial from "../../lib/data-management/serializers";
import * as cloudConfig from "../../lib/cloud-backup/config";
import * as digest from "../../lib/sha256-stream";
import * as kv from "../../lib/kv-db";
import {gunzipSync} from "node:zlib";
async function backupRecords(){
  // 只用合成值，物件儲存只收進本機陣列，完全不走網路。
  db.saveMixConnector(conn());
  kvSet("mixology_recipes_v1","[]");
  const idb=unit("lib/data-management/idb.ts",{
    "../idb-open":{openExistingIndexedDb:async()=>({db:null,missing:true})},"../kv-db":kv,"./serializers":serial
  },{indexedDB:{}});
  const backup=unit("lib/data-management/backup.ts",{"./modules":modules,"./idb":idb,"./serializers":serial,"../durable-table":{waitForWrites:async()=>0}});
  const parts:Blob[]=[];
  const engine=unit("lib/cloud-backup/engine.ts",{
    "../kv-db":kv,"../sha256-stream":digest,"../data-management/backup":backup,"../data-management/idb":idb,"../data-management/serializers":serial,
    "../durable-table":{waitForWrites:async()=>0,ensureNoPendingWrites:async()=>{}},
    "./storage-client":{ensureBucket:async()=>{},listObjects:async()=>[],getObject:async()=>null,removeObject:async()=>{},
      putObject:async(_:any,k:string,b:Blob)=>{if(k.endsWith(".gz"))parts.push(b)}}
  },{window:{location:{origin:"https://example.invalid"}},navigator:{}});
  await engine.runCloudBackup({...cloudConfig.DEFAULT_CLOUD_BACKUP_CONFIG,url:"https://example.invalid",key:"stub",keepCount:2,enabled:true},{moduleIds:["creative"],force:true});
  const bodies=await Promise.all(parts.map(async p=>JSON.parse(gunzipSync(new Uint8Array(await p.arrayBuffer())).toString("utf8"))));
  const records=bodies.flatMap(b=>b.sources.flatMap((s:any)=>s.records??[]));
  if(!records.some(x=>x.key==="mixology_recipes_v1"))throw Error("沒讀到對照設定");
  return records;
}
test("MT81 聯結器標示只存在本機",async()=>{const l=await backupRecords();assert.ok(!l.some(x=>x.key==="mixology_connectors_v1"&&x.value.includes("SYNTHETIC-ONLY")))});
const sheet=(api:any=cc.runMixConnector)=>{
 db.saveMixConnector(conn());db.saveMixConnector(conn("other"));
 const c=mount(cname,"MixConnectorSheet",{...mods,"@/lib/mixology/connectors":{...cc,runMixConnector:api}});
 const render=()=>c.render({onToast:()=>{}}),open=(i:number)=>render().filter(n=>n.props.className==="mix-conn-row")[i].props.onClick();
 const press=(label:string)=>btn(render(),label).onClick();
 const find=(needle:string)=>render().some(n=>typeof n.props.children==="string"&&n.props.children.includes(needle));
 return {render,press,find,open};
};
test("MT82 新建同名直接覆寫",()=>{const u=sheet();u.press("MiniMax 語音（海外版）");u.press("儲存");assert.equal(db.findMixConnector("tts")?.id,"tts")});
test("MT83 標頭漏寫冒號",()=>{const u=sheet();u.open(1);cls(u.render(),"mix-textarea").onChange({target:{value:"Authorization TEST"}});u.press("儲存");assert.ok(db.findMixConnector("tts")!.headers.Authorization)});
test("MT84 切換連線後舊測試覆蓋",async()=>{const g=wait(),u=sheet(()=>g.pending);u.open(0);u.press("發一次試試");aria(u.render(),"返回").onClick();u.open(1);g.finish({ok:true,data:"舊連線結果",status:200});await tick();assert.ok(!u.find("舊連線結果"))});
test("MT85 別的聯結器帶入測試參數",()=>{const u=sheet();u.open(0);u.render().filter(n=>n.type==="textarea").at(-1)!.props.onChange({target:{value:'{"text":"僅傳A"}'}});aria(u.render(),"返回").onClick();u.open(1);assert.ok(!u.render().some(n=>String(n.props.value).includes("僅傳A")))});
test("MT86 剛好300字",async()=>{const u=sheet(async()=>({ok:true,status:200,data:"字".repeat(300)}));u.open(0);u.press("發一次試試");await tick();assert.ok(!u.find("字…"))});
test("MT87 試呼叫空白參數",()=>{const u=sheet(async()=>({ok:true,status:200,data:"好"}));u.open(0);u.render().filter(n=>n.type==="textarea").at(-1)!.props.onChange({target:{value:" \n "}});u.press("發一次試試");assert.ok(!u.find("不是合法 JSON"))});
test("MT88 同一測試換預設",async()=>{const u=sheet(async()=>({ok:true,status:200,data:"上一份結果"}));u.open(0);u.press("發一次試試");await tick();u.press("MiniMax 語音（海外版）");assert.ok(!u.find("上一份結果"))});
for(const [k,text] of [["MT89","茶&咖啡"],["MT90","C++"],["MT91","早#晚"],["MT92","甲\n乙"]])test(k+" GET 參數 "+JSON.stringify(text),()=>{
 const req=cc.buildMixConnectorRequest({...conn(),method:"GET",url:"https://example.invalid/say?text={{text}}"},{text});
 assert.equal(new URL(req.url).searchParams.get("text"),text);
});
test("MT93 備用字含引號",()=>assert.doesNotThrow(()=>JSON.parse(cc.renderMixConnectorTemplate('{"text":"{{x|她說"好"}}" }',{},true))));
test("MT94 未傳參數",()=>assert.equal(cc.renderMixConnectorTemplate("{{constructor|甲}}",{},false),"甲"));
test("MT95 中文無長度的回應",async()=>{
 globalThis.fetch=async()=>new Response("茶".repeat(8*1024*1024+1));
 assert.equal((await cc.runMixConnector({...conn(),response:"text"},{})).ok,false);
});
test("MT96 時鐘往回設",()=>{
 for(let i=0;i<30;i++)cc.takeMixConnectorQuota("回撥",Date.parse("2025-01-01T00:00:00+08:00"));
 assert.ok(cc.takeMixConnectorQuota("回撥",Date.parse("2024-12-31T23:00:00+08:00")));
});
test("對照 參數20000與20001，30與31次，午夜與時區",()=>{
 assert.ok("params" in cc.normalizeMixConnectorParams({x:"茶".repeat(20000)}));assert.ok("err" in cc.normalizeMixConnectorParams({x:"茶".repeat(20001)}));
 for(const [a,b] of [["2024-02-29T23:59:30+08:00","2024-02-29T16:00:30Z"],["2023-12-31T23:59:30+08:00","2024-01-01T00:00:30+08:00"]]){
 for(let i=0;i<30;i++)assert.ok(cc.takeMixConnectorQuota(a,Date.parse(a)));assert.equal(cc.takeMixConnectorQuota(a,Date.parse(b)-1),false);assert.ok(cc.takeMixConnectorQuota(a,Date.parse(b)));
 }
});
function reader(){
 const requests:any[]=[],played:string[]=[],marks:any={},win:any={mix:{dialogueButton(){},mark:(id:string,s:string)=>marks[id]=s,stop(){},play:(id:string)=>{played.push(id);marks[id]="playing"},call:(_:any,p:any)=>{const g=wait();requests.push({...g,...p});return g.pending}}};
 Function("window",builtin.createBuiltinReader().panelHtml!.replace(/^<script>|<\/script>$/g,""))(win);
 const tap=(id="A",text="茶")=>win.onMixDialogue({id,text});
 const end=async(i=0,hex="ff00")=>{requests[i].finish({status:200,data:{data:{audio:hex}}});await tick()};
 return {requests,played,tap,end,marks};
}
test("MT97 朗讀連點兩次",()=>{const r=reader();r.tap();r.tap();assert.equal(r.requests.length,1)});
test("MT98 朗讀結束再點",async()=>{const r=reader();r.tap();await r.end();r.marks.A="";r.tap();assert.deepEqual(r.played,["A","A"])});
test("MT99 朗讀先請求的晚回",async()=>{const r=reader();r.tap();r.tap("B","雨");await r.end(1);await r.end(0);assert.deepEqual(r.played,["B"])});
test("MT100 朗讀修改後同一段",async()=>{const r=reader();r.tap();await r.end();r.marks.A="";r.tap("A","下雨");assert.equal(r.requests.at(-1).text,"下雨")});
test("MT101 無效音訊",async()=>{const r=reader();r.tap();await r.end(0,"n/a");assert.equal(r.played.length,0)});
test("MT102 朗讀長字",()=>{const r=reader();r.tap("a","好".repeat(1999)+"🐯");assert.ok(r.requests[0].text.isWellFormed())});
test("MT103 朗讀特殊字",()=>{const r=reader();r.tap("A","constructor");assert.equal(r.requests.length,1)});
test("MT104 對白含強調",()=>{
 let said="";const c=mount("components/mixology/prose-view.tsx","MixProseView",mods);
 cls(c.render({text:"「我~想~你」",dialogue:{actions:[{key:"m",icon:"🦊"}],idPrefix:"A",onTap:(_:any,i:string,t:string)=>said=t}}),"mix-say-btn").onClick();
 assert.equal(said,"我想你");
});
test("MT105 解鎖慢",async()=>{
 const g=wait();let n=0,paused=false;
 const a=unit("lib/mixology/audio-player.ts",{},{window:{},Audio:class{setAttribute(){}pause(){paused=true}play(){return n++?Promise.resolve():g.pending}}});
 a.primeMixAudio();a.playMixAudio(new Blob(["test"]),{});g.finish();await tick();assert.equal(paused,false);
});
const m=unit(panel,mods);
test("MT106 面板儲存替換",()=>assert.ok(m.buildPanelDoc("好",{地點:"$&"},{},false).includes('"地點":"$&"')));
test("MT107 面板手記替換",()=>assert.ok(m.buildPanelDoc("好",{},{暱稱:"$1"},false).includes('"暱稱":"$1"')));
test("MT108 非 base64 超過24MB",()=>assert.equal(m.audioToBlob("data:audio/mpeg,"+"x".repeat(24*1024*1024+1))?.size,undefined));
function condition(when:any,value:string,field=0,names:string[]=[]){
 let saved:any;const c=mount("components/mixology/slot-editor.tsx","ConditionSheet",mods),render=()=>c.render({kind:"base",varNames:names,when,onSave:(x:any)=>saved=x});
 if(field>=0){const props=field===3?cls(render(),"mix-cond-text"):render().filter(n=>n.props.className==="mix-cond-num num-field")[field].props;props.onChange({target:{value}})}
 const b=btn(render(),"確定");if(!b.disabled)b.onClick();return {saved,disabled:b.disabled};
}
for(const [k,input] of [["MT109",""],["MT110","、 ,，"]])test(k+" 空關鍵詞確定",()=>{const r=condition({type:"keyword",words:["茶"]},input,3);assert.ok(r.saved||r.disabled)});
for(const [k,input] of [["MT111",""],["MT112","好多"],["MT113","-1"]])test(k+" 輪數變成一直啟用",()=>assert.notEqual(condition({type:"turn",after:10},input).saved?.after,0));
test("MT114 隨機空白",()=>assert.notEqual(condition({type:"chance",percent:10}," ",2).saved?.percent,0));
test("MT115 原有變數被刪",()=>assert.notEqual(condition({type:"var",name:"分數",op:">",value:"1"},"",-1,["地點"]).saved?.name,"分數"));
test("對照 全形與千分位",()=>assert.equal(condition({type:"turn",after:10},"１，０００").saved.after,1000));
