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
import {setupStoryMeet,CHAR,CHAR_NAME} from "../memory/helpers/story-meet-setup";
import * as chat from "../../lib/chat-storage";
import * as chars from "../../lib/character-storage";
import * as memory from "../../lib/memory-storage";
let log:any[]=[],reply="今天會下雨",book:any,extra:any;
const a=app("qa",{permissions:["ai.generate","world.activate","memory.write","ai.chat","ai.classify","chat.read"],promptProfiles:[{id:"none",history:"none"},{id:"off",enableWorldBooks:false},{id:"limit",history:"recent"},{id:"current",history:"current_session"}]});
test.before(async()=>{
 await st.ensureSettingsStorageHydrated();await setupStoryMeet([]);await chat.hydrateChatStorage();
 const c=chars.loadCharacters()[0];chars.saveCharacters([{...c,personality:"緊張就會敲扇子",exampleDialogue:"阿澈今天聊起粉紅貓咪"},{...c,id:"b",name:"小雨",persona:"乙的紅傘"}]);
 book=st.loadWorldBooks()[0];const base=book.entries[0];
 book={...book,entries:[...book.entries,{...base,uid:8,key:"門鈴",constant:false,content:"門口站著孔雀"},{...base,uid:9,hiddenFromChar:true,content:"私密南瓜"},{...base,uid:10,constant:false,key:"白紙",content:"抽屜有紙鶴",scanDepth:1},{...base,uid:11,useProbability:true,probability:0,content:"零機率花火"}]};
 extra={...book,id:"extra",name:"外傳",entries:[{...base,uid:15,content:"鐘樓裡有紅色的龍"},{...base,uid:16,key:"大雪",constant:false,content:"雪山有神話"}]};
 st.saveWorldBooks([book,extra]);s.installCustomApp(a);
 st.saveApiConfigs([...st.loadApiConfigs(),{...st.loadApiConfigs()[0],id:"model2",defaultModel:"model2"}]);
});
test.beforeEach(()=>{log=[];reply="今天會下雨";kv.kvSet("ai_phone_custom_app_world_activations_v1","[]");
 globalThis.fetch=async(_,init)=>{log.push(JSON.parse(String(init?.body)));return Response.json({choices:[{message:{role:"assistant",content:reply},finish_reason:"stop"}]})};
});
const ask=async(data:any={},multi=false,custom=a)=>{
 const r=multi?await h.generateCustomAppGroupText(custom,{characterIds:[CHAR,"b"],instruction:"寫出雲港的事",...data}):await h.generateCustomAppText(custom,{characterId:CHAR,instruction:"寫出雲港的事",...data});
 const req=log.find(x=>JSON.stringify(x.messages||[]).includes(data.instruction||"寫出雲港的事"));
 if(!req)throw Error("未送出預期任務");return {text:JSON.stringify(req.messages),req,r};
};
const prior=(content:string,opts:any={})=>({role:"user",content,...opts});

for(const [n,multi] of [["單",false],["群",true]] as const){
 test("對照 "+n+"人看卡片、世界書、記憶與回覆",async()=>{
  const {text,r}=await ask({instruction:"門鈴",appMessages:[prior("預習")]},multi);
  for(const t of ["摸耳朵","緊張就會敲扇子","粉紅貓咪","守燈人左手戴銀環","小禾和阿澈隔著兩個世界","門口站著孔雀","開花店的人","預習"])assert.ok(text.includes(t),t);
  for(const t of ["私密南瓜","零機率花火","雪山有神話"])assert.ok(!text.includes(t),t);
  assert.equal(r.text,reply);assert.equal(r.appendMessages[0].role,"assistant");
 });
 for(const [k,rec,needle] of [
  [["MK31","MK32"],{appMessages:[prior("已經收回的綠寶石",{isRetracted:true})]},"已經收回的綠寶石"],
  [["MK33","MK34"],{profileId:"current",appMessages:[prior("屬於另一場的鹿",{sessionId:"other"})]},"屬於另一場的鹿"],
  [["MK35","MK36"],{profileId:"off"},"守燈人左手戴銀環"],
  [["MK37","MK38"],{profileId:"none",appMessages:[prior("塵封的鑰匙")]},"塵封的鑰匙"],
  [["MK39","MK40"],{profileId:"limit",historyLimit:0,appMessages:[prior("古老的石板")]},"古老的石板"],
  [["MK41","MK42"],{appMessages:[prior("白紙"),prior("無關的問候")]},"抽屜有紙鶴"]
 ] as const)test(k[Number(multi)]+" 應排除 "+needle,async()=>assert.equal((await ask(rec,multi)).text.includes(needle),false));
 for(const [k,rec,needle] of [
  [["MK43","MK44"],{input:"琥珀與松香"},"琥珀與松香"],
  [["MK45","MK46"],{appMessages:[prior("早安",{nativeToolCalls:[{id:"t",name:"記錄",arguments:'{"item":"海星"}'}],role:"assistant"}),prior("已收到",{nativeToolResult:{id:"t",name:"記錄",content:"已收到"}})]},"海星"]
 ] as const)test(k[Number(multi)]+" 應包含 "+needle,async()=>assert.ok((await ask(rec,multi)).text.includes(needle)));
 test((multi?"MK48":"MK47")+" 指定模型",async()=>assert.equal((await ask({apiConfigId:"model2"},multi)).req.model,"model2"));
 test((multi?"MK50":"MK49")+" 啟用指定書的所有詞條",async()=>{
  h.activateCustomAppWorld(a,{worldBookId:"extra",activateAll:true});assert.ok((await ask({},multi)).text.includes("雪山有神話"));
 });
 test((multi?"MK52":"MK51")+" 指定 A 不套用 B 的全開",async()=>{
  h.activateCustomAppWorld(a,{id:"one",worldBookId:"extra",activateAll:false});
  h.activateCustomAppWorld(a,{id:"two",worldBookId:book.id,activateAll:true});
  assert.ok(!(await ask({activationId:"one"},multi)).text.includes("雪山有神話"));
 });
 test((multi?"MK54":"MK53")+" 角色生成應讀到兩本中文世界書",async()=>{
  const books=["東方港口","夏夜銀河"].map((content,i)=>({name:i?"乙":"甲",entries:[{...book.entries[0],uid:100+i,content}]}));
  const local=app("books"+Number(multi),{permissions:["ai.generate"]},asset("worldbooks.json",books));
  reg.applyCustomAppRegistrations(local);
  const {text}=await ask({},multi,local);
  assert.deepEqual(["東方港口","夏夜銀河"].filter(x=>text.includes(x)),["東方港口","夏夜銀河"]);
 });
}
test("MK55 同意與不同意",async()=>{reply="不同意";assert.equal((await h.runCustomAppAiClassify(a,{text:"別這樣",labels:["同意","不同意"]})).label,"不同意")});
test("MK56 沒有合法分類",async()=>{reply="不確定";const label=(await h.runCustomAppAiClassify(a,{text:"你好",labels:["喜歡","討厭"]})).label;assert.ok(!label||["喜歡","討厭"].includes(String(label)))});
test("MK57 送入的空白訊息全部被移除",async()=>{await h.runCustomAppAiChat(a,{messages:[prior("  ")]}).catch(()=>{});assert.ok(log.every(r=>r.messages.length>0))});
test("MK58 低於一個 token",async()=>{await h.runCustomAppAiChat(a,{prompt:"小雨",maxTokens:0.5});assert.notEqual(log.at(-1).max_tokens,0)});
test("MK59 建議重要度 0",()=>assert.equal(h.suggestCustomAppMemory(a,{characterId:CHAR,content:"木偶",importance:0}).patch?.importance,0));
test("MK60 寫記憶重要度 0",async()=>{
 await h.addCustomAppMemory(a,{characterId:CHAR,importance:0,content:"瑣事水壺"});const r=await h.searchCustomAppMemory({characterId:CHAR,query:"瑣事水壺"});assert.equal(r.entries[0]?.importance,0);
});
test("MK61 長期記憶有 query 而且 limit=1",async()=>{
 for(const content of ["海鷗在燈塔頂上","海鷗在燈塔旁邊","海鷗在燈塔裡面"])await h.addCustomAppMemory(a,{characterId:CHAR,importance:0.9,content});
 const r=await h.readCustomAppLongTermMemory({characterId:CHAR,query:"燈塔",limit:1});assert.ok(r.entries.length<=1,String(r.entries.length));
});
test("MK62 查不存在角色卻回傳其他人的關係",()=>assert.equal((h.readCustomAppCharacterRelations({characterId:"deleted"}).characters as any[])?.length||0,0));
test("MK63 指定乙的私聊編號但角色甲",()=>{
 const b=chat.createOrGetSession("b");chat.pushChatMessage({sessionId:b.id,role:"user",content:"小雨的黑色茶杯"});
 const r=h.readCustomAppChatHistory({sessionId:b.id,characterId:CHAR});assert.ok(!JSON.stringify(r).includes("黑色茶杯"));
});
test("MK64 新卡只有標題",()=>{
 const r=h.sendCustomAppCard(a,{characterId:CHAR,title:"明天在杏樹下集合"});assert.equal(r.summary,"明天在杏樹下集合");
});
test("MK65 修改摘要後舊文字仍給角色",()=>{
 const r=h.sendCustomAppCard(a,{characterId:CHAR,body:"明天在橘子樹下集合"});h.updateCustomAppCard(a,{...r,body:"已取消",summary:"已取消"});
 assert.equal(chat.loadChatMessages(r.sessionId).find(x=>x.id===r.messageId)?.content,"已取消");
});
test("對照 讀聊天過濾真實收回與隱藏條目",()=>{
 const r=h.sendCustomAppTextMessage(a,{characterId:CHAR,content:"藍色螢光筆"});chat.retractChatMessage(r.messageId);
 assert.ok(!JSON.stringify(h.readCustomAppChatHistory({characterId:CHAR})).includes("藍色螢光筆"));
 assert.ok(!JSON.stringify(h.readCustomAppWorld({id:book.id})).includes("私密南瓜"));
});
test("MK66 過期翻頁錨點重讀最後頁",()=>{
 const r=h.readCustomAppChatHistory({characterId:CHAR,before:"old-deleted"});assert.equal(r.messages.length,0);
});
test("MK67 存在的編號不應被同名書攔下",()=>{
 st.saveWorldBooks([{...extra,name:book.id},book]);assert.equal((h.readCustomAppWorld({id:book.id}).book as any).id,book.id);
});
test("MK68 寫入同名書",()=>{
 st.saveWorldBooks([{...extra,name:book.id},book]);h.writeCustomAppWorld(a,{id:book.id,description:"只改原本的"});
 assert.equal(st.loadWorldBooks().find(x=>x.id===book.id)?.description,"只改原本的");
});
test("MK69 成功刪條目卻多一本空書",()=>{
 st.saveWorldBooks([book]);h.writeCustomAppWorld(a,{operation:"deleteEntry",id:"missing",uid:"u"});assert.equal(st.loadWorldBooks().length,1);
});
test("MK70 修改後掃描深度丟失",()=>{
 st.saveWorldBooks([book]);const e=book.entries.find((x:any)=>x.uid===10);
 h.writeCustomAppWorld(a,{id:book.id,entry:{...e,content:"只改正文"}});assert.equal((st.loadWorldBooks()[0].entries.find(x=>x.content==="只改正文") as any)?.scanDepth,1);
});
