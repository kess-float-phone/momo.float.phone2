import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../../lib/settings-storage";
import * as k from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import * as hub from "../../lib/resource-hub-client";
const src={owner:"qa",repo:"demo",branch:"main"};
import * as g from "../../lib/game-storage";
import * as t from "../../lib/black-market-storage";
import * as ch from "../../lib/character-storage";
import * as wb from "../../lib/character-worldbook-transfer";
import * as app from "../../lib/custom-app-storage";
import * as pr from "../../lib/preset-entry-import";
let value:any;
test.before(async()=>{await k.hydrateKvDb();await chat.hydrateChatStorage();await s.ensureSettingsStorageHydrated();globalThis.fetch=async()=>new Response(typeof value==="string"?value:JSON.stringify(value))});
const take=(where:any,path="a.json",options?:any)=>hub.importResourceHubFile(src,path,where,options);
const draft=(kind:string,title:string,extra={})=>({type:"ai-phone-"+kind+"-draft",title,draft:{gameHtml:"<p>"+title+"</p>",roleSlotsText:"[]",openingHtml:"<p>"+title+"</p>",aiInstruction:"請扮演小滿",authorName:title,...extra}});
const first=(kind:string)=>kind==="game"?g.loadGameState().installedGames[0]:t.loadBlackMarketState().ownedTheaters[0];
for(const [i,j,a,b,repo] of [
 ["RH17","RH18","資源/遊戲/春/春.json","資源/遊戲/夏/夏.json","demo"],
 ["RH19","RH20","a/🎁.json","a/📱.json","demo"],
 ["RH21","RH22","1/"+"z".repeat(80)+".json","2/"+"z".repeat(80)+".json","demo"],
 ["RH23","RH24","a/b.json","a/b.json","other"],
 ["RH25","RH26","A/Name.json","a/name.json","demo"]
])for(const [id,kind] of [[i,"game"],[j,"theater"]])test(id+" "+kind+" 獨立作品",async()=>{
 value=draft(kind,"春");await take(kind,a);const one=first(kind);assert.equal(one.templateSnapshot.title,"春");
 value=draft(kind,"夏");await hub.importResourceHubFile({...src,repo},b,kind as any);
 assert.equal(first(kind).templateSnapshot.title,"夏");assert.notEqual(first(kind).localId,one.localId);
});
test("對照 同一來源同一路徑更新保留進度",async()=>{
 value=draft("game","春");await take("game","a/test.json");const {localId}=first("game");g.saveGameSave(localId,{step:3});
 value=draft("game","春2");await take("game","a/test.json");assert.equal(first("game").localId,localId);assert.deepEqual(g.loadGameSave(localId),{step:3});
});
test("RH27 另一作者的遊戲不帶入前一作品存檔",async()=>{
 value=draft("game","雲");await take("game","c/雲.json");g.saveGameSave(first("game").localId,{story:"雲的結局"});
 value=draft("game","水");await take("game","c/水.json");assert.notDeepEqual(g.loadGameSave(first("game").localId),{story:"雲的結局"});
});
test("RH28 劇場壞規則預警",async()=>{
 value=draft("theater","星海",{renderRulesText:"[broken"});assert.match(await take("theater","drama.json").catch(String),/規則|解析|無效/);
});
test("RH29 不同投稿人同標題 App",async()=>{
 value="<html><head><title>海</title></head><body>1</body></html>";await take("custom_app","a/one.html",{authorName:"甲"});const a=app.loadInstalledCustomApps()[0];
 value=value.replace("1","2");await take("custom_app","b/one.html",{authorName:"乙"});const b=app.loadInstalledCustomApps()[0];assert.notEqual(a.id,b.id);
});
test("RH30 空白 CSS",async()=>{
 k.kvSet("chat-app-custom-css","b{color:red}");value="   \n";await take("chat_app_css","a.css").catch(()=>{});assert.equal(k.kvGet("chat-app-custom-css"),"b{color:red}");
});
test("RH31 目標已刪除",async()=>{
 value="a{}";await take("chat_session_css","a.css",{contactId:"removed"}).catch(()=>{});
 assert.equal(chat.loadChatSessions().filter(x=>x.contactId==="removed").length,0);
});
test("RH32 null 狀態列",async()=>{
 value="null";await assert.rejects(take("status_bar"),/狀態列解析失敗/);
});
const book=(name:string,bind:any={defaults:true,apps:["chat"]})=>({name,entries:[{uid:name,key:"",constant:true,content:"住在"+name,scanDepth:1}],bind});
const card=async(worldBooks:any[])=>{value={schema:"ai_phone_character",data:{name:"小滿",persona:"燈塔看守人",worldBooks}};return take("character")};
const books=()=>wb.collectCharacterWorldBooks(ch.loadCharacters()[0].id);
test("對照 世界書名稱、內容、開關和聊天順序",async()=>{
 await card([book("東港",{defaults:true,apps:["chat"],order:{chat:1}}),{...book("西岸",{defaults:true,apps:["chat"],order:{chat:0}}),enabled:false}]);
 const [a,b]=books();assert.equal(a.entries[0].content,"住在東港");assert.equal(b.enabled,false);assert.equal(a.bind.order?.chat,1);assert.equal(b.bind.order?.chat,0);
});
test("RH33 世界書誤作角色",async()=>{
 value=book("雲島");const n=ch.loadCharacters().length;await take("character").catch(()=>{});assert.equal(ch.loadCharacters().length,n);
});
test("RH34 部分世界書缺失沒有提示",async()=>{
 const msg=await card([book("舊城"),{name:"新城",entries:"broken"}]);assert.equal(books().length,1);assert.match(msg,/未匯入|失敗|略過|跳過/);
});
test("RH35 重複書計數",async()=>{
 const msg=await card([book("雨"),book("雨")]);assert.equal(books().length,1);assert.match(msg,/含 1 本/);
});
test("RH36 只綁長 App 編號",async()=>{
 const msg=await card([book("潮",{defaults:false,apps:["x".repeat(81)]})]);assert.ok(books().length===1||/失敗|略過|未綁/.test(msg),msg);
});
const entry={identifier:"x",name:"原設定",content:"不吃辣",enabled:true,role:"system"} as any;
function setup(){const p={...s.createPreset("測試"),prompts:[entry],prompt_order:[{identifier:"x",enabled:true}]};s.savePresets([p]);return p.id}
for(const [id,anchor] of [["RH37","removed"],["RH38",null]])test(id+" 覆蓋目標失效",async()=>{
 const result=await hub.applyPresetEntry({...entry,name:"新版"},setup(),"replace",anchor).catch(String);
 assert.doesNotMatch(result,/已覆蓋/);
});
test("RH39 世界書檔覆蓋預設正文",async()=>{
 const id=setup();value=book("海港");const p=await hub.fetchPresetEntry(src,"a.json").catch(()=>null);if(p)await hub.applyPresetEntry(p,id,"replace","x");
 assert.equal(s.loadPresets().find(x=>x.id===id)?.prompts[0].content,entry.content);
});
test("RH40 未排入順序的同編號條目",()=>{
 const p={...s.createPreset("測試"),prompts:[entry,entry],prompt_order:[{identifier:"other",enabled:true}]};
 assert.equal(pr.displayOrderPrompts(p).length,1);
});
test("對照 真正的單條目覆蓋",async()=>{
 const id=setup();value={...entry,content:"不吃香菜"};await hub.applyPresetEntry(await hub.fetchPresetEntry(src,"a.json"),id,"replace","x");
 assert.equal(s.loadPresets().find(x=>x.id===id)?.prompts[0].content,"不吃香菜");
});
