import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {localFn} from "./extract";
import * as chat from "../../lib/chat-storage";
import * as chars from "../../lib/character-storage";
import * as versions from "../../lib/reply-versions";
import * as letters from "../../lib/future-letters";
import {withdrawHisLetters} from "../../lib/his-letters";
import {readReplyVersions} from "../../lib/reply-versions-store";
import {setLastSummarizedTimestamp} from "../../lib/memory-storage";
import {isCallStartMarker,isCallEndMarker} from "../../lib/call-marker";
import {silenceBefore} from "../../lib/follow-up-marks";
import {wantsNoCopy} from "../../lib/no-copy-rule";
const tick=()=>new Promise<any>(r=>setTimeout(r,6));
function setup(stamp="2024-03-01T00:01:00.000+08:00"){
 const {sid,id}=newChar();
 const ask=chat.pushChatMessage({sessionId:sid,role:"user",content:"明天見",createdAt:"2024-02-29T15:58:00.000Z"});
 const old=chat.pushChatMessage({sessionId:sid,role:"assistant",content:"舊話",createdAt:stamp});
 const letter={id:"letter-"+sid,characterId:id,writtenAt:"2024-03-01T10:00:00Z",deliverOn:"2035-07-01",title:"約定",body:"去海邊",own:true,delivered:false};
 return {sid,id,ask,old,letter};
}
function retry(sid:string,work:()=>Promise<void>,flushReveal=async()=>{}){
 return localFn("components/chat/chat-room.tsx","handleRetry",{
 ...letters,...versions,withdrawHisLetters,messages:chat.loadChatMessages(sid),session:chat.loadChatSessions().find(x=>x.id===sid),
 flushReveal,activeGenerationRuns:new Set(),isBackgroundReplyGenerating:()=>false,setActiveMessageId(){},syncMessagesFromStorage(){},
 cancelFollowUp(){},runManagedGeneration:work,triggerReply(){}
 });
}
test("V01 同一時刻的 +08 回覆已整理也要鎖",()=>{
 const {sid,id,old}=setup();
 setLastSummarizedTimestamp(id,"2024-02-29T16:01:00.000Z");
 versions.beginRegenerate(sid,old.id);chat.pushChatMessage({sessionId:sid,role:"assistant",content:"新話"});
 assert.equal(versions.finishRegenerate(sid),"new");
 assert.equal(versions.replyVersionView(sid)?.lock,"memory");
});
test("V02 還沒整理到的 -05 不應先鎖",()=>{
 const {sid,id,old}=setup("2024-02-29T22:00:00-05:00");
 setLastSummarizedTimestamp(id,"2024-03-01T01:00:00.000Z");
 versions.beginRegenerate(sid,old.id);chat.pushChatMessage({sessionId:sid,role:"assistant",content:"新話"});
 assert.equal(versions.finishRegenerate(sid),"new");
 assert.equal(versions.replyVersionView(sid)?.lock,undefined);
});
test("V03 換回舊版預覽與時間一致",()=>{
 const {sid,old}=setup();
 versions.beginRegenerate(sid,old.id);chat.pushChatMessage({sessionId:sid,role:"assistant",content:"新話",createdAt:"2025-01-01T00:00:00Z"});
 versions.finishRegenerate(sid);assert.equal(versions.switchReplyVersion(sid,0),true);
 const s=chat.loadChatSessions()[0];assert.equal(s.lastMessagePreview,"舊話");assert.equal(s.updatedAt,old.createdAt);
});
test("V04 重試失敗不能復活等待時刪除的別封信",async()=>{
 const {sid,old,letter}=setup();const other={...letter,id:"other",own:false,from:"user" as const};
 letters.saveFutureLetters([other]);
 await retry(sid,async()=>letters.saveFutureLetters([]))(old.id,true);
 assert.equal(chat.loadChatMessages(sid).at(-1)?.content,"舊話");assert.deepEqual(letters.loadFutureLetters(),[]);
});
test("V05 等播放結束期間重試目標不在時不要撤信",async()=>{
 const {sid,old,letter}=setup();letters.saveFutureLetters([letter]);
 await retry(sid,async()=>{},async()=>chat.deleteChatMessage(old.id))(old.id,true);
 assert.deepEqual(letters.loadFutureLetters().map(x=>x.id),[letter.id]);
});
test("V06 重試時關掉 App 下次也要還信",async()=>{
 const {sid,old,letter}=setup();letters.saveFutureLetters([letter]);
 let started=false;
 void retry(sid,()=>{started=true;return new Promise(()=>{})})(old.id,true);
 await tick();assert.ok(started);assert.ok(readReplyVersions(sid)?.pending);
 await versions.settleInterruptedRegenerations();assert.equal(chat.loadChatMessages(sid).at(-1)?.content,"舊話");
 assert.deepEqual(letters.loadFutureLetters().map(x=>x.id),[letter.id]);
});
test("對照 一般失敗還原同一輪未讀的信",async()=>{
 const {sid,old,letter}=setup();letters.saveFutureLetters([letter]);
 let during=-1;
 await retry(sid,async()=>{during=letters.loadFutureLetters().length})(old.id,true);
 assert.equal(during,0);assert.deepEqual(letters.loadFutureLetters().map(x=>x.id),[letter.id]);
});
test("V07 另一欄的頭像不可取消先選的自己頭像",async()=>{
 const {id}=newChar();const f="components/chat/chat-settings-panel.tsx";
 let own="";let finish!:(s:string)=>void;
 const a=new Promise<string>(r=>finish=r);
 const ctx={...chars,session:{contactId:id},avatarPickRef:{current:0},notifyAvatarChange:false,
 fileToAvatarDataUrl:(file:any)=>file,updateSession:(v:any)=>own=v.userAvatarOverride,setAvatarRevision(){}};
 const p=localFn(f,"updateOwnAvatar",ctx)(a);
 await localFn(f,"updateCharacterAvatar",ctx)("data:image/png;base64,AQ==");finish("data:image/png;base64,AA==");await p;
 assert.equal(chars.loadCharacters()[0].avatar,"data:image/png;base64,AQ==");assert.equal(own,"data:image/png;base64,AA==");
});
test("V08 兩個括號不構成一條撥號標記",()=>assert.equal(isCallStartMarker("[轉述][我發起了語音通話]","語音"),false));
test("V09 活動取消與通話不是掛斷標記",()=>assert.equal(isCallEndMarker("[活動取消了][稍後通話]"),false));
test("V10 回覆失敗時不能把留下的前半段改回舊字",()=>{
 const {sid}=newChar();
 chat.pushChatMessage({sessionId:sid,role:"user",content:"問"});
 const one=chat.pushChatMessage({sessionId:sid,role:"assistant",responseBatchId:"batch",content:"甲"});
 const two=chat.pushChatMessage({sessionId:sid,role:"assistant",responseBatchId:"batch",content:"乙"});
 versions.beginRegenerate(sid,two.id);chat.editChatMessage(one.id,"更正甲");
 assert.equal(chat.loadChatMessages(sid).at(-1)?.content,"更正甲");
 assert.equal(versions.finishRegenerate(sid),"restored");
 assert.deepEqual(chat.loadChatMessages(sid).slice(-2).map(x=>x.content),["更正甲","乙"]);
});
test("V11 重試同組後半，前半刪掉後換舊版不復活",()=>{
 const {sid}=newChar();
 chat.pushChatMessage({sessionId:sid,role:"user",content:"問"});
 const one=chat.pushChatMessage({sessionId:sid,role:"assistant",responseBatchId:"batch",content:"甲"});
 const two=chat.pushChatMessage({sessionId:sid,role:"assistant",responseBatchId:"batch",content:"乙"});
 versions.beginRegenerate(sid,two.id);chat.deleteChatMessage(one.id);
 chat.pushChatMessage({sessionId:sid,role:"assistant",content:"新乙"});
 versions.finishRegenerate(sid);versions.switchReplyVersion(sid,0);
 assert.ok(!chat.loadChatMessages(sid).some(x=>x.id===one.id));
});
test("對照 版本上限、無額外生成與收回後的引用",()=>{
 const {sid,old,ask}=setup();
 const after=chat.pushChatMessage({sessionId:sid,role:"assistant",content:"補",mediaData:{quoteMessageId:ask.id,quotePreview:ask.content} as any});
 versions.beginRegenerate(sid,after.id);
 for(let i=0;i<5;i++){
 if(i)versions.beginRegenerate(sid,chat.loadChatMessages(sid).at(-1)!.id);
 chat.pushChatMessage({sessionId:sid,role:"assistant",content:"版本"+i});
 versions.finishRegenerate(sid);
 if(i===0){chat.retractChatMessage(ask.id);assert.doesNotMatch(JSON.stringify(readReplyVersions(sid)),/明天見/)}
 }
 assert.equal(versions.replyVersionView(sid)?.count,5);assert.equal(versions.switchReplyVersion(sid,5),false);
 assert.equal(chat.loadChatMessages(sid)[1].id,old.id);
});
test("對照 追問只看當時前文，私聊不夾寫作要求",()=>{
 const row=(s:number,role:"user"|"assistant")=>({role,createdAt:new Date(1000*s).toISOString()});
 const m=[row(4,"user"),row(6,"assistant"),row(10,"user")];assert.equal(silenceBefore(m,1),2);
 assert.equal(wantsNoCopy(["chat","text"]),false);assert.equal(wantsNoCopy(["moments","post"]),true);
});
