// lib/memory-text-merge-runner.ts
// 分開一筆文字合併的實際讀寫（規則見 memory-text-dedupe.ts）。角色正在整理記憶時不動。

import { loadMemoryConfig, loadMemoryEntries, saveMemoryBatch } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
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
        // 有設向量就補算一次，分開的那條才想得起來；算不出來先不帶，照關鍵字
        const config = loadMemoryConfig();
        const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
            try { revived.embedding = (await generateEmbedding(revived.content, embeddingApiConfig, { timeoutMs: 15000 })) ?? undefined; } catch { /* 先不帶 */ }
        }
        if (!(await saveMemoryBatch(restoredTarget ? [revived, restoredTarget] : [revived]))) return { success: false };
        await removeTextMergeRecord(characterId, record.id);
        return { success: true, restoredTarget: Boolean(restoredTarget) };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}
