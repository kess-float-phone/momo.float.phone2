// 提示詞盤點（劇情、共創、夢境劇場）：同一套假資料（her-setup），跑真正的組裝入口，
// 檢查角色卡、世界書（含劇情加掛的文風書）、記憶、劇情進度、使用者人設在不在、有沒有重複或互相矛盾、預算有沒有截到最新一則。
// 結果摘要見 docs/prompt-audit.md「劇情、共創、夢境劇場」。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { generateStoryCompletion, keepLatestStoryStatus, storyVoiceFormatPrompt, trimStoryHistoryToBudget } from "../../lib/story-engine";
import { generateCoCreateReply } from "../../lib/cocreate-engine";
import { generateDream } from "../../lib/dream-theatre";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
// 要在 lib 之後：Dexie 不會拿到這個假的 IndexedDB，只有記憶庫用
import "./helpers/fake-idb";
import { CONST_WORLD, MIN, USER_NAME, XIA, XIA_PERSONA, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

type Msgs = LLMMessage[];
const NOW = Date.now();
const sink: Captured[] = [];
const all = (msgs: Msgs) => msgs.map(textOf).join("\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const at = (m: number) => new Date(NOW - m * MIN).toISOString();

before(async () => {
    installFakeNetwork(sink);
    await setupHer(NOW);
    // 劇情另外「加掛」一本文風世界書：角色預設的世界書照讀，再加上這本
    const { loadWorldBooks, saveWorldBooks, loadBindingConfig, saveBindingConfig } = await import("../../lib/settings-storage");
    const books = loadWorldBooks();
    const base = books[0];
    saveWorldBooks([...books, { ...base, id: "wb_style", name: "文風書", entries: [{ ...base.entries[0], uid: 900, comment: "文風", constant: true, content: "【文風加掛】句子短，多用感官。" }] } as never]);
    const binding = loadBindingConfig();
    binding.characterBindings = [{ characterId: XIA, defaults: { worldBookIds: [base.id] }, appOverrides: { story: { worldBookIds: ["wb_style"], worldBookMode: "append" } } } as never];
    saveBindingConfig(binding);
    // 劇情主線已經有幾輪（短期時間線裡只看得到每輪的摘要）
    const { createOrGetStorySession, pushStoryMessage } = await import("../../lib/story-storage");
    const story = createOrGetStorySession(XIA);
    for (let i = 0; i < 4; i++) pushStoryMessage({ sessionId: story.id, role: "assistant", rawContent: `<content>第${i}輪。</content>`, storySummary: `兩人在艦橋聊了第${i}件事。` });
});

function storyHistory(turns: number, lastInput: string, size = 0) {
    const out: Array<Record<string, unknown>> = [];
    for (let i = 0; i < turns; i++) {
        const pad = size ? "。他看著窗外的星港".repeat(Math.ceil(size / 9)).slice(0, size) : "";
        out.push({ id: `u${i}`, sessionId: "st1", role: "user", rawContent: `我做了第${i}件事${pad}`, createdAt: at(2000 - i * 4) });
        out.push({ id: `a${i}`, sessionId: "st1", role: "assistant", rawContent: `<content>夏以晝回應第${i}件事。「好。」${pad}</content><summary>第${i}輪摘要</summary><story_status>地點：艦橋第${i}區</story_status>`, createdAt: at(1999 - i * 4) });
    }
    out.push({ id: "last", sessionId: "st1", role: "user", rawContent: lastInput, createdAt: at(1) });
    return out;
}

async function story(options: Parameters<typeof generateStoryCompletion>[2], history = storyHistory(20, "我們去医院看看吧")): Promise<Msgs> {
    sink.length = 0;
    await generateStoryCompletion(XIA, history as never, options);
    return sink[0].messages;
}

const NOVEL_INNER = { minChars: 800, maxChars: 1500, userPerspective: "second" as const, activeProseStyleSchemeId: "style-novel-inner" };

// ── 劇情 ──

test("劇情：角色卡、常駐世界書、加掛的文風書、記憶、使用者人設都在，角色卡只一次", async () => {
    const text = all(await story({ settings: NOVEL_INNER }));
    assert.equal(count(text, XIA_PERSONA), 1);
    assert.equal(count(text, CONST_WORLD), 1);
    assert.ok(text.includes("【文風加掛】"), "加掛的文風書和角色預設一起讀");
    assert.equal(count(text, "<personaDescription>"), 1);
    assert.ok(text.includes("【近期要記得】") && text.includes("<memoryLongTerm>"));
    assert.ok(!/\{\{[^}]*\}\}/.test(text));
});

test("劇情：只寫關係與「一起寫的故事、不是真的」，不帶「不能實際見面」；私聊線下照舊", async () => {
    const text = all(await story({ settings: NOVEL_INNER }));
    assert.ok(!text.includes("不能實際見面"), "劇情裡可以見面");
    assert.ok(!text.includes("你們能不能見面："));
    assert.equal(count(text, "你和小美的關係：曖昧"), 1, "關係照帶");
    assert.equal(count(text, "這是你們一起寫的故事，不是真的發生過的事"), 1, "標明不是真的");
    const { buildOfflineRelationLines } = await import("../../lib/real-world/relationship");
    assert.ok(buildOfflineRelationLines(XIA, "小美").some(l => l.includes("不能實際見面")), "私聊線下仍帶能不能見面");
});

test("劇情：她這一則寫到的關鍵字會打到世界書（以前只看時間線裡的摘要和私聊，看不到她剛寫的）", async () => {
    const text = all(await story({ settings: NOVEL_INNER }));
    assert.ok(text.includes("【醫務室】"), "「医院」寫在最新一則劇情裡");
});

test("劇情：多人劇情的名單不再整份重貼主角色的角色卡", async () => {
    const msgs = await story({ settings: NOVEL_INNER, participantIds: [XIA, "c_0"] });
    const text = all(msgs);
    assert.equal(count(text, XIA_PERSONA), 1, "13,000 字角色卡只在開頭一次");
    const roster = textOf(msgs.find(m => textOf(m).startsWith("# 多人見面劇情"))!);
    assert.ok(roster.includes("夏以晝：角色卡見上方") && roster.includes("【角色】沈星回"), "其他角色照樣帶自己的設定");
});

test("劇情：只有最新一輪的狀態列留在紀錄裡，較早的（過時的地點）拿掉；摘要與正文不動", async () => {
    const text = all(await story({ settings: NOVEL_INNER }));
    assert.equal(count(text, "<story_status>地點："), 1);
    assert.ok(text.includes("地點：艦橋第19區") && !text.includes("地點：艦橋第18區"));
    assert.ok(text.includes("第0輪摘要") && text.includes("夏以晝回應第0件事"));
    assert.deepEqual(keepLatestStoryStatus([{ role: "user", content: "<story_status>x</story_status>" }]), [{ role: "user", content: "<story_status>x</story_status>" }], "使用者寫的不動");
});

test("劇情：稱呼只講一次（在最後的寫法提醒），不和設定段重複", async () => {
    const text = all(await story({ settings: NOVEL_INNER }));
    assert.equal(count(text, "第二人稱"), 1);
    assert.ok(text.includes("一律寫「妳」"));
    assert.ok(text.includes("正文長度以 800—1500 字為目標"));
});

test("劇情：「小說・動作」只是內心寫得少，*心聲* 照列；文風寫明不用 *心聲* 才不列", async () => {
    const action = all(await story({ settings: { ...NOVEL_INNER, activeProseStyleSchemeId: "style-novel-action" } }));
    assert.ok(action.includes("側重看得見的") && action.includes("*心聲*：包裹角色") && !action.includes("不用 *心聲*"));
    const inner = all(await story({ settings: NOVEL_INNER }));
    assert.ok(inner.includes("*心聲*：包裹角色"));
    assert.ok(!storyVoiceFormatPrompt(false).includes("*心聲*"));
});

test("劇情：獨立分線很長時也照短期預算從最舊截，最新一則一定在（以前整段照送）", async () => {
    const msgs = await story({ settings: NOVEL_INNER, storyMemory: { independent: true } }, storyHistory(200, "我推開門", 400));
    const text = all(msgs);
    assert.ok(!text.includes("我做了第0件事"), "最舊的被截掉");
    assert.ok(text.includes("我推開門"));
    assert.ok(text.includes(XIA_PERSONA), "角色卡不受預算影響");
    assert.ok(text.length < 140_000, `總長 ${text.length}`);
    const huge = [{ content: "長".repeat(80_000) }];
    assert.equal(trimStoryHistoryToBudget(huge, 24_000).length, 1, "一則就超過預算也留下");
});

test("劇情：一般主線的最新一則永遠在最後的聊天紀錄裡", async () => {
    const msgs = await story({ settings: NOVEL_INNER }, storyHistory(200, "我推開門", 400));
    const turns = msgs.filter(m => m.role === "user" || m.role === "assistant");
    assert.ok(textOf(turns[turns.length - 1]).includes("我推開門"));
});

test("劇情：除錯面板的提示詞預覽照這個分頁的劇情設定組（以前少了字數、文風、狀態列、多人）", async () => {
    const { createOrGetStorySession, updateStorySession } = await import("../../lib/story-storage");
    const { previewStoryPromptPayload } = await import("../../lib/story-engine");
    const branch = createOrGetStorySession(XIA, { ownerType: "group", ownerId: "grp_preview", participantIds: [XIA, "c_0"] });
    updateStorySession(branch.id, { settings: { ...NOVEL_INNER, minChars: 600, maxChars: 900 } });
    const history = storyHistory(3, "我走過去").map(m => ({ ...m, sessionId: branch.id }));
    const text = all((await previewStoryPromptPayload(XIA, history as never)).messages);
    assert.ok(text.includes("正文長度以 600—900 字為目標"));
    assert.ok(text.includes("正文文風方案【小說・內心】"));
    assert.ok(text.includes("# 多人見面劇情"));
});

// ── 共創 ──

async function cocreate(messages: Array<[string, string]>, mode: "write" | "discuss" = "write"): Promise<Msgs> {
    const { createDefaultCoCreateSession, createCoCreateMessage } = await import("../../lib/cocreate-storage");
    const session = createDefaultCoCreateSession(XIA);
    session.messages = messages.map(([role, content]) => createCoCreateMessage(role as never, mode, content));
    sink.length = 0;
    await generateCoCreateReply(session, mode);
    return sink[0].messages;
}

test("共創：角色卡、世界書、記憶、使用者人設都在，最新一則在紀錄最後", async () => {
    const msgs = await cocreate([["user", "我們寫一個太空歌劇"], ["assistant", "好，先定主角。"], ["user", "寫第一章開頭"]]);
    const text = all(msgs);
    assert.equal(count(text, XIA_PERSONA), 1);
    assert.equal(count(text, CONST_WORLD), 1);
    assert.equal(count(text, "<personaDescription>"), 1);
    assert.ok(text.includes("<memoryCore>"));
    assert.ok(text.includes("<cocreate_write_instruction>"));
    const turns = msgs.filter(m => m.role === "user" || m.role === "assistant");
    assert.ok(textOf(turns[turns.length - 1]).includes("寫第一章開頭"));
    assert.ok(!/\{\{[^}]*\}\}/.test(text));
});

test("共創：討論很長時從最舊截，最新一則不被截掉", async () => {
    const long: Array<[string, string]> = [];
    for (let i = 0; i < 200; i++) long.push([i % 2 ? "assistant" : "user", `第${i}則討論：${"這段情節要怎麼收".repeat(60)}`]);
    long.push(["user", "那就這樣寫"]);
    const msgs = await cocreate(long, "discuss");
    const text = all(msgs);
    assert.ok(text.includes("那就這樣寫"));
    assert.ok(!text.includes("第0則討論"), "最舊的被截掉");
});

test("共創：整理對話記憶的提示詞沒有沒展開的 {{自己}}，寫的是搭檔角色的名字", async () => {
    const { createDefaultCoCreateSession, createCoCreateMessage } = await import("../../lib/cocreate-storage");
    const { generateCoCreateSessionMemory } = await import("../../lib/cocreate-engine");
    const session = createDefaultCoCreateSession(XIA);
    session.messages = [createCoCreateMessage("user", "discuss", "主角要有一個秘密"), createCoCreateMessage("assistant", "discuss", "那就讓她是逃兵。")];
    sink.length = 0;
    await generateCoCreateSessionMemory(session);
    const text = all(sink[0].messages);
    assert.ok(!/\{\{[^}]*\}\}/.test(text), "沒有沒展開的巨集");
    assert.ok(text.includes(`和${USER_NAME}一起創作的夏以晝`));
});

// ── 夢境劇場 ──

test("夢境劇場：用她的名字與人設、寫出關係；角色卡與世界書（小屋綁定）都在", async () => {
    sink.length = 0;
    await generateDream(XIA).catch(() => undefined); // 假模型回的不是夢的格式，解析會失敗；只看送出去的
    const text = all(sink[0].messages);
    assert.ok(text.includes(`現在${USER_NAME}偷偷看到`), "不再寫「使用者」");
    assert.ok(!text.includes("使用者偷偷"));
    assert.ok(text.includes(`【${USER_NAME}的資料】`) && text.includes("怕打雷，愛吃拉麵"));
    assert.ok(text.includes(`你和${USER_NAME}的關係：曖昧；隔著平行世界的遠距離。`));
    assert.ok(!text.includes("照這個關係互動"), "夢不是互動場景");
    assert.equal(count(text, XIA_PERSONA), 1);
    assert.ok(text.includes(CONST_WORLD));
});
