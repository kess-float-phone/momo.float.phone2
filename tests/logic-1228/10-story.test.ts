import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/memory-kit";
import {replaceStoryMessages as seed,loadStoryMessages as read,deleteStoryMessagesFrom as cut,editStoryMessage as edit,deleteStoryMessage as del,createOrGetStorySession as session,pushStoryMessage as push,loadStorySessions} from "../../lib/story-storage";
import {currentSummary} from "../../lib/story-continuity";
function row(sessionId:string,id:string,ms=0){return {sessionId,id,role:"assistant" as const,rawContent:"那一面紅磚牆",storySummary:"紅磚牆",createdAt:new Date(1e12+ms).toISOString()}}
test("control 正常時間順序刪除、其他角色隔離",()=>{
 seed("a",[row("a","a1"),row("a","a2",1)]);seed("b",[row("b","b1")]);cut("a","a2");assert.equal(read("a").length,1);assert.equal(read("b").length,1);
});
test("R01 同毫秒從第二則刪除，應保留第一則",()=>{
 seed("c",[row("c","c1"),row("c","c2")]);cut("c","c2");assert.deepEqual(read("c").map(m=>m.id),["c1"]);
});
test("R02 跨對話的舊刪除目標不應清空當前對話",()=>{
 seed("d",[row("d","d1")]);seed("e",[row("e","e1",1)]);cut("e","d1");assert.equal(read("e").length,1);
});
test("R03 兩次編輯後，舊摘要不應重新出現",()=>{
 seed("f",[row("f","f1")]);edit("f1","街角有白榕");assert.ok(read("f")[0].summaryStale);
 edit("f1","街角有白榕。");assert.doesNotMatch(currentSummary(read("f")[0]),/紅磚/);
});
test("R04 刪除唯一訊息也要移除會話預覽",()=>{
 const s=session("test");const m=push({sessionId:s.id,role:"user",rawContent:"已經刪除的文字"});del(m.id);
 assert.equal(read(s.id).length,0);assert.ok(!loadStorySessions().find(x=>x.id===s.id)?.lastMessagePreview);
});
