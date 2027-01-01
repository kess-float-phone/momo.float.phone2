// 便利貼貼在最新訊息旁、「現在進行中的日程」照角色時區判斷（負責人 12/23 決定）
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { getCurrentCalendarScheduleForPrompt, saveCalendarWeekPlan, zonedWallClock } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import "./helpers/fake-idb";
import { herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

const NOW = Date.now();
let env: Awaited<ReturnType<typeof setupHer>>;

before(async () => {
    const sink: Captured[] = [];
    installFakeNetwork(sink);
    env = await setupHer(NOW);
});

test("私聊：便利貼不在開頭的核心記憶，改貼在最新訊息之後、只出現一次", async () => {
    const msgs: LLMMessage[] = (await buildChatPromptMessages(env.priv as never, herHistory(env.priv.id, NOW) as never, { appTags: ["chat", "text"] })).llmMessages;
    const lastTurn = msgs.map(m => m.role).lastIndexOf("user");
    const pinIdx = msgs.findIndex(m => textOf(m).includes("【近期要記得】小美下週三期末考"));
    assert.ok(pinIdx > lastTurn, "便利貼在最新一則之後");
    assert.ok(textOf(msgs[pinIdx]).startsWith("### 便利貼"));
    const all = msgs.map(textOf).join("\n");
    assert.equal(all.split("【近期要記得】").length - 1, 1, "只出現一次");
    assert.ok(all.includes("【核心】小美怕打雷"), "其他核心記憶照舊");
});

test("zonedWallClock：取那個時區的牆上時間", () => {
    const d = new Date(Date.UTC(2026, 11, 23, 15, 30)); // UTC 15:30
    const tokyo = zonedWallClock(d, "Asia/Tokyo");       // 東京 24 日 00:30
    assert.equal(tokyo.getDate(), 24);
    assert.equal(tokyo.getHours(), 0);
    assert.equal(tokyo.getMinutes(), 30);
    const ny = zonedWallClock(d, "America/New_York");    // 紐約 23 日 10:30
    assert.equal(ny.getDate(), 23);
    assert.equal(ny.getHours(), 10);
});

test("現在進行中的日程：角色設了時區就照他那邊的鐘點", () => {
    const now = new Date("2026-12-31T10:02:00Z"); // 固定時間：照現在的時間跑，那邊剛好 23:59 那一分鐘會紅
    const tz = "Pacific/Kiritimati"; // UTC+14，和裝置時區幾乎一定不同
    const there = zonedWallClock(now, tz);
    const hh = (h: number) => `${String((h + 24) % 24).padStart(2, "0")}:00`;
    const start = hh(there.getHours());
    const end = hh(there.getHours() + 1);
    saveCalendarWeekPlan({
        id: "p1", ownerType: "character", ownerId: "tz-char", weekStart: getWeekStartIso(there), updatedAt: "",
        items: [{ id: "i1", date: formatIsoDate(there), weekday: "", startTime: start, endTime: end, location: "", title: "在那邊上課", colorKey: undefined as never, source: "manual", createdAt: "", updatedAt: "" }],
    });
    assert.ok(getCurrentCalendarScheduleForPrompt("character", "tz-char", now, tz).includes("在那邊上課"));
    // 不給時區時照裝置時間：裝置和 UTC+14 同一小時的機會極小，這裡只在確實不同時檢查
    const local = new Date(now);
    if (local.getHours() !== there.getHours() || local.getDate() !== there.getDate()) {
        assert.equal(getCurrentCalendarScheduleForPrompt("character", "tz-char", now), "無");
    }
});
