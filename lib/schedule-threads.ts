// lib/schedule-threads.ts — 每日日程的「未完事件」：讓今天的小意外在隔幾天有後續或收尾。
import { kvGet, kvSet } from "./kv-db";

export const SCHEDULE_THREADS_KEY = "float_schedule_threads_v1";
export type ScheduleThread = { text: string; date: string };
const MAX_PER_CHAR = 5;
const MAX_AGE_DAYS = 7;
const DAY = 86_400_000;

function readAll(): Record<string, ScheduleThread[]> {
  try {
    const raw = kvGet(SCHEDULE_THREADS_KEY);
    const p: unknown = raw ? JSON.parse(raw) : {};
    return p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, ScheduleThread[]>) : {};
  } catch {
    return {};
  }
}

function fresh(list: unknown, today: string): ScheduleThread[] {
  if (!Array.isArray(list)) return [];
  const t = Date.parse(`${today}T00:00:00`);
  return list
    .filter((x): x is ScheduleThread => !!x && typeof x.text === "string" && typeof x.date === "string")
    .filter(x => {
      const d = Date.parse(`${x.date}T00:00:00`);
      return Number.isFinite(d) && t - d <= MAX_AGE_DAYS * DAY;
    });
}

export function loadScheduleThreads(characterId: string, today: string): ScheduleThread[] {
  return fresh(readAll()[characterId], today);
}

/** 解析模型輸出裡的「未完：…」行（最多 3 條）。 */
export function parseThreadLines(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s*)?未完[：:]\s*(.+?)\s*$/.exec(line);
    if (m && m[1] && !m[1].includes("|") && out.length < 3) out.push(m[1].slice(0, 40));
  }
  return out;
}

/** 這次生成後的未完事件：舊的先清掉（模型被要求延續或收尾，沒再提的視為已了結），換成新回報的。 */
export function saveScheduleThreads(characterId: string, date: string, texts: string[]): void {
  const all = readAll();
  all[characterId] = texts.slice(0, 3).map(text => ({ text, date })).slice(0, MAX_PER_CHAR);
  for (const id of Object.keys(all)) if (!all[id].length) delete all[id];
  kvSet(SCHEDULE_THREADS_KEY, JSON.stringify(all));
}
