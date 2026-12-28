import "fake-indexeddb/auto";
import "../memory/helpers/env";
import * as chat from "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as e from "../../lib/checkphone-engine";
import * as st from "../../lib/checkphone-storage";
import * as m from "../../lib/moments-storage";
import {createCharacter,saveCharacters} from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";
import {createBuiltinPreset} from "../../lib/builtin-preset";
import {saveMemoryConfig,loadMemoryConfig} from "../../lib/memory-storage";
import {CHECKPHONE_FIXED_APP_IDS as fixed,CHECKPHONE_OPTIONAL_POOL_APP_IDS as pool} from "../../lib/checkphone-config";
const ok="#補充會話1\n[名稱]阿春\n[訊息1方向]incoming\n[訊息1正文]等等";
const secret="九月茉莉門牌";
const note="#備忘錄1\n[標題]下班\n[正文]買花生";
function rig(raw=ok,user="小滿",apiConfigId="a"){
 const c=createCharacter({name:"甲",persona:"總把船票夾在字典裡",tags:[],avatar:null} as any),b=createCharacter({name:"乙",persona:"種紫色茄子",tags:[],avatar:null} as any);
 saveCharacters([c,b]);const id=c.id,sid=chat.createOrGetSession(id).id;
 s.saveApiConfigs([{id:"a",name:"a",baseUrl:"https://example.invalid/v1",apiKey:"stub",defaultModel:"m"} as any]);
 s.savePresets([createBuiltinPreset()]);s.saveUserIdentities([{id:"u",name:user,persona:""} as any]);
 const base={uid:1,key:"",keysecondary:"",content:"藍莓格子襯衫",comment:"",use_regex:false,disable:false,constant:true,position:1,depth:4,probability:100,useProbability:true,role:0,insertion_order:100};
 s.saveWorldBooks([{id:"cf",name:"設定集",entries:[base,{...base,uid:2,disable:true,content:"禁用番茄"},{...base,uid:3,key:"檸檬茶",constant:false,content:"黃茶杯在窗邊",scanDepth:1}]}] as any);
 const cfg=s.loadBindingConfig();cfg.globalDefaults={...cfg.globalDefaults,userIdentityId:"u",apiConfigId,presetId:s.loadPresets()[0].id,worldBookIds:["cf"]};s.saveBindingConfig(cfg);
 saveMemoryConfig({...loadMemoryConfig(),autoBuildCoreEnabled:false,digestEnabled:false});
 const calls:any[]=[],mock={reply:async()=>raw,finish:"stop"};
 globalThis.fetch=async(url,init)=>{calls.push(JSON.parse(String(init?.body)).messages);const content=await mock.reply();return new Response(JSON.stringify({choices:[{message:{content},finish_reason:mock.finish}]}),{status:200,headers:{"content-type":"application/json"}})};
 const post=()=>m.addMomentPost({authorType:"user",authorId:"user",visibility:[id],content:secret} as any)!;
 const say=(content=secret,sessionId=sid)=>chat.pushChatMessage({sessionId,role:"user",content} as any);
 const save=(payload:any,appId="chat",updatedAt="2024-12-31T17:00:00Z")=>st.savePhoneSnapshot({id:id+":"+appId,characterId:id,appId,payload,updatedAt} as any);
 return {id,b,sid,say,save,post,mock,calls,sent:()=>calls.at(-1).map((x:any)=>x.content).join("\n"),go:(old?:any)=>e.generateCheckPhoneChat(id,old)};
}
test("對照 角色卡、常駐、停用、同會話的關鍵字、一次生成",async()=>{
 const r=rig();r.say("檸檬茶");const result=await r.go();assert.equal(result.error,undefined);
 assert.equal(r.calls.length,1);assert.equal(result.payload?.conversations[0].name,"小滿");
 assert.equal(result.payload?.conversations[1].preview,"等等");
 for(const key of ["總把船票夾在字典裡","藍莓格子襯衫","黃茶杯在窗邊"])assert.ok(r.sent().includes(key),key);
 for(const key of ["種紫色茄子","禁用番茄"])assert.ok(!r.sent().includes(key));
});
test("CF56 指定 API 已失效時不交給列表首個供應商",async()=>{
 const r=rig(ok,"小滿","removed");r.say();await r.go();assert.equal(r.calls.length,0);
});
for(const [k,raw] of [["CF57","{}"],["CF58","[]"],["CF59",'{"message":"稍後再試"}']])test(k+" 錯誤清單 "+raw,async()=>{
 const r=rig(raw);const result=await e.generateCheckPhoneManifest(r.id);assert.equal(result.manifest,null);
});
test("CF60 合法清單依角色的使用習慣排序",async()=>{
 const optionalAppIds=pool.slice(0,8),topAppIds=[...fixed,...optionalAppIds].reverse();
 const r=rig(JSON.stringify({optionalAppIds,topAppIds}));const result=await e.generateCheckPhoneManifest(r.id);assert.equal(result.error,undefined);assert.deepEqual(result.manifest?.topAppIds,topAppIds);
});
test("對照 新鮮資料不會讓已收回的貼圖原文復活",async()=>{
 const r=rig(),msg=r.say();chat.retractChatMessage(msg.id);
 assert.ok(!e.getCheckPhoneRealChatText({...msg,mediaType:"sticker",mediaData:{label:secret},isRetracted:true} as any).includes(secret));
 const result=await r.go();assert.ok(!JSON.stringify(result.payload).includes(secret));assert.ok(!r.sent().includes(secret));
});
test("CF61 等待組裝時撤回，請求尚未送出",async()=>{
 const r=rig(),msg=r.say(),pending=r.go();assert.equal(r.calls.length,0);chat.retractChatMessage(msg.id);await pending;assert.equal(r.sent().includes(secret),false);
});
for(const [k,reply] of [["CF62",ok],["CF63","亂碼"]])test(k+" 已發出後撤回，完成時重新過濾",async()=>{
 const r=rig(),msg=r.say();r.mock.reply=async()=>{chat.retractChatMessage(msg.id);return reply};
 const result=await r.go();assert.equal(r.calls.length,1);assert.equal(chat.loadChatMessages(r.sid)[0].isRetracted,true);assert.equal(JSON.stringify(result.payload).includes(secret),false);
});
for(const [k,variant] of [["CF64","私聊"],["對照","群聊"],["CF66","朋友圈隱藏"],["CF67","朋友圈刪除"],["CF68","預覽"],["CF69","批次"]])test(k+" 上次快照不得使舊資料再外送 "+variant,async()=>{
 const r=rig();let remove:()=>void;
 if(variant.startsWith("朋友圈")){
  const post=r.post();remove=()=>{if(variant==="朋友圈刪除")m.deleteMomentPost(post.id);else m.updateMomentPost(post.id,{visibility:[]});};
 }else{
  const msg=r.say(secret,variant==="群聊"?chat.createGroupSession("旅行社",[r.id,r.b.id]).id:r.sid);
  remove=()=>chat.retractChatMessage(msg.id);
 }
 const old=await r.go();assert.equal(old.error,undefined);assert.ok(JSON.stringify(old.payload).includes(secret));await r.save(old.payload);remove();
 if(variant==="預覽"){
  const p=await e.previewCheckPhonePromptPayload(r.id,"chat");assert.equal(JSON.stringify(p.messages).includes(secret),false);return;
 }
 if(variant==="批次")await e.generateCheckPhoneAppBatch(r.id,["chat","notes"]);else await r.go(old.payload);
 assert.equal(r.calls.length,2);assert.equal(r.sent().includes(secret),false);
});
test("CF65 真實朋友圈段按提示提供可見的留言",async()=>{
 const r=rig(),p=r.post();m.addMomentComment({postId:p.id,authorType:"user",authorId:"user",content:"晚風吵醒我"} as any);
 const result=await r.go();assert.ok(JSON.stringify(result.payload).includes("晚風吵醒我"));
 const section=r.sent().split("[真實朋友圈]")[1].split("[真實聯絡人]")[0];assert.ok(section.includes(secret));assert.ok(section.includes("晚風吵醒我"));
});
test("CF70 同名群是不同的兩個群",async()=>{
 const r=rig();for(const text of ["去花市","去逛街"])r.say(text,chat.createGroupSession("好友",[r.id,r.b.id]).id);
 const p=await r.go();assert.equal(p.payload?.groups.length,2);
});
test("CF71 只留發言者名字的舊群訊息",async()=>{
 const r=rig(),sessionId=chat.createGroupSession("同學",[r.id,r.b.id]).id;
 chat.pushChatMessage({sessionId,role:"assistant",senderName:"乙",content:"下課了"} as any);
 const msg=(await r.go()).payload!.groups[0].messages[0];assert.equal(msg.authorLabel,"乙");assert.equal(msg.direction,"incoming");
});
const group="#補充群聊1\n[名稱]球隊\n[訊息1方向]incoming\n[訊息1作者]小安\n[訊息1正文]明天打球";
test("CF72 使用者叫明，明天不是使用者",async()=>{
 const r=rig(group,"明");assert.equal((await r.go()).payload!.groups.length,1);
});
for(const [k,raw] of [["CF73","#補充會話1\n[名稱]阿春"],["CF74",ok.replace("阿春","小滿")],["CF75","#補充會話1\n[標籤]舊友"]])test(k+" 沒有可用補充訊息時保留上次內容",async()=>{
 const r=rig(),old=await r.go();assert.equal(old.payload!.conversations.length,1);r.mock.reply=async()=>raw;
 const result=await r.go(old.payload);assert.equal(result.payload,null);
});
test("CF76 無效時間不替換已經有的日期",async()=>{
 const r=rig(ok.replace("[訊息1正文]","[訊息1時間]2024-02-29 12:34\n[訊息1正文](99:90)"));
 assert.equal((await r.go()).payload!.conversations[0].timeLabel,"2024-02-29 12:34");
});
for(const [k,key,header] of [["CF77","conversations",ok],["CF78","groups",group]])test(k+" 超過十條仍保留最新一條",async()=>{
 const r=rig(header+Array.from({length:10},(_,i)=>"\n[訊息"+(i+2)+"正文]第"+(i+2)+"句").join(""));
 const row=(await r.go()).payload![key][0];assert.equal(row.messages.length,10);assert.equal(row.preview,"第11句");
});
test("CF79 依範本生成七個不同 NPC 不應消失一人",async()=>{
 const r=rig(Array.from({length:7},(_,i)=>ok.replace("會話1","會話"+(i+1)).replace("阿春","小春"+(i+1))).join("\n"));
 assert.equal((await r.go()).payload!.conversations.length,7);
});
test("CF80 帶編號的對話體與無編號格式語意相同",async()=>{
 const r=rig("#補充會話1\n[私聊] 阿春 阿春：早安\n甲：吃了嗎");const p=await r.go();assert.equal(p.payload?.conversations[0]?.preview,"吃了嗎");
});
test("CF81 動態內文的時間不該變成姓名",async()=>{
 const r=rig("#補充動態\n[朋友圈] 阿春 今天08:30見");const p=await r.go();assert.equal(p.payload?.momentsFeed[0]?.authorLabel,"阿春");
});
test("CF82 跨年上次刷新也用角色時區",()=>{
 assert.match(e.buildCheckPhoneTimeAnchor("America/New_York","2024-12-31T17:00:00Z"),/上次刷新這支手機：2024-12-31 12:00/);
});
test("CF83 備忘錄預覽保留完整表情",async()=>{
 const r=rig(note.replace("買花生","想".repeat(47)+"😀"));const p=await e.generateCheckPhoneNotes(r.id);assert.equal(p.payload!.notes[0].preview.isWellFormed(),true);
});
test("CF84 置頂最多兩筆",async()=>{
 const r=rig(Array.from({length:5},(_,i)=>"#備忘錄"+(i+1)+"\n[置頂]是\n[正文]事項"+i).join("\n"));
 const result=await e.generateCheckPhoneNotes(r.id);assert.ok((result.payload?.notes.filter(x=>x.pinned).length??0)<=2);
});
test("CF85 全形編號",async()=>{
 const r=rig(note.replace("1","１"));assert.equal((await e.generateCheckPhoneNotes(r.id)).payload?.notes.length,1);
});
test("CF86 只有標題時不覆蓋舊筆記",async()=>{
 const r=rig(note);const old=await e.generateCheckPhoneNotes(r.id);r.mock.reply=async()=>"#備忘錄1\n[標題]只回一半";
 assert.equal((await e.generateCheckPhoneNotes(r.id,old.payload)).payload,null);
});
test("對照 備忘錄九筆與第十筆，換行和前後空白",async()=>{
 for(const n of [9,10]){
  const r=rig(Array.from({length:n},(_,i)=>"#備忘錄"+(i+1)+"\n[正文]　清單\n🍍  "+i+"  ").join("\n"));
  const result=await e.generateCheckPhoneNotes(r.id);assert.equal(result.payload?.notes.length,9);assert.equal(result.payload?.notes[0].body,"清單\n🍍  0");
 }
});
for(const [k,finish] of [["對照","length"],["CF87","stop"]])test(k+" 批次缺尾且只剩標題，保留舊內容 "+finish,async()=>{
 const r=rig(note);const old=await e.generateCheckPhoneNotes(r.id);await r.save(old.payload,"notes");
 r.mock.reply=async()=>"<<<APP:chat>>>\n"+ok+"\n<<<END_APP>>>\n<<<APP:notes>>>\n#備忘錄1\n[標題]送到一半";
 r.mock.finish=finish;const result=await e.generateCheckPhoneAppBatch(r.id,["chat","notes"]);assert.ok(result.items[0].payload);assert.equal(result.items[1].payload,null);
});
test("CF88 批次時間比較不能以 ISO 字串順序取代時間",async()=>{
 const r=rig(note);const old=await e.generateCheckPhoneNotes(r.id);await r.save(old.payload,"notes","2024-12-31T23:30:00-05:00");
 r.mock.reply=async()=>ok;const chatOld=await r.go();await r.save(chatOld.payload,"chat","2025-01-01T00:01:00+08:00");
 await e.generateCheckPhoneAppBatch(r.id,["chat","notes"]);assert.ok(r.sent().includes("2025-01-01 12:30"));
});
