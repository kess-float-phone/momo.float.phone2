import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { findIncompleteScheduleDates, generateTodayCalendarSchedule, generateWeeklyCalendarSchedule, isScheduleDayRefined, parseScheduleLines, remainingWeekDates, saveScheduleText } from "../../lib/calendar-engine";
import { layoutDayEvents } from "../../lib/calendar-layout";
import { cleanScheduleTitle, loadCalendarWeekPlan, saveCalendarWeekPlan, zonedWallClock } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekDates, getWeekStartIso, getWeekdayLabel, parseIsoDate } from "../../lib/calendar-utils";
import { pickAutoScheduleDates } from "../../lib/auto-schedule";
import { buildRelatedScheduleLines } from "../../lib/schedule-relations";
import { saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { scheduleTimeZoneOf } from "../../lib/char-routine";
import type { CalendarScheduleItem } from "../../lib/calendar-types";

const DATES = ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"];
const item = (over: Partial<CalendarScheduleItem>): CalendarScheduleItem => ({
  id: `i${Math.random()}`, date: DATES[0], weekday: "", startTime: "09:00", endTime: "10:00", location: "", title: "事", colorKey: "blue",
  source: "generated", createdAt: "", updatedAt: "", ...over,
});
const line = (date: string, s: string, e: string, title: string, emoji = "📋") => `${date}|${getWeekdayLabel(date)}|${s}|${e}|燈室|${emoji}|${title}|忙碌|細節一句`;
const fullDay = (date: string) => [["07:00", "07:30"], ["08:00", "10:00"], ["10:00", "12:00"], ["12:00", "13:00"], ["13:00", "15:00"], ["15:00", "18:00"], ["19:00", "20:00"], ["22:00", "23:30"]]
  .map(([s, e], i) => line(date, s, e, `第${i}件事`)).join("\n");

test("emoji 段填了文字：不併進標題；舊條目讀出來也不帶分隔線", () => {
  const [a] = parseScheduleLines(line(DATES[0], "09:00", "10:00", "去後勤處簽字", "\u5ba1\u6279"), DATES);
  assert.equal(a.title, "去後勤處簽字");
  assert.equal(a.emoji, "");
  assert.equal(a.availability, "busy");
  assert.equal(cleanScheduleTitle("\u5ba1\u6279|去後勤處簽字"), "去後勤處簽字");
  assert.equal(cleanScheduleTitle("去後勤處簽字"), "去後勤處簽字");
  // 舊格式（沒有 emoji 段）照舊
  assert.equal(parseScheduleLines(`${DATES[0]}|週四|09:00|10:00|燈室|開晨會`, DATES)[0].title, "開晨會");
});

test("跨午夜與 24:00：不再整條丟掉，剩下的接到隔天", () => {
  const items = parseScheduleLines([line(DATES[0], "22:30", "07:00", "睡覺", "😴"), line(DATES[1], "23:00", "24:00", "看書", "📖")].join("\n"), DATES);
  assert.deepEqual(items.map(i => [i.date, i.startTime, i.endTime, i.title]), [
    [DATES[0], "22:30", "23:59", "睡覺"], [DATES[1], "00:00", "07:00", "睡覺"], [DATES[1], "23:00", "23:59", "看書"],
  ]);
});

test("前後接著的短行程各佔整欄；真的重疊才分欄", () => {
  const out = layoutDayEvents([item({ startTime: "11:00", endTime: "11:15" }), item({ startTime: "11:15", endTime: "12:00" }), item({ startTime: "11:30", endTime: "12:30" })]);
  assert.equal(out[0].width, 100);
  assert.ok(out[0].height >= 17, "一行字放得下");
  assert.equal(out[0].compact, true);
  assert.deepEqual(out.slice(1).map(p => p.width), [50, 50]);
});

test("缺哪幾天：整天沒出現、或最後一天寫到一半斷掉", () => {
  const raw = [fullDay(DATES[0]), fullDay(DATES[1]), line(DATES[2], "07:00", "08:00", "起床")].join("\n");
  assert.deepEqual(findIncompleteScheduleDates(raw, parseScheduleLines(raw, DATES), DATES), [DATES[2], DATES[3]]);
  const all = DATES.map(fullDay).join("\n");
  assert.deepEqual(findIncompleteScheduleDates(all, parseScheduleLines(all, DATES), DATES), [], "忘了寫收尾記號不算斷掉");
  const gap = `${fullDay(DATES[0])}\n${fullDay(DATES[2])}\n${fullDay(DATES[3])}\n【排完】`;
  assert.deepEqual(findIncompleteScheduleDates(gap, parseScheduleLines(gap, DATES), DATES), [DATES[1]]);
});

test("自動排：從今天到週日一次排完；已排細、或今天有她自己寫的就不動", () => {
  const week = "2026-12-21";
  const today = "2026-12-24";
  assert.deepEqual(remainingWeekDates(week, today), DATES);
  assert.deepEqual(pickAutoScheduleDates([], week, today, () => false), DATES);
  const outline = DATES.map(date => item({ date }));
  assert.deepEqual(pickAutoScheduleDates(outline, week, today, () => false), DATES, "舊大綱一次補細");
  assert.deepEqual(pickAutoScheduleDates(outline, week, today, () => true), [], "排細了就不再呼叫");
  assert.deepEqual(pickAutoScheduleDates([...outline, item({ date: today, source: "manual" })], week, today, () => false), []);
  assert.deepEqual(pickAutoScheduleDates([...outline, item({ date: DATES[2], source: "manual" })], week, today, () => false), [DATES[0], DATES[1], DATES[3]]);
});

test("對行程：有關係的人已排的共同事項會帶；跟使用者的約定、細節、沒關係的人不帶", () => {
  saveCharacters([
    { id: "keeper", name: "陸聞川", persona: "站長，副手是許野。" }, { id: "mate", name: "許野", persona: "陸聞川的副手" }, { id: "other", name: "路人甲", persona: "麵包店老闆" },
  ] as never);
  const plan = (ownerId: string, items: CalendarScheduleItem[]) => saveCalendarWeekPlan({ id: ownerId, ownerType: "character", ownerId, weekStart: "2026-12-21", updatedAt: "", items });
  plan("mate", [
    item({ startTime: "08:00", endTime: "08:30", title: "和陸聞川核對補給", location: "燈室", detail: "昨晚聊到的私事" }),
    item({ startTime: "15:00", endTime: "16:00", title: "打籃球", location: "體育館" }),
    item({ startTime: "17:00", endTime: "18:00", title: "寫陸聞川的考績", location: "辦公室" }),
    item({ startTime: "20:00", endTime: "21:00", title: "看電影", kind: "meetup" }),
  ]);
  plan("other", [item({ title: "烤麵包" })]);
  const text = buildRelatedScheduleLines("keeper", "2026-12-21", DATES, "小妹").join("\n");
  assert.match(text, /2026-12-24 08:00-08:30 許野：和陸聞川核對補給 @燈室/);
  // 沒有明確寫一起的只給時段
  assert.match(text, /15:00-16:00 許野：忙/);
  assert.match(text, /17:00-18:00 許野：忙/);
  assert.doesNotMatch(text, /打籃球|體育館|考績|看電影|私事|烤麵包/);
  assert.deepEqual(buildRelatedScheduleLines("other", "2026-12-21", DATES), []);
});

test("排整週：一次呼叫排完；過完的日子與手動新增的不動；斷掉只補缺的那幾天", async () => {
  saveCharacters([{ id: "wk", name: "測試角色", persona: "工程師" }] as never);
  saveApiConfigs([{ id: "api", name: "A", provider: "openai", apiKey: "x", baseUrl: "http://127.0.0.1:1/v1", defaultModel: "m" }] as never);
  const bindings = loadBindingConfig();
  saveBindingConfig({ ...bindings, globalDefaults: { ...bindings.globalDefaults, apiConfigId: "api" } } as never);
  // 用下一週：七天都還沒過，結果不受今天星期幾影響
  const next = zonedWallClock(new Date(), scheduleTimeZoneOf("wk"));
  next.setDate(next.getDate() + 7);
  const week = getWeekStartIso(next);
  const dates = getWeekDates(week);
  saveCalendarWeekPlan({ id: "p", ownerType: "character", ownerId: "wk", weekStart: week, updatedAt: "", items: [
    item({ date: dates[1], title: "舊的大綱" }), item({ date: dates[1], startTime: "20:00", endTime: "21:00", title: "我自己加的", source: "manual" }),
  ] });

  const prompts: string[] = [];
  const replies = [
    [...dates.slice(0, 4).map(fullDay), line(dates[4], "07:00", "08:00", "起床")].join("\n"),
    `${dates.slice(4).map(fullDay).join("\n")}\n【排完】`,
  ];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => {
    prompts.push(init.body);
    const reply = replies.shift() ?? "";
    return new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }) as never;
  try {
    const result = await generateWeeklyCalendarSchedule("character", "wk", week);
    assert.equal(result.success, true, result.error);
    assert.equal(result.calls, 2);
    assert.equal(result.missingDates, undefined);
    assert.equal(prompts.length, 2);
    const ask = (body: string) => /請為測試角色生成這 (\d+) 天/.exec(body)?.[1];
    assert.equal(ask(prompts[0]), "7");
    assert.equal(ask(prompts[1]), "3", "只補斷掉的那天和後面兩天");
    assert.doesNotMatch(prompts[0], /舊的大綱/, "重排時不把舊的 AI 安排交給模型照抄");
    const items = loadCalendarWeekPlan("character", "wk", week)!.items;
    for (const date of dates) assert.ok(items.filter(i => i.date === date).length >= 8, date);
    assert.ok(items.some(i => i.title === "我自己加的"));
    assert.ok(!items.some(i => i.title === "舊的大綱"));
    assert.ok(dates.every(date => isScheduleDayRefined("wk", date)), "每一天都記成排細了");

    // 補了還是缺：保留排好的，講出缺哪幾天
    replies.push(`${dates.slice(0, 6).map(fullDay).join("\n")}\n【排完】`, "抱歉，我沒辦法");
    const partial = await generateWeeklyCalendarSchedule("character", "wk", week);
    assert.equal(partial.success, true);
    assert.deepEqual(partial.missingDates, [dates[6]]);
    assert.ok(loadCalendarWeekPlan("character", "wk", week)!.items.some(i => i.date === dates[6]), "缺的那天留著原本的");

    // 整個失敗：原本的一件都不少
    const before = loadCalendarWeekPlan("character", "wk", week)!.items.length;
    globalThis.fetch = (async () => { throw new Error("斷線"); }) as never;
    assert.equal((await generateWeeklyCalendarSchedule("character", "wk", week)).success, false);
    assert.equal(loadCalendarWeekPlan("character", "wk", week)!.items.length, before);
  } finally {
    globalThis.fetch = realFetch;
  }
  // 已經過完的週：不呼叫、不改
  const past = await generateWeeklyCalendarSchedule("character", "wk", "2020-01-06");
  assert.equal(past.success, false);
  assert.match(past.error ?? "", /過完/);
  assert.ok(formatIsoDate(next));
});

test("當天中途重排：過完的照留，正在做的做到新安排開始，新的只收從現在往後的", () => {
  saveCharacters([{ id: "mid", name: "許野" }, { id: "wk", name: "測試角色", persona: "工程師" }] as never);
  const TODAY = "2026-12-23", WEEK = "2026-12-21";
  const put = () => saveCalendarWeekPlan({ id: "m", ownerType: "character", ownerId: "mid", weekStart: WEEK, updatedAt: "", items: [
    item({ id: "a", date: TODAY, startTime: "08:00", endTime: "09:00", title: "吃早餐" }),
    item({ id: "b", date: TODAY, startTime: "13:00", endTime: "18:00", title: "寫報告" }),
    item({ id: "c", date: TODAY, startTime: "20:00", endTime: "21:00", title: "舊的晚間安排" }),
    item({ id: "d", date: TODAY, startTime: "19:00", endTime: "19:30", title: "我自己加的", source: "manual" }),
  ] });
  const save = (...rows: string[]) => {
    put();
    saveScheduleText("mid", WEEK, [TODAY], `${rows.join("\n")}\n【排完】`, false, undefined, { today: TODAY, nowMinute: 15 * 60 });
    return loadCalendarWeekPlan("character", "mid", WEEK)!.items.map(i => `${i.startTime}-${i.endTime} ${i.title}`).sort();
  };
  assert.deepEqual(save(line(TODAY, "08:00", "09:00", "改寫過的早上"), line(TODAY, "15:30", "16:30", "去超市"), line(TODAY, "22:00", "23:00", "看書")),
    ["08:00-09:00 吃早餐", "13:00-15:30 寫報告", "15:30-16:30 去超市", "19:00-19:30 我自己加的", "22:00-23:00 看書"]);
  // 照抄正在做的那件：不會變成兩條
  assert.deepEqual(save(line(TODAY, "13:00", "17:00", "寫報告"), line(TODAY, "17:00", "18:00", "散步")),
    ["08:00-09:00 吃早餐", "13:00-17:00 寫報告", "17:00-18:00 散步", "19:00-19:30 我自己加的"]);
  // 只寫了過去的：今天原本的都不動
  assert.equal(save(line(TODAY, "08:00", "09:00", "改寫過的早上")).length, 4);
  assert.ok(save(line(TODAY, "08:00", "09:00", "改寫過的早上")).includes("20:00-21:00 舊的晚間安排"));
});

test("重排今天：舊的 AI 日程不進提示詞，手動的和約好的另外列", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T12:00:00+08:00") }); // 23:50 之後跑的話，那條舊的正在進行，本來就會寫進去
  const today = formatIsoDate(zonedWallClock(new Date(), scheduleTimeZoneOf("wk"))), week = getWeekStartIso(parseIsoDate(today));
  saveCalendarWeekPlan({ id: "t", ownerType: "character", ownerId: "wk", weekStart: week, updatedAt: "", items: [
    item({ date: today, startTime: "23:50", endTime: "23:55", title: "舊的晚間安排" }),
    item({ date: today, startTime: "23:40", endTime: "23:50", title: "我自己加的", source: "manual" }),
    item({ date: today, startTime: "23:55", endTime: "23:59", title: "跟使用者連線看片", agreed: true }),
  ] });
  let sent = "";
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: { body: string }) => { sent = init.body; throw new Error("斷線"); }) as never;
  try { await generateTodayCalendarSchedule("character", "wk"); } finally { globalThis.fetch = realFetch; }
  assert.ok(sent);
  assert.doesNotMatch(sent, /舊的晚間安排|原本的大綱/);
  assert.match(sent, /手動寫好的是這幾條[^]*我自己加的/);
  assert.match(sent, /約好的是這幾條[^]*連線看片/);
});
