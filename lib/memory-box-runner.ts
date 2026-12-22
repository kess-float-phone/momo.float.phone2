// lib/memory-box-runner.ts
// 事件盒的讀寫：長期總結後把新記憶收進盒、盒滿 4 條（之後每多 4 條、封盒時）整合成一段經過；記憶庫可手動重新整合。
// 整合失敗時盒照樣存在，只是還沒有經過，盒裡的記憶照常各自被想起。

import type { MemoryEntry } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { boxMemberIds, buildIntegratePrompt, isBox, planBoxes } from "./memory-boxes";

/** 長期總結後：把新記憶收進盒，該整合的整合。 */
export async function placeIntoBoxes(characterId: string, characterName: string, newEntries: MemoryEntry[]): Promise<void> {
    if (newEntries.length === 0) return;
    const all = await loadMemoryEntriesByType(characterId, "long_term");
    const now = Date.now();
    let seq = 0;
    // 用存檔裡的最新版本（整理房間後 metadata 可能變了）
    const latest = new Map(all.map(entry => [entry.id, entry]));
    const fresh = newEntries.map(entry => latest.get(entry.id)).filter((e): e is MemoryEntry => Boolean(e));
    const plan = planBoxes(fresh, all, now, () => `mem_lt_box_${now}_${seq++}_${Math.random().toString(36).slice(2, 6)}`);
    for (const entry of [...plan.boxes, ...plan.members]) await saveMemoryEntry(entry);
    for (const id of plan.toIntegrate) {
        const result = await integrateBox(characterId, characterName, id);
        if (!result.success) console.info("[MemoryBox] integrate skipped:", result.error);
    }
}

/** 整合一盒：把盒裡的記憶寫成一段經過（重新整合也走這裡）。 */
export async function integrateBox(characterId: string, characterName: string, boxId: string): Promise<{ success: boolean; error?: string }> {
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "未配置記憶總結 API" };
    const all = await loadMemoryEntriesByType(characterId, "long_term");
    const box = all.find(entry => entry.id === boxId && isBox(entry));
    if (!box) return { success: false, error: "找不到這個事件盒" };
    const byId = new Map(all.map(entry => [entry.id, entry]));
    const members = boxMemberIds(box).map(id => byId.get(id)).filter((e): e is MemoryEntry => Boolean(e));
    if (members.length < 2) return { success: false, error: "盒裡的記憶太少" };

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: buildIntegratePrompt(characterName, members, box.content.trim()) }],
        { temperature: 0.3, label: `事件盒整合·${characterName}` },
    );
    const text = result.content?.trim().replace(/^```[a-z]*\s*|```$/g, "").trim();
    if (!text) return { success: false, error: result.error || "整合失敗" };
    if (result.wasTruncated) return { success: false, error: "整合結果疑似被截斷，盒子沒有變動" };

    let embedding = box.embedding;
    const config = loadMemoryConfig();
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try { embedding = (await generateEmbedding(text, embeddingApiConfig)) ?? box.embedding; } catch { /* 沿用 */ }
    }
    const iso = new Date().toISOString();
    await saveMemoryEntry({
        ...box,
        content: text,
        embedding,
        updatedAt: iso,
        metadata: {
            ...(box.metadata ?? {}),
            integratedCount: Number(box.metadata?.integratedCount ?? 0) + 1,
            integratedMembers: members.length,
            integratedIds: members.map(m => m.id),
            integratedAt: iso,
            timeSpan: `${members.reduce((a, m) => a < m.createdAt ? a : m.createdAt, members[0].createdAt)} ~ ${members.reduce((a, m) => a > m.createdAt ? a : m.createdAt, members[0].createdAt)}`,
        },
    });
    return { success: true };
}
