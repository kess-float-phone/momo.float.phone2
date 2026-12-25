// lib/char-presence.ts — 他現在方不方便回訊息：在線／休息／忙碌／勿擾／睡覺，以及人在哪。
// 由「延後回覆標記 → 作息（含聊太晚順延）→ 今天日程」依序決定，與延後回覆用同一套判斷。
// 只讀不寫；本體角色沒有虛構生活，一律不給狀態和地點。
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import {
  currentItemAt,
  itemAvailability,
  loadCharRoutine,
  loadScheduleHints,
  loadTodayItems,
  resolveRoutineState,
  scheduleTimeZoneOf,
  todayAtClock,
} from "./char-routine";
import { getReplyHold } from "./reply-hold";
import { isAiSelfCharacter } from "./real-world/prompt";
import { getScheduleNow } from "./schedule-now";

export type PresenceStatus = "online" | "rest" | "busy" | "dnd" | "sleep";

export type Presence = {
  status: PresenceStatus;
  /** 頂部和面板顯示的狀態字 */
  label: string;
  /** 正在做的事（日程事項或作息忙碌名稱） */
  doing?: string;
  /** 現在在哪：這一項的地點，沒有就取今天稍早最近一項的地點 */
  place?: string;
  /** 睡覺時：大約幾點開始睡（毫秒） */
  sleepSinceMs?: number;
  /** 可以回她，但不主動找人：午休、睡到一半被叫醒（只有她傳訊息才回） */
  replyOnly?: boolean;
  items: CalendarScheduleItem[];
  currentId?: string;
  /** 空檔時：今天剛結束的那項、接下來那項 */
  previousId?: string;
  nextId?: string;
};

export const PRESENCE_LABEL: Record<PresenceStatus, string> = { online: "在線", rest: "休息中", busy: "忙碌", dnd: "勿擾", sleep: "睡覺中" };

/** 回 null：本體角色，或沒有作息也沒有今天日程（不顯示狀態，免得每個角色都掛「在線」）。 */
export function getPresence(characterId: string, now: Date = new Date()): Presence | null {
  try {
    if (!characterId || isAiSelfCharacter(characterId)) return null;
    const routine = loadCharRoutine(characterId);
    // 日程、作息都照他那邊的時區（和私聊、群聊的此刻、晚點回覆同一個）
    const tz = scheduleTimeZoneOf(characterId);
    const items = loadTodayItems(characterId, now, tz);
    if (!routine && items.length === 0) return null;
    const item = currentItemAt(items, now, tz);
    const av = item ? itemAvailability(item) : null;
    const at = getScheduleNow(characterId, now, tz);
    const base: Omit<Presence, "status" | "label"> = { items, currentId: item?.id, ...(item ? {} : { previousId: at.previous?.id, nextId: at.next?.id }) };
    const place = at.place;

    const session = loadChatSessions().find(s => !s.isGroup && s.contactId === characterId);
    const hold = session ? getReplyHold(session.id) : null;
    if (hold && hold.untilMs > now.getTime()) {
      return hold.kind === "sleep"
        ? { ...base, status: "sleep", label: PRESENCE_LABEL.sleep, place, sleepSinceMs: item && av === "sleep" ? itemStartMs(item, now, tz) : undefined }
        : { ...base, status: "dnd", label: PRESENCE_LABEL.dnd, doing: item?.title, place };
    }

    if (routine) {
      const history = session ? loadChatMessages(session.id) : [];
      const { state, woken } = resolveRoutineState(routine, history, now, tz, loadScheduleHints(characterId, now, tz));
      if (state.kind === "sleep") {
        return { ...base, status: "sleep", label: PRESENCE_LABEL.sleep, place, sleepSinceMs: item && av === "sleep" ? itemStartMs(item, now, tz) : undefined };
      }
      if (woken) base.replyOnly = true;
      // 日程有排事就照那一項（下面的勿擾、忙碌、在線），沒排才照習慣
      if (state.kind === "busy" && !item) {
        return { ...base, status: "busy", label: PRESENCE_LABEL.busy, doing: state.label, place };
      }
      if (state.rest && !item) return { ...base, status: "rest", label: PRESENCE_LABEL.rest, doing: state.label, place };
      // 日程排了睡覺，但他正在跟她聊或已經被叫醒：跟延後回覆一致，不再說在睡
      if (av === "sleep") return { ...base, status: "online", label: PRESENCE_LABEL.online, place, replyOnly: true };
    }
    if (item && av === "sleep") return { ...base, status: "sleep", label: PRESENCE_LABEL.sleep, place, sleepSinceMs: itemStartMs(item, now, tz) };
    if (item && av === "rest") return { ...base, status: "rest", label: PRESENCE_LABEL.rest, doing: item.title, place, ...(routine && /午休/.test(item.title) ? { replyOnly: true } : {}) };
    if (item && av === "dnd") return { ...base, status: "dnd", label: PRESENCE_LABEL.dnd, doing: item.title, place };
    if (item && av === "busy") return { ...base, status: "busy", label: PRESENCE_LABEL.busy, doing: item.title, place };
    return { ...base, status: "online", label: PRESENCE_LABEL.online, doing: item?.title, place };
  } catch {
    return null;
  }
}

function itemStartMs(item: CalendarScheduleItem, now: Date, tz: string): number {
  return todayAtClock(item.startTime, now, tz).getTime();
}

/** 「睡了約 2 小時」；不到 10 分鐘或不知道就回空字串。 */
export function sleptForLabel(sinceMs: number | undefined, now: Date = new Date()): string {
  if (!sinceMs) return "";
  const min = Math.round((now.getTime() - sinceMs) / 60_000);
  if (min < 10) return "";
  if (min < 60) return `睡了約 ${min} 分鐘`;
  return `睡了約 ${Math.round(min / 30) / 2} 小時`;
}
