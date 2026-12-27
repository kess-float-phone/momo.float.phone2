// 查錯 152、154、155：手動行程優先、線下長短照她這一輪講的、在場主持也不講買賣（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cloneWeekPlanWithManualEdits, loadCalendarWeekPlan, normalizeGeneratedScheduleItems, replaceCalendarWeekItems, yieldToManualItems } from "../../lib/calendar-storage";
import { buildOfflineTurnReminder } from "../../lib/chat-offline-bridge";
import type { CalendarScheduleItem } from "../../lib/calendar-types";

const DAY = "2026-12-30", NEXT = "2026-12-31", WEEK = "2026-12-28";
const make = (date: string, startTime: string, endTime: string, title: string, source: "manual" | "generated" = "generated"): CalendarScheduleItem => ({
  ...normalizeGeneratedScheduleItems([{ date, startTime, endTime, location: title, title }])[0], source,
});
const spans = (items: CalendarScheduleItem[]) => items.map(i => `${i.startTime}-${i.endTime} ${i.title}`);

test("重排：完全重疊不收、部分重疊讓開、包住手動的分兩段、剛好接著照留；別天不影響", () => {
  const manual = [make(DAY, "22:00", "22:30", "回診", "manual")];
  const run = (...items: CalendarScheduleItem[]) => spans(yieldToManualItems(items, manual));
  assert.deepEqual(run(make(DAY, "22:00", "22:30", "讀小說")), []);
  assert.deepEqual(run(make(DAY, "21:00", "22:15", "讀小說")), ["21:00-22:00 讀小說"]);
  assert.deepEqual(run(make(DAY, "22:10", "23:00", "讀小說")), ["22:30-23:00 讀小說"]);
  assert.deepEqual(run(make(DAY, "21:00", "23:59", "讀小說")), ["21:00-22:00 讀小說", "22:30-23:59 讀小說"]);
  assert.deepEqual(run(make(DAY, "21:55", "22:40", "讀小說")), ["22:30-22:40 讀小說"], "剩幾分鐘的零碎時段不留");
  assert.deepEqual(run(make(DAY, "21:00", "22:00", "走路"), make(DAY, "22:30", "23:00", "回家")), ["21:00-22:00 走路", "22:30-23:00 回家"]);
  assert.deepEqual(run(make(NEXT, "22:00", "22:30", "讀小說")), ["22:00-22:30 讀小說"]);
});

test("跨午夜（拆成兩天各一段）和好幾個角色一起排：手動的原樣留著，誰的約只影響誰", () => {
  const a = newChar().id, b = `${a}_b`;
  const night = [make(DAY, "23:00", "23:59", "夜診", "manual"), make(NEXT, "00:00", "01:00", "夜診", "manual")];
  replaceCalendarWeekItems("character", a, WEEK, night);
  const sleep = [make(DAY, "22:00", "23:59", "睡覺"), make(NEXT, "00:00", "07:00", "睡覺")];
  for (const id of [a, b]) cloneWeekPlanWithManualEdits("character", id, WEEK, sleep, [DAY, NEXT]);
  const saved = (id: string) => loadCalendarWeekPlan("character", id, WEEK)!.items;
  assert.deepEqual(spans(saved(a)), ["22:00-23:00 睡覺", "23:00-23:59 夜診", "00:00-01:00 夜診", "01:00-07:00 睡覺"]);
  assert.deepEqual(spans(saved(b)), ["22:00-23:59 睡覺", "00:00-07:00 睡覺"]);
  for (const item of night) {
    const kept = saved(a).find(x => x.id === item.id)!;
    assert.deepEqual([kept.source, kept.startTime, kept.endTime, kept.location], ["manual", item.startTime, item.endTime, item.location]);
  }
  assert.equal(new Set(saved(a).map(x => x.id)).size, 4);
});

test("線下：這一輪講了長短就照她的，沒講跟以前一樣；圍觀群不帶", () => {
  for (const group of [false, true]) {
    const text = buildOfflineTurnReminder({ charName: "阿澈", userName: "小晴", novel: true, group });
    assert.match(text, /長短先看小晴這一輪有沒有交代[^\n]*就照那個寫[^\n]*禁止補長；沒有交代，才照規定的篇幅/);
    assert.match(text, /1000 字左右是起點，不是上限/);
    assert.ok(text.indexOf("長短先看") < text.indexOf("1000 字左右"));
  }
  assert.doesNotMatch(buildOfflineTurnReminder({ charName: "角色們", userName: "小晴", novel: true, group: true, userAbsent: true }), /長短先看/);
});

test("在場主持：開場、串場、成刊都從同一處帶「感情不是買賣」，只帶一次", () => {
  const src = readFileSync("lib/interview-magazine-engine.ts", "utf8");
  assert.equal(src.split("PLAIN_TALK_RULE").length - 1, 2, "引入一次、共用的主持提示詞帶一次");
  const calls = src.split("await callHostJson<").length - 1;
  // 成刊和它的預覽共用 buildArticlePrompt，那裡面也是同一份主持提示詞
  const direct = (src.match(/await callHostJson<[^(]*\(\s*context,\s*buildHostSystemPrompt\(context, \[/g) ?? []).length;
  const article = (src.match(/await callHostJson<[^(]*\(context, system, user\)/g) ?? []).length;
  assert.match(src, /function buildArticlePrompt[\s\S]*?system: buildHostSystemPrompt\(context, \[/);
  assert.equal(src.split("buildArticlePrompt(context, ").length - 1, 2, "預覽和實際送出");
  assert.equal(direct + article, calls, "每個主持請求都走共用的那一份");
});

test("建立群聊選人時補加好友：進通訊錄、留一則提示、不打 API；重複加不會多一位", async () => {
  const { calls } = await import("./helpers/memory-kit");
  const { addFriend } = await import("../../lib/add-friend");
  const { loadChatContacts, loadChatMessages } = await import("../../lib/chat-storage");
  const { id } = newChar();
  const { session, readded } = addFriend(id);
  assert.equal(readded, false);
  assert.match(loadChatMessages(session.id).at(-1)!.content, /已添加了阿澈/);
  assert.equal(addFriend(id).readded, true);
  assert.equal(loadChatContacts().filter(c => c.characterId === id).length, 1);
  assert.equal(calls.length, 0);
});

test("新手清單：加了好友、只傳出訊息都不算，收到第一則回覆就打勾；清單會跟著新訊息更新", async () => {
  const { readProgress } = await import("../../components/chat/onboarding-checklist");
  const { addFriend } = await import("../../lib/add-friend");
  const { pushChatMessage } = await import("../../lib/chat-storage");
  const { id } = newChar();
  const { session } = addFriend(id, { greeting: "你好" });
  assert.equal(readProgress().chat, false);
  pushChatMessage({ sessionId: session.id, role: "assistant", content: "嗨" } as never);
  assert.equal(readProgress().chat, true);
  assert.match(readFileSync("components/chat/onboarding-checklist.tsx", "utf8"), /addEventListener\(CHAT_MESSAGE_PUSHED_EVENT, refresh\)/);
});

test("清理：不再說會自動備份，確認視窗可以先匯出；清理和匯入的重開說明分開", () => {
  const src = readFileSync("components/settings/data-management.tsx", "utf8");
  assert.doesNotMatch(src, /會先嚐試備份/);
  assert.match(src, /清理不會自動備份/);
  assert.match(src, /label: "先匯出備份", onClick: \(\) => handleExport\(confirmRequest\.moduleIds\)/);
  const message = src.slice(src.indexOf("function buildRestartMessage"), src.indexOf("export function DataManagement"));
  const cleared = message.slice(message.indexOf("if (cleared)"), message.indexOf("return `${summary}\\n\\n資料已經寫進本機"));
  assert.ok(cleared.length > 0);
  assert.doesNotMatch(cleared, /匯入|寫進本機/);
});
