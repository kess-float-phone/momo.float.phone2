// lib/memory-text-merge-runner.ts
// 分開一筆文字合併的實際讀寫（規則見 memory-text-dedupe.ts）。角色正在整理記憶時不動。

import { loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { loadTextMergeRecords, planTextMergeUndo, removeTextMergeRecord } from "./memory-text-dedupe";

export type TextMergeUndoResult = { success: boolean; busy?: boolean; restoredTarget?: boolean };

export async function undoTextMerge(characterId: string, recordId: string): Promise<TextMergeUndoResult> {
    if (isMemoryBusy(characterId)) return { success: false, busy: true };
    markMemoryBusy(characterId);
    try {
        const record = loadTextMergeRecords(characterId).find(item => item.id === recordId);
        if (!record) return { success: false };
        const current = (await loadMemoryEntries(characterId)).find(entry => entry.id === record.targetId);
        const { revived, restoredTarget } = planTextMergeUndo(record, current, characterId, Date.now());
        if (!(await saveMemoryEntry(revived))) return { success: false };
        if (restoredTarget) await saveMemoryEntry(restoredTarget);
        await removeTextMergeRecord(characterId, record.id);
        return { success: true, restoredTarget: Boolean(restoredTarget) };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}
