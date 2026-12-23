// lib/memory-date-edit.ts
// 記憶庫裡手動改一條長期記憶的日期。
// 日期寫進 metadata.timeSpan（只寫日期，「YYYY-MM-DD ~ YYYY-MM-DD」），想起時的日期標籤、
// 日期查詢與事件盒的起訖都讀這個欄位；第一次改時把原本的時間記在 dateEditedFrom。
// 純函式，不寫資料。

import type { MemoryEntry } from "./memory-types";
import { eventAtForDateKey } from "./memory-event-time";
import { memoryTimeRange } from "./memory-recall-query";
import { boxMemberIds, boxTimeSpan, isBox } from "./memory-boxes";
import { zonedDateKey } from "./memory-time-anchor";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(value: string): boolean {
    if (!DATE_KEY.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** 這條記憶現在記的是哪一天（記下那段時間的結束日；只寫日期的照原樣，其他照角色時區換算） */
export function memoryDateKey(entry: MemoryEntry, timeZone: string): string {
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    const end = span.split("~").map(part => part.trim()).filter(Boolean).pop() ?? "";
    if (isDateKey(end)) return end;
    const range = memoryTimeRange(entry);
    return range ? zonedDateKey(new Date(range.end).toISOString(), timeZone) : "";
}

/** 改成指定那一天；日期不對或沒變就原樣回傳 */
export function withMemoryDate(entry: MemoryEntry, dateKey: string, timeZone: string, nowIso: string): MemoryEntry {
    if (!isDateKey(dateKey) || isBox(entry) || memoryDateKey(entry, timeZone) === dateKey) return entry;
    const previous = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : entry.createdAt;
    return {
        ...entry,
        updatedAt: nowIso,
        metadata: {
            ...(entry.metadata ?? {}),
            timeSpan: `${dateKey} ~ ${dateKey}`,
            // 多新、衰減、時間連結跟著改過的日期走
            ...(eventAtForDateKey(dateKey) ? { eventAt: eventAtForDateKey(dateKey)! } : {}),
            dateEditedFrom: entry.metadata?.dateEditedFrom ?? previous,
            dateEditedAt: nowIso,
        },
    };
}

/**
 * 盒裡的記憶改了日期：照盒裡現在的成員重算盒的起訖。
 * members 傳盒裡所有成員（已換成改過的那條）；起訖沒變就回傳 null，不用寫。
 */
export function refreshBoxTimeSpan(box: MemoryEntry, members: MemoryEntry[]): MemoryEntry | null {
    if (!isBox(box)) return null;
    const ids = new Set(boxMemberIds(box));
    const span = boxTimeSpan(members.filter(member => ids.has(member.id)));
    if (!span || span === box.metadata?.timeSpan) return null;
    return { ...box, metadata: { ...(box.metadata ?? {}), timeSpan: span } };
}

/** 事件盒裡的記憶照事情發生的時間排（沒記時間的用建立時間） */
export function compareByMemoryTime(a: MemoryEntry, b: MemoryEntry): number {
    const at = memoryTimeRange(a)?.start ?? 0;
    const bt = memoryTimeRange(b)?.start ?? 0;
    return at - bt || a.createdAt.localeCompare(b.createdAt);
}

/** 記憶的日期寫成 M/D 或 M/D–M/D（只寫日期的不換時區，其他照本機時間） */
export function memoryShortDateRange(entry: MemoryEntry): string {
    const format = (text: string) => {
        if (isDateKey(text)) {
            const [, m, d] = text.split("-").map(Number);
            return `${m}/${d}`;
        }
        const date = new Date(text);
        return Number.isNaN(date.getTime()) ? "" : `${date.getMonth() + 1}/${date.getDate()}`;
    };
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    if (span.trim()) {
        const [from, to] = span.split("~").map(part => part.trim());
        const start = format(from);
        const end = to ? format(to) : start;
        if (start) return start === end || !end ? start : `${start}–${end}`;
    }
    return format(entry.createdAt);
}
