// lib/memory-service.ts
// High-level memory orchestration: retrieve long-term memories for prompt injection.

import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { loadMemoryEntries, loadMemoryEntriesByType } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, generateEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { buildRecallQuery, dateHits, entityHits, parseDateRanges } from "./memory-recall-query";
import { isPinned } from "./memory-rooms";
import { expandRecalledBoxes, recallPool } from "./memory-boxes";

const RECALL_EMBEDDING_TIMEOUT_MS = 5000;
import { estimateTokens } from "./token-counter";
import { rankLongTermMemories } from "./memory-scoring";
import { selectActiveCoreEntries } from "./core-memory-versions";
import { cognitionEntriesForPrompt } from "./memory-cognition";
import { loadRecallStats } from "./memory-dynamics";
import { STYLE_MULTIPLIER, loadAssociationStyle, loadLinks } from "./memory-links";
import { kvGet } from "./kv-db";

/** 心情追蹤存的位置（見 mood-tracker；這裡直接讀，避免載入整個心情模組）。 */
const MOOD_TRACK_KEY = "float_char_mood_v1";

/** 角色現在心情的正負（心情追蹤開著、12 小時內評估過才算），用於情緒啟動。 */
function currentMoodValence(characterId: string): "positive" | "negative" | undefined {
    try {
        const raw = kvGet(MOOD_TRACK_KEY);
        const mood = (raw ? JSON.parse(raw) : {})?.[characterId] as { enabled?: boolean; baseline?: number; updatedAt?: number } | undefined;
        if (!mood) return undefined;
        if (!mood.enabled || typeof mood.baseline !== "number") return undefined;
        if (!mood.updatedAt || Date.now() - mood.updatedAt > 12 * 3_600_000) return undefined;
        if (mood.baseline >= 1) return "positive";
        if (mood.baseline <= -1) return "negative";
    } catch { /* 沒有心情就不啟動 */ }
    return undefined;
}

/** 查詢只取最近的聊天原文尾端，太長的向量查詢反而失焦。 */
const QUERY_MAX_CHARS = 1200;

function buildQuery(currentContext: string): string {
    const text = currentContext.trim();
    return text.length > QUERY_MAX_CHARS ? text.slice(-QUERY_MAX_CHARS) : text;
}

/**
 * Retrieve relevant long-term memories for prompt injection.
 * - 向量召回開啟且有設向量 API：分數 = 相似度 + 關鍵字 + 時近性 + 重要度
 * - 沒設向量 API 或取不到查詢向量：聊天裡有出現記憶裡的詞就以關鍵字為主，否則照時間由新到舊
 * 兩種都受「條數上限」與「token 預算」限制。currentContext 是最近幾則聊天原文。
 * Embedding API is resolved from auxiliary binding (global, not per-character).
 */
export async function retrieveMemoriesForPrompt(
    characterId: string,
    currentContext: string,
    config: MemoryConfig,
    options?: {
        /** 這次對話的訊息（私聊、群聊）：有給就照這次對話逐則查，並抓實體與日期線索 */
        history?: Array<{ role: string; content: string; mediaType?: string; isRetracted?: boolean }>;
    },
): Promise<MemoryEntry[]> {
    // 便利貼上的事跟核心記憶一起常駐，不占這裡的名額
    const now = Date.now();
    const allLongTerm = (await loadMemoryEntriesByType(characterId, "long_term")).filter(entry => !isPinned(entry, now));
    // 事件盒：整合過的盒代表整盒參與排序，被想起時再展開盒裡最相關的幾條
    const longTermEntries = recallPool(allLongTerm);
    if (longTermEntries.length === 0) return [];

    const recallQuery = options?.history ? buildRecallQuery(options.history) : null;
    const query = recallQuery ? recallQuery.userText : buildQuery(currentContext);
    let queryEmbedding: number[] | null = null;
    let queryRoutes: Array<{ embedding: number[]; weight: number }> | undefined;
    let batchTimedOut = false;
    let boosts: Record<string, number> | undefined;
    if (recallQuery) {
        // 實體：提到記憶的標籤，每個 +0.25、最多 +0.4；日期：落在提到的那段時間 +0.25
        boosts = {};
        for (const [id, count] of entityHits(recallQuery.userText, longTermEntries)) boosts[id] = Math.min(0.4, 0.25 * count);
        for (const id of dateHits(parseDateRanges(recallQuery.userText, Date.now()), longTermEntries)) boosts[id] = (boosts[id] ?? 0) + 0.25;
    }
    const embeddingApiConfig = config.vectorRecallEnabled && query
        ? resolveAuxiliaryApiConfig("embeddingApiConfigId")
        : null;
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig) && recallQuery) {
        const started = Date.now();
        const vectors = await generateEmbeddings(recallQuery.routes.map(route => route.text), embeddingApiConfig, { timeoutMs: RECALL_EMBEDDING_TIMEOUT_MS });
        // 整批逾時代表向量服務卡住：不再單查一次，免得回覆多等 5 秒
        if (!vectors && Date.now() - started >= RECALL_EMBEDDING_TIMEOUT_MS - 100) batchTimedOut = true;
        if (vectors) queryRoutes = vectors.map((embedding, i) => ({ embedding, weight: recallQuery.routes[i].weight }));
    }
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig) && !queryRoutes && !batchTimedOut) {
        try {
            // 回覆路徑上限 5 秒：向量服務卡住就退回不用向量的排序，不拖住回覆
            queryEmbedding = await generateEmbedding(query, embeddingApiConfig, { timeoutMs: RECALL_EMBEDDING_TIMEOUT_MS });
        } catch {
            queryEmbedding = null;
        }
    }

    const ranked = rankLongTermMemories(longTermEntries, {
        queryEmbedding,
        queryText: query,
        now: Date.now(),
        limit: config.longTermRecallLimit,
        tokenBudget: config.longTermTokenBudget,
        estimateTokens,
        recall: loadRecallStats(characterId),
        links: loadLinks(characterId),
        linkWeights: STYLE_MULTIPLIER[loadAssociationStyle(characterId)],
        moodValence: currentMoodValence(characterId),
        rng: Math.random,
        queryRoutes,
        boosts,
    });
    return expandRecalledBoxes(ranked, allLongTerm, queryEmbedding ?? queryRoutes?.[0]?.embedding ?? null, config.longTermTokenBudget, estimateTokens);
}

/**
 * 核心記憶：手動與外部寫入的全部保留，自動整理的只取最新一版（舊版留在記憶庫可回看）。
 * 常駐認知層附在核心記憶後面一起注入。
 */
export async function retrieveCoreMemoriesForPrompt(
    characterId: string,
    config: MemoryConfig,
): Promise<MemoryEntry[]> {
    const entries = await loadMemoryEntries(characterId);
    const coreEntries = selectActiveCoreEntries(entries.filter(entry => entry.type === "core"));
    const cognition = cognitionEntriesForPrompt(entries.filter(entry => entry.type === "cognition"));
    const now = Date.now();
    const pinned = entries.filter(entry => entry.type === "long_term" && isPinned(entry, now))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (pinned.length > 0) {
        cognition.push({
            ...pinned[pinned.length - 1],
            id: `mem_pins_${characterId}`,
            type: "cognition",
            content: `【近期要記得】${pinned.map(entry => entry.content).join("；")}`,
            metadata: { pinnedEntries: pinned.map(entry => ({ id: entry.id, content: entry.content })) },
        });
    }
    if (coreEntries.length === 0 && cognition.length === 0) return [];

    const sorted = [...coreEntries].sort((a, b) => {
        const aDate = String(a.metadata?.eventDate ?? a.updatedAt ?? a.createdAt);
        const bDate = String(b.metadata?.eventDate ?? b.updatedAt ?? b.createdAt);
        return bDate.localeCompare(aDate);
    });

    return fillByBudget([...sorted, ...cognition], config.coreMemoryTokenBudget);
}

/** Pick entries in order until token budget is exhausted. */
function fillByBudget(entries: MemoryEntry[], budget: number): MemoryEntry[] {
    const result: MemoryEntry[] = [];
    let used = 0;
    for (const entry of entries) {
        const tokens = estimateTokens(entry.content) + 4;
        if (used + tokens > budget) break;
        result.push(entry);
        used += tokens;
    }
    return result;
}
