import test from "node:test";
import assert from "node:assert/strict";
import { sameRowDeps } from "../../lib/chat-row-deps";

test("聊天室訊息列：輸入都沒變才沿用，任何一項換了就重畫", () => {
    const msg = { id: "m1", content: "早點睡。" };
    const token = {};
    const row = (deps: unknown[]) => ({ deps });
    assert.equal(sameRowDeps(row([msg, "早點睡。", true, false]), row([msg, "早點睡。", true, false])), true);
    // 訊息更新一律換新物件：內容一樣也要重畫
    assert.equal(sameRowDeps(row([msg]), row([{ ...msg }])), false);
    // 長按中的那一列每次渲染拿新的 token，一定重畫
    assert.equal(sameRowDeps(row([token]), row([{}])), false);
    assert.equal(sameRowDeps(row([false]), row([false])), true);
    // 時間標籤、多選勾選這類布林值變了要重畫
    assert.equal(sameRowDeps(row([msg, true]), row([msg, false])), false);
    // 長度不同（程式改過 deps）一律重畫
    assert.equal(sameRowDeps(row([msg]), row([msg, undefined])), false);
    assert.equal(sameRowDeps(row([Number.NaN]), row([Number.NaN])), true);
});
