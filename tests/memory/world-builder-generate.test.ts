import test from "node:test";
import assert from "node:assert/strict";
import { canStartGenerate, closeActionOf } from "../../components/world-builder/generate-flow";

test("築境生成模型：失敗後可以自己再試，生成中和等著收下成品時不能重送", () => {
    assert.equal(canStartGenerate("idle"), true);
    assert.equal(canStartGenerate("failed"), true);
    assert.equal(canStartGenerate("generating"), false);
    assert.equal(canStartGenerate("done"), false);
});

test("築境生成模型：生成中關視窗只收起來，有成品先問，其餘直接關", () => {
    assert.equal(closeActionOf("generating", false), "hide");
    assert.equal(closeActionOf("generating", true), "hide");
    assert.equal(closeActionOf("done", true), "ask");
    assert.equal(closeActionOf("failed", true), "ask");
    assert.equal(closeActionOf("failed", false), "reset");
    assert.equal(closeActionOf("idle", false), "reset");
});
