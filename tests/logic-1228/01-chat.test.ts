import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readChatDraft, saveChatDraft, installChatDraftKeeper } from "../../lib/chat-draft-keeper";
import { findMemberGroupByName } from "../../lib/group-action-target";
import { presenceIn, sawTopic, noteMemberChange } from "../../lib/group-membership";
import { formatChatUiTime, formatDayStamp, parseLooseDate } from "../../lib/chat-time";
import { splitParagraphs } from "../../lib/chat-bubble-split";
import { isGroupContinuation } from "../../lib/group-continue";

const stamp=(min:number)=>new Date(Date.UTC(2026,0,1,0,min)).toISOString();
const group={id:"g1",participantIds:["a"],memberChanges:[
 {id:"a",type:"leave" as const,at:stamp(2)}, {id:"a",type:"join" as const,at:stamp(4)}
]};
test("C01 離群期間有缺口，不能取得整個話題",()=>{
 const inGroup=presenceIn(group,[],"a","甲");
 assert.equal(inGroup(stamp(3)),false);
 assert.equal(sawTopic(group,"a","甲",{from:stamp(1),to:stamp(5)}),false);
});
test("C02 兩個群名正規化後相同，不能任取第一個當收件人",()=>{
 const a={id:"a",participantIds:["p"],groupName:"小組１",isGroup:true};
 const b={...a,id:"b",groupName:"小組1"};
 assert.equal(findMemberGroupByName([a],"p"," 小組1 ")?.id,"a");
 assert.equal(findMemberGroupByName([b],"other","小組1"),null);
 const result=[[a,b],[b,a]].map(xs=>findMemberGroupByName(xs,"p","小組1")?.id??null);
 assert.deepEqual(result,[null,null]);
});
test("C03 同一輸入框主動清空後，舊草稿不能再填回來",async()=>{
 const old=Object.getOwnPropertyDescriptor(globalThis,"document");
 Object.defineProperty(globalThis,"document",{value:new EventTarget(),configurable:true});
 let text="";const field={getText:()=>text,appendText:(s:string)=>{text+=s}};
 saveChatDraft("c",false,"試寫");
 const dispose=installChatDraftKeeper("c",false,()=>field);
 try{
  assert.equal(text,"試寫"); text="";
  await new Promise(r=>setTimeout(r,260));
  assert.equal(text,"");
 }finally{dispose();if(old)Object.defineProperty(globalThis,"document",old);else Reflect.deleteProperty(globalThis,"document");}
});
test("C04 跨夏令時間，列表和日期膠囊對昨天的判定應一致",t=>{
 const old=process.env.TZ;process.env.TZ="America/New_York";
 try{
  t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-11-02T12:00:00-05:00")});
  const at="2026-11-01T00:30:00-04:00";
  assert.equal(formatDayStamp(at),"昨天");
  assert.equal(formatChatUiTime(at),"昨天 00:30");
 }finally{t.mock.timers.reset();if(old)process.env.TZ=old;else delete process.env.TZ;}
});
test("C05 沒有年份的 2 月 29 日不能默默改成 3 月 1 日",()=>{
 const d=parseLooseDate("2/29 18:00",new Date(2025,2,2,12));
 assert.ok(Number.isNaN(+d)||(d.getMonth()===1 && d.getDate()===29),d.toString());
});
test("control 草稿、換行、群聊上限、工具訊息、跨年",()=>{
 const samples=[""," ","0","-2","0.01","1,000","０１","字".repeat(30000),"🙂"," a ","好\n明天"];
 for(const [i,s] of samples.entries()){
  saveChatDraft(String(i),false,s);assert.equal(readChatDraft(String(i),false),s.trim()?s:"");
  assert.equal(readChatDraft(String(i),true),"");assert.equal(readChatDraft("else",false),"");
 }
 assert.deepEqual(splitParagraphs(" 甲\n\n乙  "),["甲","乙"]);
 assert.equal(isGroupContinuation([]),true);
 assert.equal(isGroupContinuation([{role:"assistant",createdAt:stamp(0),mediaType:"tool_result"}]),false);
 for (const count of [0,1,199,200,201]) {
  const rows=Array.from({length:count},(_,i)=>({id:String(i),type:"join" as const,at:stamp(i)}));
  const result=noteMemberChange({memberChanges:rows,participantIds:[]},"b","join",stamp(300))!;
  assert.equal(result.length,Math.min(200,count+1));
 }
 assert.equal(formatDayStamp("2025-12-31T23:59:59",new Date("2026-01-01T00:00:00")),"昨天");
});

// #404 新增的模組，首輪基準尚無此檔。
import {existsSync} from "node:fs";
test("control 搜尋隱藏收回訊息的正文與標籤",{skip:!existsSync("lib/chat-search-text.ts")},async()=>{
 const {searchTextOf,searchHaystackOf}=await import("../../lib/chat-search-text");
 const m:any={role:"user",mediaType:"sticker",content:"原文",mediaData:{label:"原標籤"},isRetracted:true};
 for(const get of [searchTextOf,searchHaystackOf])assert.doesNotMatch(get(m),/原文|原標籤/);
});
test("C06 語音模型清單不可把底線拼寫的語音轉文字模型當合成模型",{skip:!existsSync("lib/voice-models.ts")},async()=>{
 const {pickVoiceModels}=await import("../../lib/voice-models");
 assert.deepEqual(pickVoiceModels({data:["tts-1","speech-to-text","speech_to_text"].map(id=>({id}))}),["tts-1"]);
});
