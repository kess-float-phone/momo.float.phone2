import test from "node:test";
import assert from "node:assert/strict";
import {kind,newChar,setModel} from "../memory/helpers/memory-kit";
import {pushChatMessage} from "../../lib/chat-storage";
import {loadBindingConfig, saveBindingConfig, saveUserIdentities} from "../../lib/settings-storage";
import {loadMemoryEntriesByType} from "../../lib/memory-storage";
import {runSummarizationPipeline} from "../../lib/memory-summarizer";
import {retractChatMessage,updateChatMessage,loadChatMessages} from '../../lib/chat-storage';
async function verify(answer:string,change?:'retract'|'edit'){
 saveUserIdentities([{id:"u1",name:"小滿",gender:"女",bio:""} as never]);
 const b=loadBindingConfig();saveBindingConfig({...b,globalDefaults:{...b.globalDefaults,userIdentityId:"u1"}});
 const {id,sid}=newChar();const ask="週五下班我去接你";
 const ms=["早安","早",ask,answer].map((content,i)=>pushChatMessage({sessionId:sid,role:i%2?"user":"assistant",content,createdAt:new Date(Date.now()-(90-i)*60000).toISOString()} as never));
 const item={importance:3,content:"小滿答應週五下班讓我去接",about_user:true,proof:[["T3",ask],["T4",answer]],without_user:""};
 setModel(p=>{
  if(kind(p)!=="sum")return "[]";
  if(change==="retract")retractChatMessage(ms[3].id);
  if(change==="edit") updateChatMessage(ms[3].id,{content:"我不要"});
  return JSON.stringify([item]);
 });
 const result=await runSummarizationPipeline(id,"阿澈");assert.equal(result.success,true,JSON.stringify(result));
 if(change){const last=loadChatMessages(sid).find(x=>x.id===ms[3].id);
 if(change==="edit"?last?.content!=="我不要":!last?.isRetracted)throw Error("測試訊息未變更");}
 return (await loadMemoryEntriesByType(id,"long_term")).map(x=>x.content);
}

import * as cog from "../../lib/memory-cognition";
import {findDuplicate} from "../../lib/memory-scoring";
async function rewrite(source:string,output:string,block:"promises"|"user_likes"="promises",edit=false){
 const {id}=newChar();
 if(edit)await cog.saveCognitionBlock(id,block,[{text:"週五去海邊",edited:true}]);
 setModel(()=>JSON.stringify({[block]:output?[{text:output,from:["N1"]}]:[]}));
 const result=await cog.rewriteCognition(id,"甲","- "+source);
 assert.equal(result.success,true,result.error);
 return (await cog.loadCognitionState(id))[block].map(i=>i.text);
}
const vow="小滿答應帶我去冰島";
test("對照 角色自己澆花、確實有答應",async()=>{
 assert.deepEqual(await rewrite("我在陽台澆花",vow),[]);
 assert.deepEqual(await rewrite(vow,vow),[vow]);
});
test("MX01 只換澆花的人不能因此作證",async()=>assert.deepEqual(await rewrite("小滿在陽台澆花",vow),[]));
test("MX02 第一次整理把明文拒絕記成答應",async()=>assert.deepEqual(await rewrite("小滿說她不答應帶我去冰島",vow),[]));
test("MX03 第一次整理把不喜歡記成喜歡",async()=>assert.deepEqual(await rewrite("小滿不喜歡在晚上喝紅茶","小滿喜歡在晚上喝紅茶","user_likes"),[]));
const after=(words:string)=>rewrite(words,"","promises",true);
test("對照 沒提到保留，真的取消能移掉",async()=>{
 assert.deepEqual(await after("我在陽台澆花"),["週五去海邊"]);
 assert.deepEqual(await after("週五去海邊取消了"),[]);
});
test("MX04 沒有取消，改過的約定仍應保留",async()=>assert.deepEqual(await after("週五去海邊沒有取消"),["週五去海邊"]));
test("MX05 不要取消，改過的約定仍應保留",async()=>assert.deepEqual(await after("週五去海邊不要取消"),["週五去海邊"]));
test("MX06 過兩天才要去，不是已去過",async()=>assert.deepEqual(await after("再過兩天就是週五去海邊的日子"),["週五去海邊"]));
test("MX07 已改過的兩條滿額時保留真正較晚那條",()=>{
 const items=[{text:"較早",edited:true,editedAt:"2026-01-01T01:00:00+08:00"},{text:"較晚",edited:true,editedAt:"2025-12-31T20:00:00Z"}];
 assert.deepEqual(cog.mergeCognitionBlock(items,["新約定"],2).map(x=>x.text),["較晚","新約定"]);
});
test("MX08 反證不能把同一偏好印證次數從 1 變成 2",()=>{
 const text="小滿喜歡在晚上喝紅茶";
 assert.equal(cog.mergeCognitionBlock([{text,seen:1,manual:true}],[],5,{evidence:["小滿不喜歡在晚上喝紅茶"]})[0].seen,1);
});
test("對照 簡答肯定與疑問",async()=>{assert.equal((await verify("好啊")).length,1);assert.deepEqual(await verify("可以嗎"),[])});
test("MX09 嗯，我不要",async()=>assert.deepEqual(await verify("嗯，我不要"),[]));
test("MX10 嗯，才不要",async()=>assert.deepEqual(await verify("嗯，才不要"),[]));
test("MX11 好啊才怪",async()=>assert.deepEqual(await verify("好啊才怪"),[]));
test("MX12 當然不要",async()=>assert.deepEqual(await verify("當然不要"),[]));
test("MX13 是嗎",async()=>assert.deepEqual(await verify("是嗎"),[]));
function dup(a:string,b:string){
 return findDuplicate({content:a,embedding:[1,0]},[{content:b,embedding:[1,0]}]);
}
test("MX14 中午跟跨日零點不能去重",()=>assert.equal(dup("我在 12:30 出門","我在 00:30 出門"),-1));
test("MX15 負號 U+2212 也代表負數",()=>assert.equal(dup("帳戶餘額 −300 元","帳戶餘額 300 元"),-1));
test("MX16 正負一千元不能因為千分位而合併",()=>assert.equal(dup("帳戶餘額 -1,000 元","帳戶餘額 1,000 元"),-1));
test("對照 8 點的上午下午與正負號",()=>{assert.equal(dup("我在 08:30 出門","我在 20:30 出門"),-1);assert.equal(dup("帳戶餘額 -300 元","帳戶餘額 300 元"),-1)});

test("MX17 等整理時收回唯一同意的好",async()=>assert.deepEqual(await verify("好","retract"),[]));
test("MX18 等整理時把好改成我不要",async()=>assert.deepEqual(await verify("好","edit"),[]));
