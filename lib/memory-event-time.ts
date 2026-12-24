// lib/memory-event-time.ts
// 記憶「事情發生的時間」：總結時模型替每條寫的日期、手動改過的日期、匯入帶的日期，記在 metadata.eventAt。
// 多新、衰減晉升、時間連結、給總結模型看的舊記憶日期都讀這裡。
// 沒有 eventAt 的舊記憶照原本方式（createdAt），不重算、不改資料。

import type { MemoryEntry } from "./memory-types";
import { zonedDateKey } from "./memory-time-anchor";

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

/** 這件事是哪一天（YYYY-MM-DD，照指定時區）。只記了日期的（搬家來的、手動改過的）就是那一天，不換時區，免得出國時差一天。 */
export function memoryEventDateKey(entry: Pick<MemoryEntry, "createdAt" | "metadata">, timeZone: string): string {
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    const end = span.split("~").pop()!.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(end) ? end : zonedDateKey(memoryEventIso(entry), timeZone);
}

/** 同樣的經歷隔這麼多天以上再發生，算另一次 */
export const RECUR_AFTER_DAYS = 3;
/** 說的是習慣、常態，不是某一次 */
const HABIT = /每[天日週周月年晚早次]|每個|平常|平時|習慣|總是|常常|經常|一直|固定|都會/;

/**
 * 同一句話但不是同一次：兩條都是經歷（或心情）、不是在講習慣，發生的日子隔 3 天以上。
 * 喜好、約定、關係、日常事實不算，照舊合併。
 */
export function isAnotherTime(
    item: { content: string; category?: string },
    itemDay: string,
    existing: Pick<MemoryEntry, "createdAt" | "metadata" | "content" | "category">,
    timeZone: string,
): boolean {
    const event = (category: string | undefined) => category === "experience" || category === "emotion";
    if (!event(item.category) || (existing.category && !event(existing.category)) || HABIT.test(item.content)) return false;
    const gap = (Date.parse(itemDay) - Date.parse(memoryEventDateKey(existing, timeZone))) / DAY_MS;
    return Number.isFinite(gap) && Math.abs(gap) >= RECUR_AFTER_DAYS;
}

/** 本機時區的 YYYY-MM-DD */
export function localDateKey(ms: number): string {
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 這個時區在那一刻比 UTC 快多少毫秒 */
function zoneOffset(at: number, timeZone: string): number {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(at)).map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(at / 1000) * 1000;
}

/** 日期（YYYY-MM-DD）那天的起訖；沒給時區就照本機 */
function localDayBounds(dateKey: string, timeZone?: string): { start: number; end: number } | null {
    const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    if (timeZone) {
        try {
            const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
            let start = wall - zoneOffset(wall, timeZone);
            start = wall - zoneOffset(start, timeZone);
            if (zonedDateKey(new Date(start).toISOString(), timeZone) !== dateKey) return null;
            // 日光節約換日那天只有 23 或 25 小時：結束要算到隔天零點，不能直接加 24 小時
            const nextWall = wall + DAY_MS;
            let next = nextWall - zoneOffset(nextWall, timeZone);
            next = nextWall - zoneOffset(next, timeZone);
            return { start, end: next - 1 };
        } catch { /* 時區壞掉：照本機 */ }
    }
    const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    if (!Number.isFinite(start) || localDateKey(start) !== dateKey) return null;
    return { start, end: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1).getTime() - 1 };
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
export function resolveItemDate(date: string | undefined, earliest: string, latest: string, timeZone?: string): { timeSpan: string; eventAt: string } | null {
    if (!date) return null;
    const day = localDayBounds(date.trim(), timeZone);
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
