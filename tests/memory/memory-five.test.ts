// 整理記憶的時候她刪了、改了；同一刻存的；晚一點才存好的；盒裡有刪掉的：都不能漏、不能跑回來、不能多花呼叫
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { deleteMemoryEntries, getLastCoreSummarizedTimestamp, getLastSummarizedTimestamp, loadMemoryConfig, loadMemoryEntries, patchMemoryEntry, saveMemoryConfig } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { placeIntoBoxes } from "../../lib/memory-box-runner";
import { boxMemberIds, isBox } from "../../lib/memory-boxes";
import { collectDigestMaterial, loadDigestReports, runDigest } from "../../lib/memory-digest";
import { loadCognitionState } from "../../lib/memory-cognition";
import { loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";

const texts = async (id: string) => (await loadMemoryEntries(id)).map(entry => entry.content).join("｜");
const digest = (over: Record<string, unknown> = {}) => JSON.stringify({ unresolved: [], hopes: [], worry: [], aspire: [], distill: [], causes: [], insight: "", ...over });

test("消化時她刪掉一條、改掉一條：從那兩條想出來的都不留，別條想出來的照留", async () => {
    const { id } = newChar();
    await put(id, `${id}a`, "她說對芒果過敏", { createdAt: new Date(Date.now() - 4000).toISOString() });
    await put(id, `${id}b`, "她要搬去台中", { createdAt: new Date(Date.now() - 3000).toISOString() });
    await put(id, `${id}c`, "她說她很喜歡來河堤散步", { createdAt: new Date(Date.now() - 2000).toISOString() });
    setModel(async p => {
        if (kind(p) !== "digest") return "[]";
        await deleteMemoryEntries([`${id}a`]);
        await patchMemoryEntry(`${id}b`, entry => ({ ...entry, content: "她不搬了" }));
        return digest({
            worry: [{ content: "怕她又吃到芒果", importance: 3, from: ["E1"] }, { content: "怕搬走以後見不到", importance: 3, from: ["E2"] }],
            aspire: [{ content: "想再去一次河堤", importance: 3, from: ["E3"] }],
            distill: [{ block: "user_likes", text: "她對芒果過敏", from: ["E1"] }, { block: "user_likes", text: "她喜歡散步", from: ["E3"] }],
            causes: [["E1", "E3"]], insight: "我很在意她的過敏",
        });
    });
    assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
    const all = await texts(id);
    assert.doesNotMatch(all, /芒果|搬走|過敏/); assert.match(all, /想再去一次河堤/); assert.match(all, /她不搬了/);
    const state = await loadCognitionState(id);
    assert.deepEqual(state.user_likes.map(item => item.text), ["她喜歡散步"]);
    assert.equal(state.self_view.length, 0);
    const report = loadDigestReports(id)[0];
    assert.doesNotMatch(JSON.stringify(report), /芒果|過敏/); assert.match(JSON.stringify(report), /想再去一次河堤/);
});

test("寫核心、寫常駐認知時她刪掉一條：照舊寫的那版不存，進度不走，下次照現在的重寫", async () => {
    const { id } = newChar();
    await put(id, `${id}a`, "她對芒果過敏"); await put(id, `${id}b`, "我們去河堤散步");
    setModel(async p => {
        if (kind(p) !== "core") return "{}";
        await deleteMemoryEntries([`${id}a`]);
        return "她對芒果過敏。我們去過河堤。";
    });
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, false);
    assert.equal(getLastCoreSummarizedTimestamp(id), null); assert.equal(calls.filter(p => kind(p) === "cog").length, 0);
    setModel(p => kind(p) === "core" ? "我們去過河堤。" : "{}");
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.ok(!calls.some(p => p.includes("芒果"))); assert.doesNotMatch(await texts(id), /芒果/);

    const other = newChar().id;
    await put(other, `${other}a`, "她怕黑"); await put(other, `${other}b`, "我們去看展");
    setModel(async p => {
        if (kind(p) === "core") return "我們去看展。";
        await deleteMemoryEntries([`${other}a`]);
        return JSON.stringify({ user_likes: ["她怕黑"] });
    });
    await runCoreMemoryPipeline(other, "阿澈");
    assert.doesNotMatch(await texts(other), /怕黑/);
});

test("事件盒裡有刪掉的：之後每多 4 條才整合一次，不會每進一條就多花一次呼叫", async () => {
    const { id } = newChar(), at = (i: number) => new Date(Date.now() - (40 - i) * 3600_000).toISOString();
    setModel(() => "一段經過");
    await put(id, `${id}m0`, "看展第0次", { createdAt: at(0) });
    const spent: number[] = [];
    for (let i = 1; i <= 15; i++) {
        if (i === 5) await deleteMemoryEntries([1, 2, 3].map(n => `${id}m${n}`));
        const before = calls.length;
        await placeIntoBoxes(id, "阿澈", [await put(id, `${id}m${i}`, `看展第${i}次`, { createdAt: at(i), metadata: { sameEventAs: `${id}m${i - 1}` } })]);
        if (calls.length > before) spent.push(i);
    }
    const alive = new Set((await loadMemoryEntries(id)).map(entry => entry.id));
    const [first] = (await loadMemoryEntries(id)).filter(isBox);
    assert.deepEqual(spent, [3, 7, 11, 14]);
    // 裝滿 12 條才封，刪掉的不佔位置
    assert.equal(first.metadata?.sealed, true); assert.equal(boxMemberIds(first).filter(member => alive.has(member)).length, 12);
});

test("聊天整理：同一毫秒的好幾則剛好在兩批交界，後半批失敗後下次補讀，一則都不漏", async () => {
    const { id, sid } = newChar(), start = Date.now() - 3600_000, n = 700;
    for (let i = 0; i < n; i++) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: `第${i}句。`, createdAt: new Date(start + Math.floor(i / 7) * 1000).toISOString() } as never);
    let run = 0; const read: string[] = [];
    setModel(p => { if (kind(p) !== "sum") return "{}"; run += 1; if (run === 2) return { status: 500 }; read.push(p); return "[]"; });
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(run >= 2, "要真的切成好幾批"); assert.ok(getLastSummarizedTimestamp(id)! < new Date(start + 99_000).toISOString());
    for (let i = 0; i < 5; i++) await runSummarizationPipeline(id, "阿澈", { force: false });
    assert.deepEqual(Array.from({ length: n }, (_, i) => i).filter(i => !read.some(p => p.includes(`第${i}句。`))), []);
});

test("等向量時核心和消化先跑過：晚一點才存好的那批，下次還讀得到", async () => {
    const { id, sid } = newChar();
    saveApiConfigs([...loadApiConfigs(), { id: "emb", name: "e", provider: "openai", baseUrl: "http://emb.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" } as never]);
    saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: "emb" } as never);
    saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: true });
    await put(id, `${id}old`, "之前記下的事");
    const ask = globalThis.fetch;
    let meanwhile: (() => Promise<void>) | null = async () => {
        meanwhile = null;
        await new Promise(resolve => setTimeout(resolve, 15));
        await put(id, `${id}mid`, "她自己加的一條", { createdAt: new Date().toISOString() });
        await runCoreMemoryPipeline(id, "阿澈"); await runDigest(id, "阿澈", { force: true });
        await new Promise(resolve => setTimeout(resolve, 5));
    };
    (globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => {
        if (!String(url).includes("emb.test")) return ask(url, init as never);
        if (init.body.includes("送她去機場")) await meanwhile?.();
        const { input } = JSON.parse(init.body) as { input: string | string[] };
        return new Response(JSON.stringify({ data: [input].flat().map((_, index) => ({ index, embedding: [index + 1, 1, 0] })) }), { status: 200 });
    };
    try {
        for (const [i, content] of ["我要去日本工作", "真的嗎", "下個月", "我送妳"].entries()) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(Date.now() - 9000 + i * 1000).toISOString() } as never);
        setModel(p => kind(p) === "sum" ? JSON.stringify([{ content: "我答應下個月送她去機場", importance: 4 }]) : kind(p) === "core" ? "核心" : kind(p) === "digest" ? digest() : "{}");
        await runSummarizationPipeline(id, "阿澈");
        assert.equal(meanwhile, null, "等向量時真的插進去跑過"); assert.match(await texts(id), /送她去機場/);
        calls.length = 0;
        await runCoreMemoryPipeline(id, "阿澈"); await runDigest(id, "阿澈", { force: true });
        for (const name of ["core", "digest"]) assert.ok(calls.some(p => kind(p) === name && p.includes("送她去機場")), name);
    } finally { globalThis.fetch = ask; }
});

test("消化：跟上次看的那一刻同一毫秒記下的也算新的", () => {
    const at = Date.now() - 1000, entry = { id: "x", characterId: "c", sourceApp: "chat", type: "long_term", content: "同一刻", importance: 0.5, createdAt: new Date(at).toISOString(), metadata: { room: "recent" } };
    assert.equal(collectDigestMaterial([entry as never], at, Date.now()).episodes.length, 1);
    assert.equal(collectDigestMaterial([entry as never], at + 1, Date.now()).episodes.length, 0);
});
