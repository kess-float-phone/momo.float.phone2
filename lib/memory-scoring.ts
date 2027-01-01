// lib/memory-scoring.ts
// Pure helpers for memory retrieval and summarization: scoring, tolerant JSON parsing, de-duplication.
// No browser or storage access here, so these can be checked in isolation.

import { isAct, type Act } from "./memory-state";
import { isHowKnown, mergeHowKnown } from "./memory-how-known";
import type { MemoryCategory, MemoryEntry } from "./memory-types";
import { memoryEventIso, memoryEventTime } from "./memory-event-time";
import { isMemoryCategory } from "./memory-types";
import type { LinkMap } from "./memory-links";
import { saysDifferentThing } from "./memory-same-thing";
import type { EmotionPoint, MemoryMood, MemoryRoom } from "./memory-rooms";
import { ROOM_WEIGHTS, isDormant, isMemoryMood, isMemoryRoom, isPinned, pickRumination, pinnedUntilOf, primingMultiplier, roomDecay, scoringRoom } from "./memory-rooms";

export type ScoreWeights = { similarity: number; recency: number; importance: number };

/** 相關度＝向量 85%＋關鍵字 15%；沒有查詢向量時相關度就是關鍵字分數。 */
export const VECTOR_WEIGHT = 0.85;
export const KEYWORD_WEIGHT = 0.15;
/** 時近分數低於這個值（大約放了 100 天）就不再看時近，那份權重平分給相關度與重要度。 */
export const STALE_RECENCY = 0.1;

/**
 * 照房間權重算一條記憶的分數（見 memory-rooms 的 ROOM_WEIGHTS）：
 * 相關度 × 相關權重＋時近 × 時近權重＋重要度 × 重要權重。
 * 很舊的記憶（時近 < 0.1）時近那份權重一半給相關度、一半給重要度，免得又準又重要的舊事被時間吃掉。
 */
export function roomWeightedScore(room: MemoryRoom, relevance: number, recency: number, importance: number): number {
    const w = ROOM_WEIGHTS[room];
    let similarity = w.similarity;
    let recencyWeight = w.recency;
    let importanceWeight = w.importance;
    if (recencyWeight > 0 && recency < STALE_RECENCY) {
        similarity += recencyWeight / 2;
        importanceWeight += recencyWeight / 2;
        recencyWeight = 0;
    }
    return similarity * relevance + recencyWeight * recency + importanceWeight * importance;
}

/** 向量與關鍵字合成的相關度（0～1）。 */
export function hybridRelevance(similarity: number, keyword: number): number {
    return VECTOR_WEIGHT * clamp01(similarity) + KEYWORD_WEIGHT * clamp01(keyword);
}

/** 關鍵字：英數字詞＋中日韓兩字一組。 */
export function keywordTokens(text: string): Set<string> {
    const lower = text.toLowerCase();
    const tokens = new Set<string>(lower.match(/[a-z0-9]{2,}/g) ?? []);
    for (const seg of lower.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]+/g) ?? []) {
        if (seg.length === 1) continue;
        for (let i = 0; i < seg.length - 1; i++) tokens.add(seg.slice(i, i + 2));
    }
    return tokens;
}

// 記憶的關鍵字只算一次：用 id＋更新時間當鍵，內容改了自然重算。
const entryTokenCache = new Map<string, Set<string>>();
function entryTokens(entry: MemoryEntry): Set<string> {
    const key = `${entry.id}|${entry.updatedAt ?? entry.createdAt}`;
    let tokens = entryTokenCache.get(key);
    if (!tokens) {
        if (entryTokenCache.size > 5000) entryTokenCache.clear();
        tokens = keywordTokens(`${entry.content} ${(entry.tags ?? []).join(" ")}`);
        entryTokenCache.set(key, tokens);
    }
    return tokens;
}

/**
 * 每條記憶的關鍵字分數（0～1）：記憶裡有幾個詞出現在最近的聊天裡。
 * 太多記憶都有的詞（例如「今天」「我們」）不算，只留人名、地名這類少見的詞；命中 2 個就滿分。
 */
export function keywordScores(queryTokens: Set<string>, entries: MemoryEntry[]): number[] {
    if (queryTokens.size === 0) return entries.map(() => 0);
    const matches = entries.map(entry => {
        const hit: string[] = [];
        for (const token of entryTokens(entry)) if (queryTokens.has(token)) hit.push(token);
        return hit;
    });
    const df = new Map<string, number>();
    for (const hit of matches) for (const token of hit) df.set(token, (df.get(token) ?? 0) + 1);
    const maxDf = Math.max(2, Math.floor(entries.length * 0.1));
    return matches.map(hit => {
        const rare = hit.filter(token => (df.get(token) ?? 0) <= maxDf).length;
        return clamp01(rare / 2);
    });
}

/** 時近性半衰期：30 天前的記憶時近分數剩一半。 */
const RECENCY_HALF_LIFE_DAYS = 30;

export function cosine(a: number[], b: number[]): number {
    if (!a.length || a.length !== b.length) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if (!na || !nb) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function recencyScore(iso: string | undefined, now: number): number {
    const time = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(time)) return 0;
    const days = Math.max(0, (now - time) / 86_400_000);
    return Math.pow(0.5, days / RECENCY_HALF_LIFE_DAYS);
}

/** 重要度 0–1 對應 1–5 級；沒有記的算 3 */
export function importanceToLevel(importance: number | undefined): number {
    const value = typeof importance === "number" && Number.isFinite(importance) ? importance : 0.5;
    return Math.min(5, Math.max(1, Math.round(value * 4) + 1));
}

function clamp01(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** 想起紀錄：在幾個不同的日子被想起、最後一次是什麼時候（毫秒）。 */
export type RecallInfo = { days: number; last: number };


/** 已經被消化成心得的原記憶：分數打折，讓心得排前面（原記憶還在，記憶庫看得到）。 */
export function isDigestedMemory(entry: MemoryEntry): boolean {
    return Boolean(entry.metadata?.digestedInto);
}

/**
 * 衰減晉升後的重要度（不改寫記憶本身，只在排序時用）：
 * - 晉升：在不同的日子被想起越多次越重要，每天 +0.04，最多 +0.2
 * - 衰減：依房間每小時打折（從建立或最後一次被想起算起，見 memory-rooms）；我自己、放不下、盼著不會淡
 * - 消化過的原記憶、沉下去的記憶各打五折
 */
export function effectiveImportance(entry: MemoryEntry, recall: RecallInfo | undefined, now: number): number {
    let value = clamp01(entry.importance);
    if (recall && recall.days > 0) value += Math.min(0.2, recall.days * 0.04);
    value *= roomDecay(entry, recall?.last, now, recall?.days);
    if (isDigestedMemory(entry)) value *= 0.5;
    if (isDormant(entry)) value *= 0.5;
    return clamp01(value);
}

/** 時近性：建立時間和最後一次被想起（打七折）取較高的；消化過的原記憶打五折。 */
export function effectiveRecency(entry: MemoryEntry, recall: RecallInfo | undefined, now: number): number {
    // 看事情發生的時間（沒有記發生時間的舊記憶照舊用建立時間）
    let value = recencyScore(memoryEventIso(entry), now);
    if (recall?.last) value = Math.max(value, 0.7 * recencyScore(new Date(recall.last).toISOString(), now));
    if (isDigestedMemory(entry)) value *= 0.5;
    return value;
}

/** 向量相似度達到這個值就算相關，可以順著帶出來。 */
const LINK_SIMILARITY = 0.82;

/**
 * 連結擴散：排在最前面的幾條記憶，順著連結把相關的記憶也往前帶。
 * - 存下來的連結（時間、心情、人事、因果，見 memory-links）：強度 × 聯想方式的倍率
 * - 向量很像（現算）：相似度 × 「相似」倍率；有同一個少見標籤也算
 * 帶出的條數不超過 maxExtra；只在本來就有查詢線索（向量或關鍵字命中）時用。
 */
export function spreadLinkedMemories(
    ordered: MemoryEntry[],
    seedCount: number,
    maxExtra: number,
    links?: LinkMap,
    linkWeights?: Partial<Record<string, number>>,
): MemoryEntry[] {
    if (ordered.length <= seedCount || maxExtra <= 0) return ordered;
    const seeds = ordered.slice(0, seedCount);
    const tagCount = new Map<string, number>();
    for (const entry of ordered) {
        for (const tag of new Set((entry.tags ?? []).map(normalizeForDedup).filter(Boolean))) {
            tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
        }
    }
    const maxTagDf = Math.max(2, Math.floor(ordered.length * 0.1));
    const seedTags = new Set<string>();
    for (const seed of seeds) {
        for (const tag of seed.tags ?? []) {
            const key = normalizeForDedup(tag);
            if (key && (tagCount.get(key) ?? 0) <= maxTagDf) seedTags.add(key);
        }
    }
    const weightOf = (type: string) => linkWeights?.[type] ?? 0.5;
    const linked: Array<{ entry: MemoryEntry; strength: number }> = [];
    for (const entry of ordered.slice(seedCount)) {
        if (isDigestedMemory(entry) || isDormant(entry)) continue;
        let similar = 0;
        if (entry.embedding?.length) {
            for (const seed of seeds) {
                if (!seed.embedding?.length) continue;
                const sim = cosine(seed.embedding, entry.embedding);
                if (sim >= LINK_SIMILARITY) similar = Math.max(similar, sim);
            }
        }
        if (similar === 0 && seedTags.size > 0
            && (entry.tags ?? []).some(tag => seedTags.has(normalizeForDedup(tag)))) {
            similar = 0.8;
        }
        let strength = similar * weightOf("similar") * 2;
        if (links) {
            for (const seed of seeds) {
                const link = links[seed.id < entry.id ? `${seed.id}|${entry.id}` : `${entry.id}|${seed.id}`];
                if (link) strength = Math.max(strength, link.s * weightOf(link.t) * 2);
            }
        }
        // 強度門檻：避免很弱的連結把不相干的記憶拉進來
        if (strength >= 0.6) linked.push({ entry, strength });
    }
    if (linked.length === 0) return ordered;
    const extra = linked.sort((a, b) => b.strength - a.strength).slice(0, maxExtra).map(item => item.entry);
    const extraIds = new Set(extra.map(entry => entry.id));
    return [...seeds, ...extra, ...ordered.slice(seedCount).filter(entry => !extraIds.has(entry.id))];
}

/**
 * 分數一樣時誰先：重要的、事情比較近的、最後看編號。後面每一步都是穩定排序，先排成這樣，讀出來的順序就不會影響結果。
 */
export function byWorth(entries: readonly MemoryEntry[]): MemoryEntry[] {
    return entries.map(entry => ({ entry, at: memoryEventTime(entry) || 0 }))
        .sort((a, b) => b.entry.importance - a.entry.importance || b.at - a.at || (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0))
        .map(item => item.entry);
}

export type RankOptions = {
    queryEmbedding?: number[] | null;
    /** 最近幾則聊天原文，用來比對關鍵字（人名、地名） */
    queryText?: string;
    now: number;
    limit: number;
    tokenBudget: number;
    estimateTokens: (text: string) => number;
    /** 每條記憶的想起紀錄（id → 紀錄），用於衰減晉升 */
    recall?: Record<string, RecallInfo>;
    /** 存下來的記憶連結與聯想方式倍率，用於連結擴散 */
    links?: LinkMap;
    linkWeights?: Partial<Record<string, number>>;
    /** 角色現在的情緒座標：記憶心情越接近，分數乘越多（最多 ×1.3，情緒啟動） */
    emotion?: EmotionPoint;
    /** 反芻用的亂數（0～1）；沒給就不反芻 */
    rng?: () => number;
    /** 反芻機率（見 ruminationChance）；沒給用預設傾向 */
    ruminationChance?: number;
    /** 多路查詢向量（每則使用者訊息一路、角色上一句一路）：相似度取各路「比重 × 相似度」最高的 */
    queryRoutes?: Array<{ embedding: number[]; weight: number }>;
    /** 明確線索加分（記憶 id → 加多少）：使用者提到記憶的標籤、日期落在記憶那段時間 */
    boosts?: Record<string, number>;
    /** 分數至少墊到這裡（記憶 id → 下限）：接著說的那件事（見 memory-event-continuation） */
    floors?: Record<string, number>;
    /** 點名必到的候選（見 memory-entity-recall）：照這次的排序取前 guaranteedCap 條先保留名額；反芻也不會把它換掉 */
    guaranteed?: string[];
    /** 點名必到最多幾條（沒給就是候選全部） */
    guaranteedCap?: number;
    /** 診斷用：排好的名次和被反芻換掉的那條（只看，不影響結果） */
    report?: (info: { by: "vector" | "keyword" | "time"; ordered: MemoryEntry[]; swapped?: string; noRoom?: ReadonlySet<string> }) => void;
};

/** 連結擴散最多額外帶出幾條 */
export const MAX_LINKED_EXTRA = 5;

/** 連結擴散帶出的條數：扣掉點名必到的名額後的三分之一，最多 5 條。 */
export function linkedExtraCount(limit: number, guaranteedCount = 0): number {
    return Math.min(MAX_LINKED_EXTRA, Math.max(0, Math.floor((limit - guaranteedCount) / 3)));
}

/**
 * 選出要注入的長期記憶。
 * - 有查詢向量：相關度＝向量 85%＋關鍵字 15%，再照房間權重跟時近性、重要度合成（見 roomWeightedScore）；
 *   沒有向量的記憶相似度記 0，仍可靠關鍵字、時近與重要度入選。
 * - 沒有查詢向量、但有關鍵字或明確線索：相關度只看關鍵字，一樣照房間權重。
 * - 什麼線索都沒有：照時間由新到舊。
 * 點名必到（guaranteed）先保留名額；接著說的盒（floors）分數至少墊到下限，仍跟其他記憶一起排。
 * 同一分類最多佔一半名額，避免某一類洗版；名額沒用完時再依序補滿。
 */
export function rankLongTermMemories(given: MemoryEntry[], options: RankOptions): MemoryEntry[] {
    const entries = byWorth(given);
    const { queryText, now, limit, tokenBudget, estimateTokens, recall, links, linkWeights, rng, boosts, floors } = options;
    const routes = options.queryRoutes?.filter(route => route.embedding.length > 0) ?? [];
    const queryEmbedding = options.queryEmbedding ?? (routes.length ? routes[0].embedding : null);
    const similarityOf = (entry: MemoryEntry): number => {
        if (!entry.embedding?.length) return 0;
        if (routes.length === 0) return clamp01(cosine(queryEmbedding!, entry.embedding));
        let best = 0;
        for (const route of routes) best = Math.max(best, route.weight * clamp01(cosine(route.embedding, entry.embedding)));
        return best;
    };
    const boostOf = (entry: MemoryEntry) => boosts?.[entry.id] ?? 0;
    const recallOf = (entry: MemoryEntry) => recall?.[entry.id];
    if (entries.length === 0 || limit <= 0 || tokenBudget <= 0) return [];

    const queryTokens = queryText ? keywordTokens(queryText) : new Set<string>();
    let ordered: MemoryEntry[];
    let hasQuerySignal = false;
    const primed = (entry: MemoryEntry, score: number) => score * primingMultiplier(entry, options.emotion);
    const floorOf = (entry: MemoryEntry) => floors?.[entry.id] ?? 0;
    // 每個房間看重的不一樣（見 memory-rooms 的 ROOM_WEIGHTS）；有向量時相關度＝向量 85%＋關鍵字 15%，沒有就只看關鍵字
    const scoreAll = (relevanceOf: (entry: MemoryEntry, i: number) => number) => entries
        .map((entry, i) => {
            const base = boostOf(entry) + primed(entry, roomWeightedScore(scoringRoom(entry, now, recallOf(entry)?.days), relevanceOf(entry, i),
                effectiveRecency(entry, recallOf(entry), now), effectiveImportance(entry, recallOf(entry), now)));
            return { entry, score: Math.max(base, floorOf(entry)) };
        })
        .sort((a, b) => b.score - a.score)
        .map(item => item.entry);
    if (queryEmbedding && queryEmbedding.length > 0) {
        hasQuerySignal = true;
        const keywordHits = keywordScores(queryTokens, entries);
        ordered = scoreAll((entry, i) => hybridRelevance(similarityOf(entry), keywordHits[i]));
    } else {
        const keywordHits = keywordScores(queryTokens, entries);
        if (keywordHits.some(score => score > 0) || entries.some(entry => boostOf(entry) > 0)) {
            hasQuerySignal = true;
            ordered = scoreAll((_entry, i) => keywordHits[i]);
        } else {
            // 沒有查詢線索：照時間由新到舊，消化過的原記憶排到最後；接著說的盒（有下限的）放最前面，其餘順序不變
            ordered = [...entries].sort((a, b) =>
                floorOf(b) - floorOf(a)
                || Number(isDigestedMemory(a) || isDormant(a)) - Number(isDigestedMemory(b) || isDormant(b))
                || b.createdAt.localeCompare(a.createdAt));
        }
    }
    // 點名必到：候選照這次的排序取前幾條
    const candidateIds = new Set(options.guaranteed ?? []);
    const guaranteedOrder = candidateIds.size
        ? ordered.filter(entry => candidateIds.has(entry.id)).slice(0, options.guaranteedCap ?? candidateIds.size)
        : [];
    if (hasQuerySignal) {
        const extra = linkedExtraCount(limit, guaranteedOrder.length);
        if (extra > 0) ordered = spreadLinkedMemories(ordered, Math.min(3, limit), extra, links, linkWeights);
    }

    const perCategoryCap = Math.max(1, Math.ceil(limit / 2));
    const picked: MemoryEntry[] = [];
    const pickedIds = new Set<string>();
    const perCategory = new Map<string, number>();
    let used = 0;
    /** 輪到時字數放不下的（說明原因用） */
    const noRoom = new Set<string>();

    const tryPick = (entry: MemoryEntry, respectCap: boolean): boolean => {
        if (picked.length >= limit || pickedIds.has(entry.id)) return false;
        const key = entry.category ?? "";
        if (respectCap && key && (perCategory.get(key) ?? 0) >= perCategoryCap) return false;
        const tokens = estimateTokens(entry.content) + 4;
        if (used + tokens > tokenBudget) { noRoom.add(entry.id); return false; }
        picked.push(entry);
        pickedIds.add(entry.id);
        perCategory.set(key, (perCategory.get(key) ?? 0) + 1);
        used += tokens;
        return true;
    };

    // 點名必到的先拿名額（不受同類上限限制，只受條數與預算限制）
    const guaranteedIds = new Set<string>();
    for (const entry of guaranteedOrder) if (tryPick(entry, false)) guaranteedIds.add(entry.id);
    for (const entry of ordered) tryPick(entry, true);
    for (const entry of ordered) tryPick(entry, false);
    let swapped: string | undefined;
    // 反芻：偶爾想起一件還放不下的事（名額滿了就換掉最後一條不是點名必到的）
    if (rng) {
        const ruminate = options.ruminationChance === undefined
            ? pickRumination(entries, pickedIds, rng)
            : pickRumination(entries, pickedIds, rng, options.ruminationChance);
        if (ruminate) {
            const cost = estimateTokens(ruminate.content) + 4;
            if (picked.length >= limit) {
                let at = picked.length - 1;
                while (at >= 0 && guaranteedIds.has(picked[at].id)) at--;
                // 換了也放不下就不換，留原本選好的
                if (at >= 0 && used - (estimateTokens(picked[at].content) + 4) + cost <= tokenBudget) {
                    const [dropped] = picked.splice(at, 1);
                    used -= estimateTokens(dropped.content) + 4;
                    swapped = dropped.id;
                }
            }
            if (picked.length < limit && used + cost <= tokenBudget) picked.push(ruminate);
        }
    }
    options.report?.({ by: queryEmbedding && queryEmbedding.length > 0 ? "vector" : hasQuerySignal ? "keyword" : "time", ordered, swapped, noRoom });
    return picked;
}

/**
 * 把點名必到的排到最前面（重排序之後用）：候選照目前的順序取前 cap 條放前面，其餘照原順序。
 */
export function putGuaranteedFirst<T extends { id: string }>(ordered: T[], guaranteed: readonly string[] | undefined, cap?: number): T[] {
    if (!guaranteed?.length) return ordered;
    const ids = new Set(guaranteed);
    const head = ordered.filter(item => ids.has(item.id)).slice(0, cap ?? ids.size);
    const headIds = new Set(head.map(item => item.id));
    return [...head, ...ordered.filter(item => !headIds.has(item.id))];
}

/**
 * 模型給的重要度換成 0～1：提示詞要的是 1（瑣碎）到 5（非常重要）的整數，1 → 0、5 → 1。
 * 只有小於 1 的小數才當成已經是 0～1 的分數。之前把 1 當成 0～1 的滿分，瑣碎的事反而變成最重要。
 */
const isBlank = (value: unknown): boolean => value === null || value === undefined || (typeof value === "string" && !value.trim());
export function importanceFromLevel(value: unknown, scale?: ImportanceScale): number {
    // 沒給（null、空字串）不是 0 分
    const level = isBlank(value) ? NaN : Number(value);
    if (!Number.isFinite(level)) return 0.5;
    if (scale === "unit") return clamp01(level);
    if (level >= 1) return clamp01((Math.round(Math.min(level, 5)) - 1) / 4);
    return clamp01(level);
}

export type ImportanceScale = "unit" | "level";

/**
 * 一整批的重要度用哪種刻度：有任何一個大於 1 就是 1～5（夾了 3.5 或 0 也一樣）；
 * 都不超過 1 時，有小數或 0 才是 0～1（自訂提示詞可能這樣要）。沒給的不算。同一批一起判斷，免得 0～1 的 1.0 被當成「1 瑣碎」。
 */
export function importanceScaleOf(values: unknown[]): ImportanceScale {
    const numbers = values.filter(value => !isBlank(value)).map(Number).filter(Number.isFinite);
    if (numbers.some(n => n > 1)) return "level";
    return numbers.some(n => n === 0 || !Number.isInteger(n) || n < 1) ? "unit" : "level";
}

/** 拿掉結尾多的逗號；引號裡的正文（可能剛好寫著「[蘋果,]」）不動 */
const dropTrailingCommas = (json: string) => json.replace(/"[^"\\]*(?:\\[\s\S][^"\\]*)*"|,\s*(?=[\]}])/g, match => match[0] === '"' ? match : "");

/** 最外層陣列裡的物件都寫完整，只有最後一個物件跟結尾的 ] 之間多了雜字（}}銷]）：去掉雜字。別種壞法、沒寫完的回 null */
function withoutTailJunk(list: string): string | null {
    const stack: string[] = [];
    let last = -1;
    for (const hit of list.matchAll(/"[^"\\]*(?:\\[\s\S][^"\\]*)*(?:"|$)|[[\]{}]/g)) {
        const mark = hit[0];
        if (mark === "[" || mark === "{") { stack.push(mark); continue; }
        if (mark !== "]" && mark !== "}") { if (stack.length === 1) last = -1; continue; }
        if (stack.pop() !== (mark === "]" ? "[" : "{")) return null;
        if (stack.length === 1) last = mark === "}" ? hit.index + 1 : -1;
        if (!stack.length) return last > 0 && hit.index === list.length - 1 ? `${list.slice(0, last)}]` : null;
    }
    return null;
}

/** 從模型輸出裡挖出 JSON（容忍程式碼框、前後多餘文字、結尾多一個逗號）。 */
export function extractJson(text: string, open: "[" | "{"): unknown {
    const close = open === "[" ? "]" : "}";
    let body = text.trim().replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
    const start = body.indexOf(open);
    const end = body.lastIndexOf(close);
    if (start < 0 || end <= start) return undefined;
    body = body.slice(start, end + 1);
    const candidates = [body];
    // 前面的說明裡也有方括號（例如提到 [M3]）：改從真的像物件陣列的地方開始
    const list = open === "[" ? body.search(/\[\s*\{/) : -1;
    if (list > 0) candidates.push(body.slice(list));
    for (const candidate of candidates.flatMap(text => [text, dropTrailingCommas(text)])) {
        try {
            return JSON.parse(candidate);
        } catch { /* try next */ }
    }
    for (const candidate of open === "[" ? candidates : []) {
        const fixed = withoutTailJunk(candidate);
        if (fixed) try { return JSON.parse(fixed); } catch { /* 不是只多雜字：照舊當成讀不懂 */ }
    }
    return undefined;
}

export type SummaryItem = {
    content: string;
    importance: number;   // 0-1
    category?: MemoryCategory;
    tags: string[];
    room?: MemoryRoom;
    mood?: MemoryMood;
    /** 便利貼：接下來幾天要記得（1～30） */
    pinDays?: number;
    /** 跟上面哪幾條舊記憶是同一件事（M1、M2…） */
    olds?: string[];
    /** 或跟這批輸出裡前面第幾條（從 1 數） */
    oldNew?: number;
    /** 跟那條的關係，只有模型判斷，程式不另外猜（見 memory-state） */
    act?: Act;
    /** 舊的那條裡，跟這次沒關係、還成立的其他事：一件一句。沒寫這一欄的不知道有沒有 */
    /** 從要改的那條舊記憶照抄的一小段：核對代號有沒有指對 */
    was?: string[];
    rest?: Array<{ content: string; open: boolean }>;
    /** 這條裡還有沒做完、還在等的事 */
    open?: boolean;
    /** 過敏、身體狀況、不要提的事：一定要留著 */
    keep?: boolean;
    /** 只屬於兩個人私下的親密內容：有別人在的場合不帶（見 memory-private-scale） */
    private?: boolean;
    /** 這件事發生在哪一天（YYYY-MM-DD，模型寫的；summarizer 再檢查是否在這批時間內） */
    date?: string;
    /** 提到的專有名稱（人名、寵物、地名…），點名比對時當標籤用；最多 12 個 */
    entities?: string[];
    /** 那件事的名稱（事件盒標題） */
    eventTitle?: string;
    /** 出處：代號和原話（見 memory-facts） */
    proof?: ProofRef[];
    /** 怎麼知道的（見 memory-how-known） */
    howKnown?: string;
    /** 上次沒存進去、這次照原話重寫的是哪一條（R1、R2…） */
    retry?: string;
};

export type ProofRef = { code: string; quote: string };

/** 出處：[["T3","原話"]]，也收 {id,quote} 和只有一組的寫法 */
function parseProof(value: unknown): ProofRef[] {
    if (!Array.isArray(value)) return [];
    const list = value.length === 2 && value.every(item => typeof item === "string") ? [value] : value;
    return list.flatMap((raw): ProofRef[] => {
        const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
        const [code, quote] = Array.isArray(raw) ? raw : [record.id ?? record.code, record.quote ?? record.text];
        const id = String(code ?? "").replace(/[\[\]\s]/g, "").toUpperCase();
        return id && typeof quote === "string" && quote.trim() ? [{ code: id, quote: quote.trim() }] : [];
    }).slice(0, 6);
}

/**
 * 一條的內容。同一份裡有的寫對、有的把欄位名寫成 text 這類：寫錯的也收。
 * 整份都寫錯就不猜，照舊當成讀不懂、下次重來。
 */
function itemText(raw: unknown, loose: boolean): string {
    if (typeof raw === "string") return loose ? raw.trim() : "";
    if (!raw || typeof raw !== "object") return "";
    const record = raw as Record<string, unknown>;
    for (const key of loose ? ["content", "text", "memory", "內容", "記憶"] : ["content"]) if (typeof record[key] === "string" && (record[key] as string).trim()) return (record[key] as string).trim();
    return "";
}

const someRight = (data: readonly unknown[]) => data.some(raw => itemText(raw, false));

/** 模型回的裡面有幾條讀不出內容（空的 {} 不算） */
export function countUnreadableItems(text: string): number {
    const data = extractJson(text, "[");
    return Array.isArray(data) ? data.filter(raw => raw && typeof raw === "object" && Object.keys(raw).length > 0 && typeof (raw as Record<string, unknown>).revise !== "string" && typeof (raw as Record<string, unknown>).box !== "string" && !("temperament" in raw) && !itemText(raw, true)).length : 0;
}

/** 清單裡的文字：只收字串和數字，空的、物件這類不轉成字 */
const textList = (value: unknown): string[] => Array.isArray(value)
    ? Array.from(new Set(value.filter(item => typeof item === "string" || typeof item === "number").map(item => String(item).trim()).filter(Boolean)))
    : [];

/** 前 max 個字切在哪裡：剛好在一顆表情（含連起來的）中間就往前移，不留半個字元 */
export function safeCutAt(text: string, max: number): number {
    if (text.length <= max) return text.length;
    const joined = (at: number) => /^(?:[\uDC00-\uDFFF\u200D\uFE0F]|\uD83C[\uDFFB-\uDFFF])/.test(text.slice(at, at + 2)) || text[at - 1] === "\u200D";
    let at = max;
    while (at > 0 && joined(at)) at--;
    return at || max;
}

/** 記憶庫編輯一條最多幾個字 */
export const MEMORY_ITEM_MAX_CHARS = 3000;
/** 太長的一條照句子拆開：第一段留在原位（別條用序號指它），後面的接在最後 */
export function splitLongItems(items: SummaryItem[], max = MEMORY_ITEM_MAX_CHARS): SummaryItem[] {
    const extra: SummaryItem[] = [];
    const first = items.map(item => {
        if (item.content.length <= max) return item;
        const parts: string[] = [];
        for (const sentence of item.content.match(/[^。！？!?\n]+[。！？!?」』]*\n*|\n+/g) ?? [item.content]) for (let rest = sentence; rest;) {
            const last = parts.length - 1;
            if (last >= 0 && parts[last].length + rest.length <= max) { parts[last] += rest; break; }
            const cut = safeCutAt(rest, max);
            parts.push(rest.slice(0, cut));
            rest = rest.slice(cut);
        }
        const { olds: _olds, oldNew: _oldNew, act: _act, rest: _rest, eventTitle: _title, ...shared } = item;
        extra.push(...parts.slice(1).map(part => ({ ...shared, content: part.trim() })).filter(part => part.content));
        return { ...item, content: parts[0].trim() };
    });
    return [...first, ...extra];
}

/** 跟舊記憶的關係。以前的寫法（correct、repeat_of、same_event）照樣讀得懂：自己改過的提示詞可能還在用 */
function relationOf(record: Record<string, unknown>, rawIndex: number, itemNo: ReadonlyMap<number, number>): Pick<SummaryItem, "olds" | "oldNew" | "act"> {
    const codes = (value: unknown) => (Array.isArray(value) ? value : [value]).filter((one): one is string => typeof one === "string").map(one => one.replace(/[\[\]\s]/g, "").toUpperCase());
    const read = (value: unknown, act: Act) => {
        const list = codes(value), olds = [...new Set(list.filter(code => /^M\d+$/.test(code)))];
        // 只能指向這條前面、真的有收進來的條目
        const no = list.filter(code => /^#\d+$/.test(code)).map(code => Number(code.slice(1))).find(one => one <= rawIndex && itemNo.has(one));
        return olds.length ? { olds, act } : no ? { oldNew: itemNo.get(no)!, act } : {};
    };
    if (isAct(record.act)) return read(record.old, record.act);
    const old = read(record.old ?? record.correct, "update");
    if (old.act) return old;
    const fact = typeof record.new_fact === "string" ? record.new_fact.trim() : "";
    const again = read(record.repeat_of, fact ? "related" : "same");
    return again.act ? again : read(record.same_event, "related");
}

/**
 * 解析總結模型輸出的 JSON 陣列。整段解析不出來回傳 null（呼叫端整批不入庫）；
 * 個別欄位不合規就修正或略過該條。陣列是空的才代表「沒有可記的」（回傳 []）；
 * 陣列裡有東西卻一條都用不了（欄位名不對、抓錯陣列）也算解析失敗，回傳 null，免得那段事件被跳過。
 */
export function parseSummaryItems(text: string): SummaryItem[] | null {
    const data = extractJson(text, "[");
    if (!Array.isArray(data)) return null;
    const scale = importanceScaleOf(data.map(raw => raw && typeof raw === "object" ? (raw as Record<string, unknown>).importance : undefined));
    const loose = someRight(data);
    const items: SummaryItem[] = [];
    // 模型寫的「#2」照它輸出的順序數；中間略過空白的條目時要換算
    const itemNo = new Map<number, number>();
    let revisions = 0;
    for (const [rawIndex, raw] of data.entries()) {
        const content = itemText(raw, loose);
        const record = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
        if (typeof record.revise === "string" || typeof record.box === "string" || "temperament" in record) { revisions++; continue; }
        if (!content) continue;
        const importance = importanceFromLevel(record.importance, scale);
        const category = typeof record.category === "string" && isMemoryCategory(record.category.trim())
            ? record.category.trim() as MemoryCategory
            : undefined;
        const tags = textList(record.tags).slice(0, 5);
        const room = typeof record.room === "string" && isMemoryRoom(record.room.trim()) ? record.room.trim() as MemoryRoom : undefined;
        const mood = typeof record.mood === "string" && isMemoryMood(record.mood.trim()) ? record.mood.trim() as MemoryMood : undefined;
        const pin = Math.round(Number(record.pin_days ?? record.pinDays));
        const pinDays = Number.isFinite(pin) && pin > 0 ? Math.min(30, pin) : undefined;
        const relation = relationOf(record, rawIndex, itemNo);
        const copied = textList(typeof record.was === "string" ? [record.was] : record.was);
        const date = typeof record.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.date.trim()) ? record.date.trim() : undefined;
        const entities = textList(record.entities).filter(name => name.length <= 20).slice(0, 12);
        const proof = parseProof(record.proof), source = typeof record.source === "string" ? record.source.trim() : "", said = typeof record.said_as === "string" ? record.said_as.trim() : "";
        // 舊寫法把玩笑、猜的寫在 said_as
        // 標成她說的、又說沒寫到她：自己對不上，怎麼知道的交給出處判斷
        const howKnown = said === "joke" || said === "guess" ? said : isHowKnown(source) ? (source === "user" && record.about_user === false ? undefined : source) : record.about_user === true ? "user" : undefined;
        const eventTitle = relation.act && typeof record.event === "string" ? record.event.replace(/\s+/g, " ").trim().slice(0, 16) : "";
        items.push({ content, importance, category, tags, ...(room ? { room } : {}), ...(mood ? { mood } : {}), ...(pinDays ? { pinDays } : {}), ...relation, ...(eventTitle ? { eventTitle } : {}),
            ...(Array.isArray(record.rest) ? { rest: record.rest.flatMap((one): NonNullable<SummaryItem["rest"]> => { const text = itemText(one, false); return text ? [{ content: text, open: Boolean(one && typeof one === "object" && (one as Record<string, unknown>).open === true) }] : []; }).slice(0, 6) } : {}),
            ...(relation.olds && copied.length ? { was: copied } : {}),
            ...(typeof record.open === "boolean" ? { open: record.open } : {}), ...(record.keep === true ? { keep: true } : {}), ...(record.private === true ? { private: true } : {}),
            ...(date ? { date } : {}), ...(entities.length ? { entities } : {}), ...(typeof record.retry === "string" && /^R\d+$/i.test(record.retry.trim()) ? { retry: record.retry.trim().toUpperCase() } : {}),
            ...(proof.length ? { proof } : {}), ...(howKnown ? { howKnown } : {}) });
        itemNo.set(rawIndex + 1, items.length);
    }
    // 只有跟著訊息改寫的（見 memory-revise）也算讀得懂：沒有新的要記
    if (data.length > revisions && items.length === 0) return null;
    return items;
}

/** 常駐認知的一條：字串，或 {text, from} */
const cognitionText = (item: unknown): string => {
    const text = item && typeof item === "object" ? (item as Record<string, unknown>).text : item;
    return typeof text === "string" || typeof text === "number" ? String(text).trim() : "";
};

/** 常駐認知和側寫：每句（clean 整理、正規化後）標的來源代號。整份都沒標回 null */
export function parseCognitionSources(text: string, clean: (line: string) => string = line => line): Map<string, string[]> | null {
    const data = extractJson(text, "{");
    const found = new Map<string, string[]>();
    const visit = (value: unknown) => {
        if (Array.isArray(value)) { value.forEach(visit); return; }
        if (!value || typeof value !== "object") return;
        const record = value as Record<string, unknown>;
        if (typeof record.text === "string" && record.from !== undefined) {
            found.set(normalizeForDedup(clean(record.text)), (Array.isArray(record.from) ? record.from : [record.from]).map(id => String(id).replace(/[\[\]\s]/g, "").toUpperCase()));
            return;
        }
        Object.values(record).forEach(visit);
    };
    visit(data);
    return found.size ? found : null;
}

/** 解析常駐認知層輸出：{ blockId: string[] }。沒給或格式不對的區塊不列（呼叫端維持原樣），明確給 []（或只有空白字串）才是清空，有東西卻一條都讀不懂也維持原樣；一塊都沒有回傳 null。 */
export function parseCognitionBlocks(text: string, blockIds: readonly string[]): Partial<Record<string, string[]>> | null {
    const data = extractJson(text, "{");
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const record = data as Record<string, unknown>;
    const result: Partial<Record<string, string[]>> = {};
    for (const id of blockIds) {
        const value = record[id];
        if (!Array.isArray(value)) continue;
        const lines = value.map(cognitionText).filter(Boolean);
        const blank = (item: unknown) => typeof (item && typeof item === "object" ? (item as Record<string, unknown>).text : item) === "string";
        if (lines.length || value.every(blank)) result[id] = lines;
    }
    return Object.keys(result).length > 0 ? result : null;
}

/** 文字去重用的正規化：去空白與標點、轉小寫。 */
export function normalizeForDedup(text: string): string {
    return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/** 向量相似度達到這個值就視為同一件事。 */
export const DUPLICATE_SIMILARITY = 0.92;

/**
 * 找出與候選內容重複的既有記憶：有向量就比相似度，否則比正規化後的文字；
 * 兩種都要再過 saysDifferentThing（只差時間、人名、好惡、取消這類的不是同一件事）。selfNames 是使用者的名字。
 */
export function findDuplicate(
    candidate: { content: string; embedding?: number[] },
    existing: Array<{ content: string; embedding?: number[] }>,
    selfNames: readonly string[] = [],
): number {
    const key = normalizeForDedup(candidate.content);
    for (let i = 0; i < existing.length; i++) {
        const other = existing[i];
        const similar = Boolean(candidate.embedding?.length && other.embedding?.length)
            && cosine(candidate.embedding!, other.embedding!) >= DUPLICATE_SIMILARITY;
        // 拿掉標點後一樣的也要看：「1/23 考試」和「12/3 考試」會變成同一串
        if ((similar || (key && key === normalizeForDedup(other.content)))
            && !saysDifferentThing(candidate.content, other.content, selfNames)) return i;
    }
    return -1;
}

/**
 * 跟既有記憶重複時，把新那條帶來的東西補到舊的那條：重要度取高、分類與標籤補上、印證次數加一，
 * 便利貼天數取比較晚的到期日，舊記憶沒存房間或心情時補上（已經有的不改）。
 */
export function mergeDuplicateInto(base: MemoryEntry, item: SummaryItem, now: number, /** 便利貼從哪時算起（事情發生的時間）；沒給就從現在 */ pinFrom: number = now): MemoryEntry {
    const iso = new Date(now).toISOString();
    const metadata: Record<string, unknown> = { ...(base.metadata ?? {}) };
    if (item.private) metadata.private = true;
    if (item.pinDays) {
        const until = pinFrom + item.pinDays * 86_400_000;
        const current = isPinned(base, now) ? pinnedUntilOf(base) ?? 0 : 0;
        if (until > Math.max(current, now)) {
            metadata.pinnedUntil = new Date(until).toISOString();
            delete metadata.pinDone;
        }
    }
    if (item.room && !isMemoryRoom(metadata.room)) {
        metadata.room = item.room;
        if (item.room === "unresolved" && !metadata.unresolvedState) metadata.unresolvedState = "open";
        if (item.room === "hopes" && !metadata.hopeState) metadata.hopeState = "active";
    }
    if (item.mood && !isMemoryMood(metadata.mood)) metadata.mood = item.mood;
    const howKnown = mergeHowKnown(metadata.howKnown, isHowKnown(item.howKnown) ? item.howKnown : undefined);
    if (howKnown) metadata.howKnown = howKnown;
    // 又被提到一次：記下印證次數與時間（常駐認知整理時拿來算條目被印證幾次）
    metadata.confirmed = Math.max(1, Math.floor(Number(metadata.confirmed) || 1)) + 1;
    metadata.confirmedAt = iso;
    // 搬來的記憶在真正的聊天裡又被提到：標記起來，整批移除搬家時保留（來源欄位照留，可以查回）
    if (metadata.origin === "import") metadata.confirmedOutsideImport = iso;
    return {
        ...base,
        importance: Math.max(base.importance, item.importance),
        category: base.category ?? item.category,
        tags: Array.from(new Set([...(base.tags ?? []), ...item.tags])).slice(0, 8),
        updatedAt: iso,
        metadata,
    };
}

/** 整理時「最近真的用到」的範圍：3 天內被想起過的。 */
const RELATED_RECENT_USE_MS = 3 * 86_400_000;

/**
 * 整理一批事件時，挑出最相關的舊記憶給模型看（可糾正、避免重寫）：
 * - 向量（事件文字的向量和記憶的向量）＋關鍵字（人名、地名、物品）一起算分，命中的先
 * - 便利貼上的事（最多 3 條）、最近 3 天真的被想起過的（最多 3 條）一定放進來
 * - 不夠再補最近重要的
 */
export function pickRelatedForSummary(
    existing: MemoryEntry[],
    eventsText: string,
    options: {
        now: number;
        queryEmbedding?: number[] | null;
        recall?: Record<string, RecallInfo>;
        limit?: number;
    },
): MemoryEntry[] {
    const { now, queryEmbedding, recall } = options;
    const limit = options.limit ?? 12;
    const pool = byWorth(existing.filter(entry => entry.type === "long_term" && entry.content.trim()));
    const picked: MemoryEntry[] = [];
    const ids = new Set<string>();
    const add = (entry: MemoryEntry) => {
        if (picked.length >= limit || ids.has(entry.id)) return;
        picked.push(entry);
        ids.add(entry.id);
    };
    const pins = pool.filter(entry => isPinned(entry, now))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
    const used = pool.filter(entry => {
        const last = recall?.[entry.id]?.last;
        // 寫在未來的（手機時間調過）不算剛用過
        return typeof last === "number" && last <= now && now - last <= RELATED_RECENT_USE_MS;
    }).sort((a, b) => (recall![b.id].last) - (recall![a.id].last)).slice(0, 3);
    const reserved = new Set([...pins, ...used].map(entry => entry.id)).size;

    const keyword = keywordScores(keywordTokens(eventsText.slice(-4000)), pool);
    const hasVector = Boolean(queryEmbedding?.length);
    const hits = pool
        .map((entry, i) => {
            const similarity = hasVector && entry.embedding?.length ? clamp01(cosine(queryEmbedding!, entry.embedding)) : 0;
            const score = hasVector ? 0.6 * similarity + 0.4 * keyword[i] : keyword[i];
            const relevant = keyword[i] > 0 || similarity >= 0.5;
            return { entry, score, relevant };
        })
        .filter(item => item.relevant)
        .sort((a, b) => b.score - a.score || b.entry.importance - a.entry.importance);
    for (const item of hits) {
        if (picked.length >= limit - reserved) break;
        add(item.entry);
    }
    pins.forEach(add);
    used.forEach(add);
    if (picked.length < limit) {
        const rest = rankLongTermMemories(pool.filter(entry => !ids.has(entry.id)), {
            now,
            limit: limit - picked.length,
            tokenBudget: 2400,
            estimateTokens: text => text.length,
        });
        rest.forEach(add);
    }
    return picked;
}
