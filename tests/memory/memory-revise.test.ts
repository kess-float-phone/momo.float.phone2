// 整理過才收回或改過的訊息：記憶跟著改、跟下次整理同一次呼叫、先留底可以復原、不動不相干的
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { editChatMessage, loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntries, patchMemoryEntry } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { changedMessages } from "../../lib/changed-messages";
import { dropClauses, loadReviseRecords, sourceIds, sourceMessagesOf } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";

const T = Date.now() - 3_600_000;
afterEach(() => { idbFaults.op = undefined; });
const chat = (sid: string, texts: string[], start: number) => texts.map((content, i) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(start + i * 1000).toISOString() } as never).id);
const more = async (id: string, sid: string, n = 1) => { chat(sid, ["一一一一", "二二二二", "三三三三", "四四四四"], T + n * 100_000); return runSummarizationPipeline(id, "阿澈"); };
const contents = async (id: string) => (await loadMemoryEntries(id)).map(entry => entry.content);
const items = (...list: string[]) => JSON.stringify(list.map(content => ({ content, importance: 3 })));
const recalled = async (id: string, ask: string) => (await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history: [{ role: "user", content: ask }] })).map(entry => entry.content).join("\n");

/** 四則訊息，記成三條：鞋盒（一則）、搬家＋新沙發（兩則合一條）、餵貓（一則） */
async function setup() {
    const { id, sid } = newChar();
    const ids = chat(sid, ["我把日記藏在鞋盒裡", "我下週要搬去高雄", "我買了一張綠色的新沙發", "我每天早上都要餵貓"], T);
    setModel(() => items("她把日記藏在鞋盒裡", "她下週要搬去高雄，買了一張綠色的新沙發", "她每天早上都要餵貓"));
    await runSummarizationPipeline(id, "阿澈");
    return { id, sid, ids };
}

test("存的時候記下是從哪幾則訊息來的；一條可以有好幾則", async () => {
    const { id, ids } = await setup();
    const all = await loadMemoryEntries(id);
    const of = (word: string) => sourceIds(all.find(entry => entry.content.includes(word))!).sort();
    assert.deepEqual(of("鞋盒"), [ids[0]]);
    assert.deepEqual(of("沙發"), [ids[1], ids[2]].sort());
    assert.deepEqual(of("餵貓"), [ids[3]]);
    assert.deepEqual(sourceMessagesOf("完全不相干的內容", [{ id: "x", content: "[私聊] 小美: 今天天氣很好" }]), []);
});

test("收回：馬上就想不起來；下次整理整條拿掉，只多附一段、不多打一次；可以復原", async () => {
    const { id, sid, ids } = await setup();
    assert.match(await recalled(id, "日記藏在哪裡"), /鞋盒/);
    retractChatMessage(ids[0]);
    assert.ok(!(await recalled(id, "日記藏在哪裡")).includes("鞋盒"), "還沒整理到之前就不能再想起");
    setModel(p => { assert.match(p, /原本說「我把日記藏在鞋盒裡」→ 收回了。跟它有關的記憶：C1/); return '[{"revise":"C1","content":""}]'; });
    await more(id, sid);
    assert.equal(calls.length, 1);
    assert.deepEqual((await contents(id)).sort(), ["她每天早上都要餵貓", "她下週要搬去高雄，買了一張綠色的新沙發"].sort());
    assert.equal(changedMessages(id).length, 0);
    const [record] = loadReviseRecords(id);
    assert.equal(record.entry.content, "她把日記藏在鞋盒裡");
    assert.deepEqual(await undoRevision(id, record.id), { success: true });
    assert.match(await recalled(id, "日記藏在哪裡"), /鞋盒/);
    assert.equal(loadReviseRecords(id).length, 0);
    // 復原過的不會因為同一則又被拿掉
    setModel(() => "[]");
    await more(id, sid, 2);
    assert.equal((await contents(id)).length, 3);
});

test("一條裡還有別的來源：只拿掉收回的那部分；模型照抄或沒回，本機把那句拿掉", async () => {
    for (const answer of ['[{"revise":"C1","content":"她下週要搬去高雄"}]', "[]", '[{"revise":"C1","content":"她下週要搬去高雄，買了一張綠色的新沙發"}]', '[{"revise":"C1","content":""}]']) {
        const { id, sid, ids } = await setup();
        retractChatMessage(ids[2]);
        setModel(() => answer);
        await more(id, sid);
        const left = await contents(id);
        assert.ok(left.includes("她下週要搬去高雄"), `${answer} → ${left}`);
        assert.ok(!left.some(text => text.includes("沙發")));
    }
    assert.equal(dropClauses("她買了綠色的新沙發", "我買了一張綠色的新沙發"), "");
});

test("改過：照新的改；改好幾次只看最後；改回原樣就不動；沒整理到的不用記", async () => {
    const { id, sid, ids } = await setup();
    editChatMessage(ids[1], "我下週要搬去台南");
    editChatMessage(ids[1], "我下個月要搬去花蓮");
    editChatMessage(ids[3], "我每天早上都要遛狗");
    editChatMessage(ids[3], "我每天早上都要餵貓");
    assert.equal(changedMessages(id).length, 1);
    setModel(p => { assert.match(p, /原本說「我下週要搬去高雄」→ 改成「我下個月要搬去花蓮」/); return '[{"revise":"C1","content":"她下個月要搬去花蓮，買了一張綠色的新沙發"},{"content":"她考上研究所","importance":2}]'; });
    await more(id, sid);
    assert.deepEqual((await contents(id)).sort(), ["她把日記藏在鞋盒裡", "她下個月要搬去花蓮，買了一張綠色的新沙發", "她考上研究所", "她每天早上都要餵貓"].sort());
    const fresh = chat(sid, ["還沒整理到的"], T + 900_000)[0];
    editChatMessage(fresh, "改了也沒關係");
    retractChatMessage(fresh);
    assert.equal(changedMessages(id).length, 0);
});

test("改過但模型沒回：再問一次，還是沒回就維持原樣，不會一直附", async () => {
    const { id, sid, ids } = await setup();
    editChatMessage(ids[3], "我每天晚上才餵貓");
    setModel(() => "[]");
    await more(id, sid, 1);
    assert.equal(changedMessages(id).length, 1);
    await more(id, sid, 2);
    assert.equal(changedMessages(id).length, 0);
    assert.ok((await contents(id)).includes("她每天早上都要餵貓"));
});

test("不猜、不亂動：沒有來源標記的舊記憶、她自己寫的或改過的、別的角色的，都不動", async () => {
    const { id, sid, ids } = await setup();
    await put(id, `${id}_old`, "她以前說日記藏在鞋盒裡");
    const hers = (await loadMemoryEntries(id)).find(entry => entry.content.includes("鞋盒") && entry.id !== `${id}_old`)!;
    await patchMemoryEntry(hers.id, current => ({ ...current, content: "她把日記藏在紅色鞋盒裡", metadata: { ...current.metadata, origin: "user_edited", editedByUser: true } }));
    const other = newChar();
    await put(other.id, `${other.id}_x`, "她把日記藏在鞋盒裡", { metadata: { sourceMessageIds: ["別的訊息"] } });
    retractChatMessage(ids[0]);
    setModel(p => { assert.ok(!p.includes("【後來收回或改過的訊息】")); return "[]"; });
    await more(id, sid);
    assert.ok((await contents(id)).includes("她以前說日記藏在鞋盒裡"));
    assert.ok((await contents(id)).includes("她把日記藏在紅色鞋盒裡"));
    assert.deepEqual(await contents(other.id), ["她把日記藏在鞋盒裡"]);
});

test("寫到一半失敗：記憶沒動、下次再來；等模型時她自己改了那條就不動它", async () => {
    const { id, sid, ids } = await setup();
    retractChatMessage(ids[0]);
    setModel(() => '[{"revise":"C1","content":""},{"content":"她考上研究所","importance":2}]');
    idbFaults.op = kindOf => { if (kindOf === "put" || kindOf === "delete") throw new DOMException("full", "QuotaExceededError"); };
    await more(id, sid);
    idbFaults.op = undefined;
    assert.ok((await contents(id)).some(text => text.includes("鞋盒")));
    assert.equal(changedMessages(id).length, 1);
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(!(await contents(id)).some(text => text.includes("鞋盒")));
    assert.equal(loadReviseRecords(id).length, 1, "重來一次不會留兩筆");

    const next = await setup();
    retractChatMessage(next.ids[0]);
    const target = (await loadMemoryEntries(next.id)).find(entry => entry.content.includes("鞋盒"))!;
    setModel(async () => { await patchMemoryEntry(target.id, current => ({ ...current, content: "我自己改寫的鞋盒", metadata: { ...current.metadata, origin: "user_edited" } })); return '[{"revise":"C1","content":""}]'; });
    await more(next.id, next.sid);
    assert.ok((await contents(next.id)).includes("我自己改寫的鞋盒"));
    assert.equal(loadChatMessages(next.sid).length, 8);
});
