// lib/memory-link-backfill.ts
// 補建舊記憶的連結：連結功能上線前記下的記憶沒有時間／心情／人事連結，閒下來時一小批一小批補上。
// - 只讀記憶、只寫連結（各角色自己的連結 key），記憶的內容與欄位一個都不改
// - 不呼叫模型、不算向量；每批 40 條，用瀏覽器空閒時間跑，不擋聊天
// - 進度跟連結存在一起：還原沒有進度的備份、或清掉進度，就從頭再補（取較強的合併，不會重複）

import type { MemoryEntry } from "./memory-types";
import { addLinks, buildAutoLinks, loadLinkBackfillCursor, type LinkBackfillCursor, type LinkMap } from "./memory-links";

/** 補建規則的版本：連結規則改了就加一，舊的進度作廢、從頭重補 */
export const LINK_BACKFILL_VERSION = 1;
export const LINK_BACKFILL_BATCH = 40;
/** 一次空閒最多跑幾批 */
const MAX_BATCHES_PER_IDLE = 5;
/** 同一個角色兩次補建至少隔多久 */
const MIN_INTERVAL_MS = 15_000;

function sortKey(entry: MemoryEntry): string {
    return `${entry.createdAt}|${entry.id}`;
}

export type LinkBackfillStep = { added: LinkMap; cursor: LinkBackfillCursor; processed: number; done: boolean };

/**
 * 純函式：照（建立時間, id）排序，取進度之後的下一批，跟全部長期記憶建連結。
 * 回傳要加的連結與新的進度；已經補完（進度之後沒有記憶）時 processed 為 0、done 為 true。
 */
export function planLinkBackfill(
    entries: readonly MemoryEntry[],
    cursor: LinkBackfillCursor | undefined,
    batchSize: number = LINK_BACKFILL_BATCH,
): LinkBackfillStep {
    const after = cursor && cursor.ver === LINK_BACKFILL_VERSION ? cursor.after : "";
    const pool = entries.filter(entry => entry.type === "long_term" && entry.content.trim());
    const pending = pool.filter(entry => sortKey(entry) > after).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    if (pending.length === 0) {
        return { added: {}, cursor: { ver: LINK_BACKFILL_VERSION, after }, processed: 0, done: true };
    }
    const batch = pending.slice(0, Math.max(1, batchSize));
    const batchIds = new Set(batch.map(entry => entry.id));
    const added = buildAutoLinks(batch, pool.filter(entry => !batchIds.has(entry.id)));
    return {
        added,
        cursor: { ver: LINK_BACKFILL_VERSION, after: sortKey(batch[batch.length - 1]) },
        processed: batch.length,
        done: pending.length <= batch.length,
    };
}

/** 這個角色還有沒有要補的（便宜：只比字串）。 */
export function needsLinkBackfill(entries: readonly MemoryEntry[], cursor: LinkBackfillCursor | undefined): boolean {
    const after = cursor && cursor.ver === LINK_BACKFILL_VERSION ? cursor.after : "";
    return entries.some(entry => entry.type === "long_term" && entry.content.trim() && sortKey(entry) > after);
}

type IdleDeadline = { timeRemaining: () => number };
type IdleScheduler = (run: (deadline?: IdleDeadline) => void) => void;

function defaultScheduler(): IdleScheduler {
    const w = globalThis as unknown as { requestIdleCallback?: (cb: (d: IdleDeadline) => void, opts?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === "function") return run => { w.requestIdleCallback!(deadline => run(deadline), { timeout: 10_000 }); };
    return run => { setTimeout(() => run(), 1500); };
}

const running = new Set<string>();
const lastRun = new Map<string, number>();

/**
 * 想起記憶之後順便排一次補建（用這次已經讀出來的記憶，不再多讀資料庫）。
 * 沒有要補的、正在補、或剛補過，就什麼都不做。
 */
export function scheduleLinkBackfill(
    characterId: string,
    entries: readonly MemoryEntry[],
    options: { scheduler?: IdleScheduler; now?: number } = {},
): boolean {
    if (typeof window === "undefined" || running.has(characterId)) return false;
    const now = options.now ?? Date.now();
    if (now - (lastRun.get(characterId) ?? 0) < MIN_INTERVAL_MS) return false;
    // 檢查本身也節流：補完之後，每次送出不必再掃一遍
    lastRun.set(characterId, now);
    if (!needsLinkBackfill(entries, loadLinkBackfillCursor(characterId))) return false;
    running.add(characterId);
    const snapshot = entries.slice();
    (options.scheduler ?? defaultScheduler())(deadline => {
        try {
            for (let i = 0; i < MAX_BATCHES_PER_IDLE; i++) {
                const step = planLinkBackfill(snapshot, loadLinkBackfillCursor(characterId));
                if (step.processed === 0) break;
                addLinks(characterId, step.added, undefined, step.cursor);
                if (step.done || (deadline && deadline.timeRemaining() < 8)) break;
            }
        } catch {
            // 補不了就下次再補，不影響聊天
        } finally {
            running.delete(characterId);
        }
    });
    return true;
}
