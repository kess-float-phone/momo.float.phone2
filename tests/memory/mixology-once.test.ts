// 特調：重說失敗原本那條還在、收到一半斷線留得住、刪掉的對局不會跑回來、每次只送一次（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { continueMix, generateMixReply, rerollMixReply, startMixSession } from "../../lib/mixology/engine";
import { deleteMixSession, getMixSession, saveMixMaterial } from "../../lib/mixology/storage";
import type { MixCharacterCard, MixRecipe } from "../../lib/mixology/types";

type Step = { text?: string; drop?: boolean; status?: number; json?: string };
let step: Step = {};
let sent = 0;
let before: () => void = () => undefined;
(globalThis as { fetch: unknown }).fetch = async () => {
    sent += 1;
    before();
    if (step.status) return new Response("壞了", { status: step.status });
    if (step.json !== undefined) return new Response(step.json, { status: 200 });
    const encoder = new TextEncoder();
    const parts = (step.text ?? "").match(/[\s\S]{1,6}/g) ?? [];
    return new Response(new ReadableStream({
        pull(controller) {
            const next = parts.shift();
            if (next !== undefined) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: next } }] })}\n\n`));
            else if (step.drop) controller.error(new TypeError("Load failed"));
            else controller.close();
        },
    }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
};
const script = (next: Step, hook: () => void = () => undefined) => { step = next; sent = 0; before = hook; };

function table(): string {
    newChar();
    saveMixMaterial({ id: "mix_t_char", kind: "character", name: "夜班酒保", charName: "阿澈", openings: ["「還沒打烊。」"], createdAt: 1, updatedAt: 1 } as unknown as MixCharacterCard);
    const recipe = { id: "r1", name: "試喝", slots: { character: [{ materialId: "mix_t_char" }] }, createdAt: 1, updatedAt: 1 } as unknown as MixRecipe;
    return startMixSession(recipe).id;
}
const noop = () => undefined;
const texts = (id: string) => getMixSession(id)?.turns.map(turn => turn.text);

test("重說失敗：原本那條還在；寫成了才換掉，都只送一次", async () => {
    const id = table();
    script({ text: "他擦著杯子，沒抬頭。" });
    await generateMixReply(id, "有熱的嗎", undefined, undefined, noop);
    const full = texts(id);
    for (const bad of [{ status: 429 }, { status: 500 }, { text: "" }, { json: "<html>" }] as Step[]) {
        script(bad, () => assert.deepEqual(texts(id), full)); // 送出去的當下存檔也沒少
        await assert.rejects(rerollMixReply(id, undefined, noop));
        assert.equal(sent, 1);
        assert.deepEqual(texts(id), full);
    }
    script({ text: "他推來一杯熱可可。" });
    await rerollMixReply(id, undefined, noop);
    assert.deepEqual(texts(id), ["「還沒打烊。」", "有熱的嗎", "他推來一杯熱可可。"]);
});

test("收到一半斷線：前面那段留著並說得出來，不自己重送", async () => {
    const id = table();
    script({ text: "外面的雨停了，他把燈", drop: true });
    const result = await generateMixReply(id, "走吧", undefined, undefined, noop);
    assert.equal(result.partial, true);
    assert.equal(sent, 1);
    assert.deepEqual(texts(id)?.slice(1), ["走吧", "外面的雨停了，他把燈"]);
    script({ text: "", drop: true });
    await assert.rejects(continueMix(id, undefined, noop));
    assert.equal(sent, 1);
    assert.equal(texts(id)?.length, 3); // 她那句和前半段都還在
});

test("等的時候刪掉對局：晚到的結果不會讓它跑回來", async () => {
    const id = table();
    script({ text: "他抬起頭。" }, () => deleteMixSession(id));
    await assert.rejects(generateMixReply(id, "在嗎", undefined, undefined, noop));
    assert.equal(getMixSession(id), null);
});
