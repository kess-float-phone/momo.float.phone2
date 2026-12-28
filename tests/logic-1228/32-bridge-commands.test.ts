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

import * as email from "../../lib/shortcut-email";
function api(replies:(...args:any[])=>any,on=false){
 let time=Date.parse("2026-12-31T15:59:59Z"),i=0;class Clock extends Date {static now(){return time}}
 return unit("lib/shortcut-command-client.ts",{"./bg-timer":{bgDelay:async(ms:number)=>{time+=ms;if(++i>6)throw Error("超過六次")}},
 "./personal-push-cloud":{isPersonalPushCloudActive:()=>on,personalPushFetch:async()=>replies("personal")}},"",{Date:Clock,fetch:async()=>replies("site")})
}
const until="2026-12-31T16:00:00Z";
for(const [k,status] of [["RB89","pending"],["RB90","claimed"]])test(k+" 等到過期 "+status,async()=>{
 const result=await api(()=>Response.json({command:{status}})).waitForShortcutCommand("cmd",until);assert.equal(result.status,"expired")
});
test("RB91 無效時間反覆重試",async()=>{let n=0;await api(()=>{n++;return new Response("",{status:503})}).waitForShortcutCommand("cmd","bad").catch(()=>null);assert.ok(n<6)});
test("RB92 兩邊都離線",async()=>{await assert.rejects(api(()=>{throw Error("離線")},true).loadRecentShortcutCommands())});
test("RB93 無效成功回應",async()=>{await assert.rejects(api(()=>new Response("")).createShortcutCommand(shortcut("a"),{}))});
test("RB94 雙來源同單號",async()=>{const list=await api(()=>Response.json({commands:[{id:"a",createdAt:until}]}),true).loadRecentShortcutCommands();assert.equal(list.length,1)});
test("RB95 媒體清理失敗重試",async()=>{
 let calls=0;const m=unit("lib/shortcut-command-media-client.ts",{},"",{fetch:async()=>{calls++;throw Error("離線")}});
 m.registerShortcutCommandMediaCleanup("a","https://example.invalid/image");m.cleanupShortcutCommandMedia("a");await tick();m.cleanupShortcutCommandMedia("a");assert.equal(calls,2)
});
test("RB96 視窗重開同筆命令路徑",async()=>{const lines:string[]=[];const cb=(line:string)=>{lines.push(line);return Response.json({ok:true,delivered:true,command:{id:"a",status:"succeeded"}})};
 await api(cb,true).createShortcutCommand(shortcut("A"),{});await api(cb,true).waitForShortcutCommand("a",until);assert.deepEqual(lines,["personal","personal"])
});
test("RB97 郵件地址過長後截斷",()=>{
 const address="a".repeat(64)+"@"+"a".repeat(62)+"."+"b".repeat(62)+"."+"c".repeat(60)+".test";assert.ok(!email.isValidShortcutEmailAddress(address)||email.normalizeShortcutEmailAddress(address)===address)
});
test("RB98 開通就緒過期時間倒退",()=>{const now=Date.now;try{Date.now=()=>now()+86400000;s.saveShortcutEmailReady(true)}finally{Date.now=now}assert.equal(s.loadShortcutEmailReady(),false)});
test("對照 相同時間排序、單一路徑離線、限筆、暫時失敗重試、永久失敗",async()=>{
 const list=await api((line:string)=>{if(line==="personal")throw Error("離線");return Response.json({commands:[{id:"a",createdAt:until},{id:"b",createdAt:until}]})},true).loadRecentShortcutCommands(1);
 assert.deepEqual(list.map((x:any)=>x.id),["a"]);let hits=0;const out=await api(()=>++hits===1?new Response("",{status:503}):Response.json({command:{status:"succeeded"}})).waitForShortcutCommand("a",until);assert.equal(out.status,"succeeded");assert.equal(hits,2);
 await assert.rejects(api(()=>Response.json({error:"bad"},{status:400})).waitForShortcutCommand("a",until),/bad/)
});
test("對照 續聊結束和移交只處理一次",async()=>{
 for(const release of [true,false]){
 const requests:string[]=[],removed:string[]=[];
 const m=unit("lib/shortcut-continuation-client.ts",{
 "./self-hosting":{isSelfHostedModeEnabled:()=>false},"./push-client":{hasAccountPushSubscription:async()=>true},"./push-cloud-cap":{cloudGenerationLimits:()=>({})},
 "./personal-push-cloud":{pushJobsFetch:async(x:any)=>{requests.push(x.method);return Response.json({ok:true})}},
 "./push-bailout-client":{startBailoutHeartbeat:()=>()=>{}},"./llm-provider-adapter":{stripPromptCacheControl:(x:any)=>x},
 "./shortcut-command-media-client":{cleanupShortcutCommandMedia:(id:string)=>removed.push(id)}
 });
 const h=await m.armShortcutContinuation({commandId:"test",resultMode:"image",request:{body:{}}});
 if(release)h.release();h.settle();h.release();assert.deepEqual(requests,["POST",release?"PATCH":"DELETE"]);assert.equal(removed.length,release?0:1)
 }
});
