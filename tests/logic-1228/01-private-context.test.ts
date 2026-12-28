import {newChar} from "../memory/helpers/memory-kit";
import assert from "node:assert/strict";
import test from "node:test";
import {saveChatOfflineTurns,getLastChatOfflineTurn,loadChatOfflineProjectionEntries,type ChatOfflineTurn} from "../../lib/chat-offline-storage";
import {buildOfflineBridgeMessages, BACK_TO_CHAT_HINT} from "../../lib/chat-offline-bridge";
import {clearStatusRegionConfig,saveStatusRegionConfig,getStatusRegionConfig,GLOBAL_CHAT_STATUS_REGION_ID as GLOBAL,DEFAULT_STATUS_REGION_CONFIG as defaults} from "../../lib/chat-status-region";
import {saveChatDraft,readChatDraft,installChatDraftKeeper} from "../../lib/chat-draft-keeper";
import {removeChatSessionCompletely} from "../../lib/chat-session-remove";
import {chatDb} from "../../lib/chat-db";
import {loadChatMessages,loadChatSessions,upsertImportedChatMessage,type ChatMessage} from "../../lib/chat-storage";
import {importChatTextLines} from "../../lib/chat-text-import";
import {setLastSummarizedTimestamp} from "../../lib/memory-storage";
import {prepareShortTermContext,loadNativeTimeline} from "../../lib/short-term-assembler";
import {lateMessageIds,noteLateMessage} from "../../lib/late-messages";
import {formatDayStamp,parseLooseDate} from "../../lib/chat-time";
import {dayStampRows} from "../../lib/chat-day-stamps";

const now=new Date("2025-01-01T00:00:00Z");
const ago=(h:number)=>new Date(+now-h*3600000).toISOString();
const turn=(sid:string,at:string):ChatOfflineTurn=>({id:"at-"+at,sessionId:sid,userContent:"我在這裡",assistantContent:"收到",summary:"一起聊天",summaryTag:"summary",createdAt:at});
function bridge(age:number,history:ChatMessage[]=[],input:Partial<ChatOfflineTurn>={}){
  const {sid}=newChar();
  saveChatOfflineTurns(sid,[{...turn(sid,ago(age)),...input}]);
  return buildOfflineBridgeMessages({sessionId:sid,now,userName:"甲",charName:"乙",noMeeting:false,history});
}
test("對照 24 與 72 小時邊界，超過 72 小時不接續",()=>{
  assert.equal(bridge(24).length,2);assert.equal(bridge(72).length,2);
  assert.deepEqual(bridge(72.001),[]);
});
test("P27 不能把明天才發生的事當成剛見完面",()=>{
  assert.deepEqual(bridge(-24),[]);
});
test("P28 角色已回過，40 則本人連發後不應把兩天前的線下又當第一次接續",()=>{
  const history=Array.from({length:41},(_,i)=>({id:"m"+i,sessionId:"s",content:"好",createdAt:ago(45-i),status:"sent",role:i?"user":"assistant"} as ChatMessage));
  assert.deepEqual(bridge(48,history.slice(0,40)),[]);
  assert.equal(bridge(48,history).includes(BACK_TO_CHAT_HINT),false);
});
test("P29 連同使用者文字的線下片段上限 1200 字",()=>{
  const [out]=bridge(1,[],{assistantContent:"雨".repeat(1190),userContent:"聲".repeat(120)});
  const prose=out.split("\n").slice(1).join("");
  assert.ok(prose.length<=1200,"不計標題及換行仍有 "+prose.length+" 字");
});
test("P30 截短使用者文字不能送出半個表情符號",()=>{
  const [out]=bridge(1,[],{userContent:"長".repeat(119)+"🥳"});
  assert.doesNotMatch(out,/[\uD800-\uDFFF]/u);
});
test("P31 跨年不同時區應按實際時刻選線下最後一輪",()=>{
  const {sid}=newChar();
  const a=turn(sid,"2025-01-01T00:30:00+08:00"),b=turn(sid,"2024-12-31T23:00:00Z");
  assert.ok(Date.parse(a.createdAt)<Date.parse(b.createdAt));
  saveChatOfflineTurns(sid,[a,b]);
  assert.equal(getLastChatOfflineTurn(sid)?.id,b.id);
});
test("P32 線下回憶的時間界線不能讓較早的跨年資料又進來",()=>{
  const {sid,id}=newChar();
  saveChatOfflineTurns(sid,[turn(sid,"2025-01-01T00:30:00+08:00")]);
  assert.equal(loadChatOfflineProjectionEntries(id,{afterTimestamp:"2024-12-31T23:00:00Z"}).length,0);
});
test("P33 全域關閉時單獨開啟原生狀態列要生效",()=>{
  const {sid}=newChar();
  saveStatusRegionConfig(GLOBAL,{...defaults,mode:"off"});
  try{
    assert.equal(getStatusRegionConfig(sid).mode,"off");
    saveStatusRegionConfig(sid,{...getStatusRegionConfig(sid),mode:"native"});
    assert.equal(getStatusRegionConfig(sid).mode,"native");
  }finally{clearStatusRegionConfig(sid);clearStatusRegionConfig(GLOBAL)}
});
test("P34 完整刪除會話後不能還讀到私聊草稿",t=>{
  const {sid}=newChar();
  t.mock.method(chatDb.messages,"where",()=>({equals:()=>({delete:async()=>0})}));
  saveChatDraft(sid,false,"還沒傳的字");
  removeChatSessionCompletely(sid);
  assert.equal(loadChatSessions().some(s=>s.id===sid),false);
  assert.equal(readChatDraft(sid,false),"");
});
test("P35 另一頁在背景存的草稿，空白頁回到前景不能刪掉",()=>{
  const {sid}=newChar();
  const before=Object.getOwnPropertyDescriptor(globalThis,"document");
  const page=Object.assign(new EventTarget(),{visibilityState:"visible"});
  Object.defineProperty(globalThis,"document",{value:page,configurable:true});
  const stop=installChatDraftKeeper(sid,false,()=>({getText:()=>"",appendText:()=>{}}));
  try{
    saveChatDraft(sid,false,"另一頁未送的字");
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(readChatDraft(sid,false),"另一頁未送的字");
  }finally{stop();if(before)Object.defineProperty(globalThis,"document",before);else Reflect.deleteProperty(globalThis,"document")}
});
test("P36 匯入早於整理進度的文字未加入遲到訊息清單",async t=>{
  const {sid,id}=newChar({},{skipSummarizedRaw:true,summarizedRawTail:1});
  t.mock.method(chatDb.messages,"put",async(m:ChatMessage)=>m.id);
  setLastSummarizedTimestamp(id,ago(1));
  upsertImportedChatMessage({id:"one",sessionId:sid,role:"user",createdAt:ago(2),content:"舊句一",status:"sent"});
  assert.equal(lateMessageIds(id).has("one"),true);
  await importChatTextLines([{speaker:"甲",content:"舊句二",time:Date.parse(ago(2))}],{"甲":"me"},loadChatSessions()[0]);
  const m=loadChatMessages(sid).find(m=>m.content==="舊句二")!;
  assert.ok(m);
  upsertImportedChatMessage({id:"three",sessionId:sid,role:"user",createdAt:ago(0),content:"新句",status:"sent"});
  const long=loadNativeTimeline(id,{afterTimestamp:ago(1),includeLateMessages:true});
  const short=prepareShortTermContext(id,"chat",{history:loadChatMessages(sid)}).truncatedHistory;
  const seen=(key:string)=>({queued:lateMessageIds(id).has(key),long:long.some(x=>x.id===key),short:short.some(x=>x.id===key)});
  assert.deepEqual(seen("one"),{queued:true,long:true,short:true});
  assert.deepEqual(seen(m.id),seen("one"));
});
test("P37 晚到私聊訊息用絕對時間與記憶進度比較",()=>{
  const {id}=newChar();
  setLastSummarizedTimestamp(id,"2024-12-31T23:00:00Z");
  noteLateMessage([id],{id:"earlier",createdAt:"2025-01-01T00:30:00+08:00"});
  assert.equal(lateMessageIds(id).has("earlier"),true);
});
test("對照 週日跨到週一，閏日與不存在的月日",()=>{
  const sunday=new Date(2024,11,29,23,59),monday=new Date(2024,11,30,0,0);
  assert.equal(formatDayStamp(sunday.toISOString(),monday),"昨天");
  assert.equal(dayStampRows([sunday,monday].map((d,index)=>({index,createdAt:d.toISOString()}))).size,2);
  assert.equal(parseLooseDate("2/29",now).getFullYear(),2024);
  assert.ok(Number.isNaN(+parseLooseDate("2/30",now)));
});
