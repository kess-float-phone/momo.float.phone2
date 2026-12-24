// lib/memory-service.ts
// High-level memory orchestration: retrieve long-term memories for prompt injection.

import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { loadMemoryEntries, loadMemoryEntriesByType } from "./memory-storage";
import { resolveAuxiliaryApiConfig, resolveRerankApiConfig } from "./settings-storage";
import { generateEmbedding, generateEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { buildEventRecallQuery, buildRecallQuery, dateBoosts, entityHits } from "./memory-recall-query";
import { baselinePoint, isPinned, pickRumination, recentEmotion, ruminationChance, type EmotionPoint } from "./memory-rooms";
import { RERANK_CANDIDATES, isRerankReady, requestRerank, orderAfterRerank, takeWithinBudget } from "./memory-rerank";
import { expandRecalledBoxes, recallPool } from "./memory-boxes";

const RECALL_EMBEDDING_TIMEOUT_MS = 5000;
const RECALL_RETRY_MIN_MS = 1000;
import { estimateTokens } from "./token-counter";
import { putGuaranteedFirst, rankLongTermMemories } from "./memory-scoring";
import { currentUserBurst, entityGuaranteeCap, extractEntitySignals, lookupEntityCandidates } from "./memory-entity-recall";
import { analyzeContinuation, continuationFloor, getBoxLightIndex, lookupBoxCandidates } from "./memory-event-continuation";
import { scheduleLinkBackfill } from "./memory-link-backfill";
import { selectActiveCoreEntries } from "./core-memory-versions";
import { cognitionEntriesForPrompt } from "./memory-cognition";
import { loadRecallStats } from "./memory-dynamics";
import { STYLE_MULTIPLIER, loadAssociationStyle, loadLinks, loadRuminationTendency } from "./memory-links";
import { kvGet } from "./kv-db";
import { changedMessages } from "./changed-messages";
import { withoutRetracted } from "./memory-revise";

/** 心情追蹤存的位置（見 mood-tracker；這裡直接讀，避免載入整個心情模組）。 */
const MOOD_TRACK_KEY = "float_char_mood_v1";

/**
 * 角色現在的情緒（情緒啟動用），每個角色都有：
 * - 開了心情評估、12 小時內評估過：用心情基調
 * - 否則：用最近 3 天記下的事的心情（不多呼叫模型）
 */
function currentEmotion(characterId: string, entries: MemoryEntry[], now: number): EmotionPoint | undefined {
    try {
        const raw = kvGet(MOOD_TRACK_KEY);
        const mood = (raw ? JSON.parse(raw) : {})?.[characterId] as { enabled?: boolean; baseline?: number; updatedAt?: number } | undefined;
        if (mood?.enabled && typeof mood.baseline === "number" && mood.updatedAt && now - mood.updatedAt <= 12 * 3_600_000) {
            return baselinePoint(mood.baseline);
        }
    } catch { /* 改用最近記下的心情 */ }
    return recentEmotion(entries, now);
}

/** 查詢只取最近的聊天原文尾端，太長的向量查詢反而失焦。 */
const QUERY_MAX_CHARS = 1200;

function buildQuery(currentContext: string): string {
    const text = currentContext.trim();
    return text.length > QUERY_MAX_CHARS ? text.slice(-QUERY_MAX_CHARS) : text;
}

/**
 * 用一段最近的原文查記憶時的查詢向量，算一次給好幾個角色共用（多人劇情）。
 * 沒開向量召回、沒設向量 API 或失敗回傳 null。
 */
export async function embedContextQuery(currentContext: string, config: MemoryConfig): Promise<number[] | null> {
    const query = buildQuery(currentContext);
    if (!config.vectorRecallEnabled || !query) return null;
    const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
    if (!embeddingApiConfig || !resolveEmbeddingModel(embeddingApiConfig)) return null;
    try {
        return (await generateEmbedding(query, embeddingApiConfig, { timeoutMs: RECALL_EMBEDDING_TIMEOUT_MS })) ?? null;
    } catch {
        return null;
    }
}

/**
 * 組提示詞時「長期記憶」和「核心記憶」總是同時各查一次，要讀的是同一份：同一刻發出的共用一次讀取。
 * 只在同一個同步段落內共用，下一刻就重讀，不會拿到寫入前的舊資料。
 */
const sameTickReads = new Map<string, Promise<MemoryEntry[]>>();
function loadEntriesForPrompt(characterId: string): Promise<MemoryEntry[]> {
    const shared = sameTickReads.get(characterId);
    if (shared) return shared;
    const read = loadMemoryEntries(characterId);
    sameTickReads.set(characterId, read);
    queueMicrotask(() => sameTickReads.delete(characterId));
    return read;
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
        /** 沒有對話的 App：最近幾件事（舊到新），每件各自查一次 */
        events?: string[];
        /** 已經算好的查詢向量（同一段文字查好幾個角色時共用，見 embedContextQuery）；null 表示算過但沒有 */
        sharedQueryEmbedding?: number[] | null;
        /** 角色、使用者、群成員的名字：點名時不算這些 */
        participantNames?: Array<string | undefined>;
    },
): Promise<MemoryEntry[]> {
    // 便利貼上的事跟核心記憶一起常駐，不占這裡的名額
    const now = Date.now();
    // 剛收回、還沒整理到的訊息牽涉到的記憶先不拿出來
    const loaded = withoutRetracted((await loadEntriesForPrompt(characterId)).filter(entry => entry.type === "long_term"), changedMessages(characterId));
    // 連結功能上線前的舊記憶：閒下來時一小批一小批補連結（只寫連結，不改記憶）
    scheduleLinkBackfill(characterId, loaded, { reload: () => loadMemoryEntriesByType(characterId, "long_term") });
    const allLongTerm = loaded.filter(entry => !isPinned(entry, now));
    // 事件盒：整合過的盒代表整盒參與排序，被想起時再展開盒裡最相關的幾條
    const longTermEntries = recallPool(allLongTerm);
    if (longTermEntries.length === 0) return [];

    const recallQuery = options?.history
        ? buildRecallQuery(options.history)
        : options?.events?.length ? buildEventRecallQuery(options.events) : null;
    const query = recallQuery ? recallQuery.userText : buildQuery(currentContext);
    let queryEmbedding: number[] | null = null;
    let queryRoutes: Array<{ embedding: number[]; weight: number }> | undefined;
    let boosts: Record<string, number> | undefined;
    let guaranteed: string[] | undefined;
    let guaranteedCap: number | undefined;
    let floors: Record<string, number> | undefined;
    if (recallQuery && options?.history) {
        // 點名必到：使用者最後連續說的話裡明確提到的人名、地名、物品，對得上的記憶保留名額（有上限）
        const names = (options.participantNames ?? []).filter((name): name is string => Boolean(name?.trim()));
        const signals = extractEntitySignals(currentUserBurst(options.history), allLongTerm, names);
        const cap = entityGuaranteeCap(config.longTermRecallLimit);
        if (signals.length > 0 && cap > 0) {
            // 多拿一倍候選，實際收哪幾條照這次的排序決定
            guaranteed = lookupEntityCandidates(signals, longTermEntries, allLongTerm, cap * 2).map(candidate => candidate.entry.id);
            guaranteedCap = cap;
        }
        // 接著說之前的事：本機輕量索引查事件盒，分數過門檻的盒墊高分數（不呼叫模型、不算向量）
        // 索引每次都順便檢查，過期就排到閒置時重建；這次還沒建好就跳過
        const index = getBoxLightIndex(characterId, allLongTerm);
        const continuation = analyzeContinuation(options.history, signals.length > 0);
        if (continuation.continuing && index) {
            const poolIds = new Set(longTermEntries.map(entry => entry.id));
            const boxes = lookupBoxCandidates(index, continuation.queries);
            for (const box of boxes) {
                if (!poolIds.has(box.entry.id)) continue;
                floors ??= {};
                floors[box.entry.id] = Math.max(floors[box.entry.id] ?? 0, continuationFloor(box, continuation.score));
            }
        }
    }
    if (recallQuery) {
        // 實體：提到記憶的標籤，每個 +0.25、最多 +0.4；日期：落在提到的那段時間 +0.25（話裡有主題時，今天／最近只 +0.02）
        boosts = {};
        for (const [id, count] of entityHits(recallQuery.userText, longTermEntries)) boosts[id] = Math.min(0.4, 0.25 * count);
        for (const [id, boost] of dateBoosts(recallQuery.userText, longTermEntries, Date.now())) boosts[id] = (boosts[id] ?? 0) + boost;
    }
    const embeddingApiConfig = config.vectorRecallEnabled && query
        ? resolveAuxiliaryApiConfig("embeddingApiConfigId")
        : null;
    // 回覆路徑上向量最多等 5 秒（整批和退回單查合計），向量服務卡住就退回不用向量的排序
    const started = Date.now();
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    if (canEmbed && recallQuery) {
        const vectors = await generateEmbeddings(recallQuery.routes.map(route => route.text), embeddingApiConfig!, { timeoutMs: RECALL_EMBEDDING_TIMEOUT_MS });
        if (vectors) queryRoutes = vectors.map((embedding, i) => ({ embedding, weight: recallQuery.routes[i].weight }));
    }
    const remaining = RECALL_EMBEDDING_TIMEOUT_MS - (Date.now() - started);
    // 整批失敗時只在剩下的時間夠（至少 1 秒）才單查一次；整批只有一路時單查也一樣，不重查
    const worthRetry = !recallQuery || recallQuery.routes.length > 1;
    if (!recallQuery && options?.sharedQueryEmbedding !== undefined) {
        queryEmbedding = options.sharedQueryEmbedding;
    } else if (canEmbed && !queryRoutes && worthRetry && remaining >= RECALL_RETRY_MIN_MS) {
        try {
            queryEmbedding = await generateEmbedding(query, embeddingApiConfig!, { timeoutMs: remaining });
        } catch {
            queryEmbedding = null;
        }
    }

    const rankOptions = {
        queryEmbedding,
        queryText: query,
        now: Date.now(),
        limit: config.longTermRecallLimit,
        tokenBudget: config.longTermTokenBudget,
        estimateTokens,
        recall: loadRecallStats(characterId),
        links: loadLinks(characterId),
        linkWeights: STYLE_MULTIPLIER[loadAssociationStyle(characterId)],
        emotion: currentEmotion(characterId, allLongTerm, now),
        rng: Math.random,
        ruminationChance: ruminationChance(loadRuminationTendency(characterId)),
        queryRoutes,
        boosts,
        floors,
        guaranteed,
        guaranteedCap,
    };
    const reranked = query ? await rerankCandidates(longTermEntries, query, rankOptions) : null;
    const ranked = reranked ?? rankLongTermMemories(longTermEntries, rankOptions);
    return expandRecalledBoxes(ranked, allLongTerm, queryEmbedding ?? queryRoutes?.[0]?.embedding ?? null, config.longTermTokenBudget, estimateTokens);
}

/**
 * 有設重排序 API 時：照原本規則先挑前 50 條，重排後再依條數與預算取用（反芻照舊）。
 * 沒設、失敗或逾時回傳 null，呼叫端照原本的排序。
 */
async function rerankCandidates(
    entries: MemoryEntry[],
    query: string,
    options: Parameters<typeof rankLongTermMemories>[1],
): Promise<MemoryEntry[] | null> {
    const rerankConfig = resolveRerankApiConfig();
    if (!isRerankReady(rerankConfig)) return null;
    const candidates = rankLongTermMemories(entries, { ...options, limit: RERANK_CANDIDATES, tokenBudget: Number.MAX_SAFE_INTEGER, rng: undefined });
    if (candidates.length < 2) return null;
    const scores = await requestRerank(rerankConfig, query, candidates.map(entry => entry.content));
    if (!scores) return null;
    // 點名必到的排最前面，重排序不會把它擠掉
    const ordered = putGuaranteedFirst(orderAfterRerank(candidates, scores, options.boosts), options.guaranteed, options.guaranteedCap);
    const picked = takeWithinBudget(ordered, options.limit, options.tokenBudget, options.estimateTokens);
    const ruminate = options.rng ? pickRumination(entries, new Set(picked.map(entry => entry.id)), options.rng, options.ruminationChance) : null;
    if (ruminate) {
        // 點名必到的（排在最前面那幾條）不會被反芻換掉
        const named = new Set(options.guaranteed ?? []);
        const kept = new Set(picked.filter(entry => named.has(entry.id)).slice(0, options.guaranteedCap ?? named.size).map(entry => entry.id));
        if (picked.length >= options.limit) {
            let at = picked.length - 1;
            while (at >= 0 && kept.has(picked[at].id)) at--;
            if (at >= 0) picked.splice(at, 1);
        }
        const used = picked.reduce((sum, entry) => sum + options.estimateTokens(entry.content) + 4, 0);
        if (picked.length < options.limit && used + options.estimateTokens(ruminate.content) + 4 <= options.tokenBudget) picked.push(ruminate);
    }
    return picked;
}

/**
 * 核心記憶：手動與外部寫入的全部保留，自動整理的只取最新一版（舊版留在記憶庫可回看）。
 * 常駐認知層附在核心記憶後面一起注入。
 */
export async function retrieveCoreMemoriesForPrompt(
    characterId: string,
    config: MemoryConfig,
): Promise<MemoryEntry[]> {
    const entries = withoutRetracted(await loadEntriesForPrompt(characterId), changedMessages(characterId));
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
            content: `【近期要記得】${pinned.map(entry => pinTextForPrompt(entry, now)).join("；")}`,
            metadata: { pinnedEntries: pinned.map(entry => ({ id: entry.id, content: entry.content })) },
        });
    }
    if (coreEntries.length === 0 && cognition.length === 0) return [];

    const sorted = [...coreEntries].sort((a, b) => {
        const aDate = String(a.metadata?.eventDate ?? a.updatedAt ?? a.createdAt);
        const bDate = String(b.metadata?.eventDate ?? b.updatedAt ?? b.createdAt);
        return bDate.localeCompare(aDate);
    });

    // 便利貼先占預算（近期要記得的事不能因為核心記憶太多被擠掉），輸出順序照舊放最後
    const pinsEntry = cognition.find(isPinsDigestEntry);
    const rest = [...sorted, ...cognition.filter(entry => entry !== pinsEntry)];
    if (!pinsEntry) return fillByBudget(rest, config.coreMemoryTokenBudget);
    const picked = fillByBudget([pinsEntry, ...rest], config.coreMemoryTokenBudget);
    return picked[0] === pinsEntry ? [...picked.slice(1), pinsEntry] : picked;
}

/** 便利貼寫了「明天、下週三」又沒寫日期時，隔天起附上記下的日子，免得過幾天還當成明天。只改送出的文字，不改存檔。 */
export function pinTextForPrompt(entry: MemoryEntry, now: number): string {
    const at = new Date(entry.createdAt);
    if (!Number.isFinite(at.getTime()) || at.toDateString() === new Date(now).toDateString()) return entry.content;
    if (!/今天|今晚|今早|明天|明早|明晚|後天|昨天|這週|本週|下週|這禮拜|下禮拜|下星期|這星期|週末|這個月|下個月/.test(entry.content)) return entry.content;
    if (/\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}/.test(entry.content)) return entry.content;
    return `${entry.content}（${at.getMonth() + 1}/${at.getDate()} 記的）`;
}

/** 便利貼那一條（retrieveCoreMemoriesForPrompt 併進來的「近期要記得」）。 */
export function isPinsDigestEntry(entry: MemoryEntry): boolean {
    return entry.id.startsWith("mem_pins_");
}

/** 照順序放進預算；放不下的那條跳過，後面短的還有機會。 */
function fillByBudget(entries: MemoryEntry[], budget: number): MemoryEntry[] {
    const result: MemoryEntry[] = [];
    let used = 0;
    for (const entry of entries) {
        const tokens = estimateTokens(entry.content) + 4;
        if (used + tokens > budget) continue;
        result.push(entry);
        used += tokens;
    }
    return result;
}
