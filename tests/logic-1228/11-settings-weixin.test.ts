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
import * as chat from "../../lib/chat-storage";
import * as rich from "../../lib/rich-message-parser";
import * as retr from "../../lib/retracted-messages";
import * as hint from "../../lib/weixin-reply-hint";
const bot={id:"b",characterId:"c",botToken:"stub",addedAt:"2024-02-29T00:00:00Z",enabled:true};
const opts=(n:any[],type:string)=>n.filter(x=>x.type===type).map(x=>x.props);
const dialog=(n:any[])=>opts(n,"Dialog")[0];
function qr(o:any={}){
  const saved:any[]=[],flags:any[]=[],polls:any[]=[];
  const m=mount(file("weixin-settings"),"WeixinSettings",{
    "@/components/ui/form":{Select:"Select",Toggle:"Toggle"},"@/components/ui/modal":{ContentDialog:"Dialog"},"@/components/ui/feedback":{Alert:"Alert"},
    "@/lib/weixin-storage":{loadWeixinBots:()=>o.bots??[],addExclusiveWeixinBot:(v:any)=>saved.push(v)},
    "@/lib/weixin-cloud-sync":{loadWeixinCloudSyncConfig:()=>({enabled:o.sync??false}),isWeixinCloudSupabaseReady:()=>true,
      setWeixinCloudAssistantScheduled:async()=>({scheduled:true}),testWeixinCloudAssistantOnce:async()=>({ok:true,sent:0,error:"輪詢失敗"}),fetchWeixinCloudAssistantHeartbeat:async()=>null},
    "@/lib/cloud-deploy-status":{getWeixinCloudDeployedAt:()=>o.deployed,loadWeixinCloudScheduled:()=>true,saveWeixinCloudScheduled:(v:any)=>flags.push(v)},
    "@/lib/weixin-reply-hint":hint,"@/lib/weixin-reply-hint":hint,"@/lib/use-weixin-bridge":{getWeixinBotStatus:()=>({status:"stopped"})},
    "@/lib/character-storage":{loadCharacters:()=>[{id:"c",name:"甲"}]},"@/lib/character-view":{orderCharacters:(c:any)=>c},
    "@/lib/weixin-bridge":{getLoginQrCode:async()=>o.code?o.code.pending:{qrcode:"q",qrcode_img_content:"data:image/png;base64,AQID"},
      pollQrCodeStatus:async(id:any)=>{polls.push(id);return o.poll?o.poll.pending:{status:"expired"}}}
  },{setTimeout:(fn:any)=>queueMicrotask(fn)});
  const show=()=>m.render({});show();
  function start(){
    opts(show(),"button").find(b=>b.children?.includes?.("新增微信 Bot")).onClick();
    opts(show(),"Select")[0].onChange({target:{value:"c"}});dialog(show()).onConfirm();
  }
  return {show,start,close:m.close,saved,flags,polls};
}
test("SET272 取消後仍輪詢登入",async()=>{
  const code=wait(),q=qr({code});q.start();dialog(q.show()).onCancel();
  code.finish({qrcode:"x",qrcode_img_content:"data:image/png;base64,AQID"});await tick();assert.equal(q.polls.length,0);
});
test("SET273 掃碼確認慢到，取消後仍新增",async()=>{
  const poll=wait(),q=qr({poll});q.start();await tick();assert.equal(q.polls.length,1);
  dialog(q.show()).onCancel();poll.finish({status:"confirmed",bot_token:"fixture"});await tick();assert.equal(q.saved.length,0);
});
test("SET274 離開設定後還是新增",async()=>{
  const poll=wait(),q=qr({poll});q.start();await tick();q.close();poll.finish({status:"confirmed",bot_token:"fixture"});
  await tick();assert.equal(q.saved.length,0);
});
test("SET275 關排程收到仍開啟，畫面存成已關閉",async()=>{
  const q=qr();opts(q.show(),"Toggle")[0].onChange(false);await tick();assert.ok(!q.flags.includes(false));
});
test("SET276 輪詢失敗顯示成功顏色",async()=>{
  const q=qr();opts(q.show(),"button").find(b=>b.children?.props?.children?.includes?.(" 雲端測試一次")).onClick();
  await tick();assert.equal(opts(q.show(),"Alert")[0].variant,"danger");
});
test("SET277 僅部署雲端也顯示由本機電腦回覆",()=>{
  const q=qr({deployed:true,sync:true,bots:[bot]});
  assert.equal(opts(q.show(),"span").some(x=>String(x.children).includes("本機電腦負責")),false);
});
test("對照 掃碼確認新增一次",async()=>{
  const poll=wait(),q=qr({poll});q.start();await tick();poll.finish({status:"confirmed",bot_token:"fixture"});await tick();assert.equal(q.saved.length,1);
});
const inbound={format:"ai-phone-weixin-cloud-message",version:1,botId:"b",characterId:"c",sessionId:"s",externalId:"m",
  role:"user",direction:"inbound",content:"微信文字",createdAt:"2024-02-29T23:59:59Z"};
function wx(o:any={}){
  const msgs:any[]=[],uploads:any[]=[],removed:string[]=[],objects=new Map<string,any>(),timers=new Map<number,Function>(),w=new EventTarget();
  const current=o.bot??bot;
  const config={url:"https://example.invalid",key:"stub"};
  const index={format:"ai-phone-weixin-cloud-index",packages:[{botId:"b",characterId:"c",sessionId:"s",characterName:"甲",path:"p",updatedAt:"2024-02-29T00:00:00Z"}]};
  let calls=0,loads=0;
  const session={id:o.sid??"s",contactId:current.characterId};
  const api=unit("lib/weixin-cloud-sync.ts",{
    "./cloud-backup/config":{loadCloudBackupConfig:()=>config,isCloudBackupConfigured:()=>true},
    "./cloud-backup/storage-client":{
      listObjects:async(_:any,p:string,n:number,sort:any,offset:number)=>o.list?o.list(n,offset):[...objects.keys()].map(name=>({name})),
      getObject:async(_:any,p:string)=>{
        if(p.endsWith("index.json")){if(o.fault)throw Error("斷線");return new Blob([o.bad??JSON.stringify(index)])}
        if(p.includes("/media/")){if(++loads===1)throw Error("斷線");return new Blob(["image"])}
        const ob=objects.get(p.split("/").pop()!);return ob?new Blob([JSON.stringify(ob)]):null;
      },
      putObject:async(_:any,path:string,value:string)=>{uploads.push(JSON.parse(value));if(o.fail&&++calls===1)throw Error("斷線")},
      removeObject:async(_:any,path:string)=>removed.push(path)
    },
    "./weixin-storage":{loadWeixinBots:()=>o.bots??[current]},
    "./chat-storage":{...chat,loadChatSessions:()=>[session],loadChatContacts:()=>[],hydrateChatStorage:async()=>{},
      createOrGetSession:()=>session,loadChatMessages:()=>msgs,getLatestCharacterStateValues:()=>[],
      upsertImportedChatMessage:(msg:any)=>{if(msgs.some(x=>x.id===msg.id))return {inserted:false};msgs.push(msg);return {inserted:true}},
      reindexSessionMessageOrdersByTime(){}},
    "./kv-db":{registerKvMigration(){},kvGet:()=>null},"./cloud-deploy-status":{getWeixinCloudDeployedAt:()=>"yes"},
    "./settings-storage":{ensureSettingsStorageHydrated:async()=>{}},
    "./chat-memory-settle":{settleSessionMemory(){}},
    "./character-storage":{loadCharacters:()=>[{id:"c",name:"甲"}]},
    "./rich-message-parser":rich,"./api-helpers":{stripHallucinatedTimestamps:(s:string)=>s},
    "./real-world/money":unit("lib/real-world/money.ts",{"./types":{loadRealWorldSettings:()=>({characters:{c:{worldView:"parallel"}}})}}),
    "./worldbook-groups":{HIDDEN_ENTRIES_CHANGED_EVENT:"changed"},"./chat-engine":{PRIVATE_CHAT_TAIL_TIMED_KEYS:[]},
    "./retracted-messages":retr
  },{document:new EventTarget(),window:Object.assign(w,{setTimeout:(fn:Function,ms:number)=>{timers.set(ms,fn);return ms},clearTimeout:(ms:number)=>timers.delete(ms),
    setInterval:()=>1,clearInterval(){}}),console:{warn(){}}});
  const dispatch=(m:any)=>w.dispatchEvent(new CustomEvent(chat.CHAT_MESSAGE_PUSHED_EVENT,{detail:{message:m}}));
  const begin=async()=>{const stop=api.startWeixinCloudRealtimeSync();await tick();return stop};
  const flush=async()=>{timers.get(500)?.();await tick()};
  return {api,msgs,uploads,objects,removed,dispatch,flush,begin,loads:()=>loads,pull:()=>api.pullWeixinCloudMessagesFromCloud()};
}
function recalled(){
  const {id,sid}=newChar();const m=chat.pushChatMessage({sessionId:sid,role:"user",content:"收回前的地址"});
  chat.retractChatMessage(m.id);const after=chat.loadChatMessages(sid).find(x=>x.id===m.id)!;
  assert.ok(after.retractedUnseen);return {q:wx({bot:{...bot,characterId:id},sid}),m,after};
}
test("SET278 未讀收回原文仍能上傳",async()=>{
  const {q,after}=recalled();await q.api.syncLocalWeixinCloudMessageToCloud(after);assert.deepEqual(q.uploads.map(v=>v.content),[]);
});
test("SET279 收回早於 500ms 送出，等待中的舊原文照傳",async()=>{
  const {id,sid}=newChar();const q=wx({bot:{...bot,characterId:id},sid});const stop=await q.begin();
  window.addEventListener(chat.CHAT_MESSAGE_PUSHED_EVENT,forward);
  function forward(e:any){q.dispatch(e.detail.message)}
  try{
    const m=chat.pushChatMessage({sessionId:sid,role:"user",content:"收回原文"});chat.retractChatMessage(m.id);
    assert.equal(chat.loadChatMessages(sid).find(x=>x.id===m.id)?.retractedUnseen,true);
    await q.flush();assert.deepEqual(q.uploads.map(x=>x.content),[]);
  }finally{window.removeEventListener(chat.CHAT_MESSAGE_PUSHED_EVENT,forward);stop()}
});
test("SET280 一筆上傳失敗，同批後一筆也沒送",async()=>{
  const q=wx({fail:true});const stop=await q.begin();
  for(const id of ["a","b"])q.dispatch({id,sessionId:"s",status:"sent",role:"user",content:id});
  await q.flush();stop();assert.deepEqual(q.uploads.map(x=>x.content),["a","b"]);
});
test("SET281 Bot 刪除後仍拉回舊雲訊息",async()=>{
  const q=wx({bots:[]});q.objects.set("m.json",inbound);await q.pull();assert.equal(q.msgs.length,0);
});
test("SET282 圖片暫時失敗後再也不下載",async()=>{
  const q=wx();q.objects.set("m.json",{...inbound,imagePath:"weixin-cloud/media/1",content:"[圖片]"});
  await q.pull();await q.pull();assert.equal(q.loads(),2);
});
test("SET283 取得索引時斷線仍報零錯",async()=>{
  const q=wx({fault:true});const result=await q.pull();assert.ok(result.errors.length>0);
});
test("SET284 索引截斷如同沒有訊息",async()=>{
  const q=wx({bad:"{"});const result=await q.pull();assert.ok(result.errors.length>0);
});
test("SET285 全量掃描漏 10001，沒有截斷提示",async()=>{
  const q=wx({list:(n:number,offset:number)=>Array.from({length:Math.min(n,10001-offset)},(_,i)=>({name:"local_"+(offset+i)+".json"}))});
  const r=await q.pull();assert.equal(r.skipped,10001);
});
test("SET286 純轉帳被平行世界規則過濾後又顯示原文",async()=>{
  const q=wx(),content="[轉賬:12:禮物]";assert.equal(rich.parseAIResponse(content,[]).parts[0].mediaType,"transfer");
  q.objects.set("m.json",{...inbound,role:"assistant",direction:"outbound",content});
  await q.pull();assert.ok(!q.msgs.some(x=>x.content===content));
});
test("SET287 拍一拍在最前，內心資料沒有寫進對話欄位",async()=>{
  const q=wx(),content="[我拍了拍你]\n你好\n[內心]好想你[/內心]";const parsed=rich.parseAIResponse(content,[]);
  assert.equal(parsed.parts[0].mediaType,"poke");assert.ok(parsed.innerMonologue);
  q.objects.set("m.json",{...inbound,role:"assistant",direction:"outbound",content});
  await q.pull();assert.ok(q.msgs.some(x=>x.innerMonologue===parsed.innerMonologue));
});
test("SET288 舊會話雲物件落到同角色的新會話",async()=>{
  const q=wx({sid:"new"});q.objects.set("m.json",inbound);await q.pull();assert.ok(!q.msgs.some(x=>x.sessionId==="new"));
});
test("SET289 刪除後沒有啟用的 Bot，索引仍留著",async()=>{
  const q=wx({bots:[]});await q.api.syncAllWeixinBotRuntimesToCloud();
  assert.ok(q.uploads.some(x=>x.packages?.length===0)||q.removed.some(p=>p.endsWith("index.json")));
});
test("SET290 取消啟用後刪除本機已同步訊息，漏掉雲端物件",async()=>{
  const bots=[{...bot}];const q=wx({bots}),m={sessionId:"s",id:"1",content:"x",role:"user",status:"sent"};
  assert.ok(await q.api.syncLocalWeixinCloudMessageToCloud(m));bots[0].enabled=false;
  await q.api.deleteWeixinCloudMessagesFromCloud([m]);assert.equal(q.removed.length,1);
});
test("對照 同一筆雲訊息匯入兩次仍一筆，跨午夜時間格與上限",async()=>{
  const q=wx();q.objects.set("m.json",inbound);assert.equal((await q.pull()).added,1);assert.equal((await q.pull()).skipped,1);assert.equal(q.msgs.length,1);
  const slots={startAt:"2024-02-29T23:55:00+08:00",stepMinutes:5,count:2};
  const start=Date.parse(slots.startAt);
  assert.deepEqual([-1,0,299999,300000,600000].map(n=>q.api.nowSlotIndexAt(slots,start+n)),[-1,0,0,1,-1]);
});
async function lateLock(action:"disable"|"close"|"normal"){
  const w=wait(),win=new EventTarget();let on=true,plays=0,releases=0,requests=0;
  const m=mount("lib/use-weixin-bridge.ts","useWeixinBridge",{"./weixin-storage":{loadKeepAlive:()=>on,loadWeixinBots:()=>[]}},
    {window:win,document:new EventTarget(),URL:{createObjectURL:()=>"blob:stub"},
     navigator:{wakeLock:{request:()=>{requests++;return w.pending}}},Audio:class{play(){plays++;return Promise.resolve()}pause(){}}});
  m.render({});assert.equal(requests,1);
  if(action==="close")m.close();
  if(action==="disable"){on=false;win.dispatchEvent(new Event("weixin-config-changed"))}
  w.finish({addEventListener(){},release:async()=>{releases++}});await tick();
  if(action==="normal")m.close();
  return {plays,releases};
}
test("SET291 關閉保活後取得螢幕鎖仍開始播放",async()=>assert.deepEqual(await lateLock("disable"),{plays:0,releases:1}));
test("SET292 卸載後取得螢幕鎖仍開始播放",async()=>assert.deepEqual(await lateLock("close"),{plays:0,releases:1}));
test("對照 正常取得後卸載會放掉鎖",async()=>assert.deepEqual(await lateLock("normal"),{plays:1,releases:1}));
