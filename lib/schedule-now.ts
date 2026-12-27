// lib/schedule-now.ts — 他這一刻在日程的哪裡：正在做的那項，或空檔時的「剛結束、接下來、人在哪」。
// 此刻面板、私聊、群聊、微信雲端、在線狀態共用這一份；只讀日程，不呼叫模型。
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, getWeekStartIso, timeToMinutes } from "./calendar-utils";
import { formatCalendarScheduleItemForPrompt, getCurrentCalendarScheduleForPrompt, loadCalendarWeekPlan, zonedWallClock } from "./calendar-storage";
import { getRoutineState, loadCharRoutine, loadScheduleHints, scheduleTimeZoneOf } from "./char-routine";
import { isUnagreedUserPlan, loadUserPlanContext, planTitle, USER_PLAN_TAG } from "./schedule-user-plan";

const DAY = 1440;
type Placed = { item: CalendarScheduleItem; start: number; end: number };

export type ScheduleNow = {
  current: CalendarScheduleItem | null;
  /** 空檔時：剛結束的上一項（可能是昨天的） */
  previous: CalendarScheduleItem | null;
  /** 下一項（可能是明天的） */
  next: CalendarScheduleItem | null;
  /** 人在哪；移動中是「A→B」 */
  place?: string;
  moving: boolean;
  today: string;
  /** 空檔時，上一項結束到現在幾分鐘 */
  idleMinutes?: number;
};

const splitRoute = (location: string | undefined): string[] => (location ?? "").split("→").map(part => part.trim()).filter(Boolean);

export function getScheduleNow(characterId: string, now: Date = new Date(), timeZone: string = scheduleTimeZoneOf(characterId), visible: (item: CalendarScheduleItem) => CalendarScheduleItem = item => item): ScheduleNow {
  const wall = zonedWallClock(now, timeZone);
  const minute = wall.getHours() * 60 + wall.getMinutes();
  const today = formatIsoDate(wall);
  // 昨天、今天、明天（可能跨週）
  const placed: Placed[] = [-1, 0, 1].flatMap(offset => {
    const day = new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + offset);
    const date = formatIsoDate(day);
    return (loadCalendarWeekPlan("character", characterId, getWeekStartIso(day))?.items ?? [])
      .filter(item => item.date === date)
      .map(item => ({ item: visible(item), start: timeToMinutes(item.startTime) + offset * DAY, end: timeToMinutes(item.endTime) + offset * DAY }))
      .filter(entry => Number.isFinite(entry.start) && Number.isFinite(entry.end));
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  // 今天完全沒排：昨天的地點、明天的事都不能拿來猜現在
  if (!placed.some(entry => entry.item.date === today)) return { current: null, previous: null, next: null, moving: false, today };

  const current = placed.find(entry => entry.start <= minute && minute < entry.end)?.item ?? null;
  const past = placed.filter(entry => entry.start <= minute);
  const next = placed.find(entry => entry.start > minute)?.item ?? null;
  const last = current ? undefined : [...past].sort((a, b) => a.end - b.end).pop();
  const previous = last?.item ?? null;
  const route = splitRoute(current?.location);
  const moving = route.length > 1;
  const lastLocated = [...past].reverse().find(entry => splitRoute(entry.item.location).length > 0)?.item.location;
  const place = moving ? `${route[0]}→${route[route.length - 1]}` : route[0] ?? splitRoute(lastLocated).pop();
  return { current, previous, next, ...(place ? { place } : {}), moving, today, ...(last ? { idleMinutes: minute - last.end } : {}) };
}

/** 空檔超過這麼久，上一項的地點只能當參考（下班後很久沒寫，多半已經回家） */
const PLACE_FRESH_MINUTES = 120;

/** 給提示詞的「現在」：進行中的那項，或空檔時的事實；完全沒有日程回「無」。 */
export function describeScheduleNow(characterId: string, now: Date = new Date(), timeZone: string = scheduleTimeZoneOf(characterId), /** 給別人看的版本：先把每一項換成別人看得到的樣子 */ visible?: (item: CalendarScheduleItem) => CalendarScheduleItem, /** refer：上一項、下一項只寫幾點，標題看旁邊的本週日程；state：給全群看的，不列上一項、下一項 */ detail: "full" | "refer" | "state" = "full"): string {
  const state = getScheduleNow(characterId, now, timeZone, visible);
  const active = visible
    ? (state.current ? formatCalendarScheduleItemForPrompt(state.current, loadUserPlanContext(characterId)) : "無")
    : getCurrentCalendarScheduleForPrompt("character", characterId, now, timeZone);
  if (active !== "無") {
    return state.moving ? `${active}（人還在路上，沒到${splitRoute(state.current?.location).pop()}）` : active;
  }
  if (!state.previous && !state.next) return "無";
  const names = loadUserPlanContext(characterId);
  const day = (item: CalendarScheduleItem) => item.date === state.today ? "" : item.date < state.today ? "昨天 " : "明天 ";
  const title = (item: CalendarScheduleItem) => detail === "refer" ? "（內容看本週日程）" : `${planTitle(item, names)}${isUnagreedUserPlan(item, names) ? USER_PLAN_TAG : ""}`;
  // 作息說他這時在上班或睡覺、日程卻是空檔：上一項的地點不一定準
  const routine = loadCharRoutine(characterId);
  const kind = routine ? getRoutineState(routine, now, timeZone, null, loadScheduleHints(characterId, now, timeZone)).kind : "free";
  const placeSure = kind === "free" && (state.idleMinutes ?? 0) <= PLACE_FRESH_MINUTES;
  return [
    "這個時段沒有排事",
    // 別人看的版本：上一項是私人安排就不說他人在哪（往前找到的是更早的地方，不準）
    !state.place || (visible && state.previous && !state.previous.location) ? "" : placeSure ? `人在：${state.place}` : `日程上最後的地點：${state.place}（之後去了哪沒寫，照作息和時間判斷）`,
    state.previous && detail !== "state" ? `上一項：${day(state.previous)}${state.previous.startTime}-${state.previous.endTime} ${title(state.previous)}（已經結束）` : "",
    state.next && detail !== "state" ? `下一項：${day(state.next)}${state.next.startTime} ${title(state.next)}（還沒開始）` : "",
    state.place ? "你們剛在聊天或線下說到他人在別處時，以剛說的為準" : "",
  ].filter(Boolean).join("；");
}

/** 日程走到哪裡、有沒有改過的指紋：換到下一項或重排後就不同。 */
export function scheduleNowKey(characterId: string, now: Date = new Date()): string {
  const state = getScheduleNow(characterId, now);
  return [state.current, state.previous, state.next]
    .map(item => item ? `${item.id}@${item.date}${item.startTime}-${item.endTime}@${item.location}@${item.title}` : "-")
    .join("|");
}
