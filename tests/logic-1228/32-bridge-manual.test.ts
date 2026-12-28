import "../memory/helpers/env";
import {newChar,setModel} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../../lib/reality-bridge/storage";
import {applyServerBridgeEntry as replay,processBridgeItem as send} from "../../lib/reality-bridge/engine";
import {loadOwnerCalendarPlans} from "../../lib/calendar-storage";
import {loadMemoryEntries} from "../../lib/memory-storage";
import {loadCharacters,saveCharacters} from "../../lib/character-storage";
import {loadChatMessages,loadChatSessions,retractChatMessage} from "../../lib/chat-storage";
import {loadCustomAppTimelineEntries} from "../../lib/custom-app-storage";
import {loadNativeTimeline} from "../../lib/short-term-assembler";
import {setAutoApiPaused} from "../../lib/auto-api-pause";
import {fillBridgeTemplate} from "../../lib/reality-bridge/text";
let n=0;
const item=(payload="交易資料樣本",type="消費")=>({id:"i"+(++n),payload,type,createdAt:new Date().toISOString()});
const rule=(actions:any,process:any={mode:"raw"},patch:any={})=>({name:"處理",id:"r"+(++n),matchType:"消費",enabled:true,process,actions,createdAt:new Date().toISOString(),...patch});
const msgs=(id:string)=>loadChatMessages(loadChatSessions().find(x=>x.contactId===id)!.id);
const chats=(characterId:string)=>({characterId,role:"user",requestReply:false});
const mem=(characterId:string)=>({characterId,type:"long_term"});
const ai={mode:"ai",prompt:"只留數字 {payload}"};
const allow=(broadcastToApps=true)=>s.saveBridgeSettings({enabled:true,broadcastToApps,pollSeconds:20});
let seen:any[]=[];
window.addEventListener("reality-bridge-data",(e:any)=>seen.push(e.detail));
test.beforeEach(()=>{seen=[];s.clearBridgeFeed();setAutoApiPaused(false);allow(false);setModel(()=>"20")});
for(const [k,process] of [["RB01",{mode:"ai",prompt:""}],["RB02",{mode:"template",template:""}],["RB03",{mode:"template",template:" \n "}]])test(k+" 空白加工",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({memory:mem(id)},process)]);const r=await send(item());assert.ok(r.error&&!r.actions.includes("寫入記憶"),JSON.stringify([r,await loadMemoryEntries(id)]))
});
test("RB04 加工前原文不進短期記憶",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({timeline:{characterId:id}},ai)]);const r=await send(item());
 assert.equal(r.processed,"20");assert.doesNotMatch(JSON.stringify(loadCustomAppTimelineEntries(id)),/交易資料樣本/)
});
test("RB05 AI 失敗後立即重試",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({chat:chats(id)},ai,{cooldownMinutes:5})]);setModel(()=>"  ");assert.ok((await send(item())).error);setModel(()=>"成功");
 const r=await send(item());assert.ok(r.actions.includes("寫入聊天"),JSON.stringify(r))
});
test("RB06 暫停中的角色自述",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({chat:{...chats(id),historyRole:"assistant",requestReply:true}})]);
 setAutoApiPaused(true);await send(item(),{auto:true});s.takeBridgeWaiting();assert.equal(msgs(id).length,1)
});
test("RB07 暫停再恢復今日收到",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({chat:chats(id)},ai)]);setAutoApiPaused(true);const event=item();await send(event,{auto:true});const next=s.takeBridgeWaiting()!;
 setAutoApiPaused(false);await send(next.item,{auto:true,only:next.ruleIds});assert.equal(s.loadBridgeFeed().length,1);
});
test("RB08 暫停後同名規則改角色",async()=>{
 const {id}=newChar(),a=loadCharacters()[0],b=newChar();saveCharacters([a,...loadCharacters()]);
 const r=rule({chat:chats(id)},ai);s.saveBridgeRules([r]);setAutoApiPaused(true);const event=item();await send(event,{auto:true});
 s.saveBridgeRules([{...r,actions:{chat:chats(b.id)}}]);const next=s.takeBridgeWaiting()!;setAutoApiPaused(false);await send(next.item,{auto:true,only:next.ruleIds});
 assert.ok(!msgs(b.id).length);
});
for(const [k,enabled] of [["RB09",false],["RB10",true]] as const)test(k+" 補同步改規則 "+enabled,async()=>{
 const a=newChar(),ac=loadCharacters()[0],b=newChar();saveCharacters([ac,...loadCharacters()]);
 const r=rule({memory:mem(a.id)});s.saveBridgeRules([r]);const meta={item:item("只給甲"),executed:true,ruleId:r.id,ranAt:new Date().toISOString()};
 s.saveBridgeRules([{...r,enabled,actions:{memory:mem(b.id)}}]);await replay(meta);
 assert.equal((await loadMemoryEntries(b.id)).length,0)
});
for(const [k,field] of [["RB11","memory"],["RB12","card"],["RB13","timeline"],["RB14","calendar"],["RB15","feed"]])test(k+" 重複補同事件 "+field,async()=>{
 const {id}=newChar();const r=rule({memory:mem(id),...(field==="timeline"?{}:{card:{characterId:id}}),timeline:{characterId:id},calendar:{durationMinutes:15}});
 const meta={item:item("約會"+id),executed:true,ruleId:r.id,ranAt:new Date().toISOString()};
 s.saveBridgeRules([r]);await replay(meta);await replay(meta);
 const counts:any={memory:(await loadMemoryEntries(id)).length,card:msgs(id).length,timeline:loadCustomAppTimelineEntries(id).length,calendar:loadOwnerCalendarPlans("user","self").flatMap(x=>x.items).filter(x=>x.title===meta.item.payload).length,feed:s.loadBridgeFeed().length};assert.equal(counts[field],1)
});
test("RB16 原訊息已收回，補同步卡片",async()=>{
 const {id}=newChar();const r=rule({chat:chats(id),card:{characterId:id}});
 const meta={item:item("已撤回的私人內容"),chat:{characterId:id,role:"user" as const},executed:true,ruleId:r.id};s.saveBridgeRules([r]);await replay(meta);
 msgs(id).forEach(m=>retractChatMessage(m.id));await replay(meta);assert.ok(!msgs(id).some(m=>!m.isRetracted&&m.content.includes("私人內容")));
});
test("RB17 沒有雲訊息編號時名稱碰撞",async()=>{
 const {id}=newChar();s.saveBridgeRules([]);for(const label of ["測試甲","測試乙"])await replay({item:{...item(label),id:label+".json"},ruleId:"r",chat:{characterId:id,role:"user"}});
 assert.equal(msgs(id).length,2)
});
test("RB18 明明沒執行",async()=>{
 const {id}=newChar();s.saveBridgeRules([]);await replay({item:item(),executed:false,chat:{characterId:id,role:"user"}});assert.equal(msgs(id).length,0)
});
test("RB19 已移除角色",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({memory:mem(id)})]);saveCharacters([]);await send(item());assert.equal((await loadMemoryEntries(id)).length,0)
});
test("RB20 進行期間停用規則",async()=>{
 let enter!:()=>void,resume!:(x:string)=>void;const wait=new Promise<void>(r=>enter=r);setModel(()=>{enter();return new Promise<string>(r=>resume=r)});
 const {id}=newChar(),r=rule({memory:mem(id)},ai);s.saveBridgeRules([r]);const task=send(item());await wait;
 s.saveBridgeRules([{...r,enabled:false}]);resume("原本允許");await task;assert.equal((await loadMemoryEntries(id)).length,0)
});
test("RB21 短期與卡片分別設規則",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({chat:chats(id)}),rule({card:{characterId:id}}),rule({timeline:{characterId:id}})]);await send(item("我買了票"));
 assert.equal(loadNativeTimeline(id,{userName:"小滿"}).filter(m=>m.content.includes("我買了票")).length,1)
});
test("RB22 兩條規則都要廣播",async()=>{allow();s.saveBridgeRules([rule({broadcast:true}),rule({broadcast:true})]);await send(item());assert.equal(seen.length,1)});
test("RB23 最後規則是原樣",async()=>{allow();s.saveBridgeRules([rule({},{mode:"template",template:"第一條"}),rule({})]);const it=item();await send(it);assert.equal(seen[0].processed,it.payload)});
test("RB24 暫停加工的原文被當加工結果",async()=>{
 allow();s.saveBridgeRules([rule({},ai)]);setAutoApiPaused(true);await send(item(),{auto:true});s.takeBridgeWaiting();assert.notEqual(seen[0].processed,"交易資料樣本")
});
test("RB25 原文缺失",()=>{assert.equal(s.parseBridgeItem("a",JSON.stringify({type:"t"})),null)});
test("RB26 物件超長",()=>{const it=s.parseBridgeItem("a",JSON.stringify({type:"t",payload:Array(5000).fill(7)}));if(it)assert.doesNotThrow(()=>JSON.parse(it.payload))});
test("RB27 訊號名切掉半個表情",()=>{assert.ok(s.parseBridgeItem("a",JSON.stringify({type:"字".repeat(59)+"😃",payload:0}))?.type.isWellFormed())});
test("RB28 文字進記憶破字",async()=>{const {id}=newChar();s.saveBridgeRules([rule({memory:mem(id)})]);await send(item("a".repeat(999)+"😃"));assert.ok((await loadMemoryEntries(id))[0].content.isWellFormed())});
test("RB29 重名檔的第二筆",()=>{const x=item();s.addBridgeWaiting({item:x,ruleIds:["r"]});s.addBridgeWaiting({item:{...x,payload:"另一件事"},ruleIds:["r"]});const all=s.loadBridgeWaiting();while(s.takeBridgeWaiting()){}assert.equal(all.length,2)});
test("RB30 同訊號不同規則共用一張記憶",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({memory:mem(id)}),rule({memory:mem(id)},{mode:"raw"},{matchType:"*"})]);await send(item());assert.equal((await loadMemoryEntries(id)).length,1)
});
test("對照 BR1 BR2、空類型、零和千分位全形、空白與換行、巨集",()=>{
 const parse=(payload:any)=>s.parseBridgeItem("a",JSON.stringify({type:" t ",payload}))!;
 for(const x of ["1,234","００","🙂\n  ","\n",0,-1,3.2])assert.equal(parse(x).payload,String(x));
 assert.equal(s.parseBridgeItem("a",'{"type":"  "}'),null);
 assert.equal(parse("A".repeat(8000)).payload.length,8000);assert.ok(parse("A".repeat(7999)+"😃").payload.isWellFormed());
 assert.doesNotThrow(()=>JSON.parse(parse({note:"a".repeat(8000)}).payload));
 assert.equal(fillBridgeTemplate("{payload} {type}",item("$&{type}")),"$&{type} 消費")
});
test("對照 速聊水位及歷史 0/1/200/201",async()=>{
 for(const v of [0,-1,5,1.2,5,4])s.saveScreenChatAck("t",v);assert.equal(s.loadScreenChatAck("t"),5);assert.equal(s.loadScreenChatAck("b"),0);
 assert.equal(s.loadBridgeFeed().length,0);s.saveBridgeRules([]);for(let i=1;i<=201;i++)await send(item(String(i)));const list=s.loadBridgeFeed();assert.equal(list.length,200);assert.equal(list.at(-1)?.payload,"2")
});
test("對照 AI 空或截斷不寫，角色與角色隔離，聊天加卡片同規則只讀一次",async()=>{
 const {id}=newChar();s.saveBridgeRules([rule({chat:chats(id)},ai)]);setModel(()=>" ");assert.ok((await send(item())).error);setModel(()=>({truncated:"未完"}));assert.ok((await send(item())).error);
 assert.equal(msgs(id).length,0);s.saveBridgeRules([rule({chat:chats(id),card:{characterId:id},timeline:{characterId:id}})]);await send(item("只給一人"));
 assert.equal(loadNativeTimeline(id,{userName:"小滿"}).filter(x=>x.content.includes("只給一人")).length,1);
 assert.equal(loadNativeTimeline("else",{userName:"小滿"}).filter(x=>x.content.includes("只給一人")).length,0)
});
