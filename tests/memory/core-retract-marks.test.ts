// 收回過的內容不跟著舊版核心回來：看版本，不比字詞；過敏這類事模型漏寫時補回去
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntries, saveMemoryEntry, setLastCoreSummarizedTimestamp } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { restoreCoreVersion } from "../../lib/core-memory-restore";
import { versionedAutoCores } from "../../lib/core-memory-versions";
import { changedMessages, coreRetracted } from "../../lib/changed-messages";
import { loadReviseRecords, reviseBackupKey } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { kvSet } from "../../lib/kv-db";
import { saveUserIdentities } from "../../lib/settings-storage";
import type { MemoryEntry } from "../../lib/memory-types";

afterEach(() => { idbFaults.op = undefined; });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const pause = () => new Promise(done => setTimeout(done, 5));
const BLOCKED = "這版有你收回過的內容，不能換回";
const cores = async (id: string) => versionedAutoCores((await loadMemoryEntries(id)).filter(entry => entry.type === "core"));
const coreV = (id: string, n: number, minutes: number, content: string, metadata: Record<string, unknown> = {}) =>
    ({ id: `mem_core_${id}_${n}`, characterId: id, sourceApp: "chat", type: "core", content, importance: 0.95, createdAt: ago(minutes), updatedAt: ago(minutes), metadata: { coreVersion: n, ...metadata } }) as MemoryEntry;
const reply = (text: string) => setModel(p => kind(p) === "core" ? text : JSON.stringify({ user_likes: ["她喜歡貓"] }));

/** 說了 said、記成 memory；舊版 v1（那之前）、v2、v3（那之後）都寫好了，然後收回 */
async function told(said: string, memory: string | null, old: string, meta: Record<string, unknown> = {}) {
    const { id, sid } = newChar();
    const msg = pushChatMessage({ sessionId: sid, role: "user", content: said, createdAt: ago(120) } as never).id;
    for (const [i, content] of ["我養了一隻貓", "我很怕打雷", "今天下雨了耶"].entries()) pushChatMessage({ sessionId: sid, role: "user", content, createdAt: ago(119 - i) } as never);
    setModel(() => JSON.stringify([memory, "她養了一隻貓"].filter(Boolean).map(content => ({ content, importance: 3, ...(content === memory ? { from: ["T1"] } : {}) }))));
    await runSummarizationPipeline(id, "阿澈");
    if (memory) {
        const entry = (await loadMemoryEntries(id)).find(item => item.content.includes(memory.slice(0, 4)));
        assert.ok(entry, "先確定真的記下來了");
        await saveMemoryEntry({ ...entry!, createdAt: ago(100), metadata: { ...entry!.metadata, sourceMessageIds: [msg], sourceUnknown: undefined } });
    }
    await saveMemoryEntry(coreV(id, 1, 200, "兩人三月開始交往。", { coveredUntil: ago(200) }));
    await saveMemoryEntry(coreV(id, 2, 60, `兩人三月開始交往。${old}`, { coveredUntil: ago(60), ...meta }));
    await saveMemoryEntry(coreV(id, 3, 50, `兩人三月開始交往。${old}`, { coveredUntil: ago(50) }));
    setLastCoreSummarizedTimestamp(id, ago(50));
    await pause(); retractChatMessage(msg); await pause();
    const settle = async (n = 1) => {
        for (let i = 0; i < 4; i++) pushChatMessage({ sessionId: sid, role: "user", content: `晚點再說${n}${i}`, createdAt: new Date(Date.now() - 30_000 + n * 1000 + i).toISOString() } as never);
        setModel(() => '[{"revise":"C1","content":""}]');
        return runSummarizationPipeline(id, "阿澈");
    };
    const rebuild = async () => { await pause(); await put(id, `${id}_n${Date.now()}`, "她買了新沙發", { createdAt: new Date().toISOString() }); reply("兩人三月開始交往。她買了新沙發。"); return runCoreMemoryPipeline(id, "阿澈"); };
    const v = (n: number) => `mem_core_${id}_${n}`;
    return { id, sid, settle, rebuild, v };
}
const TWO: Array<[string, string, string]> = [
    ["好啊", "兩人約好明年結婚", "兩人約好明年結婚。"],
    ["我把求婚戒指賣掉了", "小滿已將訂婚戒指出售", "小滿已將訂婚戒指出售。"],
];

test("換句話說的也擋得住：整理完、名單清空後，有包到那條記憶的舊版都不能換回；那之前的可以", async () => {
    for (const [said, memory, old] of TWO) {
        const { id, settle, rebuild, v } = await told(said, memory, old);
        await settle(); await rebuild();
        assert.deepEqual(coreRetracted(id), [], "名單清空了"); assert.deepEqual(changedMessages(id), []);
        assert.ok(!(await loadMemoryEntries(id)).some(entry => entry.type === "long_term" && entry.content.includes(memory.slice(0, 6))));
        const kept = await cores(id);
        for (const n of [2, 3]) if (kept.some(entry => entry.id === v(n))) assert.deepEqual(await restoreCoreVersion(id, v(n)), { success: false, error: BLOCKED }, `${said}：第 ${n} 版`);
        assert.ok(!kept[0].content.includes("戒指") && !kept[0].content.includes("結婚"));
        // 收回後重新整理出來的沒有記號：再整理一次，它變成舊版，可以換回
        await rebuild(); assert.equal((await restoreCoreVersion(id, kept[0].id)).success, true);
    }
});
test("那條記憶之前就寫好的版本可以換回；沒寫整理到哪的舊資料當成有包到", async () => {
    const { id, settle, v } = await told(...TWO[1]);
    await settle();
    assert.equal((await restoreCoreVersion(id, v(1))).success, true);
    const old = await told(TWO[1][0], TWO[1][1], TWO[1][2], { coveredUntil: undefined });
    await old.settle();
    assert.equal((await restoreCoreVersion(old.id, old.v(2))).error, BLOCKED);
});
test("收回了、還沒整理到那條：這時候也不能換回", async () => {
    const { id, v } = await told(...TWO[1]);
    assert.equal((await restoreCoreVersion(id, v(2))).error, BLOCKED); assert.equal((await restoreCoreVersion(id, v(1))).success, true);
});
test("核心先重新整理、那條記憶後來才拿掉：新寫的那版沒有記號", async () => {
    const { id, settle, rebuild } = await told(...TWO[1]);
    await rebuild(); const [fresh] = await cores(id); await settle(); await rebuild();
    assert.equal((await restoreCoreVersion(id, fresh.id)).success, true);
});
test("打錯字馬上收回、沒記進長期記憶的：不影響換回", async () => {
    const { id, settle, v } = await told("我今天去了動務園", null, "她養了一隻貓。");
    await settle();
    for (const n of [2, 1]) assert.equal((await restoreCoreVersion(id, v(n))).success, true);
});
test("記號存不進去：記憶也不動、不算處理完，下次一起補", async () => {
    const { id, settle, v } = await told(...TWO[1]);
    let hit = 0; idbFaults.op = (action, row) => { if (action === "put" && row?.type === "core") { hit += 1; throw new Error("寫不進去"); } };
    await settle().catch(() => {}); idbFaults.op = undefined;
    assert.ok(hit > 0, "真的寫到核心"); assert.equal(changedMessages(id).length, 1, "還沒處理完");
    await settle(2);
    assert.deepEqual(changedMessages(id), []); assert.equal((await restoreCoreVersion(id, v(2))).error, BLOCKED);
});
test("升級：用以前的收回留底補一次記號；補失敗就先不給換回，下次再補", async () => {
    const { id, v } = await told("我今天去了動務園", null, "小滿已將訂婚戒指出售。");
    const gone = { id: "lt_gone", characterId: id, sourceApp: "chat", type: "long_term", content: "小滿已將訂婚戒指出售", importance: 0.6, createdAt: ago(100), updatedAt: ago(100) };
    const record = (over: object) => ({ id: "revise_1", at: ago(40), reasons: [{ before: "我把求婚戒指賣掉了", after: null }], entry: gone, content: null, afterUpdatedAt: ago(40), ...over });
    // 只是改過、不是收回的不算
    kvSet(reviseBackupKey(id), JSON.stringify([record({ reasons: [{ before: "a", after: "b" }] })]));
    assert.equal((await restoreCoreVersion(id, v(2))).success, true);
    kvSet(reviseBackupKey(id), JSON.stringify([record({ at: new Date().toISOString() })]));
    idbFaults.op = (action, row) => { if (action === "put" && row?.type === "core") throw new Error("寫不進去"); };
    assert.equal((await restoreCoreVersion(id, v(2))).success, false); idbFaults.op = undefined;
    assert.equal((await restoreCoreVersion(id, v(2))).error, BLOCKED); assert.equal((await restoreCoreVersion(id, v(1))).success, true);
});
test("還原更早的備份：舊版和留底都回到沒有記號的樣子，再打開會重新補上", async () => {
    const t = await told(...TWO[0]);
    await t.settle();
    const old = loadReviseRecords(t.id).map(({ coreMarked: _, ...record }) => record);
    const plain = (await cores(t.id)).map(entry => ({ ...entry, metadata: { ...entry.metadata, retractedSources: undefined } }));
    const restoreBackup = async () => { for (const entry of plain) await saveMemoryEntry(entry); kvSet(reviseBackupKey(t.id), JSON.stringify(old)); };
    for (let round = 0; round < 2; round++) {
        await restoreBackup();
        assert.equal((await restoreCoreVersion(t.id, t.v(2))).error, BLOCKED, `第 ${round + 1} 次還原`);
    }
    const saved = JSON.stringify(loadReviseRecords(t.id));
    assert.equal(loadReviseRecords(t.id).length, old.length);
    await restoreCoreVersion(t.id, t.v(2));
    assert.equal(JSON.stringify(loadReviseRecords(t.id)), saved);
});

test("她按了復原、要留著那條：記號跟著拿掉", async () => {
    const { id, settle, v } = await told(...TWO[1]);
    await settle(); assert.equal((await restoreCoreVersion(id, v(2))).error, BLOCKED);
    assert.deepEqual(await undoRevision(id, loadReviseRecords(id).find(item => !item.from)!.id), { success: true });
    assert.equal((await restoreCoreVersion(id, v(2))).success, true);
});

// ── 過敏、不能吃的、慢性病、長期用藥：模型漏寫就補回去 ──
async function wrote(before: string, memories: string[], after: string, extra?: (id: string) => Promise<void>) {
    const { id } = newChar();
    for (const [i, content] of memories.entries()) await put(id, `${id}_m${i}`, content, { createdAt: ago(90 - i) });
    await saveMemoryEntry(coreV(id, 1, 60, before, { coveredUntil: ago(60) }));
    setLastCoreSummarizedTimestamp(id, ago(60));
    await extra?.(id);
    await put(id, `${id}_new`, "她考上研究所", { createdAt: ago(1) });
    reply(after); assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true); assert.equal(calls.length, 2, "不多打");
    return (await cores(id))[0].content;
}
test("換個說法已經寫了：不補成兩句", async () => {
    for (const after of ["兩人交往中，小滿不能吃花生。", "兩人交往中，小滿吃到花生會過敏。", "兩人交往中，小滿花生過敏。"])
        assert.equal(await wrote("小滿對花生過敏。", ["小滿對花生過敏"], after), after);
});
test("感冒、受傷、經期這種會好的不補；沒有根據的不補", async () => {
    for (const line of ["小滿感冒了，這幾天不能吃冰。", "小滿腳受傷了，不能喝酒。", "小滿經期不能吃冰。", "小滿不能吃虧。"])
        assert.equal(await wrote(`兩人交往中。${line}`, [line], "兩人交往中。"), "兩人交往中。", line);
    assert.equal(await wrote("兩人交往中。小滿對花生過敏。", ["小滿喜歡貓"], "兩人交往中。"), "兩人交往中。");
});
test("收回過敏那句的：不補回來", async () => {
    const { id, settle } = await told("我對花生過敏", "小滿對花生過敏", "小滿對花生過敏。");
    await settle(); await pause(); await put(id, `${id}_n`, "她買了新沙發", { createdAt: new Date().toISOString() }); reply("兩人三月開始交往。");
    await runCoreMemoryPipeline(id, "阿澈"); assert.equal((await cores(id))[0].content, "兩人三月開始交往。");
});
