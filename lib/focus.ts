// lib/focus.ts — 專注（番茄鐘陪伴）：以結束時間為準的計時、歷史紀錄與角色陪伴語。
import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildAiSelfIdentityLines, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { localDateString } from "./future-letters";
import { fillCardNames } from "./user-macro";

export const FOCUS_SESSION_KEY = "float_focus_session_v1";
export const FOCUS_HISTORY_KEY = "float_focus_history_v1";
export const FOCUS_UPDATED_EVENT = "focus-updated";
registerKvMigration(FOCUS_SESSION_KEY);
registerKvMigration(FOCUS_HISTORY_KEY);

export const FOCUS_HISTORY_CAP = 200;
export const FOCUS_MAX_MODEL_CALLS = 3;
export const FOCUS_LINE_MAX = 40;
export const FOCUS_DURATIONS = [15, 25, 50] as const;
export const FOCUS_BREAK_MINUTES = 5;

export type FocusPhase = "focus" | "break";
export type FocusMoment = "start" | "half" | "end";

export type FocusSession = {
  id: string;
  characterId: string;
  phase: FocusPhase;
  minutes: number;
  startedAt: number;
  /** 進行中：結束時間（epoch ms）；暫停中：null */
  endAt: number | null;
  /** 暫停時剩餘毫秒 */
  remainingMs?: number;
  lines: Partial<Record<FocusMoment, string>>;
  /** 已發出的模型請求次數 */
  calls: number;
  /** 已觸發過的時刻（含失敗而改用內建句），避免重複 */
  fired: Partial<Record<FocusMoment, boolean>>;
};

export type FocusHistoryEntry = {
  id: string;
  characterId: string;
  minutes: number;
  endedAt: string; // ISO
};

const FALLBACK_LINES: Record<FocusMoment, string[]> = {
  start: ["我在這裡，慢慢來。", "開始吧，我陪著你。", "專心的時候，我安靜待著。"],
  half: ["過半了，喝口水再繼續。", "已經走到一半，很穩。", "再一下下，你做得很好。"],
  end: ["時間到，辛苦了。", "收工，起來動一動吧。", "做完了，給自己一點掌聲。"],
};

function pickFallback(moment: FocusMoment): string {
  const list = FALLBACK_LINES[moment];
  return list[Math.floor(Math.random() * list.length)];
}

function emit(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FOCUS_UPDATED_EVENT));
}

export function loadFocusSession(): FocusSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = kvGet(FOCUS_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as FocusSession;
    if (!s || typeof s !== "object" || typeof s.minutes !== "number" || !s.characterId) return null;
    return { ...s, lines: s.lines ?? {}, fired: s.fired ?? {}, calls: s.calls ?? 0 };
  } catch {
    return null;
  }
}

export function saveFocusSession(session: FocusSession | null): void {
  if (session) kvSet(FOCUS_SESSION_KEY, JSON.stringify(session));
  else kvRemove(FOCUS_SESSION_KEY);
  emit();
}

export function loadFocusHistory(): FocusHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(FOCUS_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as FocusHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function appendHistory(entry: FocusHistoryEntry): void {
  const next = [...loadFocusHistory(), entry].slice(-FOCUS_HISTORY_CAP);
  kvSet(FOCUS_HISTORY_KEY, JSON.stringify(next));
}

/** 今天的專注分鐘，與最近 7 天（含今天，舊到新）。 */
export function summarizeFocus(history: FocusHistoryEntry[], now: Date = new Date()): { today: number; days: { date: string; minutes: number }[] } {
  const totals = new Map<string, number>();
  for (const h of history) {
    const d = new Date(h.endedAt);
    if (Number.isNaN(d.getTime())) continue;
    const key = localDateString(d);
    totals.set(key, (totals.get(key) ?? 0) + h.minutes);
  }
  const days: { date: string; minutes: number }[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDateString(d);
    days.push({ date: key, minutes: totals.get(key) ?? 0 });
  }
  return { today: days[6].minutes, days };
}

export function startFocusSession(characterId: string, minutes: number, phase: FocusPhase = "focus", now: number = Date.now()): FocusSession {
  const session: FocusSession = {
    id: `fs_${now}_${Math.random().toString(36).slice(2, 7)}`,
    characterId,
    phase,
    minutes,
    startedAt: now,
    endAt: now + minutes * 60_000,
    lines: {},
    calls: 0,
    fired: {},
  };
  saveFocusSession(session);
  return session;
}

export function pauseFocusSession(now: number = Date.now()): void {
  const s = loadFocusSession();
  if (!s || s.endAt === null) return;
  s.remainingMs = Math.max(0, s.endAt - now);
  s.endAt = null;
  saveFocusSession(s);
}

export function resumeFocusSession(now: number = Date.now()): void {
  const s = loadFocusSession();
  if (!s || s.endAt !== null) return;
  s.endAt = now + (s.remainingMs ?? 0);
  s.remainingMs = undefined;
  saveFocusSession(s);
}

export function giveUpFocusSession(): void {
  saveFocusSession(null);
}

export function remainingMs(s: FocusSession, now: number = Date.now()): number {
  return s.endAt === null ? (s.remainingMs ?? 0) : Math.max(0, s.endAt - now);
}

/** 以剩餘時間倒推已過比例（暫停也成立）。 */
export function elapsedRatio(s: FocusSession, now: number = Date.now()): number {
  const total = s.minutes * 60_000;
  return total <= 0 ? 1 : Math.min(1, Math.max(0, 1 - remainingMs(s, now) / total));
}

function clampLine(text: string): string {
  const one = text.replace(/\r/g, "").split("\n").map(l => l.trim()).find(Boolean) ?? "";
  const stripped = one.replace(/^["「『]+|["」』]+$/g, "").trim();
  return stripped.length > FOCUS_LINE_MAX ? `${stripped.slice(0, FOCUS_LINE_MAX - 1)}…` : stripped;
}

const MOMENT_HINT: Record<FocusMoment, string> = {
  start: "對方剛開始一段專注時間，你說一句簡短的陪伴話。",
  half: "專注時間過了一半，你說一句簡短的鼓勵或提醒。",
  end: "專注時間剛結束，你說一句簡短的肯定與收尾。",
};

async function generateLine(characterId: string, moment: FocusMoment, minutes: number): Promise<string | null> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) return null;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) return null;
  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system: string[] = [];
  if (isAiSelfCharacter(characterId)) system.push(...buildAiSelfIdentityLines(resolveAiSelfModelName(characterId), userName));
  system.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    `${userName}正在用番茄鐘專注 ${minutes} 分鐘，你在旁邊陪伴。${MOMENT_HINT[moment]}`,
    `用你自己的口吻，繁體中文（台灣用語），一句話，不超過 ${FOCUS_LINE_MAX} 個字，不要引號、不要動作描寫、不要多餘說明。`,
  );
  try {
    const result = await simpleLLMCall(
      apiConfig,
      [
        { role: "system", content: system.filter(Boolean).join("\n") },
        { role: "user", content: "請說這一句。" },
      ],
      { temperature: 0.9, max_tokens: 120, label: character.name },
    );
    const line = result.content ? clampLine(result.content) : "";
    return line || null;
  } catch {
    return null;
  }
}

/**
 * 觸發某個時刻的陪伴語：先標記已觸發再請求（不重複），每個專注最多呼叫模型 3 次，
 * 失敗改用內建句。休息階段不說話。
 */
export async function fireFocusMoment(sessionId: string, moment: FocusMoment): Promise<void> {
  const s = loadFocusSession();
  if (!s || s.id !== sessionId || s.phase !== "focus" || s.fired[moment]) return;
  s.fired[moment] = true;
  const canCall = s.calls < FOCUS_MAX_MODEL_CALLS;
  if (canCall) s.calls += 1;
  saveFocusSession(s);
  const generated = canCall ? await generateLine(s.characterId, moment, s.minutes) : null;
  const line = generated || pickFallback(moment);
  const latest = loadFocusSession();
  if (latest && latest.id === sessionId) {
    latest.lines[moment] = line;
    saveFocusSession(latest);
  }
}

/** 結束句：專注已結算後才說，沿用該次專注剩下的模型額度（每次專注最多 3 次）。 */
export async function sayFocusEnd(done: FocusSession): Promise<string> {
  const generated = done.calls < FOCUS_MAX_MODEL_CALLS ? await generateLine(done.characterId, "end", done.minutes) : null;
  return generated || pickFallback("end");
}

/**
 * 專注時間到：先清掉進行中的紀錄再寫歷史（冪等），私聊補一則系統備註。
 * 回傳已完成的專注（休息階段回傳 null）。
 */
export function completeFocusSession(sessionId: string, now: number = Date.now()): FocusSession | null {
  const s = loadFocusSession();
  if (!s || s.id !== sessionId) return null;
  saveFocusSession(null);
  if (s.phase !== "focus") return null;
  appendHistory({ id: s.id, characterId: s.characterId, minutes: s.minutes, endedAt: new Date(now).toISOString() });
  emit();
  try {
    const chat = createOrGetSession(s.characterId);
    pushChatMessage({ sessionId: chat.id, role: "system", content: `一起專注了 ${s.minutes} 分鐘` });
  } catch (err) {
    console.warn("[focus] chat note failed", err);
  }
  return s;
}
