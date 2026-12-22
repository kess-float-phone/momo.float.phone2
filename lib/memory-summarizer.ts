// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import type { MemoryEntry } from "./memory-types";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { DEFAULT_SUMMARIZATION_PROMPT, MEMORY_CATEGORIES } from "./memory-types";
import { findDuplicate, keywordScores, keywordTokens, parseSummaryItems, rankLongTermMemories } from "./memory-scoring";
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
import { loadBindingConfig, loadWorldBooks, resolveAuxiliaryApiConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isWorldBookEntryActivated } from "./llm-prompt-assembler";
import { entryInScenes } from "./worldbook-scenes";
import { loadCharacters } from "./character-storage";
import { loadNativeTimeline, formatTimelineForSummarization, filterTimelineByAllowedSources, type NativeTimelineEntry } from "./short-term-assembler";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { simpleLLMCall } from "./api-helpers";
import { maybeRunCoreMemoryPipeline } from "./core-memory-builder";
import { maybeRunDigest } from "./memory-digest";
import { MEMORY_MOODS, MEMORY_ROOMS } from "./memory-rooms";
import { addLinks, buildAutoLinks } from "./memory-links";
import { consolidateRooms } from "./memory-consolidation";
import { isBox } from "./memory-boxes";
import { placeIntoBoxes } from "./memory-box-runner";

/** 使用者手動新增或改過的記憶，自動清理時不刪。 */
function isUserMemory(entry: MemoryEntry): boolean {
    const origin = String(entry.metadata?.origin ?? "");
    return origin === "user_manual" || origin === "user_edited" || entry.id.includes("_manual_");
}

/** 長期沒整理時一次最多整理這麼多條事件，超過的分批。 */
const SUMMARY_CHUNK_SIZE = 150;
/** 一批最多糾正幾條舊記憶 */
const MAX_CORRECTIONS_PER_BATCH = 2;
const PERSONA_MAX_CHARS = 600;
const USER_MAX_CHARS = 400;

type SummaryContext = { persona: string; user: string };

/** 整理時給模型看的人設摘要與對方資料（只幫忙理解，不寫成記憶）。 */
function buildSummaryContext(characterId: string): SummaryContext {
    const character = loadCharacters().find(item => item.id === characterId);
    const persona = [character?.persona, character?.personality].map(text => (text ?? "").trim()).filter(Boolean).join("\n");
    const identity = resolveUserIdentity(characterId, "chat");
    const user = identity
        ? [identity.name && `名字：${identity.name}`, identity.gender && `性別：${identity.gender}`, identity.age && `年齡：${identity.age}`,
            identity.occupation && `職業：${identity.occupation}`, identity.bio, identity.customSettings]
            .map(text => (text ?? "").trim()).filter(Boolean).join("\n")
        : "";
    return { persona: persona.slice(0, PERSONA_MAX_CHARS), user: user.slice(0, USER_MAX_CHARS) };
}

/** 勾了「記憶與整理」的世界書條目（角色私聊綁的書；常駐的或這批事件提到關鍵字的），最多 1500 字。 */
function memoryWorldBookText(characterId: string, eventsText: string): string {
    const ids = resolveBinding(loadBindingConfig(), characterId, "chat").worldBookIds ?? [];
    if (ids.length === 0) return "";
    // 整組或整本關掉的世界書，總結時也不讀
    const books = filterActiveWorldBooks(loadWorldBooks().filter(book => ids.includes(book.id)));
    const recent = eventsText.slice(-4000);
    const entries = books.flatMap(book => book.entries ?? [])
        .filter(entry => !entry.disable && entryInScenes(entry, ["memory"]) && isWorldBookEntryActivated(entry, recent))
        .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
    return entries.map(entry => entry.content.trim()).filter(Boolean).join("\n").slice(0, 1500);
}

/** 跟這批事件最相關的約 10 條舊記憶：事件裡提到的詞（人名、地名、物品）命中的先，不夠再補最近重要的。 */
function pickRelatedMemories(existing: MemoryEntry[], eventsText: string): MemoryEntry[] {
    const scores = keywordScores(keywordTokens(eventsText.slice(-4000)), existing);
    const hit = existing
        .map((entry, i) => ({ entry, score: scores[i] }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || b.entry.importance - a.entry.importance)
        .slice(0, 10)
        .map(item => item.entry);
    if (hit.length >= 10) return hit;
    const hitIds = new Set(hit.map(entry => entry.id));
    const rest = rankLongTermMemories(existing.filter(entry => !hitIds.has(entry.id)), {
        now: Date.now(),
        limit: 10 - hit.length,
        tokenBudget: 2400,
        estimateTokens: text => text.length,
    });
    return [...hit, ...rest];
}

type ChunkResult =
    | { success: true; saved: MemoryEntry[]; merged: number; latest: string }
    | { success: false; error: string };

async function summarizeChunk(
    characterId: string,
    characterName: string,
    chunk: NativeTimelineEntry[],
    apiConfig: NonNullable<ReturnType<typeof resolveAuxiliaryApiConfig>>,
    config: ReturnType<typeof loadMemoryConfig>,
    context: SummaryContext,
): Promise<ChunkResult> {
    const formatted = formatTimelineForSummarization(chunk);
    if (!formatted) return { success: false, error: "格式化事件資料失敗" };

    const { eventsText, earliest, latest } = formatted;

    // Use user-editable prompt template from config, with placeholder substitution
    const promptTemplate = config.summarizationPrompt?.trim() || DEFAULT_SUMMARIZATION_PROMPT;
    // 整理時看得到的背景：人設摘要、對方資料、最相關的約 10 條舊記憶（可糾正）
    const existingLongTerm = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term" && !isBox(entry));
    const related = /\{\{related\}\}/i.test(promptTemplate) ? pickRelatedMemories(existingLongTerm, eventsText) : [];
    const summaryPrompt = promptTemplate
        .replace(/\{\{persona\}\}/gi, () => {
            const lore = memoryWorldBookText(characterId, eventsText);
            return (context.persona || "（沒有）") + (lore ? `\n\n世界設定：\n${lore}` : "");
        })
        .replace(/\{\{user\}\}/gi, context.user || "（沒有）")
        .replace(/\{\{related\}\}/gi, related.length ? related.map((entry, i) => `[M${i + 1}] ${entry.createdAt.slice(0, 10)}：${entry.content}`).join("\n") : "（沒有）")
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
    for (const e of chunk) {
        sourceCounts.set(e.sourceApp, (sourceCounts.get(e.sourceApp) || 0) + 1);
    }
    let dominantSource = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) { dominantSource = src; maxCount = count; }
    }
    const sourceSessionIds = Array.from(new Set(
        chunk
            .map(entry => entry.sessionId)
            .filter((sessionId): sessionId is string => Boolean(sessionId)),
    ));

    // 先算好每條的向量，全部準備完才寫入，避免寫到一半。
    const now = new Date().toISOString();
    let corrections = 0;
    const batchId = `mem_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const toSave: MemoryEntry[] = [];
    const touched = new Map<string, MemoryEntry>();
    for (const [index, item] of items.entries()) {
        // 糾正舊記憶：補一行「日期 糾正：…」並重算向量；手動記憶不改，一批最多 2 條
        const target = item.correct ? related[Number(item.correct.replace(/^M/i, "")) - 1] : undefined;
        if (target && corrections < MAX_CORRECTIONS_PER_BATCH && !isUserMemory(target)) {
            const base = touched.get(target.id) ?? target;
            const content = `${base.content}\n${now.slice(0, 10)} 糾正：${item.content}`;
            let embedding = base.embedding;
            if (canEmbed) {
                try { embedding = (await generateEmbedding(content, embeddingApiConfig!)) ?? base.embedding; } catch { /* 沿用舊向量 */ }
            }
            touched.set(base.id, {
                ...base,
                content,
                embedding,
                updatedAt: now,
                metadata: {
                    ...(base.metadata ?? {}),
                    correctedFrom: base.metadata?.correctedFrom ?? target.content,
                    corrections: [...(Array.isArray(base.metadata?.corrections) ? base.metadata.corrections as unknown[] : []), { at: now, text: item.content }],
                },
            });
            corrections++;
            continue;
        }
        if (item.correct) continue;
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
                summarizedEvents: chunk.length,
                timeSpan: `${earliest} ~ ${latest}`,
                sourceSessionIds,
                batchId,
                ...(item.room ? { room: item.room } : {}),
                ...(item.mood ? { mood: item.mood } : {}),
                ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}),
                ...(item.room === "hopes" ? { hopeState: "active" } : {}),
                ...(item.pinDays ? { pinnedUntil: new Date(Date.now() + item.pinDays * 86_400_000).toISOString() } : {}),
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

    return { success: true, saved: toSave, merged: touched.size, latest };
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

    const context = buildSummaryContext(characterId);
    const chunks: NativeTimelineEntry[][] = [];
    for (let k = 0; k < allEntries.length; k += SUMMARY_CHUNK_SIZE) chunks.push(allEntries.slice(k, k + SUMMARY_CHUNK_SIZE));
    // 最後一批太少就併進前一批
    if (chunks.length > 1 && chunks[chunks.length - 1].length < 4) chunks[chunks.length - 2].push(...chunks.pop()!);
    const toSave: MemoryEntry[] = [];
    let mergedCount = 0;
    let firstError: string | undefined;
    for (const chunk of chunks) {
        const result = await summarizeChunk(characterId, characterName, chunk, apiConfig, config, context);
        if (!result.success) { firstError = result.error; break; }
        toSave.push(...result.saved);
        mergedCount += result.merged;
        // 每批成功就推進水位線：中途失敗時，已整理的不會重做
        setLastSummarizedTimestamp(characterId, result.latest);
    }
    if (firstError && toSave.length === 0 && mergedCount === 0) return { success: false, error: firstError };
    resetEventCounter(characterId);

    // 長期記憶上限：只算長期記憶，從最舊的自動記憶刪起；核心、常駐認知與手動新增的不受影響。
    // 事件盒不算進上限也不刪（它只是把盒裡的記憶串起來，不該擠掉真的記憶）
    const allLongTerm = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term" && !isBox(entry));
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
    // 同一件事的記憶收進事件盒；滿 4 條整合成一段經過
    try {
        await placeIntoBoxes(characterId, characterName, toSave);
    } catch (error) {
        console.warn("[MemorySummarizer] boxes skipped:", error);
    }

    incrementCoreMemoryCounter(characterId);
    await maybeRunCoreMemoryPipeline(characterId, characterName);
    try {
        await maybeRunDigest(characterId, characterName);
    } catch (error) {
        console.warn("[MemorySummarizer] digest skipped:", error);
    }

    console.log(`[MemorySummarizer] Summarized ${allEntries.length} entries in ${chunks.length} batch(es) → ${toSave.length} new, ${mergedCount} merged`);
    return firstError ? { success: false, error: `已整理一部分，剩下的下次再整理（${firstError}）` } : { success: true };
}
