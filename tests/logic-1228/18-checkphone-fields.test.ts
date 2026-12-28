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
function albums(nums:number[]){
 return nums.map((n,i)=>"#相簿"+(i+1)+"\n[名稱]旅行"+i+"\n[說明]回憶\n"+Array.from({length:n},(_,j)=>"##照片"+(j+1)+"\n[標題]晴天"+j+"\n[時間]2024-02-29T08:00:00+08:00\n[地點]基隆\n[描述]海邊\n[預覽符號]🌊\n[精選]"+(i===nums.length-1&&j===n-1?"是":"否")).join("\n")).join("\n");
}
for(const [k,counts] of [["對照",[10,8,6]],["CF89",[11,8,6]],["CF90",[14,10,12]]] as const)test(k+" 合規相片數 "+counts,async()=>{
 const r=rig(albums([...counts])),p=(await e.generateCheckPhonePhotos(r.id)).payload!;
 assert.equal(p.photos.length,counts.reduce((a,b)=>a+b,0));
});
test("CF91 張數和相簿實際內容要一致",async()=>{
 const r=rig(albums([11,8,6])),p=(await e.generateCheckPhonePhotos(r.id)).payload!;
 const last=p.albums.at(-1)!;assert.equal(last.count,p.photos.filter(x=>x.albumId===last.id).length);
});
for(const [k,field] of [["CF92","精選"],["CF93","封面"]])test(k+" "+field+"指到已截去的照片",async()=>{
 const r=rig(albums([14,10,12])),p=(await e.generateCheckPhonePhotos(r.id)).payload!;
 const target=field==="精選"?p.featuredPhotoId:p.albums[2].coverPhotoId;assert.ok(p.photos.some(x=>x.id===target));
});
const profile="[暱稱]月亮\n[使用者名稱]moon\n";
for(const [k,app,first,cut] of [
 ["CF94","Photos",albums([10,8,6]),"#相簿1"],
 ["CF95","Instagram",profile+"#貼文\n##貼文1\n[正文]散步",profile+"#貼文"],
 ["CF96","Douyin","[暱稱]一二\n#作品\n##貼文1\n[貼文標題]散步","[暱稱]一二\n#作品\n##貼文1"],
 ["CF97","Telegram","#會話1\n[標題]朋友\n[訊息1正文]散步","#會話1"],
 ["對照","Messages","##對話串1\n[傳送人]客服\n[訊息1正文]已寄出","##對話串1"],
 ["CF99","Email","#郵件1\n[寄件人]客服\n[正文]已寄出","#郵件1\n[寄件人]客服"],
])test(k+" "+app+" 不拿空殼覆蓋",async()=>{
 const r=rig(first),go=e["generateCheckPhone"+app],old=await go(r.id);assert.ok(old.payload,app+" baseline");r.mock.reply=async()=>cut;
 const result=await go(r.id,old.payload);assert.equal(result.payload,null);
});
test("CF100 信箱摘要預覽表情斷半",async()=>{
 const r=rig("#郵件1\n[正文]"+"花".repeat(116)+"🌸好漂亮");const item=(await e.generateCheckPhoneEmail(r.id)).payload!.emails[0];assert.ok(item.preview.isWellFormed());
});
const meal=(price:string,at="2024-02-29T08:00:00+08:00")=>"#美食\n##訂單1\n[店鋪]大樹\n[時間]"+at+"\n[圖示]🍚\n[狀態]已送達\n[金額]"+price+"\n[商品1]飯\n[商品1圖示]🍚\n[情境]下班\n[心聲]餓了";
for(const [k,input,want] of [["對照"," １，２３４.５ ",1234.5],["對照","0",0],["CF101","１２．５０",12.5],["CF102",".75",0.75],["CF103","－５０",0],["CF104","1,23",null],["CF105","　",null],["CF106","1\n2",null]] as const)test(k+" 外送 "+JSON.stringify(input),async()=>{
 const r=rig(meal(input)),p=(await e.generateCheckPhoneTakeout(r.id)).payload;
 assert.equal(p?.orders[0]?.amount??null,want);
});
for(const [k,date] of [["CF107","2023-02-29T08:00:00+08:00"],["CF108","2099-01-01T00:00:00Z"],["CF109","沒有時間"]])test(k+" 外送已送達 "+date,async()=>{
 const r=rig(meal("5",date));assert.equal((await e.generateCheckPhoneTakeout(r.id)).payload,null);
});
test("CF110 遊玩近兩週不能超過總時數",async()=>{
 const r=rig("#最近在玩\n##遊戲1\n[遊戲名]貓\n[總時長]0\n[近兩週時長]1.5\n[進度]20");const item=(await e.generateCheckPhoneSteam(r.id)).payload!.recentlyPlayed[0];assert.ok(item.recentHours<=item.totalHours);
});
test("CF111 留言 Karma 可以為負",async()=>{
 const r=rig(profile+"[Comment Karma]-5\n#Comments\n##留言1\n[正文]回覆");assert.equal((await e.generateCheckPhoneReddit(r.id)).payload?.profile.commentKarma,-5);
});
test("CF112 IG 有實際留言但摘要是零",async()=>{
 const r=rig(profile+"#貼文\n##貼文1\n[正文]散步\n[留言量]0\n[留言1使用者名稱]小雨\n[留言1內容]一起");const post=(await e.generateCheckPhoneInstagram(r.id)).payload!.posts[0];
 assert.equal(post.comments.length,1);assert.ok(post.commentCount>=post.comments.length);
});
test("CF113 抖音已有留言但計數為零",async()=>{
 const r=rig(profile+"#作品\n##貼文1\n[貼文標題]散步\n[留言量]0\n[留言1使用者名稱]小雨\n[留言1內容]一起");const work=(await e.generateCheckPhoneDouyin(r.id)).payload!.works[0];
 assert.equal(work.comments.length,1);assert.ok(work.commentCount>=work.comments.length);
});
test("CF114 抖音回覆指到被移除的空留言",async()=>{
 const r=rig(profile+"#作品\n##貼文1\n[貼文標題]散步\n[留言1使用者名稱]小雨\n[留言2使用者名稱]小風\n[留言2內容]一起\n[留言2回覆對象]留言1");
 const comments=(await e.generateCheckPhoneDouyin(r.id)).payload!.works[0].comments;
 assert.equal(comments.length,1);assert.ok(!comments[0].replyToCommentId||comments.some(x=>x.id===comments[0].replyToCommentId));
});
test("CF115 X 有誤的標題不能把他人的喜歡內容掛到自己名下",async()=>{
 const r=rig(profile+"#貼文\n##喜歡1\n[作者]阿星\n[正文]我的生日");const p=await e.generateCheckPhoneX(r.id);assert.equal(p.payload?.posts.length??0,0);
});
for(const [k,name,value,expected] of [["對照","Bilibili","4.5萬",45000],["對照","Youtube","１，２３４",1234],["CF116","Bilibili","４．５萬",45000],["CF117","Youtube","1 2",0]] as const)test(k+" 播放量 "+name+value,async()=>{
 const r=rig("#觀看記錄\n##影片1\n[標題]晚安\n[播放量]"+value);assert.equal((await e["generateCheckPhone"+name](r.id)).payload?.watchHistory[0].playCount,expected);
});
test("CF98 X 從姓名產生帳號不切破擴充漢字",async()=>{
 const r=rig("[暱稱]"+"林".repeat(11)+"𠮷\n#貼文\n##貼文1\n[正文]早安");const p=await e.generateCheckPhoneX(r.id);assert.equal(p.payload!.profile.handle.isWellFormed(),true);
});
