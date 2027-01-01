// lib/memory-rerank.ts
// 重排序（選用）：設定裡選了「重排序 API」才會用。想起記憶時先照原本的規則挑出前 50 條，
// 再請重排序模型依這次對話重新排；失敗、逾時或回傳看不懂就照原本的順序，不提示。
// 格式：POST {baseUrl}/rerank，{ model, query, documents, top_n }，回 { results: [{ index, relevance_score }] }
//（Cohere／Jina／SiliconFlow 等相容格式）。

import type { ApiConfig } from "./settings-types";
import { buildRequestHeaders, determineBaseUrl } from "./api-helpers";
import { clipTail, clipText } from "./clip-text";
import { jinaModelName } from "./memory-embedding";

export const RERANK_CANDIDATES = 50;
export const RERANK_TIMEOUT_MS = 3000;
const RERANK_DOC_MAX_CHARS = 400;
const RERANK_QUERY_MAX_CHARS = 800;

export function rerankUrl(baseUrl: string): string {
    const base = baseUrl.replace(/\/+$/, "");
    return /\/rerank$/i.test(base) ? base : `${base}/rerank`;
}

/** 空白、null 不是 0 */
const numberOf = (value: unknown): number => typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;

/** 讀回傳的分數：{ results | data: [{ index, relevance_score | score }] }。看不懂回傳 null。 */
export function parseRerankResponse(data: unknown, count: number): Map<number, number> | null {
    const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
    const list = Array.isArray(record.results) ? record.results : Array.isArray(record.data) ? record.data : null;
    if (!list) return null;
    const scores = new Map<number, number>();
    for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const index = numberOf(row.index);
        const score = numberOf(row.relevance_score ?? row.score);
        if (!Number.isInteger(index) || index < 0 || index >= count || !Number.isFinite(score)) continue;
        if (!scores.has(index)) scores.set(index, score);
    }
    return scores.size ? scores : null;
}

/** 依分數重排；沒拿到分數的照原本順序排在後面。 */
export function applyRerank<T>(candidates: T[], scores: Map<number, number>): T[] {
    return candidates
        .map((item, index) => ({ item, index, score: scores.get(index) }))
        .sort((a, b) => {
            if (a.score !== undefined && b.score !== undefined) return b.score - a.score || a.index - b.index;
            if (a.score !== undefined) return -1;
            if (b.score !== undefined) return 1;
            return a.index - b.index;
        })
        .map(row => row.item);
}

/**
 * 重排後的順序：對話裡明確提到的人事物或日期命中的（boosts > 0）照原本順序釘在最前面，
 * 其他照重排分數排。
 */
export function orderAfterRerank<T extends { id: string }>(candidates: T[], scores: Map<number, number>, boosts?: Record<string, number>): T[] {
    if (!boosts) return applyRerank(candidates, scores);
    const pinned = candidates.filter(item => (boosts[item.id] ?? 0) > 0);
    if (pinned.length === 0) return applyRerank(candidates, scores);
    const pinnedIds = new Set(pinned.map(item => item.id));
    return [...pinned, ...applyRerank(candidates, scores).filter(item => !pinnedIds.has(item.id))];
}

/** 重排序 API 有沒有設好（有網址、模型；本機或自架的可以不用金鑰）。 */
export function isRerankReady(config: ApiConfig | null | undefined): config is ApiConfig {
    return Boolean(config && config.defaultModel?.trim() && determineBaseUrl(config));
}

function rerankHeaders(config: ApiConfig, baseUrl: string): Record<string, string> {
    const headers = buildRequestHeaders(config, baseUrl);
    // 沒填金鑰就不送空的授權標頭
    if (!config.apiKey?.trim()) {
        delete headers.Authorization;
        delete headers["x-api-key"];
    }
    return headers;
}

/** 同一句話、同一批記憶剛排過就用那次的結果：回覆和替雲端準備主動訊息常常問一樣的，不多花一次 */
const recent = new Map<string, Promise<Map<number, number> | null>>();
const KEEP_RECENT = 6;
export function requestRerank(config: ApiConfig, query: string, documents: string[], timeoutMs = RERANK_TIMEOUT_MS): Promise<Map<number, number> | null> {
    const key = JSON.stringify([config.id, config.defaultModel, query, documents]), known = recent.get(key);
    if (known) return known;
    const asked = askRerank(config, query, documents, timeoutMs);
    recent.set(key, asked);
    if (recent.size > KEEP_RECENT) recent.delete(recent.keys().next().value!);
    void asked.then(scores => { if (!scores && recent.get(key) === asked) recent.delete(key); });
    return asked;
}

/** 呼叫重排序 API；任何失敗都回傳 null。 */
async function askRerank(
    config: ApiConfig,
    query: string,
    documents: string[],
    timeoutMs: number,
): Promise<Map<number, number> | null> {
    if (!isRerankReady(config) || !query.trim() || documents.length === 0) return null;
    const baseUrl = determineBaseUrl(config);
    if (!baseUrl) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(rerankUrl(baseUrl), {
            method: "POST",
            headers: rerankHeaders(config, baseUrl),
            body: JSON.stringify({
                model: jinaModelName(config.defaultModel.trim(), baseUrl),
                query: clipTail(query, RERANK_QUERY_MAX_CHARS),
                documents: documents.map(text => clipText(text, RERANK_DOC_MAX_CHARS)),
                top_n: documents.length,
            }),
            signal: controller.signal,
        });
        if (!res.ok) return null;
        return parseRerankResponse(await res.json(), documents.length);
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** 輪到時字數放不下而跳過的（說明原因用，不影響挑哪幾條） */
const skippedForBudget = new WeakMap<object, ReadonlySet<unknown>>();
export const budgetSkipsOf = (picked: object): ReadonlySet<unknown> | undefined => skippedForBudget.get(picked);

/**
 * 重排後依條數與預算取用（照順序，放不下的跳過）。
 * 跟原本的排序一樣：同一類最多先拿一半名額，還有空位再補。
 */
export function takeWithinBudget<T extends { id?: string; content: string; category?: string }>(
    ordered: T[],
    limit: number,
    tokenBudget: number,
    estimate: (text: string) => number,
): T[] {
    const out: T[] = [];
    // 同一條排進來兩次的只算一次
    const taken = new Set<unknown>();
    const skipped = new Set<unknown>();
    const perCategory = new Map<string, number>();
    const cap = Math.max(1, Math.ceil(limit / 2));
    let used = 0;
    const pass = (respectCap: boolean) => {
        for (const item of ordered) {
            if (out.length >= limit) return;
            if (taken.has(item.id ?? item)) continue;
            const key = item.category ?? "";
            if (respectCap && key && (perCategory.get(key) ?? 0) >= cap) continue;
            const cost = estimate(item.content) + 4;
            if (used + cost > tokenBudget) { skipped.add(item); continue; }
            out.push(item);
            taken.add(item.id ?? item);
            perCategory.set(key, (perCategory.get(key) ?? 0) + 1);
            used += cost;
        }
    };
    pass(true);
    pass(false);
    // 照原本的先後排回去（補進來的不要插到前面去）
    const order = new Map(ordered.map((item, index) => [item, index]));
    skippedForBudget.set(out, skipped);
    return out.sort((a, b) => order.get(a)! - order.get(b)!);
}
