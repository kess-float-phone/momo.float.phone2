import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {parseLetterInReply as parse} from "../../lib/letter-tag";
import {nextDay,zonedInstant} from "../../lib/letter-post";
const p=(v:string)=>parse("標題： 新年🙂 \r\n幾天後寄到："+v+"\r\n第一行\n第二行");
test("control 合法邊界、空白、換行、跨年閏日與夏令時間",()=>{
 assert.equal(p(" ") ,null);assert.equal(p(" 365 ")?.days,365);assert.equal(p("366")?.days,365);
 assert.equal(p("0")?.days,1);assert.equal(p("1")?.body,"第一行\n第二行");
 assert.equal(nextDay("2024-02-28"),"2024-02-29");assert.equal(nextDay("2024-12-31"),"2025-01-01");
 assert.equal(zonedInstant("2025-03-09",600,"America/New_York").toISOString(),"2025-03-09T14:00:00.000Z");
});
test("T01 負數不能當作同值正數",()=>assert.notEqual(p("-30")?.days,30));
test("T02 千分位不能只讀第一位",()=>assert.notEqual(p("1,000")?.days,1));
test("T03 小數天不能只取第一段當整天寄出",()=>assert.equal(p("2.9"),null));

test("T04 明確問的是轉帳，不能當成已問過時光信",async()=>{
 const {mentionsHisLetter}=await import("../../lib/letter-notices");
 assert.equal(mentionsHisLetter("上週的轉帳收到了嗎？","character"),false);
});
