import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eventAtForDateKey, localDateKey, memoryEventTime, resolveItemDate } from "../../lib/memory-event-time";
import { effectiveRecency, parseSummaryItems } from "../../lib/memory-scoring";
import { roomDecay } from "../../lib/memory-rooms";
import { buildSummaryAppendix } from "../../lib/memory-summarizer";
import { withMemoryDate } from "../../lib/memory-date-edit";
import { parseDateRanges } from "../../lib/memory-recall-query";
import { extractEntitySignals } from "../../lib/memory-entity-recall";
import { DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { DAY, NOW, mem } from "./helpers/factory";

const iso = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

// ── 1. 每條記憶的發生日期 ──

test("總結輸出的 date：在這批範圍內收下並縮到那天；超出前後一天就不收", () => {
    const earliest = iso(2026, 6, 1, 9), latest = iso(2026, 6, 5, 22);
    const r = resolveItemDate("2026-06-02", earliest, latest)!;
    assert.equal(localDateKey(Date.parse(r.eventAt)), "2026-06-02");
    const [a, b] = r.timeSpan.split(" ~ ").map(Date.parse);
    assert.ok(a >= new Date(2026, 5, 2).getTime() && b < new Date(2026, 5, 3).getTime());
    assert.ok(resolveItemDate("2026-06-06", earliest, latest)); // 前後一天容錯
    assert.equal(resolveItemDate("2026-06-09", earliest, latest), null);
    assert.equal(resolveItemDate("2026-02-30", earliest, latest), null);
    assert.equal(resolveItemDate(undefined, earliest, latest), null);
});

test("解析總結：date、entities（最多 12 個、去重）", () => {
    const names = Array.from({ length: 15 }, (_, i) => `名字${i}`);
    const [item] = parseSummaryItems(JSON.stringify([{ content: "一起去看展", importance: 3, date: "2026-06-02", entities: ["小澄", "小澄", ...names] }]))!;
    assert.equal(item.date, "2026-06-02");
    assert.equal(item.entities!.length, 12);
    assert.equal(item.entities![0], "小澄");
    const [bad] = parseSummaryItems(JSON.stringify([{ content: "x", importance: 3, date: "6月2日" }]))!;
    assert.equal(bad.date, undefined);
});

test("提示詞要求 date 與 entities", () => {
    const appendix = buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, "");
    assert.match(appendix, /- date：/);
    assert.match(appendix, /- entities：/);
});

test("多新、衰減看發生時間；沒有 eventAt 的舊記憶照舊用建立時間", () => {
    const oldEvent = mem({ ageDays: 0, meta: { eventAt: new Date(NOW - 60 * DAY).toISOString() } });
    const fresh = mem({ ageDays: 0 });
    assert.equal(memoryEventTime(fresh), Date.parse(fresh.createdAt));
    assert.ok(effectiveRecency(oldEvent, undefined, NOW) < effectiveRecency(fresh, undefined, NOW));
    const recentRoom = { meta: { room: "recent" } };
    const a = mem({ ageDays: 0, meta: { ...recentRoom.meta, eventAt: new Date(NOW - 10 * DAY).toISOString() } });
    const b = mem({ ageDays: 0, meta: recentRoom.meta });
    assert.ok(roomDecay(a, undefined, NOW) <= roomDecay(b, undefined, NOW));
});

test("改日期時發生時間一起改", () => {
    const entry = mem({ ageDays: 1, meta: { timeSpan: `${iso(2026, 6, 10)} ~ ${iso(2026, 6, 10)}` } });
    const edited = withMemoryDate(entry, "2026-05-01", "Asia/Taipei", new Date(NOW).toISOString());
    assert.equal(edited.metadata?.eventAt, eventAtForDateKey("2026-05-01"));
    assert.equal(localDateKey(memoryEventTime(edited)), "2026-05-01");
});

test("時間連結、回填順序、匯入、摘要日期都讀發生時間", () => {
    assert.match(readFileSync("lib/memory-links.ts", "utf8"), /return memoryEventTime\(entry\)/);
    assert.match(readFileSync("lib/memory-link-backfill.ts", "utf8"), /memoryEventIso\(entry\)/);
    assert.match(readFileSync("lib/memory-import.ts", "utf8"), /eventAt: eventAtForDateKey\(item\.date\)/);
    assert.match(readFileSync("lib/memory-summarizer.ts", "utf8"), /zonedDateKey\(memoryEventIso\(entry\), context\.timeZone\)/);
});

// ── 2. 日期說法 ──

const now = new Date(2026, 11, 24, 15).getTime(); // 2026-12-24（週四）
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const covers = (text: string, y: number, m: number, d: number) => parseDateRanges(text, now).some(r => r.start <= day(y, m, d) && r.end > day(y, m, d));

test("日期說法：年份、整年、今天、大前天、這個月、最近、簡體寫法", () => {
    assert.ok(covers("2024年3月4日那次", 2024, 3, 4));
    assert.ok(covers("2024-03-04", 2024, 3, 4));
    assert.ok(covers("2024年3月", 2024, 3, 20));
    assert.ok(!covers("2024年3月", 2024, 4, 2));
    assert.ok(covers("2024年的時候", 2024, 8, 1));
    assert.ok(covers("去年我們", 2025, 7, 1));
    assert.ok(!covers("去年我們", 2026, 7, 1));
    assert.ok(covers("前年", 2024, 2, 1));
    assert.ok(covers("今天", 2026, 12, 24));
    assert.ok(covers("大前天", 2026, 12, 21));
    assert.ok(!covers("大前天", 2026, 12, 22));
    assert.ok(covers("這個月", 2026, 12, 3));
    assert.ok(covers("最近幾天", 2026, 12, 19));
    assert.ok(covers("最近", 2026, 12, 12));
    assert.ok(covers("上周", 2026, 12, 15));
    assert.ok(covers("上个月", 2026, 11, 10));
    assert.ok(covers("这周", 2026, 12, 22));
    assert.ok(covers("3月4号", 2026, 3, 4));
    // 原本的照舊
    assert.ok(covers("去年三月", 2025, 3, 10));
    assert.ok(covers("12/15那天", 2026, 12, 15));
});

// ── 3. 人名清單 ──

test("總結記下的人名清單在點名時當標籤用", () => {
    const entries = [
        mem({ content: "週末去咖啡店", tags: ["咖啡"], meta: { entities: ["阿蓁"] } }),
        ...Array.from({ length: 20 }, (_, i) => mem({ content: `日常${i}`, tags: ["日常"] })),
    ];
    const signals = extractEntitySignals("你還記得阿蓁嗎", entries);
    assert.ok(signals.some(s => s.key.includes("阿蓁")));
    const tagOnly = extractEntitySignals("阿蓁今天傳訊息給我", entries);
    assert.ok(tagOnly.some(s => s.source === "tag"));
});

// ── 4. 常被想起：現實向 App 才算，預覽不算 ──

test("行事曆、棲所、日記、朋友圈生成時才記「被想起」；虛構 App 不記", () => {
    for (const file of ["lib/calendar-engine.ts", "lib/dwelling-engine.ts", "lib/diary-entry-engine.ts", "lib/moments-engine.ts"]) {
        assert.match(readFileSync(file, "utf8"), /if \(countRecall\) recordAppRecall\(/, file);
    }
    for (const file of ["lib/dream-theatre.ts", "lib/story-engine.ts", "lib/vn-engine.ts", "lib/cocreate-engine.ts", "lib/black-market-scene-engine.ts"]) {
        assert.doesNotMatch(readFileSync(file, "utf8"), /recordAppRecall|recordMemoryUsage/, file);
    }
});
