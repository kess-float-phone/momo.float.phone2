import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { planBoxes } from "../../lib/memory-boxes";
import { parseSummaryItems } from "../../lib/memory-scoring";
import { buildSummaryAppendix, sameEventMeta } from "../../lib/memory-summarizer";
import { DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { NOW, mem } from "./helpers/factory";

const makeId = (() => { let n = 0; return () => `sbox${++n}`; })();

test("同一批：same_event 填 #序號，只能指向前面的條目", () => {
    const items = parseSummaryItems(JSON.stringify([
        { content: "週六去海邊", importance: 3 },
        { content: "海邊那天她扭到腳", importance: 3, same_event: "#1", event: "海邊出遊" },
        { content: "自己指自己", importance: 2, same_event: "#3" },
        { content: "指向後面", importance: 2, same_event: "#9" },
    ]))!;
    assert.equal(items[1].sameEventNew, 1);
    assert.equal(items[1].eventTitle, "海邊出遊");
    assert.equal(items[2].sameEventNew, undefined);
    assert.equal(items[3].sameEventNew, undefined);
});

test("同一批的兩條是同一件事：開同一個盒", () => {
    const items = parseSummaryItems(JSON.stringify([
        { content: "週六去海邊", importance: 3 },
        { content: "海邊那天她扭到腳", importance: 3, same_event: "#1", event: "海邊出遊" },
        { content: "回家路上她睡著了", importance: 2, same_event: "#1" },
    ]))!;
    const first = mem({ content: items[0].content });
    const batchIds = new Map<number, string>([[0, first.id]]);
    const second = mem({ content: items[1].content, meta: sameEventMeta(items[1], [], batchIds) });
    batchIds.set(1, second.id);
    const third = mem({ content: items[2].content, meta: sameEventMeta(items[2], [], batchIds) });
    assert.equal(second.metadata?.sameEventAs, first.id);
    const all = [first, second, third];
    const plan = planBoxes(all, all, NOW, makeId);
    assert.equal(plan.boxes.length, 1);
    assert.deepEqual(new Set(plan.boxes[0].metadata?.memberIds as string[]), new Set([first.id, second.id, third.id]));
    assert.equal(plan.boxes[0].metadata?.title, "海邊出遊");
});

test("提示詞有說明 #序號；舊的 M 代號照舊", () => {
    assert.match(buildSummaryAppendix(DEFAULT_SUMMARIZATION_PROMPT, ""), /#1/);
    const related = [mem({ content: "舊的" })];
    const items = parseSummaryItems(JSON.stringify([{ content: "後續", importance: 3, same_event: "M1" }]))!;
    assert.equal(sameEventMeta(items[0], related).sameEventAs, related[0].id);
});
