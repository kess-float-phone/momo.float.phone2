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
import {localFn} from "./extract";
import {shoppingQuantityOf} from "../../lib/shopping-price-display";
function albums(nums:number[]){
 return nums.map((n,i)=>"#相簿"+(i+1)+"\n[名稱]旅行"+i+"\n[說明]回憶\n"+Array.from({length:n},(_,j)=>"##照片"+(j+1)+"\n[標題]晴天"+j+"\n[時間]2024-02-29T08:00:00+08:00\n[地點]基隆\n[描述]海邊\n[預覽符號]🌊\n[精選]"+(i===nums.length-1&&j===n-1?"是":"否")).join("\n")).join("\n");
}
test("CZ01 貼文拿掉圖說後舊快照不應顯示舊圖說",async()=>{
 const r=rig(),p=r.post();m.updateMomentPost(p.id,{photoDescription:"私人舊地址"});const old=(await r.go()).payload!;
 m.updateMomentPost(p.id,{photoDescription:undefined});assert.ok(!(await r.go()).payload?.momentsFeed[0].photoDescription);
 assert.ok(!e.recheckCheckPhoneChatPayload(r.id,old).momentsFeed[0].photoDescription);
});
test("CZ02 貼文換圖後仍載入舊網址",async()=>{
 const r=rig(),p=r.post();m.updateMomentPost(p.id,{photoUrl:"asset://old"});const old=(await r.go()).payload!;
 m.updateMomentPost(p.id,{photoUrl:"asset://new"});assert.equal((await r.go()).payload?.momentsFeed[0].photoUrl,"asset://new");
 assert.equal(e.recheckCheckPhoneChatPayload(r.id,old).momentsFeed[0].photoUrl,"asset://new");
});
test("CZ03 留言改字但顯示舊原文",async()=>{
 const r=rig(),p=r.post(),cm=m.addMomentComment({postId:p.id,authorType:"user",authorId:"user",content:"舊地址"} as any);
 const old=(await r.go()).payload!;m.updateMomentComment(cm.id,{content:"新內容"});
 assert.equal((await r.go()).payload?.momentsFeed[0].comments[0].text,"新內容");
 assert.equal(e.recheckCheckPhoneChatPayload(r.id,old).momentsFeed[0].comments[0].text,"新內容");
});
test("CZ04 取消讚後舊快照的讚數",async()=>{
 const r=rig(),p=r.post();m.toggleMomentLike(p.id,"user","user");const old=(await r.go()).payload!;
 m.toggleMomentLike(p.id,"user","user");assert.equal((await r.go()).payload?.momentsFeed[0].likeCountLabel,"0 贊");
 assert.equal(e.recheckCheckPhoneChatPayload(r.id,old).momentsFeed[0].likeCountLabel,"0 贊");
});
test("CZ05 已隱藏貼文仍隨模擬的模型補充對話顯示",async()=>{
 const r=rig(),p=r.post();r.mock.reply=async()=>{m.updateMomentPost(p.id,{visibility:[]});return ok.replace("等等",secret)};
 const result=await r.go();assert.equal(result.payload!.momentsFeed.length,0);
 assert.ok(!JSON.stringify(result.payload).includes(secret));
});
test("CZ06 已收回私聊仍隨模型補充對話送到下一輪",async()=>{
 const r=rig(),msg=r.say();r.mock.reply=async()=>{chat.retractChatMessage(msg.id);return ok.replace("等等",secret)};
 const old=(await r.go()).payload!;r.mock.reply=async()=>ok;await r.go(old);assert.equal(r.calls.length,2);
 assert.ok(!r.sent().includes(secret));
});
test("CZ07 刪掉留言後重查不再顯示",async()=>{
 const r=rig(),p=r.post(),cm=m.addMomentComment({postId:p.id,authorType:"user",authorId:"user",content:"短句"} as any);
 const old=(await r.go()).payload!;m.deleteMomentComment(cm.id);
 assert.equal(e.recheckCheckPhoneChatPayload(r.id,old).momentsFeed[0].comments.length,0);
});
test("CZ08 只留六本相簿時照片是否還有對應相簿",async()=>{
 const r=rig(albums([1,1,1,1,1,1,1])),p=(await e.generateCheckPhonePhotos(r.id)).payload!;
 assert.ok(p.photos.every(x=>p.albums.some(y=>y.id===x.albumId)));
});
for(const [k,label,count] of [["CZ09","待退款",0],["CZ10","已取消，等待退款",0],["CZ11","待付款",0],["CZ12","待出貨",1],["CZ13","未完成配送",1]] as const)test(k+" "+label,()=>{
 const result=e.normalizeShoppingPayload(e.parseShoppingBlockPayload("#訂單1\n[狀態]"+label+"\n[商品1名稱]餐具").parsed)!;
 assert.equal(result.stats.pendingCount,count);
});
const path=(name:string)=>"components/checkphone/checkphone-"+name+"-page.tsx";
const rank=localFn(path("chat"),"parseCheckPhoneTimeRank");
for(const [k,time] of [["CZ14","2023-02-29 12:00"],["CZ15","13月1日 12:00"],["CZ16","24:59"],["CZ17","2024年2月29日 28:60"]])test(k+" 拒絕不合法時刻 "+time,()=>assert.equal(rank(time),0));
const qty=localFn(path("shopping"),"getShoppingQuantity",{shoppingQuantityOf});
test("CZ18 全形件數及逗號",()=>assert.equal(qty("×１，２００"),1200));
test("CZ19 半形件數及逗號",()=>assert.equal(qty("×1,200"),1200));
const bili=path("bilibili"),yt=path("youtube");
const progress=localFn(bili,"calculateBilibiliProgress",{parseBilibiliDurationToSeconds:localFn(bili,"parseBilibiliDurationToSeconds")});
const pct=localFn(yt,"getYoutubeProgressPercent",{clampYoutubeProgress:localFn(yt,"clampYoutubeProgress"),parseYoutubeTimeSeconds:localFn(yt,"parseYoutubeTimeSeconds")});
test("CZ20 B站 沒有看完",()=>assert.notEqual(progress("還沒有看完","10:00"),100));
test("CZ21 YouTube 尚未完全看完",()=>assert.notEqual(pct({progressLabel:"尚未完全看完",durationLabel:"10:00"}),100));
test("CZ22 B站 全形時長",()=>assert.equal(progress("０５：００","１０：００"),50));
test("CZ23 B站 百分比前有空白",()=>assert.equal(progress("３０ ％","10:00"),30));
test("CZ24 同名群舊訊息缺編號不冒認本人",async()=>{
 const r=rig(),chars=(await import("../../lib/character-storage")).loadCharacters();saveCharacters(chars.map(x=>({...x,name:"甲"})));
 const sessionId=chat.createGroupSession("同學",[r.id,r.b.id]).id;
 chat.pushChatMessage({sessionId,role:"assistant",senderName:"甲",content:"今天遲到"} as any);
 assert.notEqual((await r.go()).payload!.groups[0].messages[0].direction,"outgoing");
});
