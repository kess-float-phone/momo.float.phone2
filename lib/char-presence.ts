// lib/char-presence.ts — 他現在方不方便回訊息：在線／忙碌／勿擾／睡覺，以及人在哪。
// 由「延後回覆標記 → 作息（含聊太晚順延）→ 今天日程」依序決定，與延後回覆用同一套判斷。
// 只讀不寫；本體角色沒有虛構生活，一律不給狀態和地點。
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import type { CalendarScheduleItem } from "./calendar-types";
import {
  currentItemAt,
  findLateChatAt,
  getRoutineState,
  isChatHeated,
  itemAvailability,
  loadCharRoutine,
  loadScheduleHints,
  loadTodayItems,
} from "./char-routine";
import { getReplyHold } from "./reply-hold";
import { isAiSelfCharacter } from "./real-world/prompt";

export type PresenceStatus = "online" | "busy" | "dnd" | "sleep";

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
  items: CalendarScheduleItem[];
  currentId?: string;
};

export const PRESENCE_LABEL: Record<PresenceStatus, string> = { online: "在線", busy: "忙碌", dnd: "勿擾", sleep: "睡覺中" };

function lastPlace(items: CalendarScheduleItem[], now: Date): string | undefined {
  const m = now.getHours() * 60 + now.getMinutes();
  let place: string | undefined;
  for (const it of items) {
    const [h, mm] = it.startTime.split(":").map(Number);
    if (h * 60 + mm > m) break;
    const loc = it.location?.trim();
    if (loc) place = loc.includes("→") ? loc.split("→").pop()?.trim() || loc : loc;
  }
  return place;
}

/** 回 null：本體角色，或沒有作息也沒有今天日程（不顯示狀態，免得每個角色都掛「在線」）。 */
export function getPresence(characterId: string, now: Date = new Date()): Presence | null {
  try {
    if (!characterId || isAiSelfCharacter(characterId)) return null;
    const routine = loadCharRoutine(characterId);
    const items = loadTodayItems(characterId, now);
    if (!routine && items.length === 0) return null;
    const item = currentItemAt(items, now);
    const av = item ? itemAvailability(item) : null;
    const base = { items, currentId: item?.id };
    const place = item?.location?.trim()
      ? (item.location.includes("→") ? `${item.location.split("→")[0].trim()}→${item.location.split("→").pop()?.trim()}` : item.location.trim())
      : lastPlace(items, now);

    const session = loadChatSessions().find(s => !s.isGroup && s.contactId === characterId);
    const hold = session ? getReplyHold(session.id) : null;
    if (hold && hold.untilMs > now.getTime()) {
      return hold.kind === "sleep"
        ? { ...base, status: "sleep", label: PRESENCE_LABEL.sleep, place, sleepSinceMs: item && av === "sleep" ? itemStartMs(item, now) : undefined }
        : { ...base, status: "dnd", label: PRESENCE_LABEL.dnd, doing: item?.title, place };
    }

    if (routine) {
      const character = loadCharacters().find(c => c.id === characterId);
      const tz = normalizeTimeZone(character?.timeZone) || getSystemTimeZone();
      const history = session ? loadChatMessages(session.id).slice(-80) : [];
      const late = findLateChatAt(routine, history, now, tz);
      const state = getRoutineState(routine, now, tz, late, loadScheduleHints(characterId, now), late ? isChatHeated(history, late.getTime()) : false);
      if (state.kind === "sleep") {
        return { ...base, status: "sleep", label: PRESENCE_LABEL.sleep, place, sleepSinceMs: item && av === "sleep" ? itemStartMs(item, now) : undefined };
      }
      if (state.kind === "busy" && !(item && (av === "free" || av === "busy"))) {
        return { ...base, status: "busy", label: PRESENCE_LABEL.busy, doing: state.label, place };
      }
    }
    if (item && av === "sleep") return { ...base, status: "sleep", label: PRESENCE_LABEL.sleep, place, sleepSinceMs: itemStartMs(item, now) };
    if (item && av === "dnd") return { ...base, status: "dnd", label: PRESENCE_LABEL.dnd, doing: item.title, place };
    if (item && av === "busy") return { ...base, status: "busy", label: PRESENCE_LABEL.busy, doing: item.title, place };
    return { ...base, status: "online", label: PRESENCE_LABEL.online, doing: item?.title, place };
  } catch {
    return null;
  }
}

function itemStartMs(item: CalendarScheduleItem, now: Date): number {
  const [h, m] = item.startTime.split(":").map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

/** 「睡了約 2 小時」；不到 10 分鐘或不知道就回空字串。 */
export function sleptForLabel(sinceMs: number | undefined, now: Date = new Date()): string {
  if (!sinceMs) return "";
  const min = Math.round((now.getTime() - sinceMs) / 60_000);
  if (min < 10) return "";
  if (min < 60) return `睡了約 ${min} 分鐘`;
  return `睡了約 ${Math.round(min / 30) / 2} 小時`;
}
