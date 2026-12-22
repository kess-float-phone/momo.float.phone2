import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { ROOM_DECAY_FLOOR, roomDecay, roomOf, LEGACY_PROMISE_HOPE_DAYS } from "../../lib/memory-rooms";
import { effectiveImportance } from "../../lib/memory-scoring";
import { DAY, HOUR, NOW, mem } from "./helpers/factory";

test("近況：一天後照每小時 0.9972 淡", () => {
    const entry = mem({ ageDays: 1, meta: { room: "recent" } });
    assert.ok(Math.abs(roomDecay(entry, undefined, NOW) - Math.pow(0.9972, 24)) < 1e-9);
});

test("近況再久也留八成", () => {
    const entry = mem({ ageDays: 400, meta: { room: "recent" } });
    assert.equal(roomDecay(entry, undefined, NOW), ROOM_DECAY_FLOOR.recent);
    assert.equal(ROOM_DECAY_FLOOR.recent, 0.8);
});

test("心裡、關於你、學的事：每小時 0.9995、下限九成", () => {
    for (const room of ["bond", "about_you", "craft"] as const) {
        const day = mem({ ageDays: 1, meta: { room } });
        assert.ok(Math.abs(roomDecay(day, undefined, NOW) - Math.pow(0.9995, 24)) < 1e-9, room);
        const old = mem({ ageDays: 365, meta: { room } });
        assert.equal(roomDecay(old, undefined, NOW), 0.9, room);
    }
});

test("我自己、放不下、盼著不會淡", () => {
    for (const room of ["self", "unresolved", "hopes"] as const) {
        assert.equal(roomDecay(mem({ ageDays: 900, meta: { room } }), undefined, NOW), 1, room);
    }
});

test("從最後一次被想起算起", () => {
    const entry = mem({ ageDays: 30, meta: { room: "bond" } });
    assert.ok(Math.abs(roomDecay(entry, NOW - 2 * HOUR, NOW) - Math.pow(0.9995, 2)) < 1e-9);
});

test("重要的舊記憶不會輸給瑣碎的新記憶", () => {
    const big = mem({ ageDays: 200, importance: 1, meta: { room: "bond" } });
    const small = mem({ ageDays: 0, importance: 0.25, meta: { room: "recent" } });
    assert.ok(effectiveImportance(big, undefined, NOW) > effectiveImportance(small, undefined, NOW));
});

test("舊的約定記憶：30 天內算盼著，更久的放在心裡", () => {
    const fresh = mem({ ageDays: 5, category: "promise" });
    const old = mem({ ageDays: LEGACY_PROMISE_HOPE_DAYS + 1, category: "promise" });
    assert.equal(roomOf(fresh, NOW), "hopes");
    assert.equal(roomOf(old, NOW), "bond");
    // 有存房間的照存的
    assert.equal(roomOf(mem({ ageDays: 90, category: "promise", meta: { room: "hopes" } }), NOW), "hopes");
});

test("沒有房間的日常記憶推成近況", () => {
    assert.equal(roomOf(mem({ category: "daily" }), NOW), "recent");
    assert.equal(roomOf(mem({}), NOW), "recent");
    assert.equal(DAY, 86_400_000);
});
