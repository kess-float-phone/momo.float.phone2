// lib/calendar-month.ts — 線圈桌曆：月份格子、哪些日程算「特別安排」、接下來清單（純計算，方便測試）。
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, parseIsoDate, timeToMinutes } from "./calendar-utils";
import { getTaiwanHoliday } from "./taiwan-holidays";

/** 前後各能翻幾個月 */
export const CALENDAR_MONTH_RANGE = 12;
/** 每個月固定六列，翻頁時紙的大小不變 */
export const CALENDAR_MONTH_ROWS = 6;

export type MonthRef = { year: number; month: number };

export function monthAt(todayIso: string, offset: number): MonthRef {
  const today = parseIsoDate(todayIso);
  const first = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  return { year: first.getFullYear(), month: first.getMonth() };
}

/** 某天在今天的前後第幾個月，超出範圍就夾到邊界 */
export function monthOffsetOf(todayIso: string, iso: string): number {
  const today = parseIsoDate(todayIso);
  const date = parseIsoDate(iso);
  const diff = (date.getFullYear() - today.getFullYear()) * 12 + date.getMonth() - today.getMonth();
  return clampMonthOffset(Number.isFinite(diff) ? diff : 0);
}

export function clampMonthOffset(offset: number): number {
  return Math.max(-CALENDAR_MONTH_RANGE, Math.min(CALENDAR_MONTH_RANGE, offset));
}

/** 這個月每天的日期；沒有上下月的格子（用 weekday 定位） */
export function monthDays({ year, month }: MonthRef): Array<{ iso: string; day: number; weekday: number; row: number }> {
  const firstWeekday = new Date(year, month, 1).getDay();
  const count = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: count }, (_, i) => {
    const slot = firstWeekday + i;
    return { iso: formatIsoDate(new Date(year, month, i + 1)), day: i + 1, weekday: slot % 7, row: Math.floor(slot / 7) };
  });
}

/** 特別安排：跟她約好的、手動新增的。角色每天自動排的十幾條不算，不然整個月都是圖示。 */
export function isSpecialItem(item: CalendarScheduleItem): boolean {
  return item.kind === "meetup" || item.agreed === true || item.source === "manual";
}

export type UpcomingEntry =
  | { kind: "item"; date: string; days: number; item: CalendarScheduleItem }
  | { kind: "holiday"; date: string; days: number; name: string };

const dayDiff = (from: string, to: string): number => Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / 86_400_000);

/** 接下來的特別安排與節日（30 天內），依日期排；今天已經結束的不列。 */
export function upcomingSpecials(itemsByDate: Map<string, CalendarScheduleItem[]>, todayIso: string, nowMinute: number, limit = 6): UpcomingEntry[] {
  const out: UpcomingEntry[] = [];
  for (const [date, items] of itemsByDate) {
    if (date < todayIso) continue;
    for (const item of items) {
      if (!isSpecialItem(item) || (date === todayIso && timeToMinutes(item.endTime) <= nowMinute)) continue;
      out.push({ kind: "item", date, days: dayDiff(todayIso, date), item });
    }
  }
  const today = parseIsoDate(todayIso);
  let previous = "";
  for (let i = 0; i <= 30; i++) {
    const date = formatIsoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i));
    const holiday = getTaiwanHoliday(date);
    // 同一段連假只列第一天
    if (holiday && holiday.periodName !== previous) out.push({ kind: "holiday", date, days: i, name: holiday.name === "連假" ? `${holiday.periodName}連假` : holiday.name });
    previous = holiday?.periodName ?? "";
  }
  const startOf = (entry: UpcomingEntry) => entry.kind === "item" ? entry.item.startTime : "";
  return out.sort((a, b) => a.date.localeCompare(b.date) || startOf(a).localeCompare(startOf(b))).slice(0, limit);
}

export function daysLabel(days: number): string {
  return days === 0 ? "今天" : days === 1 ? "明天" : `${days} 天後`;
}
