// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import type { MemoryEntry } from "./memory-types";
import { DEFAULT_SUMMARIZATION_PROMPT, MEMORY_CATEGORIES } from "./memory-types";
import { findDuplicate, parseSummaryItems } from "./memory-scoring";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    saveMemoryEntry,
    deleteMemoryEntries,
    getEventCounter,
    resetEventCounter,
    getLastSummarizedTimestamp,
    setLastSummarizedTimestamp,
    incrementCoreMemoryCounter,
} from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { loadNativeTimeline, formatTimelineForSummarization, filterTimelineByAllowedSources } from "./short-term-assembler";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { simpleLLMCall } from "./api-helpers";
import { maybeRunCoreMemoryPipeline } from "./core-memory-builder";
import { maybeRunDigest } from "./memory-digest";
import { MEMORY_MOODS, MEMORY_ROOMS } from "./memory-rooms";
import { addLinks, buildAutoLinks } from "./memory-links";
import { consolidateRooms } from "./memory-consolidation";

/** 使用者手動新增或改過的記憶，自動清理時不刪。 */
function isUserMemory(entry: MemoryEntry): boolean {
    const origin = String(entry.metadata?.origin ?? "");
    return origin === "user_manual" || origin === "user_edited" || entry.id.includes("_manual_");
}

/** Per-character lock to prevent concurrent summarization. */
const summarizingSet = new Set<string>();

/**
 * Check if summarization should run based on event counter, then execute.
 * Trigger: counter >= summarizationEventInterval.
 * API config is resolved from auxiliary binding (global, not per-character).
 */
export async function maybeRunSummarization(
    characterId: string,
    characterName: string
): Promise<void> {
    const config = loadMemoryConfig();
    if (!config.autoSummarizeEnabled) return;

    const counter = getEventCounter(characterId);
    if (counter < config.summarizationEventInterval) return;

    if (summarizingSet.has(characterId)) return;
    summarizingSet.add(characterId);
    try {
        await runSummarizationPipeline(characterId, characterName);
    } finally {
        summarizingSet.delete(characterId);
    }
}

/**
 * Run the full summarization pipeline.
 * Reads events since last summarization, summarizes them, saves as long-term memory.
 * Does NOT delete short-term events — they are only trimmed by token budget elsewhere.
 * API config is resolved from auxiliary binding (global, not per-character).
 */
export async function runSummarizationPipeline(
    characterId: string,
    characterName: string,
    options?: {
        force?: boolean;
        /** 手動指定總結起點（覆蓋進度水位線）；force 為真時忽略 */
        sinceTimestamp?: string;
    }
): Promise<{ success: boolean; error?: string }> {
    const config = loadMemoryConfig();

    // Resolve API from auxiliary binding
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置記憶總結 API（請在繫結配置 → 輔助API繫結中設定）" };
    }

    // Read native app data (chat messages, moments) directly — no separate event log
    const afterTimestamp = options?.force
        ? undefined
        : options?.sinceTimestamp ?? (getLastSummarizedTimestamp(characterId) ?? undefined);
    // 記憶來源開關同樣作用於長期總結：被關掉的來源不進總結素材。
    // 進度水位線取「過濾後」最後一條的時間，因此關掉的來源不會把水位線推過頭，
    // 但已被水位線越過的內容重新開啟後也不會回補——這一點在設定裡已註明。
    const allEntries = filterTimelineByAllowedSources(
        loadNativeTimeline(characterId, afterTimestamp ? { afterTimestamp } : undefined),
        config.shortTermAllowedSources,
    );

    if (allEntries.length < 4) {
        if (!options?.force) resetEventCounter(characterId);
        return { success: false, error: allEntries.length === 0 ? "沒有可總結的事件" : "事件不足 4 條" };
    }

    const formatted = formatTimelineForSummarization(allEntries);
    if (!formatted) return { success: false, error: "格式化事件資料失敗" };

    const { eventsText, earliest, latest } = formatted;

    // Use user-editable prompt template from config, with placeholder substitution
    const promptTemplate = config.summarizationPrompt?.trim() || DEFAULT_SUMMARIZATION_PROMPT;
    const summaryPrompt = promptTemplate
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{earliest\}\}/gi, earliest)
        .replace(/\{\{latest\}\}/gi, latest)
        .replace(/\{\{events\}\}/gi, eventsText)
        .replace(/\{\{categories\}\}/gi, MEMORY_CATEGORIES.map(item => `${item.id}（${item.label}）`).join("、"))
        .replace(/\{\{rooms\}\}/gi, MEMORY_ROOMS.map(room => `${room.id}（${room.label}：${room.hint}）`).join("、"))
        .replace(/\{\{moods\}\}/gi, MEMORY_MOODS.join("、"));
    // 提示詞要求 JSON 時拆成多條；使用者自訂的舊式提示詞照舊存成一段。
    const itemMode = /json/i.test(promptTemplate);

    // Call LLM for summarization — compatible with all providers
    // label 用於在「底層呼叫大模型日誌」中標識這是記憶總結呼叫
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: summaryPrompt }],
        { temperature: 0.3, label: `記憶總結·${characterName}` },
    );

    if (!result.content) {
        return { success: false, error: result.error || "LLM 返回了空內容" };
    }

    if (result.wasTruncated) {
        console.warn("[MemorySummarizer] Summary generation truncated:", result.finishReason);
        return { success: false, error: "記憶總結結果疑似被截斷，已取消入庫，請稍後重試或提高模型輸出上限" };
    }

    const items = itemMode
        ? parseSummaryItems(result.content)
        : [{ content: result.content.trim(), importance: 0.8, category: undefined, tags: [] as string[] }];
    if (!items) {
        return { success: false, error: "記憶總結結果無法解析，已取消入庫，請稍後重試" };
    }
    if (items.length === 0) {
        return { success: false, error: "記憶總結沒有產生任何記憶，已取消入庫" };
    }

    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));

    // Determine sourceApp: use the most common source among summarized entries
    const sourceCounts = new Map<string, number>();
    for (const e of allEntries) {
        sourceCounts.set(e.sourceApp, (sourceCounts.get(e.sourceApp) || 0) + 1);
    }
    let dominantSource = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) { dominantSource = src; maxCount = count; }
    }
    const sourceSessionIds = Array.from(new Set(
        allEntries
            .map(entry => entry.sessionId)
            .filter((sessionId): sessionId is string => Boolean(sessionId)),
    ));

    // 先算好每條的向量，全部準備完才寫入，避免寫到一半。
    const existingLongTerm = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term");
    const now = new Date().toISOString();
    const batchId = `mem_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const toSave: MemoryEntry[] = [];
    const touched = new Map<string, MemoryEntry>();
    for (const [index, item] of items.entries()) {
        let embedding: number[] | undefined;
        if (canEmbed) {
            try {
                embedding = (await generateEmbedding(item.content, embeddingApiConfig!)) ?? undefined;
            } catch { /* ignore */ }
        }
        // 和既有記憶重複：不新增，只把舊的那條的重要度與標籤補上。
        const dupExisting = findDuplicate({ content: item.content, embedding }, existingLongTerm);
        if (dupExisting >= 0) {
            const base = touched.get(existingLongTerm[dupExisting].id) ?? existingLongTerm[dupExisting];
            touched.set(base.id, {
                ...base,
                importance: Math.max(base.importance, item.importance),
                category: base.category ?? item.category,
                tags: Array.from(new Set([...(base.tags ?? []), ...item.tags])).slice(0, 8),
                updatedAt: now,
            });
            continue;
        }
        if (findDuplicate({ content: item.content, embedding }, toSave) >= 0) continue;
        toSave.push({
            id: `mem_lt_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`,
            characterId,
            sourceApp: dominantSource as MemoryEntry["sourceApp"],
            type: "long_term",
            content: item.content,
            embedding,
            importance: item.importance,
            ...(item.category ? { category: item.category } : {}),
            ...(item.tags.length ? { tags: item.tags } : {}),
            createdAt: now,
            updatedAt: now,
            metadata: {
                summarizedEvents: allEntries.length,
                timeSpan: `${earliest} ~ ${latest}`,
                sourceSessionIds,
                batchId,
                ...(item.room ? { room: item.room } : {}),
                ...(item.mood ? { mood: item.mood } : {}),
                ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}),
                ...(item.room === "hopes" ? { hopeState: "active" } : {}),
            },
        });
    }
    // 寫入失敗時不推進水位線、不重置計數：下次觸發會重新總結這批（重複的會被合併，不會變兩份）。
    try {
        for (const entry of [...toSave, ...touched.values()]) {
            const saved = await saveMemoryEntry(entry);
            if (!saved) throw new Error("記憶資料庫打不開");
        }
    } catch (error) {
        console.warn("[MemorySummarizer] save failed, batch kept for retry:", error);
        return { success: false, error: `記憶寫入失敗，這批內容會在下次自動重試（${error instanceof Error ? error.message : String(error)}）` };
    }

    // Update last summarized timestamp + reset counter
    setLastSummarizedTimestamp(characterId, latest);
    resetEventCounter(characterId);

    // 長期記憶上限：只算長期記憶，從最舊的自動記憶刪起；核心、常駐認知與手動新增的不受影響。
    const allLongTerm = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term");
    if (allLongTerm.length > config.maxLongTermEntries) {
        const removable = allLongTerm.filter(entry => !isUserMemory(entry));
        const excess = removable.slice(0, allLongTerm.length - config.maxLongTermEntries);
        await deleteMemoryEntries(excess.map(e => e.id));
    }

    // 新記憶和舊記憶之間建連結（時間、心情、人事）；再整理房間（近況搬進心裡、太多的沉下去）
    try {
        const alive = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term");
        const aliveIds = new Set(alive.map(entry => entry.id));
        const fresh = toSave.filter(entry => aliveIds.has(entry.id));
        addLinks(characterId, buildAutoLinks(fresh, alive.filter(entry => !fresh.some(item => item.id === entry.id))), aliveIds);
        await consolidateRooms(characterId, alive);
    } catch (error) {
        console.warn("[MemorySummarizer] links/rooms skipped:", error);
    }

    incrementCoreMemoryCounter(characterId);
    await maybeRunCoreMemoryPipeline(characterId, characterName);
    try {
        await maybeRunDigest(characterId, characterName);
    } catch (error) {
        console.warn("[MemorySummarizer] digest skipped:", error);
    }

    console.log(`[MemorySummarizer] Summarized ${allEntries.length} entries → ${toSave.length} new, ${touched.size} merged`);
    return { success: true };
}
