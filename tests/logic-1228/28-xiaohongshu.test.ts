import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/xiaohongshu-merge.test";
import {localFn} from "./extract";
const file="components/xiaohongshu/xiaohongshu-app.tsx";
const parse=localFn(file,"parseNotificationCountFromText",{parseCompactCountLabel:localFn(file,"parseCompactCountLabel")});
test("control 千分位、萬、通知角標 99/100",()=>{
 const badge=localFn(file,"formatBadgeCount");assert.deepEqual([99,100].map(x=>badge(x)),["99","99+"]);
 assert.equal(parse("等 1,200 人"),1200);assert.equal(parse("等 1.2 萬人"),12000);
});
test("XH1 全形通知人數不應退為 1",()=>assert.equal(parse("等１２人"),12));
test("XH2 超長純數字評論編號不能讓配號迴圈停在原地",()=>{
 // 與原 Set 相同，僅在連續查詢相同且已占用的鍵時用哨兵終止，避免卡死測試程序。
 class Watch extends Set<string>{
   prev?:string;
   has(k:string){const occupied=super.has(k);if(occupied)assert.notEqual(k,this.prev,"同一佔用鍵重試，next += 1 未前進");this.prev=k;return occupied}
 }
 const plan=localFn("lib/xiaohongshu-comment-ids.ts","planXiaohongshuCommentIds",{Set:Watch,parseGeneratedCommentRef:()=>null});
 assert.equal(plan("n",["n_comment_9007199254740992"],[{}]).length,1);
});
