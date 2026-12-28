import "../memory/helpers/env";
import * as qa0 from "../../lib/follow-up-marks";
const modulesForReview:Record<string,any>={"./follow-up-marks":qa0,"@/lib/follow-up-marks":qa0};
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??modulesForReview[id]??{},...Object.values(global));
  return out;
}
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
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
  const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={"@/lib/character-view":{orderCharacters:(a:any)=>a,orderByCharacter:(a:any)=>a},react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??modulesForReview[id]??fallback,...Object.values(env));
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
// 用實際的規則儲存、預約、取消和表單處理函式。替身依請求的鍵模擬 push_jobs，沒有發出 HTTP。
function rig(){
  const mem=new Map<string,string>(), jobs=new Map<string,any>(), timers:Function[]=[];
  const kv={registerKvMigration(){},kvGet:(k:string)=>mem.get(k)??null,kvSet:(k:string,v:string)=>mem.set(k,v),kvRemove:(k:string)=>mem.delete(k)};
  let now=new Date(2024,11,31,21,59,50).getTime();
  class Clock extends Date { static now(){return now} }
  const env={Date:Clock,window:{addEventListener(){},setTimeout:(f:Function)=>timers.push(f)},localStorage:{getItem:kv.kvGet,setItem:kv.kvSet}};
  const storage={"./kv-db":kv};
  const idle=unit("lib/idle-reconnect-storage.ts",storage,env);
  const timed=unit("lib/timed-wake-storage.ts",storage,env);
  const push=unit("lib/push-client.ts",storage,env);
  const calls:any[]=[],flags={ok:true,gate:Promise.resolve()};
  const session={id:"s",contactId:"c"};
  const chat={addChatContact(){},createOrGetSession:()=>session,loadChatSessions:()=>[session],
    loadChatMessages:()=>[{role:"user",createdAt:new Date(now-60000).toISOString()}]};
  const cloud={isPersonalPushCloudActive:()=>true,pushJobsFetch:async(o:any)=>{
    const b=JSON.parse(o.body);calls.push({method:o.method,...b});
    if(flags.ok){
      if(o.method==="POST")jobs.set(b.triggerKey,b);
      else if(b.triggerKey)jobs.delete(b.triggerKey);
      else for(const k of jobs.keys())if(k.startsWith(b.triggerPrefix)&&b.excludeKey!==k)jobs.delete(k);
    }
    return {ok:flags.ok};
  }};
  const bail=unit("lib/push-bailout-client.ts",{
    "./push-client":push,"./timed-wake-storage":timed,"./idle-reconnect-storage":idle,
    "./auto-api-pause":{isAutoApiPaused:()=>false},"./personal-push-cloud":cloud,
    "./proactive-timing":{nextAwakeAt:(_:any,t:number)=>t},"./push-idle-chain":{buildIdleChainMeta:()=>null},
    "./push-cloud-cap":{cloudGenerationLimits:()=>({})},"./plan-wakes":{wakeIntentText:()=>""},
    "./chat-storage":chat,"./chat-engine":{buildChatPromptMessages:async()=>{
      await flags.gate;return {llmMessages:[],character:{name:"C"},config:{},regexes:[]}
    }},
    "./offline-shortcut-capability":{maybeAppendShortcutCapability(){},maybeAppendWeixinChannel(){},buildOfflineShortcutContinuation(){}},
    "./llm-provider-adapter":{toLlmRequestMessages:(m:any)=>m,stripPromptCacheControl:(m:any)=>m,buildProviderRequest:(_:any,__:any,m:any)=>({body:m})}
  },env);
  push.markAccountPushSubscribed(true);
  const v=mount("user-profile-panel.tsx","OfflinePushSettingsPage",{
    "@/lib/push-client":{...push,getOfflinePushState:async()=>"on",isShellEnvironment:()=>false},
    "@/lib/push-bailout-client":bail,"@/lib/idle-reconnect-storage":idle,"@/lib/timed-wake-storage":timed,
    "@/lib/ui-accent-colors":{CONTENT_APP_ACCENTS:{},BINDING_ACCENTS:{}},
    "@/lib/character-storage":{loadCharacters:()=>[{id:"c",name:"C"}]},"@/lib/chat-storage":chat
  },env);
  const render=()=>v.render({});
  const select=(i:number,value:string)=>render().filter(x=>x.type==="select")[i].props.onChange({target:{value}});
  select(1,"c");
  async function create(value:string,mode="idle"){
    now+=10;select(0,mode);
    render().find(x=>x.props.type==="number").props.onChange({target:{value}});
    await render().find(x=>x.props.children==="建立").props.onClick();
    return render().map(x=>x.props.children).filter(x=>typeof x==="string").join(" ");
  }
  return {create,render,jobs,calls,flags,push,timed,idle,bail,timers,now};
}
test("P277 沉默 0.1 分鐘小於下限",async()=>{
  const r=rig();await r.create("0.1");assert.equal(r.idle.loadIdleReconnectRules().length,0);
});
test("P278 沉默 4320.4 分鐘已超過 72 小時",async()=>{
  const r=rig();await r.create("4320.4");assert.equal(r.idle.loadIdleReconnectRules().length,0);
});
test("P279 成功文案應反映實際沉默時間",async()=>{
  const r=rig(),s=await r.create("1.6");const [rule]=r.idle.loadIdleReconnectRules();
  if(rule)assert.ok(s.includes("超過 "+rule.intervalMinutes+"分鐘"),s);
});
test("對照 沉默上下限含端點，單次超過七天不儲存",async()=>{
  const r=rig();for(const n of ["","-1","0"])await r.create(n);
  assert.equal(r.idle.loadIdleReconnectRules().length,0);
  for(const n of ["1","4320"])assert.match(await r.create(n),/已建立/);
  await r.create("10081","once");assert.equal(r.timed.loadTimedWakeSchedules().length,0);
});
test("P280 同角色重設單次時間，撤銷上一個雲端鍵",async()=>{
  const r=rig();await r.create("5","once");await r.create("10","once");
  assert.equal(r.timed.loadTimedWakeSchedules().length,1);assert.equal(r.jobs.size,1);
});
test("P281 同角色取代沉默規則，清理上一條規則的預約",async()=>{
  const r=rig();await r.create("5");await r.create("10");r.timers.forEach(f=>f());
  assert.equal(r.idle.loadIdleReconnectRules().length,1);assert.equal(r.jobs.size,1);
});
test("P282 修改安靜時間後重新整理預約，要撤銷落在區間內的舊單",async()=>{
  const r=rig();await r.create("120","once");assert.equal(r.jobs.size,1);
  r.push.savePushQuietHours("23:00-08:00");
  const result=await r.bail.armTimedWakeBailout(r.timed.loadTimedWakeSchedules()[0]);
  assert.equal(result.ok,false);assert.equal(r.jobs.size,0);
});
test("P283 排程落在安靜前十秒，加寬限後不可在安靜時段執行",async()=>{
  const r=rig();r.push.savePushQuietHours("23:00-08:00");await r.create("60","once");
  for(const job of r.jobs.values())assert.equal(r.push.isWithinPushQuietHours(Date.parse(job.executeAt)),false);
});
test("P284 組裝中刪除單次排程，舊預約不能復活",async()=>{
  const r=rig();await r.create("5","once");const [s]=r.timed.loadTimedWakeSchedules();
  let unblock!:()=>void;r.flags.gate=new Promise<void>(resolve=>unblock=resolve);
  const run=r.bail.armTimedWakeBailout(s);await new Promise(resolve=>setImmediate(resolve));
  r.timed.removeTimedWakeSchedule(s.id);r.bail.cancelBailoutKey("timedwake:"+s.id);
  assert.equal(r.jobs.size,0);unblock();await run;assert.equal(r.jobs.size,0);
});
test("P285 預約被拒後立即重試應仍可附帶來電選項",async()=>{
  const r=rig();r.flags.ok=false;await r.create("5","once");r.flags.ok=true;
  await r.bail.armTimedWakeBailout(r.timed.loadTimedWakeSchedules()[0]);
  assert.match(JSON.stringify(r.calls[0].payload.request.body),/語音通話/);
  assert.match(JSON.stringify(r.calls[1].payload.request.body),/語音通話/);
});
test("P286 離線追發不會把上輪沉默時間算成負數",()=>{
  const r=rig(),message=(role:string,offset:number,followUpIndex?:number)=>({role,createdAt:new Date(r.now+offset).toISOString(),followUpIndex});
  const a=r.bail.buildFollowUpSilenceMessages({id:"s"},[message("user",-8000),message("assistant",-6000,1),message("user",0)],r.now+5000);
  assert.doesNotMatch(JSON.stringify(a),/約-\d+秒/);
});
test("P287 安靜時段無效分鐘不應生效",()=>{
  const r=rig();r.push.savePushQuietHours("22:75-08:00");assert.equal(r.push.isWithinPushQuietHours(new Date(2024,11,31,23,45).getTime()),false);
});
test("對照 安靜時段跨年左右端點",()=>{
  const r=rig();r.push.savePushQuietHours("23:00-08:00");
  const t=new Date(2024,11,31,23).getTime();
  assert.deepEqual([t-1,t,t+9*3600000-1,t+9*3600000].map(r.push.isWithinPushQuietHours),[false,true,true,false]);
  assert.equal(r.bail.rollPastPushQuietHours(t),t+9*3600000);
});
test("P288 取消訂閱完全失敗時不能回報成功",async()=>{
  const reg={pushManager:{getSubscription:async()=>({endpoint:"test",unsubscribe:async()=>false})}};
  const p=unit("lib/push-client.ts",{"./kv-db":{kvRemove(){}}},{window:{setTimeout(){},PushManager:{},Notification:{}},navigator:{serviceWorker:{ready:Promise.resolve(reg),getRegistration:async()=>null}},fetch:async()=>{throw Error("offline")}});
  assert.equal((await p.disableOfflinePush()).ok,false);
});
test("P289 現實世界去重不可把相反意思的子字串當同一句",()=>{
  const p=unit("lib/real-world/chat-hint.ts",{});
  assert.deepEqual(p.dropLinesAlreadySent(["可以見面。"],[{role:"system",content:"今天不可以見面。"}]),["可以見面。"]);
});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function computer(){
  const pending=new Map<string,Function>();
  const v=mount("character-computer-page.tsx","CharacterComputerPage",{
    "@/lib/agent-computer":{characterWorkspace:(id:string)=>id,agentComputerRequest:(op:string,_:string,{path}:any)=>new Promise(resolve=>pending.set(op+path,resolve))}
  },{});
  const render=()=>v.render({characterId:"A",characterName:"A"});
  const click=(i:number)=>render().filter(x=>x.type==="button")[i].props.onClick();
  const finish=async(key:string,data:any)=>{pending.get(key)!(data);await flush()};
  const initial=async()=>{render();await finish("list/",{entries:[{name:"A",dir:true},{name:"B",dir:true},{name:"n.txt",dir:false}]})};
  return {pending,render,click,finish,initial};
}
test("P290 連點兩個資料夾，第一個較慢不應跳回去",async()=>{
  const r=computer();await r.initial();r.click(0);r.click(1);
  await r.finish("list/B",{entries:[]});await r.finish("list/A",{entries:[]});
  assert.equal(r.render().find(x=>x.props.onBack).props.title,"B");
});
test("P291 換資料夾後遲到的舊檔預覽不可讓儲存讀錯路徑",async()=>{
  const r=computer();await r.initial();r.click(2);r.click(1);
  await r.finish("list/B",{entries:[]});await r.finish("read/n.txt",{content:"原檔"});
  r.render().find(x=>x.props.children==="儲存")?.props.onClick();
  assert.equal(r.pending.has("read_base64/B/n.txt"),false);
});
test("P292 暫停播放後隱藏的一起聽應停止每秒更新",()=>{
  let active=0;const music={isPlaying:true,currentTrack:{title:"測試"}};
  const v=mount("listen-together-chip.tsx","ListenTogetherChip",{
    "@/lib/music-context":{useMusicControlsOptional:()=>music},
    "@/lib/music-lyrics":{isListenTogetherOff:()=>false,getListenTogetherNow:()=>null}
  },{window:{setInterval(){active++;return 1},clearInterval(){active--}}});
  const render=()=>v.render({sessionId:"a"});render().find(x=>x.type==="button").props.onClick();
  render();assert.equal(active,1);music.isPlaying=false;assert.equal(render().length,0);
  try{assert.equal(active,0)}finally{v.close()}
});
test("P293 主頁先選的大頭照較慢，不能覆蓋後選的圖",async()=>{
  let identity:any={id:"a"};const reads:any={};
  const v=mount("user-profile-panel.tsx","UserProfilePanel",{
    "@/lib/user-avatar-image":{fileToUserAvatarDataUrl:(name:string)=>new Promise(resolve=>reads[name]=resolve)},
    "@/lib/settings-storage":{resolveUserIdentity:()=>identity,loadUserIdentities:()=>[identity],saveUserIdentities:([i]:any)=>identity=i},
    "@/lib/chat-storage":{loadChatAppSettings:()=>({}),loadChatContacts:()=>[]},
    "@/lib/wallet-storage":{loadWalletState:()=>({cards:[]}),getWalletBalance:()=>0,formatWalletAmount:String},
    "@/lib/moments-storage":{getAllPosts:()=>[]}
  },{window:{addEventListener(){},removeEventListener(){}}});
  const pick=(file:string)=>v.render({}).find(x=>x.props.type==="file").props.onChange({target:{files:[file]}});
  pick("a");pick("b");reads.b("new");await flush();reads.a("old");await flush();v.close();
  assert.equal(identity.avatarUrl,"new");
});
test("對照 雲端上限、閏日跨月與 UTC+5:45",()=>{
  const cap=unit("lib/push-cloud-cap.ts",{"./kv-db":{registerKvMigration(){}}});
  assert.deepEqual([0,10,2000,2001].map(cap.clampCloudDailyCap),[10,10,2000,2000]);
  const t=Date.parse("2024-02-29T18:15:00Z");
  assert.equal(cap.localDayKey(t-1,345),"2024-02-29");assert.equal(cap.localDayKey(t,345),"2024-03-01");
  assert.equal(cap.localDayStartIso(t,345),new Date(t).toISOString());
});
