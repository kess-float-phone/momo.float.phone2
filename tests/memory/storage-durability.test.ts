import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { DurableTable, ensureNoPendingWrites, pendingWriteCount, readWithReopen, retryPendingWrites } from "../../lib/durable-table";
import {
    STORAGE_FULL_NOTICE, STORAGE_NOTICE_INTERVAL_MS, STORAGE_RECOVERED_NOTICE,
    classifyStorageError, reportStorageFailure, reportStorageRecovered, startStorageNotices,
} from "../../lib/storage-health";
import { isBackgroundRetryBlocked, recordBackgroundFailure } from "../../lib/background-retry";
import { repairMessageShape, type ChatMessage } from "../../lib/chat-storage";
import { parseRows } from "../../lib/json-rows";
import { isChunkLoadError } from "../../lib/stale-build";
import { settingsPageForMessage } from "../../lib/provider-error-text";

type Row = { id: string; text: string };
const quota = () => Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" });
const lost = () => Object.assign(new Error("Connection to Indexed Database server lost. Refresh the page to try again"), { name: "UnknownError" });

/** 假的 Dexie 表：failWith 決定這次寫入會不會失敗；交易失敗時整筆退回 */
function fakeDb() {
    const rows = new Map<string, Row>();
    const state = { failWith: null as null | ((rows: Row[]) => Error | null), closed: 0 };
    const guard = (items: Row[]) => { const err = state.failWith?.(items); if (err) throw err; };
    const table = {
        async put(row: Row) { guard([row]); rows.set(row.id, row); },
        async bulkPut(items: Row[]) { guard(items); for (const row of items) rows.set(row.id, row); },
        async bulkDelete(keys: string[]) { guard([]); for (const key of keys) rows.delete(key); },
        async clear() { rows.clear(); },
        toCollection: () => ({ primaryKeys: async () => [...rows.keys()] }),
    };
    const db = {
        name: "FakeDB",
        close() { state.closed += 1; },
        async transaction(_mode: string, _table: unknown, run: () => Promise<void>) {
            const before = new Map(rows);
            try { await run(); } catch (err) { rows.clear(); for (const [k, v] of before) rows.set(k, v); throw err; }
        },
    };
    return { rows, state, writes: new DurableTable<Row>(db as never, table as never, row => row.id), db };
}
const texts = (rows: Map<string, Row>) => Object.fromEntries([...rows].map(([key, row]) => [key, row.text]));

test("空間滿了：沒寫成的留著，清出空間後補寫；同一筆以後來的為準", async () => {
    const { rows, state, writes } = fakeDb();
    state.failWith = quota;
    await assert.rejects(writes.put({ id: "a", text: "舊" }));
    await assert.rejects(writes.put({ id: "b", text: "B" }));
    assert.equal(pendingWriteCount(), 2);
    await assert.rejects(ensureNoPendingWrites(), /還有 2 筆變更沒存進手機/, "補不完就不能開始還原");
    state.failWith = null;
    await writes.put({ id: "a", text: "新" });
    await retryPendingWrites();
    assert.deepEqual(texts(rows), { a: "新", b: "B" });
    assert.equal(pendingWriteCount(), 0);
    await ensureNoPendingWrites();
});

test("空間只夠放小的：小的先存，大的繼續留著；刪掉的不會再被補寫回來", async () => {
    const { rows, state, writes } = fakeDb();
    state.failWith = items => items.some(row => row.text.length > 5) ? quota() : null;
    await assert.rejects(writes.putMany([{ id: "big", text: "很大很大很大的圖" }, { id: "s", text: "小" }]));
    await retryPendingWrites();
    assert.deepEqual(texts(rows), { s: "小" });
    assert.equal(pendingWriteCount(), 1);
    await writes.deleteMany(["big"]);
    state.failWith = null;
    await retryPendingWrites();
    assert.deepEqual(texts(rows), { s: "小" });
});

test("整批替換失敗：原本的資料不動，補寫時才換掉，之後新增的也留著", async () => {
    const { rows, state, writes } = fakeDb();
    await writes.putMany([{ id: "1", text: "一" }, { id: "2", text: "二" }]);
    state.failWith = quota;
    await assert.rejects(writes.replaceAll([{ id: "2", text: "二改" }]));
    assert.deepEqual(texts(rows), { 1: "一", 2: "二" });
    state.failWith = null;
    await writes.put({ id: "3", text: "三" });
    await retryPendingWrites();
    assert.deepEqual(texts(rows), { 2: "二改", 3: "三" });
    assert.equal(pendingWriteCount(), 0);
});

test("晚失敗的舊寫入不會蓋掉後來寫成的", async () => {
    const { rows, writes, state } = fakeDb();
    let first = true;
    const slow = writes as unknown as { run: (ops: unknown) => Promise<void> };
    const original = slow.run.bind(writes);
    slow.run = async ops => {
        if (first) { first = false; await new Promise(r => setTimeout(r, 20)); throw lost(); }
        return original(ops);
    };
    const old = writes.put({ id: "a", text: "舊" });
    await writes.put({ id: "a", text: "新" });
    await assert.rejects(old);
    await retryPendingWrites();
    assert.equal(state.failWith, null);
    assert.deepEqual(texts(rows), { a: "新" });
    assert.equal(pendingWriteCount(), 0);
});

test("連線被關掉：重開後再讀；一直讀不到就丟錯，不回空的", async () => {
    const { db, state } = fakeDb();
    let calls = 0;
    const value = await readWithReopen(db as never, async () => { calls += 1; if (calls < 3) throw lost(); return ["資料"]; }, [1, 1]);
    assert.deepEqual(value, ["資料"]);
    assert.equal(state.closed, 2);
    await assert.rejects(readWithReopen(db as never, async () => { throw lost(); }, [1, 1]), /server lost/);
});

test("錯誤分類：認得 Dexie 包起來的配額錯誤", () => {
    assert.equal(classifyStorageError(quota()), "full");
    assert.equal(classifyStorageError({ name: "AbortError", message: "x", inner: quota() }), "full");
    assert.equal(classifyStorageError({ name: "BulkError", message: "1 of 2 failed", failures: [quota()] }), "full");
    assert.equal(classifyStorageError(lost()), "unavailable");
    assert.equal(classifyStorageError(Object.assign(new Error("could not be cloned"), { name: "DataCloneError" })), "other");
    assert.equal(isChunkLoadError(Object.assign(new Error("Loading chunk 12 failed."), { name: "ChunkLoadError" })), true);
    assert.equal(isChunkLoadError(new Error("Failed to fetch")), false);
});

test("提醒：開機途中的先留著，10 分鐘內不重複，補存好說一聲", () => {
    const g = globalThis as Record<string, unknown>;
    const seen: string[] = [];
    const before = g.window;
    g.window = { dispatchEvent: (event: CustomEvent) => { seen.push(String(event.detail)); return true; } };
    const realNow = Date.now;
    let now = realNow() + 60 * 60_000;
    Date.now = () => now;
    try {
        reportStorageRecovered();
        const stop = startStorageNotices();
        seen.length = 0;
        stop();
        reportStorageFailure(quota(), "測試");
        assert.deepEqual(seen, []);
        startStorageNotices();
        assert.deepEqual(seen, [STORAGE_FULL_NOTICE]);
        reportStorageFailure(quota(), "測試");
        assert.equal(seen.length, 1);
        now += STORAGE_NOTICE_INTERVAL_MS + 1;
        reportStorageFailure(quota(), "測試");
        assert.equal(seen.length, 2);
        reportStorageRecovered();
        reportStorageRecovered();
        assert.deepEqual(seen.slice(2), [STORAGE_RECOVERED_NOTICE]);
        reportStorageFailure(quota(), "測試");
        assert.equal(seen.length, 3, "剛補好又失敗，兩分鐘內不洗版");
        now += 2 * 60_000 + 1;
        reportStorageFailure(quota(), "測試");
        assert.equal(seen.length, 4);
        assert.equal(settingsPageForMessage(STORAGE_FULL_NOTICE), "data");
    } finally {
        Date.now = realNow;
        g.window = before;
    }
});

test("壞掉的訊息：記憶體裡補成能顯示的樣子，好的原封不動", () => {
    const good = { id: "1", sessionId: "s", role: "user", content: "嗨", status: "sent", createdAt: "2026-12-25T00:00:00.000Z", stateValues: [{ name: "a", value: 1 }] } as ChatMessage;
    assert.equal(repairMessageShape(good), good);
    const bad = repairMessageShape({ id: "2", sessionId: "s", role: "assistant", createdAt: 5, content: { a: 1 }, mediaUrl: {}, stateValues: [null] } as never);
    assert.equal(typeof bad.content, "string");
    assert.equal(bad.createdAt, new Date(5).toISOString());
    assert.equal(bad.mediaUrl, undefined);
    assert.deepEqual(bad.stateValues, []);
    assert.deepEqual(parseRows("[null,{\"id\":1}]"), [{ id: 1 }]);
    assert.deepEqual(parseRows("{}"), []);
});

test("離線時的背景失敗不算次數，連上後照常重試", () => {
    const nav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const now = Date.now();
    Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
    try {
        for (let i = 0; i < 20; i++) assert.equal(recordBackgroundFailure("離線測試", now + i * 60_000).notify, false);
        assert.equal(isBackgroundRetryBlocked("離線測試", now + 21 * 60_000), false);
    } finally {
        if (nav) Object.defineProperty(globalThis, "navigator", nav);
    }
});

test("離線快取：只清新頁面用不到、超過 7 天的程式檔；字型、圖片、還在用的不動", async () => {
    const day = 24 * 60 * 60 * 1000;
    const entry = (path: string, age: number) => [`https://float.test${path}`, { headers: new Headers({ date: new Date(Date.now() - age).toUTCString() }) }] as const;
    const store = new Map<string, { headers: Headers }>([
        entry("/_next/static/chunks/old.js", 8 * day),
        entry("/_next/static/chunks/recent.js", 2 * day),
        entry("/_next/static/chunks/used.js", 30 * day),
        entry("/_next/static/media/a.woff2", 30 * day),
        entry("/fonts/huiwen.woff2", 30 * day),
        entry("/", 30 * day),
    ]);
    const cache = {
        keys: async () => [...store.keys()].map(url => ({ url })),
        match: async (request: { url: string }) => store.get(request.url),
        delete: async (request: { url: string }) => store.delete(request.url),
    };
    const context = vm.createContext({ self: { addEventListener() {}, location: { origin: "https://float.test" } }, caches: { open: async () => cache }, URL, Date, Set, Number, console });
    vm.runInContext(readFileSync(resolve(__dirname, "../../public/sw.js"), "utf8"), context);
    await vm.runInContext("pruneOldChunks", context)('<script src="/_next/static/chunks/used.js"></script>');
    assert.deepEqual([...store.keys()].map(url => new URL(url).pathname).sort(), [
        "/", "/_next/static/chunks/recent.js", "/_next/static/chunks/used.js", "/_next/static/media/a.woff2", "/fonts/huiwen.woff2",
    ]);
});
