import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {deleteChatMessage, pushChatMessage, retractChatMessage, loadChatMessages} from "../../lib/chat-storage";
import {buildFeelingLine,keepFeeling,looksEmotional} from "../../lib/feeling-aftermath";
import {readFeelingMark} from "../../lib/feeling-mark";
import {correctionsIn,correctionLines} from "../../lib/her-corrections";
import {normalizeReplyCount} from "../../lib/reply-count";
const say=(sessionId:string,content:string,role="user")=>pushChatMessage({sessionId,content,role,createdAt:new Date().toISOString()} as never);
function turn(){
 const {id,sid}=newChar();
 const user=say(sid,"我的信被偷看了");
 keepFeeling(id,[user],{feeling:"生氣",why:"信被偷看",weight:2});
 const answer=say(sid,"太過分了","assistant");
 return {user,answer,sid,live:()=>buildFeelingLine(id,"阿澈",loadChatMessages(sid))};
}
test("對照 仍在的回覆有效，刪除後沒有其他回覆時失效",()=>{
 const {answer,live}=turn();assert.match(live(),/信被偷看/);
 deleteChatMessage(answer.id);assert.equal(live(),"");
});
test("C01 刪掉情緒來源回覆，後面回了別的事不應復活",()=>{
 const {answer,sid,live}=turn();deleteChatMessage(answer.id);
 assert.equal(live(),"");say(sid,"早飯吃了嗎");say(sid,"吃了","assistant");assert.equal(live(),"");
});
test("C02 使用者收回的原句不應在心情提示暴露",()=>{
 const {user,live}=turn();retractChatMessage(user.id);assert.doesNotMatch(live(),/信被偷看/);
});
test("C03 收回的狀態值不能觸發情緒偵測",()=>{
 const lines=[1,16].map((value,i)=>({role:"assistant",content:"晴天",stateValues:[{value,name:"情緒"}],isRetracted:i===1}));
 assert.equal(looksEmotional(lines as never),false);
});
test("C04 輕重有千分位不能當成一級",()=>assert.equal(readFeelingMark("嗯\n〔餘波：傷心｜吵架｜1,000〕").mark,null));
test("對照 空白與全形情緒及回覆則數兩端",()=>{
 assert.equal(readFeelingMark("〔餘波：傷心｜吵架｜ ３ 〕").mark?.["weight"],3);
 assert.equal(readFeelingMark("〔餘波：傷心｜吵架｜ 2.5 〕").mark,null);
 for(const x of [0,-1,1.9,20,21,NaN,"１２","1,000"," 😀\n"])assert.equal(normalizeReplyCount({min:x}).min,x===20||x===21?20:1);
});
function rule(text:string){const {id,sid}=newChar();return correctionLines([say(sid,text)],id).join("\n")}
test("C05 明天的電影取消是取消約定",()=>assert.match(rule("我們明天的電影約會取消了"),/取消一件事/));
test("C06 不是開玩笑不能忽略取消",()=>assert.match(rule("我不是開玩笑，考試取消了"),/取消一件事/));
test("C07 不要取消不是取消",()=>assert.doesNotMatch(rule("拜託不要取消明天的約會"),/取消一件事/));
test("C08 問句和語尾標點不應改成確定取消",()=>assert.doesNotMatch(rule("考試取消了嗎。"),/取消一件事/));
test("C09 引用別人開玩笑不能撤銷自己上一則取消",()=>{
 const {sid}=newChar();
 assert.equal(correctionsIn([say(sid,"考試取消了"),say(sid,"他回我「開玩笑」")]).some(c=>c.kind==="cancel"),true);
});
test("對照 真的取消、反悔、故事和問句",()=>{
 assert.match(rule("考試取消了"),/取消一件事/);
 for(const text of ["故事裡的考試取消了","考試取消了嗎？","考試沒有取消"])assert.doesNotMatch(rule(text),/取消一件事/);
 const {sid}=newChar();assert.deepEqual(correctionsIn([say(sid,"考試取消了"),say(sid,"考試沒有取消")]).filter(c=>c.kind==="cancel"),[]);
});
