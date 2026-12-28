import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {localFn} from "./extract";
import {normalizeTime,getWeekStartIso} from "../../lib/calendar-utils";
import {createCallLimiter as limiter,runWithCallLimit as run} from "../../lib/app-call-limiter";
const file="lib/custom-app-host-api.ts",cleanText=localFn(file,"cleanText");
const item=localFn(file,"normalizeCalendarItem",{cleanText,normalizeTime}),week=localFn(file,"normalizeWeekStart",{cleanText,getWeekStartIso});
const row={date:"2024-02-29",title:" 走走 ",start:"9:00",end:"10:00"};
test("control 閏日、空標題與失敗後釋放並行名額",async()=>{
 assert.equal(item(row).title,"走走");assert.throws(()=>item({...row,title:" "}),/title/);
 let now=0;const rule={maxConcurrent:1,maxPerWindow:2,windowMs:50},l=limiter(rule,()=>now);
 await assert.rejects(run(l,rule,"a",async()=>{throw Error("離線")}));
 await run(l,rule,"a",async()=>1);assert.deepEqual(l.tryAcquire("a"),{ok:false,reason:"rate"});
 now=50;assert.ok(l.tryAcquire("a").ok);
});
test("AP1 外部應用不能寫入不存在的 2 月 29 日",()=>assert.throws(()=>item({...row,date:"2025-02-29"})));
test("AP2 結束早於開始不能當有效同日行程",()=>assert.throws(()=>item({...row,end:"08:00"})));
test("AP3 非法週起始日不能當儲存索引",()=>assert.notEqual(week({...row,weekStart:"2025-99-99"}),"2025-99-99"));
