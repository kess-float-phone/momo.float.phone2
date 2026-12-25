// 定時寫日記的排程規則（純函式，畫面和背景檢查共用）。
// 每位角色每到一次間隔寫一篇，一篇呼叫一次模型；寫失敗不重試，等下一個間隔。
import type { DiaryEntryTimerSettings } from "./diary-entry-types";

const HOUR_MS = 60 * 60 * 1000;

export type DiaryTimerPatch = Partial<Pick<DiaryEntryTimerSettings, "enabled" | "intervalHours" | "characterIds">>;

/** 會寫日記的角色；沒選角色的舊設定代表全部 */
export function resolveDiaryTimerIds(settings: DiaryEntryTimerSettings, allIds: string[]): string[] {
  if (settings.characterIds.length === 0) return allIds;
  return Array.from(new Set(settings.characterIds)).filter(id => allIds.includes(id));
}

function lastRunMs(settings: DiaryEntryTimerSettings, id: string): number {
  return new Date(settings.lastRunAtByCharacter[id] ?? "").getTime() || 0;
}

function isOverdue(settings: DiaryEntryTimerSettings, id: string, now: number): boolean {
  return now - lastRunMs(settings, id) >= Math.max(1, settings.intervalHours) * HOUR_MS;
}

/** due：間隔到了要寫的；unstarted：還沒開始計時的（例如開著定時又新增角色），從現在起算，不立刻寫 */
export function planDiaryTimer(settings: DiaryEntryTimerSettings, allIds: string[], now: number): { due: string[]; unstarted: string[] } {
  if (!settings.enabled) return { due: [], unstarted: [] };
  const ids = resolveDiaryTimerIds(settings, allIds);
  return {
    due: ids.filter(id => lastRunMs(settings, id) && isOverdue(settings, id, now)),
    unstarted: ids.filter(id => !lastRunMs(settings, id)),
  };
}

export function stampDiaryTimer(settings: DiaryEntryTimerSettings, ids: string[], now: number): DiaryEntryTimerSettings {
  const stamp = new Date(now).toISOString();
  return {
    ...settings,
    lastRunAtByCharacter: { ...settings.lastRunAtByCharacter, ...Object.fromEntries(ids.map(id => [id, stamp])) },
  };
}

/** 這次變更會不會增加模型呼叫：開啟、加角色、縮短間隔 */
export function addsDiaryTimerCalls(prev: DiaryEntryTimerSettings, patch: DiaryTimerPatch, allIds: string[]): boolean {
  const next = { ...prev, ...patch };
  if (!next.enabled) return false;
  if (!prev.enabled || next.intervalHours < prev.intervalHours) return true;
  const before = resolveDiaryTimerIds(prev, allIds);
  return resolveDiaryTimerIds(next, allIds).some(id => !before.includes(id));
}

/** 套用變更：新加入的、或因為改間隔才變成該寫的，都從現在起算，不會一按就寫；其他人照原本排程 */
export function applyDiaryTimerPatch(prev: DiaryEntryTimerSettings, patch: DiaryTimerPatch, allIds: string[], now: number): DiaryEntryTimerSettings {
  const next = { ...prev, ...patch };
  if (!next.enabled) return next;
  const before = prev.enabled ? resolveDiaryTimerIds(prev, allIds) : [];
  return stampDiaryTimer(next, resolveDiaryTimerIds(next, allIds).filter(id =>
    !before.includes(id) || (isOverdue(next, id, now) && !isOverdue(prev, id, now)),
  ), now);
}

/** 「每 24 小時一次、2 位角色，每次呼叫模型 2 次（一天約 2 次）」 */
export function describeDiaryTimerCalls(intervalHours: number, count: number): string {
  const round = (value: number) => Number(value.toFixed(1));
  const total = intervalHours <= 24
    ? `一天約 ${round(24 / intervalHours * count)} 次`
    : `30 天約 ${round(720 / intervalHours * count)} 次`;
  return `每 ${intervalHours} 小時一次、${count} 位角色，每次呼叫模型 ${count} 次（${total}）`;
}
