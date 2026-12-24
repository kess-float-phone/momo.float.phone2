// 線圈桌曆：月份格子、特別安排、接下來清單、短行程的字
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { CALENDAR_MONTH_ROWS, daysLabel, isSpecialItem, monthAt, monthDays, monthOffsetOf, upcomingSpecials } from "../../lib/calendar-month";
import { CALENDAR_HOUR_HEIGHT, eventTitleLines, layoutDayEvents } from "../../lib/calendar-layout";
import type { CalendarScheduleItem } from "../../lib/calendar-types";

const item = (over: Partial<CalendarScheduleItem>): CalendarScheduleItem => ({ id: "x", date: "2026-12-24", weekday: "", startTime: "10:00", endTime: "11:00", location: "", title: "事", colorKey: "blue", source: "generated", createdAt: "", updatedAt: "", ...over });

test("四週、五週、六週的月與跨年都排得進六列", () => {
    const rows = (year: number, month: number) => Math.max(...monthDays({ year, month }).map(day => day.row)) + 1;
    assert.equal(rows(2026, 1), 4); // 2026 年 2 月從週日開始，剛好四週
    assert.equal(rows(2026, 11), 5);
    assert.equal(rows(2027, 0), 6);
    for (let m = 0; m < 24; m++) assert.ok(rows(2026, m) <= CALENDAR_MONTH_ROWS);
    assert.deepEqual(monthAt("2026-12-31", 1), { year: 2027, month: 0 });
    assert.deepEqual(monthAt("2026-01-31", 1), { year: 2026, month: 1 }, "31 號不會跳過二月");
});

test("回到剛看的那個月；超出前後一年就停在邊界", () => {
    assert.equal(monthOffsetOf("2026-12-24", "2027-01-13"), 1);
    assert.equal(monthOffsetOf("2026-12-24", "2030-01-01"), 12);
    assert.equal(monthOffsetOf("2026-12-24", ""), 0);
});

test("自動排的不算特別；約好的、手動的才算", () => {
    assert.deepEqual([{}, { agreed: true }, { kind: "meetup" as const }, { source: "manual" as const }].map(over => isSpecialItem(item(over))), [false, true, true, true]);
});

test("接下來：依時間排、今天過完的不列、連假只列一次", () => {
    const map = new Map([
        ["2026-12-24", [item({ id: "done", source: "manual" }), item({ id: "later", source: "manual", startTime: "20:00", endTime: "21:00" }), item({ id: "auto" })]],
        ["2026-12-20", [item({ id: "past", source: "manual" })]],
        ["2026-12-27", [item({ id: "game", agreed: true })]],
    ]);
    const list = upcomingSpecials(map, "2026-12-24", 19 * 60, 20);
    assert.deepEqual(list.filter(entry => entry.kind === "item").map(entry => entry.kind === "item" && entry.item.id), ["later", "game"]);
    const holidays = list.filter(entry => entry.kind === "holiday").map(entry => entry.date);
    assert.deepEqual(holidays, ["2026-12-25", "2027-01-01"]);
    assert.deepEqual([0, 1, 3].map(daysLabel), ["今天", "明天", "3 天後"]);
});

test("30 分鐘的行程只放一行標題；長的留得下時間那行", () => {
    const out = layoutDayEvents([item({ startTime: "09:00", endTime: "09:30" }), item({ startTime: "12:00", endTime: "13:00" })]);
    assert.deepEqual(out.map(pos => pos.compact), [true, false]);
    const height = CALENDAR_HOUR_HEIGHT - 1;
    assert.ok(eventTitleLines(height) * 15 + 13 + 6 <= height);
});
