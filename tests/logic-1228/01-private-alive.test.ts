import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as alive from "../../lib/chat-alive";
import * as routine from "../../lib/char-routine";
import {getPresence,sleptForLabel} from "../../lib/char-presence";
import {getReplyHold,holdReplyIfNeeded,getWakeStatusLine,bypassReplyHoldOnce} from "../../lib/reply-hold";
import {characterRestingAt,mergeSleepIntoQuietWindow,timeZoneOffsetMinutes} from "../../lib/proactive-timing";
import {updateRestedTopics,reopensTopic} from "../../lib/rested-topics";
import {renderPrivateChatTailSection} from "../../lib/chat-engine";
import {buildPersonaAnchor,CONFLICT_ANCHOR_LINE} from "../../lib/persona-anchor";
import {loadCharacters} from "../../lib/character-storage";
import {loadChatSessions,pushChatMessage,loadChatMessages,retractChatMessage,type ChatMessage} from "../../lib/chat-storage";

const min=60000,hour=min*60;
const now=new Date("2024-02-29T01:00:00+08:00"),ms=+now;
function line(minutes:number,content="嗨",role="user",extra:any={}):ChatMessage{
  return {role,content,createdAt:new Date(ms+minutes*min).toISOString(),...extra} as ChatMessage;
}
function held(){
  const {sid,id}=newChar({timeZone:"Asia/Taipei"});
  routine.saveCharRoutine(id,{...routine.NO_ROUTINE,sleepStart:"23:00",sleepEnd:"07:00"});
  return {sid,id,hold:(rows:ChatMessage[])=>holdReplyIfNeeded(sid,id,rows,now)};
}
test("對照 週日跨週一的夜班到 02:00 前一刻，跨年後仍接續",()=>{
  const r=routine.normalizeCharRoutine({busy:[{label:"值班",start:"23:00",end:"02:00",days:[0]}]})!;
  const at=(t:string)=>routine.getRoutineState(r,new Date("2024-01-01T"+t+"+08:00"),"Asia/Taipei").kind;
  assert.equal(at("01:59:59"),"busy");assert.equal(at("02:00:00"),"free");
});
test("對照 安靜時段跨午夜相連可合併，分開維持原設定",()=>{
  const q={startMin:22*60,endMin:2*60,tzOffsetMin:0};
  assert.deepEqual(mergeSleepIntoQuietWindow(q,{startMs:2*hour,endMs:7*hour},0),{...q,endMin:420});
  assert.deepEqual(mergeSleepIntoQuietWindow(q,{startMs:3*hour,endMs:7*hour},0),q);
  assert.equal(timeZoneOffsetMinutes("Asia/Kathmandu",ms),345);
});
test("對照 兩則先放著，五分鐘內第三則叫醒",()=>{
  const c=held();const two=[line(-5),line(-1)];
  assert.equal(c.hold(two),true);assert.equal(c.hold([...two,line(0)]),false);
  assert.equal(getReplyHold(c.sid),null);
});
test("P122 未讀已收回的話不應湊足三則叫醒角色",()=>{
  const c=held();
  const m=pushChatMessage({sessionId:c.sid,...line(-3)});
  retractChatMessage(m.id);
  const [hidden]=loadChatMessages(c.sid);
  if(!hidden.retractedUnseen)throw Error("fixture");
  assert.equal(c.hold([hidden,line(-1),line(0)]),true);
});
test("P123 未來的拍一拍不能現在就叫醒他",()=>{
  assert.equal(held().hold([line(10,"拍了拍","user",{mediaType:"poke"})]),true);
});
test("P124 睡眠剛結束，下一次自動判定照常回時要一併撤掉舊標記",()=>{
  const c=held();const first=line(-1);
  if(!c.hold([first]))throw Error("fixture");
  const morning=new Date("2024-02-29T07:05:00+08:00");
  const wait=holdReplyIfNeeded(c.sid,c.id,[first,line(365)],morning);
  assert.deepEqual([wait,getReplyHold(c.sid)],[false,null]);
});
test("P125 作息改到別的時間，先前的睡眠標記不應繼續蓋過新設定",()=>{
  const c=held();const history=[line(0)];
  if(!c.hold(history))throw Error("fixture");
  routine.saveCharRoutine(c.id,{...routine.NO_ROUTINE,sleepStart:"03:00",sleepEnd:"07:00"});
  assert.deepEqual([c.hold(history),getPresence(c.id,now)?.status],[false,"online"]);
});
test("P126 時鐘往回調，尚未發生的叫醒事件不應寫進提示詞",()=>{
  const c=held();bypassReplyHoldOnce(c.sid);c.hold([line(0)]);
  assert.equal(getWakeStatusLine(c.sid,"Asia/Taipei",new Date(ms-hour)),null);
});
test("P127 未來傳來的文字不應被當成剛傳",()=>{
  assert.equal(routine.resolveRoutineNowMode([line(30)],now),"proactive");
});
test("P128 已過九分半、未滿十分鐘不應顯示睡眠長度",()=>{
  assert.equal(sleptForLabel(ms-599999,now),"");
});
test("P129 習慣中的午休能回覆但不應主動發訊息",()=>{
  const {id}=newChar({timeZone:"Asia/Taipei"});
  routine.saveCharRoutine(id,{...routine.NO_ROUTINE,busy:[{start:"12:00",end:"13:00",label:"午休",days:[]}]});
  const noon=ms+11*hour;
  assert.equal(getPresence(id,new Date(noon))?.status,"rest");
  assert.equal(characterRestingAt(id,noon),true);
});
test("P130 作息結束不應跟著查詢秒數偏移",()=>{
  const r={...routine.NO_ROUTINE,sleepStart:"23:00",sleepEnd:"07:00"};
  const t=new Date(ms+59999);
  const state=routine.getRoutineState(r,t,"Asia/Taipei");
  assert.equal(state.endsAt?.getTime(),ms+6*hour);
});
test("P131 跨美國夏令時間時應照角色當地的 07:00",()=>{
  const ny="America/New_York",before=new Date("2024-03-10T01:30:00-05:00");
  const end=routine.todayAtClock("07:00",before,ny);
  assert.equal(end.toISOString(),"2024-03-10T11:00:00.000Z");
});
test("P132 同一天凌晨到晚上 20 小時，不應提示已經隔天",()=>{
  const out=alive.buildNowBlock({userName:"安",now:new Date(ms+20*hour),userTimeZone:"Asia/Taipei",aiSelf:false,gap:{prevAt:now,gapMs:20*hour}});
  assert.doesNotMatch(out,/已經隔天/);
});
test("P133 取消過的另一件事不能阻止接續詢問未完的面試",()=>{
  const h=[line(-260,"我去面試"),line(-253,"晚餐取消了"),line(-250,"好","assistant"),line(0,"回來了")];
  assert.match(alive.buildFollowUpLine(h,"安"),/面試/);
});
test("P134 便利貼和面試只有時間詞相同不應當成同一件事",()=>{
  const h=[line(-251,"明天要去面試"),line(-250,"好","assistant"),line(0,"嗨")];
  assert.match(alive.buildFollowUpLine(h,"安","明天買牛奶"),/面試/);
});
test("P135 看過拒絕再收回，未讀的拒絕不應一直留在偏好中",()=>{
  const {id}=newChar();
  const item=line(-1,"不要再提搬家");
  assert.equal(updateRestedTopics([id],[item])[0]?.word,"搬家");
  assert.deepEqual(updateRestedTopics([id],[{...item,isRetracted:true,retractedUnseen:true}]),[]);
});
test("P136 只是說不想聊工作、想聊旅行，不能把工作解禁",()=>{
  assert.equal(reopensTopic("工作先放著，想聊旅行","工作"),false);
});
test("P137 兩個不同時區的時間戳要按先後解除禁提",()=>{
  const {id}=newChar();
  const a={...line(0,"別再提搬家"),createdAt:"2025-01-01T00:30:00+08:00"};
  const b={...line(0,"我們來聊搬家"),createdAt:"2024-12-31T23:00:00Z"};
  assert.ok(Date.parse(b.createdAt)>Date.parse(a.createdAt));
  assert.deepEqual(updateRestedTopics([id],[a,b]),[]);
});
function tail(key:"rhythm"|"personaAnchor",history:ChatMessage[]){
  newChar();
  return renderPrivateChatTailSection(key,{session:loadChatSessions()[0],character:loadCharacters()[0],history,now,aiSelf:false} as any).join("\n");
}
test("P138 收回的生氣內容不能讓提示詞判定正在吵架",()=>{
  const text=tail("personaAnchor",[line(0,"生氣！失望！分手！","user",{isRetracted:true,retractedUnseen:true})]);
  assert.ok(!text.includes(CONFLICT_ANCHOR_LINE),text);
});
test("P139 收回的長文不能讓角色覺得本輪突然講很多",()=>{
  const prior=[line(-5),line(-4,"好","assistant"),line(-3),line(-2,"好","assistant")];
  const hidden=line(-1,"好長的內容".repeat(10),"user",{isRetracted:true,retractedUnseen:true});
  assert.equal(tail("rhythm",[...prior,hidden,line(0)]),"");
});
test("P140 人設巨集必須原樣帶入含替換符號的使用者名",()=>{
  newChar({persona:"一直記得{{user}}的約定"});
  const text=buildPersonaAnchor({character:loadCharacters()[0],userName:"$&",aiSelf:false});
  assert.match(text,/一直記得\$&的約定/);
});
test("P141 只有生氣才用的語氣不該被擷取成日常口吻",()=>{
  newChar({personality:"只有吵架時才會對你說話很兇。平常說話溫柔。"});
  const text=buildPersonaAnchor({character:loadCharacters()[0],userName:"安",aiSelf:false});
  assert.doesNotMatch(text,/說話方式：.*很兇/);
});
test("P142 同一行加過自己的註解就不應被當成出廠原文",()=>{
  const custom=alive.LEGACY_CHAT_STYLE_RULE+" 但只對會議生效";
  assert.equal(alive.adaptChatOutputRules("chat_output_format",custom,false),custom);
});
