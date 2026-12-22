import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildDigestPrompt, needsTemperament, parseDigestOutput, planDigest, restoreDigestMeta, type DigestMaterial } from "../../lib/memory-digest";
import { loadAssociationStyle, loadRuminationTendency, saveAssociationStyle, saveInferredTemperament, saveManualRumination } from "../../lib/memory-links";
import { DAY, NOW, mem } from "./helpers/factory";

function material(): DigestMaterial {
    return {
        episodes: [mem({ content: "吵架了" }), mem({ content: "和好了" })],
        unresolved: [mem({ content: "他是不是生氣", meta: { room: "unresolved", unresolvedState: "open" } })],
        hopes: [mem({ content: "想一起去旅行", meta: { room: "hopes", hopeState: "active" } })],
    };
}

test("消化：放下搬進心裡、盼著落空搬進放不下、經歷標上 digestedAt", () => {
    const mat = material();
    const output = parseDigestOutput(JSON.stringify({
        unresolved: [{ id: "A1", action: "resolve", note: "說開了" }],
        hopes: [{ id: "H1", action: "disappointed" }],
        worry: [{ content: "怕又吵架", importance: 3, from: ["E1"] }], aspire: [], distill: [], causes: [["E1", "E2"]], insight: "",
    }))!;
    const plan = planDigest("c1", mat, output, "run1", NOW);
    const byId = new Map(plan.updates.map(entry => [entry.id, entry]));
    assert.equal(byId.get(mat.unresolved[0].id)?.metadata?.room, "bond");
    assert.equal(byId.get(mat.hopes[0].id)?.metadata?.room, "unresolved");
    assert.equal(Object.keys(plan.causeLinks).length, 1);
    assert.ok(byId.get(mat.episodes[0].id)?.metadata?.digestedAt);
    assert.equal(byId.get(mat.episodes[1].id), undefined);
    assert.equal(plan.created.length, 1);
    assert.equal(plan.created[0].metadata?.room, "unresolved");
});

test("復原：只退回消化動過的欄位，之後加的標記保留", () => {
    const original = { room: "unresolved", unresolvedState: "open", boxId: undefined };
    const now = { room: "bond", unresolvedState: "resolved", resolvedAt: "x", digestRunId: "run1", boxId: "box9" };
    const restored = restoreDigestMeta(now, original as Record<string, unknown>)!;
    assert.equal(restored.room, "unresolved");
    assert.equal(restored.unresolvedState, "open");
    assert.equal(restored.resolvedAt, undefined);
    assert.equal(restored.digestRunId, undefined);
    assert.equal(restored.boxId, "box9");
});

test("個性推斷：沒推斷過才在提示詞裡問，並解析出來", () => {
    assert.ok(!buildDigestPrompt("小雨", material()).includes("temperament"));
    assert.ok(buildDigestPrompt("小雨", material(), { persona: "溫柔、容易多想" }).includes("temperament"));
    const output = parseDigestOutput('{"unresolved":[],"hopes":[],"worry":[],"aspire":[],"distill":[],"causes":[],"insight":"","temperament":{"style":"feeling","rumination":0.74}}')!;
    assert.deepEqual(output.temperament, { style: "feeling", rumination: 0.7 });
    assert.equal(parseDigestOutput('{"temperament":{"style":"nope"}}')!.temperament, undefined);
    assert.equal(needsTemperament(undefined, NOW), true);
    assert.equal(needsTemperament(new Date(NOW - DAY).toISOString(), NOW), false);
    assert.equal(needsTemperament(new Date(NOW - 31 * DAY).toISOString(), NOW), true);
    // 問過但模型沒給：一天內不再問，過一天再問
    assert.equal(needsTemperament(undefined, NOW, new Date(NOW - 3_600_000).toISOString()), false);
    assert.equal(needsTemperament(undefined, NOW, new Date(NOW - 2 * DAY).toISOString()), true);
});

test("手動設定優先於推斷，取消手動回到推斷", () => {
    const id = "char-temperament";
    assert.equal(loadAssociationStyle(id), "story");
    assert.equal(loadRuminationTendency(id), undefined);
    saveInferredTemperament(id, { style: "logic", rumination: 0.2 }, NOW);
    assert.equal(loadAssociationStyle(id), "logic");
    assert.equal(loadRuminationTendency(id), 0.2);
    saveAssociationStyle(id, "image");
    saveManualRumination(id, 0.9);
    assert.equal(loadAssociationStyle(id), "image");
    assert.equal(loadRuminationTendency(id), 0.9);
    saveInferredTemperament(id, { style: "feeling", rumination: 0.5 }, NOW);
    assert.equal(loadAssociationStyle(id), "image");
    saveAssociationStyle(id, null);
    saveManualRumination(id, null);
    assert.equal(loadAssociationStyle(id), "feeling");
    assert.equal(loadRuminationTendency(id), 0.5);
});
