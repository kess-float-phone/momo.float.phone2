// lib/reply-hold.ts — 他在睡覺或很忙時，不立刻回：訊息先放著，時段結束再回；使用者可以硬叫他。
// 只對設了作息的角色生效；沒設作息維持立即回覆。標記只存在本機（裝置狀態，不進備份）。

import { kvGet, kvSet } from "./kv-db";
import type { ChatMessage } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { getRoutineState, findLateChatAt, isChatHeated, loadCharRoutine, loadScheduleHints } from "./char-routine";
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

export function clearReplyHold(sessionId: string): void {
  if (getReplyHold(sessionId)) writeHold(sessionId, null);
}

const bypass = new Set<string>();
export function bypassReplyHoldOnce(sessionId: string): void {
  bypass.add(sessionId);
}

/** 尾端連續使用者訊息的起點時間與近 5 分鐘內的則數（忽略系統訊息）。 */
function trailingUserRun(history: ChatMessage[]): { firstAt: number; within5min: number } | null {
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
  return { firstAt: times[times.length - 1], within5min: times.filter(t => times[0] - t <= BURST_MS).length };
}

/** 要送出回覆前呼叫：回 true 表示先放著（已記下標記並通知畫面），false 表示照常回。 */
export function holdReplyIfNeeded(sessionId: string, characterId: string, history: ChatMessage[], now: Date = new Date()): boolean {
  try {
    if (bypass.delete(sessionId)) {
      clearReplyHold(sessionId);
      return false;
    }
    if (!characterId || isAiSelfCharacter(characterId)) return false;
    const routine = loadCharRoutine(characterId);
    if (!routine) return false;
    const run = trailingUserRun(history);
    if (!run) return false;
    if (run.within5min >= 3) return false; // 連發三則以上＝硬要他回
    if (now.getTime() - run.firstAt > MAX_HOLD_MS) return false;
    const character = loadCharacters().find(c => c.id === characterId);
    const tz = normalizeTimeZone(character?.timeZone) || normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
    const hints = loadScheduleHints(characterId, now);
    // 睡覺判斷：今天日程有睡覺條目就以它為準，否則用習慣；聊到很晚的話從聊完那刻起算
    const state = getRoutineState(routine, now, tz, findLateChatAt(routine, history, now, tz), hints, isChatHeated(history));
    if ((state.kind !== "sleep" && state.kind !== "busy") || !state.endsAt) return false;
    const untilMs = Math.min(state.endsAt.getTime(), run.firstAt + MAX_HOLD_MS);
    writeHold(sessionId, { kind: state.kind, untilMs, sinceMs: run.firstAt });
    return true;
  } catch {
    return false;
  }
}
