// 體驗報告的情境裡不用真模型就驗得出來的：取消後每個入口送出去的字、誰知道誰不知道、改變主意的先後都在。
import { newChar, put, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { buildBatchMessages, planScheduleBatches } from "../../lib/calendar-batch";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadMemoryConfig } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { formatCoreMemories, formatLongTermMemories } from "../../lib/memory-injector";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";

const DAY = 86_400_000, PLAN = "跟小滿約好看燈會";
let id = "", sid = "", other = "";
beforeEach(() => {
    ({ id, sid } = newChar({ persona: "站長" }));
    other = `${id}b`;
    const first = loadCharacters().find(item => item.id === id)!;
    saveCharacters([first, { ...first, id: other, name: "周遠" }]);
    saveChatSessions([...loadChatSessions(), { id: `${sid}b`, contactId: other, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }, { id: `g${id}`, contactId: `group_${id}`, isGroup: true, groupName: "群", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" }] as never);
    saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
    const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1" }; saveBindingConfig(binding);
    setModel(() => "好");
});
const say = (session: string, content: string, ago: number, role: "user" | "assistant" = "user") => pushChatMessage({ sessionId: session, role, content, createdAt: new Date(Date.now() - ago).toISOString() } as never);
const chat = async (session = sid, options: object = {}) => JSON.stringify((await buildChatPromptMessages(loadChatSessions().find(item => item.id === session)!, [{ id: "now", sessionId: session, role: "user", content: "我回來了", createdAt: new Date().toISOString() }] as never, options as never)).llmMessages);
const group = async (content: string) => {
    const seen: string[] = [], real = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: { body: string }) => { seen.push(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: "[阿澈]: 好" } }] }), { status: 200 }); }) as never;
    try { await generateGroupRawCompletion(loadChatSessions().find(item => item.id === `g${id}`)!, [{ id: "g", sessionId: `g${id}`, role: "user", content, createdAt: new Date().toISOString() }] as never); } finally { globalThis.fetch = real; }
    return seen.join("");
};
const PLACES: Record<string, () => Promise<string>> = {
    私聊: () => chat(), 冷場他先開口: () => chat(sid, { appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300 }), 線下: () => chat(sid, { appTags: ["chat", "offline"] }), 群聊: () => group("大家好"),
    日記: async () => JSON.stringify(await previewDiaryEntryPromptPayload(id, [])),
    整週日程: async () => { const next = new Date(Date.now() + 7 * DAY), week = getWeekStartIso(next); const [plan] = planScheduleBatches([id], week); return JSON.stringify(buildBatchMessages(plan, week)); },
    訪談: async () => JSON.stringify((await previewInterviewMagazinePromptPayload({ characterIds: id, theme: "近況", question: "近況", mode: "answer" })).messages),
};

test("昨晚取消、隔天重開：凡是帶到那個約定的入口，都寫著已經取消", async () => {
    await put(id, "plan", PLAN, { category: "promise", metadata: { pinnedUntil: new Date(Date.now() + 4 * DAY).toISOString() } });
    const before: string[] = [];
    for (const [place, build] of Object.entries(PLACES)) if ((await build()).includes(PLAN)) before.push(place);
    assert.ok(before.length >= 5, `帶到的入口：${before.join("、")}`);
    say(sid, "燈會取消了，我那天要值班", 14 * 3_600_000); say(sid, "好，那下次", 14 * 3_600_000 - 1000, "assistant");
    for (const place of before) {
        const text = await PLACES[place](), bare = text.split(PLAN).slice(1).filter(rest => !/^.{0,60}?小滿後來取消了這件事/.test(rest));
        assert.deepEqual(bare.map(rest => rest.slice(0, 40)), [], place);
    }
});

test("只告訴甲的事：乙的私聊、日記都沒有；群聊只在甲自己那一塊，並寫明禁止說出來", async () => {
    await put(id, "job", "小滿面試失敗了，她說先別跟別人講");
    assert.ok((await chat()).includes("面試失敗"));
    assert.ok(!(await chat(`${sid}b`)).includes("面試失敗"));
    assert.ok(!JSON.stringify(await previewDiaryEntryPromptPayload(other, [])).includes("面試失敗"));
    const text = await group("最近好嗎");
    assert.equal(text.split("面試失敗").length, 2, "只出現一次");
    assert.match(text, /私下聊到的，禁止在群裡說出來或暗示/);
    const his = formatLongTermMemories(await retrieveMemoriesForPrompt(other, "", loadMemoryConfig(), { history: [{ role: "user", content: "最近好嗎" }] }));
    assert.equal(his, "");
});

test("私下取消的約定，群聊裡乙不知道；群裡取消的，在場的兩個都知道", async () => {
    for (const who of [id, other]) await put(who, `plan_${who}`, PLAN, { category: "promise", metadata: { pinnedUntil: new Date(Date.now() + 4 * DAY).toISOString() } });
    const core = async (who: string) => formatCoreMemories(await retrieveCoreMemoriesForPrompt(who, loadMemoryConfig()));
    say(sid, "燈會取消了", 60_000);
    assert.match(await core(id), /後來取消/); assert.doesNotMatch(await core(other), /後來取消/);
    say(`g${id}`, "燈會取消了喔", 30_000);
    assert.match(await core(other), /後來取消/);
});

test("說想辭職、後來決定留下：日記讀得到兩句，先後沒有顛倒", async () => {
    say(sid, "我想辭職", 7_200_000); say(sid, "先別急", 7_100_000, "assistant"); say(sid, "我決定先留下", 3_600_000);
    const text = JSON.stringify(await previewDiaryEntryPromptPayload(id, []));
    assert.ok(text.indexOf("我想辭職") >= 0 && text.indexOf("我想辭職") < text.lastIndexOf("我決定先留下"));
});
