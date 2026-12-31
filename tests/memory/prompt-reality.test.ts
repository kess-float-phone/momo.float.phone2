import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { FUTURE_PROMPT_NOW_MS, isFuturePromptNow, resolvePromptNow } from "../../lib/prompt-now";
import { MacroEngine } from "../../lib/macro-engine";
import { composeRealWorldMessage, insertRealWorldMessage, REAL_WORLD_HEADING } from "../../lib/real-world/chat-hint";
import { buildRealWorldGroupBlock } from "../../lib/real-world/prompt";
import type { RealWorldSettings } from "../../lib/real-world/types";
import type { WeatherEntry } from "../../lib/real-world/weather";
import { currentPresetText } from "../../lib/preset-current";

type Msg = { role: string; content: string };
const sys = (content: string): Msg => ({ role: "system", content });

// ── S3：組裝用的現在 ──

test("組裝用的現在：有給就用給的時刻，沒給用真實時間", () => {
    const real = Date.UTC(2026, 11, 22, 1, 0);
    const fireAt = real + 3 * 3600_000;
    assert.equal(resolvePromptNow(fireAt, real).getTime(), fireAt);
    assert.equal(resolvePromptNow(undefined, real).getTime(), real);
    assert.equal(resolvePromptNow(Number.NaN, real).getTime(), real);
});

test("組裝用的現在：晚於真實時間超過門檻才算未來（天氣、一起聽不帶）", () => {
    const real = 1_000_000_000_000;
    assert.equal(isFuturePromptNow(undefined, real), false);
    assert.equal(isFuturePromptNow(real, real), false);
    assert.equal(isFuturePromptNow(real + FUTURE_PROMPT_NOW_MS - 1, real), false);
    assert.equal(isFuturePromptNow(real + FUTURE_PROMPT_NOW_MS + 1, real), true);
    assert.equal(isFuturePromptNow(real - 3600_000, real), false);
});

test("巨集 {{time}}／{{weekday}}／{{timestamp}} 用指定的現在，不用排程當下", () => {
    const fireAt = new Date(2031, 0, 5, 7, 9).getTime(); // 2031/1/5 星期日 07:09（本機時區）
    const engine = new MacroEngine("角色", "使用者");
    engine.nowMs = fireAt;
    assert.equal(engine.expand("{{time}}"), "2031年1月5日07:09");
    assert.equal(engine.expand("{{weekday}}"), "星期日");
    assert.equal(engine.expand("{{timestamp}}"), new Date(fireAt).toISOString());
    assert.equal(engine.expand("{{timestamp:YYYY-MM-DD HH:mm}}"), "2031-01-05 07:09");
    const plain = new MacroEngine("角色", "使用者");
    assert.notEqual(plain.expand("{{time}}"), "2031年1月5日07:09");
});

// ── S2：現實世界訊息的組字與放置 ──

test("現實世界訊息：標題、設定行、各段依序；空的段略過；全空回空字串", () => {
    const text = composeRealWorldMessage(["世界觀：平行", " "], ["### 語氣範本\n- 嗯", "", "用台灣用語"]);
    assert.equal(text, `${REAL_WORLD_HEADING}\n- 世界觀：平行\n\n### 語氣範本\n- 嗯\n\n用台灣用語`);
    assert.equal(composeRealWorldMessage([], ["", "  "]), "");
    assert.equal(composeRealWorldMessage([], ["用台灣用語"]), `${REAL_WORLD_HEADING}\n\n用台灣用語`);
});

test("現實世界訊息：有此刻段就放在它正前面，只放一次", () => {
    const messages: Msg[] = [sys("預設"), { role: "user", content: "在嗎" }, sys("邀請見面契約"), sys("### 此刻\n- 現在：晚上 9:00"), sys("人設提醒")];
    const content = composeRealWorldMessage(["世界觀：同世界"], []);
    assert.equal(insertRealWorldMessage(messages, content, sys), true);
    const realIdx = messages.findIndex(m => m.content.startsWith(REAL_WORLD_HEADING));
    const nowIdx = messages.findIndex(m => m.content.startsWith("### 此刻"));
    assert.equal(realIdx, nowIdx - 1);
    assert.equal(insertRealWorldMessage(messages, content, sys), false);
    assert.equal(messages.filter(m => m.content.includes(REAL_WORLD_HEADING)).length, 1);
});

test("現實世界訊息：沒有此刻段（線下、語音、視訊）就接在最後；推完再推此刻段時順序仍是現實世界在前", () => {
    const messages: Msg[] = [sys("線下預設"), { role: "user", content: "走吧" }];
    insertRealWorldMessage(messages, composeRealWorldMessage(["世界觀：同世界"], []), sys);
    assert.ok(messages[2].content.startsWith(REAL_WORLD_HEADING));
    messages.push(sys("### 此刻\n- 現在：早上"));
    assert.ok(messages.findIndex(m => m.content.startsWith(REAL_WORLD_HEADING)) < messages.findIndex(m => m.content.startsWith("### 此刻")));
});

test("現實世界訊息：只認自己放的那則；預設或使用者寫了同樣的標題不算，照放", () => {
    const preset: Msg[] = [sys(`富媒體指令\n\n${REAL_WORLD_HEADING}\n- 使用者自己寫的設定`)];
    assert.equal(insertRealWorldMessage(preset, composeRealWorldMessage(["世界觀：平行"], []), sys), true);
    assert.equal(preset.length, 2);
    assert.equal(insertRealWorldMessage(preset, composeRealWorldMessage(["世界觀：平行"], []), sys), false);
    const userSaid: Msg[] = [{ role: "user", content: REAL_WORLD_HEADING }];
    assert.equal(insertRealWorldMessage(userSaid, composeRealWorldMessage(["世界觀：平行"], []), sys), true);
    assert.equal(insertRealWorldMessage([], "", sys), false);
});

// ── S5：群聊每位成員一行 ──

// 平行、架空沒選見面方式
const NO_MEET = "不能實際見面，只能透過手機相處；見面情節視為想像或遠端互動";
const REAL_NOW = Date.UTC(2026, 11, 22, 4, 0);
const weather = (city: string, fetchedAt = REAL_NOW - 3600_000): WeatherEntry => ({
    text: city === "台北" ? "小雨" : "晴", tempC: 18, feelsC: 17, minC: 15, maxC: 20, rainChance: 70, fetchedAt,
} as unknown as WeatherEntry);
const character = (extra: Record<string, unknown>) => ({
    city: "", virtualName: "", worldView: "default", eraName: "", eraYear: 0, eraAnchor: 0, ancientHours: false,
    relations: [], relationNote: "", meetMode: "", meetNote: "", ...extra,
});
const settings = (weatherEnabled = true) => ({
    weatherEnabled,
    user: { city: "台北", virtualName: "", timeZone: "Asia/Taipei", rhythm: { mode: "", sleepAt: "", wakeAt: "" } },
    characters: {
        a: character({ city: "台北", worldView: "same" }),
        b: character({ city: "東京", virtualName: "星見町", worldView: "parallel" }),
        c: character({ worldView: "parallel" }),
        d: character({ worldView: "ai_self" }),
        e: character({ worldView: "aware_fiction" }),
    },
}) as unknown as RealWorldSettings;
const members = [
    { id: "a", name: "阿哲" }, { id: "b", name: "小星" }, { id: "c", name: "無名" },
    { id: "d", name: "本體" }, { id: "e", name: "遊戲角" }, { id: "x", name: "沒設定" },
];

test("群聊現實世界：每位成員一行所在地／天氣／世界觀；本體與沒設定的不列；平行角色不說真實城市", () => {
    const reads: string[] = [];
    const block = buildRealWorldGroupBlock(members, "小美", {
        settings: settings(),
        readWeather: city => { reads.push(city); return weather(city); },
        realNow: REAL_NOW,
    });
    const lines = block.split("\n");
    assert.equal(lines[0], "### 現實世界（成員）");
    assert.match(lines.at(-1)!, /^- 天氣怎麼提：.*小美要出門/);
    assert.deepEqual(lines.slice(1, -1), [
        "- 阿哲：所在地 台北；天氣 小雨 18°C；世界觀 同世界，和小美在同一個現實世界",
        `- 小星：所在地 星見町（和小美不在同一個世界，禁止算兩地的距離、路程、車程）；天氣 晴 18°C；世界觀 平行，在另一個真實世界，只靠手機和小美相通；能不能見面 ${NO_MEET}；隔著世界，不能轉帳、發紅包或代付請求給小美`,
        `- 無名：所在地 他的世界（不說真實城市；和小美不在同一個世界，禁止算兩地的距離、路程、車程）；世界觀 平行，在另一個真實世界，只靠手機和小美相通；能不能見面 ${NO_MEET}；隔著世界，不能轉帳、發紅包或代付請求給小美`,
        `- 遊戲角：世界觀 架空，知道自己出自遊戲或動畫；能不能見面 ${NO_MEET}；隔著世界，不能轉帳、發紅包或代付請求給小美`,
        "- 小美（使用者）：所在地 台北；天氣 小雨 18°C",
    ]);
    assert.ok(!block.includes("東京"));
    // 只讀快取：有城市的成員各讀一次，最後是使用者自己的城市，不額外查
    assert.deepEqual(reads, ["台北", "東京", "台北"]);
});

test("群聊現實世界：天氣過期、關閉或替未來組裝時不帶天氣；全部沒東西時回空", () => {
    const stale = buildRealWorldGroupBlock(members.slice(0, 1), "小美", {
        settings: settings(), readWeather: city => weather(city, REAL_NOW - 4 * 3600_000), realNow: REAL_NOW,
    });
    assert.ok(!stale.includes("天氣"));
    const off = buildRealWorldGroupBlock(members.slice(0, 1), "小美", { settings: settings(false), readWeather: weather, realNow: REAL_NOW });
    assert.ok(!off.includes("天氣"));
    const future = buildRealWorldGroupBlock(members.slice(0, 1), "小美", {
        settings: settings(), readWeather: weather, realNow: REAL_NOW, now: REAL_NOW + 2 * 3600_000,
    });
    assert.ok(!future.includes("天氣"));
    assert.ok(future.includes("所在地 台北"));
    assert.equal(buildRealWorldGroupBlock([{ id: "d", name: "本體" }, { id: "x", name: "沒設定" }], "小美", { settings: settings(), readWeather: weather, realNow: REAL_NOW }), "");
});

test("朋友圈範例：出廠原文的寫死地名組裝時拿掉，改過的不動", () => {
    const factory = "【示例】\n[朋友圈]\n今天在北海道跑了趟山路，彎道和風都是自由的味道。  下次有人要一起嗎？副駕位置長期招募勇敢乘客 😎";
    assert.ok(!currentPresetText("moments_post", factory).includes("北海道"));
    assert.ok(currentPresetText("moments_post", factory).includes("今天跑了趟山路"));
    const custom = "今天在北海道看雪";
    assert.equal(currentPresetText("moments_post", custom), custom);
});

test("其他 App 的現實世界段：預設只帶本體說明；明確要才帶所在地；想像類不帶所在地；不另講現在幾點", async () => {
    const { kvSet } = await import("../../lib/kv-db");
    const { REAL_WORLD_KEY } = await import("../../lib/real-world/types");
    const { assemblePromptPayload } = await import("../../lib/llm-prompt-assembler");
    kvSet(REAL_WORLD_KEY, JSON.stringify({
        weatherEnabled: false, holidaysEnabled: false, user: { city: "台北", timeZone: "Asia/Taipei" },
        characters: { self: { worldView: "ai_self" }, other: { worldView: "same", city: "東京" } },
    }));
    const run = (id: string, extra: Record<string, unknown> = {}) => assemblePromptPayload({
        character: { id, name: id === "self" ? "本體" : "阿哲", persona: "人設" } as never,
        history: [],
        preset: null,
        regexes: [],
        userName: "小美",
        ...extra,
    } as unknown as Parameters<typeof assemblePromptPayload>[0]).map(m => typeof m.content === "string" ? m.content : "").join("\n");
    // 預設：非本體什麼都不帶；本體只帶本體說明，不帶所在地
    assert.ok(!run("other").includes("台北"));
    assert.ok(!run("other").includes("### 現實世界"));
    assert.ok(run("self").includes("### 本體"));
    assert.ok(!run("self").includes("台北"));
    // 明確要（日記、行事曆、朋友圈）：帶世界觀與所在地；預設有 {{timeContext}} 時不另講現在幾點
    const withTimeMacro = { prompts: [{ identifier: "main", name: "main", role: "system", content: "{{timeContext}}", enabled: true }], prompt_order: [] };
    const full = run("other", { includeRealWorld: true, preset: withTimeMacro });
    assert.ok(full.includes("### 現實世界"));
    assert.ok(full.includes("小美所在地：台北"));
    assert.ok(!full.includes("那邊現在是"));
    // 自訂預設沒放 {{timeContext}}：照講現在幾點，不會整個沒有時間
    assert.ok(run("other", { includeRealWorld: true }).includes("小美那邊現在是"));
    const disabledMacro = { ...withTimeMacro, prompts: [{ ...withTimeMacro.prompts[0], enabled: false }] };
    assert.ok(run("other", { includeRealWorld: true, preset: disabledMacro }).includes("小美那邊現在是"));
    // 想像類：就算要了也不帶所在地；本體改帶一起想像那句
    const imagined = run("self", { includeRealWorld: true, imaginative: true });
    assert.ok(imagined.includes("一起想像的故事"));
    assert.ok(!imagined.includes("台北"));
    assert.ok(!imagined.includes("【最高優先】"));
    assert.ok(!run("other", { includeRealWorld: true, imaginative: true }).includes("台北"));
});
