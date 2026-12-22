import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { parseDateRanges } from "../../lib/memory-recall-query";
import { NOW } from "./helpers/factory";

const DAY = 86_400_000;
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();

test("1/2、2/3、3/4 這種分數不當成日期", () => {
    for (const text of ["吃了 1/2 個蛋糕", "大概 2/3 的人", "3/4 杯水", "機率 1/10"]) {
        assert.deepEqual(parseDateRanges(text, NOW), [], text);
    }
});

test("12/15、5/20 照樣是日期；分數寫法後面接「號」也算", () => {
    const [a] = parseDateRanges("12/15 那天好冷", NOW);
    assert.equal(a.start, at(2025, 12, 15) - DAY);
    const [b] = parseDateRanges("5/20 去吃飯", NOW);
    assert.equal(b.start, at(2026, 5, 20) - DAY);
    const [c] = parseDateRanges("1/2號", NOW);
    assert.equal(c.start, at(2026, 1, 2) - DAY);
});

test("前後接數字或斜線的不算（2024/1/2、1/2/3）", () => {
    assert.deepEqual(parseDateRanges("1/2/3", NOW), []);
    assert.deepEqual(parseDateRanges("0.5/1", NOW), []);
});

test("中文日期與相對日期", () => {
    const [m] = parseDateRanges("去年12月", NOW);
    assert.deepEqual(m, { start: at(2025, 12, 1), end: at(2026, 1, 1) });
    const [d] = parseDateRanges("三月四號", NOW);
    assert.equal(d.start, at(2026, 3, 4) - DAY);
    const [y] = parseDateRanges("昨天", NOW);
    assert.deepEqual(y, { start: at(2026, 6, 14), end: at(2026, 6, 15) });
});
