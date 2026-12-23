// lib/reply-hold.ts — 他在睡覺或很忙時，不立刻回：訊息先放著，時段結束再回；使用者可以硬叫他。
// 只對設了作息的角色生效；沒設作息維持立即回覆。標記只存在本機（裝置狀態，不進備份）。

import { kvGet, kvSet } from "./kv-db";
import type { ChatMessage } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import type { RoutineState } from "./char-routine";
import { currentItemAt, getRoutineState, findLateChatAt, isChatHeated, itemAvailability, itemEndsAt, loadCharRoutine, loadScheduleHints, loadTodayItems } from "./char-routine";
import { loadRealWorldSettings } from "./real-world/types";
import { isAiSelfCharacter } from "./real-world/prompt";

export const REPLY_HOLD_KEY = "float_reply_hold_v1";
export const REPLY_HOLD_EVENT = "float-reply-hold-changed";
const MAX_HOLD_MS = 12 * 3_600_000;
const BURST_MS = 5 * 60_000;

export type ReplyHold = { kind: "sleep" | "busy"; untilMs: number; sinceMs: number };

function readAll(): Record<string, ReplyHold> {
  try {
    const raw = kvGet(REPLY_HOLD_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, ReplyHold>) : {};
  } catch {
    return {};
  }
}

function writeHold(sessionId: string, hold: ReplyHold | null): void {
  const all = readAll();
  if (hold) all[sessionId] = hold;
  else delete all[sessionId];
  kvSet(REPLY_HOLD_KEY, JSON.stringify(all));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(REPLY_HOLD_EVENT, { detail: { sessionId } }));
}

export function getReplyHold(sessionId: string): ReplyHold | null {
  return readAll()[sessionId] ?? null;
}

/** 所有延後回覆標記（背景排程用來找已經到點、該醒來回覆的會話）。 */
export function listReplyHolds(): Array<{ sessionId: string; hold: ReplyHold }> {
  return Object.entries(readAll()).map(([sessionId, hold]) => ({ sessionId, hold }));
}

export function clearReplyHold(sessionId: string): void {
  if (getReplyHold(sessionId)) writeHold(sessionId, null);
}

/** forced＝使用者親手叫他（生成鍵、叫醒他、戳一戳、連發）；woke＝時段結束他自己醒來或忙完。 */
const bypass = new Map<string, "forced" | "woke">();
export function bypassReplyHoldOnce(sessionId: string, reason: "forced" | "woke" = "forced"): void {
  bypass.set(sessionId, reason);
}

// 剛被叫醒／剛醒來的狀態：讓接下來 20 分鐘內的回覆知道，照人設反應（只給狀態不給台詞）。裝置狀態，不進備份。
export const REPLY_WAKE_KEY = "float_reply_wake_v1";
const WAKE_NOTE_MS = 20 * 60_000;
/** trigger：這次真正叫醒他的事（剛戳、連發、或她剛傳的那則），triggerAt 是那件事的時間。 */
type WakeNote = { kind: "sleep" | "busy"; label?: string; sinceMs: number; atMs: number; forced: boolean; trigger?: "poke" | "burst" | "message"; triggerAt?: number };

function readWakes(): Record<string, WakeNote> {
  try {
    const raw = kvGet(REPLY_WAKE_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, WakeNote>) : {};
  } catch {
    return {};
  }
}

function recordWake(sessionId: string, note: WakeNote): void {
  const all = readWakes();
  for (const [k, v] of Object.entries(all)) if (note.atMs - v.atMs > WAKE_NOTE_MS) delete all[k];
  all[sessionId] = note;
  kvSet(REPLY_WAKE_KEY, JSON.stringify(all));
}

function hm(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
  } catch {
    return "";
  }
}

/** 給提示詞用：剛被叫醒或剛醒的狀態行；沒有或已過 20 分鐘回 null。 */
export function getWakeStatusLine(sessionId: string, timeZone: string, now: Date = new Date()): string | null {
  const w = readWakes()[sessionId];
  if (!w || now.getTime() - w.atMs > WAKE_NOTE_MS) return null;
  const since = hm(w.sinceMs, timeZone);
  const fromWhen = since ? `她從 ${since} 開始傳的訊息` : "她傳的訊息";
  const at = w.triggerAt ? hm(w.triggerAt, timeZone) : "";
  const woken = w.trigger === "poke"
    ? `她${at ? ` ${at} ` : "剛剛"}戳了你一下`
    : w.trigger === "burst"
      ? `她${at ? `到 ${at} ` : ""}連傳了好幾則訊息`
      : `她${at ? ` ${at} ` : "剛"}傳來的訊息`;
  if (w.kind === "sleep") {
    return w.forced
      ? `狀態：你本來在睡覺，被吵醒了：叫醒你的是${woken}。聊天紀錄裡更早的訊息和戳一戳是你睡著前或睡著時的事，不是剛剛叫醒你的。剛醒，${fromWhen}你現在才看到。睏不睏、口氣怎麼樣、會不會因此有情緒，照你的人設和你們的關係自己判斷。`
      : `狀態：你剛睡醒，才看到${fromWhen}（你睡著時她傳的）。剛起床的狀態和反應照你的人設自己判斷。`;
  }
  const what = w.label ? `（${w.label}）` : "";
  return w.forced
    ? `狀態：你正在忙${what}，被她催著抽空看手機，才看到${fromWhen}。`
    : `狀態：你剛忙完${what}，才看到${fromWhen}。`;
}

/** 尾端連續使用者訊息的起點時間與近 5 分鐘內的則數（忽略系統訊息）。 */
function trailingUserRun(history: ChatMessage[]): { firstAt: number; lastAt: number; within5min: number } | null {
  const times: number[] = [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i];
    if (m.role === "system" || m.role === "tool") continue;
    if (m.role !== "user") break;
    const t = Date.parse(m.createdAt);
    if (!Number.isFinite(t)) break;
    times.push(t);
  }
  if (!times.length) return null;
  return { firstAt: times[times.length - 1], lastAt: times[0], within5min: times.filter(t => times[0] - t <= BURST_MS).length };
}

/** 要送出回覆前呼叫：回 true 表示先放著（已記下標記並通知畫面），false 表示照常回。 */
export function holdReplyIfNeeded(sessionId: string, characterId: string, history: ChatMessage[], now: Date = new Date()): boolean {
  try {
    const reason = bypass.get(sessionId);
    bypass.delete(sessionId);
    const held = getReplyHold(sessionId);
    if (!characterId || isAiSelfCharacter(characterId)) {
      if (held) clearReplyHold(sessionId);
      return false;
    }
    const routine = loadCharRoutine(characterId);
    const nowItem = currentItemAt(loadTodayItems(characterId, now), now);
    const nowAv = nowItem ? itemAvailability(nowItem) : null;
    if (!routine && nowAv !== "dnd") {
      if (held) clearReplyHold(sessionId);
      return false;
    }
    const run = trailingUserRun(history);
    const character = loadCharacters().find(c => c.id === characterId);
    const tz = normalizeTimeZone(character?.timeZone) || normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
    const hints = loadScheduleHints(characterId, now);
    // 睡覺判斷：今天日程有睡覺條目就以它為準，否則用習慣；聊到很晚的話從聊完那刻起算
    const lateAt = routine ? findLateChatAt(routine, history, now, tz) : null;
    let state: RoutineState = routine ? getRoutineState(routine, now, tz, lateAt, hints, lateAt ? isChatHeated(history, lateAt.getTime()) : false) : { kind: "free" };
    // 當天日程為準：標「繁忙」就先不回到這項結束；標空閒或忙碌（能抽空看手機）時，習慣裡的忙碌不擋
    if (nowItem && nowAv === "dnd" && state.kind !== "sleep") state = { kind: "busy", label: nowItem.title, endsAt: itemEndsAt(nowItem, now) };
    else if (nowItem && (nowAv === "free" || nowAv === "busy") && state.kind === "busy") state = { kind: "free" };
    const resting = (state.kind === "sleep" || state.kind === "busy") && !!state.endsAt;
    const label = state.kind === "busy" ? state.label : undefined;
    const sinceMs = held?.sinceMs ?? run?.firstAt ?? now.getTime();
    // 時段結束自己醒來／忙完：帶「剛醒」狀態回
    if (reason === "woke") {
      if (held) recordWake(sessionId, { kind: held.kind, sinceMs, atMs: now.getTime(), forced: false });
      clearReplyHold(sessionId);
      return false;
    }
    // 硬叫：生成鍵、叫醒他、戳一戳、連發三則以上
    // 只有剛剛（5 分鐘內）的戳一戳算叫醒；很久以前的戳早就過了，不能算成這次的原因
    const recentPoke = run ? history.slice(-6).filter(m => m.role === "user" && m.mediaType === "poke").map(m => Date.parse(m.createdAt)).filter(t => t >= run.firstAt && now.getTime() - t <= BURST_MS).pop() : undefined;
    const poked = recentPoke != null;
    const burst = !!run && run.within5min >= 3;
    if (reason === "forced" || poked || burst) {
      const trigger = poked ? "poke" : burst ? "burst" : "message";
      const triggerAt = poked ? recentPoke : run?.lastAt;
      if (resting) recordWake(sessionId, { kind: state.kind as "sleep" | "busy", label, sinceMs, atMs: now.getTime(), forced: true, trigger, triggerAt });
      else if (held) recordWake(sessionId, { kind: held.kind, sinceMs, atMs: now.getTime(), forced: false });
      if (held) clearReplyHold(sessionId);
      return false;
    }
    if (!run) return false;
    if (now.getTime() - run.firstAt > MAX_HOLD_MS) return false;
    if (!resting || !state.endsAt) return false;
    const untilMs = Math.min(state.endsAt.getTime(), run.firstAt + MAX_HOLD_MS);
    writeHold(sessionId, { kind: state.kind as "sleep" | "busy", untilMs, sinceMs: run.firstAt });
    return true;
  } catch {
    return false;
  }
}
