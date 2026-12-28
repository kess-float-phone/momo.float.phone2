import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { ANCHOR_VERSION, LEGACY_ANCHOR_CUTOFF, hopeStateOf, planRoomConsolidation, roomDecay, roomOf } from "../../lib/memory-rooms";
import { filterStaleUpdates, isMisanchoredLegacyPromise, planConsolidation } from "../../lib/memory-consolidation";
import { DAY, NOW, mem } from "./helpers/factory";

const noLast = () => undefined;

test("晉升：重要度 4 以上立刻、3 放過一天；日常和不重要的留在近況", () => {
    const important = mem({ importance: 0.75, meta: { room: "recent" } });
    const matured = mem({ importance: 0.5, ageDays: 2, meta: { room: "recent" } });
    const young = mem({ importance: 0.5, ageDays: 0.5, meta: { room: "recent" } });
    const daily = mem({ importance: 0.5, ageDays: 9, category: "daily", meta: { room: "recent" } });
    const small = mem({ importance: 0.25, ageDays: 9, category: "relationship", meta: { room: "recent" } });
    const { moves } = planRoomConsolidation([important, matured, young, daily, small], noLast, NOW);
    const reasons = Object.fromEntries(moves.map(move => [move.id, move.reason]));
    assert.equal(reasons[important.id], "important");
    assert.equal(reasons[matured.id], "matured");
    assert.equal(reasons[daily.id], undefined);
    assert.equal(reasons[small.id], undefined);
    assert.equal(reasons[young.id], undefined);
    assert.ok(moves.every(move => move.to === "bond"));
});

test("上限只算近況：超過的最淡的沉下去，不刪", () => {
    const recent = Array.from({ length: 6 }, (_, i) => mem({ importance: 0.25, ageDays: i, meta: { room: "recent" } }));
    const others = Array.from({ length: 10 }, () => mem({ importance: 0.1, meta: { room: "self" } }));
    const { dormant } = planRoomConsolidation([...recent, ...others], noLast, NOW, 4);
    assert.equal(dormant.length, 2);
    // 最舊的兩條先沉
    assert.deepEqual(new Set(dormant), new Set([recent[5].id, recent[4].id]));
    assert.ok(others.every(entry => !dormant.includes(entry.id)));
});

test("事件盒裡的記憶不算上限也不會沉", () => {
    const boxed = Array.from({ length: 5 }, () => mem({ importance: 0.1, ageDays: 3, meta: { room: "recent", boxId: "box1" } }));
    const plain = Array.from({ length: 3 }, () => mem({ importance: 0.25, meta: { room: "recent" } }));
    const { dormant } = planRoomConsolidation([...boxed, ...plain], noLast, NOW, 3);
    assert.deepEqual(dormant, []);
});

test("沉下去：只標記，內容不動", () => {
    const entries = Array.from({ length: 3 }, (_, i) => mem({ importance: 0.25, ageDays: i, content: `事 ${i}`, meta: { room: "recent" } }));
    const { updates, result } = planConsolidation(entries, {}, NOW, 2);
    assert.equal(result.dormant, 1);
    const sunk = updates.find(entry => entry.metadata?.dormant);
    assert.ok(sunk);
    assert.equal(sunk!.content, entries.find(entry => entry.id === sunk!.id)!.content);
});

test("盼著超過 7 天變惦記，但舊的約定記憶（房間是推的）不會", () => {
    const hope = mem({ ageDays: 10, meta: { room: "hopes", hopeState: "active" } });
    const legacy = mem({ ageDays: 10, category: "promise" });
    const { updates } = planConsolidation([hope, legacy], {}, NOW);
    assert.equal(updates.find(entry => entry.id === hope.id)?.metadata?.hopeState, "anchor");
    assert.equal(updates.find(entry => entry.id === legacy.id), undefined);
});

test("舊版誤設成惦記的很久以前的約定：只在讀取時當成心裡，整理時不寫回", () => {
    const created = NOW - 90 * DAY;
    const wrong = mem({ category: "promise", createdAt: new Date(created).toISOString(), meta: { room: "hopes", hopeState: "anchor", hopeAnchoredAt: new Date(NOW - DAY).toISOString() } });
    const legit = mem({ category: "promise", ageDays: 20, meta: { room: "hopes", hopeState: "anchor", hopeAnchoredAt: new Date(NOW - 12 * DAY).toISOString() } });
    const before = JSON.stringify(wrong);
    assert.equal(isMisanchoredLegacyPromise(wrong), true);
    assert.equal(isMisanchoredLegacyPromise(legit), false);
    // 讀取時：心裡、沒有惦記狀態、會照心裡的速度淡（有九成下限）
    assert.equal(roomOf(wrong, NOW), "bond");
    assert.equal(hopeStateOf(wrong), "active");
    assert.equal(roomDecay(wrong, undefined, NOW), 0.9);
    assert.equal(roomOf(legit, NOW), "hopes");
    assert.equal(hopeStateOf(legit), "anchor");
    // 整理：不產生任何要寫回的更新，存的欄位原樣不動
    const { updates } = planConsolidation([wrong, legit], {}, NOW);
    assert.equal(updates.length, 0);
    assert.equal(JSON.stringify(wrong), before);
    assert.equal(wrong.metadata?.room, "hopes");
    assert.equal(wrong.metadata?.hopeState, "anchor");
    assert.equal("legacyPromiseRepair" in (wrong.metadata ?? {}), false);
});

test("之後真的盼著、隔很久才設成惦記的，不會被當成舊版誤設", () => {
    const anchoredAt = LEGACY_ANCHOR_CUTOFF + 5 * DAY;
    const future = mem({ category: "promise", createdAt: new Date(anchoredAt - 40 * DAY).toISOString(), meta: { room: "hopes", hopeState: "anchor", hopeAnchoredAt: new Date(anchoredAt).toISOString() } });
    assert.equal(isMisanchoredLegacyPromise(future), false);
    assert.equal(roomOf(future, anchoredAt + DAY), "hopes");
    const marked = mem({ category: "promise", ageDays: 90, meta: { room: "hopes", hopeState: "anchor", hopeAnchoredAt: new Date(NOW - DAY).toISOString(), anchorV: ANCHOR_VERSION } });
    assert.equal(isMisanchoredLegacyPromise(marked), false);
    // 新設的惦記都會寫上版本標記
    const hope = mem({ category: "promise", ageDays: 40, meta: { room: "hopes", hopeState: "active" } });
    const anchored = planConsolidation([hope], {}, NOW).updates[0];
    assert.equal(anchored.metadata?.anchorV, ANCHOR_VERSION);
    assert.equal(isMisanchoredLegacyPromise(anchored), false);
});

test("背景整理：讀出來之後被刪或被改過的不寫", () => {
    const a = mem({ content: "甲" });
    const b = mem({ content: "乙" });
    const c = mem({ content: "丙" });
    const updates = [a, b, c].map(entry => ({ ...entry, metadata: { ...entry.metadata, dormant: true } }));
    const current = [a, { ...b, content: "乙（改過）", updatedAt: new Date(NOW).toISOString() }];
    assert.deepEqual(filterStaleUpdates(updates, [a, b, c], current).map(entry => entry.id), [a.id]);
});
