// 記憶寫入共用連線：連續寫上千條只開一次庫；寫進去的內容一筆不差；
// 備份還原要升級／刪除資料庫（versionchange）時立刻放手，之後的寫入用新連線照常寫進去。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { deleteMemoryEntries, loadMemoryEntries, saveMemoryEntry } from "../../lib/memory-storage";
import type { MemoryEntry } from "../../lib/memory-types";
import "./helpers/fake-idb";

type Conn = { close: () => void; onversionchange?: () => void; transaction: (...args: unknown[]) => unknown };
const g = globalThis as unknown as { indexedDB: { open: (name: string, version?: number) => { result?: Conn; onsuccess?: () => void } } };
const realOpen = g.indexedDB.open.bind(g.indexedDB);
let opens = 0;
let closes = 0;
const conns: Conn[] = [];
g.indexedDB.open = (name: string, version?: number) => {
    const req = realOpen(name, version);
    if (name !== "ai_phone_memory_db_v1") return req;
    opens += 1;
    return new Proxy(req, {
        set(target, prop, value) {
            if (prop === "onsuccess") {
                (target as Record<string, unknown>).onsuccess = () => {
                    const conn = target.result!;
                    if (!conns.includes(conn)) {
                        const close = conn.close.bind(conn);
                        conn.close = () => { closes += 1; close(); };
                        conns.push(conn);
                    }
                    (value as () => void)();
                };
                return true;
            }
            (target as Record<string, unknown>)[prop as string] = value;
            return true;
        },
    });
};

function entry(i: number, characterId = "c_w"): MemoryEntry {
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    return {
        id: `w_${characterId}_${i}`, characterId, sourceApp: "chat", type: i % 7 === 0 ? "core" : "long_term",
        content: `第 ${i} 條記憶，內容「${"字".repeat(i % 40)}」`, importance: (i % 10) / 10,
        tags: i % 3 ? ["日常", `t${i}`] : undefined, embedding: i % 5 === 0 ? [i, i / 2, -i] : undefined,
        createdAt: at, updatedAt: at, metadata: { timeSpan: at, boxId: i % 11 === 0 ? "box1" : undefined, nested: { n: i } },
    } as unknown as MemoryEntry;
}

test("連續寫 40 條：只開一次庫，讀回來和寫進去的一模一樣", async () => {
    const before = opens;
    const list = Array.from({ length: 40 }, (_, i) => entry(i));
    for (const e of list) assert.equal(await saveMemoryEntry(e), true);
    assert.equal(opens - before, 1, `寫入開庫 ${opens - before} 次`);
    const loaded = await loadMemoryEntries("c_w");
    assert.deepEqual(loaded, structuredClone(list).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
});

test("同時寫多條、覆寫同一條：結果與一條一條寫相同", async () => {
    const list = Array.from({ length: 500 }, (_, i) => entry(i, "c_p"));
    const results = await Promise.all(list.map(e => saveMemoryEntry(e)));
    assert.ok(results.every(Boolean));
    const updated = { ...list[5], content: "改過的內容", updatedAt: "2026-02-01T00:00:00.000Z" };
    await saveMemoryEntry(updated);
    const loaded = await loadMemoryEntries("c_p");
    const expected = structuredClone(list);
    expected[5] = structuredClone(updated);
    assert.deepEqual(loaded, expected.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    await deleteMemoryEntries(list.map(e => e.id));
    assert.deepEqual(await loadMemoryEntries("c_p"), []);
});

test("資料庫要升級或刪除（versionchange）：立刻關掉共用連線，之後的寫入開新連線照常寫入", async () => {
    await saveMemoryEntry(entry(5000, "c_v"));
    const shared = conns.filter(c => typeof c.onversionchange === "function").at(-1)!;
    assert.equal(typeof shared.onversionchange, "function");
    const closesBefore = closes;
    const opensBefore = opens;
    shared.onversionchange!();
    assert.equal(closes - closesBefore, 1, "收到 versionchange 就關");
    await saveMemoryEntry(entry(5001, "c_v"));
    assert.ok(opens > opensBefore, "之後的寫入開了新連線");
    assert.deepEqual((await loadMemoryEntries("c_v")).map(e => e.id), ["w_c_v_5000", "w_c_v_5001"]);
});

test("共用連線已被關掉時（開交易丟 InvalidStateError）改用新連線寫入", async () => {
    await saveMemoryEntry(entry(6000, "c_x"));
    const shared = conns.filter(c => typeof c.onversionchange === "function").at(-1)!;
    const original = shared.transaction;
    shared.transaction = () => { throw new DOMException("closing", "InvalidStateError"); };
    try {
        assert.equal(await saveMemoryEntry(entry(6001, "c_x")), true);
    } finally {
        shared.transaction = original;
    }
    assert.deepEqual((await loadMemoryEntries("c_x")).map(e => e.id), ["w_c_x_6000", "w_c_x_6001"]);
});
