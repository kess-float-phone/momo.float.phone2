// 記憶標來源：整理那一次順便標，程式照出處再核；猜的、聽說的、玩笑送出時看得出來，親身經歷和她說的一個字不加。
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { formatCoreMemories, formatLongTermMemories } from "../../lib/memory-injector";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { HOW_KNOWN_RULE, howKnownOf } from "../../lib/memory-how-known";
import { DEFAULT_SUMMARIZATION_PROMPT } from "../../lib/memory-types";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { deleteWithBackup, restoreDeleted } from "../../lib/memory-delete-backup";
import { kvSet } from "../../lib/kv-db";

beforeEach(() => {
    saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
    const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1" }; saveBindingConfig(binding);
});
let tick = 0;
const say = (sid: string, content: string, role: "user" | "assistant" = "user", over: object = {}) => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(Date.now() - 60_000 + (tick += 10)).toISOString(), ...over } as never);
const item = (content: string, over: object = {}) => ({ content, importance: 3, category: "daily", tags: [], ...over });
async function digest(lines: string[], items: object[], start = newChar()) {
    lines.forEach(text => text.startsWith("他：") ? say(start.sid, text.slice(2), "assistant") : say(start.sid, text));
    setModel(() => JSON.stringify(items));
    await runSummarizationPipeline(start.id, "阿澈");
    assert.equal(calls.length, 1, "用原本那一次");
    return { ...start, all: (await loadMemoryEntries(start.id)).filter(entry => entry.type === "long_term") };
}
const kindOf = (all: Awaited<ReturnType<typeof digest>>["all"], word: string) => howKnownOf(all.find(entry => entry.content.includes(word))!);

test("提示詞多一個欄位，只寫規則；自己的提示詞裡已經有 source 的不重複加", async () => {
    await digest(["今天去游泳了", "他：累嗎", "還好", "他：早點睡"], []);
    assert.match(calls[0], /- source：這條是怎麼知道的，只能選一個：self/);
    assert.match(calls[0], /小滿親口說的自己的事/);
    assert.ok(!/repeat_of|same_event/.test(DEFAULT_SUMMARIZATION_PROMPT));
});

test("玩笑、反話、轉述別人的話、自己猜的、夢，各標各的", async () => {
    const { id, all } = await digest(["我要跟你絕交，騙你的啦", "他：嚇到我了", "你好棒喔，又把碗打破", "他：對不起", "林澄說他下個月要出國", "他：真的啊", "我昨天夢到大海", "他：一個人嗎"], [
        item("小滿說要跟我絕交", { about_user: true, source: "joke", proof: [["T1", "我要跟你絕交"]] }),
        item("小滿說我很棒，其實是在笑我打破碗", { about_user: true, source: "joke", proof: [["T3", "你好棒喔，又把碗打破"]] }),
        item("林澄下個月要出國", { about_user: false, source: "other" }),
        item("小滿好像很怕一個人待著", { about_user: true, source: "guess", proof: [] }),
        item("小滿夢到大海", { about_user: true, source: "story", proof: [["T7", "我昨天夢到大海"]] }),
        item("我把碗打破了", { about_user: false, source: "self" }),
    ]);
    assert.deepEqual(["絕交", "很棒", "林澄", "怕一個人", "大海", "我把碗"].map(word => kindOf(all, word)), ["joke", "joke", "other", "guess", "story", "self"]);
    const text = formatLongTermMemories(await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history: [{ role: "user", content: "還記得那個碗和林澄嗎" }] }));
    assert.match(text, /跟我絕交（玩笑或假設，不是當真的）/);
    assert.match(text, /林澄下個月要出國（聽別人說的）/);
    assert.match(text, /怕一個人待著（我自己猜的，沒確認過）/);
    assert.match(text, /小滿夢到大海$/m); assert.match(text, /我把碗打破了$/m);
    assert.equal(text.split(HOW_KNOWN_RULE).length, 2);
});

test("沒有標的舊記憶、親身經歷、她說的：送出的字跟原本一樣", async () => {
    const { id } = newChar();
    const at = { createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() };
    const plain = await put(id, "a", "小滿喜歡貓", at);
    const text = (metadata: object) => formatLongTermMemories([{ ...plain, metadata: metadata as never }]);
    assert.equal(text({ howKnown: "self" }), text({})); assert.equal(text({ howKnown: "user" }), text({}));
    assert.notEqual(text({ howKnown: "guess" }), text({}));
});

test("模型說是她說的、其實沒有一則是她講的：不算她說的；模型沒標就照出處", async () => {
    const { all } = await digest(["他：我以前養過一隻狗", "嗯嗯", "他：牠叫饅頭", "我很喜歡下雨天"], [
        item("我以前養過一隻叫饅頭的狗", { about_user: false, source: "user" }),
        item("小滿喜歡下雨天", { about_user: true, proof: [["T4", "我很喜歡下雨天"]] }),
    ]);
    assert.deepEqual([kindOf(all, "饅頭"), kindOf(all, "下雨天")], ["self", "user"]);
});

test("他猜錯、她糾正：那條換成她說的", async () => {
    const start = newChar();
    await put(start.id, "g", "小滿好像不喜歡吃甜的", { category: "preference", metadata: { howKnown: "guess" } });
    const { id, all } = await digest(["他：給妳買鹹的", "其實我喜歡吃甜的", "他：那下次買蛋糕", "好耶"], [item("小滿喜歡吃甜的", { category: "preference", about_user: true, source: "user", old: "M1", act: "update", rest: [], proof: [["T2", "其實我喜歡吃甜的"]] })], start);
    assert.equal(all.length, 1); assert.equal(howKnownOf(all[0]), "user");
    const text = formatLongTermMemories(await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history: [{ role: "user", content: "買點心" }] }));
    assert.doesNotMatch(text, /猜的|好像/);
    assert.match(text, /小滿喜歡吃甜的（原話：小滿說「其實我喜歡吃甜的」）$/m);
});

test("猜的後來她親口說了一樣的：換成她說的；沒標的舊記憶不補標", async () => {
    const start = newChar();
    await put(start.id, "g", "小滿怕打雷", { metadata: { howKnown: "guess" } });
    await put(start.id, "old", "小滿會彈鋼琴");
    const { all } = await digest(["我怕打雷", "他：我陪妳", "我會彈鋼琴", "他：想聽"], [
        item("小滿怕打雷", { about_user: true, source: "user", proof: [["T1", "我怕打雷"]] }), item("小滿會彈鋼琴", { about_user: true, source: "user", proof: [["T3", "我會彈鋼琴"]] })], start);
    assert.equal(all.length, 2); assert.equal(kindOf(all, "打雷"), "user"); assert.equal(kindOf(all, "鋼琴"), undefined);
});

test("群聊：別的成員說的算別人說的，不算她說的", async () => {
    const { id, sid } = newChar();
    saveChatSessions([{ id: sid, contactId: id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }, { id: `g_${id}`, contactId: `group_${id}`, isGroup: true, groupName: "三人群", participantIds: [id, "lin"], unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
    say(`g_${id}`, "我下週要搬家", "assistant", { senderName: "林澄", senderCharacterId: "lin" }); say(`g_${id}`, "恭喜"); say(`g_${id}`, "要幫忙嗎"); say(`g_${id}`, "好啊", "assistant", { senderName: "林澄", senderCharacterId: "lin" });
    setModel(() => JSON.stringify([item("林澄下週要搬家", { about_user: false, source: "user" })]));
    await runSummarizationPipeline(id, "阿澈");
    assert.equal(kindOf((await loadMemoryEntries(id)), "搬家"), "other");
});

test("便利貼、核心整理也看得出是猜的；刪掉再還原，標示還在", async () => {
    const { id } = newChar({}, { autoBuildCoreEnabled: true });
    await put(id, "p", "小滿可能週五要搬家", { metadata: { howKnown: "guess", pinnedUntil: new Date(Date.now() + 3 * 86_400_000).toISOString() } });
    assert.match(formatCoreMemories(await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())), /可能週五要搬家.*（我自己猜的，沒確認過）/);
    setModel(() => "（沒有）");
    await runCoreMemoryPipeline(id, "阿澈");
    assert.match(calls[0], /可能週五要搬家（我自己猜的，沒確認過）/);
    const all = await loadMemoryEntries(id);
    const kept = new Map(all.map(entry => [entry.id, entry]));
    const deps = { write: async (key: string, value: string) => { kvSet(key, value); return true; }, remove: async (key: string) => { kept.delete(key); }, save: async (entry: (typeof all)[number]) => kept.set(entry.id, entry) };
    await deleteWithBackup(id, all, deps as never); assert.equal(kept.size, 0);
    await restoreDeleted(id, deps as never);
    assert.equal(howKnownOf(kept.get("p")!), "guess");
});
