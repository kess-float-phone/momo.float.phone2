// lib/calendar-month.ts — 線圈桌曆：月份格子、換月後選哪一天、當天行程的進度（純計算，方便測試）。
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, parseIsoDate, timeToMinutes } from "./calendar-utils";

/** 前後各能翻幾個月 */
export const CALENDAR_MONTH_RANGE = 12;
/** 一個月最多幾列 */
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

/** 換月後選哪一天：本月選今天，其他月選 1 號 */
export function dayForMonth(todayIso: string, offset: number): string {
  if (offset === 0) return todayIso;
  const { year, month } = monthAt(todayIso, offset);
  return formatIsoDate(new Date(year, month, 1));
}

export function monthRowCount(ref: MonthRef): number {
  const days = monthDays(ref);
  return days[days.length - 1].row + 1;
}

export type AgendaState = "past" | "now" | "later";

/** 這條在那天的什麼時候；now 是日曆主人那邊的日期與分鐘 */
export function agendaStateOf(item: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime">, now: { date: string; minute: number }): AgendaState {
  if (item.date !== now.date) return item.date < now.date ? "past" : "later";
  if (timeToMinutes(item.endTime) <= now.minute) return "past";
  return timeToMinutes(item.startTime) <= now.minute ? "now" : "later";
}
