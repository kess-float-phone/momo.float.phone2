import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { compareByMemoryTime, isDateKey, memoryDateKey, memoryShortDateRange, refreshBoxTimeSpan, withMemoryDate } from "../../lib/memory-date-edit";
import { memoryDateLabel } from "../../lib/memory-injector";
import { dateHits, memoryTimeRange } from "../../lib/memory-recall-query";
import { buildIntegratePrompt } from "../../lib/memory-boxes";
import { mem } from "./helpers/factory";

const TZ = "Asia/Taipei";
const NOW_ISO = "2026-12-23T04:00:00.000Z";

test("日期格式：只收真的存在的日子", () => {
    assert.equal(isDateKey("2026-12-20"), true);
    assert.equal(isDateKey("2026-02-30"), false);
    assert.equal(isDateKey("12/20"), false);
});

test("目前的日期：取記下那段時間的結束日，照角色時區算", () => {
    const entry = mem({ meta: { timeSpan: "2026-12-19T10:00:00.000Z ~ 2026-12-20T17:00:00.000Z" } });
    assert.equal(memoryDateKey(entry, TZ), "2026-12-21");
    assert.equal(memoryDateKey(mem({ meta: { timeSpan: "2026-11-30 ~ 2026-11-30" } }), TZ), "2026-11-30");
});

test("改日期：寫成只有日期的起訖，記下原本的時間；沒變就不動", () => {
    const entry = mem({ meta: { timeSpan: "2026-12-20T02:00:00.000Z ~ 2026-12-20T03:00:00.000Z" } });
    const next = withMemoryDate(entry, "2026-12-18", TZ, NOW_ISO);
    assert.equal(next.metadata?.timeSpan, "2026-12-18 ~ 2026-12-18");
    assert.equal(next.metadata?.dateEditedFrom, "2026-12-20T02:00:00.000Z ~ 2026-12-20T03:00:00.000Z");
    assert.equal(next.updatedAt, NOW_ISO);
    // 再改一次：原本的時間還是最早那個
    const again = withMemoryDate(next, "2026-12-17", TZ, NOW_ISO);
    assert.equal(again.metadata?.dateEditedFrom, "2026-12-20T02:00:00.000Z ~ 2026-12-20T03:00:00.000Z");
    assert.equal(withMemoryDate(entry, "2026-12-20", TZ, NOW_ISO), entry);
    assert.equal(withMemoryDate(entry, "壞掉", TZ, NOW_ISO), entry);
    assert.equal(withMemoryDate(mem({ meta: { origin: "box" } }), "2026-12-18", TZ, NOW_ISO).metadata?.timeSpan, undefined);
});

test("想起時的日期標籤與日期查詢讀改過的日期", () => {
    const entry = withMemoryDate(mem({ meta: { timeSpan: "2026-12-20T02:00:00.000Z ~ 2026-12-20T03:00:00.000Z" } }), "2026-12-01", TZ, NOW_ISO);
    assert.match(memoryDateLabel(entry, Date.parse(NOW_ISO), TZ), /（12\/1）/);
    const range = memoryTimeRange(entry)!;
    const dayStart = new Date(2026, 11, 1).getTime();
    assert.equal(dateHits([{ start: dayStart, end: dayStart + 86_400_000 }], [entry]).has(entry.id), true);
    assert.ok(range.start >= dayStart);
});

test("事件盒：成員改了日期就重算盒的起訖，排序與整合提示詞也照新日期", () => {
    const a = mem({ content: "第一次見面", meta: { timeSpan: "2026-12-10 ~ 2026-12-10" } });
    const b = mem({ content: "第二次見面", meta: { timeSpan: "2026-12-12 ~ 2026-12-12" } });
    const box = mem({ meta: { origin: "box", memberIds: [a.id, b.id], timeSpan: "2026-12-10 ~ 2026-12-12" } });
    const movedA = withMemoryDate(a, "2026-12-15", TZ, NOW_ISO);
    const refreshed = refreshBoxTimeSpan(box, [movedA, b]);
    assert.equal(refreshed?.metadata?.timeSpan, "2026-12-12 ~ 2026-12-15");
    assert.equal(refreshBoxTimeSpan(box, [a, b]), null);
    assert.deepEqual([movedA, b].sort(compareByMemoryTime).map(entry => entry.content), ["第二次見面", "第一次見面"]);
    const prompt = buildIntegratePrompt("小克", [movedA, b], "");
    assert.ok(prompt.indexOf("2026-12-12：第二次見面") < prompt.indexOf("2026-12-15：第一次見面"));
});

test("記憶庫顯示：只寫日期的不跑到前一天", () => {
    assert.equal(memoryShortDateRange(mem({ meta: { timeSpan: "2026-12-01 ~ 2026-12-01" } })), "12/1");
    assert.equal(memoryShortDateRange(mem({ meta: { timeSpan: "2026-12-01 ~ 2026-12-03" } })), "12/1–12/3");
});
