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
const acc=(id:number,title:string)=>"#帳戶"+id+"\n[名稱]"+title+"\n[類型]儲蓄\n[尾號]００１２\n[餘額]NT$200\n";
const movement=(who:string)=>"#流水1\n[標題]早餐\n[金額]- NT$50\n[帳戶]"+who;
test("CF118 全形尾號保留前導零",async()=>{
 const r=rig(acc(1,"卡"));assert.match((await e.generateCheckPhoneAssets(r.id)).payload!.accounts[0].maskedNumber,/0012|００１２/);
});
for(const [k,names,who] of [["CF119",["A","B"],"C"],["CF120",["A","A"],"A"]] as const)test(k+" 無法決定帳戶時不亂歸屬",async()=>{
 const r=rig(names.map((x,i)=>acc(i+1,x)).join("")+movement(who)),p=(await e.generateCheckPhoneAssets(r.id)).payload;
 assert.ok(!p?.activities[0]?.accountId);
});
test("CF121 第七帳戶被截但流水仍指向它",async()=>{
 const r=rig(Array.from({length:7},(_,i)=>acc(i+1,"卡"+i)).join("")+movement("卡6")),p=(await e.generateCheckPhoneAssets(r.id)).payload!;
 assert.ok(p.activities.every(a=>p.accounts.some(x=>x.id===a.accountId)));
});
const song="#最近播放1\n[歌名]測試項目\n[歌手]測試者\n";
const reading="#在讀1\n[書名]範例\n[作者]阿春\n";
const shopping="#推薦1\n[名稱]麵包";
const weibo="#首頁微博1\n[作者]小景\n[正文]小雨";
const xhs="#首頁筆記1\n[作者]小景\n[標題]帶傘\n[正文]小雨";
for(const [k,name,first,cut] of [
 ["CF122","Assets",acc(1,"A"),"#帳戶1"],
 ["CF123","Shopping",shopping,"#推薦1"],
 ["CF124","Shopping",shopping,"#訂單1"],
 ["CF125","Music",song,"#最近播放1\n[歌名]只有歌名"],
 ["CF126","Reading",reading,"#書摘1\n[書名]不存在\n[摘錄]沒有書"],
 ["CF127","Xiaohongshu",xhs,"#首頁筆記1"],
 ["CF128","Weibo",weibo,"#首頁微博1"]
])test(k+" "+name+" 無有效內容時保留舊結果",async()=>{
 const r=rig(first),go=e["generateCheckPhone"+name],old=await go(r.id);assert.ok(old.payload,name+" baseline");r.mock.reply=async()=>cut;
 const result=await go(r.id,old.payload);assert.equal(result.payload,null);
});
for(const [k,label,count] of [["對照","待收貨",1],["CF129","已收貨",0],["CF130","已完成配送",0],["CF131","待評價",0]] as const)test(k+" 待處理訂單 "+label,()=>{
 const result=e.normalizeShoppingPayload(e.parseShoppingBlockPayload("#訂單1\n[狀態]"+label+"\n[商品1名稱]餐具").parsed);
 assert.equal(result!.stats.pendingCount,count);
});
for(const [k,section,key,qty] of [["CF132","購物車","cart",7],["CF133","收藏","saved",11]] as const)test(k+" "+section+"筆數一致",()=>{
 const raw=Array.from({length:qty},(_,i)=>"#"+section+(i+1)+"\n[名稱]商品"+i).join("\n");
 const p=e.normalizeShoppingPayload(e.parseShoppingBlockPayload(raw).parsed)!;assert.equal(p.stats[key+"Count"],p[key+"Items"].length);
});
const book=reading+"#書架1\n[書名]範 例\n[作者]阿冬\n#筆記1\n[書名]範 例\n[標題]第一課\n[正文]第二本書";
test("CF134 書名有精確匹配時不應掛在別本同音書",async()=>{
 const r=rig(book);const p=(await e.generateCheckPhoneReading(r.id)).payload!;assert.equal(p.notes[0].bookId,p.libraryBooks[0].id);
});
test("CF135 移除書籍後也處理筆記",async()=>{
 const r=rig(Array.from({length:5},(_,i)=>"#在讀"+(i+1)+"\n[書名]示範"+i).join("\n")+"\n#筆記1\n[書名]示範4\n[標題]想法\n[正文]讀過了");
 const p=(await e.generateCheckPhoneReading(r.id)).payload!;assert.ok(p.notes.every(n=>p.currentBooks.some(b=>b.id===n.bookId)));
});
test("CF136 歌單連結不能指到已移除的曲目",async()=>{
 const r=rig(Array.from({length:17},(_,i)=>"#最近播放"+(i+1)+"\n[歌名]測試"+i+"\n[歌手]作者").join("\n")+"\n#歌單1\n[名稱]未命名\n[歌曲1]測試16");
 const p=(await e.generateCheckPhoneMusic(r.id)).payload!;assert.ok(p.playlists[0].trackIds.every(id=>p.recentTracks.some(t=>t.id===id)));
});
test("CF137 同一首收藏和最近狀態不同",async()=>{
 const r=rig(song+song.replace("最近播放","收藏歌曲"));const p=(await e.generateCheckPhoneMusic(r.id)).payload!;
 assert.equal(p.recentTracks[0].liked,p.likedTracks[0].liked);
});
for(const [k,label,type] of [["對照","發帖","post"],["CF138","影評","movie_review"],["CF139","書評","book_review"],["CF140","日記","diary"],["CF141","聽過","listened"],["CF142","想看","want_watch"],["CF143","想讀","want_read"]])test(k+" 豆瓣 "+label,async()=>{
 const r=rig("#動態1\n[類型]"+label+"\n[標題]雨\n[正文]一場小雨");const p=(await e.generateCheckPhoneDouban(r.id)).payload!;
 assert.equal(p.activities[0].type,type);
});
for(const [k,name,raw,collection] of [["CF144","Weibo",weibo,"homePosts"],["CF145","Xiaohongshu",xhs,"homeNotes"]])test(k+" "+name+" 留言數不低於可見留言",async()=>{
 const r=rig(raw+"\n[留言數]0\n[留言1作者]小雪\n[留言1內容]好");const p=(await e["generateCheckPhone"+name](r.id)).payload[collection][0];
 assert.equal(p.comments.length,1);assert.ok(p.commentCount>=p.comments.length);
});
test("CF146 小紅書調整過低收藏同時抹掉原本高讚數",async()=>{
 const r=rig(xhs+"\n[點讚]18000\n[收藏]1\n[留言數]5");const p=(await e.generateCheckPhoneXiaohongshu(r.id)).payload!.homeNotes[0];assert.equal(p.likeCount,18000);
});
test("CF147 小紅書新帳號零粉絲",async()=>{
 const r=rig("[粉絲]0\n[關注]0\n[讚藏]0\n"+xhs);const p=(await e.generateCheckPhoneXiaohongshu(r.id)).payload!;assert.equal(p.profile.followerCount,0);
});
test("CF148 小紅書未讀對應的是被截掉的末句",async()=>{
 const r=rig("#訊息1\n[名稱]阿章\n"+Array.from({length:11},(_,i)=>"[訊息"+(i+1)+"作者]阿章\n[訊息"+(i+1)+"方向]"+(i===10?"incoming":"outgoing")+"\n[訊息"+(i+1)+"正文]句"+i).join("\n"));
 const row=(await e.generateCheckPhoneXiaohongshu(r.id)).payload!.messageThreads[0];assert.equal(row.unread,row.messages.at(-1)?.direction==="incoming");
});
test("CF149 小紅書沒有暱稱時不該抹除作者",async()=>{
 const r=rig(xhs.replace("小景","甲"));const p=(await e.generateCheckPhoneXiaohongshu(r.id)).payload!.homeNotes[0];assert.equal(p.authorName,"甲");
});
test("對照 簡訊發送者、發送方與布林值",async()=>{
 const r=rig("##對話串1\n[發送者]客服\n[未讀]true\n[靜音]false\n[訊息1發送方]自己\n[訊息1正文]收到了");
 const t=(await e.generateCheckPhoneMessages(r.id)).payload!.threads[0];assert.deepEqual([t.sender,t.unread,t.muted,t.messages[0].direction],["客服",true,false,"outgoing"]);
});
