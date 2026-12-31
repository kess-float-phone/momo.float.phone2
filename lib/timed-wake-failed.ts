// lib/timed-wake-failed.ts — 她自己排的定時訊息沒送成：對話裡放一行「定時訊息沒有送出 · 重新傳送」。
// 原本那一筆整份存在那一行上（ChatMessage.timedWake），跟著聊天紀錄走，重開、備份還原都在；重新傳送就用那份。
// 正在送的另外記一筆：送到一半 App 被關掉，下次打開先看有沒有送到，不會自己再送。
import { deleteChatMessagesByIds, loadChatMessages, pushChatMessage, type ChatMessage } from "./chat-storage";
import { TIMED_NOTICE_HEAD } from "./chat-line-notes";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { isPersonalPushCloudActive } from "./personal-push-cloud";
import { failureDetail } from "./reply-failure";
import type { TimedWakeSchedule } from "./timed-wake-storage";

export const TIMED_WAKE_SENDING_KEY = "float_timed_wake_sending_v1";
registerKvMigration(TIMED_WAKE_SENDING_KEY);

/** 雲端會在手機斷掉 90 秒後接手把那次送完：這段時間內還不能說沒送出 */
export const CLOUD_TAKEOVER_MS = 3 * 60_000;
export const UNSURE_REASON = "送到一半 App 就關掉了，沒看到他傳來";

/** unsure：送到一半就關掉，不知道有沒有送出去 */
export type TimedWakeSending = { wake: TimedWakeSchedule; startedAt: number; unsure?: true };
export const timedProactiveId = (wakeId: string): string => `timed_${wakeId}`;

export function loadTimedWakeSending(): TimedWakeSending[] {
  try {
    const list: unknown = JSON.parse(kvGet(TIMED_WAKE_SENDING_KEY) || "[]");
    return Array.isArray(list) ? list.filter((item): item is TimedWakeSending => typeof item?.wake?.id === "string" && typeof item.wake.sessionId === "string" && Number.isFinite(item.startedAt)) : [];
  } catch { return []; }
}
const save = (list: TimedWakeSending[]) => kvSet(TIMED_WAKE_SENDING_KEY, JSON.stringify(list));
export function markTimedWakeSending(wake: TimedWakeSchedule, startedAt = Date.now()): void {
  save([...loadTimedWakeSending().filter(item => item.wake.id !== wake.id), { wake, startedAt }]);
}
export function clearTimedWakeSending(wakeId: string): void {
  const list = loadTimedWakeSending();
  if (list.some(item => item.wake.id === wakeId)) save(list.filter(item => item.wake.id !== wakeId));
}

/** 手機斷掉後雲端可能正在接手 */
export const mayStillArrive = (item: TimedWakeSending, now = Date.now()): boolean =>
  isPersonalPushCloudActive() && now - item.startedAt < CLOUD_TAKEOVER_MS && now >= item.startedAt;

/**
 * 這一次他有沒有真的傳來。since 只在不確定時給：開始送之後第一個說話的是他，就是送到了；
 * 她先說了話的，後面那則是在回她，不算
 */
export function timedWakeArrived(messages: readonly ChatMessage[], wakeId: string, since?: number): boolean {
  const mark = timedProactiveId(wakeId);
  if (delivered.has(wakeId) || messages.some(msg => msg.role === "assistant" && msg.proactiveId === mark)) return true;
  if (since === undefined) return false;
  const next = messages.find(msg => msg.role !== "system" && Date.parse(msg.createdAt) >= since);
  return next?.role === "assistant";
}

const noticesOf = (sessionId: string, wakeId: string): string[] =>
  loadChatMessages(sessionId).filter(msg => msg.role === "system" && msg.timedWake?.wake.id === wakeId).map(msg => msg.id);
export function removeTimedWakeNotice(sessionId: string, wakeId: string): void {
  const ids = noticesOf(sessionId, wakeId);
  if (ids.length) deleteChatMessagesByIds(sessionId, ids);
}
const delivered = new Set<string>();
/** 雲端替他送到了：那一行和記著的都拿掉 */
export function noteTimedWakeDelivered(wakeId: string): void {
  const sessionId = loadTimedWakeSending().find(item => item.wake.id === wakeId)?.wake.sessionId ?? /^timed_wake_(.+)_\d+_[a-z0-9]+$/.exec(wakeId)?.[1];
  delivered.add(wakeId);
  clearTimedWakeSending(wakeId);
  if (sessionId) removeTimedWakeNotice(sessionId, wakeId);
}
/** 放那一行；同一筆本來就有的換掉，永遠只有一行 */
export function pushTimedWakeNotice(sending: TimedWakeSending, reason: string, error?: unknown): ChatMessage {
  const { wake } = sending, noticeDetail = failureDetail(error);
  removeTimedWakeNotice(wake.sessionId, wake.id);
  return pushChatMessage({ sessionId: wake.sessionId, role: "system", content: `${TIMED_NOTICE_HEAD}：${reason}`, timedWake: sending, ...(noticeDetail ? { noticeDetail } : {}) });
}
