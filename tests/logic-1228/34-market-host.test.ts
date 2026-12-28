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
import * as limits from "../../lib/app-call-limiter";
import {createAppReplyChainGuard} from "../../lib/custom-app-reply-chain";
const a=app("test",{permissions:["tasks.schedule","wallet.pay","chat.tools","notifications.write","app.data.write","memory.write"]});
const b=app("other");
const taskKey="ai_phone_custom_app_tasks_v1";
const fixed=(balance=10)=>w.saveWalletState({...w.loadWalletState(),balance,transactions:[]});
const action={type:"notification",title:"今天",body:"現在"};
const zero=()=>{for(const k of ["tasks","notifications","badges"])kv.kvRemove("ai_phone_custom_app_"+k+"_v1");s.saveInstalledCustomApps([a,b]);fixed()};
test.beforeEach(zero);
const add=(id:string,extra:any={})=>h.scheduleCustomAppTask(a,{id,action,runAt:"2024-02-29T12:00:00Z",...extra});
const items=()=>h.loadCustomAppTasks(a.id);
const cal=(id:string,more:any={})=>({ownerType:"user",ownerId:id,date:"2024-02-29",id:"x",start:"9:00",end:"10:00",title:"  出遊  ",...more});
const write=(d:any)=>h.writeCustomAppCalendar(d).plan as any;
const read=(d:any)=>h.readCustomAppCalendar(d).plan as any;
const pay=(amount:any,opts:any={})=>h.payCustomAppWallet(a,{amount,...opts});

test("對照 AP1–3 日期、反向、等時、週日、跨年、跨午夜與空白",()=>{
 assert.equal(write(cal("ok")).items[0].title,"出遊");
 for(const patch of [{title:"　"},{date:"2025-02-29"},{end:"08:00"},{end:"09:00"},{start:"23:59",end:"00:01"}])assert.throws(()=>write(cal("ko",patch)));
 assert.equal(h.readCustomAppCalendar(cal("ok",{weekStart:"2025-99-99"})).weekStart,"2024-02-26");
 assert.equal(h.readCustomAppCalendar(cal("ok",{date:"2023-12-31"})).weekStart,"2023-12-25");assert.equal(h.readCustomAppCalendar(cal("ok",{date:"2024-01-01"})).weekStart,"2024-01-01");
});
test("MK71 必填日期空白",()=>assert.throws(()=>write(cal("d",{date:" "}))));
test("MK72 非週一週索引",()=>{write(cal("x",{weekStart:"2024-02-28"}));assert.equal(read(cal("x"))?.items.length,1)});
test("MK73 巢狀 item 的週索引",()=>{const row=cal("nested");write({ownerId:row.ownerId,item:row});assert.equal(read(row)?.items.length,1)});
test("MK74 非陣列 items 清整週",()=>{const row=cal("wipe");write(row);try{write({...row,operation:"replace",items:{}})}catch{}assert.equal(read(row)?.items.length,1)});
test("MK75 跨週移動留兩筆",()=>{const row=cal("move");write(row);write({...row,date:"2024-03-04"});assert.equal(read(row)?.items.length??0,0)});
test("MK76 重複編號",()=>{const row=cal("repeat");const r=write({...row,operation:"replace",items:[row,row]});assert.equal(r.items.length,1)});
test("MK77 明示 user 卻被角色覆蓋",()=>assert.equal(h.readCustomAppCalendar(cal("owner",{characterId:"c"})).ownerType,"user"));
test("MK78 無效週起始日替換舊週",()=>{const row=cal("week");write(row);try{write({...row,weekStart:"2025-02-29",operation:"replace",items:[]})}catch{}assert.equal(read(row).items.length,1)});
test("對照 空金額、負數、0、餘額不足不扣，逗號、半分與剛好用完",()=>{
 for(const x of [" ","-5",0,11])assert.equal(pay(x).ok,false);assert.equal(w.loadWalletState().balance,10);
 fixed(2000);assert.ok(pay("1,000.005").ok);assert.equal(w.loadWalletState().balance,999.99);assert.ok(pay(999.99).ok);assert.equal(w.loadWalletState().balance,0);
});
for(const [k,x] of [["MK79","1,2"],["MK80","1\n2"],["MK81","1元2"]])test(k+" 付款應擋錯格式",()=>{fixed(100);assert.equal(pay(x).ok,false)});
test("MK82 全形金額",()=>assert.ok(pay("５").ok));
test("MK83 重送訂單",()=>{pay(3,{orderId:"id"});pay(3,{orderId:"id"});assert.equal(w.loadWalletState().balance,7)});
test("MK84 未指定帳戶",()=>{
 fixed(10);const cfg=w.loadWalletState();assert.ok(cfg.defaultCardId);if(h.getWalletSnapshot().defaultAccountId!==w.WALLET_BALANCE_ACCOUNT_ID){pay(2);assert.equal(w.loadWalletState().balance,10)}
});
test("MK85 排程扣款失敗仍顯示完成",async()=>{
 add("bill",{action:{type:"wallet.pay",amount:11}});await h.runDueCustomAppTasks();assert.equal(items()[0].status,"failed");
});
test("MK86 排程扣款失敗跑成功通知",async()=>{
 add("bill",{action:{type:"wallet.pay",amount:11},onSuccess:{...action,title:"已付款"},onFailure:{...action,title:"未付款"}});await h.runDueCustomAppTasks();
 assert.equal(h.loadCustomAppNotifications()[0]?.title,"未付款");
});
test("MK87 更新不存在紀錄被視為成功",async()=>{
 add("db",{action:{type:"db.update",collection:"work",id:"absent",patch:{title:"新"}}});await h.runDueCustomAppTasks();assert.equal(items()[0].status,"failed");
});
test("MK88 工作有 500 個再加一個",()=>{
 const base=add("base");kv.kvSet(taskKey,JSON.stringify(Array.from({length:500},(_,i)=>({...base,id:String(i)}))));assert.equal(items().length,500);
 const t=add("new");assert.ok(items().some(x=>x.id===t.id));
});
test("MK89 完成任務塞滿仍無法加新工作",()=>{
 const base=add("base");kv.kvSet(taskKey,JSON.stringify(Array.from({length:500},(_,i)=>({...base,status:"done",id:String(i)}))));
 const t=add("new");assert.ok(items().some(x=>x.id===t.id));
});
test("MK90 取消後改同編號到明年",async()=>{
 add("later");add("first");const seen:string[]=[];
 await h.runDueCustomAppTasks(t=>{seen.push(t);if(seen.length===1){assert.ok(h.cancelCustomAppTask(a.id,"later"));add("later",{runAt:"2099-01-01T00:00:00Z"})}});
 assert.equal(items().find(x=>x.id==="later")?.status,"pending");
});
test("MK91 執行中同編號重新排程",async()=>{
 add("first");await h.runDueCustomAppTasks(()=>{add("first",{runAt:"2099-01-01T00:00:00Z"})});assert.equal(items()[0]?.status,"pending");
});
test("MK92 執行一半卸載並刪資料",async()=>{
 add("old",{actions:undefined,action:[action,{type:"wallet.pay",amount:4}]});await h.runDueCustomAppTasks(()=>s.uninstallCustomApp(a.id,{deleteData:true}));assert.equal(w.loadWalletState().balance,10);
});
test("MK93 卸載清資料再裝同編號",async()=>{
 add("old",{action:{type:"wallet.pay",amount:4}});s.uninstallCustomApp(a.id,{deleteData:true});s.installCustomApp(a);await h.runDueCustomAppTasks();assert.equal(w.loadWalletState().balance,10);
});
test("MK94 無效時間立即執行",async()=>{add("bad",{runAt:"不是時間"});assert.equal(await h.runDueCustomAppTasks(),0)});
test("MK95 超過一個月提前執行",()=>{const t=Date.now();assert.ok(Date.parse(add("month",{delayMs:31*86400000}).runAt)>=t+31*86400000)});
test("MK96 使用排程時傳的編號取消",()=>{add("ABC");assert.ok(h.cancelCustomAppTask(a.id,"ABC"))});
test("MK97 通知標已讀回傳其他 App 資料",()=>{
 h.createCustomAppNotification(b,{title:"另一家的資料"});h.createCustomAppNotification(a,{title:"測試"});assert.ok(h.markCustomAppNotificationsRead(a.id).every(n=>n.appId===a.id));
});
test("MK98 空白編號會標整批",()=>{
 h.createCustomAppNotification(a,{id:"one"});h.createCustomAppNotification(a,{id:"two"});h.markCustomAppNotificationsRead(a.id,"");assert.ok(h.loadCustomAppNotifications(a.id).every(x=>!x.readAt));
});
test("MK99 卸載清資料仍有通知",()=>{
 h.createCustomAppNotification(a,{title:"通知"});s.uninstallCustomApp(a.id,{deleteData:true});assert.equal(h.loadCustomAppNotifications(a.id).length,0);
});
test("MK100 卸載清資料仍有紅點",()=>{
 h.createCustomAppNotification(a,{title:"通知"});s.uninstallCustomApp(a.id,{deleteData:true});assert.equal(h.getCustomAppBadge(a.id),0);
});
test("對照 同時補跑只做一次，關閉時進行中不重扣，未到期與取消不執行",async()=>{
 add("bad",{action:{type:"wallet.pay",amount:3}});kv.kvSet(taskKey,JSON.stringify([{...items()[0],status:"running",progress:{list:"action",next:0,started:true}}]));
 add("now",{action:{type:"wallet.pay",amount:2}});add("later",{runAt:"2099-01-01T00:00:00Z"});add("no");h.cancelCustomAppTask(a.id,"no");
 await Promise.all([h.runDueCustomAppTasks(),h.runDueCustomAppTasks()]);assert.equal(w.loadWalletState().balance,8);
});
test("對照 呼叫上限、失敗釋放、時間窗與背景循環",async()=>{
 let t=1000;const rule=limits.CUSTOM_APP_AI_LIMIT,l=limits.createCallLimiter(rule,()=>t);
 const a=l.tryAcquire("key"),b=l.tryAcquire("key");assert.deepEqual(l.tryAcquire("key"),{ok:false,reason:"busy"});if(a.ok)a.release();if(b.ok)b.release();
 for(let i=2;i<30;i++)await assert.rejects(limits.runWithCallLimit(l,rule,"key",async()=>{throw Error("fail")}));
 t+=599999;assert.deepEqual(l.tryAcquire("key"),{ok:false,reason:"rate"});t++;assert.ok(l.tryAcquire("key").ok);
 const g=createAppReplyChainGuard(),m={sessionId:"c",role:"assistant"};g.markAppRequested("c",0);assert.ok(!g.shouldDispatch(m,599999));assert.ok(g.shouldDispatch(m,600000));g.markAppRequested("c",t);assert.ok(!g.shouldDispatch({...m,role:"user",origin:"custom_app"},t));assert.ok(g.shouldDispatch({...m,role:"user"},t));assert.ok(g.shouldDispatch(m,t));
});
