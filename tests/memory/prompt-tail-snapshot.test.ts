// 私聊後段（現實世界、便利貼、此刻、內心、目標、節奏、接續、回話前提醒）抽成共用函式給微信雲端回覆用：
// 這支測試守「抽出來之後，小手機自己的私聊提示詞一個字都沒變」。
// 快照是在抽出之前用同一套假資料產生的（tests/memory/fixtures/private-chat-prompt-snapshot.json）：
// 每種情境存整份提示詞的 sha256，另外原文存最後 24 則（後段都在這裡，對不上時看得出差在哪）。
// 設 UPDATE_PROMPT_SNAPSHOT=1 重跑會重寫快照（只在確定要改提示詞時用）。
process.env.TZ = "Asia/Taipei"; // 快照是台北時間產生的
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import "./helpers/fake-idb";
import { HOUR, MIN, herHistory, installFakeNetwork, setupHer, type Captured } from "./helpers/her-setup";

const SNAPSHOT = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/private-chat-prompt-snapshot.json");
// 台北 2026-12-22 21:30（下班後）、2026-12-23 02:30（在睡）
const EVENING = Date.parse("2026-12-22T13:30:00Z");
const NIGHT = Date.parse("2026-12-22T18:30:00Z");
// 想起記憶後會在背景補連結（沒有 requestIdleCallback 就等 1.5 秒），機器忙時會在兩種情境中間寫進去，排序就變了：這裡不讓它跑
(globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = () => 0;
let env: Awaited<ReturnType<typeof setupHer>>;
const sink: Captured[] = [];

before(async () => {
    installFakeNetwork(sink);
    env = await setupHer(EVENING);
});

function quietHistory(now: number) {
    const h = herHistory(env.priv.id, now).slice(0, -2);
    h.push({ id: "u_last", sessionId: env.priv.id, role: "user", content: "我去圖書館讀書了，晚點聊", status: "sent", createdAt: new Date(now - 5 * HOUR).toISOString() });
    h.push({ id: "a_last", sessionId: env.priv.id, role: "assistant", content: "[內心]她去讀書了，希望她別太累[/內心]去吧，讀完跟我說。", status: "sent", createdAt: new Date(now - 5 * HOUR + MIN).toISOString() });
    return h;
}

async function build(history: Array<Record<string, unknown>>, options: Record<string, unknown>) {
    // 線下每輪提醒的「切入點」是隨機抽的：固定亂數，快照才穩
    const random = Math.random;
    let seed = 7;
    Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // 記憶的「N 天前」等是照真實時鐘算的：時鐘固定在這個情境的 now，快照才不會過了午夜就對不上
    const RealDate = Date;
    const pinned = typeof options.now === "number" ? options.now : EVENING;
    class PinnedDate extends RealDate {
        constructor(...args: unknown[]) { super(...(args.length ? args : [pinned]) as []); }
        static now() { return pinned; }
    }
    (globalThis as { Date: DateConstructor }).Date = PinnedDate as unknown as DateConstructor;
    try {
        return (await buildChatPromptMessages(env.priv as never, history as never, options as never)).llmMessages;
    } finally {
        Math.random = random;
        (globalThis as { Date: DateConstructor }).Date = RealDate;
    }
}

test("私聊提示詞和抽出共用後段之前逐字相同", async () => {
    const cases: Record<string, unknown[]> = {
        線上回覆_晚上: await build(herHistory(env.priv.id, EVENING), { now: EVENING, noLiveLocation: true }),
        線上回覆_半夜: await build(herHistory(env.priv.id, NIGHT), { now: NIGHT, noLiveLocation: true }),
        線上回覆_隔了五小時: await build([...quietHistory(EVENING), { id: "u_back", sessionId: env.priv.id, role: "user", content: "我回來了", status: "sent", createdAt: new Date(EVENING - MIN).toISOString() }], { now: EVENING, noLiveLocation: true }),
        冷場重連: await build(quietHistory(EVENING), { now: EVENING, appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300 }),
        追問: await build(quietHistory(NIGHT), { now: NIGHT, followUpCount: 1, followUpDelay: 40 }),
        線下: await build(herHistory(env.priv.id, EVENING), { now: EVENING, appTags: ["chat", "offline"], noLiveLocation: true }),
        稍後送出快照: await build(herHistory(env.priv.id, EVENING), { now: EVENING + 2 * HOUR, snapshotForLater: true }),
    };
    const actual = Object.fromEntries(Object.entries(cases).map(([name, msgs]) => [name, {
        sha256: createHash("sha256").update(JSON.stringify(msgs)).digest("hex"),
        count: msgs.length,
        tail: JSON.parse(JSON.stringify(msgs.slice(-24))) as unknown[],
    }]));
    if (process.env.UPDATE_PROMPT_SNAPSHOT === "1" || !existsSync(SNAPSHOT)) {
        mkdirSync(dirname(SNAPSHOT), { recursive: true });
        writeFileSync(SNAPSHOT, JSON.stringify(actual, null, 1) + "\n");
        return;
    }
    const expected = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as typeof actual;
    assert.deepEqual(Object.keys(actual), Object.keys(expected));
    for (const name of Object.keys(expected)) {
        assert.deepEqual(actual[name].tail, expected[name].tail, `${name}：最後 24 則不同`);
        assert.equal(actual[name].count, expected[name].count, `${name}：則數不同`);
        assert.equal(actual[name].sha256, expected[name].sha256, `${name}：整份提示詞不同`);
    }
});
