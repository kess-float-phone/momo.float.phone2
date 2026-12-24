// lib/calendar-layout.ts — 詳情頁時間軸：一天的事件怎麼排（純計算，方便測試）。
import type { CalendarScheduleItem } from "./calendar-types";
import { timeToMinutes } from "./calendar-utils";

/** 一小時的高度（px）。排到細節後 10 分鐘的移動很常見，要放得下一行字、又不蓋到下一格 */
export const CALENDAR_HOUR_HEIGHT = 96;
/** 一行標題的高度（10 分鐘的格子剛好放得下） */
const MIN_EVENT_HEIGHT = 15;
/** 比 10 分鐘還短的，排版時當作佔 10 分鐘：跟下一條撞到就並排，不互相蓋住 */
const MIN_EVENT_MINUTES = 10;
/** 低於這個高度（約 40 分鐘）只放一行標題，不露出被切掉一半的字 */
const COMPACT_HEIGHT = 50;
const LINE = 15;
const TIME_LINE = 13;

/** 標題放得下幾整行（扣掉內距和一行時間） */
export function eventTitleLines(height: number): number {
  return Math.max(1, Math.floor((height - 6 - TIME_LINE) / LINE));
}

export type PositionedEvent = {
  item: CalendarScheduleItem;
  top: number;
  height: number;
  left: number;   // %
  width: number;  // %
  compact: boolean;
};

/** 重疊事件分欄：只有時間真的重疊才分，前後接著的短行程各自佔滿整欄。 */
export function layoutDayEvents(items: readonly CalendarScheduleItem[]): PositionedEvent[] {
  const sorted = items
    .map(item => ({ item, start: timeToMinutes(item.startTime), end: timeToMinutes(item.endTime) }))
    .filter(entry => !Number.isNaN(entry.start) && !Number.isNaN(entry.end) && entry.end > entry.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const results: PositionedEvent[] = [];
  let clusterMaxEnd = -1;
  let columnEnds: number[] = [];
  let clusterEntries: Array<{ entry: (typeof sorted)[number]; column: number }> = [];

  const flush = () => {
    const columnCount = Math.max(columnEnds.length, 1);
    for (const { entry, column } of clusterEntries) {
      const height = Math.max(((entry.end - entry.start) / 60) * CALENDAR_HOUR_HEIGHT - 1, MIN_EVENT_HEIGHT);
      results.push({
        item: entry.item,
        top: (entry.start / 60) * CALENDAR_HOUR_HEIGHT,
        height,
        left: (column / columnCount) * 100,
        width: 100 / columnCount,
        compact: height < COMPACT_HEIGHT,
      });
    }
    columnEnds = [];
    clusterEntries = [];
  };

  for (const entry of sorted) {
    const visualEnd = Math.max(entry.end, entry.start + MIN_EVENT_MINUTES);
    if (clusterEntries.length > 0 && entry.start >= clusterMaxEnd) {
      flush();
      clusterMaxEnd = -1;
    }
    let column = columnEnds.findIndex(end => end <= entry.start);
    if (column === -1) {
      column = columnEnds.length;
      columnEnds.push(visualEnd);
    } else {
      columnEnds[column] = visualEnd;
    }
    clusterEntries.push({ entry, column });
    clusterMaxEnd = Math.max(clusterMaxEnd, visualEnd);
  }
  flush();
  return results;
}
