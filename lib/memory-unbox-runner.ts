// lib/memory-unbox-runner.ts
// 拆盒／復原的實際讀寫（規則見 memory-unbox.ts）。先存備份，再改成員、最後才拿掉盒。

import { deleteMemoryEntries, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { legacySimilarityBoxIds, loadUnboxRecords, planRestore, planUnbox, removeUnboxRecord, saveUnboxRecord } from "./memory-unbox";

/** 拆盒。回傳拆了幾盒、幾條記憶回到原本的房間。 */
export async function unboxBoxes(characterId: string, boxIds: string[]): Promise<{ boxes: number; members: number }> {
    const entries = await loadMemoryEntries(characterId);
    const plan = planUnbox(boxIds, entries, Date.now(), () => `unbox_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    if (!plan) return { boxes: 0, members: 0 };
    // 備份寫不進去就不動
    saveUnboxRecord(characterId, plan.record);
    for (const member of plan.memberUpdates) await saveMemoryEntry(member);
    await deleteMemoryEntries(plan.deleteBoxIds);
    return { boxes: plan.deleteBoxIds.length, members: plan.memberUpdates.length };
}

export async function unboxLegacyBoxes(characterId: string): Promise<{ boxes: number; members: number }> {
    const ids = legacySimilarityBoxIds(await loadMemoryEntries(characterId));
    return ids.length ? unboxBoxes(characterId, ids) : { boxes: 0, members: 0 };
}

/** 復原最近一次拆盒。 */
export async function restoreLastUnbox(characterId: string): Promise<{ success: boolean; boxes: number }> {
    const record = loadUnboxRecords(characterId).at(-1);
    if (!record) return { success: false, boxes: 0 };
    const { boxes, memberUpdates } = planRestore(record, await loadMemoryEntries(characterId));
    for (const box of boxes) await saveMemoryEntry(box);
    for (const member of memberUpdates) await saveMemoryEntry(member);
    removeUnboxRecord(characterId, record.id);
    return { success: true, boxes: boxes.length };
}
