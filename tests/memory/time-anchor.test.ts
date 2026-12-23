import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { annotateRelativeDays, buildSummaryTimeGuide, shiftDateKey, summaryDateKeys, zonedDateKey } from "../../lib/memory-time-anchor";

test("日期照角色時區算：UTC 傍晚在台北已經是隔天", () => {
    assert.equal(zonedDateKey("2026-12-20T17:30:00.000Z", "Asia/Taipei"), "2026-12-21");
    assert.equal(zonedDateKey("2026-12-20T17:30:00.000Z", "America/New_York"), "2026-12-20");
    assert.equal(zonedDateKey("壞掉的時間", "Asia/Taipei"), "");
});

test("跨月、跨年往前推", () => {
    assert.equal(shiftDateKey("2026-03-01", -1), "2/28");
    assert.equal(shiftDateKey("2027-01-01", -2), "12/30");
    assert.equal(shiftDateKey("2026-12-31", 1), "1/1");
});

test("這批事件的日子：排序、不重複", () => {
    const keys = summaryDateKeys([
        { timestamp: "2026-12-21T02:00:00.000Z" },
        { timestamp: "2026-12-20T02:00:00.000Z" },
        { timestamp: "2026-12-21T03:00:00.000Z" },
    ], "Asia/Taipei");
    assert.deepEqual(keys, ["2026-12-20", "2026-12-21"]);
});

test("換算說明：列出日子與星期，提到相對說法", () => {
    const guide = buildSummaryTimeGuide([{ timestamp: "2026-12-20T02:00:00.000Z" }, { timestamp: "2026-12-21T02:00:00.000Z" }], "Asia/Taipei");
    assert.match(guide, /12\/20（星期日）/);
    assert.match(guide, /12\/21（星期一）/);
    assert.match(guide, /Asia\/Taipei/);
    assert.match(guide, /昨天/);
    assert.equal(buildSummaryTimeGuide([], "Asia/Taipei"), "");
});

test("換算說明：天數太多只寫起訖", () => {
    const entries = Array.from({ length: 20 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 11, 1 + i, 4)).toISOString() }));
    const guide = buildSummaryTimeGuide(entries, "UTC");
    assert.match(guide, /12\/1（星期二） 到 12\/20（星期日），共 20 天/);
});

test("同一天的批次：相對說法補上日期", () => {
    const day = ["2026-12-21"];
    assert.equal(annotateRelativeDays("她說昨天沒睡好", day), "她說昨天（12/20）沒睡好");
    assert.equal(annotateRelativeDays("前天吵架，今天和好了", day), "前天（12/19）吵架，今天（12/21）和好了");
    assert.equal(annotateRelativeDays("約好明天一起吃飯", day), "約好明天（12/22）一起吃飯");
});

test("同一個日期只補一次；已經寫了日期的不補", () => {
    const day = ["2026-12-21"];
    assert.equal(annotateRelativeDays("昨天下雨，昨晚也下", day), "昨天（12/20）下雨，昨晚也下");
    assert.equal(annotateRelativeDays("昨天（12/20）去看電影", day), "昨天（12/20）去看電影");
    assert.equal(annotateRelativeDays("昨天 12月20日 去看電影", day), "昨天 12月20日 去看電影");
    assert.equal(annotateRelativeDays("12/20 去看電影，昨天很開心", day), "12/20 去看電影，昨天很開心");
});

test("容易誤判的不補：大前天、後天、跨天批次、沒有相對說法", () => {
    assert.equal(annotateRelativeDays("大前天的事", ["2026-12-21"]), "大前天的事");
    assert.equal(annotateRelativeDays("後天的努力", ["2026-12-21"]), "後天的努力");
    assert.equal(annotateRelativeDays("昨天沒睡好", ["2026-12-20", "2026-12-21"]), "昨天沒睡好");
    assert.equal(annotateRelativeDays("一起看了電影", ["2026-12-21"]), "一起看了電影");
    // 112/20 這種數字不算已經寫了 12/20
    assert.equal(annotateRelativeDays("編號 112/200，昨天寄出", ["2026-12-21"]), "編號 112/200，昨天（12/20）寄出");
});
