import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as kv from "../../lib/kv-db";
import * as s from "../../lib/reality-bridge/storage";
import * as types from "../../lib/reality-bridge/types";
import {clipText} from "../../lib/clip-text";
const tick=()=>new Promise<void>(r=>setImmediate(r));
function unit(path:string,imports:any,extra="",globals:any={}){
 const js=ts.transpileModule(readFileSync(path,"utf8")+"\n"+extra,{fileName:path,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const out:any={};Function("exports","require",...Object.keys(globals),js)(out,(id:string)=>imports[id]??{},...Object.values(globals));return out;
}
const cfg={url:"https://example.invalid",key:"synthetic"};
const shortcut=(name:string,extra:any={})=>({name,id:name,shortcutName:name,resultMode:"none",enabled:true,deliveryMode:"push",parameterSchema:"{}",expiresInSeconds:120,description:"範例",createdAt:new Date().toISOString(),...extra});
const storage=(client:any)=>unit("lib/reality-bridge/storage.ts",{"../kv-db":kv,"../clip-text":{clipText},"./types":types,"../account-client":{loadActiveAccountId:()=>"account"},"../cloud-backup/storage-client":client,"../cloud-backup/config":{loadCloudBackupConfig:()=>cfg,isCloudBackupConfigured:()=>true}});

import {setupStoryMeet,CHAR} from "../memory/helpers/story-meet-setup";
import * as settings from "../../lib/settings-storage";
import * as chars from "../../lib/character-storage";
import * as chat from "../../lib/chat-storage";
import * as shared from "../../lib/push-bridge-shared";
import * as engine from "../../lib/chat-engine";
import * as adapter from "../../lib/llm-provider-adapter";
let sends:any[]=[],actions:any[]=[],on=true,screen=false,sub=true,hold:Promise<void>|undefined;
const offline=unit("lib/offline-shortcut-capability.ts",{"./internal-capability-storage":{getInternalCapability:()=>({enabled:true,mode:"auto"})},"./reality-bridge/storage":s,"./cloud-deploy-status":{getWeixinCloudDeployedAt:()=>0},"./personal-push-cloud":{isPersonalPushCloudActive:()=>true}});
const sync=unit("lib/push-bridge-sync.ts",{
 "./chat-engine":engine,"./llm-provider-adapter":adapter,"./settings-storage":settings,"./character-storage":chars,"./kv-db":kv,"./chat-storage":chat,"./push-bridge-shared":shared,"./offline-shortcut-capability":offline,
 "./push-client":{hasAccountPushSubscription:async()=>{await hold;return sub}},"./personal-push-cloud":{isPersonalPushCloudActive:()=>true,isPersonalScreenChatCloudReady:()=>true,personalPushFetch:async(_:any,opts:any)=>{sends.push(JSON.parse(opts.body));return Response.json({ok:true})}},
 "./self-hosting":{isSelfHostedModeEnabled:()=>false},"./reality-bridge/storage":{...s,bridgeConnection:()=>({ready:true,config:cfg}),loadBridgeSettings:()=>({enabled:on}),loadScreenChatSettings:()=>({enabled:screen,characterId:CHAR})}
},"export {runSync,buildScreenChatSnapshot,buildRuleSnapshot}");
const r=(extras:any={})=>({id:"r",name:"記錄",enabled:true,matchType:"*",actions:{chat:{characterId:CHAR,role:"user",requestReply:true}},process:{mode:"ai",prompt:"只記 {type} 的 {payload}"},...extras});
test.before(async()=>{
 await settings.ensureSettingsStorageHydrated();await setupStoryMeet([]);globalThis.fetch=async()=>Response.json({ok:true});kv.kvSet("bridge_daily_cap_lifted_v1","done");
 const book=settings.loadWorldBooks()[0],e=book.entries[0];
 settings.saveWorldBooks([{...book,entries:[...book.entries,{...e,uid:7,key:"琥珀山洞",constant:false,content:"海鳥會敲門"},{...e,uid:8,content:"神祕的回信",hiddenFromChar:true}]}] as any);
});
test.beforeEach(()=>{sends=[];kv.kvRemove("push_bridge_sync_hash_v1");s.saveBridgeRules([r()]);on=true;screen=false;sub=true;s.saveBridgeShortcutActions([])});
const payload=async()=>{const snapshot=await sync.buildRuleSnapshot(r());if(!snapshot)throw Error("沒有生成快照");return snapshot};
const fill=(body:any,what:string)=>shared.substituteSentinelInRequestBody(JSON.stringify(body),what);
test("RB31 含 payload 加工送兩次",async()=>assert.equal(fill((await payload()).processRequest.body,"三十元").split("三十元").length-1,1));
test("RB32 星號規則保留實際類型",async()=>assert.match(fill((await payload()).processRequest.body,"三十元"),/消費/));
test("RB33 事發時才有的世界書關鍵字",async()=>{
 const body=fill((await payload()).replyRequest.body,"琥珀山洞");assert.match(body,/琥珀山洞/);assert.match(body,/海鳥會敲門/)
});
test("RB34 關閉全部後移除速聊",async()=>{
 on=false;screen=true;s.saveBridgeRules([]);await sync.runSync();if(!sends[0]?.snapshots.length)throw Error("初次同步失敗");
 screen=false;await sync.runSync();assert.ok(sends.slice(1).some(x=>x.deleteRuleIds.includes("screen-chat")))
});
test("RB35 無推送訂閱的速聊關閉",async()=>{
 screen=true;sub=false;await sync.runSync();if(!sends[0]?.snapshots.length)throw Error("初次同步失敗");
 screen=false;await sync.runSync();assert.ok(sends.slice(1).some(x=>x.deleteRuleIds.includes("screen-chat")))
});
test("RB36 刪掉聯動的雲端快照",async()=>{
 await sync.runSync();s.saveBridgeRules([]);await sync.runSync();assert.ok(sends[1].deleteRuleIds.includes("r"))
});
test("RB37 關接收後舊規則仍在",async()=>{await sync.runSync();on=false;await sync.runSync();assert.equal(sends.at(-1).rules.length,0)});
test("RB38 自己的話不用生成",async()=>{
 s.saveBridgeRules([r({actions:{chat:{characterId:CHAR,role:"user",historyRole:"assistant",requestReply:true}}})]);await sync.runSync();assert.equal(sends[0].snapshots.length,0)
});
test("RB39 兩次快速改設定",async()=>{
 let done!:()=>void;hold=new Promise<void>(r=>done=r);const first=sync.runSync();on=false;await sync.runSync();done();await first;hold=undefined;assert.equal(sends.at(-1).rules.length,0);
});
test("RB40 離線動作上限",()=>{s.saveBridgeShortcutActions(Array.from({length:21},(_,i)=>shortcut("第"+i)));assert.equal(offline.listOfflineShortcutActions().length,21)});
test("RB41 必填參數漏第九個",()=>{
 const names=Array.from({length:9},(_,i)=>"field"+i);
 s.saveBridgeShortcutActions([shortcut("行程",{parameterSchema:JSON.stringify({type:"object",properties:Object.fromEntries(names.map(x=>[x,{type:"string"}])),required:names})})]);
 const m:any[]=[];offline.maybeAppendShortcutCapability(m,{continuationAvailable:true});assert.match(m[0].content,/field8/)
});
test("RB42 離線工具描述截掉條件",()=>{
 s.saveBridgeShortcutActions([shortcut("工作",{description:"字".repeat(40)+"僅限假日"})]);const m:any[]=[];offline.maybeAppendShortcutCapability(m,{continuationAvailable:true});assert.match(m[0].content,/僅限假日/)
});
test("對照 真實聊天組裝器與雲端快照",async()=>{
 screen=true;const session=chat.createOrGetSession(CHAR);const msg=chat.pushChatMessage({sessionId:session.id,role:"user",content:"已收回的代碼"});
 chat.retractChatMessage(msg.id);chat.pushChatMessage({sessionId:session.id,role:"user",content:"琥珀山洞"});const snaps=[await payload(),await sync.buildScreenChatSnapshot()];
 for(const p of snaps){const text=JSON.stringify(p.replyRequest.body);for(const word of ["摸耳朵","守燈人左手戴銀環","小禾和阿澈隔著兩個世界","海鳥會敲門"])assert.ok(text.includes(word),word);assert.doesNotMatch(text,/已收回的代碼|神祕的回信/)}
});
test("對照 停用和刪除不同，停用但保留編號會發出移除",async()=>{
 await sync.runSync();s.saveBridgeRules([r({enabled:false})]);await sync.runSync();assert.ok(sends[1].deleteRuleIds.includes("r"));
});
test("RB43 只加工寫記憶，沒開回話",async()=>{
 s.saveBridgeRules([r({actions:{memory:{type:"core",characterId:CHAR}}})]);await sync.runSync();assert.ok(sends[0].snapshots.some((x:any)=>x.payload?.processRequest))
});
test("RB44 回傳有遺漏仍設成已同步",async()=>{
 const path="lib/push-bridge-sync.ts";let count=0;
 const partial=unit(path,{"./kv-db":kv,"./chat-storage":chat,"./chat-engine":engine,"./llm-provider-adapter":adapter,"./settings-storage":settings,"./character-storage":chars,"./push-bridge-shared":shared,"./offline-shortcut-capability":offline,
 "./push-client":{hasAccountPushSubscription:async()=>true},"./personal-push-cloud":{isPersonalPushCloudActive:()=>true,isPersonalScreenChatCloudReady:()=>true,personalPushFetch:async(_:any,opts:any)=>{count=JSON.parse(opts.body).snapshots.length;return Response.json({ok:true,saved:0})}},
 "./self-hosting":{isSelfHostedModeEnabled:()=>false},"./reality-bridge/storage":{...s,bridgeConnection:()=>({ready:true,config:cfg})}
 },"export {runSync}");
 await partial.runSync();if(!count)throw Error("無測試快照");assert.ok(!kv.kvGet("push_bridge_sync_hash_v1"))
});
