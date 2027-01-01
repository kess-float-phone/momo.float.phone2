// 收回的內容也從核心記憶、常駐認知拿掉（附在原本的核心整理，不多打）；盼著的事輪流看
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntries, saveMemoryEntry, setLastCoreSummarizedTimestamp } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { loadCognitionState, loadProfile, saveCognitionBlock, saveProfile } from "../../lib/memory-cognition";
import { coreRetracted } from "../../lib/changed-messages";
import { loadReviseRecords, scrubRetracted } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { versionedAutoCores } from "../../lib/core-memory-versions";
import { collectDigestMaterial, runDigest } from "../../lib/memory-digest";
import type { MemoryEntry } from "../../lib/memory-types";

const T = Date.now() - 3_600_000;
const DAY = 86_400_000;
afterEach(() => { idbFaults.op = undefined; });
const SECRET = "我把日記藏在鞋盒裡";
const OLD_CORE = "我們在一起半年了。她養了一隻貓，把日記藏在鞋盒裡。她怕打雷。";
const core = async (id: string) => versionedAutoCores((await loadMemoryEntries(id)).filter(entry => entry.type === "core"))[0].content;
const cog = (over: Record<string, unknown> = {}) => JSON.stringify({ user_likes: ["她喜歡貓"], ...over });

/** 收回一則已經寫進核心記憶、常駐認知、側寫的訊息；記憶那層先整理好 */
async function setup(options: { summarize?: boolean } = {}) {
    const { id, sid } = newChar();
    const [secret] = [SECRET, "我養了一隻貓", "我很怕打雷", "今天下雨了耶"].map((content, i) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(T + i * 1000).toISOString() } as never).id);
    setModel(() => JSON.stringify(["她把日記藏在鞋盒裡", "她養了一隻貓"].map(content => ({ content, importance: 3 }))));
    await runSummarizationPipeline(id, "阿澈");
    const at = new Date().toISOString();
    await saveMemoryEntry({ id: `mem_core_1_${id}`, characterId: id, sourceApp: "chat", type: "core", content: OLD_CORE, importance: 0.95, createdAt: at, updatedAt: at, metadata: { coreVersion: 1 } } as MemoryEntry);
    setLastCoreSummarizedTimestamp(id, at);
    await saveCognitionBlock(id, "user_likes", [{ text: "她喜歡貓" }, { text: "她把日記藏在鞋盒裡", seen: 3 }]);
    await saveCognitionBlock(id, "impression", [{ text: "她的日記藏在鞋盒裡", manual: true }, { text: "她嘴硬心軟" }]);
    await saveProfile(id, { habits: "會餵貓，把日記藏在鞋盒裡" });
    retractChatMessage(secret);
    if (options.summarize !== false) {
        for (let i = 0; i < 4; i++) pushChatMessage({ sessionId: sid, role: "user", content: `晚點再說${i}`, createdAt: new Date(T + 100_000 + i * 1000).toISOString() } as never);
        setModel(() => "[]");
        await runSummarizationPipeline(id, "阿澈");
        assert.ok(!(await loadMemoryEntries(id)).some(entry => entry.type === "long_term" && entry.content.includes("鞋盒")));
    }
    await new Promise(resolve => setTimeout(resolve, 5));
    await put(id, `${id}_new`, "她考上研究所", { createdAt: new Date().toISOString() });
    return { id, sid };
}

test("模型照做或照抄都拿得掉：核心、常駐認知、側寫都沒有收回的內容，其他留著；只打原本那兩次", async () => {
    for (const obey of [true, false]) {
        const { id } = await setup();
        setModel(p => {
            assert.match(p, /【後來收回的訊息】\n- 「我把日記藏在鞋盒裡」/);
            if (kind(p) === "core") return obey ? "我們在一起半年了。她養了一隻貓。她怕打雷。她考上研究所。" : `${OLD_CORE}她考上研究所。`;
            return obey ? cog() : cog({ user_likes: ["她喜歡貓", "她把日記藏在鞋盒裡"], profile: { habits: "會餵貓，把日記藏在鞋盒裡" } });
        });
        assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
        assert.deepEqual(calls.map(kind), ["core", "cog"]);
        assert.equal(await core(id), "我們在一起半年了。她養了一隻貓。她怕打雷。她考上研究所。");
        const state = await loadCognitionState(id);
        assert.deepEqual(state.user_likes.map(item => item.text), ["她喜歡貓"]);
        // 她手動寫的不動；模型沒給的那塊其他條照留
        assert.deepEqual(state.impression.map(item => item.text), ["她的日記藏在鞋盒裡", "她嘴硬心軟"]);
        assert.equal((await loadProfile(id)).profile.habits, "會餵貓");
        assert.equal(coreRetracted(id).length, 0);
        // 下一次就不再附
        await new Promise(resolve => setTimeout(resolve, 5));
        await put(id, `${id}_new2`, "她買了新沙發", { createdAt: new Date().toISOString() });
        setModel(p => { assert.ok(!p.includes("鞋盒") || kind(p) === "cog"); assert.ok(!p.includes("後來收回的訊息")); return kind(p) === "core" ? "新的核心" : cog(); });
        await runCoreMemoryPipeline(id, "阿澈");
        assert.equal(calls.length, 2);
    }
});

test("別的記憶也提到的照留；太短的話不會誤刪；沒收回時提示詞不多一個字", async () => {
    const { id } = await setup();
    await put(id, `${id}_other`, "她帶我看過她把日記藏在鞋盒裡");
    setModel(p => kind(p) === "core" ? OLD_CORE : cog({ user_likes: [{ text: "她把日記藏在鞋盒裡", from: ["N1", "N2"] }] }));
    await runCoreMemoryPipeline(id, "阿澈");
    assert.equal(await core(id), OLD_CORE);
    // 她自己在另一塊寫過同一件事：只留她寫的那條
    const state = await loadCognitionState(id);
    assert.ok(state.impression.some(item => item.text === "她的日記藏在鞋盒裡")); assert.deepEqual(state.user_likes, []);

    assert.deepEqual(scrubRetracted("我們每晚互道晚安。她喜歡我。", ["晚安", "好喜歡你"], []).removed, []);
    assert.deepEqual(scrubRetracted("她喜歡吃火鍋。", ["我今天好想吃火鍋"], []).removed, []);

    const plain = newChar();
    await put(plain.id, `${plain.id}_a`, "她考上研究所");
    setModel(p => { assert.ok(!p.includes("收回")); return kind(p) === "core" ? "她考上研究所" : cog(); });
    await runCoreMemoryPipeline(plain.id, "阿澈");
    assert.equal(calls.length, 2);
});

test("留底可以一筆一筆復原，加回現在這版；舊版核心還在，只少收回的那句", async () => {
    const { id } = await setup();
    setModel(p => kind(p) === "core" ? "她養了一隻貓。" : cog());
    await runCoreMemoryPipeline(id, "阿澈");
    const records = loadReviseRecords(id).filter(record => record.from);
    assert.deepEqual(records.map(record => record.from!.kind).sort(), ["cognition", "core", "profile"]);
    for (const record of records) {
        assert.deepEqual(record.reasons, [{ before: SECRET, after: null }]);
        assert.deepEqual(await undoRevision(id, record.id), { success: true });
    }
    assert.match(await core(id), /^她養了一隻貓。\n把日記藏在鞋盒裡$/);
    assert.ok((await loadCognitionState(id)).user_likes.some(item => item.text === "她把日記藏在鞋盒裡" && item.seen === 3));
    assert.match((await loadProfile(id)).profile.habits ?? "", /鞋盒/);
    assert.equal(loadReviseRecords(id).filter(record => record.from).length, 0);
    assert.ok((await loadMemoryEntries(id)).some(entry => entry.id === `mem_core_1_${id}` && entry.content === "我們在一起半年了。她養了一隻貓。她怕打雷。"));
});

test("失敗不會漏：核心失敗整份等下次；核心好了、認知失敗，下次只補認知；先復原了就不再拿掉", async () => {
    const { id } = await setup();
    setModel(() => ({ status: 500 }));
    await runCoreMemoryPipeline(id, "阿澈");
    assert.equal(await core(id), OLD_CORE);
    assert.equal(coreRetracted(id).length, 1);
    setModel(p => kind(p) === "core" ? OLD_CORE : "看不懂");
    await runCoreMemoryPipeline(id, "阿澈");
    assert.ok(!(await core(id)).includes("鞋盒"));
    assert.equal(coreRetracted(id)[0].coreDone, true);
    await new Promise(resolve => setTimeout(resolve, 5));
    await put(id, `${id}_n3`, "她買了新沙發", { createdAt: new Date().toISOString() });
    setModel(p => { assert.equal(p.includes("後來收回的訊息"), kind(p) === "cog"); return kind(p) === "core" ? "核心三" : cog(); });
    await runCoreMemoryPipeline(id, "阿澈");
    assert.ok(!(await loadCognitionState(id)).user_likes.some(item => item.text.includes("鞋盒")));
    assert.equal(coreRetracted(id).length, 0);

    const next = await setup();
    const record = loadReviseRecords(next.id).find(item => !item.from)!;
    assert.deepEqual(await undoRevision(next.id, record.id), { success: true });
    assert.equal(coreRetracted(next.id).length, 0);
});

test("收回了但記憶還沒整理到：核心整理也不會拿到那條", async () => {
    const { id } = await setup({ summarize: false });
    setModel(p => { assert.ok(!p.includes("她把日記藏在鞋盒裡") || kind(p) === "cog"); return kind(p) === "core" ? OLD_CORE : cog(); });
    await runCoreMemoryPipeline(id, "阿澈", { force: true });
    assert.ok(!(await core(id)).includes("鞋盒"));
});

const hope = (i: number): MemoryEntry => {
    const at = new Date(Date.now() - (i + 1) * DAY).toISOString();
    return { id: `h${i}`, characterId: "x", sourceApp: "chat", type: "long_term", content: `盼望${i}`, importance: 0.5, createdAt: at, updatedAt: at, metadata: { room: "hopes", hopeState: "active" } } as MemoryEntry;
};

test("盼著的事：10 件以內跟以前一樣；30 件時最新 3 件每次看、其他輪流，4 次看完一圈；每次最多 10 件", () => {
    const now = Date.now();
    const few = Array.from({ length: 10 }, (_, i) => hope(i));
    assert.deepEqual(collectDigestMaterial(few, undefined, now, { h9: 1, h4: 9 }).hopes.map(entry => entry.id), few.map(entry => entry.id));
    const many = Array.from({ length: 30 }, (_, i) => hope(i));
    const reviewed: Record<string, number> = {};
    for (let round = 1; round <= 4; round++) {
        const { hopes } = collectDigestMaterial(many, undefined, now, reviewed);
        assert.equal(hopes.length, 10);
        assert.deepEqual(hopes.slice(0, 3).map(entry => entry.id), ["h0", "h1", "h2"]);
        for (const entry of hopes) reviewed[entry.id] = round;
    }
    assert.equal(Object.keys(reviewed).length, 30);
});

test("真的跑消化：第二次輪到沒看過的，很舊的也判斷得到實現；每次一次呼叫", async () => {
    const { id } = newChar();
    for (let i = 0; i < 17; i++) await put(id, `${id}_h${i}`, `盼望第${i}件`, { createdAt: new Date(Date.now() - (i + 20) * DAY).toISOString(), metadata: { room: "hopes", hopeState: "active" } });
    const run = async () => { setModel(p => { const line = /\[(H\d+)\][^\n]*盼望第16件/.exec(p); return JSON.stringify({ hopes: line ? [{ id: line[1], action: "fulfilled" }] : [] }); }); await runDigest(id, "阿澈", { force: true }); return calls.join(); };
    assert.ok(!(await run()).includes("盼望第16件"));
    assert.ok((await run()).includes("盼望第16件"));
    assert.equal(calls.length, 1);
    assert.equal((await loadMemoryEntries(id)).find(entry => entry.id === `${id}_h16`)?.metadata?.hopeState, "fulfilled");
});
