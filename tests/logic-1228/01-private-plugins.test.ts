import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as limits from "../../lib/app-call-limiter";
import * as defs from "../../lib/chat-plugin-types";
import * as api from "../../lib/api-helpers";
// 只載入 repo 內的受測模組。每案一個本機 Map 和 EventTarget，模擬已驗過的模組，沒有安裝外掛。
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}
const manifest={name:"測試",apiVersion:1,id:"abc"};
function setup(options:any={}) {
  const data=new Map();
  const kv={kvGet:(k:string)=>data.get(k)??null,kvSet:(k:string,v:string)=>data.set(k,v),kvRemove:(k:string)=>data.delete(k),
    registerKvMigration(){},hydrateKvDb:async()=>{}};
  const w:any=Object.assign(new EventTarget(),{fetch:async()=>{throw Error("no network")},location:{search:options.search??"",reload(){}},prompt(){w.asked=true}});
  const env={window:w,globalThis:{},navigator:{}};
  const db=unit("lib/chat-plugin-storage.ts",{"./kv-db":kv,"./chat-plugin-types":defs},env);
  const s:any={db,w,configs:[{id:"one",provider:"openai",baseUrl:"https://example.invalid",apiKey:"stub",defaultModel:"model"}]};
  const bus={removePlugin(){},emitEvent(){}};
  const mod=unit("lib/chat-plugin-runtime.ts",{
    "./chat-plugin-storage":db,"./kv-db":kv,"./chat-plugin-types":defs,"./chat-storage":{hydrateChatStorage:async()=>{}},
    "./chat-plugin-hooks":{getChatPluginHookBus:()=>bus},
    "./chat-plugin-loader":{loadChatPluginModule:async()=>({module:{manifest,setup:(ctx:any)=>{s.ctx=ctx;return options.init?.(ctx)}}})},
    "./app-call-limiter":{...limits,pluginAiLimiter:limits.createCallLimiter(limits.PLUGIN_AI_LIMIT)},
    "./settings-storage":{loadApiConfigs:()=>s.configs,loadBindingConfig:()=>({globalDefaults:{apiConfigId:"one"}})},
    "./api-helpers":api
  },env);
  db.persistChatPlugin(manifest,"ok");
  const jsx=(type:any,props:any)=>({type,props});
  const page=unit("components/chat/chat-plugin-page-boundary.tsx",{
    "@/lib/chat-plugin-storage":db,"@/lib/chat-plugin-runtime":mod,"react/jsx-runtime":{jsx,jsxs:jsx},
    react:{Component:class{props={page:"測試"};setState(x:any){Object.assign(this.state,x)}state:any}}
  },env);
  s.page=new page.ChatPluginPageBoundary();
  return {...mod,s,db,r:mod.getChatPluginRuntime()};
}
test("P219 版本欄位只接受支援的版本",()=>{
  const {db}=setup();
  assert.deepEqual([0,-1,0.5,NaN,1,2].filter(apiVersion=>db.validateChatPluginManifest({...manifest,apiVersion}).manifest),[1]);
});
test("P220 安全模式不應夾帶外掛指令",async()=>{
  const {setChatPluginSafeMode,r,db}=setup();db.setChatPluginPromptFragment("abc","改用古文");
  setChatPluginSafeMode(true);await r.ensureStarted();
  assert.deepEqual([r.activePluginIds(),db.buildChatPluginPromptFragments("s")],[[],""]);
});
test("P221 啟動尚未完成時停用也要生效",async()=>{
  const begun=Promise.withResolvers<void>(),end=Promise.withResolvers<void>();
  const {r,db}=setup({init:()=>{begun.resolve();return end.promise}});
  const started=r.ensureStarted();await begun.promise;db.setChatPluginEnabled("abc",false);
  end.resolve();await started;await r.reloading;
  assert.deepEqual([db.loadChatPlugins()[0].enabled,r.activePluginIds()],[false,[]]);
});
test("P222 清空全部後不應在重裝時帶回舊私有資料及提示詞",()=>{
  const {s,db}=setup();db.writeChatPluginData("abc",{memo:"原設定"});db.setChatPluginPromptFragment("abc","原指令");
  s.page.clearPlugins();s.page.clearPlugins();assert.equal(db.loadChatPlugins().length,0);
  db.persistChatPlugin(manifest,"new");
  assert.deepEqual([db.readChatPluginData("abc"),db.buildChatPluginPromptFragments("s")],[{},""]);
});
test("P223 沒有剪貼簿時也應提供手動複製",()=>{
  const {s}=setup();s.page.copyDiagnostics();assert.equal(s.w.asked,true);
});
test("P224 同外掛換新訊息卡後撤銷舊註冊不能清掉新版",async()=>{
  const {r,s}=setup();await r.ensureStarted();const ui=s.ctx.ui;
  const off=ui.messageKind("card",()=>{});const newer=()=>{};ui.messageKind("card",newer);off();
  assert.equal(r.getMessageKindRenderer("card")?.renderer,newer);
});
test("P225 以網址開安全模式，退出後應真的能關閉",()=>{
  const {isChatPluginSafeMode,setChatPluginSafeMode}=setup({search:"?plugin-safe-mode=1"});
  setChatPluginSafeMode(false);assert.equal(isChatPluginSafeMode(),false);
});
async function bodyFor(maxTokens?:number) {
  const {s,r}=setup();await r.ensureStarted();const save=globalThis.fetch;
  try{
    let body:any;
    globalThis.fetch=async(_,opts)=>{body=JSON.parse(String(opts?.body));return Response.json({choices:[{message:{content:"OK"}}]})};
    await s.ctx.ai.chat({prompt:"嗨",maxTokens});return body;
  }finally{globalThis.fetch=save}
}
test("P226 未填輸出數量仍應套用外掛上限",async()=>{
  const b=await bodyFor();assert.equal(b.max_tokens,limits.CUSTOM_APP_MAX_TOKENS_CAP);
});
test("P227 小於一的正小數不可讓上限消失",async()=>{
  const b=await bodyFor(0.5);assert.equal(b.max_tokens>0&&b.max_tokens<=limits.CUSTOM_APP_MAX_TOKENS_CAP,true);
});
test("對照 指定過大仍會限制",async()=>assert.equal((await bodyFor(4097)).max_tokens,4096));
test("對照 100 與 101 條日誌，單獨卸載、會話隔離及停用",()=>{
  const {db}=setup();
  for(let i=0;i<101;i++){db.recordChatPluginLog({message:String(i),level:"info",where:"test",pluginId:"abc"});
    if(i===99)assert.equal(db.loadChatPluginErrors().length,100)}
  assert.equal(db.loadChatPluginErrors().length,100);assert.equal(db.loadChatPluginErrors()[0].message,"1");
  db.setChatPluginPromptFragment("abc","此對話","a");assert.equal(db.buildChatPluginPromptFragments("b"),"");
  db.setChatPluginEnabled("abc",false);assert.equal(db.buildChatPluginPromptFragments("a"),"");
  db.writeChatPluginData("abc",{memo:"舊"});db.uninstallChatPlugin("abc");db.persistChatPlugin(manifest,"new");
  assert.deepEqual([db.readChatPluginData("abc"),db.buildChatPluginPromptFragments("a")],[{},""]);
});
test("對照 同時一筆、20 筆滿額，第 10 分鐘整可重試",()=>{
  let t=0;const l=limits.createCallLimiter(limits.PLUGIN_AI_LIMIT,()=>t);
  for(let i=0;i<20;i++){const a=l.tryAcquire("abc");if(!a.ok)assert.fail();assert.equal(l.tryAcquire("abc").ok,false);a.release();a.release()}
  t=599999;assert.equal(l.tryAcquire("abc").ok,false);t++;assert.equal(l.tryAcquire("abc").ok,true);
});
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any)=>fn,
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
  const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js)(out,(id:string)=>modules[id]??fallback,...Object.values(env));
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
async function pick(id:string,second=false) {
  const list=[id,"other"].map(id=>({enabled:true,manifest:{...manifest,id}})),seen:any[]=[];
  const w=Object.assign(new EventTarget(),{confirm:()=>true,setTimeout(){}});
  const view=mount("chat-plugin-manager.tsx","ChatPluginManager",{
    "@/lib/chat-plugin-storage":{loadChatPlugins:()=>list,loadChatPluginErrors:()=>[],CHAT_PLUGINS_CHANGED_EVENT:"one",CHAT_PLUGIN_ERROR_EVENT:"two"},
    "@/lib/chat-plugin-runtime":{isChatPluginSafeMode:()=>false,getChatPluginRuntime:()=>({isStarted:()=>true,activePluginIds:()=>[]})},
    "@/lib/chat-plugin-loader":{installChatPluginFromCode:async(_:string,opts:any)=>{seen.push(opts?.expectedId);return {ok:true}}}
  },{window:w});
  const nodes=view.render({}),update=nodes.filter(n=>n.type==="button"&&n.props.children==="更新");
  const wait=Promise.withResolvers<string>();
  update[0].props.onClick();nodes.find(n=>n.props.type==="file").props.onChange({target:{files:[{size:10,text:()=>wait.promise}]}});
  if(second)update[1].props.onClick();wait.resolve("file");await new Promise(resolve=>setImmediate(resolve));view.close();return seen;
}
test("P228 允許的外掛名 import 也要核對更新對象",async()=>assert.deepEqual(await pick("import"),["import"]));
test("P229 第一份檔案慢讀不能改用第二次的目標",async()=>assert.deepEqual(await pick("abc",true),["abc"]));
test("對照 單次一般名稱更新核對 ID",async()=>assert.deepEqual(await pick("abc"),["abc"]));
