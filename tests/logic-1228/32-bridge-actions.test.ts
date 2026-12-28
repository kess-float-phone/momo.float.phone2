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

import * as calendar from "../../lib/calendar-utils";
import * as dateStore from "../../lib/calendar-storage";
import * as bridgeText from "../../lib/reality-bridge/text";
const it=(id="evt")=>({id,type:"start",payload:"散步"+id,createdAt:"2024-02-29T15:58:00Z"});
const rule=(actions:any,extra:any={})=>({id:"r",enabled:true,matchType:"start",name:"行程",process:{mode:"raw"},actions,...extra});
function fixture(actions:any,now:string,extra:any={}){
 const plans:any[]=[],cmd:any[]=[];class Clock extends Date {constructor(d?:any){super(d??now)}static now(){return Date.parse(now)}}
 const mod=unit("lib/reality-bridge/engine.ts",{
 "./storage":{...s,loadBridgeRules:()=>[rule(actions,extra)],loadBridgeShortcutActions:()=>[shortcut("A",{deliveryMode:"email"})],bridgeConnection:()=>({ready:false})},
 "./types":types,"./text":bridgeText,"../memory-storage":{saveMemoryEntry:async()=>false},"../shortcut-command-client":{createShortcutCommand:async(a:any)=>{cmd.push(a);return {delivered:true}}},
 "../calendar-utils":calendar,"../calendar-storage":{upsertCalendarScheduleItem:(...args:any[])=>{plans.push(args);return (dateStore.upsertCalendarScheduleItem as any)(...args)}}
 },"",{Date:Clock});return {mod,plans,cmd}
}
test.beforeEach(()=>s.saveBridgeSettings({enabled:true,broadcastToApps:false,pollSeconds:20}));
for(const [k,at,direction] of [["RB45","2026-12-31T23:59:22+08:00","future"],["RB46","2024-03-01T00:00:55+08:00","past"]])test(k+" 午夜 "+direction,async()=>{
 const {mod,plans}=fixture({calendar:{direction,durationMinutes:15}},at);const r=await mod.processBridgeItem(it(k));const plan=plans[0][3];
 assert.ok(calendar.isCalendarTimeRangeAllowed(plan.startTime,plan.endTime)||!r.actions.includes("寫入日曆"),JSON.stringify([plan,r]))
});
test("RB47 延遲補同步的日期",async()=>{
 const {mod,plans}=fixture({calendar:{direction:"past",durationMinutes:15}},"2024-03-04T09:00:00+08:00");
 await mod.applyServerBridgeEntry({item:it(),ruleId:"r",ranAt:it().createdAt,executed:true});assert.equal(plans[0][3].date,"2024-02-29")
});
test("RB48 記憶庫回 false",async()=>{
 const {mod}=fixture({memory:{characterId:"a",type:"core"}},it().createdAt);
 assert.ok(!(await mod.processBridgeItem(it())).actions.includes("寫入記憶"))
});
test("RB49 改成郵件後自動聯動",async()=>{
 const {mod,cmd}=fixture({shortcut:{actionId:"A"}},it().createdAt);await mod.processBridgeItem(it());assert.equal(cmd.length,0)
});
test("RB50 刪除快捷動作後",async()=>{
 const {mod}=fixture({shortcut:{actionId:"不存在"}},it().createdAt);const r=await mod.processBridgeItem(it());assert.ok(r.error||r.actions.length)
});
test("RB51 失聯未回傳",async()=>{
 const {mod}=fixture({outbox:{type:"out"}},it().createdAt);const r=await mod.processBridgeItem(it());assert.ok(r.error||r.actions.length)
});
test("對照 週日與週一、閏日、冷卻界線、跨到另一天",async()=>{
 const stamp="2024-02-29T05:00:00Z",t=Date.parse(stamp);
 assert.equal(calendar.getWeekStartIso(new Date("2024-03-03T23:59:00+08:00")),"2024-02-26");
 assert.equal(calendar.getWeekStartIso(new Date("2024-03-04T00:00:00+08:00")),"2024-03-04");
 for(const gap of [299999,300000,300001]){
 kv.kvSet("ai_phone_reality_bridge_rule_runs_v1",JSON.stringify({r:new Date(t-gap).toISOString()}));
 const {mod,plans}=fixture({calendar:{durationMinutes:30,direction:"past"}},stamp,{cooldownMinutes:5});await mod.processBridgeItem(it());assert.equal(plans.length,gap<300000?0:1);
 if(plans.length)assert.deepEqual([plans[0][2],plans[0][3].date,plans[0][3].startTime],["2024-02-26","2024-02-29","12:30"])
 }
});
const all="檢視全部手機資料";
const info=(key:string)=>({id:key,key,name:"讀"+key,description:"測試",createdAt:it().createdAt});
const runTool=(client:any,cmd:any[]=[])=>{
 const store=storage(client);const root=unit("lib/tool-executor.ts",{
 "./reality-bridge/storage":store,"./internal-capability-storage":{getInternalCapability:()=>({enabled:true,mode:"auto"})},
 "./shortcut-command-client":{createShortcutCommand:async(a:any)=>{cmd.push(a);return {command:{id:"demo"},delivered:true}}}
 },"export {executeRealityBridgeTool}");return (name=all)=>root.executeRealityBridgeTool({name,args:{}})
};
const files=(...keys:string[])=>({listObjects:async()=>keys.map(k=>({name:k+".json",updatedAt:new Date().toISOString()})),getObject:async(_:any,k:string)=>new Blob([k])});
test("RB52 刪除後全部查詢",async()=>{
 s.saveBridgeDataItems([info("steps"),info("health")]);s.saveBridgeDataItems([info("steps")]);
 const result=await runTool(files("steps","health"))();assert.match(result.data,/steps/);assert.doesNotMatch(result.data,/health/)
});
test("RB53 所有快照讀取失敗",async()=>{
 s.saveBridgeDataItems([info("steps")]);const result=await runTool({...files("steps"),getObject:async()=>{throw Error("offline")}})();
 assert.equal(result.success,false)
});
test("RB54 全部只回 12",async()=>{
 const keys=Array.from({length:13},(_,i)=>"steps"+i);s.saveBridgeDataItems(keys.map(info));const result=await runTool(files(...keys))();assert.match(result.data,/steps12|只顯示|部分/)
});
test("RB55 同名查詢卻執行動作",async()=>{
 const cmd:any[]=[];s.saveBridgeShortcutActions([shortcut("讀steps")]);s.saveBridgeDataItems([info("steps")]);const result=await runTool(files("steps"),cmd)("讀steps");
 assert.equal(cmd.length,0,result.data)
});
test("RB56 快照被切破",async()=>{const x=await storage({listObjects:async()=>[],getObject:async()=>new Blob(["字".repeat(3999)+"😃"])}).readBridgeStateSnapshot(cfg,"note");assert.ok(x.text.isWellFormed())});
test("RB57 內容比更新時間早",async()=>{let v=1;const x=await storage({getObject:async()=>new Blob([String(v++)]),listObjects:async()=>[{name:"note.json",updatedAt:"v"+v}]}).readBridgeStateSnapshot(cfg,"note");assert.ok(!x.updatedAt||x.updatedAt==="v"+x.text)});
test("RB58 壞檔被領走",async()=>{let removed=false;const items=await storage({...files("bad"),getObject:async()=>new Blob(["{"]),claimObject:async()=>removed=true}).pullBridgeInbox(cfg);assert.ok(!removed||items.length===1)});
test("RB59 壞佇列被覆寫",async()=>{
 let current="{",written=0;const store=storage({getObject:async()=>new Blob([current]),putObject:async(_:any,_k:any,v:any)=>{written++;current=v}});
 await store.appendBridgeOutbox(cfg,{type:"t",payload:"測試",source:"rule"}).catch(()=>null);assert.equal(written,0)
});
test("RB60 離線和沒有待發無法分辨",async()=>{await assert.rejects(storage({getObject:async()=>{throw Error("斷線")}}).readBridgeOutbox(cfg))});
test("RB61 寫入第 51 則",async()=>{
 let data=JSON.stringify(Array.from({length:50},(_,i)=>({id:String(i)})));const store=storage({getObject:async()=>new Blob([data]),putObject:async(_:any,_p:any,d:string)=>{data=d}});
 await store.appendBridgeOutbox(cfg,{type:"note",payload:"文",source:"manual"}).catch(()=>null);assert.ok(JSON.parse(data).some((row:any)=>row.id==="0"))
});
test("對照 同頁同時寫入序列化、兩份執行器只認領一回",async()=>{
 let data="[]",taken=false;const m={...files("same"),getObject:async(_:any,k:string)=>new Blob([k.includes("outbox")?data:JSON.stringify(it())]),putObject:async(_:any,_p:any,d:string)=>{await tick();data=d},claimObject:async()=>{if(taken)return false;taken=true;return true}};
 const one=storage(m),two=storage(m);await Promise.all(["A","B"].map(payload=>one.appendBridgeOutbox(cfg,{type:"note",payload,source:"manual"})));assert.equal(JSON.parse(data).length,2);
 assert.equal((await Promise.all([one.pullBridgeInbox(cfg),two.pullBridgeInbox(cfg)])).flat().length,1)
});
test("RB62 背景手動重疊",async()=>{
 let finish!:()=>void;const p=new Promise<void>(r=>finish=r);
 const mod=unit("components/reality-bridge-scheduler.tsx",{"@/lib/kv-db":{hydrateKvDb:async()=>p},"@/lib/auto-api-pause":{isAutoApiPaused:()=>false},
 "@/lib/reality-bridge/storage":{loadBridgeSettings:()=>({enabled:true}),bridgeConnection:()=>({ready:true}),pullBridgeInbox:async()=>[it()],takeBridgeWaiting:()=>null},"@/lib/reality-bridge/engine":{processBridgeItem:async()=>{}}},"export {pollOnce}");
 const busy=mod.pollOnce();const next=mod.pollRealityBridgeNow();finish();assert.equal(await busy,1);assert.equal(await next,1)
});
test("RB63 同步失敗回零",async()=>{
 const mod=unit("components/reality-bridge-scheduler.tsx",{"@/lib/kv-db":{hydrateKvDb:async()=>{}},"@/lib/auto-api-pause":{isAutoApiPaused:()=>false},
 "@/lib/reality-bridge/storage":{loadBridgeSettings:()=>({enabled:true}),bridgeConnection:()=>({ready:true}),pullBridgeInbox:async()=>{throw Error("斷線")},takeBridgeWaiting:()=>null}});
 await assert.rejects(mod.pollRealityBridgeNow())
});
test("RB64 只有補跑沒有畫面通知",async()=>{
 let waiting:any={item:it(),ruleIds:["r"]},updated=0;const mod=unit("components/reality-bridge-scheduler.tsx",{"@/lib/kv-db":{hydrateKvDb:async()=>{}},"@/lib/auto-api-pause":{isAutoApiPaused:()=>false},
 "@/lib/reality-bridge/storage":{loadBridgeSettings:()=>({enabled:true}),bridgeConnection:()=>({ready:true}),pullBridgeInbox:async()=>[],takeBridgeWaiting:()=>{const x=waiting;waiting=null;return x}},"@/lib/reality-bridge/engine":{processBridgeItem:async()=>{}}});
 const on=()=>updated++;window.addEventListener(mod.REALITY_BRIDGE_FEED_UPDATED_EVENT,on);await mod.pollRealityBridgeNow();window.removeEventListener(mod.REALITY_BRIDGE_FEED_UPDATED_EVENT,on);assert.equal(updated,1)
});
