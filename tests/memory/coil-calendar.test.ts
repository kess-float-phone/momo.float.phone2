// 線圈桌曆：月份格子、當天行程、哪些算跟她的約定、短行程的字
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { agendaStateOf, CALENDAR_MONTH_ROWS, dayForMonth, monthAt, monthDays, monthOffsetOf, monthRowCount } from "../../lib/calendar-month";
import { dropFalsePromises, isUnagreedUserPlan, isUserPromise } from "../../lib/schedule-user-plan";
import { buildUserPlanRules } from "../../lib/calendar-engine";
import { CALENDAR_HOUR_HEIGHT, eventTitleLines, layoutDayEvents } from "../../lib/calendar-layout";
import { readFileSync } from "node:fs";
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

test("換月：本月選今天、其他月選 1 號；列數照實際週數", () => {
    assert.equal(dayForMonth("2026-12-24", 0), "2026-12-24");
    assert.equal(dayForMonth("2026-12-24", 1), "2027-01-01");
    assert.deepEqual([[2026, 1], [2026, 11], [2027, 0]].map(([year, month]) => monthRowCount({ year, month })), [4, 5, 6]);
});

test("當天行程：過了、正在、還沒", () => {
    const now = { date: "2026-12-24", minute: 10 * 60 + 30 };
    assert.deepEqual([item({ startTime: "09:00", endTime: "10:30" }), item({}), item({ startTime: "10:31" }), item({ date: "2026-12-23" }), item({ date: "2026-12-25" })].map(entry => agendaStateOf(entry, now)), ["past", "now", "later", "past", "later"]);
});

const same = { names: ["溫以寧"], others: ["許野"], canMeet: true };
const cross = { ...same, canMeet: false };
test("跨世界：見面約定不成立，線上約好的才算；手動加的一律算", () => {
    const dinner = item({ kind: "meetup", title: "跟溫以寧吃晚餐" });
    assert.equal(isUserPromise(dinner, same), true);
    assert.equal(isUserPromise(dinner, cross), false);
    assert.equal(isUnagreedUserPlan(dinner, cross), true, "讀給模型時標成他的打算");
    assert.equal(isUserPromise(item({ agreed: true, title: "跟溫以寧打遊戲" }), cross), true);
    assert.equal(isUserPromise(item({ source: "manual", title: "看牙醫" }), cross), true);
});

test("跟別人的事標成約好：不算她的約定；看不出來的保留", () => {
    for (const title of ["聽取許野提交報告", "被舊友們痛宰"]) assert.equal(isUserPromise(item({ agreed: true, title }), same), false, title);
    assert.equal(isUserPromise(item({ kind: "meetup", title: "一起吃晚餐" }), same), true);
    const [cleaned] = dropFalsePromises([item({ agreed: true, title: "聽取許野提交報告" })], same);
    assert.equal(cleaned.title, "聽取許野提交報告");
    assert.ok(!cleaned.agreed);
});

test("排日程提示詞：跨世界明講禁止見面，標記只能用在跟她約好的事", () => {
    const text = buildUserPlanRules("溫以寧", false).join("\n");
    assert.match(text, /禁止排跟使用者見面、同場、使用者會到場的事，禁止用【見面約定】/);
    assert.doesNotMatch(text, /約好見面的在事項開頭加/);
    assert.match(buildUserPlanRules("溫以寧", true).join("\n"), /禁止把【見面約定】或【約好】加在跟別人約的事、公事/);
});

test("10 分鐘的行程放得下一行、不蓋到下一條；更短的才並排", () => {
    const [walk, eat] = layoutDayEvents([item({ startTime: "12:00", endTime: "12:10" }), item({ startTime: "12:10", endTime: "12:40" })]);
    assert.ok(walk.height >= 15 && walk.top + walk.height <= eat.top);
    assert.equal(walk.width, 100);
    assert.equal(layoutDayEvents([item({ startTime: "12:00", endTime: "12:05" }), item({ startTime: "12:05", endTime: "12:40" })])[0].width, 50);
});

test("30 分鐘的行程只放一行標題；長的留得下時間那行", () => {
    const out = layoutDayEvents([item({ startTime: "09:00", endTime: "09:30" }), item({ startTime: "12:00", endTime: "13:00" })]);
    assert.deepEqual(out.map(pos => pos.compact), [true, false]);
    const height = CALENDAR_HOUR_HEIGHT - 1;
    assert.ok(eventTitleLines(height) * 15 + 13 + 6 <= height);
});

test("換月只有一張紙、不用 3D：iPhone 翻月不再多疊一整張月曆", () => {
    const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
    const css = read("styles/calendar.css"), page = read("components/calendar/month-page.tsx");
    assert.doesNotMatch(css, /perspective|rotateX|rotateY|preserve-3d/);
    assert.equal(page.match(/<MonthSheet /g)?.length, 1);
    assert.match(css, /data-ui-motion="off"\] \.calendar-month-turn \{ animation: none; \}/);
});
