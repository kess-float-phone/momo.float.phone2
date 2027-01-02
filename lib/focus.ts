// lib/focus.ts — 專注（番茄鐘陪伴）：以結束時間為準的計時、歷史紀錄與角色陪伴語。
import { toneAfter, writtenChinese } from "./tone-rule";
import { shortTalkAndRested } from "./rested-topics";
import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { firstSpokenLine, maySayByModel } from "./companion-line";
import { clipText } from "./clip-text";
import { isCharacterGone } from "./gone";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildAiSelfIdentityLines, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { localDateString } from "./future-letters";
import { fillCardNames } from "./user-macro";
import { exampleDialogueSection } from "./example-dialogue";
import { getMeetMode } from "./real-world/relationship";
import { agreedMeetingCounts } from "./world-setting-priority";
import { buildCompanionContext } from "./companion-context";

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

/** 最近這幾天的一筆都不能少（畫面要加總七天），更早的才照筆數上限收 */
const HISTORY_KEEP_MS = 9 * 86_400_000;

function appendHistory(entry: FocusHistoryEntry): void {
  const all = [...loadFocusHistory(), entry];
  const since = Date.parse(entry.endedAt) - HISTORY_KEEP_MS;
  const next = all.filter((h, i) => i >= all.length - FOCUS_HISTORY_CAP || Date.parse(h?.endedAt) >= since);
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

/** 時間已經到了：這一輪算做完，等結算，不能再暫停或放棄 */
const isDue = (s: FocusSession, now: number): boolean => s.endAt !== null && now >= s.endAt;

export function pauseFocusSession(now: number = Date.now()): void {
  const s = loadFocusSession();
  if (!s || s.endAt === null || isDue(s, now)) return;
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

/** 放棄這一輪；時間已經到了就不放棄，回 false，讓畫面照做完結算 */
export function giveUpFocusSession(now: number = Date.now()): boolean {
  const s = loadFocusSession();
  if (s && isDue(s, now)) return false;
  saveFocusSession(null);
  return true;
}

export function remainingMs(s: FocusSession, now: number = Date.now()): number {
  return s.endAt === null ? (s.remainingMs ?? 0) : Math.max(0, s.endAt - now);
}

/** 以剩餘時間倒推已過比例（暫停也成立）。 */
export function elapsedRatio(s: FocusSession, now: number = Date.now()): number {
  const total = s.minutes * 60_000;
  return total <= 0 ? 1 : Math.min(1, Math.max(0, 1 - remainingMs(s, now) / total));
}

function clampLine(text: string, truncated?: boolean): string {
  const stripped = firstSpokenLine(text, truncated).replace(/^["「『]+|["」』]+$/g, "").trim();
  return stripped.length > FOCUS_LINE_MAX ? `${clipText(stripped, FOCUS_LINE_MAX - 1)}…` : stripped;
}

const MOMENT_HINT: Record<FocusMoment, string> = {
  start: "對方剛開始一段專注時間，你說一句簡短的陪伴話。",
  half: "專注時間過了一半，你說一句簡短的鼓勵或提醒。",
  end: "專注時間剛結束，你說一句簡短的肯定與收尾。",
};

/** 人在哪裡陪照世界觀：見得到面的照舊在旁邊；見不到面、平常只靠手機的，隔著手機陪。 */
function companionPlace(characterId: string, userName: string): string {
  const mode = getMeetMode(characterId).mode;
  if (agreedMeetingCounts(characterId) && mode === "yes") return "你在旁邊陪伴。";
  if (agreedMeetingCounts(characterId) && mode === "special") return `你陪著${userName}；人在不在旁邊照你們見面的方式。`;
  return `你隔著手機陪著。你人不在${userName}身邊，禁止說得像坐在旁邊或待在同一個地方。`;
}

/** 角色和要用的 API；少一樣就問不了模型 */
function lineSource(characterId: string) {
  const character = loadCharacters().find(c => c.id === characterId);
  const slot = character && resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot?.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  return character && apiConfig ? { character, apiConfig } : null;
}

/** notSent：設定不齊，沒有真的送出去 */
async function generateLine(characterId: string, moment: FocusMoment, minutes: number, notSent?: () => void): Promise<string | null> {
  if (isCharacterGone(characterId)) return null;
  const source = lineSource(characterId);
  if (!source) return null;
  const { character, apiConfig } = source;
  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system: string[] = [];
  let sending = false;
  try {
    if (isAiSelfCharacter(characterId)) system.push(...buildAiSelfIdentityLines(resolveAiSelfModelName(characterId), userName));
    system.push(
      `你是「${character.name}」。`,
      character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
      character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
      exampleDialogueSection(character, userName),
      buildCompanionContext(characterId, userName),
      `${userName}${moment === "end" ? "剛完成" : "正在用"}番茄鐘專注 ${minutes} 分鐘，${companionPlace(characterId, userName)}${MOMENT_HINT[moment]}`,
      shortTalkAndRested(characterId, userName),
      `用你自己的口吻，${writtenChinese()}，一句話，不超過 ${FOCUS_LINE_MAX} 個字，不要引號、不要動作描寫、不要多餘說明。`,
    );
    sending = true;
    const result = await simpleLLMCall(
      apiConfig,
      [
        { role: "system", content: system.filter(Boolean).join("\n") },
        { role: "user", content: toneAfter("請說這一句。") },
      ],
      { temperature: 0.9, max_tokens: 120, label: character.name },
    );
    if (result.notSent) notSent?.();
    const line = result.content && !isCharacterGone(characterId) ? clampLine(result.content, result.wasTruncated) : "";
    return line || null;
  } catch {
    // 還沒送出去就出錯：不算用掉一次
    if (!sending) notSent?.();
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
  const canCall = maySayByModel() && s.calls < FOCUS_MAX_MODEL_CALLS && lineSource(s.characterId) !== null;
  if (canCall) s.calls += 1;
  saveFocusSession(s);
  let unsent = false;
  const generated = canCall ? await generateLine(s.characterId, moment, s.minutes, () => { unsent = true; }) : null;
  const line = generated || pickFallback(moment);
  const latest = loadFocusSession();
  if (latest && latest.id === sessionId) {
    latest.lines[moment] = line;
    // 沒真的送出去的不算在三次裡
    if (unsent) latest.calls = Math.max(0, latest.calls - 1);
    saveFocusSession(latest);
  }
}

/** 結束句：專注已結算後才說，沿用該次專注剩下的模型額度（每次專注最多 3 次）。 */
export async function sayFocusEnd(done: FocusSession): Promise<string> {
  const generated = maySayByModel() && done.calls < FOCUS_MAX_MODEL_CALLS ? await generateLine(done.characterId, "end", done.minutes) : null;
  return generated || pickFallback("end");
}

/** 做完超過五分鐘才打開補記：私聊照順序接在最後，所以把做完的時刻寫在備註裡 */
function lateNote(endedAt: number): string {
  if (Date.now() - endedAt < 5 * 60_000) return "";
  const d = new Date(endedAt), pad = (n: number) => String(n).padStart(2, "0");
  return `（${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())} 做完）`;
}

/**
 * 專注時間到：先寫歷史再清掉進行中的紀錄（寫不進去時這一輪還在，之後再結算；同一輪只記一次），
 * 私聊補一則系統備註，過一陣子才補的寫明是什麼時候做完的；角色已經不在就只記分鐘數，不去開他的私聊。
 * 回傳已完成的專注（休息階段回傳 null）。
 */
export function completeFocusSession(sessionId: string, now: number = Date.now()): FocusSession | null {
  const s = loadFocusSession();
  if (!s || s.id !== sessionId) return null;
  const endedAt = new Date(now).toISOString();
  if (s.phase === "focus" && !loadFocusHistory().some(h => h?.id === s.id)) appendHistory({ id: s.id, characterId: s.characterId, minutes: s.minutes, endedAt });
  saveFocusSession(null);
  if (s.phase !== "focus") return null;
  if (isCharacterGone(s.characterId) || !loadCharacters().some(c => c.id === s.characterId)) return s;
  try {
    const chat = createOrGetSession(s.characterId);
    pushChatMessage({ sessionId: chat.id, role: "system", content: `一起專注了 ${s.minutes} 分鐘${lateNote(now)}` });
  } catch (err) {
    console.warn("[focus] chat note failed", err);
  }
  return s;
}
