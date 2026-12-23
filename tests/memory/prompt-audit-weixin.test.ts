// 提示詞盤點（第五輪）：她從微信傳訊息、雲端代回時，角色讀到的要跟小手機私聊一樣。
// 同一套假資料（夏以晝：01:00–07:30 睡、09:00–18:00 艦橋值勤，台北時區；便利貼「下週三期末考」）。
// 照實際路徑跑：小手機同步執行包（buildWeixinCloudPromptContext）→ 雲端助手拿模板加上新的微信訊息重組（assistant-core 的
// buildRuntimePromptMessages），和小手機私聊在同一時刻、同一段聊天的組裝結果逐段比對。結果見 docs/prompt-audit.md。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import "./helpers/fake-idb";
import { HOUR, MIN, USER_NAME, herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

type Msgs = LLMMessage[];
type Msg = Record<string, unknown>;
// 台北 2026-12-22 21:00 同步（小手機最後一次打開）
const SYNC = Date.parse("2026-12-22T13:00:00Z");
let env: Awaited<ReturnType<typeof setupHer>>;
let wx: typeof import("../../lib/weixin-cloud-sync");
let core: { buildRuntimePromptMessages: (...args: unknown[]) => Msgs };
let runtime: { createdAt: string; promptContext: Record<string, unknown> } & Record<string, unknown>;
let baked: Msg[];
const sink: Captured[] = [];

before(async () => {
    installFakeNetwork(sink);
    env = await setupHer(SYNC);
    wx = await import("../../lib/weixin-cloud-sync");
    const corePath: string = "../../tools/weixin-local-assistant/assistant-core.mjs";
    core = await import(corePath);
    // 小手機裡的聊天：三晚的聊天，最後一則是他 6 小時前說「晚安，夢裡見。」
    baked = herHistory(env.priv.id, SYNC).slice(0, -1);
    runtime = await syncRuntime(SYNC);
});

async function syncRuntime(at: number, history: Msg[] = baked) {
    const { loadCharacters } = await import("../../lib/character-storage");
    const settings = await import("../../lib/settings-storage");
    const { loadMemoryConfig } = await import("../../lib/memory-storage");
    const { loadChatAppSettings } = await import("../../lib/chat-storage");
    const character = loadCharacters().find(c => c.id === env.priv.contactId)!;
    const apiConfig = settings.loadApiConfigs()[0];
    const slot = settings.resolveBinding(settings.loadBindingConfig(), character.id, "chat");
    const preset = settings.loadPresets().find(p => p.builtIn) ?? null;
    const worldBooks = settings.loadWorldBooks().filter(w => slot.worldBookIds?.includes(w.id));
    const userIdentity = settings.resolveUserIdentity(character.id, "chat");
    const promptContext = await wx.buildWeixinCloudPromptContext({
        character, session: env.priv as never, messages: history as never, apiConfig, preset, worldBooks, regexes: [],
        userIdentity, memoryConfig: loadMemoryConfig(), chatAppSettings: loadChatAppSettings(), now: new Date(at),
    });
    return {
        createdAt: new Date(at).toISOString(), character, session: env.priv, apiConfig, preset, userIdentity,
        promptContext: promptContext as unknown as Record<string, unknown>,
    };
}

/** 微信雲端訊息（雲端存檔的形狀） */
const wxMsg = (id: string, role: "user" | "assistant", content: string, at: number) => ({
    externalId: id, role, direction: role === "user" ? "inbound" : "outbound", content, receivedAt: new Date(at).toISOString(), createdAt: new Date(at).toISOString(),
});
const asChat = (m: ReturnType<typeof wxMsg>): Msg => ({ id: m.externalId, sessionId: env.priv.id, role: m.role, content: m.content, status: "sent", createdAt: m.createdAt });

/** 雲端回覆這一輪實際送出的提示詞：cloud = 同步後微信上已有的訊息（含這一輪），pending = 這一輪要回的 */
function cloudPrompt(cloud: ReturnType<typeof wxMsg>[], pending: ReturnType<typeof wxMsg>[], nowMs: number, rt = runtime): Msgs {
    return core.buildRuntimePromptMessages(rt, cloud, pending, new Map(), nowMs);
}
async function appPrompt(history: Msg[], nowMs: number): Promise<Msgs> {
    return (await buildChatPromptMessages(env.priv as never, history as never, { now: nowMs, noLiveLocation: true, appTags: ["chat", "text"] } as never)).llmMessages;
}

const all = (msgs: Msgs) => msgs.map(textOf).join("\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
/** 私聊後段：最新一則（她剛傳的）之後、從「私聊備註資訊」那則起（前面是聊天格式，小手機與微信本來就不同：工具、富媒體） */
function tailAfter(msgs: Msgs, latest: string): string[] {
    const texts = msgs.map(textOf);
    let at = -1;
    texts.forEach((t, i) => { if (t.includes(latest)) at = i; });
    assert.ok(at >= 0, `找不到最新一則：${latest}`);
    const start = texts.findIndex((t, i) => i > at && t.startsWith("私聊備註資訊"));
    assert.ok(start > at, "找不到私聊後段");
    return texts.slice(start);
}
const section = (tail: string[], head: string) => tail.find(t => t.startsWith(head)) ?? "";
// 小手機有、雲端照規定不帶的：天氣（到點已不準）、節奏（要比對她這輪打的字，雲端不跑提示詞邏輯）。
// 此刻的鐘點：雲端預先算好每 5 分鐘一格，寫的是這一格的開頭（例如 21:14 寫 21:10），比對時兩邊都取到 5 分鐘。
const WEATHER = /^- .*(天氣|降雨機率|°C|℃|氣溫)/;
const floorClock = (line: string) => line.includes("現在：")
    ? line.replace(/(\d{2}):(\d{2})/g, (_m, h: string, mm: string) => `${h}:${String(Math.floor(Number(mm) / 5) * 5).padStart(2, "0")}`)
    : line;
function comparable(tail: string[]): string[] {
    return tail
        .filter(t => !t.startsWith("### 此刻的節奏"))
        .map(t => t.split("\n").filter(line => !WEATHER.test(line)).map(floorClock).join("\n"));
}

// ── 1. 隔了一陣子她才從微信傳來 ──

test("微信回覆：此刻、便利貼、現實世界、內心、目標、接續、回話前提醒都在，和小手機私聊逐段相同（天氣、節奏除外）", async (t) => {
    const at = SYNC + 30 * MIN; // 21:30，距離他上一則「晚安」約 6.5 小時
    const her = wxMsg("w1", "user", "我回來了，今天好累", at);
    const cloud = cloudPrompt([her], [her], at + 20_000);
    const app = await appPrompt([...baked, asChat(her)], at + 20_000);
    const cloudTail = tailAfter(cloud, "我回來了，今天好累");
    const appTail = tailAfter(app, "我回來了，今天好累");
    t.diagnostic(`小手機後段 ${appTail.length} 則：${appTail.map(s => s.slice(0, 12).replace(/\n/g, " ")).join("｜")}`);
    t.diagnostic(`微信後段 ${cloudTail.length} 則：${cloudTail.map(s => s.slice(0, 12).replace(/\n/g, " ")).join("｜")}`);

    assert.ok(section(cloudTail, "### 此刻").includes("現在：晚上 21:30"), "此刻寫回覆當下的台北時間");
    assert.ok(section(cloudTail, "### 此刻").includes("距離上次聊天隔了約 7 小時") || section(cloudTail, "### 此刻").includes("距離上次聊天隔了約 6 小時"), "此刻寫隔了多久");
    assert.ok(section(cloudTail, "### 此刻").includes("狀態：空閒"), "作息狀態（下班後空閒）");
    assert.ok(section(cloudTail, "### 便利貼").includes("小美下週三期末考"), "便利貼貼在最新訊息旁");
    assert.ok(section(cloudTail, "### 現實世界").includes("曖昧"), "現實世界段（關係）");
    assert.ok(cloudTail.some(s => s.includes("讓艦隊平安回到母港")), "目標");
    assert.ok(cloudTail[cloudTail.length - 1] === section(appTail, appTail[appTail.length - 1].slice(0, 6)), "最後一則是回話前提醒，和小手機一樣");
    assert.deepEqual(comparable(cloudTail), comparable(appTail));
});

test("微信回覆：便利貼不留在開頭的核心記憶，全文只出現一次；開頭只寫日期，不寫同步那一刻的鐘點", async () => {
    const at = SYNC + 30 * MIN;
    const her = wxMsg("w1", "user", "我回來了，今天好累", at);
    const text = all(cloudPrompt([her], [her], at + 20_000));
    assert.equal(count(text, "小美下週三期末考"), 1);
    assert.ok(text.includes("【核心】小美怕打雷"), "核心記憶照舊在開頭");
    assert.ok(!text.includes("當前系統時間"), "不寫「當前系統時間」（同步那一刻的鐘點到回覆時早就過了）");
    assert.ok(text.includes("今天：2026年12月22日") || text.includes("今天：2026-12-22") || /今天：2026.12.22/.test(text), "開頭寫今天日期");
});

// ── 2. 微信上正聊著 ──

test("微信上正聊著：此刻不寫隔了多久、不帶他同步前那一輪的內心；和小手機同一段聊天相同", async () => {
    const a = SYNC + 10 * MIN;
    const w1 = wxMsg("w1", "user", "我回來了", a);
    const r1 = wxMsg("r1", "assistant", "嗯，回來就好。", a + MIN);
    const w2 = wxMsg("w2", "user", "你在幹嘛", a + 4 * MIN);
    const cloud = cloudPrompt([w1, r1, w2], [w2], a + 4 * MIN + 20_000);
    const app = await appPrompt([...baked, asChat(w1), asChat(r1), asChat(w2)], a + 4 * MIN + 20_000);
    const cloudTail = tailAfter(cloud, "你在幹嘛");
    const appTail = tailAfter(app, "你在幹嘛");
    assert.ok(!section(cloudTail, "### 此刻").includes("距離上次聊天"), "正聊著不寫間隔");
    assert.ok(section(cloudTail, "### 此刻").includes("晚上 21:1"), "時間是回覆當下");
    assert.deepEqual(comparable(cloudTail), comparable(appTail));
});

// ── 3. 半夜、跨過午夜 ──

test("半夜從微信傳來：照作息是被訊息吵醒、平常睡到 07:30；跨過午夜後開頭日期換成當天", async () => {
    const at = SYNC + 5.5 * HOUR; // 02:30
    const her = wxMsg("w1", "user", "睡不著", at);
    const cloud = cloudPrompt([her], [her], at + 30_000);
    const app = await appPrompt([...baked, asChat(her)], at + 30_000);
    const now = section(tailAfter(cloud, "睡不著"), "### 此刻");
    assert.ok(now.includes("凌晨 02:30"), now);
    assert.ok(now.includes("被訊息吵醒") && now.includes("07:30"), now);
    const text = all(cloud);
    assert.ok(/今天：2026.12.23/.test(text) && !/今天：2026.12.22/.test(text), "日期換成 12/23");
    assert.deepEqual(comparable(tailAfter(cloud, "睡不著")), comparable(tailAfter(app, "睡不著")));
    // 前段日期行也和小手機一樣
    const dateLine = (msgs: Msgs) => (all(msgs).match(/今天：[^\n]*/) ?? [""])[0];
    assert.equal(dateLine(cloud), dateLine(app));
});

// ── 4. 範圍與相容 ──

test("同步超過 48 小時後的回覆：沒有此刻（不亂寫舊時間），固定段落照帶", () => {
    const at = SYNC + 50 * HOUR;
    const her = wxMsg("w1", "user", "在嗎", at);
    const tail = tailAfter(cloudPrompt([her], [her], at), "在嗎");
    assert.equal(section(tail, "### 此刻"), "");
    assert.ok(section(tail, "### 便利貼"));
    assert.ok(section(tail, "### 現實世界"));
});

test("舊助手（不認 nowSlots / tailAnchors）：照舊送模板，固定段落都在、不會看到佔位字", async () => {
    const template = (runtime.promptContext.promptTemplate as { beforeMessages: Msgs; afterMessages: Msgs });
    const text = [...template.beforeMessages, ...template.afterMessages].map(textOf).join("\n");
    assert.ok(!text.includes("__AI_PHONE_WX_TAIL_"), "沒有佔位字");
    assert.ok(text.includes("### 便利貼") && text.includes("### 現實世界"));
    // 沒有後段的舊執行包，新助手原樣照送
    const legacy = { ...runtime, promptContext: { ...runtime.promptContext, privateChatTail: undefined } };
    const her = wxMsg("w1", "user", "在嗎", SYNC + HOUR);
    assert.deepEqual(cloudPrompt([her], [her], SYNC + HOUR, legacy as never).length, cloudPrompt([her], [her], SYNC + 50 * HOUR).length);
});

test("執行包大小與同步耗時：預先算好的時段不讓執行包暴增", async (t) => {
    const started = Date.now();
    await syncRuntime(SYNC);
    const ms = Date.now() - started;
    const tail = runtime.promptContext.privateChatTail as { nowSlots: { lines: string[]; texts: number[][] } };
    const bytes = Buffer.byteLength(JSON.stringify(tail));
    t.diagnostic(`私聊後段 ${Math.round(bytes / 1024)} KB（行 ${tail.nowSlots.lines.length}、段 ${tail.nowSlots.texts.length}），同步組裝 ${ms} ms`);
    assert.ok(bytes < 200 * 1024, `私聊後段 ${bytes} bytes`);
    assert.ok(ms < 20_000, `同步組裝 ${ms} ms`);
});

test("沒有沒展開的巨集、沒有給小手機的見面邀請卡（微信看不到卡片）", () => {
    const her = wxMsg("w1", "user", "我回來了", SYNC + 30 * MIN);
    const text = all(cloudPrompt([her], [her], SYNC + 31 * MIN));
    assert.ok(!/\{\{[^}]*\}\}/.test(text));
    assert.ok(!text.includes("[邀請見面]"));
    assert.ok(text.includes(USER_NAME));
});

// ── 5. 接續上次、上一輪內心、日程跟著時間換 ──

test("她說要去圖書館、隔了幾小時才從微信回來：接續提示和上一輪內心都在，和小手機一樣；正聊著時不帶舊內心", async () => {
    const quiet = [...baked];
    quiet.push({ id: "u_lib", sessionId: env.priv.id, role: "user", content: "我去圖書館讀書了，晚點聊", status: "sent", createdAt: new Date(SYNC - 10 * MIN).toISOString() });
    quiet.push({ id: "a_lib", sessionId: env.priv.id, role: "assistant", content: "去吧，讀完跟我說。", innerMonologue: "她去讀書了，希望她別太累", status: "sent", createdAt: new Date(SYNC - 9 * MIN).toISOString() });
    const rt = await syncRuntime(SYNC, quiet);
    const at = SYNC + 4 * HOUR; // 01:00
    const her = wxMsg("w1", "user", "我到家了", at);
    const cloudTail = tailAfter(cloudPrompt([her], [her], at + 20_000, rt as never), "我到家了");
    const appTail = tailAfter(await appPrompt([...quiet, asChat(her)], at + 20_000), "我到家了");
    assert.ok(cloudTail.some(t => t.includes("上次分開前小美說過「我去圖書館讀書了，晚點聊」")), "接續提示");
    assert.ok(cloudTail.some(t => t.includes("她去讀書了，希望她別太累")), "上一輪內心");
    assert.deepEqual(comparable(cloudTail), comparable(appTail));

    // 微信上已經一來一往過：上一輪內心是微信那一輪的（沒有），不能再帶同步前那一輪的
    const r1 = wxMsg("r1", "assistant", "到家就好。", at + MIN);
    const w2 = wxMsg("w2", "user", "嗯嗯", at + 3 * MIN);
    const ongoing = tailAfter(cloudPrompt([her, r1, w2], [w2], at + 3 * MIN + 20_000, rt as never), "嗯嗯");
    assert.ok(!ongoing.some(t => t.includes("她去讀書了，希望她別太累")), "不帶舊內心");
    assert.ok(!ongoing.some(t => t.includes("上次分開前")), "正聊著不再接續");
    const appOngoing = tailAfter(await appPrompt([...quiet, asChat(her), asChat(r1), asChat(w2)], at + 3 * MIN + 20_000), "嗯嗯");
    assert.deepEqual(comparable(ongoing), comparable(appOngoing));
});

test("同步時還沒開會、回覆時正在艦隊會議：前段「當前正在進行的日程」換成回覆當下的，和小手機一樣", async () => {
    const early = Date.parse("2026-12-22T10:30:00Z"); // 18:30 同步
    const rt = await syncRuntime(early, baked);
    const at = Date.parse("2026-12-22T11:30:00Z"); // 19:30 會議中
    const her = wxMsg("w1", "user", "在忙嗎", at);
    const line = (msgs: Msgs) => (all(msgs).match(/當前正在進行的日程：[^\n]*/) ?? [""])[0];
    const cloud = cloudPrompt([her], [her], at + 20_000, rt as never);
    const app = await appPrompt([...baked, asChat(her)], at + 20_000);
    assert.ok(line(cloud).includes("艦隊會議"), line(cloud));
    assert.equal(line(cloud), line(app));
    assert.equal(count(all(cloud), "當前正在進行的日程："), 1);
});
