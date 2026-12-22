// lib/memory-consolidation.ts
// 整理房間（短期 → 長期），每次長期總結、認知消化後跑一次，背景也每小時跑一次（見 memory-maintenance），不用模型：
// - 近況裡夠重要、放過一天或常被想起的，搬進「心裡」（規則見 memory-rooms）
// - 近況超過上限，最淡的沉下去（不刪，只是很少被想起）
// - 盼著超過 7 天還沒結果的，成為「一直惦記」（只算真的放進盼著的；舊的約定記憶不自動變惦記）
// 只改 metadata（房間、從哪搬來、搬的時間、狀態），內容與向量不動；記憶庫看得到每條在哪個房間。

import type { MemoryEntry } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { loadRecallStats } from "./memory-dynamics";
import { HOPE_ANCHOR_DAYS, RECENT_ROOM_CAP, applyRoomMove, hopeStateOf, isInferredRoom, planRoomConsolidation, roomOf } from "./memory-rooms";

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
        id => recall[id]?.days ?? 0,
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
        if (now - Date.parse(entry.createdAt) < HOPE_ANCHOR_DAYS * DAY_MS) continue;
        const base = updates.get(entry.id) ?? entry;
        updates.set(entry.id, {
            ...base,
            metadata: { ...(base.metadata ?? {}), room: "hopes", hopeState: "anchor", hopeAnchoredAt: iso },
        });
        anchored++;
    }
    return { updates: [...updates.values()], result: { moved: moves.length, dormant: dormant.length, anchored } };
}

/** 整理一個角色的房間。失敗不影響其他流程。 */
export async function consolidateRooms(characterId: string, entries?: MemoryEntry[]): Promise<ConsolidationResult> {
    const list = entries ?? await loadMemoryEntriesByType(characterId, "long_term");
    const { updates, result } = planConsolidation(list, loadRecallStats(characterId), Date.now(), Math.min(RECENT_ROOM_CAP, loadMemoryConfig().maxLongTermEntries || RECENT_ROOM_CAP));
    const iso = new Date().toISOString();
    for (const entry of updates) {
        await saveMemoryEntry({ ...entry, updatedAt: entry.updatedAt ?? iso });
    }
    return result;
}
