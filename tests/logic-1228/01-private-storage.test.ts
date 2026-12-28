import { newChar } from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharacters } from "../../lib/character-storage";
import { chatDb } from "../../lib/chat-db";
import {
  pushChatMessage, loadChatMessages, loadChatSessions, saveChatSessions,
  deleteChatMessage, deleteChatMessagesByIds, retractChatMessage, deleteChatSession,
  deleteChatMessagesFrom, restoreChatMessages, takeSavedMessageCount, compareChatMessages,
  type ChatMessage
} from "../../lib/chat-storage";
import { DELETED_PREVIEW, quoteHead } from "../../lib/chat-line-notes";
import { findUserAvatarChangeIntent, inferAvatarDecisionFromReply } from "../../lib/chat-avatar-intent";
import { pushLetterNotice } from "../../lib/letter-notices";
import { searchHaystackOf, searchTextOf } from "../../lib/chat-search-text";
import { localFn } from "./extract";

const panel = "components/chat/chat-settings-panel.tsx";
const isSearchHiddenMessage = localFn(panel, "isSearchHiddenMessage");
// system_instruction 不在視覺媒體清單。兩條分支都必須先走隱藏判斷。
const visible = localFn(panel, "isSearchVisibleMessage", {
  isSearchHiddenMessage, searchTextOf, SEARCH_VISUAL_MEDIA_TYPES: new Set()
});
const visibleText = (m: ChatMessage) => visible(m) ? [searchHaystackOf(m),searchTextOf(m)] : ["",""];
const at = (day:number) => new Date(Date.UTC(2024,1,day,23,59)).toISOString();

test("P01 私聊搜尋不能提前看到尚未送達的信",()=>{
  const {id,sid}=newChar();
  pushLetterNotice({characterId:id,letterId:"A",event:"wrote",at:new Date(at(29)),name:"阿澈",told:"月台上的手寫信"});
  const [m]=loadChatMessages(sid);
  assert.equal(m.mediaData?.letterEvent,"wrote");
  assert.equal(localFn("components/chat/chat-room.tsx","isHiddenChatFlowMessage")(m),true);
  assert.deepEqual(visibleText(m),["",""]);
});
test("P02 可見的系統通知不應顯示或命中隱藏指令",()=>{
  const {sid}=newChar();
  const m=pushChatMessage({sessionId:sid,role:"system",mediaType:"system_instruction",
    content:"你修改了他的備註\n<hidden-system>舊暱稱和模型指令</hidden-system>"});
  const [index,text]=visibleText(m);
  assert.ok(index.includes("修改了"));
  assert.deepEqual([index.includes("舊暱稱"),text],[false,"你修改了他的備註"]);
});
test("對照 已收回的純文字在搜尋與顯示都已遮蔽",()=>{
  const {sid}=newChar();
  retractChatMessage(pushChatMessage({sessionId:sid,role:"user",content:"月台"}).id);
  assert.equal(visibleText(loadChatMessages(sid)[0]).join("").includes("月台"),false);
});
function quoted(batch:boolean) {
  const {sid}=newChar();
  const m=pushChatMessage({sessionId:sid,role:"assistant",content:"門牌 543"});
  pushChatMessage({sessionId:sid,role:"user",content:"好",mediaType:"quote",
    mediaData:{quoteMessageId:m.id,quotePreview:m.content,quoteRole:m.role}});
  if(batch) deleteChatMessagesByIds(sid,[m.id]); else deleteChatMessage(m.id);
  const left=loadChatMessages(sid);
  assert.equal(left.length,1);
  return [left[0].mediaData?.quotePreview,quoteHead(left[0],()=>"阿澈")];
}
const clean=[DELETED_PREVIEW,"（回覆較早的一則訊息）"];
test("對照 多選刪除清理引用",()=>assert.deepEqual(quoted(true),clean));
test("P03 單刪也要清掉引用預覽和角色讀到的原文",()=>assert.deepEqual(quoted(false),clean));

function avatar(retract:boolean, raw:string) {
  const {sid,id}=newChar();
  const pic=pushChatMessage({sessionId:sid,role:"user",mediaType:"image",mediaUrl:"https://example.invalid/portrait.png",content:"照片"});
  pushChatMessage({sessionId:sid,role:"user",content:"把這張換成頭像"});
  if(retract) retractChatMessage(pic.id);
  pushChatMessage({sessionId:sid,role:"assistant",content:"好",rawResponseText:raw});
  return loadCharacters().find(c=>c.id===id)?.avatar;
}
test("對照 同意、拒絕頭像各走一次",()=>{
  assert.equal(avatar(false,"[接受頭像推薦]"),"https://example.invalid/portrait.png");
  assert.equal(avatar(false,"[拒絕頭像推薦]"),null);
});
test("P04 收回的照片不應被遲到的回覆套成頭像",()=>{
  assert.equal(avatar(true,"[接受頭像推薦]"),null);
});
test("P05 同時有接受和拒絕標記時儲存端應與解析端同樣優先拒絕",()=>{
  const raw="[接受頭像推薦]\n[拒絕頭像推薦]";
  assert.equal(inferAvatarDecisionFromReply(raw),"declined");
  assert.equal(avatar(false,raw),null);
});
function recent(minutes:number,replies:number) {
  const {sid,id}=newChar();
  const image=pushChatMessage({sessionId:sid,role:"user",mediaType:"image",mediaUrl:"test://a",content:"圖",createdAt:at(29)});
  for(let i=0;i<replies;i++) pushChatMessage({sessionId:sid,role:"assistant",responseBatchId:"b"+i,content:"嗯",createdAt:at(29)});
  pushChatMessage({sessionId:sid,role:"user",content:"把這張換成頭像",createdAt:new Date(Date.parse(image.createdAt)+minutes*60000).toISOString()});
  return !!findUserAvatarChangeIntent(loadChatMessages(sid),sid,id);
}
test("對照 跨閏日跨月，上一輪圖片剛好 30 分鐘及超時",()=>{
  assert.equal(recent(30,1),true); assert.equal(recent(31,1),false);
});
test("P06 連發圖文沒有角色插話時也要遵守 30 分鐘",()=>assert.equal(recent(31,0),false));
test("P07 同一編號的補送只記一次訊息、未讀和記憶計數",()=>{
  const {id,sid}=newChar();
  const m={sessionId:sid,role:"assistant" as const,id:"fixed-"+sid,content:"一件事"};
  pushChatMessage(m); pushChatMessage(m);
  assert.deepEqual([loadChatMessages(sid).length,loadChatSessions()[0].unreadCount,takeSavedMessageCount(id)],[1,1,1]);
});
test("P08 三份同角色私聊依時間依次勝出，三條舊訊息都必須可達",()=>{
  const {sid,id}=newChar();
  const rooms=[0,1,2].map(i=>({...loadChatSessions()[0],id:sid+"-"+i,contactId:id,updatedAt:at(27+i)}));
  rooms.forEach((s,i)=>pushChatMessage({sessionId:s.id,role:"user",content:String(i),createdAt:s.updatedAt}));
  saveChatSessions(rooms);
  assert.deepEqual(loadChatSessions().map(s=>s.id),[rooms[2].id]);
  assert.deepEqual(loadChatMessages(rooms[2].id).map(m=>m.content).sort(),["0","1","2"]);
});
test("P09 過期信件補送不能讓私聊清單時間倒退",()=>{
  const {id,sid}=newChar();
  pushChatMessage({sessionId:sid,role:"user",content:"今晚",createdAt:at(30)});
  pushLetterNotice({characterId:id,letterId:"late",event:"reply",at:new Date(at(29)),name:"阿澈"});
  assert.equal(loadChatSessions()[0].updatedAt,at(30));
});
test("P10 重試中刪除房間，重試失敗不能把舊訊息寫回已刪會話",t=>{
  // Node 沒有 IndexedDB，只代替 deleteChatSession 的 Dexie 索引刪除，完整執行快取和移除流程。
  t.mock.method(chatDb.messages,"where",()=>({equals:()=>({delete:async()=>0})}));
  const {sid}=newChar();
  const m=pushChatMessage({sessionId:sid,role:"assistant",content:"舊訊息"});
  const back=deleteChatMessagesFrom(m.id);
  deleteChatSession(sid);
  pushChatMessage({sessionId:sid,role:"assistant",content:"晚來的新訊息"});
  assert.equal(loadChatMessages(sid).length,0);
  restoreChatMessages(back);
  assert.deepEqual(loadChatMessages(sid).map(x=>x.content),[]);
});
test("P11 同一批新舊格式混排，排序不得形成循環",()=>{
  const {sid}=newChar();
  const base=pushChatMessage({sessionId:sid,role:"user",content:"a"});
  const [a,b,c]=[0,1,2].map(i=>({...base,id:"abc"[i],createdAt:at([29,27,28][i]),order:[1,2,undefined][i]}));
  assert.ok(compareChatMessages(a,b)<0 && compareChatMessages(b,c)<0);
  assert.ok(compareChatMessages(a,c)<0,"a < b < c，卻排出 c < a");
});
test("P12 清空最後一則後不能還有未讀",()=>{
  const {sid}=newChar();
  const m=pushChatMessage({sessionId:sid,role:"assistant",content:"最後一則"});
  assert.equal(loadChatSessions()[0].unreadCount,1);
  deleteChatMessagesByIds(sid,[m.id]);
  assert.equal(loadChatMessages(sid).length,0);
  assert.equal(loadChatSessions()[0].unreadCount,0);
});
