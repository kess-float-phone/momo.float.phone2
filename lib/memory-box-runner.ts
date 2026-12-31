// lib/memory-box-runner.ts
// 事件盒的讀寫：長期總結後把新記憶收進盒、盒滿 4 條（之後每多 4 條、封盒時）整合成一段經過；記憶庫可手動重新整合。
// 整合失敗時盒照樣存在，只是還沒有經過，盒裡的記憶照常各自被想起。

import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { callsFor } from "./memory-calls";
import { withSaid } from "./memory-said";
import { memoryPeopleSection, memoryUserName } from "./memory-people";
import type { MemoryEntry } from "./memory-types";
import { dropWrong, sourceOf } from "./memory-gate";
import { loadMemoryConfig, loadMemoryEntriesByType, patchMemoryEntry, saveMemoryBatch } from "./memory-storage";
import { markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { boxMemberIds, boxTimeSpan, buildIntegratePrompt, isBox, isStaleBox, planBoxes } from "./memory-boxes";

/** 長期總結後：把新記憶收進盒，該整合的整合。 */
export async function placeIntoBoxes(characterId: string, characterName: string, newEntries: MemoryEntry[]): Promise<void> {
    if (newEntries.length === 0) return;
    const all = await loadMemoryEntriesByType(characterId, "long_term", { strict: true });
    const now = Date.now();
    let seq = 0;
    // 用存檔裡的最新版本（整理房間後 metadata 可能變了）
    const latest = new Map(all.map(entry => [entry.id, entry]));
    const fresh = newEntries.map(entry => latest.get(entry.id)).filter((e): e is MemoryEntry => Boolean(e));
    const plan = planBoxes(fresh, all, now, () => `mem_lt_box_${now}_${seq++}_${Math.random().toString(36).slice(2, 6)}`);
    // 盒和盒裡的記憶一起寫；盒裡的記憶只多標 boxId，其他欄位照資料庫裡最新的
    await saveMemoryBatch(plan.boxes, plan.members.map(entry => ({
        id: entry.id,
        change: current => ({ ...current, metadata: { ...(current.metadata ?? {}), boxId: entry.metadata?.boxId } }),
    })));
    for (const id of plan.toIntegrate) {
        // 她親手改過的經過不自動重寫；之後進盒的記憶照常各自被想起
        if (plan.boxes.find(box => box.id === id)?.metadata?.contentEditedAt) continue;
        const result = await integrateBox(characterId, characterName, id);
        if (!result.success) console.info("[MemoryBox] integrate skipped:", result.error);
    }
}

/** 整合一盒：把盒裡的記憶寫成一段經過（重新整合也走這裡）。 */
export async function integrateBox(characterId: string, characterName: string, boxId: string): Promise<{ success: boolean; error?: string }> {
    markMemoryBusy(characterId);
    try {
        return await integrateBoxInner(characterId, characterName, boxId);
    } finally {
        unmarkMemoryBusy(characterId);
    }
}

/** 寫經過會用到的內容和日期：等模型的時候變了，那份經過就過期 */
const whatItSays = (entry: MemoryEntry | undefined) => entry && JSON.stringify([entry.content, entry.metadata?.timeSpan, entry.createdAt]);

async function integrateBoxInner(characterId: string, characterName: string, boxId: string): Promise<{ success: boolean; error?: string }> {
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "還沒設定記憶總結 API" };
    const all = await loadMemoryEntriesByType(characterId, "long_term");
    const box = all.find(entry => entry.id === boxId && isBox(entry));
    if (!box) return { success: false, error: "找不到這個事件盒" };
    const byId = new Map(all.map(entry => [entry.id, entry]));
    const members = boxMemberIds(box).map(id => byId.get(id)).filter((e): e is MemoryEntry => Boolean(e));
    if (members.length < 2) return { success: false, error: "盒裡的記憶太少" };

    // 盒裡有刪改過的：舊的經過不帶，不然刪掉的事又被寫回來
    const previous = isStaleBox(box, byId) ? "" : box.content.trim();
    const timeZone = normalizeTimeZone(loadCharacters().find(item => item.id === characterId)?.timeZone) ?? getSystemTimeZone();
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: buildIntegratePrompt(characterName, [...members], previous, timeZone) + memoryPeopleSection(characterName, memoryUserName(characterId), "first") + "\n- 只能用上面已經有的內容，禁止新增關於使用者的事實。" + MEMORY_WRITING_RULES }],
        { temperature: 0.3, label: `事件盒整合·${characterName}` },
    );
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    const written = result.content?.trim().replace(/^```[a-z]*\s*|```$/g, "").trim();
    if (!written) return { success: false, error: result.error || "整合失敗" };
    if (result.wasTruncated) return { success: false, error: "整合結果疑似被截斷，盒子沒有變動" };
    // 跟盒裡的記憶一句一句比，寫反的那句不收
    const sources = withSaid(members).map(entry => sourceOf(entry, timeZone));
    const text = dropWrong(written, () => sources, { user: memoryUserName(characterId), she: "她", calls: callsFor(characterId) }, previous).text;
    if (!text) return { success: false, error: "整合出來的經過跟盒裡的記憶對不上，盒子沒有變動" };

    let embedding = box.embedding;
    const config = loadMemoryConfig();
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try { embedding = (await generateEmbedding(text, embeddingApiConfig)) ?? box.embedding; } catch { /* 沿用 */ }
    }
    const iso = new Date().toISOString();
    // 等模型的時候盒被拆掉、或她改了經過：不寫回去。盒裡的記憶被改過或刪掉：這次的經過已經過期，也不寫
    const latest = new Map((await loadMemoryEntriesByType(characterId, "long_term", { strict: true })).map(entry => [entry.id, entry]));
    if (members.some(member => whatItSays(latest.get(member.id)) !== whatItSays(member))) {
        return { success: false, error: "盒裡的記憶剛被改過，請再整合一次" };
    }
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    const saved = await patchMemoryEntry(boxId, current => {
        if (!isBox(current) || current.content !== box.content) return null;
        const metadata: Record<string, unknown> = {
            ...(current.metadata ?? {}),
            origin: "box",
            integratedCount: Number(current.metadata?.integratedCount ?? 0) + 1,
            integratedMembers: members.length,
            integratedIds: members.map(m => m.id),
            integratedAt: iso,
            // 事情發生的起訖（成員各自記下的時間），整合本身不改盒的日期
            timeSpan: boxTimeSpan(members) || current.metadata?.timeSpan,
        };
        delete metadata.contentEditedAt;
        return { ...current, content: text, embedding, updatedAt: iso, metadata };
    });
    return saved ? { success: true } : { success: false, error: "這個事件盒剛被改過或拆掉了，沒有動它" };
}
