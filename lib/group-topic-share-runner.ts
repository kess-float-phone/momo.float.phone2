// lib/group-topic-share-runner.ts
// 把剛整理好的群聊話題收進每位成員的記憶（規則見 group-topic-share.ts）。失敗不影響群聊。

import type { TopicBox } from "./group-topic-boxes";
import { markTopicsShared } from "./group-topic-boxes";
import { topicMemoryContent, topicToMemberMemory } from "./group-topic-share";
import { loadMemoryConfig, loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { addLinks, buildAutoLinks } from "./memory-links";
import { isMemoryBusy } from "./memory-busy";

export async function shareTopicsToMembers(group: { id: string; name: string }, memberIds: string[], boxes: TopicBox[]): Promise<number> {
    if (boxes.length === 0 || memberIds.length === 0) return 0;
    const config = loadMemoryConfig();
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    // 同一盒每個人收的文字一樣：向量只算一次
    let vectors: Array<number[] | null> = [];
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try {
            vectors = (await generateEmbeddings(boxes.map(box => topicMemoryContent(box, group.name)), embeddingApiConfig, { timeoutMs: 15000 })) ?? [];
        } catch { vectors = []; }
    }
    const shared: Record<string, string[]> = {};
    let added = 0;
    const now = Date.now();
    for (const memberId of memberIds) {
        // 這個角色正在整理記憶就先跳過，下次整理到新話題時不會補這一盒，但不會跟整理打架
        if (isMemoryBusy(memberId)) continue;
        const existing = await loadMemoryEntriesByType(memberId, "long_term");
        const fresh = [];
        for (const [i, box] of boxes.entries()) {
            const entry = topicToMemberMemory(box, { id: memberId }, group, [...existing, ...fresh], {
                now,
                embedding: vectors[i] ?? undefined,
                makeId: () => `mem_lt_topic_${now}_${i}_${Math.random().toString(36).slice(2, 8)}`,
            });
            // 沒存成功的不記成收過，不然這盒他就永遠不知道了
            if (entry && !(await saveMemoryEntry(entry).catch(() => false))) continue;
            // 重複的也記成「收過」，私聊就不再另外帶這盒
            (shared[box.id] ??= []).push(memberId);
            if (!entry) continue;
            fresh.push(entry);
            added++;
        }
        if (fresh.length) {
            const alive = new Set([...existing, ...fresh].map(entry => entry.id));
            addLinks(memberId, buildAutoLinks(fresh, existing), alive);
        }
    }
    markTopicsShared(group.id, shared);
    return added;
}
