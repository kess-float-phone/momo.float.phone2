// lib/memory-link-backfill.ts
// 補建舊記憶的連結：連結功能上線前記下的記憶沒有時間／心情／人事連結，閒下來時一小批一小批補上。
// - 只讀記憶、只寫連結（各角色自己的連結 key），記憶的內容與欄位一個都不改
// - 不呼叫模型、不算向量；每批 40 條，用瀏覽器空閒時間跑、畫面在背景時不跑，不擋聊天
// - 跑之前重讀一次記憶（拿到當下還在的記憶，順便清掉連到已刪記憶的連結）；還原備份後正在跑的會放棄
// - 進度跟連結存在一起：還原沒有進度的備份、或清掉進度，就從頭再補（取較強的合併，不會重複）

import type { MemoryEntry } from "./memory-types";
import { memoryEventIso } from "./memory-event-time";
import { addLinks, linkGeneration, linksFor, loadLinkBackfillCursor, prepareLinkIndex, type LinkBackfillCursor, type LinkIndex, type LinkMap } from "./memory-links";

/** 補建規則的版本：連結規則改了就加一，舊的進度作廢、從頭重補 */
export const LINK_BACKFILL_VERSION = 2;
export const LINK_BACKFILL_BATCH = 40;
/** 一次空閒最多跑幾批 */
const MAX_BATCHES_PER_IDLE = 5;
/** 每批至少要剩這麼多毫秒的空閒才跑 */
const MIN_IDLE_MS = 8;
/** 同一個角色兩次補建至少隔多久 */
const MIN_INTERVAL_MS = 15_000;

function sortKey(entry: MemoryEntry): string {
    return `${memoryEventIso(entry)}|${entry.id}`;
}

/** 排序和比進度都用同一種比法（逐字碼比較），不受語系影響。 */
function compareKeys(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function cursorAfter(cursor: LinkBackfillCursor | undefined): string {
    return cursor && cursor.ver === LINK_BACKFILL_VERSION ? cursor.after : "";
}

/** 一次準備好：排好序的記憶與建連結用的索引，好幾批共用，不用每批重排。 */
export type BackfillPrep = { sorted: MemoryEntry[]; keys: string[]; index: LinkIndex };

export function prepareBackfill(entries: readonly MemoryEntry[]): BackfillPrep {
    const pool = entries.filter(entry => entry.type === "long_term" && entry.content.trim());
    const sorted = [...pool].sort((a, b) => compareKeys(sortKey(a), sortKey(b)));
    return { sorted, keys: sorted.map(sortKey), index: prepareLinkIndex(pool) };
}

export type LinkBackfillStep = { added: LinkMap; cursor: LinkBackfillCursor; processed: number; done: boolean };

/**
 * 照（建立時間, id）排序，取進度之後的下一批，跟全部長期記憶建連結。
 * 回傳要加的連結與新的進度；已經補完（進度之後沒有記憶）時 processed 為 0、done 為 true。
 */
export function planLinkBackfill(
    entries: readonly MemoryEntry[],
    cursor: LinkBackfillCursor | undefined,
    batchSize: number = LINK_BACKFILL_BATCH,
    prep: BackfillPrep = prepareBackfill(entries),
): LinkBackfillStep {
    const after = cursorAfter(cursor);
    // 第一條比進度大的位置
    let lo = 0, hi = prep.keys.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (compareKeys(prep.keys[mid], after) <= 0) lo = mid + 1; else hi = mid;
    }
    if (lo >= prep.sorted.length) {
        return { added: {}, cursor: { ver: LINK_BACKFILL_VERSION, after }, processed: 0, done: true };
    }
    const batch = prep.sorted.slice(lo, lo + Math.max(1, batchSize));
    return {
        added: linksFor(batch, prep.index),
        cursor: { ver: LINK_BACKFILL_VERSION, after: sortKey(batch[batch.length - 1]) },
        processed: batch.length,
        done: lo + batch.length >= prep.sorted.length,
    };
}

/** 這個角色還有沒有要補的（便宜：只比字串）。 */
export function needsLinkBackfill(entries: readonly MemoryEntry[], cursor: LinkBackfillCursor | undefined): boolean {
    const after = cursorAfter(cursor);
    return entries.some(entry => entry.type === "long_term" && entry.content.trim() && compareKeys(sortKey(entry), after) > 0);
}

type IdleDeadline = { timeRemaining: () => number };
export type IdleScheduler = (run: (deadline?: IdleDeadline) => void) => void;

export function idleScheduler(): IdleScheduler {
    const w = globalThis as unknown as { requestIdleCallback?: (cb: (d: IdleDeadline) => void, opts?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === "function") return run => { w.requestIdleCallback!(deadline => run(deadline), { timeout: 10_000 }); };
    return run => { setTimeout(() => run(), 1500); };
}

function pageHidden(): boolean {
    const doc = (globalThis as { document?: { hidden?: boolean } }).document;
    return Boolean(doc?.hidden);
}

const running = new Set<string>();
const lastRun = new Map<string, number>();

export type ScheduleOptions = {
    scheduler?: IdleScheduler;
    now?: number;
    /** 跑之前重讀當下的長期記憶；沒給就用傳進來的那份 */
    reload?: () => Promise<readonly MemoryEntry[]>;
    /** 跑完（或放棄）時通知，測試用 */
    onSettled?: () => void;
};

/**
 * 想起記憶之後順便排一次補建。沒有要補的、正在補、剛檢查過、或畫面在背景，就什麼都不做。
 * 回傳有沒有排進去。
 */
export function scheduleLinkBackfill(characterId: string, entries: readonly MemoryEntry[], options: ScheduleOptions = {}): boolean {
    if (typeof window === "undefined" || running.has(characterId) || pageHidden()) return false;
    const now = options.now ?? Date.now();
    if (now - (lastRun.get(characterId) ?? 0) < MIN_INTERVAL_MS) return false;
    // 檢查本身也節流：補完之後，每次送出不必再掃一遍
    lastRun.set(characterId, now);
    if (!needsLinkBackfill(entries, loadLinkBackfillCursor(characterId))) return false;
    running.add(characterId);
    const startedAt = linkGeneration();
    const finish = () => {
        running.delete(characterId);
        options.onSettled?.();
    };
    void (async () => {
        let current: readonly MemoryEntry[];
        try {
            current = options.reload ? await options.reload() : entries.slice();
        } catch {
            finish();
            return;
        }
        if (linkGeneration() !== startedAt) { finish(); return; }
        (options.scheduler ?? idleScheduler())(deadline => {
            try {
                if (pageHidden() || linkGeneration() !== startedAt) return;
                const prep = prepareBackfill(current);
                const alive = new Set(current.map(entry => entry.id));
                for (let i = 0; i < MAX_BATCHES_PER_IDLE; i++) {
                    if (deadline && deadline.timeRemaining() < MIN_IDLE_MS) break;
                    const step = planLinkBackfill(current, loadLinkBackfillCursor(characterId), LINK_BACKFILL_BATCH, prep);
                    if (step.processed === 0 || linkGeneration() !== startedAt) break;
                    addLinks(characterId, step.added, alive, step.cursor);
                    if (step.done) break;
                }
            } catch {
                // 補不了就下次再補，不影響聊天
            } finally {
                finish();
            }
        });
    })();
    return true;
}
