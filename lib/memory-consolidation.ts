// lib/memory-consolidation.ts
// 整理房間（短期 → 長期），每次長期總結、認知消化後跑一次，背景也每小時跑一次（見 memory-maintenance），不用模型：
// - 近況裡夠重要、放過一天或常被想起的，搬進「心裡」（規則見 memory-rooms）
// - 近況超過上限，最淡的沉下去（不刪，只是很少被想起）
// - 盼著超過 7 天還沒結果的，成為「一直惦記」（只算真的放進盼著的；舊的約定記憶不自動變惦記）
// 只改 metadata（房間、從哪搬來、搬的時間、狀態），內容與向量不動；記憶庫看得到每條在哪個房間。

import type { MemoryEntry } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntriesByType } from "./memory-storage";
import { memorySnapshot as snapshotOf, saveIfUnchanged } from "./memory-patch";
import { loadRecallStats } from "./memory-dynamics";
import { isMemoryBusy } from "./memory-busy";
import { ANCHOR_VERSION, HOPE_ANCHOR_DAYS, RECENT_ROOM_CAP, applyRoomMove, hopeStateOf, isInferredRoom, planRoomConsolidation, roomOf } from "./memory-rooms";

const DAY_MS = 86_400_000;

export type ConsolidationResult = { moved: number; dormant: number; anchored: number };

/** 舊版誤設成惦記的約定記憶：判斷與讀取時的處理在 memory-rooms（只在讀取時當成心裡，不寫回）。 */
export { isMisanchoredLegacyPromise } from "./memory-rooms";

/** 算出要改的記憶（純函式，方便檢查）。 */
export function planConsolidation(
    entries: MemoryEntry[],
    recall: Record<string, { days: number; last: number }>,
    now: number,
    recentCap?: number,
): { updates: MemoryEntry[]; result: ConsolidationResult } {
    const iso = new Date(now).toISOString();
    const updates = new Map<string, MemoryEntry>();
    const longTerm = entries.filter(entry => entry.type === "long_term");
    const { moves, dormant } = planRoomConsolidation(
        longTerm,
        id => recall[id]?.last,
        now,
        recentCap,
    );
    const byId = new Map(longTerm.map(entry => [entry.id, entry]));
    for (const move of moves) {
        const entry = byId.get(move.id);
        if (!entry) continue;
        const moved = applyRoomMove(entry, move.to, now);
        // 搬進心裡就醒過來
        if (moved.metadata?.dormant) {
            const metadata = { ...moved.metadata };
            delete metadata.dormant;
            updates.set(entry.id, { ...moved, metadata });
        } else {
            updates.set(entry.id, moved);
        }
    }
    for (const id of dormant) {
        const entry = updates.get(id) ?? byId.get(id);
        if (!entry) continue;
        updates.set(id, { ...entry, metadata: { ...(entry.metadata ?? {}), dormant: true, dormantAt: iso } });
    }
    let anchored = 0;
    for (const entry of longTerm) {
        // 只有真的放進盼著的（有存房間）才會變成惦記；舊的約定記憶房間是推出來的，不自動變惦記
        if (isInferredRoom(entry) || roomOf(entry, now) !== "hopes" || hopeStateOf(entry) !== "active") continue;
        // 建立時間壞掉的確認不了滿七天，不變
        if (!(now - Date.parse(entry.createdAt) >= HOPE_ANCHOR_DAYS * DAY_MS)) continue;
        const base = updates.get(entry.id) ?? entry;
        updates.set(entry.id, {
            ...base,
            metadata: { ...(base.metadata ?? {}), room: "hopes", hopeState: "anchor", hopeAnchoredAt: iso, anchorV: ANCHOR_VERSION },
        });
        anchored++;
    }
    return { updates: [...updates.values()], result: { moved: moves.length, dormant: dormant.length, anchored } };
}

/** 只留下讀出來之後沒被刪、沒被改過的更新（純函式）。 */
export function filterStaleUpdates(updates: MemoryEntry[], loaded: MemoryEntry[], current: MemoryEntry[]): MemoryEntry[] {
    const before = new Map(loaded.map(entry => [entry.id, snapshotOf(entry)]));
    const now = new Map(current.map(entry => [entry.id, snapshotOf(entry)]));
    return updates.filter(entry => {
        const was = before.get(entry.id);
        return was !== undefined && now.get(entry.id) === was;
    });
}

/**
 * 整理一個角色的房間。失敗不影響其他流程。
 * background：背景排程呼叫時，寫入前再確認一次沒在總結或消化，並重讀一次記憶，
 * 讀出來之後被刪掉或改過的就不寫，免得用舊資料蓋掉剛做的修改。
 */
export async function consolidateRooms(characterId: string, entries?: MemoryEntry[], options?: { background?: boolean }): Promise<ConsolidationResult> {
    const list = entries ?? await loadMemoryEntriesByType(characterId, "long_term");
    const planned = planConsolidation(list, loadRecallStats(characterId), Date.now(), Math.min(RECENT_ROOM_CAP, loadMemoryConfig().maxLongTermEntries || RECENT_ROOM_CAP));
    let updates = planned.updates;
    if (options?.background && updates.length > 0) {
        if (isMemoryBusy(characterId)) return { moved: 0, dormant: 0, anchored: 0 };
        updates = filterStaleUpdates(updates, list, await loadMemoryEntriesByType(characterId, "long_term"));
        if (isMemoryBusy(characterId)) return { moved: 0, dormant: 0, anchored: 0 };
    }
    const iso = new Date().toISOString();
    const loaded = new Map(list.map(entry => [entry.id, entry]));
    // 只算真的寫進去的：等的時候被刪掉或改過的沒有搬
    const result: ConsolidationResult = { moved: 0, dormant: 0, anchored: 0 };
    for (const entry of updates) {
        const before = loaded.get(entry.id)!;
        if (!(await saveIfUnchanged({ ...entry, updatedAt: entry.updatedAt ?? iso }, before))) continue;
        const changed = (key: string) => entry.metadata?.[key] !== before.metadata?.[key];
        if (changed("roomMovedAt")) result.moved++;
        if (changed("dormantAt")) result.dormant++;
        if (changed("hopeAnchoredAt")) result.anchored++;
    }
    return result;
}
