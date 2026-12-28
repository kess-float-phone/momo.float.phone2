import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/reading-default-ink.test";
import {wrapTextToLines as wrap} from "../../lib/reading-line-wrap";
const width=(s:string)=>Array.from(s).length;
test("control 空文、前縮、剛好寬度、長文不漏字",()=>{
 assert.deepEqual(wrap("",3,width),[""]);assert.deepEqual(wrap("甲乙丙",3,width),["甲乙丙"]);
 assert.deepEqual(wrap("甲乙丙",3,width,1),["甲乙","丙"]);
 const long="🙂文字。".repeat(400);assert.equal(wrap(long,12,width).join(""),long);
});
test("RD1 表情與膚色不應拆到兩行",()=>assert.deepEqual(wrap("甲👍🏽",2,width),["甲","👍🏽"]));
test("RD2 標點回帶後仍需檢查行寬",()=>{
 const measure=(s:string)=>Array.from(s).reduce((n,c)=>n+(c==="甲"?3:c==="。"?2:1),0);
 assert.ok(wrap("a甲。",4,measure).every(s=>measure(s)<=4));
});
