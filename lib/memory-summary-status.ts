// lib/memory-summary-status.ts
// 記憶整理的「現況」：還有幾則沒整理、上次整理到哪、手動整理一段範圍時會不會推進進度。
// 純函式，給記憶庫頁的「立即整理」卡片與總結管線共用，不呼叫模型、不寫資料。

import { compareTime } from "./time-order";
import { coreOrder } from "./memory-patch";
import { isFromMyNote, type MemoryEntry } from "./memory-types";

/** 手動整理的範圍：接著上次、最近 N 天、全部歷史 */
export type SummarizeRange = "auto" | "all" | number;

const DAY_MS = 86_400_000;

/** 整理一批至少要幾則事件（與總結管線一致） */
export const MIN_SUMMARY_EVENTS = 4;

/** 這個範圍從哪個時間點之後開始讀；undefined＝從最早開始 */
export function rangeAfterTimestamp(range: SummarizeRange, watermark: string | null, now: number = Date.now()): string | undefined {
    if (range === "all") return undefined;
    if (range === "auto") return watermark ?? undefined;
    return new Date(now - range * DAY_MS).toISOString();
}

/**
 * 整理完這段範圍能不能推進「整理進度」。
 * 只有範圍從進度那裡（或更早）接上時才推進；中間跳過的一段若推進了，會永遠沒人整理。
 * 沒有進度時，只有從最早開始讀才算接上。
 */
export function canAdvanceWatermark(afterTimestamp: string | undefined, watermark: string | null): boolean {
    if (afterTimestamp === undefined) return true;
    if (!watermark) return false;
    return compareTime(afterTimestamp, watermark) <= 0;
}

/**
 * 範圍沒從進度接上時，再看中間那段是不是其實沒有沒整理的事件：
 * 進度之後、範圍起點（含）之前一則都沒有，這個範圍就涵蓋了全部沒整理的，可以照常推進進度。
 * entries 是進度之後的事件（已套用記憶來源開關）；多給了進度以前的也會被略過。
 */
export function rangeCoversPending(
    afterTimestamp: string | undefined,
    watermark: string | null,
    entries: Array<{ timestamp: string }>,
): boolean {
    if (canAdvanceWatermark(afterTimestamp, watermark) || afterTimestamp === undefined) return true;
    return !entries.some(entry => (!watermark || compareTime(entry.timestamp, watermark) > 0) && compareTime(entry.timestamp, afterTimestamp) <= 0);
}

/**
 * 整理管線用：這次能不能推進進度。接上了就不用讀時間線；沒接上才讀一次進度之後的事件看中間有沒有缺口。
 */
export function decideWatermarkAdvance(
    afterTimestamp: string | undefined,
    watermark: string | null,
    loadPendingEntries: () => Array<{ timestamp: string }>,
): boolean {
    if (canAdvanceWatermark(afterTimestamp, watermark)) return true;
    return rangeCoversPending(afterTimestamp, watermark, loadPendingEntries());
}

/** 進度只往後推，不會因為整理了比較舊的一段而倒退 */
export function laterTimestamp(current: string | null, next: string): string {
    return current && compareTime(current, next) > 0 ? current : next;
}

export type SummaryStatus = {
    /** 進度之後、還沒整理的事件數（已套用記憶來源開關） */
    pending: number;
    /** 最早一則沒整理的時間 */
    oldestPending?: string;
    /** 上次整理到的時間 */
    watermark: string | null;
    /** 各範圍選項會讀到幾則 */
    rangeCounts: Record<string, number>;
    /** 各範圍整理完會不會推進進度（涵蓋了全部沒整理的才會） */
    rangeKeepsProgress: Record<string, boolean>;
};

/** 依時間線算出現況；entries 應已套用記憶來源開關 */
export function buildSummaryStatus(
    entries: Array<{ timestamp: string }>,
    watermark: string | null,
    ranges: SummarizeRange[],
    now: number = Date.now(),
): SummaryStatus {
    const pendingEntries = watermark ? entries.filter(entry => compareTime(entry.timestamp, watermark) > 0) : entries;
    let oldestPending: string | undefined;
    for (const entry of pendingEntries) {
        if (!oldestPending || compareTime(entry.timestamp, oldestPending) < 0) oldestPending = entry.timestamp;
    }
    const rangeCounts: Record<string, number> = {};
    const rangeKeepsProgress: Record<string, boolean> = {};
    for (const range of ranges) {
        const after = rangeAfterTimestamp(range, watermark, now);
        rangeCounts[String(range)] = after ? entries.filter(entry => compareTime(entry.timestamp, after) > 0).length : entries.length;
        rangeKeepsProgress[String(range)] = rangeCoversPending(after, watermark, pendingEntries);
    }
    return { pending: pendingEntries.length, oldestPending, watermark, rangeCounts, rangeKeepsProgress };
}

/** 核心記憶：上次提煉之後新增、或改過內容的長期記憶有幾條（跟真正提煉時同一個算法） */
export function countPendingForCore(longTerm: ReadonlyArray<Pick<MemoryEntry, "createdAt"> & Partial<MemoryEntry>>, lastCoreAt: string | null): number {
    return longTerm.filter(entry => !isFromMyNote(entry) && (!lastCoreAt || coreOrder(entry as MemoryEntry) > lastCoreAt)).length;
}

/** 一批最多幾則、最多約幾個字；兩個上限先到先切 */
export const SUMMARY_CHUNK_MAX_EVENTS = 150;
export const SUMMARY_CHUNK_MAX_CHARS = 24_000;

/**
 * 把待整理的事件切成幾批。除了則數，也看字數：線下長篇一則就上千字，
 * 只按則數切會把十幾萬字塞進一次請求，模型讀不完或輸出被截斷，整理就一直失敗。
 * 單則超過字數上限時自己一批（不裁切）；最後一批不足 4 則、字數也併得下時併進前一批（則數可略超）。
 */
export function chunkSummaryEvents<T extends { content: string; timestamp?: string }>(
    entries: T[],
    maxEvents: number = SUMMARY_CHUNK_MAX_EVENTS,
    maxChars: number = SUMMARY_CHUNK_MAX_CHARS,
): T[][] {
    const chunks: T[][] = [];
    let current: T[] = [];
    let chars = 0;
    for (const entry of entries) {
        const size = entry.content.length;
        // 同一時間的幾則不拆成兩批：進度只記時間，後半批失敗時會被當成整理過了
        const sameMoment = Boolean(entry.timestamp) && current[current.length - 1]?.timestamp === entry.timestamp && current.length < maxEvents * 2 && chars + size <= maxChars;
        if (current.length > 0 && !sameMoment && (current.length >= maxEvents || chars + size > maxChars)) {
            chunks.push(current);
            current = [];
            chars = 0;
        }
        current.push(entry);
        chars += size;
    }
    if (current.length) chunks.push(current);
    if (chunks.length > 1) {
        const last = chunks[chunks.length - 1];
        const prev = chunks[chunks.length - 2];
        const prevChars = prev.reduce((sum, entry) => sum + entry.content.length, 0);
        const lastChars = last.reduce((sum, entry) => sum + entry.content.length, 0);
        if (last.length < MIN_SUMMARY_EVENTS && prev.length + last.length <= maxEvents + MIN_SUMMARY_EVENTS && prevChars + lastChars <= maxChars) {
            prev.push(...last);
            chunks.pop();
        }
    }
    return chunks;
}

/** 從聊天挑的起訖：開頭那則（含）到結尾那則（含）；點的順序反了也照時間排好 */
export type PickedRange = { since: string; until: string };

/** 兩則的時間 → 整理用的範圍。since 是開頭那則再早 1 毫秒（管線只讀「晚於 since」的） */
export function pickedRangeBounds(a: string, b: string): PickedRange | null {
    const at = Date.parse(a);
    const bt = Date.parse(b);
    if (!Number.isFinite(at) || !Number.isFinite(bt)) return null;
    const [start, end] = at <= bt ? [a, b] : [b, a];
    return { since: new Date(Date.parse(start) - 1).toISOString(), until: end };
}

/** 範圍裡有幾則（與整理管線同一個規則：晚於 since、不晚於 until） */
export function countInPickedRange(entries: Array<{ timestamp: string }>, range: PickedRange): number {
    const since = Date.parse(range.since);
    const until = Date.parse(range.until);
    return entries.filter(entry => {
        const t = Date.parse(entry.timestamp);
        return t > since && t <= until;
    }).length;
}
