// lib/calendar-auto-attempt.ts — 每週自動排日程：同一位同一週一天最多自動送一次。
// 以前只記在畫面上，沒排成的時候每次重新打開日曆都會再送一次、再扣一次。
import { kvGet, kvSet } from "./kv-db";
import { formatIsoDate } from "./calendar-utils";

/** 快取性質：清掉只是今天可能多自動試一次 */
export const CALENDAR_AUTO_ATTEMPT_KEY = "float_calendar_auto_attempt_v1";

function read(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(kvGet(CALENDAR_AUTO_ATTEMPT_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function hasAutoAttemptedToday(key: string, now = new Date()): boolean {
  return read()[key] === formatIsoDate(now);
}

export function noteAutoAttempt(key: string, now = new Date()): void {
  const today = formatIsoDate(now);
  // 只留今天的，不會越積越多
  const kept = Object.fromEntries(Object.entries(read()).filter(([, date]) => date === today));
  kvSet(CALENDAR_AUTO_ATTEMPT_KEY, JSON.stringify({ ...kept, [key]: today }));
}
