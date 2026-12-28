import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {loadCharacters} from "../../lib/character-storage";
import {assemblePromptPayload,isWorldBookEntryActivated,testRegexRule} from "../../lib/llm-prompt-assembler";
import {pushChatMessage,retractChatMessage,loadChatMessages,upsertImportedChatMessage} from "../../lib/chat-storage";
import {prepareShortTermContext,setDirectChatBudgetWalkForTest} from "../../lib/short-term-assembler";
import {setLastSummarizedTimestamp} from "../../lib/memory-storage";
import {chatDb} from "../../lib/chat-db";

const secret="薄荷密語", added="測試用追加段";
function prompt({hidden=false,macro="",sample="",text=secret,entry={},extra={},rules=[] as any[]}={}){
  const {id,sid}=newChar({timeZone:"America/New_York",personality:"溫和耐心",exampleDialogue:sample});
  const m=pushChatMessage({sessionId:sid,role:"user",content:text,...extra});
  if(hidden) retractChatMessage(m.id);
  const history=loadChatMessages(sid);
  if(hidden) assert.ok(history[0].isRetracted && history[0].retractedUnseen);
  const ctx=prepareShortTermContext(id,"chat",{history});
  const prompts:any[]=["charDescription","charPersonality","worldInfoAfter","shortTermMemory"].map(identifier=>({identifier,enabled:true,marker:true,role:"system",content:""}));
  if(macro) prompts.push({identifier:"test",enabled:true,role:"system",content:macro});
  const messages=assemblePromptPayload({character:loadCharacters()[0],history:ctx.truncatedHistory,
    unifiedRecentItems:ctx.unifiedRecentItems,worldBookCrossAppContext:ctx.wbCrossAppContext,
    preset:{prompts} as never,regexes:rules,worldBooks:[{id:"book",entries:[{uid:1,position:1,content:added,key:secret,...entry}]}] as never,
    timeAware:false,skipAiSelfBlock:true});
  return messages.map(m=>m.content).join("\n");
}
test("對照 角色卡人設、性格與示例都進正文，示例獨有的字不開世界書",()=>{
  const out=prompt({sample:"{{char}}：嗯…"+secret,text:"早安"});
  for(const term of ["艦長","溫和耐心","阿澈：嗯…"+secret,"早安"])assert.ok(out.includes(term),out);
  assert.equal(out.includes(added),false);
});
test("對照 正常對話能觸發，停用或機率 0 的關鍵字條目不觸發",()=>{
  assert.ok(prompt().includes(added));
  for(const entry of [{disable:true},{probability:0,useProbability:true}])assert.equal(prompt({entry}).includes(added),false);
});
test("P38 未讀就收回的關鍵字不可開啟世界書",()=>{
  const out=prompt({hidden:true});
  assert.equal(out.includes(secret),false);
  assert.equal(out.includes(added),false);
});
test("P39 最後一句巨集不可還原未讀就收回的話",()=>{
  const macro="最後一句 {{lastUserMessage}} / {{lastMessage}}";
  assert.ok(prompt({macro}).includes(secret+" / "+secret));
  assert.equal(prompt({hidden:true,macro}).includes(secret),false);
});
test("P40 正規式裡的次數範圍不能在逗點處斷開",()=>{
  const key="^a{1,3}$";
  assert.ok(new RegExp(key).test("aa"));
  assert.ok(isWorldBookEntryActivated({key,use_regex:true} as never,"aa"));
});
test("P41 常駐條目也要遵守已勾選的 0% 機率",()=>{
  assert.equal(prompt({entry:{constant:true,useProbability:true,probability:0},text:"早"}).includes(added),false);
});
test("P42 不存在的第 2 組不可複製完整輸入",()=>{
  const run=(findRegex:string)=>testRegexRule({findRegex,replaceString:"$2"} as never,"axb").output;
  assert.equal(run("/(a)(x)/g"),"xb");
  assert.equal(run("/x/g"),"ab");
});
import {loadNativeTimeline} from "../../lib/short-term-assembler";
test("P43 只處理最新一則的提示詞正則應以深度 0 命中",()=>{
  const out=(maxDepth:number)=>prompt({text:"測試標記",rules:[{rules:[{placement:[1],promptOnly:true,historyOnly:true,findRegex:"測試標記",replaceString:"替換完成",maxDepth}]}]});
  assert.ok(out(1).includes("替換完成"));
  assert.ok(out(0).includes("替換完成"));
});
test("P44 私聊與記憶時間線對同一張卡使用指定的歷史文字",()=>{
  const extra={mediaType:"app_card",mediaData:{appHistoryText:"留給角色的摘要",appCardBody:"長篇卡片內容"}};
  const out=prompt({text:"",extra});
  assert.ok(out.includes("留給角色的摘要"));
  const timeline=loadNativeTimeline(loadCharacters()[0].id);
  assert.equal(timeline.length,1);
  assert.match(timeline[0].content,/留給角色的摘要/);
});
test("P45 線下取用私聊，往回讀到整理界線不能漏掉尚未整理的晚到訊息",t=>{
  const {id,sid}=newChar({},{skipSummarizedRaw:true,summarizedRawTail:1,shortTermTokenBudget:12000});
  const at=(i:number)=>new Date(Date.UTC(2025,1,1,0,i)).toISOString();
  setLastSummarizedTimestamp(id,at(1));
  t.mock.method(chatDb.messages,"put",async(m:any)=>m.id);
  upsertImportedChatMessage({id:"late",sessionId:sid,role:"user",createdAt:at(0),content:"補回那一天",status:"sent"});
  for(let i=2;i<12;i++) pushChatMessage({sessionId:sid,role:"user",content:"今天"+i,createdAt:at(i)});
  const included=()=>JSON.stringify(prepareShortTermContext(id,"chat",{includeDirectChatEntries:true}).unifiedRecentItems).includes("補回那一天");
  const fast=included();
  try{
    setDirectChatBudgetWalkForTest(false);
    assert.ok(included());
    assert.equal(fast,true);
  }finally{setDirectChatBudgetWalkForTest(true)}
});
import {saveCharacters} from "../../lib/character-storage";
import {MacroEngine} from "../../lib/macro-engine";
test("P50 其他角色名單不應排除編號不同的同名角色",()=>{
  newChar();
  const me=loadCharacters()[0];
  saveCharacters([me,{...me,id:"another"},{...me,id:"third",name:"山貓"}]);
  assert.equal(loadCharacters().length,3);
  const names=new MacroEngine(me.name,"我").expand("{{realCharacterList}}").split("、");
  assert.ok(names.includes("山貓"));
  assert.equal(names.filter(x=>x===me.name).length,1);
});
test("P51 關閉時間感知後，角色時間巨集不該單獨留下時區",()=>{
  const out=prompt({macro:"時區【{{characterTimeZone}}】時間【{{characterTime}}】"});
  assert.ok(out.includes("時間【】"));
  assert.ok(out.includes("時區【】"));
});
