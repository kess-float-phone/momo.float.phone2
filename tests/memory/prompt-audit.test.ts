// 提示詞盤點：照她的使用形狀（夏以晝約 13,000 字角色卡、跨世界不能見面、約 20 條世界書、記憶與事件盒、
// 現實世界、作息、目標、約 300 則私聊）跑真正的組裝入口，檢查每一段在不在、完不完整、有沒有重複或互相矛盾、放在哪。
// 結果摘要見 docs/prompt-audit.md。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { buildOpenerHint } from "../../lib/chat-rhythm";
import { buildFollowUpLine } from "../../lib/chat-alive";
import { retrieveCoreMemoriesForPrompt } from "../../lib/memory-service";
import { loadMemoryConfig } from "../../lib/memory-storage";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
// 要在 lib 之後：Dexie 不會拿到這個假的 IndexedDB，只有記憶庫用
import "./helpers/fake-idb";
import {
    CONST_TIMELINE, CONST_WORLD, HOUR, MIN, USER_NAME, XIA, XIA_PERSONA,
    herHistory, installFakeNetwork, setupHer, textOf, type Captured,
} from "./helpers/her-setup";

type Msgs = LLMMessage[];
const NOW = Date.now();
let env: Awaited<ReturnType<typeof setupHer>>;

before(async () => {
    const sink: Captured[] = [];
    installFakeNetwork(sink);
    env = await setupHer(NOW);
});

const all = (msgs: Msgs) => msgs.map(textOf).join("\n");
const sys = (msgs: Msgs) => msgs.filter(m => m.role === "system").map(textOf).join("\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const indexOf = (msgs: Msgs, needle: string) => msgs.findIndex(m => textOf(m).includes(needle));
const chatTurns = (msgs: Msgs) => msgs.filter(m => m.role === "user" || m.role === "assistant");

/** 每段在第幾則、幾個字（寫進 docs/prompt-audit.md 的表） */
function sectionTable(msgs: Msgs, marks: Record<string, string>): string {
    return Object.entries(marks).map(([name, needle]) => {
        const i = indexOf(msgs, needle);
        return `${name}: ${i < 0 ? "—" : `#${i}/${msgs.length - 1}（${textOf(msgs[i]).length} 字）`}`;
    }).join("；");
}

async function online(history = herHistory(env.priv.id, NOW)): Promise<Msgs> {
    return (await buildChatPromptMessages(env.priv as never, history as never, { appTags: ["chat", "text"] })).llmMessages;
}

async function offline(style: "inner" | "action"): Promise<Msgs> {
    const { saveChatSessions, loadChatSessions } = await import("../../lib/chat-storage");
    saveChatSessions(loadChatSessions().map(s => s.id === env.priv.id ? { ...s, offlineStyle: style } : s) as never);
    const history = herHistory(env.priv.id, NOW).slice(-20);
    return (await buildChatPromptMessages({ ...env.priv, offlineStyle: style } as never, history as never, { appTags: ["chat", "offline"], excludeOfflineSessionId: env.priv.id })).llmMessages;
}

// ── 私聊線上 ──

test("私聊線上：角色卡、使用者人設、常駐世界書都完整而且只送一次", async (t) => {
    const msgs = await online();
    const text = all(msgs);
    assert.equal(count(text, XIA_PERSONA), 1, "約 13,000 字角色卡一字不少、只一次");
    assert.equal(count(text, CONST_WORLD), 1, "常駐（位置 1）");
    assert.equal(count(text, CONST_TIMELINE), 1, "常駐（位置 4、深度 4）");
    assert.equal(count(text, "<personaDescription>"), 1, "使用者人設一次");
    assert.ok(text.includes("【考試】"), "簡體鍵＋頓號（考试、期末）被繁體聊天打到");
    assert.ok(!text.includes("【停用】") && !text.includes("【星港"), "停用與沒打到的不送");
    assert.ok(!/\{\{[^}]*\}\}/.test(text), "沒有沒展開的巨集");
    t.diagnostic(sectionTable(msgs, {
        角色卡: "<charDescription>", 常駐位置1: "<worldInfoAfter>", 核心記憶: "<memoryCore>", 深度4世界書: "【時間線】",
        想起的記憶: "<memoryLongTerm>", 日程: "<calendarSchedule>", 現實世界: "### 現實世界", 此刻: "### 此刻", 目標: "【你自己的目標】", 回話前提醒: "【回話前的提醒】",
    }));
});

test("私聊線上：記憶（核心、便利貼、想起的、事件盒）都在，想起的放在聊天紀錄後面", async () => {
    const msgs = await online();
    const text = all(msgs);
    for (const s of ["【核心】小美怕打雷", "【核心】小美是夏以晝最在意的人", "小美下週三期末考（要記得問）", "[約定]", "[事件：被主管罵的那一週]", "麻糬"]) {
        assert.ok(text.includes(s), s);
    }
    const lastTurn = msgs.map(m => m.role).lastIndexOf("user");
    assert.ok(indexOf(msgs, "<memoryLongTerm>") > lastTurn, "想起的記憶在最新一則之後（離生成近）");
    const pins = indexOf(msgs, "### 近期要記得（便利貼）");
    assert.ok(pins > lastTurn, "便利貼貼在最新一則之後");
    assert.equal(count(text, "小美下週三期末考（要記得問）"), 1, "便利貼只送一次（開頭的核心記憶不再帶）");
    assert.ok(!text.includes("【近期要記得】"), "開頭不留舊寫法");
    assert.equal(count(text, "【核心】小美怕打雷"), 1);
});

test("私聊線上：約 300 則聊天都在，最新一則在最後；24k 預算沒截到", async () => {
    const msgs = await online();
    const turns = chatTurns(msgs);
    assert.ok(turns.length >= 290, `聊天紀錄 ${turns.length} 則（相鄰同角色會合併）`);
    assert.ok(textOf(turns[turns.length - 1]).includes("我起床了，昨天說的考試好緊張"));
    assert.ok(textOf(turns[0]).includes("（0）"), "最舊那則也在");
});

test("私聊線上：現在幾點只講一次；天氣、定位各一次，所在地不和定位重複", async () => {
    const msgs = await online();
    const s = sys(msgs);
    assert.equal(count(s, `${USER_NAME}那邊現在：`), 1, "此刻段一次");
    assert.equal(count(s, "那邊現在是："), 0, "現實世界段不再另寫一次");
    assert.ok(!/當前系統時間：\d{4}年\d+月\d+日\d/.test(s), "預設只留日期星期");
    assert.equal(count(s, "小雨 18°C"), 1);
    assert.equal(count(s, "現在的定位：在海港市一帶"), 1);
    assert.equal(count(s, `${USER_NAME}所在地：海港市`), 0, "定位已寫同一個城市，不另寫所在地");
});

test("私聊線上：跨世界、關係、不能見面各講一次，不發見面邀請，沒有「剛見完面」", async () => {
    const msgs = await online();
    const s = sys(msgs);
    assert.equal(count(s, "世界觀："), 1, "世界觀一次");
    assert.equal(count(s, "你和小美的關係："), 1, "關係一次");
    assert.equal(count(s, "不能實際見面，只能透過手機相處"), 1, "不能見面一次");
    assert.ok(!s.includes("[邀請見面]"), "不能見面時不附見面邀請卡");
    assert.ok(!s.includes("剛見完面") && !s.includes("你記得剛剛見過面"));
    assert.ok(s.includes("優先於其他通用規則"), "設定優先那句還在");
});

test("私聊線上：作息、日程、目標都在；日曆沒排時不寫「當前日程：無」跟此刻的忙碌打架", async () => {
    const msgs = await online();
    const s = sys(msgs);
    assert.ok(s.includes("艦橋值勤 09:00–18:00"), "作息");
    assert.ok(s.includes("艦隊會議"), "本週日程");
    assert.ok(!s.includes("當前正在進行的日程：無"), "不和此刻的作息狀態矛盾");
    assert.equal(count(s, "【你自己的目標】"), 1);
    assert.ok(!s.includes("首次對話"), "有 300 則聊天時狀態值不說「首次對話」");
});

test("私聊線上：最後幾則的順序（現實世界 → 此刻 → … → 回話前提醒）", async () => {
    const msgs = await online();
    const real = indexOf(msgs, "### 現實世界");
    const now = indexOf(msgs, "### 此刻\n");
    const anchor = indexOf(msgs, "【回話前的提醒】");
    const lastUser = msgs.map(m => m.role).lastIndexOf("user");
    assert.ok(lastUser < real && real < now && now < anchor, `${lastUser} < ${real} < ${now} < ${anchor}`);
    assert.equal(anchor, msgs.length - 1, "提醒緊貼生成");
    assert.ok(textOf(msgs[anchor]).length < 400, "提醒很短");
});

test("私聊線上：聊天紀錄很長超過 24k 時從最舊的截，最新一則與記憶、設定都不受影響", async () => {
    const msgs = await online(herHistory(env.priv.id, NOW, 200));
    const turns = chatTurns(msgs);
    const text = all(msgs);
    assert.ok(turns.length < 290, `截到剩 ${turns.length} 則`);
    assert.ok(!text.includes("（0）"), "最舊的被截掉");
    assert.ok(textOf(turns[turns.length - 1]).includes("我起床了"), "最新一則還在");
    for (const s of [XIA_PERSONA, CONST_WORLD, CONST_TIMELINE, "<memoryLongTerm>", "### 近期要記得（便利貼）"]) assert.ok(text.includes(s));
});

test("私聊線上：對方一則就超過整個短期預算時，那一則照樣送（以前會整段被截掉）", async () => {
    const huge = "我想跟你說一件很長的事。".repeat(4000); // 約 48,000 字，遠超 24k
    const history = [
        ...herHistory(env.priv.id, NOW).slice(0, -1),
        { id: "h_huge", sessionId: env.priv.id, role: "user", content: huge, status: "sent", createdAt: new Date(NOW - MIN).toISOString() },
    ];
    const turns = chatTurns(await online(history));
    assert.ok(turns.length >= 1 && textOf(turns[turns.length - 1]).includes(huge));
});

// ── 私聊線下 ──

for (const style of ["inner", "action"] as const) {
    test(`私聊線下（${style === "inner" ? "內心" : "動作"}）：線下規則在、線上規則不在，時間、關係、見面各一次`, async (t) => {
        const msgs = await offline(style);
        const text = all(msgs);
        const s = sys(msgs);
        assert.equal(count(text, XIA_PERSONA), 1);
        assert.equal(count(text, CONST_WORLD), 1);
        assert.ok(s.includes("<chat_offline_format>") && /整段用第三人稱敘事/.test(s));
        assert.ok(style === "inner" ? s.includes("**寫出內心**") : s.includes("**只寫看得見的**"), "寫法照會話設定");
        assert.ok(!s.includes("<chat_output_format>") && !s.includes("### 此刻\n") && !s.includes("【回話前的提醒】"), "線上的格式、此刻、提醒不進線下");
        assert.equal(count(s, "當前系統時間："), 1, "時間一次");
        assert.equal(count(s, "那邊現在是："), 0, "同一個時區不再寫第二次");
        assert.equal(count(s, "你和小美的關係："), 1, "關係一次");
        assert.equal(count(s, "不能實際見面，只能透過手機相處"), 1, "不能見面一次");
        assert.ok(s.includes("**設定優先**"), "跨世界時寫成想像或隔著手機");
        assert.ok(textOf(msgs[msgs.length - 1]).startsWith("### 這一輪的寫法（線下）"), "每輪提醒貼在最後");
        assert.ok(!s.includes("首次對話"));
        assert.ok(!/\{\{[^}]*\}\}/.test(text));
        t.diagnostic(sectionTable(msgs, { 線下格式: "<chat_offline_format>", 現實世界: "### 現實世界", 這一輪的寫法: "### 這一輪的寫法" }));
    });
}

// ── 群聊 ──

test("群聊：每位成員的角色卡與記憶只在自己的區塊，常駐世界書一次，有聊天紀錄時不說首次對話", async (t) => {
    const history = herHistory(env.group.id, NOW).slice(-40).map((m, i) => ({
        ...m, ...(m.role === "assistant" ? { senderId: i % 4 ? XIA : "c_0", senderName: i % 4 ? "夏以晝" : "沈星回" } : {}),
    }));
    const msgs = (await previewGroupPromptPayload(env.group as never, history as never)).messages;
    const text = all(msgs);
    assert.equal(count(text, XIA_PERSONA), 1);
    assert.equal(count(text, CONST_WORLD), 1);
    assert.equal(count(text, CONST_TIMELINE), 1);
    const xiaBlock = text.slice(text.indexOf('<member name="夏以晝">'), text.indexOf("</member>", text.indexOf('<member name="夏以晝">')));
    assert.ok(xiaBlock.includes("【核心】小美怕打雷"), "核心記憶在他自己的區塊");
    const otherBlock = text.slice(text.indexOf('<member name="沈星回">'), text.indexOf("</member>", text.indexOf('<member name="沈星回">')));
    assert.ok(!otherBlock.includes("【核心】"), "別人的區塊看不到");
    assert.ok(!xiaBlock.includes("【近期要記得】"), "便利貼不留在開頭的成員區塊");
    const lastTurn = msgs.map(m => m.role).lastIndexOf("user");
    const nowAt = indexOf(msgs, "### 此刻（群組）");
    assert.ok(nowAt > lastTurn, "群聊有此刻，貼在最新一則之後");
    const nowText = textOf(msgs[nowAt]);
    assert.ok(nowText.includes("夏以晝：") && nowText.includes("近期要記得：小美下週三期末考"), nowText);
    assert.ok(nowText.includes(`${USER_NAME}那邊現在：`));
    assert.ok(!text.includes("首次對話"));
    assert.ok(text.includes("隔著平行世界的遠距離"), "成員關係");
    assert.ok(!/\{\{[^}]*\}\}/.test(text));
    t.diagnostic(sectionTable(msgs, { 成員區塊: '<member name="夏以晝">', 深度4世界書: "【時間線】", 群聊格式: "<group_chat_format>" }));
});

// ── 劇情 ──

test("劇情：角色卡、世界書、記憶都在；每輪提醒在最後；線上聊天格式不進來", async (t) => {
    const at = (m: number) => new Date(NOW - m * MIN).toISOString();
    const history = [
        { id: "s1", sessionId: "st1", role: "user", rawContent: "我們在艦橋見面吧", createdAt: at(10) },
        { id: "s2", sessionId: "st1", role: "assistant", rawContent: "<content>夏以晝轉過身。</content><summary>兩人在艦橋。</summary>", createdAt: at(9) },
        { id: "s3", sessionId: "st1", role: "user", rawContent: "我走過去", createdAt: at(1) },
    ];
    const msgs = (await previewStoryPromptPayload(XIA, history as never)).messages;
    const text = all(msgs);
    assert.equal(count(text, XIA_PERSONA), 1);
    assert.equal(count(text, CONST_WORLD), 1);
    assert.ok(text.includes("<memoryLongTerm>") && text.includes("【近期要記得】"));
    assert.ok(text.includes("<story_output_format>") && !text.includes("<chat_output_format>"));
    assert.equal(count(text, "你們能不能見面："), 1);
    assert.ok(textOf(msgs[msgs.length - 1]).startsWith("### 這一輪的寫法（劇情）"));
    assert.ok(!/\{\{[^}]*\}\}/.test(text));
    t.diagnostic(sectionTable(msgs, { 劇情格式: "<story_output_format>", 想起的記憶: "<memoryLongTerm>", 這一輪的寫法: "### 這一輪的寫法" }));
});

// ── 便利貼與接續 ──

test("便利貼：核心記憶預算很小時也不會被擠掉", async () => {
    const entries = await retrieveCoreMemoriesForPrompt(XIA, { ...loadMemoryConfig(), coreMemoryTokenBudget: 40 });
    assert.ok(entries.some(e => e.content.includes("小美下週三期末考")), entries.map(e => e.content).join(" | "));
});

test("接續：隔了幾小時才回來，提她分開前說要去做的事；她自己先提、或沒隔多久都不帶", () => {
    const at = (h: number) => new Date(NOW - h * HOUR).toISOString();
    const base = [
        { role: "user", content: "明天下午要去面試", createdAt: at(20) },
        { role: "assistant", content: "加油", createdAt: at(19.9) },
    ];
    const line = buildFollowUpLine([...base, { role: "user", content: "我回來了", createdAt: at(0) }] as never, "小美");
    assert.match(line, /明天下午要去面試/);
    assert.equal(buildFollowUpLine([...base, { role: "user", content: "面試好難", createdAt: at(0) }] as never, "小美"), "", "她自己先提");
    assert.equal(buildFollowUpLine([...base, { role: "user", content: "我回來了", createdAt: at(19.5) }] as never, "小美"), "", "隔不到 3 小時");
    assert.equal(buildFollowUpLine([...base, { role: "user", content: "我回來了", createdAt: at(0) }] as never, "小美", "- 小美明天面試"), "", "便利貼已記著");
    assert.equal(buildFollowUpLine([{ role: "user", content: "今天好累", createdAt: at(20) }, { role: "assistant", content: "抱抱", createdAt: at(19.9) }, { role: "user", content: "嗨", createdAt: at(0) }] as never, "小美"), "", "沒提到要做的事");
});

// ── 開頭別一直一樣 ──

test("開頭：他最近 3 輪的第一句都一樣才提醒，有變化、輪數不夠都不帶", () => {
    const turn = (u: string, ...a: string[]) => [{ role: "user", content: u }, ...a.map(content => ({ role: "assistant", content }))];
    const same = [...turn("在嗎", "嗯，在。", "剛下班"), ...turn("吃了嗎", "嗯。吃了"), ...turn("好累", "[好感度:80]嗯…早點睡"), { role: "user", content: "晚安" }];
    assert.match(buildOpenerHint(same), /「嗯」起頭/);
    const varied = [...turn("在嗎", "嗯，在。"), ...turn("吃了嗎", "吃了"), ...turn("好累", "嗯…早點睡"), { role: "user", content: "晚安" }];
    assert.equal(buildOpenerHint(varied), "");
    assert.equal(buildOpenerHint([...turn("在嗎", "嗯"), ...turn("好", "嗯")]), "");
});

test("基準時間：這份盤點用的是真正的現在（作息、天氣快取照現在算）", () => {
    assert.ok(Math.abs(Date.now() - NOW) < 10 * 60 * HOUR);
});
