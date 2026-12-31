// lib/said-wake.ts — 他說了「晚點再找你」就真的會來：在本機記一筆，走稍後主動聯絡那一套（到點、雲端兜底、已排程清單）。
// 記、取消、算時間都不呼叫模型；到點那次才用 1 次。
import { clipText } from "./clip-text";
import { itemEndsAt, loadCharRoutine, loadTodayItems, scheduleTimeZoneOf } from "./char-routine";
import { getPresence } from "./char-presence";
import { zonedWallClock } from "./calendar-storage";
import { formatIsoDate } from "./calendar-utils";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { isCharacterGone } from "./gone";
import { IDLE_RECONNECT_MAX_CONSECUTIVE, loadIdleReconnectRules } from "./idle-reconnect-storage";
import { zonedInstant } from "./letter-post";
import { characterRestingAt, nextAwakeAt } from "./proactive-timing";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { cancelBailoutKey, rollPastPushQuietHours } from "./push-bailout-client";
import { isWithinPushQuietHours } from "./push-client";
import { isSaidWakeOn, markSaidWakeDone, saidWakeDone } from "./said-wake-store";
import { readSaidWake, type SaidWhen } from "./said-wake-text";
import { loadTimedWakeSchedules, makeTimedWakeId, removeTimedWakeSchedule, saveTimedWakeSchedule, updateTimedWakeSchedule, type SaidWakeSource, type TimedWakeSchedule } from "./timed-wake-storage";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** 過了這麼久才有機會送（App 一直關著）：不來了 */
const LATE_MS = DAY;
/** 跟別的主動訊息隔不到這麼久，只來一次 */
const NEAR_MS = 30 * MIN;
/** 看後面幾則就夠；那句話排在更前面，表示早就聊過去了 */
const TAIL = 120;

// ── 時間 ──
export const isBusy = (characterId: string, at: number): boolean => ["busy", "dnd", "sleep"].includes(getPresence(characterId, new Date(at))?.status ?? "");

/** 他這段忙到什麼時候；看不出在忙就回 null。work：下班、下課那種，看今天最後一段工作 */
function busyUntil(characterId: string, at: number, work: boolean): number | null {
  const zone = scheduleTimeZoneOf(characterId), now = new Date(at), items = loadTodayItems(characterId, now, zone);
  if (work) {
    const end = Math.max(...items.filter(item => /上班|上課|公司|辦公|工作|值班|會議|開會/.test(item.title) && !/下班|下課/.test(item.title)).map(item => itemEndsAt(item, now, zone).getTime()), 0);
    if (end > at) return end;
    const wall = zonedWallClock(now, zone), today = formatIsoDate(wall);
    for (const busy of loadCharRoutine(characterId)?.busy ?? []) {
      if (!/班|工作|課|學/.test(busy.label) || (busy.days.length && !busy.days.includes(wall.getDay()))) continue;
      const [h, m] = busy.end.split(":").map(Number), until = zonedInstant(today, h * 60 + m, zone).getTime();
      if (until > at) return until;
    }
  }
  // 現在在忙，或說了「先去忙」、等一下就要開始忙：到那一段結束
  let start = at;
  if (!isBusy(characterId, at)) {
    start = 0;
    for (let t = at + 10 * MIN; t <= at + HOUR; t += 10 * MIN) if (isBusy(characterId, t)) { start = t; break; }
  }
  if (start) {
    for (let t = start; t - start <= 16 * HOUR; t += 5 * MIN) if (!isBusy(characterId, t)) return Math.floor(t / (5 * MIN)) * 5 * MIN;
    return null;
  }
  const current = items.find(item => item.id === getPresence(characterId, now)?.currentId);
  const end = current ? itemEndsAt(current, now, zone).getTime() : 0;
  return end > at && end - at <= 3 * HOUR ? end : null;
}

function clockAt(characterId: string, at: number, when: Extract<SaidWhen, { kind: "clock" | "part" }>): number {
  const zone = scheduleTimeZoneOf(characterId), wall = zonedWallClock(new Date(at), zone);
  const on = (offset: number, minute: number) => zonedInstant(formatIsoDate(new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + offset)), minute, zone).getTime();
  const [h, m] = when.time.split(":").map(Number), minute = h * 60 + m;
  // 沒說上午下午：接下來最近的那個；隔天的「三點」不會是半夜
  const choices = when.kind === "clock" && when.bare ? [minute % 720, minute % 720 + 720] : [minute];
  if (when.day) return Math.max(...choices.filter((value, _, all) => all.length === 1 || value >= 7 * 60).slice(0, 1).map(value => on(when.day!, value)));
  for (const offset of [0, 1]) for (const value of choices) if (on(offset, value) > at + MIN) return on(offset, value);
  return on(1, minute);
}

/** 睡覺、繁忙、安靜時段往後挪；挪過的再隔一下，不會剛好踩在那一刻 */
function settle(characterId: string, at: number, jitter: number): number {
  let time = at;
  for (let i = 0; i < 4; i += 1) {
    const free = rollPastPushQuietHours(nextAwakeAt(characterId, rollPastPushQuietHours(time)));
    if (free <= time) return time;
    time = free + (3 + jitter * 12) * MIN;
  }
  return time;
}

/** 什麼時候來。同一份資料每次算出來都一樣，行程改了重算才知道要不要跟著改 */
export function saidWakeTime(characterId: string, said: Pick<SaidWakeSource, "at" | "when" | "jitter">): number {
  const { at, when, jitter } = said;
  let time: number;
  if (when.kind === "after") time = at + when.minutes * MIN + jitter * Math.min(10, Math.max(2, when.minutes / 10)) * MIN;
  else if (when.kind === "clock") time = clockAt(characterId, at, when) + jitter * 6 * MIN;
  else if (when.kind === "part" && (when.day || clockAt(characterId, at, when) - at < 18 * HOUR)) time = clockAt(characterId, at, when) + jitter * HOUR;
  else {
    const until = busyUntil(characterId, at, when.kind === "work");
    const soon = when.kind === "free" && when.soon;
    time = until !== null ? until + (3 + jitter * 20) * MIN : at + (soon ? 15 + jitter * 25 : 45 + jitter * 60) * MIN;
  }
  return settle(characterId, time, jitter);
}

// ── 記與取消 ──
type Round = Pick<ChatMessage, "responseBatchId" | "responseRoundId" | "createdAt">;
const sameRound = (a: Round, b: Round): boolean => a.responseBatchId || b.responseBatchId ? a.responseBatchId === b.responseBatchId : Math.abs(Date.parse(a.createdAt) - Date.parse(b.createdAt)) < 2 * MIN;
/** 她在這個聊天室說話、傳東西、下指令 */
const isHers = (message: ChatMessage): boolean => message.role === "user" || message.mediaType === "system_instruction";
const isSpoken = (message: ChatMessage): boolean => message.role === "assistant" && !message.isRetracted && message.status !== "rejected" && (!message.origin || message.origin === "chat")
  && (!message.mediaType || message.mediaType === "quote" || message.mediaType === "audio");

function readMessage(messages: readonly ChatMessage[], index: number, characterId: string) {
  const message = messages[index], text = (item: ChatMessage) => stripStateAndInnerForPrompt(item.content || "");
  if (!isSpoken(message)) return null;
  const before = messages[index - 1];
  const names = loadCharacters().filter(item => item.id !== characterId).map(item => item.name?.trim() ?? "");
  return readSaidWake(text(message), names, before && isSpoken(before) && sameRound(before, message) ? text(before) : "");
}

const saidWakes = (sessionId?: string): TimedWakeSchedule[] => loadTimedWakeSchedules().filter(item => item.source === "said" && (!sessionId || item.sessionId === sessionId));

/** 她設的「沉默超過多久」下一次什麼時候會來；沒有就 null */
export function idleDueAt(sessionId: string): number | null {
  const rule = loadIdleReconnectRules().find(item => item.sessionId === sessionId);
  const hers = rule && [...loadChatMessages(sessionId)].reverse().find(item => item.role === "user");
  if (!rule || !hers) return null;
  const last = Date.parse(hers.createdAt), interval = Math.max(1, rule.intervalMinutes) * MIN;
  if ((rule.lastFiredAt && rule.lastFiredAt > last ? rule.consecutiveCount : 0) >= IDLE_RECONNECT_MAX_CONSECUTIVE) return null;
  return rollPastPushQuietHours(nextAwakeAt(rule.characterId, Math.max(last + interval, rule.lastFiredAt ? rule.lastFiredAt + interval : 0, rule.suppressedUntil ?? 0)));
}
const nearIdle = (sessionId: string, at: number): boolean => { const due = idleDueAt(sessionId); return due !== null && Math.abs(due - at) < NEAR_MS; };

function drop(wake: TimedWakeSchedule): void {
  removeTimedWakeSchedule(wake.id);
  cancelBailoutKey(`timedwake:${wake.id}`);
}
function arm(wake: TimedWakeSchedule): void {
  void import("./push-bailout-client").then(mod => mod.armTimedWakeBailout(wake)).catch(() => undefined);
}

/** 她傳訊息、打電話、重試、換版本：剛才說的就不用來了 */
export function dropSaidWakes(sessionId: string): void {
  for (const wake of saidWakes(sessionId)) drop(wake);
}
/** 她在清單上刪掉：那一句不再記回來 */
export function forgetSaidWake(wake: TimedWakeSchedule): void {
  if (wake.said) markSaidWakeDone({ messageId: wake.said.messageId, sessionId: wake.sessionId, at: Date.now() });
}
export function dropSaidWakesOf(characterId: string): void {
  for (const wake of saidWakes()) if (wake.characterId === characterId) drop(wake);
}

/** 那句話還算不算數：還在、沒收回、沒改掉，後面她沒說話，他也還沒來過 */
function stillStands(wake: TimedWakeSchedule, now: number): boolean {
  const { said } = wake;
  if (!said || isCharacterGone(wake.characterId) || !isSaidWakeOn(wake.characterId) || now - wake.fireAt > LATE_MS) return false;
  const messages = loadChatMessages(wake.sessionId, TAIL), index = messages.findIndex(item => item.id === said.messageId);
  if (index < 0 || !readMessage(messages, index, wake.characterId)) return false;
  for (const later of messages.slice(index + 1)) {
    // 後來才補進來的舊訊息（合併聊天室、匯入）不算接著聊
    if (Date.parse(later.createdAt) < said.at) continue;
    if (isHers(later)) return false;
    if (later.role !== "assistant" || later.isRetracted || sameRound(later, messages[index])) continue;
    // 沒回時追著傳的那幾則不算來過，離約好的時間很近才算
    if (!later.followUpIndex || Date.parse(later.createdAt) > wake.fireAt - NEAR_MS) return false;
  }
  return !nearIdle(wake.sessionId, wake.fireAt);
}

/** 看這個聊天室他最後那一輪有沒有說要來，有就記。她設的定時、他用工具設的都不蓋掉 */
export function noteSaidWake(sessionId: string, now = Date.now()): TimedWakeSchedule | null {
  const session = loadChatSessions().find(item => item.id === sessionId);
  if (!session || session.isGroup || session.isBlacklisted || isCharacterGone(session.contactId) || !isSaidWakeOn(session.contactId)) return null;
  const messages = loadChatMessages(sessionId, TAIL), last = messages.map(item => item.role === "assistant").lastIndexOf(true);
  if (last < 0) return null;
  let index = last, hit: ReturnType<typeof readMessage> = null;
  for (; index >= 0 && !isHers(messages[index]); index -= 1) {
    if (messages[index].role !== "assistant") continue;
    if (!sameRound(messages[index], messages[last])) return null;
    hit = readMessage(messages, index, session.contactId);
    if (hit) break;
  }
  if (!hit || index < 0) return null;
  const message = messages[index], at = Date.parse(message.createdAt), used = saidWakeDone();
  if (!Number.isFinite(at) || messages.slice(last + 1).some(isHers) || used.some(item => item.messageId === message.id)) return null;
  // 上次說了來過、她還沒回：這次又說晚點再來，不再接著排
  const hers = [...messages].reverse().find(isHers), since = hers ? Date.parse(hers.createdAt) : 0;
  if (used.some(item => item.came && item.sessionId === sessionId && item.at > since)) return null;
  const mine = loadTimedWakeSchedules().filter(item => item.sessionId === sessionId && !item.cancelled && item.source !== "random");
  if (mine.some(item => item.source !== "said" || item.said?.messageId === message.id)) return null;
  const said: SaidWakeSource = { messageId: message.id, quote: clipText(hit.quote, 80), at, when: hit.when, jitter: Math.random() };
  const due = saidWakeTime(session.contactId, said);
  if (now - due > LATE_MS) return null;
  const fireAt = due > now ? due : settle(session.contactId, now + MIN, said.jitter);
  if (nearIdle(sessionId, fireAt)) return null;
  const wake: TimedWakeSchedule = { id: makeTimedWakeId(sessionId), sessionId, characterId: session.contactId, createdAt: at, fireAt, delayMinutes: Math.max(1, Math.round((fireAt - at) / MIN)), intent: said.quote, source: "said", said };
  for (const old of saveTimedWakeSchedule(wake)) cancelBailoutKey(`timedwake:${old.id}`);
  arm(wake);
  return wake;
}

/** 對一次：不算數的拿掉；還沒到的，行程改了就跟著改時間 */
export function syncSaidWakes(now = Date.now(), sessionId?: string, retime = false): void {
  if (!loadChatSessions().length) return; // 聊天紀錄還沒讀進來，不能當成那句不在了
  for (const wake of saidWakes(sessionId)) {
    if (!stillStands(wake, now)) { drop(wake); continue; }
    if (!retime || wake.fireAt <= now) continue;
    const fireAt = saidWakeTime(wake.characterId, wake.said!);
    if (fireAt > now && Math.abs(fireAt - wake.fireAt) > MIN) {
      const moved = { ...wake, fireAt, delayMinutes: Math.max(1, Math.round((fireAt - wake.createdAt) / MIN)) };
      updateTimedWakeSchedule(moved);
      arm(moved);
    }
  }
}

/** 到點了能不能現在送。睡著、繁忙、安靜時段就改到之後，雲端那份也跟著改 */
export function saidWakeReady(wake: TimedWakeSchedule, now: number): boolean {
  if (!characterRestingAt(wake.characterId, now) && !isWithinPushQuietHours(now)) return true;
  const fireAt = settle(wake.characterId, now, wake.said?.jitter ?? 0);
  if (fireAt > now) { const moved = { ...wake, fireAt }; updateTimedWakeSchedule(moved); arm(moved); }
  return false;
}
export function markSaidWakeCame(wake: TimedWakeSchedule, now = Date.now()): void {
  if (wake.said) markSaidWakeDone({ messageId: wake.said.messageId, sessionId: wake.sessionId, at: now, came: true });
}
