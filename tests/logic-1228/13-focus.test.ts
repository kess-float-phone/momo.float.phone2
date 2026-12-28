import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/memory-kit";
import {startFocusSession as start,loadFocusSession as read,pauseFocusSession as pause,resumeFocusSession as resume,completeFocusSession as finish,fireFocusMoment as fire,loadFocusHistory as history,summarizeFocus as sum} from "../../lib/focus";
const now=Date.parse("2024-12-31T23:59:00+08:00");
test("control 暫停兩次、續跑、跨年、重複結算",()=>{
 const s=start("qa",1,"focus",now);pause(now+10);pause(now+20);resume(now+100);assert.equal(read()!.endAt,now+60090);
 assert.ok(finish(s.id,now+60090));assert.equal(finish(s.id,now+60090),null);
 const totals=sum(history(),new Date(now+60090));assert.equal(totals.days.length,7);assert.equal(totals.today,1);
});
test("Z01 沒有角色、未呼叫模型不應扣模型次數",async()=>{
 const s=start("missing",5);await fire(s.id,"start");assert.equal(read()?.calls,0);
});
