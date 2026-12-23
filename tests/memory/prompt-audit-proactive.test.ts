// 提示詞盤點（第四輪）：角色「先開口」的路徑——冷場重連、固定時間主動訊息、他自己約好的稍後聯絡、經期關心、追問，
// 以及睡醒／忙完後回她的延後回覆。同一套假資料（夏以晝：作息 01:00–07:30 睡、09:00–18:00 艦橋值勤，台北時區），
// 跑真正的組裝入口，檢查他拿到的東西、此刻的作息狀態、本地與雲端兜底兩條路的差異。結果見 docs/prompt-audit.md。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import "./helpers/fake-idb";
import {
    CONST_TIMELINE, CONST_WORLD, HOUR, MIN, XIA, XIA_PERSONA,
    herHistory, installFakeNetwork, setupHer, textOf, type Captured,
} from "./helpers/her-setup";

type Msgs = LLMMessage[];
// 台北 2026-12-23 02:30（他在睡）與 2026-12-22 21:30（下班後空閒）
const NIGHT = Date.parse("2026-12-22T18:30:00Z");
const EVENING = Date.parse("2026-12-22T13:30:00Z");
let env: Awaited<ReturnType<typeof setupHer>>;
const sink: Captured[] = [];

before(async () => {
    installFakeNetwork(sink);
    env = await setupHer(EVENING);
});

const all = (msgs: Msgs) => msgs.map(textOf).join("\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const indexOf = (msgs: Msgs, needle: string) => msgs.findIndex(m => textOf(m).includes(needle));
const nowBlock = (msgs: Msgs) => textOf(msgs[indexOf(msgs, "### 此刻\n")] ?? { role: "system", content: "" });

/** 她 5 小時前說「去圖書館讀書」，他回了一句，之後沒人再說話 */
function quietHistory(now: number) {
    const h = herHistory(env.priv.id, now).slice(0, -2);
    h.push({ id: "u_last", sessionId: env.priv.id, role: "user", content: "我去圖書館讀書了，晚點聊", status: "sent", createdAt: new Date(now - 5 * HOUR).toISOString() });
    h.push({ id: "a_last", sessionId: env.priv.id, role: "assistant", content: "去吧，讀完跟我說。", status: "sent", createdAt: new Date(now - 5 * HOUR + MIN).toISOString() });
    return h;
}

const PATHS = {
    冷場重連: { appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300, tag: "<idle_reconnect_instruction>" },
    固定時間: { appTags: ["chat", "text", "user_timed_wake"], timedWakeElapsedMinutes: 300, tag: "<proactive_wake_instruction>" },
    稍後聯絡: { appTags: ["chat", "text", "timed_wake"], timedWakeElapsedMinutes: 60, timedWakeIntent: "問她讀書讀得怎樣", tag: "<timed_wake_instruction>" },
    經期關心: { appTags: ["chat", "text", "period_care"], periodCareContext: "小美已記錄經期從2026-12-22開始，現在可能處於第1天。", tag: "<period_care_instruction>" },
} as const;

async function proactive(name: keyof typeof PATHS, now: number, extra: Record<string, unknown> = {}): Promise<Msgs> {
    const { tag: _tag, ...options } = PATHS[name];
    return (await buildChatPromptMessages(env.priv as never, quietHistory(now) as never, { ...options, now, ...extra } as never)).llmMessages;
}

// ── 每條主動路徑都拿到完整的他 ──

test("主動路徑：角色卡、常駐世界書、核心記憶、便利貼（貼在最新訊息旁）、最近聊天、此刻都在，各一次", async (t) => {
    for (const name of Object.keys(PATHS) as Array<keyof typeof PATHS>) {
        const msgs = await proactive(name, EVENING);
        const text = all(msgs);
        assert.equal(count(text, XIA_PERSONA), 1, `${name}：角色卡一次`);
        assert.equal(count(text, CONST_WORLD), 1, `${name}：常駐世界書`);
        assert.equal(count(text, CONST_TIMELINE), 1, `${name}：常駐深度 4`);
        assert.ok(text.includes("【核心】小美怕打雷"), `${name}：核心記憶`);
        assert.equal(count(text, "小美下週三期末考"), 1, `${name}：便利貼一次`);
        const lastTurn = msgs.map(m => m.role === "assistant" || (m.role === "user" && textOf(m).includes("圖書館"))).lastIndexOf(true);
        assert.ok(indexOf(msgs, "### 便利貼") > lastTurn, `${name}：便利貼在聊天紀錄之後`);
        assert.ok(text.includes("我去圖書館讀書了，晚點聊"), `${name}：她最後說的話在紀錄裡`);
        assert.equal(count(text, PATHS[name].tag), 1, `${name}：主動指示一次`);
        assert.ok(indexOf(msgs, PATHS[name].tag) > lastTurn, `${name}：主動指示在聊天紀錄之後`);
        assert.ok(nowBlock(msgs).includes("晚上 21:30"), `${name}：此刻寫的是台北時間`);
        assert.ok(!/\{\{[^}]*\}\}/.test(text), `${name}：沒有沒展開的巨集`);
    }
    const idle = await proactive("冷場重連", EVENING);
    t.diagnostic(idle.slice(-10).map((m, i) => `#${idle.length - 10 + i} ${m.role} ${textOf(m).slice(0, 30).replace(/\n/g, " ")}`).join(" | "));
});

test("冷場重連、固定時間：寫出她多久沒說話；開口要有具體由頭，不是空泛的「在幹嘛」「想你了」", async () => {
    for (const name of ["冷場重連", "固定時間"] as const) {
        const text = all(await proactive(name, EVENING));
        assert.ok(text.includes("上一條訊息已經是約 300 分鐘前"), name);
        assert.ok(text.includes("具體的由頭"), `${name}：主動開口規則有新那句`);
        assert.ok(text.includes("不要只丟一句空泛的「在幹嘛」「想你了」"), name);
    }
});

test("舊版出廠的主動開口原文會換成新版，已經是新版的不會疊兩次", async () => {
    const { adaptFactoryTone, PREV_PROACTIVE_OPEN_RULE, PROACTIVE_OPEN_RULE, LEGACY_PROACTIVE_OPEN_RULE } = await import("../../lib/chat-alive");
    assert.equal(adaptFactoryTone(`a\n${PREV_PROACTIVE_OPEN_RULE}\nb`), `a\n${PROACTIVE_OPEN_RULE}\nb`);
    assert.equal(adaptFactoryTone(`a\n${LEGACY_PROACTIVE_OPEN_RULE}\nb`), `a\n${PROACTIVE_OPEN_RULE}\nb`);
    assert.equal(adaptFactoryTone(PROACTIVE_OPEN_RULE), PROACTIVE_OPEN_RULE);
    assert.equal(adaptFactoryTone("她自己改過的主動訊息說明"), "她自己改過的主動訊息說明");
});

test("主動訊息的開口由頭：她最後說要去做的事、隔了幾小時（要 chat-engine 接上，函式先備好）", async () => {
    const { buildProactiveFollowUpLine } = await import("../../lib/chat-alive");
    const h = quietHistory(EVENING);
    assert.equal(buildProactiveFollowUpLine(h as never, "小美", EVENING), "小美最後說過「我去圖書館讀書了，晚點聊」（約 5 小時前），之後還沒下文；如果那件事應該有結果了，主動找小美時可以從這裡開口（看人設和情境，不一定要問）。");
    assert.equal(buildProactiveFollowUpLine(h as never, "小美", EVENING - 3 * HOUR), "", "隔不到 3 小時");
    assert.equal(buildProactiveFollowUpLine([...h, { role: "user", content: "我回來了", createdAt: new Date(EVENING).toISOString() }] as never, "小美", EVENING), "", "她剛傳訊息時交給回覆版");
    assert.equal(buildProactiveFollowUpLine(h as never, "小美", EVENING, "【近期要記得】小美晚點要讀書"), "", "便利貼已記著");
});

// ── 作息：沒有新訊息時不能寫「被訊息吵醒」 ──

test("他在睡覺時的主動訊息（App 開著或雲端兜底）：此刻寫照作息本來在睡、沒有人吵醒他", async () => {
    for (const name of Object.keys(PATHS) as Array<keyof typeof PATHS>) {
        const block = nowBlock(await proactive(name, NIGHT));
        assert.ok(block.includes("凌晨 02:30"), name);
        assert.ok(!block.includes("被訊息吵醒"), `${name}：沒有新訊息，不是被吵醒`);
        assert.ok(block.includes("照作息你這時本來在睡覺（平常睡到約 07:30）；沒有人吵醒你"), name);
    }
    // 追問：尾端是系統的沉默提示，同樣不是被吵醒
    const history = [...quietHistory(NIGHT), { id: "_silence", sessionId: env.priv.id, role: "system", content: "[對方沒有回覆你的訊息，距上次回覆已過約120秒]", status: "sent", createdAt: new Date(NIGHT).toISOString() }];
    const fu = (await buildChatPromptMessages(env.priv as never, history as never, { appTags: ["chat", "text", "followup"], followUpCount: 1, followUpDelay: 120, now: NIGHT } as never)).llmMessages;
    assert.ok(!nowBlock(fu).includes("被訊息吵醒"));
});

test("她剛傳訊息、他在睡時照舊寫「被訊息吵醒」（回覆路徑不變）", async () => {
    const history = [...quietHistory(NIGHT), { id: "u_now", sessionId: env.priv.id, role: "user", content: "睡不著", status: "sent", createdAt: new Date(NIGHT - MIN).toISOString() }];
    const msgs = (await buildChatPromptMessages(env.priv as never, history as never, { appTags: ["chat", "text"], now: NIGHT } as never)).llmMessages;
    assert.ok(nowBlock(msgs).includes("狀態：被訊息吵醒（本來在睡覺，原本睡到約 07:30）"));
});

test("作息狀態的三種情境：回覆、主動、旁觀（此刻面板）", async () => {
    const { buildRoutineNowLines, loadCharRoutine, resolveRoutineNowMode } = await import("../../lib/char-routine");
    const routine = loadCharRoutine(XIA)!;
    const at = (iso: string) => new Date(iso);
    const night = at("2026-12-22T18:30:00Z");
    const duty = at("2026-12-22T04:00:00Z"); // 台北 12:00
    const fresh = [{ id: "u", sessionId: "s", role: "user", content: "在嗎", status: "sent", createdAt: new Date(night.getTime() - 5 * MIN).toISOString() }];
    const old = [{ id: "u", sessionId: "s", role: "user", content: "晚安", status: "sent", createdAt: new Date(night.getTime() - 3 * HOUR).toISOString() }];
    assert.equal(resolveRoutineNowMode(fresh as never, night), "reply");
    assert.equal(resolveRoutineNowMode(old as never, night), "proactive", "她三小時前說的晚安不算剛傳來");
    assert.equal(resolveRoutineNowMode([] as never, night), "proactive");
    const state = (lines: string[]) => lines.find(l => l.startsWith("狀態："));
    assert.equal(state(buildRoutineNowLines(routine, [] as never, night, "Asia/Taipei", null, "observe")), "狀態：正在睡覺（平常睡到約 07:30）");
    assert.equal(state(buildRoutineNowLines(routine, [] as never, duty, "Asia/Taipei", null, "observe")), "狀態：正在忙（艦橋值勤，到約 18:00）");
    assert.equal(state(buildRoutineNowLines(routine, [] as never, duty, "Asia/Taipei", null)), "狀態：正在忙（艦橋值勤，到約 18:00），抽空看手機");
});

// ── 什麼時候發：他在睡覺或繁忙行程時不主動找人 ──

test("主動訊息挑時間：凌晨 02:30 他在睡，往後挪到他醒著（約 07:30）；值勤中能抽空看手機，不擋", async () => {
    const { characterRestingAt, nextAwakeAt } = await import("../../lib/proactive-timing");
    assert.equal(characterRestingAt(XIA, NIGHT), true);
    assert.equal(characterRestingAt(XIA, EVENING), false);
    assert.equal(characterRestingAt(XIA, Date.parse("2026-12-22T04:00:00Z")), false, "值勤（忙碌、能看手機）不算");
    const wake = nextAwakeAt(XIA, NIGHT);
    assert.equal(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(wake)), "07:30");
    assert.equal(nextAwakeAt(XIA, EVENING), EVENING, "醒著就照原時間");
    assert.equal(nextAwakeAt("c_0", NIGHT), NIGHT, "沒設作息的角色不挪");
});

test("主動約出門：挑日子時看得到他自己的日程和她的便利貼（不會約在她考試那天）", async () => {
    const { inviteContextLines } = await import("../../lib/float-invites");
    const text = (await inviteContextLines(XIA, new Date(EVENING), "小美")).join("\n");
    assert.ok(text.includes("艦隊會議"), "他的日程");
    assert.ok(text.includes("小美下週三期末考"), "她的便利貼");
});

// ── 延後回覆：睡醒後在背景回，不必等她點進聊天室 ──

test("延後回覆到點：聊天室沒開時在背景回覆，並帶「剛睡醒」狀態；聊天室開著時交給提示條", async () => {
    const storage = await import("../../lib/chat-storage");
    const { kvSet } = await import("../../lib/kv-db");
    const { REPLY_HOLD_KEY, getReplyHold, getWakeStatusLine } = await import("../../lib/reply-hold");
    const { pollReplyHoldWakes } = await import("../../lib/follow-up-service");
    const now = Date.parse("2026-12-22T23:31:00Z"); // 台北 07:31，剛睡醒
    const sentAt = new Date(Date.parse("2026-12-22T18:40:00Z")).toISOString();
    storage.pushChatMessage({ sessionId: env.priv.id, role: "user", content: "你睡了嗎", createdAt: sentAt } as never);
    const hold = { kind: "sleep", untilMs: now - MIN, sinceMs: Date.parse(sentAt) };

    kvSet(REPLY_HOLD_KEY, JSON.stringify({ [env.priv.id]: hold }));
    storage.setActiveChatSessionId(env.priv.id);
    assert.deepEqual(pollReplyHoldWakes(now, true), [], "聊天室開著：不在背景重複回");
    assert.ok(getReplyHold(env.priv.id), "標記留給提示條處理");

    storage.setActiveChatSessionId(null);
    const before = sink.length;
    assert.deepEqual(pollReplyHoldWakes(now, true), [env.priv.id]);
    assert.equal(getReplyHold(env.priv.id), null, "標記清掉，不會再回第二次");
    assert.match(getWakeStatusLine(env.priv.id, "Asia/Taipei", new Date(now)) ?? "", /你剛睡醒，才看到她從 02:40 開始傳的訊息/);
    assert.deepEqual(pollReplyHoldWakes(now, true), [], "同一則不再觸發");
    // 背景回覆真的送出一次請求
    for (let i = 0; i < 50 && sink.length === before; i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(sink.length > before, "有送出回覆請求");
});

// ── 本地與雲端兜底 ──

test("雲端兜底（先組好、到點才送）：和本地只差登記過的幾項（天氣、定位、一起聽這類此刻才成立的資訊不帶）", async () => {
    const future = Date.now() + 3 * HOUR;
    const local = await proactive("冷場重連", future - 3 * HOUR + 1);
    const cloud = await proactive("冷場重連", future, { noLiveLocation: true });
    const heads = (msgs: Msgs) => msgs.filter(m => m.role === "system").map(m => textOf(m).split("\n")[0].slice(0, 12));
    const cloudHeads = new Set(heads(cloud));
    const missing = heads(local).filter(h => !cloudHeads.has(h));
    assert.deepEqual(missing, [], `雲端少了：${missing.join("、")}`);
    const c = all(cloud);
    assert.ok(!c.includes("現在的定位"), "雲端不帶定位");
    assert.ok(!c.includes("小雨 18°C"), "雲端不帶天氣（到點時已經不準）");
    assert.ok(c.includes("### 便利貼") && c.includes("### 此刻") && c.includes("<idle_reconnect_instruction>"));
});

// 防胡言亂語（API 設定預設開）會在最後補一則「這是使用者點『生成』的續寫，只回一句、不要開新話題、不要引用系統訊息」，
// 緊貼生成、跟主動指示正面打架。要改 lib/chat-engine.ts（不在這一輪的範圍），先記成待辦。
test("主動路徑最後不該接「點生成續寫」的防胡言亂語提示", { todo: "要改 lib/chat-engine.ts 的 appendEmptyGenerateGuardMessage" }, async () => {
    for (const name of Object.keys(PATHS) as Array<keyof typeof PATHS>) {
        const msgs = await proactive(name, EVENING);
        assert.ok(!textOf(msgs[msgs.length - 1]).includes("點選“生成”的續寫請求"), name);
    }
});
