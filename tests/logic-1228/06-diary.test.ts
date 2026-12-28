import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeDiaryEntry as entry,saveDiaryEntries,loadDiaryEntries} from "../../lib/diary-entry-storage";
import {planDiaryTimer} from "../../lib/diary-entry-timer-plan";
const base={id:"a",characterId:"u",body:" 甲\r\n乙 "};
test("control 間隔毫秒、去重與已刪角色",()=>{
 const t=Date.parse("2024-12-31T23:59:00+08:00"),s={enabled:true,intervalHours:1,characterIds:["u","u","gone"],lastRunAtByCharacter:{u:new Date(t).toISOString()}};
 assert.deepEqual(planDiaryTimer(s,["u"],t+3599999).due,[]);assert.deepEqual(planDiaryTimer(s,["u"],t+3600000).due,["u"]);
 assert.equal(entry(base)?.body,"甲\n乙"); assert.equal(entry({...base,characterId:" "}),null);
});
test("J01 不同時區日記按實際時間新到舊",()=>{
 const early=entry({...base,createdAt:"2025-01-01T00:01:00+08:00"})!,later=entry({...base,id:"b",createdAt:"2024-12-31T23:30:00Z"})!;
 saveDiaryEntries([early,later]);assert.deepEqual(loadDiaryEntries().map(x=>x.id),["b","a"]);
});
test("J02 無標題時從內文取字不要切壞表情",()=>assert.ok(entry({...base,body:"a".repeat(19)+"🙂"})?.title.isWellFormed()));
