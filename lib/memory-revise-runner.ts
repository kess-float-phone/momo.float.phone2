// lib/memory-revise-runner.ts — 復原一筆「跟著訊息改過」的記憶（規則見 memory-revise.ts）。角色正在整理記憶時不動。
import { loadMemoryConfig, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { loadReviseRecords, planReviseUndo, removeReviseRecord } from "./memory-revise";

export async function undoRevision(characterId: string, recordId: string): Promise<{ success: boolean; busy?: boolean; error?: string }> {
    if (isMemoryBusy(characterId)) return { success: false, busy: true };
    markMemoryBusy(characterId);
    try {
        const record = loadReviseRecords(characterId).find(item => item.id === recordId);
        if (!record) return { success: false };
        const current = (await loadMemoryEntries(characterId, { strict: true })).find(entry => entry.id === record.entry.id);
        const next = planReviseUndo(record, current, new Date().toISOString());
        if (!next) return { success: false, error: "這條之後又改過或刪掉了，沒有動它" };
        // 有設向量就補算一次；算不出來先不帶，照關鍵字想起
        const config = loadMemoryConfig();
        const apiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        if (apiConfig && resolveEmbeddingModel(apiConfig)) {
            try { next.embedding = (await generateEmbedding(next.content, apiConfig, { timeoutMs: 15000 })) ?? undefined; } catch { /* 先不帶 */ }
        }
        if (!(await saveMemoryEntry(next))) return { success: false };
        await removeReviseRecord(characterId, record.id);
        return { success: true };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}
