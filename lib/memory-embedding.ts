// lib/memory-embedding.ts
// Embedding generation + vector/keyword search for memory retrieval.

import { clipText } from "./clip-text";
import { withoutSecrets } from "./plain-error";
import type { ApiConfig } from "./settings-types";
import type { MemoryEntry, MemorySearchResult } from "./memory-types";
import { determineBaseUrl, buildRequestHeaders } from "./api-helpers";
import { embeddingCache, embeddingCacheKey, embeddingInflight, getOrRequestEmbedding, raceTimeout, trackEmbeddingRequest } from "./embedding-cache";
import { countsTowardCooldown, embeddingCooldownKey, embeddingCooldownUntil, noteEmbeddingFailure, noteEmbeddingSuccess } from "./embedding-cooldown";
import { embeddingDimensionOf, rememberEmbeddingDimension } from "./embedding-dimension";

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

/** 一次送多段的上限：每批最多幾段、合計多少字，每段最長幾字，同時最多幾個請求。 */
export const EMBEDDING_BATCH_MAX_ITEMS = 10;
export const EMBEDDING_BATCH_MAX_CHARS = 6000;
export const EMBEDDING_ITEM_MAX_CHARS = 4000;
export const EMBEDDING_MAX_CONCURRENCY = 5;
/** 呼叫端沒給時限時（背景整理）最多等這麼久：對方一直不回，整理不能永遠卡著 */
const EMBEDDING_HANG_TIMEOUT_MS = 60_000;

/** 不收陣列輸入的配置（這次開啟期間記住，之後直接一段一段送）。 */
const arrayInputUnsupported = new Set<string>();
/** 這次開啟期間真的收過陣列的（服務＋模型）；搭過舊記憶卻整批失敗的，就不再搭 */
const arrayInputWorks = new Set<string>();
const spareStopped = new Set<string>();
export function resetEmbeddingArraySupport(): void { arrayInputUnsupported.clear(); arrayInputWorks.clear(); spareStopped.clear(); }

const truncateEmbeddingInput = (text: string) =>
    text.length > EMBEDDING_ITEM_MAX_CHARS ? clipText(text, EMBEDDING_ITEM_MAX_CHARS) : text;

/** 依段數和字數切批，保持原本順序。單段已先截到上限，不會超過一批。 */
export function chunkEmbeddingInputs<T extends { text: string }>(items: T[]): T[][] {
    const batches: T[][] = [];
    let current: T[] = [];
    let chars = 0;
    for (const item of items) {
        if (current.length > 0 && (current.length >= EMBEDDING_BATCH_MAX_ITEMS || chars + item.text.length > EMBEDDING_BATCH_MAX_CHARS)) {
            batches.push(current);
            current = [];
            chars = 0;
        }
        current.push(item);
        chars += item.text.length;
    }
    if (current.length > 0) batches.push(current);
    return batches;
}

/** 同時最多跑 limit 個。 */
async function runLimited<T>(tasks: Array<() => Promise<T>>, limit: number): Promise<T[]> {
    const results: T[] = new Array(tasks.length);
    let next = 0;
    const worker = async () => {
        while (next < tasks.length) {
            const i = next++;
            results[i] = await tasks[i]();
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
    return results;
}

/** Jina 官方的模型清單會帶「jina-ai/」開頭，送出時卻不收；只有打 api.jina.ai 時拿掉，其他服務商的前綴照留。 */
export function jinaModelName(model: string, baseUrl: string): string {
    return /^https?:\/\/api\.jina\.ai(?:[:/]|$)/i.test(baseUrl) ? model.replace(/^jina-ai\//i, "") : model;
}

function resolveEmbeddingTarget(apiConfig: ApiConfig): EmbeddingTarget | string {
    const model = resolveEmbeddingModel(apiConfig);
    if (!model) return "該配置無可用向量模型（預設模型名不像向量模型，服務商也無內建對映）";
    if (!apiConfig.apiKey) return "缺少 API Key";
    const baseUrl = determineBaseUrl(apiConfig);
    if (!baseUrl) return "缺少 Base URL";
    const trimmed = baseUrl.replace(/\/+$/, "");
    const url = trimmed.endsWith("/embeddings") ? trimmed : `${trimmed}/embeddings`;
    return { model: jinaModelName(model, baseUrl), baseUrl, url, cooldownKey: embeddingCooldownKey(apiConfig.id, url, model) };
}

/** 這組配置算出來的向量有多長；還沒算過就不知道。不會送請求。 */
export function knownEmbeddingDimension(apiConfig: ApiConfig): number | null {
    const target = resolveEmbeddingTarget(apiConfig);
    return typeof target === "string" ? null : embeddingDimensionOf(target.cooldownKey);
}

/** 每一格都是數字才算向量 */
const isVector = (value: unknown): value is number[] => Array.isArray(value) && value.length > 0 && value.every(item => Number.isFinite(item));

/** 真的送一段文字出去（不看快取）。throwOnError 時失敗丟錯，否則回 null。 */
async function requestOneEmbedding(
    text: string,
    apiConfig: ApiConfig,
    target: EmbeddingTarget,
    options: { throwOnError?: boolean; timeoutMs?: number },
): Promise<number[] | null> {
    const fail = (message: string): null => {
        if (options.throwOnError) throw new Error(message);
        console.warn("[MemoryEmbedding]", withoutSecrets(message, apiConfig.apiKey));
        return null;
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? EMBEDDING_HANG_TIMEOUT_MS);
    try {
        const res = await fetch(target.url, {
            method: "POST",
            headers: buildRequestHeaders(apiConfig, target.baseUrl),
            body: JSON.stringify({
                model: target.model,
                input: text,
            }),
            signal: controller.signal,
        });
        if (!res.ok) {
            if (countsTowardCooldown(res.status)) noteEmbeddingFailure(target.cooldownKey);
            return fail(`API 錯誤 ${res.status}: ${await res.text()}`);
        }
        const data = await res.json();
        const embedding = data?.data?.[0]?.embedding;
        if (!isVector(embedding)) {
            return fail("介面未返回向量資料");
        }
        noteEmbeddingSuccess(target.cooldownKey);
        rememberEmbeddingDimension(target.cooldownKey, embedding.length);
        return embedding;
    } catch (err) {
        if (options.throwOnError) throw err;
        console.warn("[MemoryEmbedding] fetch error:", withoutSecrets(err instanceof Error ? err.message : String(err), apiConfig.apiKey));
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** 這些狀態碼代表「這種請求格式不收」，多半是不收陣列輸入；改一段一段送。 */
const ARRAY_REJECT_STATUSES = new Set([400, 415, 422]);

/**
 * 一次送多段（input 陣列，不看快取）。
 * rejected：對方看起來不收陣列（400/415/422，或回來的段數對不上）；null：其他失敗。
 */
async function requestManyEmbeddings(
    texts: string[],
    apiConfig: ApiConfig,
    target: EmbeddingTarget,
    options: { timeoutMs?: number },
): Promise<number[][] | "rejected" | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? EMBEDDING_HANG_TIMEOUT_MS);
    try {
        const res = await fetch(target.url, {
            method: "POST",
            headers: buildRequestHeaders(apiConfig, target.baseUrl),
            body: JSON.stringify({ model: target.model, input: texts }),
            signal: controller.signal,
        });
        // 整批的錯誤不記暫停：可能只是不收陣列，單段仍可用（由單段那邊記）
        if (!res.ok) return ARRAY_REJECT_STATUSES.has(res.status) ? "rejected" : null;
        const data = await res.json();
        const rows = Array.isArray(data?.data) ? [...data.data] : [];
        rows.sort((a: { index?: number }, b: { index?: number }) => (a.index ?? 0) - (b.index ?? 0));
        const vectors = rows.map((row: { embedding?: unknown }) => row.embedding);
        if (vectors.length !== texts.length) return "rejected";
        // 編號重複就分不出哪個向量是哪一段的：不用，之後也改一段一段送
        const indexes = rows.map((row: { index?: number }) => row.index).filter(index => index !== undefined && index !== null);
        if (indexes.length > 0 && new Set(indexes).size !== rows.length) { arrayInputUnsupported.add(apiConfig.id); return null; }
        if (!vectors.every(isVector)) return null;
        noteEmbeddingSuccess(target.cooldownKey);
        arrayInputWorks.add(target.cooldownKey);
        rememberEmbeddingDimension(target.cooldownKey, (vectors[0] as number[]).length);
        return vectors as number[][];
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * 取一段文字的向量。同一段文字＋模型＋端點算過就直接用（最近約 200 筆，只在記憶體），
 * 同一筆正在算就等那一次。失敗不記。超過 4000 字的只取前 4000 字。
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
    const input = truncateEmbeddingInput(text);
    const key = embeddingCacheKey(input, target.model, target.url);
    if (options.throwOnError) {
        return trackEmbeddingRequest(key, requestOneEmbedding(input, apiConfig, target, options));
    }
    return getOrRequestEmbedding(key, () => {
        // 連續 4xx 暫停中就不打
        if (embeddingCooldownUntil(target.cooldownKey) !== null) return Promise.resolve(null);
        return requestOneEmbedding(input, apiConfig, target, options);
    }, { timeoutMs: options.timeoutMs });
}


/**
 * 一次取多段文字的向量（OpenAI 相容格式的 input 陣列）。任何一段拿不到就整批回傳 null，呼叫端退回單段查詢；
 * 拿到的段落仍會進快取。
 * 算過的段落直接用快取、正在算的等那一次，只把剩下的送出去；每批最多 10 段、6000 字，同時最多 5 個請求。
 * 對方不收陣列時改一段一段送，並記住這組配置（這次開啟期間）。timeoutMs 是整件事的總時限。
 */
export async function generateEmbeddings(
    texts: string[],
    apiConfig: ApiConfig,
    /** spare：這幾段是順便搭的（已截好），整批失敗時不為它們另外送 */
    options: { timeoutMs?: number; spare?: ReadonlySet<string> } = {}
): Promise<number[][] | null> {
    if (texts.length === 0) return [];
    if (texts.length === 1) {
        const one = await generateEmbedding(texts[0], apiConfig, options);
        return one ? [one] : null;
    }
    const target = resolveEmbeddingTarget(apiConfig);
    if (typeof target === "string") return null;
    const deadline = options.timeoutMs ? Date.now() + options.timeoutMs : null;
    const remaining = () => (deadline === null ? undefined : Math.max(1, deadline - Date.now()));
    const inputs = texts.map(truncateEmbeddingInput);
    const keys = inputs.map(text => embeddingCacheKey(text, target.model, target.url));
    const results = new Map<string, Promise<number[] | null>>();
    const toFetch: Array<{ key: string; text: string }> = [];
    const queued = new Set<string>();
    keys.forEach((key, i) => {
        if (results.has(key) || queued.has(key)) return;
        const hit = embeddingCache.get(key);
        if (hit) { results.set(key, Promise.resolve(hit)); return; }
        const pending = embeddingInflight.get(key);
        if (pending) { results.set(key, raceTimeout(pending, options.timeoutMs)); return; }
        queued.add(key);
        toFetch.push({ key, text: inputs[i] });
    });
    if (toFetch.length > 0) {
        if (embeddingCooldownUntil(target.cooldownKey) !== null) return null;
        const one = (text: string) => requestOneEmbedding(text, apiConfig, target, { timeoutMs: remaining() });
        // 每段先登記成「正在算」，實際由下面的批次或單段請求填入
        const settle = new Map<string, (vector: number[] | null) => void>();
        for (const { key } of toFetch) {
            results.set(key, trackEmbeddingRequest(key, new Promise(resolve => settle.set(key, resolve))));
        }
        const fill = (items: Array<{ key: string }>, vectors: Array<number[] | null>) =>
            items.forEach(({ key }, j) => settle.get(key)!(vectors[j] ?? null));
        const singleAll = async (all: Array<{ key: string; text: string }>) => {
            const items = options.spare ? all.filter(item => !options.spare!.has(item.text)) : all;
            const vectors = await runLimited(items.map(item => () => one(item.text)), EMBEDDING_MAX_CONCURRENCY);
            fill(items, vectors);
        };
        void (async () => {
            try {
                if (toFetch.length === 1 || arrayInputUnsupported.has(apiConfig.id)) {
                    await singleAll(toFetch);
                    return;
                }
                const batches = chunkEmbeddingInputs(toFetch);
                // 不收陣列的那幾批收在一起，最後一起一段一段送；各批自己送會超過同時上限
                const single: typeof toFetch = [];
                await runLimited(batches.map(batch => async () => {
                    if (arrayInputUnsupported.has(apiConfig.id)) { single.push(...batch); return; }
                    if (batch.length === 1) return singleAll(batch);
                    const vectors = await requestManyEmbeddings(batch.map(item => item.text), apiConfig, target, { timeoutMs: remaining() });
                    if (vectors === "rejected") {
                        arrayInputUnsupported.add(apiConfig.id);
                        single.push(...batch);
                        return;
                    }
                    fill(batch, vectors ?? []);
                }), EMBEDDING_MAX_CONCURRENCY);
                if (single.length > 0) await singleAll(single);
            } catch {
                // 不該發生；保險起見把還沒填的都當失敗
            } finally {
                for (const resolve of settle.values()) resolve(null); // 已填過的再呼叫不影響
            }
        })();
    }
    const vectors = await Promise.all(keys.map(key => results.get(key)!));
    return vectors.some(v => !v) ? null : vectors as number[][];
}

/** 順便搭的一段最多幾字：很多向量模型一段只收 512 個 token，太長的會讓整批失敗 */
const SPARE_MAX_CHARS = 480;

/**
 * 這次本來就要送的最後一批還有空位：塞幾段沒有向量的舊記憶進去，請求次數不變。
 * 只在這組服務收過陣列、那一批本來就不只一段時才塞；塞了卻失敗過就不再塞。
 */
function pickSpare(texts: readonly string[], spare: readonly string[], apiConfig: ApiConfig): string[] {
    const target = resolveEmbeddingTarget(apiConfig);
    if (typeof target === "string" || !arrayInputWorks.has(target.cooldownKey) || spareStopped.has(target.cooldownKey)
        || arrayInputUnsupported.has(apiConfig.id) || embeddingCooldownUntil(target.cooldownKey) !== null) return [];
    const known = (text: string) => { const key = embeddingCacheKey(text, target.model, target.url); return embeddingCache.get(key) || embeddingInflight.get(key); };
    const sending = [...new Set(texts.map(truncateEmbeddingInput))].filter(text => !known(text));
    const last = chunkEmbeddingInputs(sending.map(text => ({ text }))).at(-1) ?? [];
    if (last.length < 2) return [];
    let chars = last.reduce((sum, item) => sum + item.text.length, 0);
    const out = new Set<string>();
    for (const text of spare) {
        if (last.length + out.size >= EMBEDDING_BATCH_MAX_ITEMS) break;
        if (text.length > SPARE_MAX_CHARS || chars + text.length > EMBEDDING_BATCH_MAX_CHARS || texts.includes(text) || out.has(text)) continue;
        out.add(text);
        if (!known(text)) chars += text.length;
    }
    return [...out];
}

/**
 * 先把一批文字的向量算進快取（背景整理用）；之後逐條 generateEmbedding 就直接命中。不會丟錯。
 * spare：沒有向量的舊記憶，有空位才順便算，算好的照字回傳。
 */
export async function prefetchEmbeddings(
    texts: string[],
    apiConfig: ApiConfig,
    options: { timeoutMs?: number; spare?: readonly string[] } = {},
): Promise<Map<string, number[]>> {
    const found = new Map<string, number[]>();
    const unique = [...new Set(texts.filter(text => text.trim()))];
    if (unique.length < 2) return found;
    const spare = options.spare?.length ? pickSpare(unique, options.spare, apiConfig) : [];
    try { await generateEmbeddings([...unique, ...spare], apiConfig, { timeoutMs: options.timeoutMs, ...(spare.length ? { spare: new Set(spare) } : {}) }); } catch { /* 逐條時再試 */ }
    const target = spare.length ? resolveEmbeddingTarget(apiConfig) : "";
    if (typeof target === "string") return found;
    for (const text of spare) {
        const vector = embeddingCache.get(embeddingCacheKey(text, target.model, target.url));
        if (vector) found.set(text, vector);
    }
    if (found.size < spare.length) spareStopped.add(target.cooldownKey);
    return found;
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
    if (topK <= 0) return [];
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
