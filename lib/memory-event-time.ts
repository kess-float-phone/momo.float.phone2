// lib/memory-event-time.ts
// 記憶「事情發生的時間」：總結時模型替每條寫的日期、手動改過的日期、匯入帶的日期，記在 metadata.eventAt。
// 多新、衰減晉升、時間連結、給總結模型看的舊記憶日期都讀這裡。
// 沒有 eventAt 的舊記憶照原本方式（createdAt），不重算、不改資料。

import type { MemoryEntry } from "./memory-types";

const DAY_MS = 86_400_000;

/** 這條記憶算「何時發生」的時間戳：有 eventAt 用 eventAt，否則 createdAt。 */
export function memoryEventTime(entry: Pick<MemoryEntry, "createdAt" | "metadata">): number {
    const at = typeof entry.metadata?.eventAt === "string" ? Date.parse(entry.metadata.eventAt) : NaN;
    if (Number.isFinite(at)) return at;
    const created = Date.parse(entry.createdAt);
    return Number.isFinite(created) ? created : 0;
}

export function memoryEventIso(entry: Pick<MemoryEntry, "createdAt" | "metadata">): string {
    const at = memoryEventTime(entry);
    return at ? new Date(at).toISOString() : entry.createdAt;
}

/** 本機時區的 YYYY-MM-DD */
export function localDateKey(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 日期（YYYY-MM-DD）那天在本機時區的起訖 */
function localDayBounds(dateKey: string): { start: number; end: number } | null {
    const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    if (!Number.isFinite(start) || localDateKey(start) !== dateKey) return null;
    return { start, end: start + DAY_MS - 1 };
}

/** 手動改成某一天：當天中午（本機時區） */
export function eventAtForDateKey(dateKey: string): string | null {
    const day = localDayBounds(dateKey);
    return day ? new Date(day.start + DAY_MS / 2).toISOString() : null;
}

/**
 * 總結模型寫的日期 → 這條的時間範圍與發生時間。
 * 只收這批事件起訖前後一天內的日期（防模型亂填）；落在那天裡有事件的部分取交集。
 */
export function resolveItemDate(date: string | undefined, earliest: string, latest: string): { timeSpan: string; eventAt: string } | null {
    if (!date) return null;
    const day = localDayBounds(date.trim());
    const a = Date.parse(earliest);
    const b = Date.parse(latest);
    if (!day || !Number.isFinite(a) || !Number.isFinite(b)) return null;
    if (day.end < a - DAY_MS || day.start > b + DAY_MS) return null;
    const start = Math.max(day.start, a);
    const end = Math.min(day.end, b);
    if (start <= end) {
        return { timeSpan: `${new Date(start).toISOString()} ~ ${new Date(end).toISOString()}`, eventAt: new Date(end).toISOString() };
    }
    // 那天沒有事件（前後一天的容錯）：記成那天
    const noon = new Date(day.start + DAY_MS / 2).toISOString();
    return { timeSpan: `${date.trim()} ~ ${date.trim()}`, eventAt: noon };
}
