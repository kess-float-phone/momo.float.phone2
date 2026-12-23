import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildSummaryStatus, canAdvanceWatermark, countInPickedRange, countPendingForCore, decideWatermarkAdvance, pickedRangeBounds, laterTimestamp, rangeAfterTimestamp, rangeCoversPending } from "../../lib/memory-summary-status";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

test("整理範圍：接著上次從進度開始，全部歷史從頭，最近 N 天從 N 天前", () => {
    const mark = iso(NOW - 20 * DAY);
    assert.equal(rangeAfterTimestamp("auto", mark, NOW), mark);
    assert.equal(rangeAfterTimestamp("auto", null, NOW), undefined);
    assert.equal(rangeAfterTimestamp("all", mark, NOW), undefined);
    assert.equal(rangeAfterTimestamp(7, mark, NOW), iso(NOW - 7 * DAY));
});

test("進度：範圍從進度接上才推進，跳過一段的不推進", () => {
    const mark = iso(NOW - 20 * DAY);
    // 接著上次、全部歷史、比進度更早的範圍都接得上
    assert.equal(canAdvanceWatermark(mark, mark), true);
    assert.equal(canAdvanceWatermark(undefined, mark), true);
    assert.equal(canAdvanceWatermark(iso(NOW - 30 * DAY), mark), true);
    // 進度在 20 天前、只整理最近 7 天：中間 13 天會被跳過，不能推進
    assert.equal(canAdvanceWatermark(iso(NOW - 7 * DAY), mark), false);
    // 還沒整理過：只有從頭整理才推進
    assert.equal(canAdvanceWatermark(undefined, null), true);
    assert.equal(canAdvanceWatermark(iso(NOW - 7 * DAY), null), false);
});

test("進度只往後推，不因整理舊的一段倒退", () => {
    const newer = iso(NOW - DAY);
    const older = iso(NOW - 5 * DAY);
    assert.equal(laterTimestamp(newer, older), newer);
    assert.equal(laterTimestamp(older, newer), newer);
    assert.equal(laterTimestamp(null, older), older);
});

test("現況：算出沒整理的則數、最早一則與各範圍的則數", () => {
    const entries = [30, 15, 10, 6, 2, 0.5].map(days => ({ timestamp: iso(NOW - days * DAY) }));
    const mark = iso(NOW - 12 * DAY);
    const status = buildSummaryStatus(entries, mark, ["auto", 1, 7, "all"], NOW);
    assert.equal(status.pending, 4);
    assert.equal(status.oldestPending, iso(NOW - 10 * DAY));
    assert.equal(status.watermark, mark);
    assert.deepEqual(status.rangeCounts, { auto: 4, "1": 1, "7": 3, all: 6 });
});

test("現況：還沒整理過時全部都算沒整理", () => {
    const entries = [3, 2, 1].map(days => ({ timestamp: iso(NOW - days * DAY) }));
    const status = buildSummaryStatus(entries, null, ["auto"], NOW);
    assert.equal(status.pending, 3);
    assert.equal(status.rangeCounts.auto, 3);
});

test("核心記憶：上次提煉之後新增的長期記憶才算待提煉", () => {
    const longTerm = [5, 3, 1].map(days => ({ createdAt: iso(NOW - days * DAY) }));
    assert.equal(countPendingForCore(longTerm, iso(NOW - 4 * DAY)), 2);
    assert.equal(countPendingForCore(longTerm, null), 3);
});

test("同一個角色同時只跑一次整理：第二次直接回報正在整理", async () => {
    const { runSummarizationPipeline, isSummarizing } = await import("../../lib/memory-summarizer");
    const [first, second] = await Promise.all([
        runSummarizationPipeline("char_lock_test", "測試"),
        runSummarizationPipeline("char_lock_test", "測試"),
    ]);
    assert.equal(first.success, false);
    assert.match(second.error ?? "", /正在整理/);
    assert.equal(isSummarizing("char_lock_test"), false);
});

test("核心記憶同時只提煉一次", async () => {
    const { runCoreMemoryPipeline } = await import("../../lib/core-memory-builder");
    const [, second] = await Promise.all([
        runCoreMemoryPipeline("char_lock_test", "測試"),
        runCoreMemoryPipeline("char_lock_test", "測試"),
    ]);
    assert.match(second.error ?? "", /正在提煉/);
});

test("分批：則數與字數兩個上限先到先切，長篇不會一次塞爆", async () => {
    const { chunkSummaryEvents } = await import("../../lib/memory-summary-status");
    const short = Array.from({ length: 10 }, (_, i) => ({ content: `短${i}` }));
    assert.deepEqual(chunkSummaryEvents(short, 4, 1000).map(chunk => chunk.length), [4, 6]);
    // 每則 1000 字、上限 2500 字：兩則一批
    const long = Array.from({ length: 6 }, () => ({ content: "字".repeat(1000) }));
    assert.deepEqual(chunkSummaryEvents(long, 150, 2500).map(chunk => chunk.length), [2, 2, 2]);
    // 單則超過上限自己一批，不裁切
    const huge = [{ content: "字".repeat(5000) }, { content: "a" }, { content: "b" }];
    const chunks = chunkSummaryEvents(huge, 150, 2500);
    assert.equal(chunks[0][0].content.length, 5000);
    assert.equal(chunks.flat().length, 3);
    // 預設上限：150 則短訊息照舊一批
    assert.equal(chunkSummaryEvents(Array.from({ length: 150 }, () => ({ content: "嗨" }))).length, 1);
});

test("進度：最近 N 天其實涵蓋了全部沒整理的，照常推進", () => {
    const mark = iso(NOW - 20 * DAY);
    const after = iso(NOW - 7 * DAY);
    // 進度之後只有最近 7 天內的事件：中間沒有缺口
    const inside = [5, 3, 1].map(days => ({ timestamp: iso(NOW - days * DAY) }));
    assert.equal(rangeCoversPending(after, mark, inside), true);
    // 進度之後、7 天前還有一則沒整理：有缺口，不推進
    const gap = [10, 5, 3].map(days => ({ timestamp: iso(NOW - days * DAY) }));
    assert.equal(rangeCoversPending(after, mark, gap), false);
    // 進度以前的事件不算缺口
    const old = [25, 5].map(days => ({ timestamp: iso(NOW - days * DAY) }));
    assert.equal(rangeCoversPending(after, mark, old), true);
    // 剛好落在範圍起點上的那則不在範圍裡，算缺口
    assert.equal(rangeCoversPending(after, mark, [{ timestamp: after }]), false);
});

test("進度：還沒整理過時，最近 N 天之前沒有任何事件才推進", () => {
    const after = iso(NOW - 7 * DAY);
    assert.equal(rangeCoversPending(after, null, [{ timestamp: iso(NOW - 2 * DAY) }]), true);
    assert.equal(rangeCoversPending(after, null, [{ timestamp: iso(NOW - 9 * DAY) }, { timestamp: iso(NOW - 2 * DAY) }]), false);
});

test("整理管線：接得上就不讀時間線；接不上才讀一次看缺口", () => {
    const mark = iso(NOW - 20 * DAY);
    let loads = 0;
    const load = (entries: Array<{ timestamp: string }>) => () => { loads++; return entries; };
    assert.equal(decideWatermarkAdvance(mark, mark, load([])), true);
    assert.equal(decideWatermarkAdvance(undefined, null, load([])), true);
    assert.equal(loads, 0);
    assert.equal(decideWatermarkAdvance(iso(NOW - 7 * DAY), mark, load([{ timestamp: iso(NOW - 2 * DAY) }])), true);
    assert.equal(decideWatermarkAdvance(iso(NOW - 7 * DAY), mark, load([{ timestamp: iso(NOW - 12 * DAY) }])), false);
    assert.equal(loads, 2);
});

test("現況：各範圍會不會推進進度", () => {
    const mark = iso(NOW - 12 * DAY);
    // 進度之後最早一則在 10 天前：最近 14、30 天涵蓋全部，最近 7 天留了缺口
    const entries = [30, 15, 10, 6, 2].map(days => ({ timestamp: iso(NOW - days * DAY) }));
    const status = buildSummaryStatus(entries, mark, ["auto", 7, 14, 30, "all"], NOW);
    assert.deepEqual(status.rangeKeepsProgress, { auto: true, "7": false, "14": true, "30": true, all: true });
});

test("從聊天挑起訖：點的順序反了也照時間排，頭尾兩則都算", () => {
    const entries = [10, 8, 6, 4, 2].map(hours => ({ timestamp: iso(NOW - hours * 3_600_000) }));
    const range = pickedRangeBounds(entries[3].timestamp, entries[1].timestamp)!;
    assert.equal(range.until, entries[3].timestamp);
    assert.equal(countInPickedRange(entries, range), 3);
    assert.equal(pickedRangeBounds("壞掉", entries[0].timestamp), null);
    // 開頭那則之前、進度之後沒有沒整理的：照常推進；有的話不推進
    const mark = iso(NOW - 11 * 3_600_000);
    assert.equal(rangeCoversPending(range.since, mark, entries.filter(entry => entry.timestamp > mark)), false);
    const fromFirst = pickedRangeBounds(entries[0].timestamp, entries[3].timestamp)!;
    assert.equal(rangeCoversPending(fromFirst.since, mark, entries.filter(entry => entry.timestamp > mark)), true);
});
