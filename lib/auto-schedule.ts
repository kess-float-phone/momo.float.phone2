// lib/auto-schedule.ts — 自動排他的每一天：每天替最近聊過的角色補上當天日程，不必打開日曆。
// 每角色每天只嘗試一次（先記再生成，失敗不重試）；只在畫面可見時一個接一個在背景處理，最近 7 天聊過的都排（不限人數），
// 新角色第一次聊天後也會很快排上（requestAutoScheduleSoon）。
import { isAutoApiPaused } from "./auto-api-pause";
import { kvGet, kvSet } from "./kv-db";
import { loadChatSessions } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadCalendarWeekPlan, zonedWallClock } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, getWeekStartIso } from "./calendar-utils";
import { generateWeeklyCalendarSchedule, isScheduleDayRefined, remainingWeekDates } from "./calendar-engine";
import { scheduleTimeZoneOf } from "./char-routine";
import { loadInstalledCustomApps } from "./custom-app-storage";

/** 每角色的開關（新角色預設關，備份）；沒有紀錄的只剩舊備份還原的，照舊當作開 */
export const AUTO_SCHEDULE_PREFS_KEY = "float_auto_schedule_prefs_v1";
/** 每角色最近一次嘗試的日期（快取性質，不進備份） */
export const AUTO_SCHEDULE_STATE_KEY = "float_auto_schedule_state_v1";
export const AUTO_SCHEDULE_UPDATED_EVENT = "float-auto-schedule-updated";
const RECENT_DAYS = 7;

function readMap<T>(key: string): Record<string, T> {
  try {
    const raw = kvGet(key);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

export function isAutoScheduleEnabled(characterId: string): boolean {
  return readMap<boolean>(AUTO_SCHEDULE_PREFS_KEY)[characterId] !== false;
}

export function setAutoScheduleEnabled(characterId: string, enabled: boolean): void {
  kvSet(AUTO_SCHEDULE_PREFS_KEY, JSON.stringify({ ...readMap<boolean>(AUTO_SCHEDULE_PREFS_KEY), [characterId]: enabled }));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(AUTO_SCHEDULE_UPDATED_EVENT));
}

/** 本體沒有實體行程；日曆生成要用「日曆」槽位綁定的 API，沒綁就不啟用。 */
export function canAutoSchedule(characterId: string): boolean {
  if (!characterId || isAiSelfCharacter(characterId)) return false;
  if (!loadCharacters().some(c => c.id === characterId)) return false;
  const slot = resolveBinding(loadBindingConfig(), characterId, "calendar");
  return !!(slot.apiConfigId && loadApiConfigs().some(c => c.id === slot.apiConfigId));
}

/**
 * 這次要排哪幾天：從今天到這週日，還沒排到細節的日子一次排完（API 按次計費，不逐日呼叫）。
 * 今天已經排細、或今天有她自己寫的事（見面約定除外）就先不動；其他天有她自己寫的也不動，除非這週還完全沒排過。
 */
export function pickAutoScheduleDates(weekItems: readonly CalendarScheduleItem[], weekStart: string, today: string, isRefined: (date: string) => boolean): string[] {
  const freshWeek = !weekItems.some(item => item.source === "generated");
  const hasOwn = (date: string) => weekItems.some(item => item.date === date && item.source !== "generated" && item.kind !== "meetup");
  if (!freshWeek && (isRefined(today) || hasOwn(today))) return [];
  return remainingWeekDates(weekStart, today).filter(date => !isRefined(date) && (freshWeek || !hasOwn(date)));
}

const isHidden = (): boolean => document.visibilityState === "hidden";

let running = false;
let rerun = false;
let soonTimer: ReturnType<typeof setTimeout> | null = null;

/** 聊完一輪後呼叫：幾秒後檢查一次（今天已排過的角色會略過），剛打開自動排行程的角色聊天後就排上當週。 */
export function requestAutoScheduleSoon(delayMs = 5000): void {
  if (typeof window === "undefined") return;
  if (soonTimer) clearTimeout(soonTimer);
  soonTimer = setTimeout(() => {
    soonTimer = null;
    void maybeAutoGenerateSchedules();
  }, delayMs);
}

export async function maybeAutoGenerateSchedules(now: Date = new Date()): Promise<void> {
  if (typeof window === "undefined" || isAutoApiPaused()) return;
  if (running) {
    // 正在排別人：排完再看一次，剛聊過的新角色不會被漏掉
    rerun = true;
    return;
  }
  if (isHidden()) return;
  running = true;
  rerun = false;
  try {
    const cutoff = now.getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000;
    const seen = new Set<string>();
    const ids = loadChatSessions()
      .filter(s => !s.isGroup && s.contactId && Date.parse(s.updatedAt || "") >= cutoff && Date.parse(s.updatedAt || "") <= now.getTime() + 60 * 60 * 1000)
      .sort((a, b) => (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0))
      .map(s => s.contactId)
      .filter(id => (seen.has(id) ? false : (seen.add(id), true)));
    for (const id of ids) {
      if (isHidden() || isAutoApiPaused()) break;
      // 「今天」照他那邊的時區（沒設就用使用者時區、再沒有用手機），跟頭像狀態、此刻用同一個日子
      const wall = zonedWallClock(now, scheduleTimeZoneOf(id));
      const today = formatIsoDate(wall);
      const weekStart = getWeekStartIso(wall);
      const state = readMap<string>(AUTO_SCHEDULE_STATE_KEY);
      if (state[id] === today) continue;
      if (!isAutoScheduleEnabled(id) || !canAutoSchedule(id)) continue;
      const weekItems = loadCalendarWeekPlan("character", id, weekStart)?.items ?? [];
      const dates = pickAutoScheduleDates(weekItems, weekStart, today, date => isScheduleDayRefined(id, date));
      // 先記再生成：失敗不重試，兩個分頁也不會重複
      kvSet(AUTO_SCHEDULE_STATE_KEY, JSON.stringify({ ...readMap<string>(AUTO_SCHEDULE_STATE_KEY), [id]: today }));
      if (dates.length === 0) continue;
      try {
        // 已經有大綱的日子照大綱補細；沒有的直接排
        await generateWeeklyCalendarSchedule("character", id, weekStart, undefined, { dates, useOutline: true });
      } catch (err) {
        console.warn("[auto-schedule] generate failed", err);
      }
    }
  } finally {
    running = false;
    if (rerun) {
      rerun = false;
      requestAutoScheduleSoon(1000);
    }
  }
}

/**
 * 原生與匯入重疊（角色的一天）：使用者匯入的「角色的一天」和日曆內建的每日日程重疊。
 * 只讀不刪：找到就回傳它的名字，畫面上說明每天的行程已內建、舊 App 可自己移除。
 */
export function findImportedCharacterDayApp(): string | null {
  try {
    const app = loadInstalledCustomApps().find(a => /角色的一[天日]|角色的每一天/.test(a.manifest?.name ?? ""));
    return app ? app.manifest.name : null;
  } catch {
    return null;
  }
}
