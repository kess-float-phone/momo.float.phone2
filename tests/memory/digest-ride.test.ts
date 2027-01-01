// 認知消化搭常駐認知那一次：該做才搭、不多打 API；其中一份讀不懂，另一份照存
import { newChar, put, setModel, calls, kind } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { loadCognitionState } from "../../lib/memory-cognition";
import { lastDigestRun, loadDigestReports, maybeRunDigest } from "../../lib/memory-digest";
import { loadMemoryEntries } from "../../lib/memory-storage";

const DIGEST = { unresolved: [{ id: "A1", action: "deepen", note: "她說睡不著" }], hopes: [{ id: "H1", action: "keep" }], worry: [{ content: "她連著三天加班，我怕她又胃痛", importance: 4, from: ["E1"] }], aspire: [], distill: [], causes: [], insight: { text: "我聽到她說累，會先想到要煮什麼給她", from: ["E1"] } };
const asks = (prompt: string) => prompt.includes('"digest" 鍵');
/** days：這幾天記下幾件事 */
async function made(count: number, enabled = true) {
    const { id } = newChar({}, { digestEnabled: enabled, vectorRecallEnabled: false });
    for (let i = 0; i < count; i++) await put(id, `${id}m${i}`, `小滿第 ${i + 1} 天加班到很晚`, { importance: 0.5, metadata: { room: "recent" }, createdAt: new Date(Date.now() - 86_400_000 + i * 1000).toISOString() });
    await put(id, `${id}u`, "小滿的胃一直不舒服", { createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString(), metadata: { room: "unresolved", unresolvedState: "open" } });
    await put(id, `${id}h`, "盼著跟小滿去看海", { createdAt: new Date(Date.now() - 9 * 86_400_000).toISOString(), metadata: { room: "hopes", hopeState: "active" } });
    return id;
}
const model = (cognition: string) => setModel(prompt => kind(prompt) === "core" ? "我們在一起半年了。她最近常加班。" : cognition);
const state = async (id: string) => ({ likes: (await loadCognitionState(id)).user_likes.map(item => item.text), worry: (await loadMemoryEntries(id)).filter(entry => /胃痛/.test(entry.content)).length, deep: (await loadMemoryEntries(id)).find(entry => entry.id === `${id}u`)?.metadata?.deepenCount });
const LIKES = { user_likes: [{ text: "小滿喜歡熱湯", from: ["N1"] }] };

test("兩樣都該做：一次問完，清單和感想、放不下的都存好；只打核心、常駐認知兩次", async () => {
    const id = await made(12); model(JSON.stringify({ ...LIKES, digest: DIGEST }));
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.equal(calls.length, 2); assert.ok(asks(calls[1]));
    assert.deepEqual(await state(id), { likes: ["小滿喜歡熱湯"], worry: 1, deep: 1 });
    assert.ok(loadDigestReports(id).length === 1 && lastDigestRun(id));
    await maybeRunDigest(id, "阿澈"); assert.equal(calls.length, 2, "剛消化過，不再另外打");
});

test("只有清單該做：不問消化；關掉消化的也不問", async () => {
    for (const enabled of [true, false]) {
        const id = await made(enabled ? 12 : 12, enabled); model(JSON.stringify({ ...LIKES, digest: DIGEST }));
        if (enabled) { await runCoreMemoryPipeline(id, "阿澈"); await put(id, `${id}z`, "小滿買了雨傘", { createdAt: new Date().toISOString(), metadata: { room: "recent" } }); calls.length = 0; }
        assert.equal((await runCoreMemoryPipeline(id, "阿澈", { force: true })).success, true);
        assert.equal(calls.length, 2); assert.ok(!asks(calls[1]), String(enabled));
        assert.equal((await state(id)).worry, enabled ? 1 : 0);
    }
});

test("只有消化該做：自己打一次，跟以前一樣", async () => {
    const id = await made(12); model(JSON.stringify(DIGEST));
    await maybeRunDigest(id, "阿澈");
    assert.equal(calls.length, 1); assert.equal((await state(id)).worry, 1);
});

test("消化那份讀不懂：清單照存，消化不動、下次再做；整份壞掉兩邊都不動", async () => {
    const id = await made(12); model(JSON.stringify({ ...LIKES, digest: "想不出來" }));
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.deepEqual(await state(id), { likes: ["小滿喜歡熱湯"], worry: 0, deep: undefined }); assert.equal(loadDigestReports(id).length, 0);
    model(JSON.stringify(DIGEST)); await maybeRunDigest(id, "阿澈"); assert.equal((await state(id)).worry, 1, "下次補上");
    const bad = await made(12); model(`{"user_likes":[{"text":"小滿喜歡`);
    await runCoreMemoryPipeline(bad, "阿澈");
    assert.deepEqual(await state(bad), { likes: [], worry: 0, deep: undefined });
});

test("清單那份沒寫、消化有寫：消化照存", async () => {
    const id = await made(12); model(JSON.stringify({ digest: DIGEST }));
    await runCoreMemoryPipeline(id, "阿澈");
    assert.equal((await state(id)).worry, 1);
});
