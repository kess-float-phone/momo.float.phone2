// 查錯報告標「高」的和群聊歸錯人、重複整理：先在當時的程式重現過才修
import { newChar, setModel, kind } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { localFn } from "./helpers/local-fn";
import * as chat from "../../lib/chat-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import * as letters from "../../lib/future-letters";
import * as versions from "../../lib/reply-versions";
import * as cognition from "../../lib/memory-cognition";
import * as topics from "../../lib/group-topic-boxes";
import { withdrawHisLetters } from "../../lib/his-letters";
import { loadMemoryEntriesByType, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { countPendingEvents } from "../../lib/memory-pending";
import { answerOf } from "../../lib/memory-stance";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { parseGroupChatResponse } from "../../lib/group-chat-engine";

// ── 換回覆版本、重新生成（V01、V04） ──
function lockAfterRetry(createdAt: string, mark: string, group = false) {
    const { id, sid: own } = newChar();
    const sid = group ? chat.createGroupSession("測試群", [id, newChar({ name: "林澄" }).id]).id : own;
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "明天見", createdAt: "2024-02-29T15:58:00.000Z" });
    const old = chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "舊話", createdAt });
    setLastSummarizedTimestamp(id, mark);
    versions.beginRegenerate(sid, old.id);
    chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "新話" });
    assert.equal(versions.finishRegenerate(sid), "new");
    return versions.replyVersionView(sid)?.lock;
}
for (const group of [false, true]) test(`${group ? "群聊" : "私聊"}：整理過沒有照實際時刻算，不看時區寫法`, () => {
    assert.equal(lockAfterRetry("2024-03-01T00:01:00.000+08:00", "2024-02-29T16:01:00.000Z", group), "memory");
    assert.equal(lockAfterRetry("2024-02-29T22:00:00-05:00", "2024-03-01T01:00:00.000Z", group), undefined);
});

test("重試沒成：只放回這次撤下的信，等的時候刪掉的別封不會回來", async () => {
    const { id, sid } = newChar();
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "明天見", createdAt: "2024-02-29T15:58:00.000Z" });
    const old = chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "舊話", createdAt: "2024-02-29T16:01:00.000Z" });
    const his = { id: "his", characterId: id, writtenAt: "2024-03-01T10:00:00.000Z", deliverOn: "2035-07-01", title: "約定", body: "去海邊", own: true, delivered: false };
    letters.saveFutureLetters([his, { ...his, id: "hers", own: false, from: "user" }] as never);
    const nothing = () => { };
    let during: string[] = [];
    const retry = localFn("components/chat/chat-room.tsx", "handleRetry", { viewingPast: false, buildRewriteNote: () => "", rejectedReply: () => "", rewriteUserName: () => "", rewriteDraftsRef: { current: new Map() }, openRetryDialog() {},
        ...letters, ...versions, ...chat, withdrawHisLetters, messages: chat.loadChatMessages(sid), session: chat.loadChatSessions().find(item => item.id === sid),
        flushReveal: async () => { }, activeGenerationRuns: new Set(), isBackgroundReplyGenerating: () => false, setActiveMessageId: nothing, syncMessagesFromStorage: nothing, cancelFollowUp: nothing, triggerReply: nothing,
        openReplyFailures: () => [], failedRetryRef: { current: null },
        runManagedGeneration: async () => { during = letters.loadFutureLetters().map(item => item.id); letters.removeLetters(["hers"]); },
    });
    await retry(old.id, true);
    assert.deepEqual(during, ["hers"], "他那封先撤下");
    assert.equal(chat.loadChatMessages(sid).at(-1)?.content, "舊話");
    assert.deepEqual(letters.loadFutureLetters().map(item => item.id), ["his"]);
});

// ── 她的回答算不算答應（MX09、11、12、17、18） ──
const ASK = "週五下班我去接你", AGREED = "小滿答應週五下班讓我去接";
async function summarize(answer: string, { during, item = {} }: { during?: (id: string) => void; item?: object } = {}) {
    saveUserIdentities([{ id: "u1", name: "小滿", gender: "女", bio: "" } as never]);
    const bindings = loadBindingConfig();
    saveBindingConfig({ ...bindings, globalDefaults: { ...bindings.globalDefaults, userIdentityId: "u1" } });
    const { id, sid } = newChar();
    const sent = ["早安", "早", ASK, answer].map((content, i) => chat.pushChatMessage({ sessionId: sid, role: i % 2 ? "user" : "assistant", content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() }));
    let calls = 0;
    setModel(prompt => {
        if (kind(prompt) !== "sum") return "[]";
        calls += 1;
        during?.(sent[3].id);
        return JSON.stringify([{ importance: 3, content: AGREED, about_user: true, proof: [["T3", ASK], ["T4", answer]], without_user: "", ...item }]);
    });
    assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
    return { saved: (await loadMemoryEntriesByType(id, "long_term")).map(entry => entry.content), calls, waiting: countPendingEvents(id) };
}
test("整理期間收回或改掉那句答應：不存成答應，不多打一次；改過的下次再讀", async () => {
    const back = await summarize("好", { during: id => chat.retractChatMessage(id) });
    assert.deepEqual([back.saved, back.calls], [[], 1]);
    const changed = await summarize("好", { during: id => chat.updateChatMessage(id, { content: "我不要" }) });
    assert.deepEqual([changed.saved, changed.calls, changed.waiting], [[], 1, 1]);
    const mine = await summarize("好", { during: id => chat.retractChatMessage(id), item: { content: `${AGREED}，我提早把車洗乾淨`, without_user: "我提早把車洗乾淨" } });
    assert.deepEqual(mine.saved, ["我提早把車洗乾淨"], "他自己的事照留");
    assert.deepEqual((await summarize("好")).saved, [AGREED], "沒動過照存");
});

// ── 她改過的約定什麼時候拿掉（MX04～06） ──
async function keptAfter(source: string) {
    const { id } = newChar();
    await cognition.saveCognitionBlock(id, "promises", [{ text: "週五去海邊", edited: true }]);
    setModel(() => JSON.stringify({ promises: [] }));
    assert.equal((await cognition.rewriteCognition(id, "阿澈", `- ${source}`)).success, true);
    return (await cognition.loadCognitionState(id)).promises.length === 1;
}
test("約定還在的說法不拿掉；真的取消、去過了照拿掉", async () => {
    for (const text of ["週五去海邊沒有取消", "週五去海邊不要取消", "週五去海邊不會取消了", "再過兩天就是週五去海邊的日子", "過幾天就是週五去海邊的日子了"]) assert.equal(await keptAfter(text), true, text);
    for (const text of ["週五去海邊取消了", "週五去海邊不得不取消", "週五去海邊特別取消", "我們週五去海邊玩過了", "週五去海邊住過兩天"]) assert.equal(await keptAfter(text), false, text);
});

// ── 群聊：誰說的（GX03、GX04） ──
test("全形標頭寫的是群外的角色：不算群裡的人說的；一般小標題照留", () => {
    newChar();
    saveCharacters(["周遠", "林澄", "許和", "許和2"].map(name => createCharacter({ name, persona: "", avatar: null })));
    const parse = (text: string) => parseGroupChatResponse(text, new Map([["周遠", "a"], ["林澄", "b"]]), "小滿").map(item => [item.characterName, item.responseText]);
    assert.deepEqual(parse("【許和】：不同意"), []);
    assert.deepEqual(parse("【許和】：不同意\n[周遠]: 早"), [["周遠", "早"]]);
    assert.deepEqual(parse("[周遠]: 早\n【許和2】：不同意"), [["周遠", "早"]]);
    assert.deepEqual(parse("[周遠]: 早\n【第2點】：帶傘"), [["周遠", "早\n【第2點】：帶傘"]]);
    assert.deepEqual(parse("【重點】：帶傘"), [["周遠", "【重點】：帶傘"]], "分不出是誰的第一行照舊，不丟掉整段");
});

// ── 群聊：同一刻的訊息不重複整理、不動最近 40 則（GX01、02、06） ──
const AT = "2024-02-29T23:59:59.999+08:00";
const lines = (count: number, at = (_: number) => AT) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, at: at(i), text: `句子${i}。` }));
function drain(list: topics.TopicLine[], start: topics.GroupTopicState = { boxes: [] }) {
    let state = start;
    const ids: string[] = [];
    for (let i = 0; i < 8; i += 1) { const plan = topics.planTopicBatch(list, state, true); if (!plan) break; state = plan.apply(state); ids.push(...plan.batch.map(line => line.id)); }
    return { state, ids };
}
test("同一刻的訊息：每則只整理一次，最近 40 則不動；之後離開最近 40 則的會輪到", async () => {
    const first = drain(lines(200));
    assert.equal(first.ids.length, 160); assert.equal(new Set(first.ids).size, 160);
    assert.ok(!first.ids.includes("m160"));
    const later = drain(lines(240, i => i < 200 ? AT : "2024-03-01T08:00:00+08:00"), first.state);
    assert.deepEqual(later.ids, Array.from({ length: 40 }, (_, i) => `m${160 + i}`));

    const edge = lines(191, i => i < 152 ? AT : "2024-03-01T00:00:00+08:00");
    assert.deepEqual(drain(edge).ids.slice(150), ["m0"]);

    const sent: string[] = [];
    for (let i = 0; i < 4; i += 1) await topics.runGroupTopicBatch("tied", "小組", lines(200), async prompt => { sent.push(prompt); return { content: '[{"title":"早安","summary":"大家互道早安"}]' }; }, { manual: true });
    assert.equal(sent.filter(prompt => prompt.includes("句子0。")).length, 1);
    assert.equal(sent.length, 2);
});
