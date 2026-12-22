import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { EmbeddingLru, embeddingCache, embeddingCacheKey, embeddingInflight } from "../../lib/embedding-cache";
import { generateEmbedding, generateEmbeddings } from "../../lib/memory-embedding";
import type { ApiConfig } from "../../lib/settings-types";

type Call = { model: string; input: string | string[] };

/** 假的 /embeddings：記下每次請求，回傳依文字長度決定的向量；fail 的文字回 404。 */
function mockFetch(opts: { fail?: (text: string) => boolean; delayMs?: number } = {}) {
    const calls: Call[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as Call;
        calls.push(body);
        if (opts.delayMs) await new Promise(r => setTimeout(r, opts.delayMs));
        const inputs = Array.isArray(body.input) ? body.input : [body.input];
        if (inputs.some(t => opts.fail?.(t))) return new Response("nope", { status: 500 });
        return new Response(JSON.stringify({ data: inputs.map((t, index) => ({ index, embedding: [t.length, 1] })) }), { status: 200 });
    }) as typeof fetch;
    return { calls, restore: () => { globalThis.fetch = original; } };
}

const cfg = (model: string, baseUrl = "https://emb.example/v1"): ApiConfig =>
    ({ id: `cfg-${model}`, provider: "Custom", defaultModel: model, name: "t", apiKey: "k", baseUrl } as unknown as ApiConfig);

function reset() {
    embeddingCache.clear();
    embeddingInflight.clear();
}

test("同一段文字第二次直接用快取，不再送出", async () => {
    reset();
    const m = mockFetch();
    try {
        const a = await generateEmbedding("今天下雨", cfg("bge-m3"));
        const b = await generateEmbedding("今天下雨", cfg("bge-m3"));
        assert.deepEqual(a, b);
        assert.equal(m.calls.length, 1);
    } finally { m.restore(); }
});

test("模型或端點不同就是不同的鍵", async () => {
    reset();
    assert.notEqual(embeddingCacheKey("x", "bge-m3", "u"), embeddingCacheKey("x", "text-embedding-3-small", "u"));
    assert.notEqual(embeddingCacheKey("x", "bge-m3", "u1"), embeddingCacheKey("x", "bge-m3", "u2"));
    assert.notEqual(embeddingCacheKey("ab", "m", "u"), embeddingCacheKey("ba", "m", "u"));
    const m = mockFetch();
    try {
        await generateEmbedding("同一句", cfg("bge-m3"));
        await generateEmbedding("同一句", cfg("text-embedding-3-small"));
        await generateEmbedding("同一句", cfg("bge-m3", "https://other.example/v1"));
        assert.equal(m.calls.length, 3);
    } finally { m.restore(); }
});

test("同一筆正在算時，後來的等那一次，不另外送", async () => {
    reset();
    const m = mockFetch({ delayMs: 20 });
    try {
        const results = await Promise.all([1, 2, 3].map(() => generateEmbedding("群聊同一段", cfg("bge-m3"))));
        assert.equal(m.calls.length, 1);
        assert.ok(results.every(r => r && r[0] === "群聊同一段".length));
        // 整批也一樣：三個成員同時查同兩路
        const batches = await Promise.all([1, 2, 3].map(() => generateEmbeddings(["第一路", "第二路"], cfg("bge-m3"))));
        assert.equal(m.calls.length, 2);
        assert.ok(batches.every(b => b && b.length === 2));
        // 之後只差一路：只送缺的那一段
        await generateEmbeddings(["第一路", "第三路"], cfg("bge-m3"));
        assert.equal(m.calls.length, 3);
        assert.equal(m.calls[2].input, "第三路");
    } finally { m.restore(); }
});

test("失敗不記：下次照樣重送，成功後才進快取", async () => {
    reset();
    let broken = true;
    const m = mockFetch({ fail: () => broken });
    try {
        assert.equal(await generateEmbedding("會失敗", cfg("bge-m3")), null);
        assert.equal(embeddingCache.size, 0);
        assert.equal(embeddingInflight.size, 0);
        broken = false;
        assert.ok(await generateEmbedding("會失敗", cfg("bge-m3")));
        assert.equal(m.calls.length, 2);
    } finally { m.restore(); }
});

test("設定頁的測試一律真的打一次", async () => {
    reset();
    const m = mockFetch();
    try {
        await generateEmbedding("你好", cfg("bge-m3"));
        await generateEmbedding("你好", cfg("bge-m3"), { throwOnError: true });
        assert.equal(m.calls.length, 2);
    } finally { m.restore(); }
});

test("LRU 超過上限丟最久沒用的", () => {
    const lru = new EmbeddingLru(2);
    lru.set("a", [1]);
    lru.set("b", [2]);
    lru.get("a");
    lru.set("c", [3]);
    assert.ok(lru.get("a"));
    assert.equal(lru.get("b"), undefined);
    assert.ok(lru.get("c"));
});
