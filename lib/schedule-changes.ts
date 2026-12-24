// lib/schedule-changes.ts — 日程改過、取消過的小紀錄：聊天裡以前說的是舊的時間地點，
// 光看日曆看不出「那件事改了」，角色會照舊的講。這裡記下原本與現在，跟著日程一起送。只記本機，不呼叫模型。
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate } from "./calendar-utils";
import { kvGet, kvSet } from "./kv-db";

export const SCHEDULE_CHANGES_KEY = "float_schedule_changes_v1";
const MAX_PER_OWNER = 12;
const MAX_LINES = 6;
/** 剛新增就改掉的（打錯字、點錯）不算改期 */
const SETTLE_MS = 5 * 60_000;

type Spot = Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location" | "title">;
export type ScheduleChange = { id: string; from: Spot; /** null＝取消 */ to: Spot | null; at: number };

const spot = (item: Spot): Spot => ({ date: item.date, startTime: item.startTime, endTime: item.endTime, location: item.location, title: item.title });
const sameSpot = (a: Spot, b: Spot) => a.date === b.date && a.startTime === b.startTime && a.endTime === b.endTime && a.location === b.location && a.title === b.title;

function readAll(): Record<string, ScheduleChange[]> {
  try {
    const parsed: unknown = JSON.parse(kvGet(SCHEDULE_CHANGES_KEY) ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, ScheduleChange[]> : {};
  } catch {
    return {};
  }
}

const listOf = (all: Record<string, ScheduleChange[]>, ownerId: string): ScheduleChange[] =>
  (Array.isArray(all[ownerId]) ? all[ownerId] : []).filter(change => change?.id && change.from?.date);

/** 手動或聊天裡改了一項（next＝null 是刪掉）；改回原樣就把紀錄拿掉。 */
export function noteScheduleChange(ownerId: string, id: string, prev: CalendarScheduleItem | undefined, next: Spot | null, now: number = Date.now()): void {
  const all = readAll();
  const list = listOf(all, ownerId);
  const old = list.find(change => change.id === id);
  // 搬到別週是「先刪再加」：加的那次沒有 prev，靠剛才的取消紀錄接起來
  if (!old && (!prev || now - Date.parse(prev.createdAt) < SETTLE_MS)) return;
  const from = old?.from ?? spot(prev!);
  const cutoff = formatIsoDate(new Date(now - 2 * 86_400_000));
  const rest = list.filter(change => change.id !== id && (change.to ?? change.from).date >= cutoff);
  const stale = from.date < cutoff && (!next || next.date < cutoff);
  const nextList = stale || (next && sameSpot(from, next)) ? rest : [...rest, { id, from, to: next ? spot(next) : null, at: now }].slice(-MAX_PER_OWNER);
  if (nextList.length === 0 && !all[ownerId]) return;
  if (nextList.length) all[ownerId] = nextList;
  else delete all[ownerId];
  kvSet(SCHEDULE_CHANGES_KEY, JSON.stringify(all));
}

/** 還沒過去的改動。items＝他現在的日程：後來又被重排掉的不說，免得跟日曆打架。 */
export function loadScheduleChanges(ownerId: string, today: string, items: readonly CalendarScheduleItem[]): ScheduleChange[] {
  return listOf(readAll(), ownerId)
    .filter(change => change.from.date >= today || (change.to?.date ?? "") >= today)
    .filter(change => change.to
      ? items.some(item => item.id === change.id && sameSpot(item, change.to!))
      : !items.some(item => item.date === change.from.date && item.title === change.from.title && item.startTime === change.from.startTime))
    .slice(-MAX_LINES);
}

const where = (s: Spot) => `${s.date} ${s.startTime}-${s.endTime}${s.location ? ` @${s.location}` : ""}`;

export function formatScheduleChangeLines(changes: readonly ScheduleChange[], titleOf: (title: string, id: string) => string = title => title): string[] {
  if (changes.length === 0) return [];
  return [
    "改過的安排（聊天裡以前說的是舊的；禁止再照舊的時間地點說，一律以這裡為準）：",
    ...changes.map(({ id, from, to }) => {
      const title = titleOf(from.title, id);
      const nextTitle = to ? titleOf(to.title, id) : "";
      return `- ${title}：原本 ${where(from)}，${to ? `現在改成 ${where(to)}${nextTitle !== title ? ` ${nextTitle}` : ""}` : "已經取消"}`;
    }),
  ];
}
