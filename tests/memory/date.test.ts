import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { DATE_BOOST, VAGUE_DATE_BOOST, dateBoosts, hasTopic, parseDateRanges } from "../../lib/memory-recall-query";
import { NOW, mem } from "./helpers/factory";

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

const NOON = 12 * 3_600_000;
const covers = (text: string, y: number, m: number, d: number, now = NOW) => parseDateRanges(text, now).some(range => at(y, m, d) + NOON >= range.start && at(y, m, d) + NOON < range.end);

test("幾天前、幾週前、幾個月前、幾年前算對日子（現在是 2026-06-15 週一）", () => {
    assert.deepEqual(parseDateRanges("三天前你說什麼", NOW), [{ start: at(2026, 6, 12), end: at(2026, 6, 13) }]);
    assert.ok(covers("10天前", 2026, 6, 5) && !covers("10天前", 2026, 6, 14));
    assert.ok(covers("前幾天", 2026, 6, 10) && !covers("前幾天", 2026, 6, 15));
    assert.ok(covers("兩週前", 2026, 6, 1) && !covers("兩個禮拜前", 2026, 6, 12));
    assert.ok(covers("三個月前", 2026, 3, 15) && !covers("三個月前", 2026, 5, 15));
    assert.ok(covers("半年前", 2025, 12, 20) && covers("兩年前", 2024, 8, 1) && !covers("兩年前", 2025, 8, 1));
    assert.ok(covers("一個月前", 2026, 4, 30, at(2026, 5, 31) + NOON), "31 號往回推");
});

test("去年的 12 月 24 號就是去年；沒寫年份、還沒到的日子算去年", () => {
    const xmas = at(2026, 12, 24) + NOON;
    for (const text of ["去年的12月24號", "去年12月24號", "去年的 12/24", "去年今天"]) {
        assert.ok(covers(text, 2025, 12, 24, xmas), text);
        assert.ok(!covers(text, 2026, 12, 24, xmas), text);
        assert.equal(parseDateRanges(text, xmas).length, 1, text);
    }
    assert.ok(covers("12月31號", 2025, 12, 31, xmas) && !covers("12月31號", 2026, 12, 31, xmas));
    assert.ok(covers("12月24號", 2026, 12, 24, xmas), "今天就是今天");
});

test("上週五是那一天，上上週不是上週；後面接別的詞不算星期幾", () => {
    assert.deepEqual(parseDateRanges("上週五", NOW), [{ start: at(2026, 6, 12), end: at(2026, 6, 13) }]);
    assert.ok(covers("上上週", 2026, 6, 2) && !covers("上上週", 2026, 6, 10));
    assert.ok(covers("上上個月", 2026, 4, 10) && !covers("上上個月", 2026, 5, 10));
    for (const text of ["上週一起吃飯", "上週日記", "上週天氣"]) assert.ok(covers(text, 2026, 6, 9), text);
});

test("今天、最近：有主題時只是小加分，只問近況才以時間為主；明確日期不受影響", () => {
    for (const text of ["最近怎麼樣", "你今天過得好嗎", "最近都在忙什麼呀", "今天還好嗎？"]) assert.equal(hasTopic(text), false, text);
    for (const text of ["今天又想到那隻橘貓", "最近妳妹妹還好嗎", "今天好累"]) assert.equal(hasTopic(text), true, text);
    const today = mem({ content: "煮了味噌湯" });
    const old = mem({ content: "三天前的事", ageDays: 3 });
    assert.equal(dateBoosts("最近怎麼樣", [today], NOW).get(today.id), DATE_BOOST);
    assert.equal(dateBoosts("今天又想到那隻橘貓", [today], NOW).get(today.id), VAGUE_DATE_BOOST);
    assert.equal(dateBoosts("三天前那隻橘貓", [today, old], NOW).get(old.id), DATE_BOOST);
    assert.equal(dateBoosts("三天前那隻橘貓", [today, old], NOW).has(today.id), false);
});
