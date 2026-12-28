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
import * as lineProtocol from "../../lib/line-protocol";
import * as conf from "../../lib/cloud-backup/config";
import * as rows from "../../lib/json-rows";
const propsOf=(n:any[],type:string)=>n.filter(x=>x.type===type).map(x=>x.props);
function cloudUi(opts:any={}){
  let config:any={...conf.DEFAULT_CLOUD_BACKUP_CONFIG,url:"https://a.supabase.co",key:"local-stub",managedProjectRef:"a"};
  let scheduled=false,deployed=opts.deployed??false;
  const messages:string[]=[];
  const m=mount(file("cloud-services-setup"),"CloudServicesSetup",{
    "@/lib/cloud-backup/config":{...conf,loadCloudBackupConfig:()=>config,saveCloudBackupConfig:(v:any)=>config=v},
    "@/lib/cloud-backup/storage-client":{testCloudBackupConnection:async()=>({ok:true})},
    "@/lib/cloud-deploy-status":{clearWeixinCloudDeployed:()=>{deployed=false;scheduled=false},savedWeixinCloudScheduled:()=>scheduled,getWeixinCloudDeployedAt:()=>deployed,markWeixinCloudDeployed:()=>deployed=true,saveWeixinCloudScheduled:(v:boolean)=>scheduled=v,savePushCloudScheduled(){}},
    "@/lib/weixin-cloud-sync":{probeWeixinCloudDeployed:async()=>opts.found??false},
    "@/lib/personal-push-cloud":{connectPersonalPushCloud:async()=>({status:"absent"}),isPersonalPushCloudActive:()=>false,deployPersonalPushCloud:async()=>({healthStatus:"pending",healthError:"等待"})},
    "@/lib/personal-push-version":{clearPushCloudOutdated(){},isPushCloudOutdated:()=>false},
    "@/lib/push-client":{getOfflinePushState:async()=>"off",markAccountPushSubscribed(){}},
    "@/components/ui/form":{Input:"TextField"}
  },{fetch:async(_:any,o:any)=>{
    const body=JSON.parse(o.body);messages.push(body.action);
    return Response.json({ok:true,status:"ACTIVE_HEALTHY",serviceRoleKey:"local-stub"});
  }});
  const show=()=>m.render({});show();
  const connect=async(url?:string)=>{
    btn(show(),"已經部署過？換了裝置只需重新連線 →").onClick();
    if(url)propsOf(show(),"TextField")[1].onChange({target:{value:url}});
    btn(show(),"探測並連線").onClick();await tick();
  };return {show,connect,scheduled:()=>scheduled,messages};
}
test("SET253 微信停著，僅重新探測就記成排程開啟",async()=>{
  const c=cloudUi({found:true});await c.connect();assert.equal(c.scheduled(),false);
});
test("SET254 專案換到無微信的新雲，舊部署標記不清",async()=>{
  const c=cloudUi({deployed:true});await c.connect("https://b.supabase.co");
  const spans=propsOf(c.show(),"span");assert.equal(spans.some(s=>s.children==="雲端函式與定時任務已部署"),false);
});
test("SET255 推送健康檢查仍 pending 卻說已就緒",async()=>{
  const c=cloudUi();propsOf(c.show(),"TextField")[0].onChange({target:{value:"stub"}});
  aria(c.show(),"確認並選擇 Supabase 組織與部署範圍").onClick();await tick();
  for(const i of [0,1])propsOf(c.show(),"input")[i].onChange({target:{checked:false}});
  btn(c.show(),"開始部署").onClick();await tick();assert.ok(c.messages.includes("api_keys"));
  assert.equal(propsOf(c.show(),"p").some(n=>n.children==="離線推送 已就緒"),false);
});
function versions(){
  let url="a",data="",calls=0;const w=wait();
  const v=unit("lib/personal-push-version.ts",{
    "./kv-db":{kvGet:()=>data,kvSet:(_:any,x:any)=>data=x,registerKvMigration(){}},
    "./personal-push-cloud":{loadPersonalPushCloudState:()=>({url}),isPersonalPushCloudActive:()=>true,personalPushFetch:async()=>{calls++;await w.pending;return Response.json({ok:true,bundleVersion:"1"})}},
    "./push-client":{hasAccountPushSubscription:async()=>true}
  },{fetch:async()=>Response.json({version:"2"})});
  return {v,w,calls:()=>calls,change:()=>url="b"};
}
test("SET256 上個專案慢回，標記到新專案",async()=>{
  const c=versions(),p=c.v.checkPushCloudVersionDaily();await tick();c.change();c.w.finish();await p;
  assert.equal(c.v.isPushCloudOutdated(),false);
});
test("SET257 同時執行每日檢查，打兩次",async()=>{
  const c=versions();const p=Promise.all([c.v.checkPushCloudVersionDaily(),c.v.checkPushCloudVersionDaily()]);
  await tick();c.w.finish();await p;assert.equal(c.calls(),1);
});
test("SET258 重部署後舊版本比較結果又出現",async()=>{
  const c=versions(),p=c.v.checkPushCloudVersionDaily();await tick();c.v.clearPushCloudOutdated();c.w.finish();await p;assert.equal(c.v.isPushCloudOutdated(),false);
});
const bot={id:"b",characterId:"a",enabled:true,channelAccessToken:"fixture"};
const item={kind:"message",id:"id",text:"你好",userId:"u",targetId:"u",timestampMs:1,messageType:"text"};
function bridge(o:any={}){
  const sent:any[]=[],acks:any[]=[],inputs:any[]=[],memory:any[]=[],c=new AbortController();
  let polls=0;
  const api=unit("lib/line-bridge.ts",{
    "./line-protocol":lineProtocol,"./server-error-text":{serverErrorText:String},
    "./chat-storage":{createOrGetSession:()=>({id:"s"}),loadChatMessages:()=>o.history??[],pushChatMessage:(m:any)=>{memory.push(m);return m},getLatestCharacterStateValues:()=>[],loadChatSessions:()=>[]},
    "./chat-engine":{generateChatCompletion:async(_:any,h:any[])=>{inputs.push(h);return o.reply?o.reply(c,h):"回覆"},flattenCompletionResult:(v:string)=>v},
    "./rich-message-parser":{parseAIResponse:(content:any)=>({parts:[{content}],stateValues:[]})},"./real-world/money":{dropCrossWorldMoneyParts:(a:any)=>a},
    "./chat-memory-settle":{settleChatMemory(){}},"./mood-tracker":{assessMood(){}},"./char-wallet":{settleCharWalletSchedule(){}},
    "./music-bg":{fileToCompressedDataUrl:async()=> "第二張"}
  },{setTimeout:(fn:Function)=>queueMicrotask(()=>fn()),fetch:async(url:string,options:any)=>{
    if(url.includes("action=content"))return url.includes("id=bad")?new Response(null,{status:503}):new Response("test",{headers:{"Content-Type":"image/png"}});
    if(url.includes("action=poll")){
      if(++polls>(o.polls??1))c.abort();
      return Response.json({ok:true,items:o.items??[item]});
    }
    const body=JSON.parse(options.body);
    if(body.action==="send"){sent.push(body);if(o.sendFail)return Response.json({ok:false,error:"斷線"},{status:502})}
    if(body.action==="ack"){acks.push(body.status);if(o.ackFail)return Response.json({error:"斷線"},{status:503})}
    if(o.badJson)return new Response("截半");
    return Response.json({ok:true});
  }});
  return {api,sent,acks,inputs,memory,run:()=>api.runLineLoop(bot,c.signal,()=>{})};
}
test("對照 LINE 45 秒界線、剛好五則、八則一組、空白與換行",()=>{
  assert.equal(lineProtocol.shouldUseReplyApi(45000,true),true);assert.equal(lineProtocol.shouldUseReplyApi(45001,true),false);
  assert.equal(lineProtocol.splitLineTextMessages([" ".repeat(10),"文".repeat(25000)]).length,5);
  assert.equal(lineProtocol.splitLineTextMessages(["  甲\n乙  "])[0].text,"甲\n乙");
  assert.deepEqual(bridge().api.groupLineBurst(Array.from({length:9},(_,i)=>({...item,timestampMs:i*30000}))).map((g:any)=>g.length),[8,1]);
});
test("SET259 超量提示塞爆 LINE 第五則",()=>{
  const a=lineProtocol.splitLineTextMessages(["文".repeat(25001)]);
  assert.equal(a.length,5);assert.ok(Array.from(a[4].text).length<=5000,String(a[4].text.length));
});
test("SET260 貼圖描述切半表情",()=>{
  assert.ok(lineProtocol.describeSticker({text:"字".repeat(99)+"💬"}).isWellFormed());
});
test("SET261 同群不同人合為一個人",()=>{
  assert.equal(bridge().api.groupLineBurst([{...item,targetId:"g"},{...item,id:"2",targetId:"g",userId:"v"}]).length,2);
});
test("SET262 LINE 群訊息的生成輸入混入私聊",async()=>{
  const b=bridge({items:[{...item,targetId:"group"}],history:[{role:"user",content:"私人地址"}]});await b.run();
  assert.equal(b.sent[0].to,"group");assert.ok(!JSON.stringify(b.inputs).includes("私人地址"));
});
test("SET263 LINE 群訊息進入私聊時沒有群或發話人身分",async()=>{
  const b=bridge({items:[{...item,targetId:"group",userId:"speaker"}]});await b.run();
  assert.match(JSON.stringify(b.memory[0]),/group|speaker/);
});
test("SET264 模型失敗仍告知佇列完成",async()=>{
  const b=bridge({reply:()=>{throw Error("斷線")}});await b.run();
  assert.equal(b.sent.length,0);assert.deepEqual(b.acks,["failed"]);
});
test("SET265 LINE 發送被拒仍告知完成",async()=>{
  const b=bridge({sendFail:true});await b.run();assert.deepEqual(b.acks,["failed"]);
});
test("SET266 等生成時停用仍發訊息",async()=>{
  const b=bridge({reply:(ctrl:any)=>{ctrl.abort();return "舊回覆"}});await b.run();assert.equal(b.sent.length,0);
});
test("SET267 回執斷線，下一次輪詢同一項再發第二次 Push",async()=>{
  const b=bridge({polls:2,ackFail:true});await b.run();assert.equal(b.sent.filter(x=>x.mode==="push").length,1);
});
test("SET268 連發兩張照片，首張讀失敗時第二張被放到前面",async()=>{
  const photo={...item,text:"[對方發來一張圖片]",messageType:"image"};
  const b=bridge({items:[{...photo,messageId:"bad"},{...photo,id:"2",messageId:"ok"}]});await b.run();
  assert.deepEqual(b.memory.slice(0,2).map(x=>x.mediaUrl),[undefined,"第二張"]);
});
test("SET269 白名單儲存回應截斷卻回成功",async()=>{
  assert.equal((await bridge({badJson:true}).api.saveLineWhitelistRemote("fixture",[])).ok,false);
});
test("SET270 狀態慢到蓋過手打白名單",async()=>{
  const w=wait();const m=mount(file("line-settings"),"LineSettings",{
    "@/lib/line-storage":{loadLineBots:()=>[bot],loadLineServerConfig:()=>null},
    "@/lib/character-view":{orderCharacters:()=>[]},"@/lib/line-bridge":{fetchLineServerConfig:()=>w.pending},
    "@/lib/use-line-bridge":{getLineBotStatus:()=>({status:"stopped"})}
  },{fetch:async()=>new Response(null,{status:503}),window:{location:{origin:"https://example.invalid"},addEventListener(){},removeEventListener(){}}});
  m.render({});await tick();propsOf(m.render({}),"textarea")[0].onChange({target:{value:"剛打的"}});
  w.finish({whitelist:["先前"]});await tick();assert.equal(propsOf(m.render({}),"textarea")[0].value,"剛打的");
});
test("SET271 快速關開 LINE，舊輪詢結束後沒有接續",async()=>{
  let enabled=true,calls=0,listener:any;const w=wait();
  const m=mount("lib/use-line-bridge.ts","useLineBridge",{
    "./line-storage":{loadLineBots:()=>[{...bot,enabled}]},"./line-bridge":{runLineLoop:()=>{calls++;return w.pending}}
  },{window:{dispatchEvent(){},addEventListener:(_:any,fn:any)=>listener=fn},document:{addEventListener(){}}});
  m.render({});m.render({});assert.equal(calls,1);
  enabled=false;listener();m.render({});enabled=true;listener();m.render({});w.finish();await tick();m.render({});assert.equal(calls,2);
});
