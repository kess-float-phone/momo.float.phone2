import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { applyCalibration, buildCalibrationPrompt, parseCalibrationResult } from "../../lib/memory-calibration";
import { mem } from "./helpers/factory";

test("校準提示詞：帶原本的記憶、日期與使用者的說明", () => {
    const prompt = buildCalibrationPrompt({ characterName: "小克", content: "她喜歡喝黑咖啡", dateLabel: "昨天（12/22）", note: "這條記錯了，其實是拿鐵" });
    assert.match(prompt, /你是小克/);
    assert.match(prompt, /她喜歡喝黑咖啡/);
    assert.match(prompt, /12\/22/);
    assert.match(prompt, /其實是拿鐵/);
});

test("解析改寫結果：拿掉程式碼框、引號、開頭說明；空的或太長的不收", () => {
    assert.equal(parseCalibrationResult("她喜歡喝拿鐵"), "她喜歡喝拿鐵");
    assert.equal(parseCalibrationResult("```\n她喜歡喝拿鐵\n```"), "她喜歡喝拿鐵");
    assert.equal(parseCalibrationResult("改寫後：「她喜歡喝拿鐵」"), "她喜歡喝拿鐵");
    assert.equal(parseCalibrationResult('{"content":"她喜歡喝拿鐵"}'), "她喜歡喝拿鐵");
    assert.equal(parseCalibrationResult("   "), null);
    assert.equal(parseCalibrationResult(null), null);
    assert.equal(parseCalibrationResult("字".repeat(700)), null);
});

test("套用校準：只換這一條的內容，留下原本的內容，可以拿原本那份復原", () => {
    const entry = mem({ content: "她喜歡喝黑咖啡", embedding: [1, 0], meta: { room: "bond", timeSpan: "2026-12-22 ~ 2026-12-22" } });
    const next = applyCalibration(entry, "她喜歡喝拿鐵", "其實是拿鐵", "2026-12-23T00:00:00.000Z", [0, 1]);
    assert.equal(next.id, entry.id);
    assert.equal(next.content, "她喜歡喝拿鐵");
    assert.deepEqual(next.embedding, [0, 1]);
    assert.equal(next.metadata?.origin, "user_edited");
    assert.equal(next.metadata?.room, "bond");
    assert.equal(next.metadata?.timeSpan, "2026-12-22 ~ 2026-12-22");
    assert.deepEqual(next.metadata?.calibrations, [{ at: "2026-12-23T00:00:00.000Z", from: "她喜歡喝黑咖啡", note: "其實是拿鐵" }]);
    // 原本那份沒被改到（復原時整條存回去）
    assert.equal(entry.content, "她喜歡喝黑咖啡");
    assert.equal(applyCalibration(mem({ meta: { origin: "user_manual" } }), "x", "y", "t", undefined).metadata?.origin, "user_manual");
});
