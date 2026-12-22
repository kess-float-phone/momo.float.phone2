// lib/memory-rerank.ts
// 重排序（選用）：設定裡選了「重排序 API」才會用。想起記憶時先照原本的規則挑出前 50 條，
// 再請重排序模型依這次對話重新排；失敗、逾時或回傳看不懂就照原本的順序，不提示。
// 格式：POST {baseUrl}/rerank，{ model, query, documents, top_n }，回 { results: [{ index, relevance_score }] }
//（Cohere／Jina／SiliconFlow 等相容格式）。

import type { ApiConfig } from "./settings-types";
import { buildRequestHeaders, determineBaseUrl } from "./api-helpers";

export const RERANK_CANDIDATES = 50;
export const RERANK_TIMEOUT_MS = 3000;
const RERANK_DOC_MAX_CHARS = 400;
const RERANK_QUERY_MAX_CHARS = 800;

export function rerankUrl(baseUrl: string): string {
    const base = baseUrl.replace(/\/+$/, "");
    return /\/rerank$/i.test(base) ? base : `${base}/rerank`;
}

/** 讀回傳的分數：{ results | data: [{ index, relevance_score | score }] }。看不懂回傳 null。 */
export function parseRerankResponse(data: unknown, count: number): Map<number, number> | null {
    const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
    const list = Array.isArray(record.results) ? record.results : Array.isArray(record.data) ? record.data : null;
    if (!list) return null;
    const scores = new Map<number, number>();
    for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const row = item as Record<string, unknown>;
        const index = Number(row.index);
        const score = Number(row.relevance_score ?? row.score);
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

/** 重排序 API 有沒有設好（有網址、金鑰、模型）。 */
export function isRerankReady(config: ApiConfig | null | undefined): config is ApiConfig {
    return Boolean(config && config.apiKey && config.defaultModel?.trim() && determineBaseUrl(config));
}

/** 呼叫重排序 API；任何失敗都回傳 null。 */
export async function requestRerank(
    config: ApiConfig,
    query: string,
    documents: string[],
    timeoutMs = RERANK_TIMEOUT_MS,
): Promise<Map<number, number> | null> {
    if (!isRerankReady(config) || !query.trim() || documents.length === 0) return null;
    const baseUrl = determineBaseUrl(config);
    if (!baseUrl) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(rerankUrl(baseUrl), {
            method: "POST",
            headers: buildRequestHeaders(config, baseUrl),
            body: JSON.stringify({
                model: config.defaultModel.trim(),
                query: query.slice(-RERANK_QUERY_MAX_CHARS),
                documents: documents.map(text => text.slice(0, RERANK_DOC_MAX_CHARS)),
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

/** 重排後依條數與預算取用（照順序，放不下的跳過）。 */
export function takeWithinBudget<T extends { content: string }>(
    ordered: T[],
    limit: number,
    tokenBudget: number,
    estimate: (text: string) => number,
): T[] {
    const out: T[] = [];
    let used = 0;
    for (const item of ordered) {
        if (out.length >= limit) break;
        const cost = estimate(item.content) + 4;
        if (used + cost > tokenBudget) continue;
        out.push(item);
        used += cost;
    }
    return out;
}
