// 同分的記憶：重要的、近的先。同一份資料換順序讀，想起來的一樣；分數不同的順序跟以前逐條相同
import test from "node:test";
import assert from "node:assert/strict";
import { byWorth, pickRelatedForSummary, rankLongTermMemories } from "../../lib/memory-scoring";
import type { MemoryEntry } from "../../lib/memory-types";

const NOW = Date.parse("2027-01-01T12:00:00+08:00"), DAY = 86_400_000;
const made = (id: string, content: string, importance: number, ago: number, over: Partial<MemoryEntry> = {}): MemoryEntry => { const at = new Date(NOW - ago * DAY).toISOString(); return { id, characterId: "c", sourceApp: "chat", type: "long_term", content, importance, createdAt: at, updatedAt: at, ...over }; };
/** 固定的亂數，換順序用 */
const shuffled = <T,>(list: readonly T[], seed: number) => { const out = [...list]; let x = seed; for (let i = out.length - 1; i > 0; i--) { x = (x * 1103515245 + 12345) % 2147483648; const j = x % (i + 1); [out[i], out[j]] = [out[j], out[i]]; } return out; };
const base = { now: NOW, limit: 6, tokenBudget: 400, estimateTokens: (text: string) => text.length };
const SAME = Array.from({ length: 24 }, (_, i) => made(`m${String(i).padStart(2, "0")}`, `小滿去散步${"。".repeat(i % 3)}`, 0.5, 3, { category: i % 2 ? "daily" : "experience", tags: ["散步"] }));

test("換順序讀，想起來的一樣：有線索、沒線索、有連結、字數放不下、會反芻、整理時列的舊記憶", () => {
    const links = { "m01|m09": { t: "time", s: 0.9 }, "m01|m14": { t: "time", s: 0.9 } } as never;
    const worry = SAME.slice(0, 5).map((entry, i) => ({ ...entry, id: `w${i}`, metadata: { room: "unresolved", unresolvedState: "open" } }));
    const cases = { 有線索: { ...base, queryText: "散步" }, 沒線索: { ...base }, 有連結: { ...base, queryText: "散步", links }, 放不下: { ...base, queryText: "散步", tokenBudget: 31 } };
    for (const [name, options] of Object.entries(cases)) {
        const wanted = rankLongTermMemories(SAME, options).map(entry => entry.id);
        for (let seed = 1; seed < 12; seed++) assert.deepEqual(rankLongTermMemories(shuffled(SAME, seed), options).map(entry => entry.id), wanted, `${name} ${seed}`);
    }
    for (let seed = 1; seed < 12; seed++) {
        const list = [...SAME, ...worry], pick = (order: MemoryEntry[]) => rankLongTermMemories(order, { ...base, queryText: "散步", rng: () => 0.01, ruminationChance: 1 }).map(entry => entry.id);
        assert.deepEqual(pick(shuffled(list, seed)), pick(list));
        assert.deepEqual(pickRelatedForSummary(shuffled(SAME, seed), "散步", { now: NOW }).map(entry => entry.id), pickRelatedForSummary(SAME, "散步", { now: NOW }).map(entry => entry.id));
    }
});

test("同分時：重要的先，一樣重要就看事情哪天發生，再看編號", () => {
    const list = [made("b", "甲", 0.5, 3), made("a", "乙", 0.5, 3), made("c", "丙", 0.9, 30), made("d", "丁", 0.5, 9, { metadata: { eventAt: new Date(NOW - DAY).toISOString() } })];
    assert.deepEqual(byWorth(list).map(entry => entry.id), ["c", "d", "a", "b"]);
});
