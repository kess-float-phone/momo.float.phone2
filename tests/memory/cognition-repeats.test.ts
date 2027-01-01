// 常駐認知：同一件事只留一條（同一塊、不同塊、換稱呼），做到了的約定拿掉；意思不同、她寫的、她復原的都留著（假模型）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { loadCognitionState, rewriteCognition, saveCognitionBlock, type CognitionItem } from "../../lib/memory-cognition";
import { loadReviseRecords } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { memoryUserName } from "../../lib/memory-people";
import type { CognitionBlockId } from "../../lib/memory-types";

let id = "";
beforeEach(() => { ({ id } = newChar()); });
const NOW = "2026-12-20T00:00:00.000Z";
const rewrite = async (output: unknown, memories: string) => { setModel(() => JSON.stringify(output)); assert.ok((await rewriteCognition(id, "阿澈", memories)).success); assert.equal(calls.length, 1, "只呼叫一次"); };
const items = async (block: CognitionBlockId) => (await loadCognitionState(id))[block];
const texts = async (block: CognitionBlockId) => (await items(block)).map(item => item.text);
const edited = (text: string): CognitionItem => ({ text, edited: true, editedAt: NOW });
const own = (text: string): CognitionItem => ({ text, manual: true });
const from = (text: string) => ({ text, from: ["N1"] });
const people = { user: "小晴", she: "她" };






test("我是怎樣的人、我會的事：沒有新記憶當根據就留原本那句；連續整理三次不變多；真的有新的才加", async () => {
    const first = "不打算一輩子只停在哥哥的位置，她大方公開，我也無需遮掩";
    await saveCognitionBlock(id, "self_view", [{ text: first, since: NOW, seen: 1 }]);
    for (const line of ["她都亮出底牌了，我也該更坦然面對我們的關係", "既然公開了，我想更坦然一點", "我不想再躲在哥哥這個身分後面"]) {
        await rewrite({ self_view: [line] }, "- 我又提起專訪那天，她嗯了一聲");
        assert.deepEqual((await items("self_view")).map(item => [item.text, item.since]), [[first, NOW]], line);
    }
    await rewrite({ self_view: [first, from("學會了先問清楚再擔心")] }, "- 我這次先問清楚才擔心，她說我進步很多");
    assert.deepEqual(await texts("self_view"), [first, "學會了先問清楚再擔心"]);
});

