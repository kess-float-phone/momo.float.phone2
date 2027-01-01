// 日曆查錯 CA01～CA88：不多刪、不說漏嘴、寫一半不當排完、切人不串、改期不變多天、經期紀錄不被吃掉。
import { newChar } from "./helpers/memory-kit";
import { setClock } from "./helpers/clock";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as cal from "../../lib/calendar-storage";
import * as utils from "../../lib/calendar-utils";
import * as engine from "../../lib/calendar-engine";
import * as batch from "../../lib/calendar-batch";
import * as relations from "../../lib/schedule-relations";
import * as userPlan from "../../lib/schedule-user-plan";
import * as threads from "../../lib/schedule-threads";
import * as period from "../../lib/menstrual-storage";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { loadChatSessions, saveChatSessions, pushChatMessage } from "../../lib/chat-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";
import { settleCancelledPlans } from "../../lib/cancelled-plans";
import { buildCharacterTimeContext, getSystemTimeZone } from "../../lib/character-time";
import { formatPromptTimestamp, getPromptTimestampOptionsForTimeContext } from "../../lib/prompt-time";
import { REAL_WORLD_KEY } from "../../lib/real-world/types";
import { readSpokenTime } from "../../lib/spoken-time";
import { planForWake } from "../../lib/plan-wakes";
import { coolingPlans } from "../../lib/plan-cooldown";
import { maybeAutoGenerateSchedules } from "../../lib/auto-schedule";
import { mountFile } from "./helpers/mount-file";
import type { CalendarScheduleItem } from "../../lib/calendar-types";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("一起排：早上不補寫、等的時候過完的留著、刪掉的人不再送、沒新增會說", "時間：設定的時區兩處一致、設定壞掉不沿用舊的", "畫面：今天和紅線照他的時區", "畫面：等的時候換人不串");

const WEEK = "2024-02-26", DAY = "2024-02-29", NEXT = "2024-03-01";
const at = (text: string) => setClock(Date.parse(`${text}+08:00`));
const item = (over: Partial<CalendarScheduleItem> = {}) => ({ id: "m", date: DAY, startTime: "09:00", endTime: "10:00", title: "剪頭髮", location: "家", source: "generated", createdAt: "", updatedAt: "", ...over }) as CalendarScheduleItem;
const row = (date = DAY, start = "09:00", end = "10:00", title = "剪頭髮") => [date, "週四", start, end, "家", "🍎", title, "空閒", "買花"].join("|");
const put = (id: string, items: CalendarScheduleItem[], week = WEEK) => cal.replaceCalendarWeekItems("character", id, week, items);
const list = (id: string, week = WEEK) => cal.loadCalendarWeekPlan("character", id, week)?.items ?? [];
let a = "", b = "", sid = "", reply: () => string | Promise<string> = () => "", finish = "stop", sent: string[] = [];
beforeEach(() => {
  at("2024-02-29T12:00:00"); ({ id: a, sid } = newChar({ name: "阿生", persona: "會插花" })); b = `${a}b`;
  const other = { ...createCharacter({ name: "阿明", persona: "畫家", avatar: null, tags: [] } as never), id: b };
  saveCharacters([...loadCharacters(), other as never]);
  saveCharacterWorldGroups([{ id: "w", name: "鎮上", description: "", characterIds: [a, b], memberIds: [a, b], relations: [{ id: "r", fromCharacterId: a, toCharacterId: b, label: "鄰居" }], createdAt: "", updatedAt: "" } as never]);
  kvSet("ai_phone_calendar_config_v1", "{}"); asUser("小滿"); saveWorldBooks([]); finish = "stop"; sent = [];
  (globalThis as { fetch: unknown }).fetch = async (_: string, init: { body: string }) => {
    sent.push(init.body); const text = await reply();
    const body = [{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: finish }] }].map(part => `data: ${JSON.stringify(part)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  };
});
function asUser(name: string, books: string[] = []) {
  saveUserIdentities([{ id: "u1", name } as never]); const binding = loadBindingConfig();
  binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1", worldBookIds: books }; saveBindingConfig(binding);
}
const context = () => userPlan.loadUserPlanContext(a);

test("同行的才連動：各自的驚喜、只提到名字、同名的人都不跟著改；真的一起的照改", () => {
  const delTwin = (mine: string, theirs: string) => { put(b, [item({ title: theirs })]); const names = relations.syncSharedSchedule(a, item({ title: mine }), null); return [names.length, list(b).length]; };
  assert.deepEqual(delTwin("瞞著阿明訂蛋糕", "瞞著阿生準備禮物"), [0, 1]);
  assert.deepEqual(delTwin("買書，不要讓阿明知道", "買要送給阿生的筆"), [0, 1]);
  assert.deepEqual(delTwin("不跟阿明吃飯", "跟阿生吃飯"), [0, 1]);
  assert.deepEqual(delTwin("和阿明唱歌", "和阿生唱歌"), [1, 0]);
  const c = `${a}c`; saveCharacters([...loadCharacters(), { ...loadCharacters().find(x => x.id === b)!, id: c }]);
  assert.deepEqual(delTwin("和阿明唱歌", "和阿生唱歌"), [1, 0], "不同世界的同名不影響");
  saveCharacterWorldGroups([{ id: "w", name: "鎮上", characterIds: [a, b, c], memberIds: [a, b, c], relations: [] } as never]);
  assert.deepEqual(delTwin("和阿明唱歌", "和阿生唱歌"), [0, 1]);
});

test("別人的行程只給一起的：否定的、那個人叫她的名字都不寫出來", () => {
  const lines = () => relations.buildRelatedScheduleLines(a, WEEK, [DAY]).join("\n");
  put(b, [item({ title: "不跟阿生吃飯，自己去看診", location: "私密診間" })]); assert.doesNotMatch(lines(), /私密診間/); assert.match(lines(), /阿明：忙/);
  put(b, [item({ title: "跟阿生吃飯", location: "麵店" })]); assert.match(lines(), /跟阿生吃飯 @麵店/);
  saveUserIdentities([{ id: "u1", name: "小滿" }, { id: "u2", name: "小雪" }] as never);
  saveBindingConfig({ ...loadBindingConfig(), characterBindings: [{ characterId: b, defaults: { userIdentityId: "u2" }, appOverrides: {} }] });
  assert.ok(userPlan.loadUserPlanContext(b).names.includes("小雪")); put(b, [item({ title: "陪小雪找阿生", location: "小雪家" })]); assert.doesNotMatch(lines(), /小雪/);
  saveBindingConfig({ ...loadBindingConfig(), characterBindings: [] });
});

test("一個字的名字：叫人的才算，月底、花店不算；代買不算約定", () => {
  asUser("月"); const names = (text: string) => userPlan.namesUser(text, context());
  for (const text of ["與月看診", "替月買藥", "跟月打遊戲"]) assert.equal(names(text), true, text);
  for (const text of ["月底結帳", "和月底一樣忙", "本月計畫", "賞月", "月亮很圓"]) assert.equal(names(text), false, text);
  assert.equal(relations.toGroupVisibleItem(item({ title: "與月看診", location: "診間" }), a, "月").location, "");
  assert.equal(relations.toGroupVisibleItem(item({ title: "月底盤點", location: "店裡" }), a, "月").location, "店裡");
  assert.equal(userPlan.isUnagreedUserPlan(item({ title: "跟月打遊戲" }), context()), true);
  asUser("小滿");
  assert.equal(userPlan.isUserPromise(item({ agreed: true, title: "跟同事吃飯", detail: "替小滿買便當" }), context()), false);
  assert.equal(userPlan.isUserPromise(item({ agreed: true, title: "跟同事吃飯", detail: "跟小滿一起去" }), context()), true);
  assert.equal(userPlan.isUserPromise(item({ agreed: true, title: "看電影", detail: "買小滿愛吃的爆米花" }), context()), true);
});

test("取消：只標那一週那一筆，留在日曆上；之後約過又取消的另外寫，不說已經約好", () => {
  const promise = { agreed: true, title: "跟小滿剪頭髮", createdAt: "2024-02-01T00:00:00Z" };
  put(a, [item(promise)]); put(a, [item({ ...promise, source: "manual", title: "跟小滿看電影", date: "2024-03-05" })], "2024-03-04");
  pushChatMessage({ sessionId: sid, role: "user", content: "今天剪頭髮取消了", createdAt: "2024-02-29T03:00:00.000Z" } as never);
  settleCancelledPlans(a); assert.ok(list(a)[0].cancelled); assert.equal(list(a).length, 1); assert.equal(list(a, "2024-03-04")[0].cancelled, undefined);
  const mark = { id: "x", at: "2024-02-27T00:00:00Z" };
  put(a, [item({ ...promise, date: "2024-03-04", cancelled: mark }), item({ ...promise, id: "n", date: "2024-03-06", title: "跟小滿吃麵" })], "2024-03-04");
  const text = cal.formatCalendarScheduleForPrompt("character", a, WEEK);
  assert.match(text, /之後已經約好的：[^\n]*吃麵/); assert.doesNotMatch(text.match(/之後已經約好的：[^\n]*/)![0], /剪頭髮/); assert.match(text, /之後約過、已經取消的：[^\n]*剪頭髮/);
  put(a, [item({ ...promise, id: "n", date: "2024-03-06", title: "跟小滿吃麵" })], "2024-03-04"); assert.doesNotMatch(cal.formatCalendarScheduleForPrompt("character", a, WEEK), /約過、已經取消/);
});

test("手動的字照原樣、時間整理過再存、沒有的日子不收", () => {
  const save = (over: object) => cal.upsertCalendarScheduleItem("character", a, WEEK, item({ source: "manual", ...over }));
  save({ title: "小滿|牙醫" }); assert.equal(list(a)[0].title, "小滿|牙醫"); save({ startTime: " 9:00 " }); assert.equal(list(a)[0].startTime, "09:00");
  put(a, [item({ title: "審核|開會" })]); assert.equal(list(a)[0].title, "開會", "舊的 AI 條目照舊整理");
  assert.match(cal.validateScheduleDraft(item({ date: "2025-02-29" }))!, /沒有這一天/); assert.equal(cal.validateScheduleDraft(item({ date: "2024-02-29" })), null);
  assert.deepEqual(utils.sortScheduleItems([item({ startTime: "10:00", endTime: "11:00" }), item({ startTime: "9:00" })]).map(x => x.startTime), ["9:00", "10:00"]);
  assert.deepEqual(["🇹🇼", "去 🇯🇵 玩", "無"].map(utils.sanitizeScheduleEmoji), ["🇹🇼", "🇯🇵", ""]);
  kvSet("ai_phone_calendar_config_v1", JSON.stringify({ autoGenerateEnabled: "false" })); assert.equal(cal.loadCalendarConfig().autoGenerateEnabled, false);
  cal.saveCalendarConfig({ ...cal.loadCalendarConfig(), autoGenerateEnabled: true }); assert.equal(cal.loadCalendarConfig().autoGenerateEnabled, true);
});

test("沒做完的事：未來的不提前帶、照曆日算七天、空白不記、不留半個表情", () => {
  threads.saveScheduleThreads(a, NEXT, ["修車"]); assert.equal(threads.loadScheduleThreads(a, DAY).length, 0); assert.equal(threads.loadScheduleThreads(a, NEXT).length, 1);
  assert.equal(threads.loadScheduleThreads(a, "2024-03-08").length, 1); assert.equal(threads.loadScheduleThreads(a, "2024-03-09").length, 0);
  assert.deepEqual(threads.parseThreadLines("未完：   \n未完：修車"), ["修車"]); assert.equal(threads.parseThreadLines(`未完：${"甲".repeat(39)}🍎`)[0], "甲".repeat(39));
});

test("跨夜：讓開半夜的別件事；23:59 開始的隔天照留；重複的只留一筆", () => {
  const parse = (...rows: string[]) => engine.parseScheduleLines(rows.join("\n"), [DAY, NEXT]).map(x => `${x.date.slice(-2)} ${x.startTime}-${x.endTime} ${x.title}`);
  assert.deepEqual(parse(row(DAY, "22:30", "07:00", "睡覺"), row(NEXT, "01:00", "02:00", "值班")), ["29 22:30-23:59 睡覺", "01 00:00-01:00 睡覺", "01 01:00-02:00 值班", "01 02:00-07:00 睡覺"]);
  assert.deepEqual(parse(row(DAY, "23:59", "07:00", "夜班")), ["01 00:00-07:00 夜班"]);
  assert.deepEqual(parse(row(), row(), row(DAY, "11:00", "12:00")), ["29 09:00-10:00 剪頭髮", "29 11:00-12:00 剪頭髮"]);
});

test("寫一半：不算排好、不清掉沒做完的事、不洗掉原本那天；真的寫完照舊", () => {
  const save = (text: string, cut = false, dates = [DAY]) => engine.saveScheduleText(a, WEEK, dates, text, cut);
  const refined = (date = DAY) => engine.isScheduleDayRefined(a, date);
  threads.saveScheduleThreads(a, "2024-02-28", ["修車"]);
  assert.deepEqual(save(row(), true).incomplete, [DAY]); assert.equal(refined(), false); assert.equal(threads.loadScheduleThreads(a, DAY).length, 1);
  assert.deepEqual(save(row(DAY, "20:00", "21:00"), true).incomplete, [DAY]); assert.deepEqual(save(row(DAY, "21:00", "23:00"), true).incomplete, []);
  assert.deepEqual(save(`${row()}\n【排完】`).incomplete, []); assert.equal(refined(), true); assert.equal(threads.loadScheduleThreads(a, DAY).length, 0);
  // 隔天只有前一晚接過來的那段：那天原本的留著，也算還沒排
  put(a, [item({ id: "old", date: NEXT, title: "晚餐", startTime: "18:00", endTime: "19:00" })]);
  const spill = save(`${row(DAY, "22:30", "07:00", "睡覺")}\n【排完】`, false, [DAY, NEXT]);
  assert.deepEqual(spill.incomplete, [NEXT]); assert.deepEqual(list(a).filter(x => x.date === NEXT).map(x => x.id), ["old"]);
  // 全部跟手動的撞在一起：回報 0 筆，原本的沒動
  put(a, [item({ source: "manual" }), item({ id: "old", title: "晚餐", startTime: "18:00", endTime: "19:00" })]);
  const none = save(`${row()}\n【排完】`); assert.deepEqual([none.items.length, none.blocked], [0, true]); assert.deepEqual(list(a).map(x => x.id), ["m", "old"]);
  assert.equal(save(`${row(DAY, "12:00", "13:00", "午餐")}\n【排完】`).blocked, undefined); assert.deepEqual(list(a).map(x => x.title), ["剪頭髮", "午餐"], "有新的就照舊換掉那天");
});

test("單人排：照他那邊的今天；到長度上限算沒寫完；都撞到就說沒有新增", async () => {
  saveCharacters(loadCharacters().map(x => x.id === a ? { ...x, timeZone: "America/Los_Angeles" } : x)); at("2024-03-01T00:30:00");
  reply = () => `${row()}\n【排完】`; assert.equal((await engine.generateTodayCalendarSchedule("character", a)).success, true); assert.equal(list(a).length, 1); assert.equal(sent.length, 1);
  finish = "length"; assert.equal((await engine.generateTodayCalendarSchedule("character", a)).missingDates?.[0], DAY); assert.equal(sent.length, 2, "只排一天不補第二次");
  finish = "stop"; put(a, [item({ source: "manual" })]);
  const none = await engine.generateTodayCalendarSchedule("character", a); assert.equal(none.success, false); assert.match(none.error!, /沒有新增/);
});

test("一起排：早上不補寫、等的時候過完的留著、刪掉的人不再送、沒新增會說", async () => {
  const run = async (ids = [a]) => batch.generateScheduleBatches(ids, WEEK);
  put(a, [item({ id: "gone", title: "剛離開", startTime: "12:01", endTime: "12:05" })]);
  reply = () => { at("2024-02-29T12:12:00"); return [`A|${row()}`, `A|${row(DAY, "14:00", "15:00", "喝茶")}`, ...["2024-03-01", "2024-03-02", "2024-03-03"].map(date => `A|${row(date, "09:00", "22:00")}`), "【排完】"].join("\n"); };
  const done = await run(); assert.equal(done.progress[a].status, "done"); assert.equal(done.calls, 1);
  assert.deepEqual(list(a).filter(x => x.date === DAY).map(x => x.title), ["剛離開", "喝茶"]);
  at("2024-03-03T05:00:00"); put(a, [item({ date: "2024-03-03", source: "manual" })]); reply = () => `A|${row("2024-03-03")}\n【排完】`;
  const blocked = await run(); assert.equal(blocked.progress[a].status, "failed"); assert.match(blocked.progress[a].note!, /沒有新增/); assert.equal(blocked.calls, 1);
  at("2024-02-29T12:00:00"); sent = []; reply = () => { saveCharacters(loadCharacters().filter(x => x.id !== a)); return `A|${row(DAY, "14:00", "15:00")}`; };
  const gone = await run(); assert.equal(sent.length, 1); assert.match(gone.progress[a].note!, /刪掉/);
});

test("一起排的世界書：寫角色自己的條目各看各的人設；一個字的名字也遮", () => {
  saveWorldBooks([{ id: "book", name: "鎮上", entries: [{ uid: 1, key: "插花", content: "{{char}}拿過花藝冠軍" }, { uid: 2, constant: true, content: "{{char}}住在鎮上" }] } as never]); asUser("月", ["book"]);
  threads.saveScheduleThreads(a, DAY, ["和月去私密診間", "月底對帳"]);
  const plans = batch.planScheduleBatches([a, b], WEEK); assert.equal(plans.length, 1);
  const text = batch.buildBatchMessages(plans[0], WEEK).map(m => m.content).join("\n");
  assert.match(text, /阿生住在鎮上/); assert.match(text, /阿明住在鎮上/); assert.doesNotMatch(text, /阿明拿過花藝冠軍/); if (/花藝冠軍/.test(text)) assert.match(text, /阿生拿過花藝冠軍/);
  assert.doesNotMatch(text, /私密診間/); assert.match(text, /月底對帳/);
});

test("自動排：寫著未來時間的聊天不算最近聊過；剛聊過的照排", async () => {
  Object.assign(globalThis, { document: Object.assign(new EventTarget(), { visibilityState: "visible" }) });
  const seen = (updatedAt: string) => saveChatSessions(loadChatSessions().map(x => ({ ...x, updatedAt })));
  reply = () => ""; seen("2030-02-01T00:00:00Z"); await maybeAutoGenerateSchedules(); assert.equal(sent.length, 0);
  seen("2024-02-29T03:00:00Z"); await maybeAutoGenerateSchedules(); assert.ok(sent.length > 0);
  delete (globalThis as { document?: unknown }).document;
});

test("時間：設定的時區兩處一致、設定壞掉不沿用舊的；沒另外設的標籤一字不變", () => {
  const stamp = () => { const now = new Date("2024-03-01T00:30:00+08:00"), ctx = buildCharacterTimeContext(null, now); return [ctx.systemTime, formatPromptTimestamp(now.toISOString(), getPromptTimestampOptionsForTimeContext(ctx))]; };
  assert.equal(getPromptTimestampOptionsForTimeContext(buildCharacterTimeContext(null)), undefined);
  try {
    kvSet(REAL_WORLD_KEY, JSON.stringify({ user: { timeZone: "America/Los_Angeles" } })); assert.match(stamp()[0], /2月29日/); assert.equal(stamp()[1], "(2024-02-29 08:30)");
    kvSet(REAL_WORLD_KEY, "{"); const first = getSystemTimeZone(); assert.equal(first, "Asia/Taipei"); assert.equal(getSystemTimeZone(), first);
  } finally { kvSet(REAL_WORLD_KEY, "{}"); }
});

test("口頭的時間、提醒綁哪一筆、今天到期", () => {
  assert.deepEqual(["我們約 119:30", "明天上午19:00", "約 19:30", "晚上七點半", "上午 9:00 見", "中午13:00"].map(readSpokenTime), [null, null, "19:30", "19:30", "09:00", "13:00"]);
  const start = Date.parse(`${DAY}T08:30:00+08:00`), bind = (title: string, intent: string) => { put(a, [item({ title, agreed: true, location: "" })]); return planForWake(a, intent, start)?.id; };
  assert.equal(bind("和你看電影", "和你打電話"), undefined); assert.equal(bind("和你看電影", "提醒你看電影"), "m"); assert.equal(bind("和你剪頭髮", "問你頭髮剪得怎樣"), "m");
  const cooling = (text: string) => coolingPlans({ characterId: a, plans: [{ text, loose: true }], timeZone: "Asia/Taipei", now: Date.parse(`${DAY}T20:00:00+08:00`), skip: [], history: [{ role: "assistant", content: "花轎", createdAt: `${DAY}T10:00:00+08:00` }] as never }).length;
  assert.deepEqual(["2028/02/29 花轎", "2024/2/29 花轎", "2/29 花轎", "2月29日花轎"].map(cooling), [1, 0, 0, 0]);
});

test("經期：撤銷舊的不吃掉新的、寫壞的不算但留著、預計不早於開始、每一輪都提前關心", () => {
  kvSet("ai_phone_menstrual_records_v1", "[]"); period.startCurrentPeriod("2024-01-01"); period.finishCurrentPeriod("2024-01-05"); period.startCurrentPeriod(DAY);
  const blocked = period.cancelFinishCurrentPeriod("2024-01-05"); assert.deepEqual([blocked.restored, blocked.blocked, period.loadMenstrualConfig().currentPeriodStartDate, period.loadMenstrualRecords().length], [false, true, DAY, 1]);
  period.cancelCurrentPeriodStart(DAY); assert.equal(period.cancelFinishCurrentPeriod("2024-01-05").restored, true); assert.equal(period.cancelFinishCurrentPeriod("2024-01-09").blocked, undefined);
  const bad = [{ id: "倒", startDate: NEXT, endDate: DAY }, { id: "無", startDate: "2025-02-29", endDate: "2025-03-02" }];
  kvSet("ai_phone_menstrual_records_v1", JSON.stringify(bad)); assert.equal(period.loadMenstrualRecords().length, 0); period.finishCurrentPeriod("2024-01-05");
  assert.equal(period.loadMenstrualRecords().length, 1); for (const row of bad) assert.ok(kvGet("ai_phone_menstrual_records_v1")!.includes(row.id));
  const future = period.startCurrentPeriod("2024-03-10"), map = period.buildMenstrualDayMap(NEXT, "2024-03-16", [], future);
  assert.deepEqual([map.has(NEXT), map.has("2024-03-10")], [false, true]);
  assert.deepEqual([period.getMenstrualSummary([], future, DAY).isPeriodActive, period.getMenstrualSummary([], future, "2024-03-11").isPeriodActive], [false, true]);
  const config = { ...period.loadMenstrualConfig(), currentPeriodStartDate: null, enabled: true, periodCareEnabled: true }, records = [{ id: "1", startDate: "2024-01-01", endDate: "2024-01-05", createdAt: "", updatedAt: "" }];
  const care = (date: string) => { const event = period.getMenstrualPeriodCareEvent(records, config, date); return event && [event.phase, event.cycleKey]; };
  assert.deepEqual(["2024-01-28", "2024-01-30", "2024-02-06", "2024-02-20", "2024-02-25", "2024-02-26"].map(care), [["before", "2024-01-29"], ["active", "2024-01-29"], ["ended", "2024-01-29"], null, ["before", "2024-02-26"], ["active", "2024-02-26"]]);
});

// ── 畫面 ──
async function page() {
  const file = "components/calendar-app.tsx", modules: Record<string, unknown> = {}, notices: string[] = [];
  for (const [, path] of readFileSync(file, "utf8").matchAll(/from "@\/(lib\/[^"]+)"/g)) modules[`@/${path}`] = { ...await import(`../../${path}`) };
  const view = { version: 1, hidden: [] as string[] };
  Object.assign(modules, { "@/lib/character-view": { visibleCharacters: (_: string, all: { id: string }[]) => all.filter(x => !view.hidden.includes(x.id)), allHiddenIn: () => false, hasCustomOrder: () => false },
    "@/components/ui/use-character-view": { useCharacterView: () => view.version }, "@/lib/use-generation-running": { useGenerationRunning: () => false } });
  const app = mountFile(file, "PhoneCalendarApp", modules, { window, document: { addEventListener() {}, removeEventListener() {} } });
  const draw = () => { app.render({ onClose() {}, onNotice: (text: string) => notices.push(text) }); return app.render({ onClose() {}, onNotice: (text: string) => notices.push(text) }); };
  const of = (key: string) => draw().find(n => key in n.props)!.props;
  const press = (label: string) => draw().find(n => n.type === "button" && [n.props["aria-label"], n.props.children].flat().includes(label))!.props.onClick();
  const pick = (name: string) => { const strip = [of("ownerStrip").ownerStrip].flat(9)[0].props.children[0].props.children; strip.find((n: any) => n.props["aria-label"] === name).props.onClick(); draw(); };
  const edit = (id: string) => { const target = [...(of("itemsByDate").itemsByDate as Map<string, CalendarScheduleItem[]>).values()].flat().find(x => x.id === id)!; of("onEditItem").onEditItem(target); return () => draw().find(n => "draft" in n.props)?.props; };
  const shown = () => [...(of("itemsByDate").itemsByDate as Map<string, CalendarScheduleItem[]>).values()].flat().length;
  draw(); return { draw, of, press, pick, edit, shown, notices, view };
}

test("改日期：單天的整筆移過去，好幾天的照留", () => {
  const change = (draft: object, date: string) => { let next: any; mountFile("components/calendar/event-edit-modal.tsx", "CalendarEventEditModal", { "@/lib/calendar-utils": utils }).render({ draft, onChange: (d: any) => { next = d; } }).find(n => n.props.type === "date")!.props.onChange({ target: { value: date } }); return [next.date, next.endDate]; };
  assert.deepEqual(change({ date: DAY, endDate: DAY }, WEEK), [WEEK, WEEK]); assert.deepEqual(change({ date: DAY }, NEXT), [NEXT, NEXT]);
  assert.deepEqual(change({ date: DAY, endDate: "2024-03-02" }, WEEK), [WEEK, "2024-03-02"]); assert.deepEqual(change({ date: DAY, endDate: NEXT }, "2024-03-05"), ["2024-03-05", "2024-03-05"]);
});

test("畫面：等的時候換人不串；隱藏了不存到自己那邊；別處刪掉的不復活；平常存檔照存", async () => {
  put(a, [item()]); const app = await page(); app.pick("阿生"); assert.equal(app.shown(), 1);
  app.press("行程操作選單"); app.press("一起排多個角色"); const old = app.of("onSaved").onSaved; app.of("onSaved").onClose(); app.pick("阿明"); old(); assert.equal(app.shown(), 0);
  app.press("行程操作選單"); app.press("只生成今天"); let release!: (text: string) => void; reply = () => new Promise<string>(resolve => { release = resolve; });
  const pending = app.press("確認"); for (let i = 0; i < 200 && !release; i += 1) await new Promise(resolve => setTimeout(resolve, 5));
  app.pick("小滿"); release(`${row(DAY, "14:00", "15:00")}\n【排完】`); await pending; assert.equal(list(b).length, 1); assert.equal(app.shown(), 0);
  app.pick("阿生"); let draft = app.edit("m"); draft()!.onChange({ ...draft()!.draft, title: "看牙" }); draft()!.onSave(); assert.equal(list(a)[0].title, "看牙"); assert.deepEqual(app.notices.slice(-1), ["行程已儲存"]);
  draft = app.edit("m"); put(a, []); draft()!.onSave(); assert.equal(list(a).length, 0); assert.match(app.notices.at(-1)!, /已經在別處刪掉/); assert.ok(draft(), "打的字還在"); draft()!.onClose();
  app.press("行程操作選單"); app.press("新增行程"); app.view.hidden = [a]; app.view.version += 1; const form = app.of("draft"); form.onChange({ ...form.draft, title: "他的事" }); app.of("draft").onSave();
  assert.equal(cal.loadOwnerCalendarPlans("user", "self").flatMap(x => x.items).length, 0); assert.match(app.notices.at(-1)!, /沒有儲存/);
});

test("畫面：今天和紅線照他的時區；設定只改那一項；記好的經期裡不再問", async () => {
  saveCharacters(loadCharacters().map(x => x.id === a ? { ...x, timeZone: "America/Los_Angeles" } : x)); at("2024-03-01T00:30:00");
  const app = await page(); assert.equal(app.of("todayIso").todayIso, NEXT); app.pick("阿生"); assert.equal(app.of("todayIso").todayIso, DAY); assert.equal(app.of("ownerNow").ownerNow().date, DAY);
  app.of("onOpenTimeline").onOpenTimeline(); const props = app.of("daysPerPage"); assert.deepEqual([props.todayIso, props.ownerNow().minute], [DAY, 8 * 60 + 30]);
  props.onOpenDaysPicker(); cal.saveCalendarConfig({ ...cal.loadCalendarConfig(), theme: "mint" }); app.draw().find(n => n.props.className === "calendar-days-option")!.props.onClick(); assert.equal(cal.loadCalendarConfig().theme, "mint");
  const has = async (day: string, setup: () => void) => { kvSet("ai_phone_menstrual_records_v1", "[]"); kvSet("ai_phone_menstrual_config_v1", "{}"); setup(); const own = await page(); own.of("onSelectDay").onSelectDay(day); return JSON.stringify(own.of("cyclePanel").cyclePanel).includes("經期來了\"}"); };
  const record = () => { period.startCurrentPeriod("2024-02-20"); period.finishCurrentPeriod("2024-02-24"); };
  assert.deepEqual([await has("2024-02-22", record), await has("2024-02-28", record), await has("2024-02-18", () => { period.startCurrentPeriod("2024-02-20"); }), await has(NEXT, () => { period.startCurrentPeriod("2024-03-10"); })], [false, true, false, true]);
});

test("時間軸：換日光節約那天不重複、不少一天", () => {
  const old = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    const source = readFileSync("components/calendar/detail-page.tsx", "utf8").match(/const addDaysIso = \(iso: string, n: number\) => (\{.*\});/)![1];
    const add = Function("parseIsoDate", "formatIsoDate", `return (iso, n) => ${source}`)(utils.parseIsoDate, utils.formatIsoDate);
    assert.deepEqual([add("2024-11-03", 1), add("2024-03-11", -1), add("2024-03-09", 2)], ["2024-11-04", "2024-03-10", "2024-03-11"]);
  } finally { process.env.TZ = old ?? "Asia/Taipei"; }
});

// ── 查錯高項 CX01、02、03、05 ──
const LATER = "2024-03-04";
test("兩週有同一個編號：改、刪第二週的，第一週的不動；搬到第一週兩筆都留；搬走或刪掉的照舊處理", async () => {
  const twins = async () => { put(a, [item({ title: "第一週" })]); put(a, [item({ title: "第二週", date: LATER })], LATER); const app = await page(); app.pick("阿生");
    const copy = [...(app.of("itemsByDate").itemsByDate as Map<string, CalendarScheduleItem[]>).values()].flat().find(x => x.date === LATER)!; app.of("onEditItem").onEditItem(copy);
    const form = () => app.draw().find(n => "draft" in n.props)!.props; return { ...app, form, change: (over: object) => form().onChange({ ...form().draft, ...over }) }; };
  const titles = () => [WEEK, LATER].map(week => list(a, week).map(x => x.title));
  let app = await twins(); app.change({ title: "改過" }); app.form().onSave(); assert.deepEqual(titles(), [["第一週"], ["改過"]]);
  app = await twins(); app.form().onDelete(); app.press("確認刪除"); assert.deepEqual(titles(), [["第一週"], []]);
  app = await twins(); app.change({ date: NEXT, endDate: NEXT }); app.form().onSave(); assert.deepEqual(titles(), [["第一週", "第二週"], []]); assert.equal(new Set(list(a).map(x => x.id)).size, 2);
  app = await twins(); put(a, [], LATER); app.form().onSave(); assert.deepEqual(titles(), [["第一週"], []]); assert.match(app.notices.at(-1)!, /已經在別處刪掉/);
  put(a, []); put(a, [item({ title: "只有一筆", date: LATER })], LATER); const one = await page(); one.pick("阿生"); const form = one.edit("m");
  put(a, [], LATER); put(a, [item({ title: "只有一筆", date: LATER })], "2024-03-11"); form()!.onSave(); assert.deepEqual([list(a, LATER).length, list(a, "2024-03-11").length], [1, 0], "打開之後搬到別週的還找得到");
});

test("睡到隔天、隔天那行寫到一半就斷：隔天原本的晚餐留著，也算還沒排；寫完整的照換", () => {
  const dinner = item({ id: "d", date: NEXT, title: "晚餐", startTime: "18:00", endTime: "19:00" }), night = row(DAY, "22:00", "07:00", "睡覺");
  for (const broken of [`${NEXT}|週五|`, `${NEXT}|週五|09:00|`, `${NEXT}|週五|九點|十點|家|🍎|看書`]) {
    put(a, [dinner]); const saved = engine.saveScheduleText(a, WEEK, [DAY, NEXT], `${night}\n${broken}`, true);
    assert.ok(list(a).some(x => x.title === "晚餐"), broken); assert.ok(saved.incomplete.includes(NEXT)); assert.ok(list(a).some(x => x.date === DAY && x.title === "睡覺"));
  }
  put(a, [dinner]); engine.saveScheduleText(a, WEEK, [DAY, NEXT], `${night}\n${row(NEXT, "10:00", "22:00", "看展")}\n【排完】`, false);
  assert.deepEqual(list(a).filter(x => x.date === NEXT).map(x => x.title), ["睡覺", "看展"]);
});

test("名字只有一個字：她的私事不進幾個角色共用的提示；月底、這個月的照寫", async () => {
  asUser("月"); const text = async (thread: string) => { threads.saveScheduleThreads(a, "2024-02-28", [thread]); sent = []; reply = () => "【排完】"; await batch.generateScheduleBatches([a, b], WEEK); return sent.join("\n"); };
  for (const secret of ["月的私人診斷結果", "整理月的診斷結果", "陪診：月生病了", "月"]) assert.ok(!(await text(secret)).includes(`還沒做完的事：${secret}`), secret);
  for (const plain of ["月底交報告", "整理這個月的帳", "整理10月的帳", "看月亮"]) assert.ok((await text(plain)).includes(`還沒做完的事：${plain}`), plain);
});

test("CX04 排出來的全被手動行程擋掉：上次沒做完的事還在；有放進去的照舊更新", () => {
  threads.saveScheduleThreads(a, "2024-02-28", ["複習英文"]); put(a, [item({ source: "manual", title: "值班" })]);
  assert.ok(engine.saveScheduleText(a, WEEK, [DAY], `${row()}\n【排完】`, false).blocked); assert.equal(threads.loadScheduleThreads(a, DAY)[0]?.text, "複習英文");
  assert.equal(engine.saveScheduleText(a, WEEK, [DAY], `${row(DAY, "14:00", "15:00")}\n【排完】`, false).blocked, undefined); assert.deepEqual(threads.loadScheduleThreads(a, DAY), []);
});

test("CX06 標題寫跟別人去、順便替她買：不算跟她約好；真的有她的照算", () => {
  const promise = (title: string) => userPlan.isUserPromise({ title, agreed: true, source: "generated" }, context());
  for (const title of ["跟同事逛街順便替小滿買便當", "和阿明逛街，幫小滿拿包裹"]) assert.equal(promise(title), false, title);
  for (const title of ["跟同事和小滿逛街", "替小滿買便當", "跟小滿逛街，替小滿拿包", "小滿和同事吃飯"]) assert.equal(promise(title), true, title);
});
