// 長時間模擬＋模擬時抓到的錯（2026-12-25）。完整的幾個月版本把 days 調大、換 seed 就能跑。
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { runMemorySimulation, type SimResult } from "./helpers/memory-sim";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, upsertImportedChatMessage } from "../../lib/chat-storage";
import { getCognitionBehind, getCoreMemoryCounter, getLastCoreSummarizedTimestamp, incrementCoreMemoryCounter, loadMemoryEntries } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { saysDifferentThing } from "../../lib/memory-same-thing";
import { parseSummaryItems, findDuplicate } from "../../lib/memory-scoring";
import { resolveItemDate } from "../../lib/memory-event-time";
import { buildDigestPrompt } from "../../lib/memory-digest";
import { isPinned } from "../../lib/memory-rooms";
import { createOrGetStorySession, pushStoryMessage, updateStorySession } from "../../lib/story-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { simpleLLMCall } from "../../lib/api-helpers";

const T = Date.now();
const chat = (sid: string, texts: string[], start: number, step = 1000) => texts.map((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(start + i * step).toISOString() } as never));
const items = (...list: object[]) => JSON.stringify(list.map(x => ({ importance: 2, category: "daily", tags: [], room: "about_you", ...x })));

function assertClean(r: SimResult): void {
    assert.deepEqual(
        { missing: r.missing, duplicate: r.duplicate, wrongSpeaker: r.wrongSpeaker, wrongDate: r.wrongDate, leaked: r.leaked, retractedKept: r.retractedKept, brokenBoxes: r.brokenBoxes },
        { missing: [], duplicate: [], wrongSpeaker: [], wrongDate: [], leaked: [], retractedKept: [], brokenBoxes: [] },
    );
}

test("模擬：跨年 35 天，模型常常出錯，每件事都記到、只記一次、人和日期都對", async () => {
    const r = await runMemorySimulation({ days: 35, seed: 3, startAt: "2026-12-10T01:00:00Z", label: "a" });
    assert.ok(r.facts > 400 && r.boxes > 0 && r.links > 0 && r.calls.digest > 0 && r.calls.core > 0);
    assertClean(r);
});

test("模擬：有向量、紐約換日光節約時間的那幾天", async () => {
    assertClean(await runMemorySimulation({ days: 20, seed: 4, startAt: "2027-03-01T01:00:00Z", label: "b", vectors: true }));
});

test("整理到一半才補進來的舊訊息：下次整理讀得到", async () => {
    const { id, sid } = newChar();
    chat(sid, ["一", "二", "三", "四"], T - 60_000);
    setModel(() => {
        upsertImportedChatMessage({ id: "race1", sessionId: sid, role: "user", content: "整理中補進來的事", status: "sent", createdAt: new Date(T - 59_500).toISOString() } as never);
        return "[]";
    });
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(!calls.some(p => p.includes("整理中補進來的事")));
    chat(sid, ["五", "六", "七", "八"], T - 1000, 10);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.equal(calls.filter(p => p.includes("整理中補進來的事")).length, 1);
});

test("獨立劇情結束並加入記憶：早就過了整理進度的摘要也整理得到，只整理一次", async () => {
    const { id, sid } = newChar();
    const story = createOrGetStorySession(id, { independentStory: true, branchName: "分線", forceNew: true } as never);
    const branch = updateStorySession(story.id, { independentStory: true })!;
    pushStoryMessage({ sessionId: branch.id, role: "assistant", rawContent: "x", storySummary: "一起在燈塔過夜" } as never);
    await new Promise(resolve => setTimeout(resolve, 5));
    chat(sid, ["一", "二", "三", "四"], Date.now(), 1);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(!calls.some(p => p.includes("燈塔")), "還沒加入前不整理");
    updateStorySession(branch.id, { includedInMemoryAt: new Date().toISOString() });
    for (let round = 0; round < 2; round++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        chat(sid, ["五", "六", "七", "八"], Date.now(), 1);
        await runSummarizationPipeline(id, "阿澈");
    }
    assert.equal(calls.filter(p => p.includes("一起在燈塔過夜")).length, 1);
});

test("向量很像但數字對不上、差一個「不」：不併成同一條", () => {
    assert.ok(saysDifferentThing("12/20 一起去看電影", "12/27 一起去看電影"));
    assert.ok(saysDifferentThing("她數學考了 85 分", "她數學考了90分"));
    assert.ok(saysDifferentThing("小美不吃香菜", "小美吃香菜"));
    assert.ok(!saysDifferentThing("12/20 去看電影", "12/20 19:00 去看電影"));
    assert.ok(!saysDifferentThing("小美的生日是 3/5", "小美生日是03月05日"));
    assert.ok(!saysDifferentThing("小美喜歡無糖綠茶", "小美最喜歡喝無糖的綠茶"));
    const embedding = [1, 0];
    assert.equal(findDuplicate({ content: "12/27 一起去看電影", embedding }, [{ content: "12/20 一起去看電影", embedding }]), -1);
    assert.equal(findDuplicate({ content: "一起去看了電影", embedding }, [{ content: "12/20 一起去看電影", embedding }]), 0);
});

test("同一批寫了兩次的事：第二次才給的便利貼天數留著", async () => {
    const { id, sid } = newChar();
    chat(sid, ["下週三考試", "加油", "好緊張", "會過的"], T - 60_000);
    setModel(() => items({ content: "小美下週三考試", importance: 2 }, { content: "小美下週三考試。", importance: 4, pin_days: 7 }));
    await runSummarizationPipeline(id, "阿澈");
    const all = await loadMemoryEntries(id);
    assert.equal(all.length, 1);
    assert.ok(isPinned(all[0], Date.now()));
    assert.equal(all[0].importance, 0.75);
    assert.equal(all[0].metadata?.confirmed, undefined, "不算又被提到一次");
});

test("聊天另外綁了身分：事件裡的名字跟聊天、對方資料一致", async () => {
    const { id, sid } = newChar();
    saveUserIdentities([{ id: "u_main", name: "本名" }, { id: "u_chat", name: "小美" }] as never);
    const binding = loadBindingConfig();
    binding.globalDefaults.userIdentityId = "u_main";
    binding.appDefaults = { ...binding.appDefaults, chat: { userIdentityId: "u_chat" } };
    saveBindingConfig(binding);
    chat(sid, ["我搬家了", "嗯", "三", "四"], T - 60_000);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.match(calls[0], /名字：小美/);
    assert.match(calls[0], /小美: 我搬家了/);
    assert.ok(!calls[0].includes("本名"));
    delete binding.appDefaults.chat;
    saveBindingConfig(binding);
});

test("總結給的時間跨度跟事件同一個時區，不是 UTC", async () => {
    const { id, sid } = newChar({ timeZone: "Asia/Taipei" });
    chat(sid, ["早安", "早", "三", "四"], Date.parse("2026-12-25T00:30:00+08:00"));
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.match(calls[0], /時間跨度：2026-12-25 00:30/);
    assert.ok(!calls[0].includes("2026-12-24T16:30"));
});

test("換日光節約時間那天只有 23 小時：日期不會算到隔天", () => {
    const got = resolveItemDate("2027-03-14", "2027-03-14T12:00:00Z", "2027-03-16T12:00:00Z", "America/New_York")!;
    assert.equal(got.eventAt, "2027-03-15T03:59:59.999Z");
});

test("消化時寫的日期照角色那邊的時區", () => {
    const entry = { id: "a", characterId: "c", sourceApp: "chat", type: "long_term", content: "一起跨年", importance: 0.5, createdAt: "2027-01-01T03:00:00Z", updatedAt: "2027-01-01T03:00:00Z" } as never;
    const material = { episodes: [entry], unresolved: [], hopes: [] };
    assert.match(buildDigestPrompt("阿澈", material, { timeZone: "America/New_York" }), /2026-12-31：一起跨年/);
    assert.match(buildDigestPrompt("阿澈", material, { timeZone: "Asia/Taipei" }), /2027-01-01：一起跨年/);
});

test("模型先提到 [M3] 才給陣列：照樣讀得到，不用重打一次", () => {
    assert.equal(parseSummaryItems('根據 [M3] 與新的事件：\n[{"content":"搬到高雄","importance":3}]')?.[0].content, "搬到高雄");
    assert.equal(parseSummaryItems("根據 [M3]：沒有"), null);
});

test("核心記憶存好後、整理認知時頁面被關掉：不會整份重跑，認知下次補上", async () => {
    const { id } = newChar({}, { autoBuildCoreEnabled: true });
    await put(id, "a", "我們在一起了");
    incrementCoreMemoryCounter(id);
    let during: unknown[] = [];
    setModel(p => {
        if (kind(p) === "cog") during = [getLastCoreSummarizedTimestamp(id), getCoreMemoryCounter(id), getCognitionBehind(id)];
        return kind(p) === "core" ? "兩人在一起了" : '{"user_now":["剛在一起"]}';
    });
    await runCoreMemoryPipeline(id, "阿澈");
    assert.ok(during[0]);
    assert.deepEqual(during.slice(1), [0, ""]);
    assert.equal(getCognitionBehind(id), null);
});

test("對方一直不回：背景呼叫 10 分鐘後算失敗，不會永遠佔著", async t => {
    const original = globalThis.fetch;
    globalThis.fetch = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
        const pending = simpleLLMCall({ id: "x", name: "x", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never, [{ role: "user", content: "嗨" }]);
        t.mock.timers.tick(10 * 60_000);
        const result = await pending;
        assert.equal(result.content, null);
        assert.match(result.error!, /沒有回應/);
    } finally {
        globalThis.fetch = original;
    }
});
