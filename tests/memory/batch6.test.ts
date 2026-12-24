import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { applyRescore, parseRescore, planRescoreUndo, rescoreCandidates, runRescore, type RescoreRun } from "../../lib/memory-rescore";
import type { MemoryEntry } from "../../lib/memory-types";
import { DAY, NOW, mem } from "./helpers/factory";

const heartFromRecent = (extra: Record<string, unknown> = {}) =>
    mem({ importance: 1, ageDays: 10, embedding: [0.1, 0.2], meta: { batchId: "b1", room: "bond", roomFrom: "recent", roomMovedAt: NOW - 5 * DAY, ...extra } });

test("重新評分候選：只挑模型打分、重要度 ≥ 0.99、沒有新版標記、還沒檢查過的長期記憶", () => {
    const summary = mem({ importance: 1, meta: { batchId: "b1" } });
    const digest = mem({ importance: 1, meta: { origin: "digest" } });
    const imported = mem({ importance: 1, meta: { origin: "import" } });
    const checked = mem({ importance: 1, meta: { batchId: "b1" } });
    const excluded = [
        mem({ importance: 1, meta: { origin: "user_manual" } }),
        mem({ importance: 1, meta: { origin: "user_edited" } }),
        mem({ id: "x_manual_1", importance: 1 }),
        mem({ importance: 1, meta: { origin: "ai_tool" } }),
        mem({ importance: 1, meta: { origin: "box", batchId: "b1" } }),
        mem({ importance: 1, meta: { origin: "group_topic" } }),
        mem({ type: "core", importance: 0.95 }),
        mem({ type: "core", importance: 1, meta: { batchId: "b1" } }),
        mem({ importance: 1, meta: { batchId: "b1", scoreV: 2 } }),
        mem({ importance: 0.8, meta: { batchId: "b1" } }),
        mem({ importance: 1 }),
    ];
    const runs: RescoreRun[] = [{ id: "r", at: "", checked: [checked.id], items: [] }];
    const ids = rescoreCandidates([summary, digest, imported, checked, ...excluded], runs).map(entry => entry.id);
    assert.deepEqual(ids, [summary.id, digest.id, imported.id]);
});

test("重新評分：備份寫不進去就整個不動，一條都不改", async () => {
    const entry = heartFromRecent();
    let saves = 0;
    await assert.rejects(runRescore("夏以晝", {
        load: async () => [entry],
        call: async () => ({ content: '[{"id":"R1","importance":1}]' }),
        save: async () => { saves++; },
        runs: () => [],
        writeRuns: async () => { throw new Error("disk full"); },
        recall: {},
        now: () => NOW,
    }));
    assert.equal(saves, 0);
});

test("重新評分：先寫備份再改，備份有舊值，只留最近 3 次", async () => {
    const entry = heartFromRecent();
    const order: string[] = [];
    let written: RescoreRun[] = [];
    const old: RescoreRun[] = [1, 2, 3].map(n => ({ id: `r${n}`, at: "", checked: [], items: [] }));
    const result = await runRescore("夏以晝", {
        load: async () => [entry],
        call: async () => ({ content: '[{"id":"R1","importance":1}]' }),
        save: async () => { order.push("save"); },
        runs: () => old,
        writeRuns: async runs => { order.push("backup"); written = runs; },
        recall: {},
        now: () => NOW,
    });
    assert.deepEqual(order, ["backup", "save"]);
    assert.deepEqual(result, { checked: 1, changed: 1, failedBatches: 0 });
    assert.equal(written.length, 3);
    assert.deepEqual(written.map(run => run.id).slice(0, 2), ["r2", "r3"]);
    assert.deepEqual(written[2].items[0], { id: entry.id, importance: 1, room: "bond", roomFrom: "recent", roomMovedAt: NOW - 5 * DAY, after: { importance: 0, room: "recent" } });
});

test("套用新分數：只改重要度與房間，內容、向量、日期不動；不夠格搬回近況，夠格留在心裡", () => {
    const low = heartFromRecent();
    const high = heartFromRecent();
    const direct = mem({ importance: 1, meta: { batchId: "b1", room: "bond" } }); // 直接放進心裡的，房間不動
    const scores = new Map([[low.id, 0], [high.id, 1 * 0.75], [direct.id, 0]]);
    const { updates } = applyRescore([low, high, direct], scores, {}, NOW);
    const byId = new Map(updates.map(entry => [entry.id, entry]));
    const lowNext = byId.get(low.id)!;
    assert.equal(lowNext.importance, 0);
    assert.equal(lowNext.metadata?.room, "recent");
    for (const key of ["content", "embedding", "createdAt", "updatedAt", "characterId", "type"] as const) {
        assert.deepEqual(lowNext[key], low[key]);
    }
    assert.equal(lowNext.metadata?.batchId, "b1");
    const highNext = byId.get(high.id)!;
    assert.equal(highNext.importance, 0.75);
    assert.equal(highNext.metadata?.room, "bond");
    assert.equal(highNext.metadata?.roomMovedAt, high.metadata?.roomMovedAt);
    const directNext = byId.get(direct.id)!;
    assert.equal(directNext.metadata?.room, "bond");
    assert.equal(directNext.importance, 0);
});

test("解析失敗或缺的那條維持原樣：不更新、不進備份", async () => {
    const a = heartFromRecent();
    const b = heartFromRecent();
    assert.equal(parseRescore("好。", [a, b]).size, 0);
    const parsed = parseRescore('[{"id":"R1","importance":2},{"id":"R2","importance":null},{"id":"R9","importance":1}]', [a, b]);
    assert.deepEqual([...parsed.keys()], [a.id]);
    const { updates, backup } = applyRescore([a, b], parsed, {}, NOW);
    assert.deepEqual(updates.map(entry => entry.id), [a.id]);
    assert.deepEqual(backup.map(item => item.id), [a.id]);

    let wrote = false;
    let saves = 0;
    const result = await runRescore("夏以晝", {
        load: async () => [a, b],
        call: async () => ({ content: "好。" }),
        save: async () => { saves++; },
        runs: () => [],
        writeRuns: async () => { wrote = true; },
        recall: {},
        now: () => NOW,
    });
    assert.deepEqual(result, { checked: 0, changed: 0, failedBatches: 1 });
    assert.equal(saves, 0);
    assert.equal(wrote, false);
});

test("復原：還在的記憶放回重要度與房間欄位，刪掉的略過；原本沒有的欄位拿掉", () => {
    const kept = heartFromRecent();
    const changed: MemoryEntry = { ...kept, importance: 0, metadata: { ...kept.metadata, room: "recent", roomFrom: "bond", roomMovedAt: NOW } };
    const plain = mem({ importance: 1, meta: { batchId: "b1" } });
    const plainChanged: MemoryEntry = { ...plain, importance: 0.25, metadata: { ...plain.metadata, room: "recent", roomFrom: "x", roomMovedAt: NOW } };
    const run: RescoreRun = {
        id: "r", at: "", checked: [kept.id, plain.id, "gone"],
        items: [
            { id: kept.id, importance: 1, room: "bond", roomFrom: "recent", roomMovedAt: NOW - 5 * DAY },
            { id: plain.id, importance: 1 },
            { id: "gone", importance: 1 },
        ],
    };
    const restored = planRescoreUndo(run, [changed, plainChanged]);
    assert.equal(restored.length, 2);
    assert.equal(restored[0].importance, 1);
    assert.deepEqual(restored[0].metadata, kept.metadata);
    assert.equal(restored[0].content, kept.content);
    assert.equal(restored[1].importance, 1);
    assert.deepEqual(restored[1].metadata, plain.metadata);
});
