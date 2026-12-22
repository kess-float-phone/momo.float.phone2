import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";

test("冷場兜底：觸發時刻落在推送安靜時段就順延到時段結束，不在時段內原樣不動", async () => {
    const { savePushQuietHours } = await import("../../lib/push-client");
    const { rollPastPushQuietHours } = await import("../../lib/push-bailout-client");
    savePushQuietHours("23:00-07:30");
    const at = (h: number, m: number, dayOffset = 0) => new Date(2026, 11, 22 + dayOffset, h, m, 0, 0).getTime();
    assert.equal(rollPastPushQuietHours(at(20, 0)), at(20, 0));
    // 跨午夜的時段：夜裡順延到隔天早上，清晨順延到當天早上
    assert.equal(rollPastPushQuietHours(at(23, 40)), at(7, 30, 1));
    assert.equal(rollPastPushQuietHours(at(3, 15)), at(7, 30));
    assert.equal(rollPastPushQuietHours(at(7, 30)), at(7, 30));
    savePushQuietHours("13:00-14:00");
    assert.equal(rollPastPushQuietHours(at(13, 20)), at(14, 0));
});
