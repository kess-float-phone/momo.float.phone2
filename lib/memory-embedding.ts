// lib/memory-embedding.ts
// Embedding generation + vector/keyword search for memory retrieval.

import type { ApiConfig } from "./settings-types";
import type { MemoryEntry, MemorySearchResult } from "./memory-types";
import { determineBaseUrl, buildRequestHeaders } from "./api-helpers";
import { embeddingCache, embeddingCacheKey, embeddingInflight, getOrRequestEmbedding, raceTimeout, trackEmbeddingRequest } from "./embedding-cache";
import { countsTowardCooldown, embeddingCooldownKey, embeddingCooldownUntil, noteEmbeddingFailure, noteEmbeddingSuccess } from "./embedding-cooldown";

// ── Provider → Embedding Model Mapping ──

export function getEmbeddingModelForProvider(provider: string): string | null {
    switch (provider) {
        case "OpenAI": return "text-embedding-3-small";
        case "SiliconFlow": return "BAAI/bge-large-zh-v1.5";
        case "TogetherAI": return "BAAI/bge-large-en-v1.5";
        case "Zhipu": return "embedding-2";
        default: return null;
    }
}

/** 常見向量模型命名特徵（embedding-3 / text-embedding-* / bge-* / m3e / gte 等） */
const EMBEDDING_MODEL_NAME_RE = /embed|bge-|m3e|text2vec|\be5\b|\bgte\b/i;

export function isEmbeddingModelName(model: string | undefined): boolean {
    return Boolean(model && EMBEDDING_MODEL_NAME_RE.test(model));
}

/** 解析該配置應使用的向量模型：預設模型名看起來像向量模型就直接用
 *  （自定義服務商、以及智譜 embedding-3 等新模型因此可配），否則回退
 *  按服務商的內建對映（老使用者綁普通對話配置的行為不變）。 */
export function resolveEmbeddingModel(apiConfig: Pick<ApiConfig, "provider" | "defaultModel">): string | null {
    const model = apiConfig.defaultModel?.trim();
    if (model && isEmbeddingModelName(model)) return model;
    return getEmbeddingModelForProvider(apiConfig.provider);
}

// ── Embedding API ──

type EmbeddingTarget = { model: string; baseUrl: string; url: string; cooldownKey: string };

function resolveEmbeddingTarget(apiConfig: ApiConfig): EmbeddingTarget | string {
    const model = resolveEmbeddingModel(apiConfig);
    if (!model) return "該配置無可用向量模型（預設模型名不像向量模型，服務商也無內建對映）";
    if (!apiConfig.apiKey) return "缺少 API Key";
    const baseUrl = determineBaseUrl(apiConfig);
    if (!baseUrl) return "缺少 Base URL";
    const url = baseUrl.endsWith("/embeddings")
        ? baseUrl
        : `${baseUrl.replace(/\/$/, "")}/embeddings`;
    return { model, baseUrl, url, cooldownKey: embeddingCooldownKey(apiConfig.id, url, model) };
}

/** 真的送一段文字出去（不看快取）。throwOnError 時失敗丟錯，否則回 null。 */
async function requestOneEmbedding(
    text: string,
    apiConfig: ApiConfig,
    target: EmbeddingTarget,
    options: { throwOnError?: boolean; timeoutMs?: number },
): Promise<number[] | null> {
    const fail = (message: string): null => {
        if (options.throwOnError) throw new Error(message);
        console.warn("[MemoryEmbedding]", message);
        return null;
    };
    const controller = options.timeoutMs ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : null;
    try {
        const res = await fetch(target.url, {
            method: "POST",
            headers: buildRequestHeaders(apiConfig, target.baseUrl),
            body: JSON.stringify({
                model: target.model,
                input: text,
            }),
            signal: controller?.signal,
        });
        if (!res.ok) {
            if (countsTowardCooldown(res.status)) noteEmbeddingFailure(target.cooldownKey);
            return fail(`API 錯誤 ${res.status}: ${await res.text()}`);
        }
        const data = await res.json();
        const embedding = data?.data?.[0]?.embedding;
        if (!Array.isArray(embedding) || embedding.length === 0) {
            return fail("介面未返回向量資料");
        }
        noteEmbeddingSuccess(target.cooldownKey);
        return embedding;
    } catch (err) {
        if (options.throwOnError) throw err;
        console.warn("[MemoryEmbedding] fetch error:", err);
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** 一次送多段（input 陣列，不看快取）。任何一段拿不到就整批 null。 */
async function requestManyEmbeddings(
    texts: string[],
    apiConfig: ApiConfig,
    target: EmbeddingTarget,
    options: { timeoutMs?: number },
): Promise<number[][] | null> {
    const controller = options.timeoutMs ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : null;
    try {
        const res = await fetch(target.url, {
            method: "POST",
            headers: buildRequestHeaders(apiConfig, target.baseUrl),
            body: JSON.stringify({ model: target.model, input: texts }),
            signal: controller?.signal,
        });
        // 整批 4xx 不記暫停：有些服務只是不收陣列輸入，單段仍可用（由單段那邊記）
        if (!res.ok) return null;
        const data = await res.json();
        const rows = Array.isArray(data?.data) ? [...data.data] : [];
        rows.sort((a: { index?: number }, b: { index?: number }) => (a.index ?? 0) - (b.index ?? 0));
        const vectors = rows.map((row: { embedding?: unknown }) => row.embedding);
        if (vectors.length !== texts.length || vectors.some(v => !Array.isArray(v) || v.length === 0)) return null;
        noteEmbeddingSuccess(target.cooldownKey);
        return vectors as number[][];
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * 取一段文字的向量。同一段文字＋模型＋端點算過就直接用（最近約 200 筆，只在記憶體），
 * 同一筆正在算就等那一次。失敗不記。
 * throwOnError（設定頁的測試）一律真的打一次，不看快取、不看暫停。
 */
export async function generateEmbedding(
    text: string,
    apiConfig: ApiConfig,
    options: { throwOnError?: boolean; timeoutMs?: number } = {}
): Promise<number[] | null> {
    const target = resolveEmbeddingTarget(apiConfig);
    if (typeof target === "string") {
        if (options.throwOnError) throw new Error(target);
        console.warn("[MemoryEmbedding]", target);
        return null;
    }
    const key = embeddingCacheKey(text, target.model, target.url);
    if (options.throwOnError) {
        return trackEmbeddingRequest(key, requestOneEmbedding(text, apiConfig, target, options));
    }
    return getOrRequestEmbedding(key, () => {
        // 連續 4xx 暫停中就不打
        if (embeddingCooldownUntil(target.cooldownKey) !== null) return Promise.resolve(null);
        return requestOneEmbedding(text, apiConfig, target, options);
    }, { timeoutMs: options.timeoutMs });
}


/**
 * 一次送多段文字取向量（OpenAI 相容格式的 input 陣列）。任何一段拿不到就整批回傳 null，呼叫端退回單段查詢。
 * 算過的段落直接用快取、正在算的等那一次，只把剩下的送出去。
 */
export async function generateEmbeddings(
    texts: string[],
    apiConfig: ApiConfig,
    options: { timeoutMs?: number } = {}
): Promise<number[][] | null> {
    if (texts.length === 0) return [];
    if (texts.length === 1) {
        const one = await generateEmbedding(texts[0], apiConfig, options);
        return one ? [one] : null;
    }
    const target = resolveEmbeddingTarget(apiConfig);
    if (typeof target === "string") return null;
    const keys = texts.map(text => embeddingCacheKey(text, target.model, target.url));
    const results = new Map<string, Promise<number[] | null>>();
    const toFetch: Array<{ key: string; text: string }> = [];
    keys.forEach((key, i) => {
        if (results.has(key)) return;
        const hit = embeddingCache.get(key);
        if (hit) { results.set(key, Promise.resolve(hit)); return; }
        const pending = embeddingInflight.get(key);
        if (pending) { results.set(key, raceTimeout(pending, options.timeoutMs)); return; }
        toFetch.push({ key, text: texts[i] });
        results.set(key, Promise.resolve(null)); // 先佔位，下面換成真的請求
    });
    if (toFetch.length > 0) {
        if (embeddingCooldownUntil(target.cooldownKey) !== null) return null;
        if (toFetch.length === 1) {
            const { key, text } = toFetch[0];
            results.set(key, trackEmbeddingRequest(key, requestOneEmbedding(text, apiConfig, target, options)));
        } else {
            const batch = requestManyEmbeddings(toFetch.map(item => item.text), apiConfig, target, options);
            toFetch.forEach(({ key }, j) => {
                results.set(key, trackEmbeddingRequest(key, batch.then(vectors => vectors?.[j] ?? null)));
            });
        }
    }
    const vectors = await Promise.all(keys.map(key => results.get(key)!));
    return vectors.some(v => !v) ? null : vectors as number[][];
}

// ── Vector math ──

export function cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0, magA = 0, magB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        magA += a[i] * a[i];
        magB += b[i] * b[i];
    }
    const denom = Math.sqrt(magA) * Math.sqrt(magB);
    return denom === 0 ? 0 : dot / denom;
}

// ── Search ──

export async function searchMemories(
    query: string,
    memories: MemoryEntry[],
    apiConfig: ApiConfig | null,
    topK: number
): Promise<MemorySearchResult[]> {
    if (memories.length === 0) return [];

    // Try vector search if the config resolves to an embedding model
    if (apiConfig && resolveEmbeddingModel(apiConfig)) {
        const queryEmbedding = await generateEmbedding(query, apiConfig);
        if (queryEmbedding) {
            const withEmbeddings = memories.filter(m => m.embedding && m.embedding.length > 0);
            if (withEmbeddings.length > 0) {
                const scored = withEmbeddings.map(entry => ({
                    entry,
                    score: cosineSimilarity(queryEmbedding, entry.embedding!),
                }));
                scored.sort((a, b) => b.score - a.score);
                return scored.slice(0, topK);
            }
        }
    }

    // Fallback: keyword search
    return keywordSearch(query, memories, topK);
}

// ── Keyword fallback ──

export function keywordSearch(
    query: string,
    memories: MemoryEntry[],
    topK: number
): MemorySearchResult[] {
    const queryTokens = extractTokens(query);
    if (queryTokens.length === 0) {
        // Return most recent
        return memories.slice(-topK).reverse().map(entry => ({ entry, score: 0.5 }));
    }

    const scored: MemorySearchResult[] = memories.map(entry => {
        const entryTokens = extractTokens(entry.content);
        if (entryTokens.length === 0) return { entry, score: 0 };
        let matched = 0;
        for (const qt of queryTokens) {
            if (entryTokens.some(et => et.includes(qt) || qt.includes(et))) {
                matched++;
            }
        }
        return { entry, score: matched / queryTokens.length };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK).filter(r => r.score > 0);
}

/** Extract tokens: split on punctuation/whitespace, plus CJK bigrams */
function extractTokens(text: string): string[] {
    const lower = text.toLowerCase();
    // Latin words
    const words = lower.match(/[a-zA-Z0-9]+/g) || [];
    // CJK bigrams
    const cjk = lower.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]+/g) || [];
    const bigrams: string[] = [];
    for (const seg of cjk) {
        for (let i = 0; i < seg.length - 1; i++) {
            bigrams.push(seg.slice(i, i + 2));
        }
        if (seg.length === 1) bigrams.push(seg);
    }
    return [...words, ...bigrams];
}

/** Check keyword overlap ratio between two texts */
export function keywordOverlapRatio(textA: string, textB: string): number {
    const tokensA = new Set(extractTokens(textA));
    const tokensB = new Set(extractTokens(textB));
    if (tokensA.size === 0 || tokensB.size === 0) return 0;
    let overlap = 0;
    for (const t of tokensA) {
        if (tokensB.has(t)) overlap++;
    }
    return overlap / Math.min(tokensA.size, tokensB.size);
}
