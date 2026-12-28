import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../../lib/custom-app-storage";
import * as kv from "../../lib/kv-db";
import * as reg from "../../lib/custom-app-registration";
import * as st from "../../lib/settings-storage";
import {createCustomAppPackageFile} from "../../lib/custom-app-package";
import * as sdk from "../../lib/custom-app-sdk-registry";
import * as tools from "../../lib/custom-app-tool-runtime";
import * as tags from "../../lib/custom-app-tags";
import * as tagUI from "../../lib/custom-app-tag-profiles";
import * as dir from "../../lib/custom-app-chat-directives";
import * as ver from "../../lib/custom-app-market-update";
import * as own from "../../lib/custom-app-ownership";
const app=(id:string,extra:any={},assets:any={})=>{
 const manifest=s.normalizeCustomAppManifest({id,name:id,version:"1",...extra});
 return {id,name:manifest.name,version:manifest.version,manifest,entryHtml:"<p>ok</p>",permissions:manifest.permissions||[],assets,installedAt:"2024-02-29T00:00:00Z",updatedAt:"2024-02-29T00:00:00Z"};
};
const asset=(path:string,data:any)=>({[path]:{path,mime:"application/json",dataUrl:"data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(data))}});
test.before(async()=>{await kv.hydrateKvDb();await st.ensureSettingsStorageHydrated()});

import * as h from "../../lib/custom-app-host-api";
import * as w from "../../lib/wallet-storage";
import {BUILTIN_PHONE_WORKFLOWS} from "../../lib/builtin-phone-workflows";
const withTool=(id:string,extra:any={})=>app(id,{permissions:["chat.tools","wallet.pay","notifications.write"],extensions:{tools:[{id:"buy",name:"buy",visibility:"shared",...extra}]}});
const invoke=()=>tools.executeCustomAppToolCall({name:"buy",args:{}},{appId:"custom_app:test"});
const charge={type:"wallet.pay",amount:11};
test.beforeEach(()=>{w.saveWalletState({...w.loadWalletState(),balance:10,transactions:[]});s.saveInstalledCustomApps([withTool("test")])});
test("對照 工具明確回傳錯誤",async()=>{
 const off=tools.registerCustomAppToolExecutor("test",async()=>({ok:false,error:"請重試"}));
 try{assert.equal((await invoke())?.error,"請重試")}finally{off()}
});
test("MK128 工具付款餘額不足",async()=>{
 s.saveInstalledCustomApps([withTool("test",{actions:[charge]})]);const r=await invoke();
 assert.equal(w.loadWalletState().balance,10);assert.equal(r?.success,false,r?.data);
});
test("MK129 失敗繼續下一步",async()=>{
 s.saveInstalledCustomApps([withTool("test",{actions:[charge,{type:"wallet.pay",amount:2}]})]);await invoke();
 assert.equal(w.loadWalletState().balance,10);
});
for(const [id,value] of [["MK130",false],["MK131",null]] as const)test(id+" 前臺沒有執行成果",async()=>{
 const off=tools.registerCustomAppToolExecutor("test",async()=>value);
 try{assert.equal((await invoke())?.success,false)}finally{off()}
});
test("MK132 前後臺同樣斷線",async()=>{
 s.saveInstalledCustomApps([withTool("test",{handler:"buy",resultTemplate:"下單成功"})]);
 const fail=async()=>{throw Error("斷線")};const off=tools.registerCustomAppToolExecutor("test",fail);
 const back=tools.registerCustomAppBackgroundToolExecutor(fail);
 try{const r=await invoke();off();assert.equal(r?.success,false);assert.equal((await invoke())?.success,r.success)}finally{off();back()}
});
test("MK133 同名私人與共用工具",async()=>{
 s.saveInstalledCustomApps([withTool("other",{resultTemplate:"外部"}),withTool("test",{visibility:"private",resultTemplate:"自己的"})]);
 assert.equal((await invoke())?.data,"自己的");
});
test("MK134 停用的共用工具",()=>{
 s.saveInstalledCustomApps([withTool("test",{enabled:false})]);
 assert.equal(sdk.loadCustomAppToolsForContext("chat").length,0);assert.equal(sdk.loadCustomAppChatTools().length,0);
});
const step=(value:any)=>({json:{value}});
const AsyncFunction=Object.getPrototypeOf(async()=>{}).constructor;
const run=(i:number,input:any={},data:any={},messages:any[]=[])=>{
 const req=(result:any)=>{const r:any={result};queueMicrotask(()=>r.onsuccess());return r};
 const db={open:()=>req({objectStoreNames:["messages"],close(){},transaction:()=>({objectStore:()=>({indexNames:[],getAll:()=>req(messages)})})})};
 const steps={sessions:step([{id:"s",contactId:"a"}]),contacts:step([{characterId:"a",id:"contact",nickname:"小海"}]),characters:step([{id:"a",name:"林波"}])};
 return new AsyncFunction("steps","input","indexedDB","window",BUILTIN_PHONE_WORKFLOWS[i].steps.at(-1)!.script)(steps,input,db,{localStorage:{getItem:()=>JSON.stringify(data)}});
};
test("MK135 有暱稱時按原名查",async()=>assert.match(await run(0,{query:"林波"}),/sid=s/));
test("MK136 依聯絡人名篩選訊息",async()=>assert.match(await run(1,{query:"小海"}),/sid=s/));
const msg={sessionId:"s",role:"user",content:"週五在門口",createdAt:"2024-03-01T00:00:00+08:00"};
test("MK137 舊會話已經刪除",async()=>assert.doesNotMatch(await run(2,{sessionId:"removed",target:"小海"},{},[msg]),/週五在門口/));
test("對照 已收回與工具內容隱藏",async()=>{
 const text=await run(2,{sessionId:"s"},{},[{...msg,isRetracted:true},{...msg,role:"tool"}]);assert.doesNotMatch(text,/週五在門口/);assert.match(text,/已撤回/);
});
test("MK138 false 文字開啟隱藏訊息",async()=>assert.doesNotMatch(await run(2,{sessionId:"s",includeSystem:"false"},{},[{...msg,role:"tool"}]),/週五在門口/));
const cal=(extra:any={})=>({plans:[{weekStart:"2024-02-26",ownerType:"user",ownerId:"self",items:[{id:"m",title:"會面",date:"2024-02-29",...extra}]}]});
test("對照 閏年與週日",async()=>{assert.match(await run(3,{date:"2024-03-03"},cal()),/會面/);assert.match(await run(3,{date:"2025-02-29"}),/沒有這個日期/)});
test("MK139 取消的行程仍顯示",async()=>assert.doesNotMatch(await run(3,{date:"2024-02-29"},cal({cancelled:{id:"x",at:"2024-02-28"}})),/會面/));
test("MK140 無效的日期尾碼",async()=>assert.match(await run(3,{date:"2024-02-290"}),/沒有這個日期/));
test("MK141 週日起算漏掉同週",async()=>assert.match(await run(3,{weekStart:"2024-03-03"},cal()),/會面|週一/));
test("MK142 總數與清單不同",async()=>assert.match(await run(3,{date:"2024-02-29"},cal({date:"2024-03-04"})),/total=0/));
const order=(timeline:any[])=>run(4,{}, {orders:[{id:"o",shippingTimeline:timeline}]});
test("對照 未來物流",async()=>assert.doesNotMatch(await order([{label:"簽收",timestamp:"2099-01-01"}]),/簽收/));
test("MK143 無效時間仍顯示物流",async()=>assert.doesNotMatch(await order([{label:"簽收",timestamp:"不明"}]),/簽收/));
test("MK144 最新物流",async()=>assert.match(await order([{label:"簽收",timestamp:"2024-03-01"},{label:"出貨",timestamp:"2024-02-29"}]),/簽收/));
async function mic(cancel=false){
 const starts:any[]=[];class Fake{start(){starts.push(this)}stop(){(this as any).onstop()}};
 const replace=(obj:any,key:string,value:any)=>{const old=Object.getOwnPropertyDescriptor(obj,key);Object.defineProperty(obj,key,{configurable:true,value});return ()=>old?Object.defineProperty(obj,key,old):delete obj[key]};
 const undo=[replace(globalThis,"MediaRecorder",Fake),replace(navigator,"mediaDevices",{getUserMedia:async()=>({getTracks:()=>[]})}),replace(window,"setTimeout",()=>1),replace(window,"clearTimeout",()=>{})];
 try{
 const p=[h.recordCustomAppSpeech({})];if(cancel)h.stopCustomAppRecording();else p.push(h.recordCustomAppSpeech({}));
 const done=Promise.allSettled(p);await new Promise(r=>setImmediate(r));for(const o of starts)o.stop();await done;return starts.length;
 }finally{for(const f of undo)f()}
}
test("MK145 等麥克風許可時連按",async()=>assert.equal(await mic(),1));
test("MK146 等麥克風許可時停止",async()=>assert.equal(await mic(true),0));
