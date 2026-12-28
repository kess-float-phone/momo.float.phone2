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
import JSZip from "jszip";
import * as serial from "../../lib/data-management/serializers";
import * as keep from "../../lib/data-management/keep-media";
import * as modules from "../../lib/data-management/modules";
const key="ai_phone_api_configs_v1";
const kv=(value:string,k=key)=>({type:"kv",records:[{key:k,value}]});
const image="data:image/png;base64,"+"AQID".repeat(800);
const marker={__aiPhoneMediaRef:true,mimeType:"image/png",encoding:"dataurl",ref:"missing"};
const api=(id:string)=>({id,name:id});
function setup(initial:string|null=null,open:any=async()=>({missing:false,db:null})){
  const store=new Map<string,string>();if(initial!==null)store.set(key,initial);
  const idb=unit("lib/data-management/idb.ts",{
    "../idb-open":{openExistingIndexedDb:open},"./keep-media":keep,"./serializers":serial,
    "../diary-entry-storage":{isDiaryEntriesKey:()=>false},
    "../kv-db":{kvGet:(k:string)=>store.get(k)??null,kvSetAsync:async(k:string,v:string)=>store.set(k,v),kvEntries:()=>Array.from(store,([key,value])=>({key,value}))}
  },{indexedDB:{}});
  const backup=unit("lib/data-management/backup.ts",{
    jszip:{default:JSZip},"./modules":modules,"./idb":idb,"./serializers":serial,
    "../durable-table":{ensureNoPendingWrites:async()=>{},waitForWrites:async()=>0},"./restore-pending":{markRestorePending(){}}
  });
  return {idb,backup,store};
}
const fname=(n:number)=>"modules/settings/00"+n+".json";
async function pack(sources:any[],counts=[1],moduleId="settings"){
  const zip=new JSZip();const totalRecords=counts.reduce((a,b)=>a+b,0);
  zip.file("manifest.json",JSON.stringify({version:2,format:"ai-phone-backup",createdAt:"2024-02-29T23:59:59+08:00",totalBytes:100,totalRecords,
    modules:[{id:"settings",label:"設定",records:totalRecords,bytes:100,files:counts.map((records,n)=>({name:fname(n),records}))}]}));
  sources.forEach((s,n)=>{if(s)zip.file(fname(n),JSON.stringify({moduleId,sources:[s]}))});
  return zip.generateAsync({type:"uint8array"});
}
test("對照 缺一筆先停，沒動原值，完整備份只合併同 ID",async()=>{
  const initial=JSON.stringify([api("a"),api("b")]);const {backup,store}=setup(initial);
  const source=kv(JSON.stringify([{id:"a",name:"new"}]));
  await assert.rejects(backup.importBackupBlob(await pack([source],[1,1]),["settings"]),{name:"BackupIncompleteError"});
  assert.equal(store.get(key),initial);
  await backup.importBackupBlob(await pack([source]),["settings"]);
  assert.deepEqual(JSON.parse(store.get(key)!),[{id:"a",name:"new"},api("b")]);
});
test("SET184 檔案多一筆抵銷整個缺檔",async()=>{
  const {backup,store}=setup("原值");
  const source={type:"kv",records:[{key,value:"舊"},{key:"ai_phone_bindings_v1",value:"{}"}]};
  await assert.rejects(backup.importBackupBlob(await pack([source],[1,1]),["settings"],{overwrite:true}),{name:"BackupIncompleteError"});
});
test("SET185 清單的設定包內寫錯模組，通過檢查卻沒匯入",async()=>{
  const {backup}=setup();
  assert.ok((await backup.checkBackupBlob(await pack([kv("[]")],[1],"chat"),["settings"])).length>0);
});
test("SET186 同一路徑列兩次掩蓋缺件",async()=>{
  const {backup}=setup();
  const zip=await JSZip.loadAsync(await pack([kv("[]")],[1,1]));
  const manifest=JSON.parse(await zip.file("manifest.json")!.async("string"));
  manifest.modules[0].files[1].name=fname(0);
  zip.file("manifest.json",JSON.stringify(manifest));
  assert.ok((await backup.checkBackupBlob(await zip.generateAsync({type:"uint8array"}),["settings"])).length>0);
});
test("SET187 驗完只列一檔卻匯入未列的第二檔",async()=>{
  const {backup,store}=setup();
  await backup.importBackupBlob(await pack([kv("[]"),kv("舊")]),["settings"],{overwrite:true});
  assert.equal(store.get(key),"[]");
});
test("SET188 備份明載開庫失敗，恢復沒提示",async()=>{
  const {backup}=setup();
  const source={type:"indexeddb",dbName:"AiPhoneSettingsDB",stores:[],error:"無法開啟資料庫 AiPhoneSettingsDB"};
  const result=await backup.importBackupBlob(await pack([source],[0]),["settings"]);
  assert.ok(result.errors.length>0);
});
test("SET189 沒裝進備份的圖片取代現有圖",async()=>{
  const {backup,store}=setup(JSON.stringify([{id:"a",url:image}]));
  const res=await backup.importBackupBlob(await pack([kv(JSON.stringify([{id:"a",url:marker}]))]),["settings"],{overwrite:true});
  assert.equal(res.errors.length,1);
  assert.equal(JSON.parse(store.get(key)!)[0].url.length,image.length);
});
test("SET190 媒體讀取拋錯仍寫佔位符，回報沒錯",async()=>{
  const {idb,store}=setup("原值");
  const r=await idb.importSource(kv(JSON.stringify({photo:marker})),true,async()=>{throw Error("讀取失敗")});
  assert.deepEqual([r.overwritten,r.errors.length,store.get(key)],[0,1,"原值"]);
});
test("SET191 JSON 字串圖片還原掉了引號",async()=>{
  const c=serial.createMediaCollector();const raw=JSON.stringify(image);
  const value=await serial.serializeStorageString(raw,c);
  assert.equal((await serial.deserializeStorageString(value,async ref=>c.media.get(ref)!)).slice(0,10),raw.slice(0,10));
});
test("SET192 排除多媒體，KV 內嵌二進位大檔仍在",async()=>{
  const data="data:application/octet-stream;base64,"+"AQID".repeat(800);
  const {backup}=setup(JSON.stringify({attachment:data}),async()=>({missing:true,db:null}));
  const m=modules.DATA_MODULES.find(m=>m.id==="settings")!;
  const b=await backup.buildSingleSourcePayload(m,m.sources.findIndex(s=>s.type==="kv"),{excludeMedia:true});
  assert.equal(JSON.parse(b.payload.sources[0].records[0].value).attachment.length,0);
});
test("SET193 排除多媒體，設定小圖還在",async()=>{
  const {backup}=setup(JSON.stringify({image:image.slice(0,1022)}),async()=>({missing:true,db:null}));
  const m=modules.DATA_MODULES.find(m=>m.id==="settings")!;
  const b=await backup.buildSingleSourcePayload(m,m.sources.findIndex(s=>s.type==="kv"),{excludeMedia:true});
  assert.equal(JSON.parse(b.payload.sources[0].records[0].value).image.length,0);
});
test("SET194 忽略裝置狀態未算跳過",async()=>{
  const {idb}=setup();
  const r=await idb.importSource(kv("1","float_memory_summary_backoff_v1"));
  assert.equal(r.skipped,1);
});
test("SET195 合併期間新增的另一筆被抹掉",async()=>{
  const {idb,store}=setup("[]");const w=wait();
  const p=idb.importSource(kv(JSON.stringify([{id:"a",url:marker}])),false,()=>w.pending);
  await tick();store.set(key,JSON.stringify([api("b")]));w.finish(new Uint8Array([1]));await p;
  assert.deepEqual(JSON.parse(store.get(key)!).map((x:any)=>x.id).sort(),["a","b"]);
});
test("SET196 雲端同鍵清單覆蓋了手機額外項",async()=>{
  const {idb,store}=setup(JSON.stringify([api("a"),api("b")]));
  await idb.importSource(kv(JSON.stringify([{id:"a",name:"雲端"}])),true,undefined,undefined,false,true);
  assert.deepEqual(JSON.parse(store.get(key)!).map((x:any)=>x.id),["a","b"]);
});
test("SET197 僅綁預設的手機被當成空白",()=>{
  const {idb}=setup();const before=JSON.stringify({globalDefaults:{presetId:"p"},characterBindings:[]});
  const next=idb.tryMergeBindings(before,JSON.stringify({globalDefaults:{},characterBindings:[]}));
  assert.equal(JSON.parse(next??before).globalDefaults.presetId,"p");
});
test("SET198 備份重複角色綁定全補進來",()=>{
  const {idb}=setup();const one={characterId:"a",defaults:{presetId:"p"},appOverrides:{}};
  const next=idb.tryMergeBindings(JSON.stringify({globalDefaults:{apiConfigId:"x"},characterBindings:[]}),JSON.stringify({characterBindings:[one,one]}));
  assert.equal(JSON.parse(next).characterBindings.length,1);
});
const source={type:"indexeddb",dbName:"AiPhoneChatDB"};
test("SET199 統計把開庫失敗當零筆",async()=>{
  const {idb}=setup();
  const r=await idb.inspectSource(source).catch((error:any)=>({error}));
  assert.ok(r.error||r.unreadable,JSON.stringify(r));
});
test("SET200 清理開庫失敗未報錯",async()=>{
  const {idb}=setup();
  assert.ok((await idb.clearSource(source)).errors.length>0);
});
test("SET201 清理交易回滾仍算刪除三筆",async()=>{
  const {idb}=setup(null,async()=>({db:{objectStoreNames:["messages"],close(){},transaction(){
    const tx:any={error:Error("rollback"),objectStore:()=>({
      count(){const req:any={result:3};queueMicrotask(()=>req.onsuccess());return req},
      clear(){queueMicrotask(()=>tx.onabort())}
    })};return tx;
  }}}));
  const r=await idb.clearSource(source);
  assert.equal(r.errors.length,1);assert.equal(r.removed,0);
});
test("SET202 配額錯誤掩蓋其他錯誤",()=>{
  const {backup}=setup();assert.match(backup.describeImportErrors(["QuotaExceededError","角色表讀取失敗"]),/角色表/);
});
test("SET203 只指定空陣列清理時選到全部模組",async()=>{
  let calls=0;
  const b=unit("lib/data-management/backup.ts",{"./modules":modules,"./idb":{clearSource:async()=>{calls++;return {removed:0,errors:[]}}},
    "../durable-table":{waitForWrites:async()=>0},"../memory-links":{resetAllLinkBackfill(){}}});
  await b.clearModules([]);assert.equal(calls,0);
});
test("對照 正常表情和換行 UTF8 位元組數",()=>{
  for(const text of ["", "ＡＢ", "跨年\n💬"])assert.equal(serial.utf8Bytes(text),Buffer.byteLength(text));
});
test("SET204 截半表情後接中文統計不對",()=>{
  const text="💬".slice(0,1)+"天";
  assert.equal(serial.utf8Bytes(text),Buffer.byteLength(text));
});
import * as digest from "../../lib/sha256-stream";
import * as cloudConfig from "../../lib/cloud-backup/config";
const config={...cloudConfig.DEFAULT_CLOUD_BACKUP_CONFIG,url:"https://example.invalid",key:"stub",keepCount:2,enabled:true};
function cloud(){
  const objects=new Map<string,Blob>(),state=new Map<string,string>(),faults=new Set<string>();
  const storage={
    ensureBucket:async()=>{},
    putObject:async(_:any,k:string,v:Blob)=>objects.set(k,new Blob([v])),
    removeObject:async(_:any,k:string)=>{if(faults.has(k))throw Error("斷線");objects.delete(k)},
    getObject:async(_:any,k:string)=>objects.get(k)??null,
    listObjects:async(_:any,prefix:string,limit:number,sort?:any,offset=0)=>{
      const rows=new Map<string,any>();
      for(const [name,value] of objects)if(name.startsWith(prefix)){
        const [n,sub]=name.slice(prefix.length).split("/");
        rows.set(n,{name:n,size:sub?0:value.size,updatedAt:"2020-01-01T00:00:00Z"});
      }
      return [...rows.values()].sort((a,b)=>a.name.localeCompare(b.name)*(sort?.order==="desc"?-1:1)).slice(offset,offset+limit);
    }
  };
  const {idb,store}=setup(null,async()=>({db:null,missing:true}));
  const backup=unit("lib/data-management/backup.ts",{"./modules":modules,"./idb":idb,"./serializers":serial,"../durable-table":{waitForWrites:async()=>0}});
  const engine=unit("lib/cloud-backup/engine.ts",{
    "../kv-db":{kvGet:(k:string)=>state.get(k),kvSet:(k:string,v:string)=>state.set(k,v),registerKvMigration(){}},
    "../sha256-stream":digest,"./storage-client":storage,"../data-management/idb":idb,"../data-management/serializers":serial,
    "../data-management/backup":{...backup,getBackupModules:()=>[{id:"settings",label:"設定",sources:[{type:"kv",keys:[key]}]}]},
    "../data-management/restore-pending":{markRestorePending(){}},"../memory-links":{resetAllLinkBackfill(){}},
    "../durable-table":{waitForWrites:async()=>0,ensureNoPendingWrites:async()=>{}}
  },{window:{location:{origin:"https://example.invalid"}},navigator:{}});
  async function save(n:string){
    store.set(key,JSON.stringify([api(n)]));
    const result=await engine.runCloudBackup(config,{force:true});
    await new Promise(r=>setTimeout(r,3));return result.manifestName;
  }
  return {objects,storage,engine,store,state,save,faults};
}
test("對照 從雲端還原到空機，未改時跳過",async()=>{
  const c=cloud(),name=await c.save("a");
  assert.equal((await c.engine.runCloudBackup(config)).status,"skipped");
  c.store.clear();const res=await c.engine.restoreFromCloudManifest(config,name,{overwrite:true});
  assert.equal(res.added,1);assert.deepEqual(JSON.parse(c.store.get(key)!),[api("a")]);
});
test("SET205 走完整雲端還原，手機額外 API 消失",async()=>{
  const c=cloud(),name=await c.save("a");
  c.store.set(key,JSON.stringify([api("b")]));
  const res=await c.engine.restoreFromCloudManifest(config,name,{overwrite:true});
  assert.equal(res.errors.length,0);assert.deepEqual(JSON.parse(c.store.get(key)!).map((x:any)=>x.id).sort(),["a","b"]);
});
test("SET206 分片缺失，手動備份仍重用，成功卻無法恢復",async()=>{
  const c=cloud();await c.save("a");
  const path=[...c.objects.keys()].find(x=>x.endsWith(".gz"))!;
  c.objects.delete(path);
  const r=await c.engine.runCloudBackup(config,{force:true});
  assert.equal(r.status,"ok");
  assert.deepEqual((await c.engine.restoreFromCloudManifest(config,r.manifestName)).errors,[]);
});
test("SET207 清單刪失敗仍刪掉它引用的資料",async()=>{
  const c=cloud(),name=await c.save("a");c.faults.add(name);
  await c.save("b");await c.save("c");
  assert.ok(c.objects.has(name));
  assert.deepEqual((await c.engine.restoreFromCloudManifest(config,name)).errors,[]);
});
test("SET208 第 201 份最新清單未列出",async()=>{
  const c=cloud();
  for(let i=0;i<=200;i++)c.objects.set("manifests/"+String(i).padStart(3,"0")+".json",new Blob(["{}"]));
  assert.equal((await c.engine.listCloudManifests(config))[0].name,"manifests/200.json");
});
test("SET209 讀清單失敗回空時把舊的有效備份清掉",async()=>{
  const c=cloud(),name=await c.save("a");
  const list=c.storage.listObjects;
  c.storage.listObjects=async(...args:Parameters<typeof list>)=>args[1]==="manifests/"?[]:list(...args);
  await c.save("b");
  assert.deepEqual((await c.engine.restoreFromCloudManifest(config,name)).errors,[]);
});
test("SET210 雲端列表回應截斷，畫面會拿到空列表",async()=>{
  const client=unit("lib/cloud-backup/storage-client.ts",{"./config":cloudConfig},{fetch:async()=>new Response("[{")});
  await assert.rejects(client.listObjects(config,"manifests/"));
});
test("SET211 伺服器暫時 503 不會重試清單",async()=>{
  let calls=0;
  const client=unit("lib/cloud-backup/storage-client.ts",{"./config":cloudConfig},{fetch:async()=>++calls===1?new Response("busy",{status:503}):new Response("[]")});
  await client.listObjects(config,"manifests/").catch(()=>{});assert.equal(calls,2);
});
test("SET212 清單等正文時超時保護已取消",async()=>{
  const timers=new Set<Function>(),w=wait();
  const client=unit("lib/cloud-backup/storage-client.ts",{"./config":cloudConfig},{
    setTimeout:(fn:Function)=>{timers.add(fn);return fn},clearTimeout:(fn:Function)=>timers.delete(fn),
    fetch:async()=>({ok:true,text:()=>w.pending})});
  const p=client.listObjects(config,"manifests/");await tick();
  const waiting=timers.size;w.finish('[]');await p;assert.ok(waiting>0);
});
function scheduler(){
  let current={...config},state:any={},tickTimer:any,idle:any;const calls:any[]=[];
  const view=mount("components/cloud-backup-scheduler.tsx","CloudBackupScheduler",{
    "@/lib/cloud-backup/config":{...cloudConfig,loadCloudBackupConfig:()=>current},
    "@/lib/cloud-backup/engine":{loadCloudBackupState:()=>state,runCloudBackup:async(c:any)=>calls.push(c.url)}
  },{navigator:{onLine:true},window:{setTimeout:(fn:any)=>tickTimer=fn,setInterval(){},requestIdleCallback:(fn:any)=>idle=fn,addEventListener(){},removeEventListener(){},clearTimeout(){},clearInterval(){}}});
  view.render({});
  return {start:(s:any={})=>{state=s;tickTimer()},run:()=>idle?.(),change:(patch:any)=>current={...current,...patch},calls};
}
test("SET213 等待閒置時已關閉，仍備份",async()=>{
  const s=scheduler();s.start();s.change({enabled:false});await s.run();assert.deepEqual(s.calls,[]);
});
test("SET214 已換專案仍備份到舊位址",async()=>{
  const s=scheduler();s.start();s.change({url:"https://new.invalid"});await s.run();assert.ok(!s.calls.includes(config.url));
});
test("SET215 未來的上次時間壓住排程",async()=>{
  const s=scheduler();s.start({lastCreatedAt:"2099-01-01T00:00:00Z"});await s.run();assert.equal(s.calls.length,1);
});
test("對照 到期啟動，間隔不到先等",async()=>{
  const s=scheduler();s.start({lastCreatedAt:new Date().toISOString()});await s.run();assert.equal(s.calls.length,0);
  s.start({lastCreatedAt:"2000-01-01T00:00:00Z"});await s.run();assert.equal(s.calls.length,1);
});
test("SET216 跨年同月日同時間，恢復清單無法分辨",()=>{
  const format=localFn(file("data-management"),"formatTime");
  assert.notEqual(format("2024-01-01T12:34:00Z",true),format("2025-01-01T12:34:00Z"));
});
test("SET217 隔半分鐘兩份，確認還原顯示相同時間",()=>{
  const format=localFn(file("data-management"),"formatTime");
  assert.notEqual(format("2024-01-01T12:34:00Z",true),format("2024-01-01T12:34:30Z",true));
});

test("EX06 清單夾 null 不能丟本機獨有的完整設定",async()=>{
 const {idb,store}=setup(JSON.stringify([api("local"),null]));
 const r=await idb.importSource(kv(JSON.stringify([api("remote")])),true,undefined,undefined,false,true);
 assert.ok(JSON.parse(store.get(key)!).some((x:any)=>x?.id==="local")||r.errors.length);
});
test("EX07 雲端設定夾 null 不能丟本機獨有的完整設定",async()=>{
 const {idb,store}=setup(JSON.stringify([api("local")]));
 const r=await idb.importSource(kv(JSON.stringify([api("remote"),null])),true,undefined,undefined,false,true);
 assert.ok(JSON.parse(store.get(key)!).some((x:any)=>x?.id==="local")||r.errors.length);
});
test("EX08 空機重複綁定同一角色",async()=>{
 const {idb,store}=setup(),k="ai_phone_bindings_v1",one={characterId:"a",defaults:{presetId:"p"},appOverrides:{}};
 store.set(k,JSON.stringify({globalDefaults:{presetId:"builtin"},characterBindings:[]}));
 await idb.importSource(kv(JSON.stringify({characterBindings:[one,one]}),k),false);
 assert.equal(JSON.parse(store.get(k)!).characterBindings.length,1);
});
test("EX09 同一角色綁定照雲端、另一位本機獨有仍在",()=>{
 const {idb}=setup(),k="ai_phone_bindings_v1",one={characterId:"a",defaults:{},appOverrides:{chat:{worldBookIds:["local"]}}};
 const next=idb.keepLocalExtras(k,JSON.stringify({characterBindings:[one,{...one,characterId:"b"}]}),JSON.stringify({characterBindings:[{...one,appOverrides:{}}]}));
 assert.deepEqual(JSON.parse(next).characterBindings.map((c:any)=>c.appOverrides.chat?.worldBookIds),[undefined,["local"]]);
});
test("EX10 API 清單同編號雲端優先，本機多一筆應保留",()=>{
 const {idb}=setup();assert.deepEqual(JSON.parse(idb.keepLocalExtras(key,JSON.stringify([api("a"),api("b")]),JSON.stringify([{id:"a",name:"雲"}]))),[{id:"a",name:"雲"},api("b")]);
});
