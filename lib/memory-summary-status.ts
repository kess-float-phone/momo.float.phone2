// lib/memory-summary-status.ts
// 記憶整理的「現況」：還有幾則沒整理、上次整理到哪、手動整理一段範圍時會不會推進進度。
// 純函式，給記憶庫頁的「立即整理」卡片與總結管線共用，不呼叫模型、不寫資料。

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
    return afterTimestamp <= watermark;
}

/** 進度只往後推，不會因為整理了比較舊的一段而倒退 */
export function laterTimestamp(current: string | null, next: string): string {
    return current && current > next ? current : next;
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
};

/** 依時間線算出現況；entries 應已套用記憶來源開關 */
export function buildSummaryStatus(
    entries: Array<{ timestamp: string }>,
    watermark: string | null,
    ranges: SummarizeRange[],
    now: number = Date.now(),
): SummaryStatus {
    const pendingEntries = watermark ? entries.filter(entry => entry.timestamp > watermark) : entries;
    let oldestPending: string | undefined;
    for (const entry of pendingEntries) {
        if (!oldestPending || entry.timestamp < oldestPending) oldestPending = entry.timestamp;
    }
    const rangeCounts: Record<string, number> = {};
    for (const range of ranges) {
        const after = rangeAfterTimestamp(range, watermark, now);
        rangeCounts[String(range)] = after ? entries.filter(entry => entry.timestamp > after).length : entries.length;
    }
    return { pending: pendingEntries.length, oldestPending, watermark, rangeCounts };
}

/** 核心記憶：上次提煉之後新增了幾條長期記憶 */
export function countPendingForCore(longTerm: Array<{ createdAt: string }>, lastCoreAt: string | null): number {
    return lastCoreAt ? longTerm.filter(entry => entry.createdAt > lastCoreAt).length : longTerm.length;
}

/** 一批最多幾則、最多約幾個字；兩個上限先到先切 */
export const SUMMARY_CHUNK_MAX_EVENTS = 150;
export const SUMMARY_CHUNK_MAX_CHARS = 24_000;

/**
 * 把待整理的事件切成幾批。除了則數，也看字數：線下長篇一則就上千字，
 * 只按則數切會把十幾萬字塞進一次請求，模型讀不完或輸出被截斷，整理就一直失敗。
 * 單則超過字數上限時自己一批（不裁切）；最後一批不足 4 則、字數也併得下時併進前一批（則數可略超）。
 */
export function chunkSummaryEvents<T extends { content: string }>(
    entries: T[],
    maxEvents: number = SUMMARY_CHUNK_MAX_EVENTS,
    maxChars: number = SUMMARY_CHUNK_MAX_CHARS,
): T[][] {
    const chunks: T[][] = [];
    let current: T[] = [];
    let chars = 0;
    for (const entry of entries) {
        const size = entry.content.length;
        if (current.length > 0 && (current.length >= maxEvents || chars + size > maxChars)) {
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
