// 脆：壞資料不蓋掉上次的貼文、中斷連結後權杖不會跑回來、離開再回來不會重複請他回（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { addThreadsReply, clearThreadsAuth, connectThreads, fetchThreadsPosts, loadCachedThreadsPosts, loadThreadsAuth, loadThreadsReplies, normalizeThreadsPosts } from "../../lib/threads-client";
import { generateThreadsReply } from "../../lib/threads-reply-engine";
import { listGenerationRuns, runGenerationOnce, takeGenerationFailure } from "../../lib/generation-runs";

const llmFetch = (globalThis as { fetch: unknown }).fetch;
const proxy = (fn: (action: string) => unknown) => { (globalThis as { fetch: unknown }).fetch = async (_u: string, init: { body: string }) => { const r = await fn(JSON.parse(init.body).action); return r instanceof Response ? r : new Response(JSON.stringify(r)); }; };

test("貼文清單不見、型別錯：上次抓到的留著", async () => {
    proxy(action => action === "profile" ? { profile: { username: "amber" } } : { accessToken: null });
    await connectThreads("tok");
    assert.equal(loadThreadsAuth()?.token, "tok"); // 延長回來是空的，不能把權杖洗掉
    proxy(() => ({ posts: [{ id: "p1", text: "早安" }, null, { text: "沒編號" }, { id: 7, text: { a: 1 }, permalink: "javascript:x" }] }));
    assert.deepEqual((await fetchThreadsPosts()).map(p => [p.id, p.text, p.permalink]), [["p1", "早安", undefined], ["7", undefined, undefined]]);
    for (const bad of [{}, { posts: {} }, new Response("<html>"), new Response("{", { status: 500 })]) {
        proxy(() => bad);
        await assert.rejects(fetchThreadsPosts());
    }
    assert.equal(loadCachedThreadsPosts().length, 2);
    assert.deepEqual(normalizeThreadsPosts("x"), []);
});

test("更新到一半中斷連結：權杖和貼文不會自己回來", async () => {
    proxy(() => { clearThreadsAuth(); return { accessToken: "new", expiresIn: 9, profile: {} }; });
    await connectThreads("tok2");
    assert.equal(loadThreadsAuth(), null);
});

test("請他回覆：進行中再按不會多送；壞回覆說得出原因，成功的一則留得住", async () => {
    (globalThis as { fetch: unknown }).fetch = llmFetch;
    const { id } = newChar();
    const post = { id: "p1", text: "今天好累" };
    const ask = () => runGenerationOnce("threads-reply:p1", async () => { addThreadsReply(await generateThreadsReply(post, id, [])); }, "阿澈");
    let open: (v: string) => void = () => undefined;
    setModel(() => new Promise<string>(resolve => { open = resolve; }));
    const first = ask();
    assert.deepEqual(listGenerationRuns("threads-reply:"), [{ key: "threads-reply:p1", note: "阿澈" }]);
    await assert.rejects(ask());
    while (calls.length === 0) await new Promise(resolve => setTimeout(resolve, 5));
    open("阿澈：「早點睡」");
    await first;
    assert.equal(calls.length, 1);
    assert.equal(loadThreadsReplies().at(-1)?.text, "早點睡");
    for (const bad of ["", { status: 429 }, { status: 500 }] as const) {
        setModel(() => bad);
        await assert.rejects(ask());
        assert.equal(calls.length, 1);
        assert.match(takeGenerationFailure("threads-reply:p1") ?? "", /再試|等/);
    }
    assert.equal(loadThreadsReplies().length, 1);
});
