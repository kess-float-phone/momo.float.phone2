import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {upsertCalendarScheduleItem as add,loadCalendarWeekPlan as read} from "../../lib/calendar-storage";
import {sanitizeScheduleEmoji as emoji,getWeekDates,getWeekStartIso,parseIsoDate,normalizeTime,sortScheduleItems} from "../../lib/calendar-utils";
import {monthDays,agendaStateOf} from "../../lib/calendar-month";
const date="2024-02-29",week="2024-02-26",item={date,title:" 下班 ",location:" 家 ",startTime:"08:00",endTime:"09:00",source:"manual" as const};
test("control 跨年、週一、閏年、空清單、時段邊界",()=>{
 assert.equal(getWeekStartIso(parseIsoDate("2025-01-05")),"2024-12-30");
 assert.equal(getWeekDates(week)[4],"2024-03-01");assert.equal(monthDays({year:2025,month:1}).length,28);
 for(const t of ["","-1:00","24:00","０:００","0.1","0,000","1\n2"])assert.equal(normalizeTime(t),null);
 assert.equal(normalizeTime(" 0:00 "),"00:00");assert.deepEqual(sortScheduleItems([]),[]);
 assert.deepEqual([479,480,539,540].map(minute=>agendaStateOf(item,{date,minute})),["later","now","now","past"]);
});
test("D01 事項保留含膚色的完整職業表情",()=>assert.equal(emoji(" 👩🏽‍⚕️ "),"👩🏽‍⚕️"));
test("D02 詳情長度剛好截在表情中間時，不存孤立代理碼",()=>{
 add("user","qa",week,{...item,detail:"a".repeat(79)+"🙂"});
 const saved=read("user","qa",week)!.items[0];assert.equal(saved.title,"下班");
 assert.ok(saved.detail);assert.equal(saved.detail.isWellFormed(),true);
});
