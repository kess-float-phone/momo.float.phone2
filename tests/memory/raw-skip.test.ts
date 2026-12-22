import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { SUMMARIZED_RAW_TAIL, summarizedMark, summarizedRawSkip } from "../../lib/short-term-assembler";
import { setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { maintenanceDue } from "../../lib/memory-maintenance";

const ts = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();

test("群聊：要每個成員都整理過才不送，取最早的那個時間點", () => {
    setLastSummarizedTimestamp("g-a", ts(80));
    setLastSummarizedTimestamp("g-b", ts(50));
    assert.equal(summarizedMark(["g-a", "g-b"]), ts(50));
    assert.equal(summarizedMark(["g-a", "g-nobody"]), null);
});

test("整理過的原文跳過，但保留最近幾則銜接；關掉就全送", () => {
    setLastSummarizedTimestamp("solo", ts(90));
    const pool = Array.from({ length: 100 }, (_, i) => ({ kind: "history", timestamp: ts(i) }));
    const skip = summarizedRawSkip(pool, {}, ["solo"], () => true);
    assert.equal(skip.size, 100 - SUMMARIZED_RAW_TAIL);
    assert.ok(!skip.has(99));
    assert.equal(summarizedRawSkip(pool, { skipSummarizedRaw: false }, "solo", () => true).size, 0);
    assert.equal(summarizedRawSkip(pool, {}, ["solo", "g-nobody"], () => true).size, 0);
});

test("背景整理：一小時一次", () => {
    const now = Date.now();
    assert.equal(maintenanceDue(undefined, now), true);
    assert.equal(maintenanceDue(now - 10 * 60_000, now), false);
    assert.equal(maintenanceDue(now - 61 * 60_000, now), true);
});
