// lib/embedding-cache.ts
// 查詢向量的快取：同一段文字在重新生成、接著說、群聊每個成員、現實橋快照等地方
// 會被重複送去算向量。這裡記最近約 200 筆成功的結果（只在記憶體，不落地、不進備份），
// 同一段正在算的就等那一次的結果，不再多打一次。失敗不記。

export const EMBEDDING_CACHE_LIMIT = 200;

/** 53 位元雜湊（cyrb53）：只當快取鍵用，不需要加密強度。 */
export function hashText(text: string): string {
    let h1 = 0xdeadbeef ^ text.length;
    let h2 = 0x41c6ce57 ^ text.length;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + ":" + text.length.toString(36);
}

/** 文字、向量模型、端點網址都一樣才算同一筆。 */
export function embeddingCacheKey(text: string, model: string, url: string): string {
    return `${url}|${model}|${hashText(text)}`;
}

export class EmbeddingLru {
    private map = new Map<string, number[]>();
    constructor(private readonly limit = EMBEDDING_CACHE_LIMIT) {}
    get(key: string): number[] | undefined {
        const hit = this.map.get(key);
        if (hit) {
            // 移到最新
            this.map.delete(key);
            this.map.set(key, hit);
        }
        return hit;
    }
    set(key: string, vector: number[]): void {
        if (!Array.isArray(vector) || vector.length === 0) return;
        this.map.delete(key);
        this.map.set(key, vector);
        while (this.map.size > this.limit) {
            const oldest = this.map.keys().next().value;
            if (oldest === undefined) break;
            this.map.delete(oldest);
        }
    }
    get size(): number { return this.map.size; }
    clear(): void { this.map.clear(); }
}

/** 等別人正在算的那一次，但不超過自己的時限（超過就當沒拿到）。 */
export function raceTimeout<T>(promise: Promise<T | null>, timeoutMs?: number): Promise<T | null> {
    if (!timeoutMs) return promise;
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        promise.then(
            value => { clearTimeout(timer); resolve(value); },
            () => { clearTimeout(timer); resolve(null); },
        );
    });
}

export const embeddingCache = new EmbeddingLru();
export const embeddingInflight = new Map<string, Promise<number[] | null>>();

/**
 * 先看快取，再看有沒有人正在算同一筆，都沒有才呼叫 request。
 * request 成功的結果才進快取；不論成敗，結束後都從「正在算」移除。
 */
export function getOrRequestEmbedding(
    key: string,
    request: () => Promise<number[] | null>,
    options: { timeoutMs?: number; cache?: EmbeddingLru; inflight?: Map<string, Promise<number[] | null>> } = {},
): Promise<number[] | null> {
    const cache = options.cache ?? embeddingCache;
    const inflight = options.inflight ?? embeddingInflight;
    const hit = cache.get(key);
    if (hit) return Promise.resolve(hit);
    const pending = inflight.get(key);
    if (pending) return raceTimeout(pending, options.timeoutMs);
    return trackEmbeddingRequest(key, request(), { cache, inflight });
}

/** 把一次請求登記成「正在算」，成功就記進快取。 */
export function trackEmbeddingRequest(
    key: string,
    promise: Promise<number[] | null>,
    options: { cache?: EmbeddingLru; inflight?: Map<string, Promise<number[] | null>> } = {},
): Promise<number[] | null> {
    const cache = options.cache ?? embeddingCache;
    const inflight = options.inflight ?? embeddingInflight;
    const tracked = promise
        .then(vector => {
            if (vector && vector.length > 0) cache.set(key, vector);
            return vector;
        })
        .finally(() => {
            if (inflight.get(key) === tracked) inflight.delete(key);
        });
    inflight.set(key, tracked);
    return tracked;
}
