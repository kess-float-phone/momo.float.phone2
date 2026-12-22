// lib/memory-import-runner.ts
// 搬家的實際執行：接上 API、向量、記憶資料庫與連結（整理規則見 memory-import.ts）。

import type { ApiConfig } from "./settings-types";
import type { MemoryEntry } from "./memory-types";
import { deleteMemoryEntries, loadMemoryConfig, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { loadApiConfigs, loadBindingConfig, resolveAuxiliaryApiConfig, resolveBinding } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { addLinks, buildAutoLinks, pruneCharacterLinks, resetLinkBackfill } from "./memory-links";
import { markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { planImportRemoval, runMemoryImport, type ImportProgress, type ImportResult } from "./memory-import";

/** 先用明確選的記憶總結 API；沒選就用角色私聊綁的 API；再沒有就是全域預設。 */
export function resolveImportApiConfig(characterId: string): ApiConfig | null {
    const bindings = loadBindingConfig();
    const summaryId = bindings.memorySummaryApiConfigId;
    const summary = summaryId ? loadApiConfigs().find(config => config.id === summaryId) : undefined;
    if (summary) return summary;
    const apiConfigId = resolveBinding(bindings, characterId, "chat").apiConfigId;
    const bound = apiConfigId ? loadApiConfigs().find(config => config.id === apiConfigId) : undefined;
    return bound ?? resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
}

export async function startMemoryImport(
    characterId: string,
    characterName: string,
    text: string,
    onProgress?: (progress: ImportProgress) => void,
): Promise<ImportResult> {
    const apiConfig = resolveImportApiConfig(characterId);
    if (!apiConfig) return { success: false, added: 0, failedParts: 0, importId: "", error: "還沒有可用的 API" };
    const config = loadMemoryConfig();
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    markMemoryBusy(characterId);
    try {
        return await runMemoryImport(characterId, characterName, text, {
            call: (prompt, label) => simpleLLMCall(apiConfig, [{ role: "user", content: prompt }], { temperature: 0.3, label }),
            loadExisting: () => loadMemoryEntries(characterId),
            embed: canEmbed ? content => generateEmbedding(content, embeddingApiConfig!, { timeoutMs: 15000 }) : undefined,
            save: saveMemoryEntry,
            afterSave: (added: MemoryEntry[], existing: MemoryEntry[]) => {
                const alive = new Set([...existing, ...added].map(entry => entry.id));
                addLinks(characterId, buildAutoLinks(added, existing), alive);
            },
        }, onProgress);
    } finally {
        // 搬進來的記憶日期多半比補建進度早：讓補建從頭再看一次（只補連結）
        resetLinkBackfill(characterId);
        unmarkMemoryBusy(characterId);
    }
}

/**
 * 移除某一次搬家新增的記憶（只刪標著那個 importId、且之後沒在聊天裡被印證或糾正過的）。
 * 同時從事件盒成員裡拿掉、清掉連到它們的連結。回傳刪了幾條、保留幾條。
 */
export async function removeMemoryImport(characterId: string, importId: string): Promise<{ removed: number; kept: number }> {
    const entries = await loadMemoryEntries(characterId);
    const plan = planImportRemoval(entries, importId);
    if (plan.deleteIds.length === 0) return { removed: 0, kept: plan.kept };
    for (const box of plan.boxUpdates) await saveMemoryEntry(box);
    await deleteMemoryEntries(plan.deleteIds);
    const removed = new Set(plan.deleteIds);
    pruneCharacterLinks(characterId, new Set(entries.filter(entry => !removed.has(entry.id)).map(entry => entry.id)));
    return { removed: plan.deleteIds.length, kept: plan.kept };
}
