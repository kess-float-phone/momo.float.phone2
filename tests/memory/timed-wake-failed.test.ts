// 她自己排的定時訊息沒送成：對話裡一行「定時訊息沒有送出 · 重新傳送」，用原本那份、只傳一次；不進提示詞和記憶。假模型
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isTechnicalNotice, lastRealMessage, noticeView, staleNotices } from "../../lib/chat-line-notes";
import { loadChatMessages, pushChatMessage, type ChatMessage } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadChatSessions } from "../../lib/chat-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { resendTimedWake, startFollowUpService, stopFollowUpService } from "../../lib/follow-up-service";
import { hydrateKvDb, kvSet } from "../../lib/kv-db";
import * as failed from "../../lib/timed-wake-failed";
import { TIMED_WAKE_SCHEDULES_KEY, loadTimedWakeSchedules, saveTimedWakeSchedule, type TimedWakeSchedule } from "../../lib/timed-wake-storage";

(globalThis as { document?: unknown }).document ??= Object.assign(new EventTarget(), { hidden: false, visibilityState: "visible", querySelector: () => null });
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const until = async (ok: () => boolean, ms = 12_000) => { for (let t = 0; t < ms && !ok(); t += 50) await wait(50); assert.ok(ok(), "等不到"); };
const notices = (sid: string) => loadChatMessages(sid).filter(item => item.timedWake);
const said = (sid: string) => loadChatMessages(sid).filter(item => item.role === "assistant").map(item => item.content);
let seq = 0;
function schedule(sid: string, id: string, over: Partial<TimedWakeSchedule> = {}): TimedWakeSchedule {
  const now = Date.now(), wake = { id: `timed_wake_${sid}_${now}_t${++seq}`, sessionId: sid, characterId: id, createdAt: now - 60_000, fireAt: now - 1000, delayMinutes: 1, intent: "提醒我帶傘出門", source: "user", ...over } as TimedWakeSchedule;
  saveTimedWakeSchedule(wake); return wake;
}
/** 讓背景服務真的跑一次 */
async function poll(ok: () => boolean) {
  startFollowUpService();
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 9000 }); // 過了剛打開的那幾秒
  try { await until(ok); } finally { stopFollowUpService(); mock.timers.reset(); }
}
function room() { const x = newChar(); pushChatMessage({ sessionId: x.sid, role: "user", content: "早", createdAt: new Date(Date.now() - 3_600_000).toISOString() }); return x; }
beforeEach(async () => { await hydrateKvDb(); mock.timers.reset(); kvSet(TIMED_WAKE_SCHEDULES_KEY, "[]"); kvSet(failed.TIMED_WAKE_SENDING_KEY, "[]"); });

/** 直接放一行沒送出的 */
function failedLine(unsure = false) {
  const x = room(), wake = schedule(x.sid, x.id); kvSet(TIMED_WAKE_SCHEDULES_KEY, "[]");
  const line = failed.pushTimedWakeNotice({ wake, startedAt: Date.now() - 600_000, ...(unsure ? { unsure: true as const } : {}) }, "連不上服務商");
  return { ...x, wake, line };
}

test("到點沒送成：只有一行，原本那一份整筆還在，不會自己再送", async () => {
  const { id, sid } = room(), wake = schedule(sid, id); setModel(() => ({ status: 500 }));
  await poll(() => notices(sid).length > 0);
  const tried = calls.length;
  startFollowUpService(); mock.timers.enable({ apis: ["Date"], now: Date.now() + 9000 }); await wait(3500); stopFollowUpService(); mock.timers.reset();
  assert.equal(calls.length, tried); assert.equal(notices(sid).length, 1);
  assert.deepEqual(notices(sid)[0].timedWake!.wake, wake); assert.equal(notices(sid)[0].timedWake!.wake.intent, "提醒我帶傘出門");
  const view = noticeView(notices(sid)[0]);
  assert.deepEqual([view.label, view.action, view.redo], ["定時訊息沒有送出", "重新傳送", "重新傳送"]); assert.ok(view.reason && !view.reason.includes("⚠️"));
  assert.deepEqual(loadTimedWakeSchedules(), []); assert.deepEqual(failed.loadTimedWakeSending(), []);
});

test("角色自己約的沒送成：照舊不進對話", async () => {
  const { id, sid } = room(), before = loadChatMessages(sid).length; schedule(sid, id, { source: "tool" }); setModel(() => ({ status: 500 }));
  await poll(() => calls.length > 0 && !loadTimedWakeSchedules().length); await wait(300);
  assert.equal(loadChatMessages(sid).length, before);
});

test("重新傳送：用原本那份，送成那一行就不見；連按兩次只送一次", async () => {
  const { sid, line } = failedLine(); setModel(async () => { await wait(150); return "帶傘了嗎"; });
  const [a, b] = await Promise.all([resendTimedWake(sid, line.id), resendTimedWake(sid, line.id)]);
  assert.deepEqual([a, b], ["sent", "busy"]); assert.equal(calls.length, 1);
  assert.deepEqual(said(sid), ["帶傘了嗎"]); assert.equal(notices(sid).length, 0);
  assert.equal(await resendTimedWake(sid, line.id), "gone"); assert.equal(calls.length, 1);
});

test("重新傳送又沒成：還是一行，內容還在，可以再按", async () => {
  const { sid, line, wake } = failedLine(); setModel(() => ({ status: 500 }));
  assert.equal(await resendTimedWake(sid, line.id), "failed");
  assert.equal(notices(sid).length, 1); assert.deepEqual(notices(sid)[0].timedWake!.wake, wake);
  setModel(() => "帶傘了嗎"); assert.equal(await resendTimedWake(sid, notices(sid)[0].id), "sent"); assert.equal(notices(sid).length, 0);
});

test("收到一半斷線：已經有字的算送到，不留那一行、不再送", async () => {
  const { sid, line } = failedLine(); setModel(() => ({ truncated: "帶傘了嗎？外面" }));
  await resendTimedWake(sid, line.id);
  if (said(sid).length) assert.equal(notices(sid).length, 0); else assert.equal(notices(sid).length, 1);
  assert.equal(await resendTimedWake(sid, line.id), "gone");
});

test("送到一半 App 關掉再打開：沒看到他傳來才放那一行，不自動重送；看得到就不放", async () => {
  const { id, sid } = room(), wake = schedule(sid, id); kvSet(TIMED_WAKE_SCHEDULES_KEY, "[]"); setModel(() => "不該送");
  failed.markTimedWakeSending(wake, Date.now() - 600_000);
  await poll(() => notices(sid).length === 1);
  assert.equal(calls.length, 0); assert.equal(notices(sid)[0].timedWake!.unsure, true); assert.deepEqual(failed.loadTimedWakeSending(), []);
  const came = room(), other = schedule(came.sid, came.id); kvSet(TIMED_WAKE_SCHEDULES_KEY, "[]");
  failed.markTimedWakeSending(other, Date.now() - 600_000); pushChatMessage({ sessionId: came.sid, role: "assistant", content: "帶傘了嗎" });
  await poll(() => !failed.loadTimedWakeSending().length);
  assert.equal(notices(came.sid).length, 0); assert.equal(calls.length, 0);
});

test("按下去先查：上次其實有送到，就拿掉那一行、不再送", async () => {
  const { sid, line } = failedLine(true); setModel(() => "不該送"); pushChatMessage({ sessionId: sid, role: "assistant", content: "帶傘了嗎" });
  assert.equal(await resendTimedWake(sid, line.id), "arrived"); assert.equal(calls.length, 0); assert.equal(notices(sid).length, 0);
  // 確定沒送成的，後來他因為別的事說話不算
  const sure = failedLine(); setModel(() => "帶傘了嗎"); pushChatMessage({ sessionId: sure.sid, role: "assistant", content: "在忙" });
  assert.equal(await resendTimedWake(sure.sid, sure.line.id), "sent"); assert.equal(calls.length, 1);
  // 雲端替他送到了
  const cloud = failedLine(); failed.noteTimedWakeDelivered(cloud.wake.id); assert.equal(notices(cloud.sid).length, 0);
});

test("他後來回了話、又有別的失敗：那一行還在；不擠掉別的", () => {
  const { sid, line } = failedLine();
  pushChatMessage({ sessionId: sid, role: "user", content: "在嗎" }); pushChatMessage({ sessionId: sid, role: "assistant", content: "在" });
  const fail = pushChatMessage({ sessionId: sid, role: "system", content: "⚠️ 回覆失敗：連不上服務商" });
  const stale = staleNotices(loadChatMessages(sid)); assert.ok(!stale.has(line.id) && !stale.has(fail.id));
});

test("不進提示詞、不算說過話；備份帶得到", async () => {
  const { sid, line } = failedLine();
  assert.ok(isTechnicalNotice(line)); assert.equal(lastRealMessage(loadChatMessages(sid))?.content, "早");
  const { llmMessages } = await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true } as never);
  assert.doesNotMatch(JSON.stringify(llmMessages), /定時訊息沒有送出|提醒我帶傘/);
  assert.ok(JSON.stringify(DATA_MODULES).includes(failed.TIMED_WAKE_SENDING_KEY));
  assert.deepEqual((JSON.parse(JSON.stringify(line)) as ChatMessage).timedWake, line.timedWake);
});
