// lib/char-routine.ts — 角色作息：睡覺時段與忙碌時段（上班、上課…），本體不套用。
// 全部同步、只讀本機快取；提示詞與日程生成共用。時間一律按「角色那邊」的時區算。

import { kvGet, kvSet } from "./kv-db";
import type { ChatMessage } from "./chat-storage";
import type { Character } from "./character-types";
import { simpleLLMCall } from "./api-helpers";
import { loadCalendarWeekPlan, zonedWallClock } from "./calendar-storage";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadRealWorldSettings } from "./real-world/types";
import type { CalendarAvailability, CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, getWeekStartIso } from "./calendar-utils";
import { resolveSummaryFirstApiConfig } from "./summary-api-first";
import { resolveUserIdentity } from "./settings-storage";
import { cardPersonaText } from "./user-macro";
import { NO_API_MESSAGE } from "./provider-error-text";

export const CHAR_ROUTINE_KEY = "float_char_routine_v1";
export const CHAR_ROUTINE_UPDATED_EVENT = "float-char-routine-updated";

export type BusyWindow = { label: string; start: string; end: string; /** 0=週日…6=週六；空陣列＝每天 */ days: number[] };
/** 規律程度：很規律＝幾乎準時；普通＝上下浮動；很亂＝每天波動很大 */
export type Regularity = "steady" | "normal" | "messy";
/** 作息是「習慣」不是鐵律：大概幾點睡起、大概忙什麼，當天以日程和當下狀況為準 */
export type CharRoutine = { sleepStart: string; sleepEnd: string; busy: BusyWindow[]; regularity: Regularity };
export const REGULARITY_LABEL: Record<Regularity, string> = { steady: "很規律", normal: "普通", messy: "很亂" };

const MAX_BUSY = 6;
const MIN = 60_000;

function hhmm(v: unknown): string {
  const m = typeof v === "string" ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

export function normalizeCharRoutine(input: unknown): CharRoutine | null {
  if (!input || typeof input !== "object") return null;
  const r = input as Record<string, unknown>;
  const sleepStart = hhmm(r.sleepStart);
  const sleepEnd = hhmm(r.sleepEnd);
  const busy: BusyWindow[] = [];
  if (Array.isArray(r.busy)) {
    for (const b of r.busy) {
      if (!b || typeof b !== "object" || busy.length >= MAX_BUSY) continue;
      const o = b as Record<string, unknown>;
      const start = hhmm(o.start);
      const end = hhmm(o.end);
      if (!start || !end || start === end) continue;
      const days = Array.isArray(o.days)
        ? Array.from(new Set(o.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
        : [];
      busy.push({ label: typeof o.label === "string" ? o.label.trim().slice(0, 12) || "忙" : "忙", start, end, days: days.length === 7 ? [] : days });
    }
  }
  const sleepOk = !!sleepStart && !!sleepEnd && sleepStart !== sleepEnd;
  if (!sleepOk && busy.length === 0) return null;
  const regularity: Regularity = r.regularity === "steady" || r.regularity === "messy" ? r.regularity : "normal";
  return { sleepStart: sleepOk ? sleepStart : "", sleepEnd: sleepOk ? sleepEnd : "", busy, regularity };
}

function readAll(): Record<string, unknown> {
  try {
    const raw = kvGet(CHAR_ROUTINE_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function loadCharRoutine(characterId: string): CharRoutine | null {
  return characterId ? normalizeCharRoutine(readAll()[characterId]) : null;
}

export function saveCharRoutine(characterId: string, routine: CharRoutine | null): void {
  const all = readAll();
  const next = routine ? normalizeCharRoutine(routine) : null;
  if (next) all[characterId] = next;
  else delete all[characterId];
  kvSet(CHAR_ROUTINE_KEY, JSON.stringify(all));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHAR_ROUTINE_UPDATED_EVENT));
}

// ── 時間計算（角色時區） ──────────────────────────────────────────────
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function zoned(date: Date, timeZone: string): { min: number; dow: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(date);
    const get = (t: string) => parts.find(p => p.type === t)?.value ?? "";
    return { min: (Number(get("hour")) % 24) * 60 + Number(get("minute")), dow: DOW[get("weekday")] ?? 0 };
  } catch {
    return { min: date.getHours() * 60 + date.getMinutes(), dow: date.getDay() };
  }
}

const toMin = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const inWindow = (m: number, s: number, e: number): boolean => (s < e ? m >= s && m < e : m >= s || m < e);
/** 視窗長度（分鐘） */
const windowLen = (s: number, e: number): number => (e > s ? e - s : e + 1440 - s);

/** 這項是不是在睡覺；「睡前看書」「哄妹妹睡」「睡醒」只是提到睡，人是醒的。 */
export function isSleepTitle(title: string): boolean {
  return /睡|補眠/.test(title.replace(/睡前|睡醒|睡衣|睡袋|睡不著|沒睡|哄[^，。、]{0,6}睡覺?/g, ""));
}

/** 今天日程帶來的事實：睡覺條目視為他今天實際的睡眠時段；最早的非睡眠條目開始時間；醒著的每一項。 */
export type ScheduleHints = {
  sleepWindows: Array<[number, number]>;
  firstStartMin: number | null;
  /** 睡覺條目全是午睡、補眠：晚上照樣看習慣，不能因為排了午休就變成整夜沒睡 */
  napOnly?: boolean;
  /** 醒著的條目：正在進行時以它為準，不套習慣裡的上班或睡覺 */
  awake?: Array<{ start: number; end: number; title: string; availability: CalendarAvailability }>;
};

/** 他那邊這一週的週一：跨時區時，她這邊週一、他那邊還是週日，要看的是他那一週的日程 */
export function characterWeekStart(characterId: string, now: Date = new Date()): string {
  return getWeekStartIso(zonedWallClock(now, scheduleTimeZoneOf(characterId)));
}

/**
 * 他的日程、作息照哪個時區算：角色自己的時區，沒設就用使用者在現實世界設的時區，再沒有才用手機時區。
 * 私聊、群聊的此刻、睡覺／忙碌狀態、晚點回覆、錢包結算都用這一個，才不會互相打架。
 */
export function scheduleTimeZoneOf(characterId: string): string {
  try {
    const character = loadCharacters().find(c => c.id === characterId);
    return normalizeTimeZone(character?.timeZone) || normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
  } catch {
    return getSystemTimeZone();
  }
}

/** 某時區此刻的牆上時間（本機 Date，年月日時分與那個時區相同）；時區無效就原樣回傳。 */
function wallClock(now: Date, timeZone?: string): Date {
  if (!timeZone) return now;
  try {
    const wall = zonedWallClock(now, timeZone);
    return Number.isNaN(wall.getTime()) ? now : wall;
  } catch {
    return now;
  }
}

export function loadScheduleHints(characterId: string, now: Date, timeZone: string = scheduleTimeZoneOf(characterId), /** 給別人看時把每一項換成別人看得到的樣子 */ visible: (item: CalendarScheduleItem) => CalendarScheduleItem = item => item): ScheduleHints | null {
  try {
    const wall = wallClock(now, timeZone);
    const today = formatIsoDate(wall);
    const items = (loadCalendarWeekPlan("character", characterId, getWeekStartIso(wall))?.items ?? []).filter(i => i.date === today);
    if (!items.length) return null;
    const sleepWindows: Array<[number, number]> = [];
    let firstStartMin: number | null = null;
    let napOnly = true;
    const awake: NonNullable<ScheduleHints["awake"]> = [];
    for (const it of items) {
      const s = toMin(it.startTime);
      const e = toMin(it.endTime);
      if (Number.isNaN(s) || Number.isNaN(e)) continue;
      if (isSleepTitle(it.title) || /午休/.test(it.title)) {
        sleepWindows.push([s, e]);
        if (!/午睡|午休|小睡|補眠/.test(it.title)) napOnly = false;
        continue;
      }
      awake.push({ start: s, end: e, title: visible(it).title, availability: it.availability ?? "free" });
      if (firstStartMin === null || s < firstStartMin) firstStartMin = s;
    }
    awake.sort((a, b) => a.start - b.start);
    return { sleepWindows, firstStartMin, napOnly, awake };
  } catch {
    return null;
  }
}

/** 他那邊今天的日程條目（照 scheduleTimeZoneOf），依開始時間排序。 */
export function loadTodayItems(characterId: string, now: Date, timeZone: string = scheduleTimeZoneOf(characterId)): CalendarScheduleItem[] {
  try {
    const wall = wallClock(now, timeZone);
    const today = formatIsoDate(wall);
    return (loadCalendarWeekPlan("character", characterId, getWeekStartIso(wall))?.items ?? [])
      .filter(i => i.date === today)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  } catch {
    return [];
  }
}

/** 現在正在進行的那一項（與日程注入提示詞同一種算法；給時區就照那邊的鐘點）。 */
export function currentItemAt(items: CalendarScheduleItem[], now: Date, timeZone?: string): CalendarScheduleItem | null {
  const wall = wallClock(now, timeZone);
  const m = wall.getHours() * 60 + wall.getMinutes();
  return items.find(i => {
    const s = toMin(i.startTime);
    const e = toMin(i.endTime);
    return !Number.isNaN(s) && !Number.isNaN(e) && s <= m && m < e;
  }) ?? null;
}

/** 某項日程時他方不方便回：睡覺條目算 sleep；有標狀態照標的；舊條目沒標就當空閒（維持原本行為）。 */
export function itemAvailability(item: CalendarScheduleItem): "sleep" | CalendarAvailability {
  if (isSleepTitle(item.title)) return "sleep";
  return item.availability ?? "free";
}

/** 他那邊今天某個鐘點（HH:MM）對應的真實時刻；給時區就照那邊算。 */
export function todayAtClock(clockText: string, now: Date, timeZone?: string): Date {
  const minutes = toMin(clockText);
  const wall = wallClock(now, timeZone);
  const target = new Date(wall);
  target.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  return new Date(now.getTime() + (target.getTime() - wall.getTime()));
}

/** 日程條目今天的結束時刻。 */
export function itemEndsAt(item: CalendarScheduleItem, now: Date, timeZone?: string): Date {
  return todayAtClock(item.endTime, now, timeZone);
}

export type RoutineState = { kind: "sleep" | "busy" | "free"; label?: string; endsAt?: Date; /** 因昨晚聊太晚而延後 */ pushed?: boolean };

/** 此刻他「平常」在做什麼；lateAt＝睡眠時段內最後一次聊天時間，有的話睡眠往後順延。 */
export function getRoutineState(routine: CharRoutine, now: Date, timeZone: string, lateAt?: Date | null, hints?: ScheduleHints | null, heated = false): RoutineState {
  const { min, dow } = zoned(now, timeZone);
  const habitLen = routine.sleepStart && routine.sleepEnd ? windowLen(toMin(routine.sleepStart), toMin(routine.sleepEnd)) : 0;
  let stillAwake = false;
  if (lateAt && habitLen) {
    const awakeFor = now.getTime() - lateAt.getTime();
    // 聊到很晚：剛還在聊（90 分鐘內；吵架或情緒激動時 3 小時）還醒著，不會聊到一半就睡著；
    // 對話停了這麼久才從聊完那刻起算睡。今天日程有早事就提早起，至少睡 4 小時
    const graceMs = (heated ? 180 : 90) * MIN;
    let sleepMs = Math.min(habitLen, 9 * 60) * MIN;
    if (hints?.firstStartMin != null) {
      const firstAt = now.getTime() - min * MIN + hints.firstStartMin * MIN - 30 * MIN;
      if (firstAt > lateAt.getTime()) sleepMs = Math.max(4 * 60 * MIN, Math.min(sleepMs, firstAt - lateAt.getTime()));
    }
    if (awakeFor <= graceMs) stillAwake = true;
    else if (awakeFor < graceMs + sleepMs) {
      return { kind: "sleep", pushed: true, endsAt: new Date(lateAt.getTime() + graceMs + sleepMs) };
    }
  }
  // 還在聊（stillAwake）：睡眠時段整個往後順延，不套日程或習慣裡的睡覺
  if (!stillAwake && hints) {
    // 今天日程有睡覺條目：以日程為準，習慣只是沒有日程時的備案
    for (const [s, e] of hints.sleepWindows) {
      if (min >= s && min < e) return { kind: "sleep", endsAt: new Date(now.getTime() + (e - min) * MIN) };
    }
  }
  // 日程這時段排了別的事：以日程為準（休假喝咖啡就不是「正在上班」）。在線狀態、晚點回覆、各 App 的「此刻」同一套
  const doing = hints?.awake?.find(item => item.start <= min && min < item.end);
  if (doing) {
    if (doing.availability === "free") return { kind: "free" };
    return { kind: "busy", label: doing.title, endsAt: new Date(now.getTime() + (doing.end - min) * MIN) };
  }
  if (!stillAwake && (!hints?.sleepWindows.length || hints.napOnly) && routine.sleepStart && routine.sleepEnd) {
    const s = toMin(routine.sleepStart);
    const e = toMin(routine.sleepEnd);
    if (inWindow(min, s, e)) {
      const left = (e - min + 1440) % 1440 || 1440;
      return { kind: "sleep", endsAt: new Date(now.getTime() + left * MIN) };
    }
  }
  for (const b of routine.busy) {
    const s = toMin(b.start);
    const e = toMin(b.end);
    if (!inWindow(min, s, e)) continue;
    const day = s > e && min < e ? (dow + 6) % 7 : dow; // 跨午夜視窗的後半段算前一天
    if (b.days.length && !b.days.includes(day)) continue;
    const left = (e - min + 1440) % 1440 || 1440;
    return { kind: "busy", label: b.label, endsAt: new Date(now.getTime() + left * MIN) };
  }
  return { kind: "free" };
}

const HEATED_RE = /吵架|生氣|氣死|煩死|不理你|不想理你|不要管我|走開|討厭你|分手|冷戰|失望|受夠|滾|閉嘴|你根本|隨便你|算了啦|對不起|道歉|委屈|哭|[！!]{2,}|[？?]{2,}/g;
/**
 * 最近幾則對話是不是在吵架或情緒激動（粗略字面判斷，只用來決定他會不會馬上睡著）。
 * uptoMs：只看這個時間（含）以前的訊息。判斷「聊到很晚才睡」時傳他最後回話的時間，
 * 否則她之後補傳的幾則（嗯嗯、戳一戳）會把吵架那段擠出視窗，誤判成沒在吵、提早睡著。
 */
export function isChatHeated(history: ChatMessage[], uptoMs?: number): boolean {
  let hits = 0;
  let seen = 0;
  for (let i = history.length - 1; i >= 0 && seen < 10; i -= 1) {
    const m = history[i];
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (uptoMs != null) {
      const t = Date.parse(m.createdAt);
      if (Number.isFinite(t) && t > uptoMs) continue;
    }
    seen += 1;
    hits += (typeof m.content === "string" ? m.content.match(HEATED_RE)?.length : 0) || 0;
    if (hits >= 3) return true;
  }
  return false;
}

/** 歷史尾端（近 16 小時）最後一則助手訊息，若落在他睡眠時段內或睡前 2 小時內就回它的時間；沒有就 null。 */
export function findLateChatAt(routine: CharRoutine, history: ChatMessage[], now: Date, timeZone: string): Date | null {
  if (!routine.sleepStart || !routine.sleepEnd) return null;
  const s = (toMin(routine.sleepStart) - 120 + 1440) % 1440;
  const e = toMin(routine.sleepEnd);
  const floor = now.getTime() - 16 * 60 * MIN;
  for (let i = history.length - 1; i >= 0 && i >= history.length - 60; i -= 1) {
    const m = history[i];
    if (m.role !== "assistant" || !m.createdAt) continue;
    const t = Date.parse(m.createdAt);
    if (!Number.isFinite(t)) continue;
    if (t < floor) break;
    if (inWindow(zoned(new Date(t), timeZone).min, s, e)) return new Date(t);
  }
  return null;
}

function clock(date: Date, timeZone: string): string {
  const { min } = zoned(date, timeZone);
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

export function describeRoutine(routine: CharRoutine): string {
  const parts: string[] = [];
  if (routine.sleepStart) parts.push(`睡覺 ${routine.sleepStart}–${routine.sleepEnd}`);
  const names = "日一二三四五六";
  for (const b of routine.busy) {
    const d = b.days.length ? `週${b.days.map(x => names[x]).join("")} ` : "";
    parts.push(`${b.label} ${d}${b.start}–${b.end}`);
  }
  return parts.join("；");
}

/** 這段多久內她傳的訊息，算是「剛傳來、把他叫起來看手機」的那則 */
const JUST_MESSAGED_MS = 30 * MIN;

/**
 * 這次「此刻」是哪種情境：
 * reply＝她剛傳訊息、他在回；proactive＝沒有新訊息，他自己拿起手機（主動訊息、追問、定時、經期關心）；
 * observe＝旁觀他此刻在做什麼（此刻面板，他沒在看手機）。
 * 自動判斷：最後一則對話是她的、而且是 30 分鐘內傳的才算 reply。
 */
export type RoutineNowMode = "reply" | "proactive" | "observe";

export function resolveRoutineNowMode(history: ChatMessage[], now: Date): Exclude<RoutineNowMode, "observe"> {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i];
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.isRetracted) continue;
    if (m.role !== "user") return "proactive";
    const t = Date.parse(m.createdAt);
    return Number.isFinite(t) && now.getTime() - t <= JUST_MESSAGED_MS ? "reply" : "proactive";
  }
  return "proactive";
}

/** 私聊「此刻」用：只給狀態與事實，不給台詞；怎麼回由他照人設決定。 */
export function buildRoutineNowLines(
  routine: CharRoutine,
  history: ChatMessage[],
  now: Date,
  timeZone: string,
  hints?: ScheduleHints | null,
  mode?: RoutineNowMode,
): string[] {
  const lateAt = findLateChatAt(routine, history, now, timeZone);
  const heated = lateAt ? isChatHeated(history, lateAt.getTime()) : false;
  const state = getRoutineState(routine, now, timeZone, lateAt, hints, heated);
  const how = mode ?? resolveRoutineNowMode(history, now);
  const lines: string[] = [
    `你的作息習慣（只是大概，規律程度：${REGULARITY_LABEL[routine.regularity]}）：${describeRoutine(routine)}。當天實際以日程和當下狀況為準，你自己判斷。`,
  ];
  if (state.kind === "sleep") {
    const until = state.endsAt ? clock(state.endsAt, timeZone) : "";
    // 沒有新訊息時不能寫「被訊息吵醒」：主動訊息、追問是他自己拿起手機
    lines.push(how === "reply"
      ? `狀態：被訊息吵醒（本來在睡覺${until ? `，原本睡到約 ${until}` : ""}）`
      : how === "observe"
        ? `狀態：正在睡覺${until ? `（平常睡到約 ${until}）` : ""}`
        : `狀態：照作息你這時本來在睡覺${until ? `（平常睡到約 ${until}）` : ""}；沒有人吵醒你，這時拿起手機是睡不著、剛醒還是熬夜，照人設決定`);
  } else if (state.kind === "busy") {
    const label = `${state.label}${state.endsAt ? `，到約 ${clock(state.endsAt, timeZone)}` : ""}`;
    lines.push(how === "observe" ? `狀態：正在忙（${label}）` : `狀態：正在忙（${label}），抽空看手機`);
  } else {
    lines.push("狀態：空閒");
  }
  if (lateAt) {
    const hrs = Math.max(0, Math.round(((now.getTime() - lateAt.getTime()) / 3_600_000) * 10) / 10);
    if (state.kind !== "sleep" && now.getTime() - lateAt.getTime() <= (heated ? 180 : 90) * 60_000) {
      lines.push(`事實：已經過了平常睡覺的時間，你們還在聊${heated ? "，而且情緒還沒平復" : ""}，你還醒著。`);
    } else lines.push(`事實：昨晚聊到 ${clock(lateAt, timeZone)} 才睡${heated ? "（睡前在吵架或情緒激動）" : ""}，距今約 ${hrs} 小時。睡多久、睏不睏、精神和語氣怎麼受影響，由你依今天日程和人設判斷（有要事就可能只睡了幾小時；沒事也可能睡晚一點）。`);
  }
  if (hints?.firstStartMin != null) {
    lines.push(`今天日程最早一項約 ${String(Math.floor(hints.firstStartMin / 60)).padStart(2, "0")}:${String(hints.firstStartMin % 60).padStart(2, "0")} 開始。`);
  }
  return lines;
}

// ── 依人設產生 ───────────────────────────────────────────────────────
export async function generateCharRoutine(character: Character): Promise<CharRoutine> {
  // 先用記憶總結 API（有選才用），沒選才用角色的對話 API
  const apiConfig = resolveSummaryFirstApiConfig(character.id);
  if (!apiConfig) throw new Error(NO_API_MESSAGE);
  const persona = cardPersonaText(character, resolveUserIdentity(character.id, "chat")?.name?.trim() || "對方");
  if (!persona) throw new Error("角色還沒有設定內容，先填寫人設。");
  const system = [
    `你是角色檔案助手。請依角色「${character.name}」的人設，推斷 TA 平常的作息。`,
    "這是「習慣」不是時刻表：給大概的睡起時間，並判斷規律程度。",
    "每個角色都該不同：依職業、年齡、性格與生活型態決定，不要預設 12 點睡、6 點起、晨跑。夜班、夜貓子、早睡早起、學生、自由業都可能。",
    "只輸出嚴格 JSON，不要說明、不要程式碼塊：",
    '{"regularity":"steady|normal|messy","sleepStart":"HH:MM","sleepEnd":"HH:MM","busy":[{"label":"上班","start":"HH:MM","end":"HH:MM","days":[1,2,3,4,5]}]}',
    "regularity：steady=很規律、normal=普通、messy=很亂（依人設）。days：0=週日…6=週六，每天都有就填空陣列。busy 最多 4 段，沒有固定忙碌時段就給空陣列。label 不超過 6 個字。",
    `【角色設定】\n${persona}`,
  ].join("\n");
  const res = await simpleLLMCall(apiConfig, [
    { role: "system", content: system },
    { role: "user", content: `請為「${character.name}」產生作息 JSON。` },
  ], { temperature: 0.8, max_tokens: 4096 });
  if (res.error || !res.content) throw new Error(res.error || "模型沒有回應，請再試一次。");
  const text = res.content.replace(/```[a-zA-Z]*/g, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let parsed: unknown = null;
  try {
    parsed = start >= 0 && end > start ? JSON.parse(text.slice(start, end + 1)) : null;
  } catch {
    parsed = null;
  }
  const routine = normalizeCharRoutine(parsed);
  if (!routine) throw new Error("產生的內容看不懂，請再試一次。");
  return routine;
}
