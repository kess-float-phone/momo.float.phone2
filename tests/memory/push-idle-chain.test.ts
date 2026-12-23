// 雲端冷場連發（App 關著時個人雲續排下一發）照他的作息與時區：
// 手機掛單時用私聊同一套函式算好之後每 5 分鐘一格的作息與「此刻」（lib/push-idle-chain.ts），
// 個人雲（supabase/functions/push-generate）到點挑那一格。雲端那段直接從函式原始碼取出來跑。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import "./helpers/fake-idb";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { buildIdleChainMeta, IDLE_NOW_SLOT_STEP_MS } from "../../lib/push-idle-chain";
import { mergeSleepIntoQuietWindow, timeZoneOffsetMinutes } from "../../lib/proactive-timing";
import { HOUR, MIN, XIA, herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

type QuietWin = { startMin: number; endMin: number; tzOffsetMin: number };
type Cloud = {
    planIdleChainFire: (baseMs: number, quiet: QuietWin | null | undefined, slots?: unknown) => { fireAt: number; slotIndex: number };
    idleSlotNowSection: (slots: unknown, index: number) => string | null;
    idleNowSection: (fireAtMs: number, tzOffsetMin?: number) => string;
    refreshNowSection: (value: unknown, section: string) => unknown;
};

/** 從 push-generate 原始碼取出要測的幾段，轉成 JS 執行（不部署、不連網） */
function loadCloud(): Cloud {
    const src = readFileSync(new URL("../../supabase/functions/push-generate/index.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const plan = src.slice(src.indexOf("// ── idle-chain-plan:begin"), src.indexOf("// ── idle-chain-plan:end"));
    const now = src.slice(src.indexOf("/** 下一发的「现在」"), src.indexOf("/** 把这一发刚说的话"));
    assert.ok(plan.includes("function planIdleChainFire") && now.includes("function refreshNowSection"), "找得到雲端那幾段");
    const js = ts.transpileModule(`${plan}\n${now}\nreturn { planIdleChainFire, idleSlotNowSection, idleNowSection, refreshNowSection };`, {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None },
    }).outputText;
    return new Function(js)() as Cloud;
}

const cloud = loadCloud();
// 台北 2026-12-22 21:30（下班後空閒）；他 01:00–07:30 睡
const EVENING = Date.parse("2026-12-22T13:30:00Z");
const taipeiHour = (ms: number) => ((Math.floor(ms / 60_000) + 480) % 1440) / 60;
let env: Awaited<ReturnType<typeof setupHer>>;
const sink: Captured[] = [];

before(async () => {
    installFakeNetwork(sink);
    env = await setupHer(EVENING);
});

function quietHistory(now: number) {
    const h = herHistory(env.priv.id, now).slice(0, -2);
    h.push({ id: "u_last", sessionId: env.priv.id, role: "user", content: "我去圖書館讀書了，晚點聊", status: "sent", createdAt: new Date(now - 5 * HOUR).toISOString() });
    h.push({ id: "a_last", sessionId: env.priv.id, role: "assistant", content: "去吧，讀完跟我說。", status: "sent", createdAt: new Date(now - 5 * HOUR + MIN).toISOString() });
    return h;
}

async function armChain(intervalMs: number, quietWin: QuietWin | null = null) {
    const built = await buildChatPromptMessages(env.priv as never, quietHistory(EVENING) as never, {
        noLiveLocation: true, appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300, now: EVENING,
    } as never);
    const meta = await buildIdleChainMeta({
        characterId: XIA,
        fireAt: EVENING,
        intervalMs,
        remaining: 2,
        quietWin,
        ctx: built.privateTail,
        hasNowSection: built.llmMessages.some(m => textOf(m).includes("### 此刻\n")),
    });
    return { built, meta };
}

// ── 雲端（push-generate）的挑時間與此刻 ──

test("雲端：舊版 App 沒帶作息時，照舊只避開安靜時段、只換時間那一行", () => {
    const quiet = { startMin: 23 * 60, endMin: 8 * 60, tzOffsetMin: 480 };
    const base = Date.parse("2026-12-22T16:00:00Z"); // 台北 00:00
    assert.deepEqual(cloud.planIdleChainFire(base, quiet), { fireAt: Date.parse("2026-12-23T00:00:00Z"), slotIndex: -1 });
    assert.deepEqual(cloud.planIdleChainFire(EVENING, quiet), { fireAt: EVENING, slotIndex: -1 });
    assert.equal(cloud.idleSlotNowSection(undefined, 3), null);
    assert.match(cloud.idleNowSection(EVENING, 480), /現在是 21:30；你上一則訊息之後，對方一直沒有回覆/);
});

test("雲端：手機算好作息時，他在睡就挪到醒著的第一格；超出範圍照只避開安靜時段", () => {
    const slots = { v: 1, startMs: 0, stepMs: 300_000, resting: "0011100" };
    assert.deepEqual(cloud.planIdleChainFire(1, null, slots), { fireAt: 300_000, slotIndex: 1 }, "對齊到下一格");
    assert.deepEqual(cloud.planIdleChainFire(600_000, null, slots), { fireAt: 1_500_000, slotIndex: 5 }, "睡著的格往後挪");
    assert.deepEqual(cloud.planIdleChainFire(5_000_000, null, slots), { fireAt: 5_000_000, slotIndex: -1 }, "超出範圍");
    assert.deepEqual(cloud.planIdleChainFire(600_000, null, { ...slots, resting: "0011111" }), { fireAt: 600_000, slotIndex: -1 }, "一直沒醒就照原時間");
    // 挪完落進安靜時段：再順延，順延後又對齊一次
    const quiet = { startMin: 25, endMin: 31, tzOffsetMin: 0 }; // 00:25–00:31（UTC）
    assert.deepEqual(cloud.planIdleChainFire(600_000, quiet, { ...slots, resting: "00111000" }), { fireAt: 2_100_000, slotIndex: 7 });
    assert.deepEqual(cloud.planIdleChainFire(600_000, quiet, slots), { fireAt: 1_860_000, slotIndex: -1 }, "順延到範圍外：照順延後的時間");
});

test("雲端：那一格的此刻段加上「對方一直沒有回覆」，格式不對就退回只換時間", () => {
    const slots = { v: 1, startMs: 0, stepMs: 300_000, resting: "00", lines: ["### 此刻", "- 現在：早上 07:30", "- 狀態：剛睡醒", "亂入"], slots: [[0, 1, 2], [0, 1, 3]] };
    assert.equal(cloud.idleSlotNowSection(slots, 0), "### 此刻\n- 現在：早上 07:30\n- 你上一則訊息之後，對方一直沒有回覆。\n- 狀態：剛睡醒\n");
    assert.equal(cloud.idleSlotNowSection(slots, 1), null);
    assert.equal(cloud.idleSlotNowSection(slots, 5), null);
});

// ── 手機掛單 → 雲端續排，照實際路徑跑 ──

test("凌晨那一發：雲端續排延到他睡醒，此刻段帶他的作息狀態、時區與關心規則；再下一發也換得乾淨", async (t) => {
    const intervalMs = 4 * HOUR; // 21:30 + 4 小時 = 01:30，他在睡
    const { built, meta } = await armChain(intervalMs);
    const slots = meta.nowSlots!;
    assert.ok(slots && slots.slots && slots.lines, "有此刻段");
    assert.equal(slots.stepMs, IDLE_NOW_SLOT_STEP_MS);
    const size = JSON.stringify(slots).length;
    t.diagnostic(`預先算好 ${slots.resting.length} 格、${slots.lines!.length} 行、${size} 字元`);
    assert.ok(size < 150_000, "快照上限 900KB，作息格子不能太大");
    const at = (ms: number) => slots.resting[Math.round((ms - slots.startMs) / slots.stepMs)];
    assert.equal(at(Date.parse("2026-12-22T18:30:00Z")), "1", "台北 02:30 在睡");
    assert.equal(at(Date.parse("2026-12-23T02:00:00Z")), "0", "台北 10:00 醒著");
    assert.equal(meta.tzOffsetMin, 480, "此刻寫的時間照台北");

    // 雲端：這一發生成完（約 1 分鐘後）排下一發
    const plan = cloud.planIdleChainFire(EVENING + 60_000 + intervalMs, meta.quietWin, slots);
    const hour = taipeiHour(plan.fireAt);
    t.diagnostic(`下一發 台北 ${Math.floor(hour)}:${String(Math.round((hour % 1) * 60)).padStart(2, "0")}`);
    assert.ok(plan.slotIndex >= 0 && hour >= 7 && hour < 9.5, "延到他醒來（約 07:30）");
    const section = cloud.idleSlotNowSection(slots, plan.slotIndex)!;
    t.diagnostic(section.replace(/\n/g, " | "));
    assert.ok(section.includes("對方一直沒有回覆"));
    assert.ok(section.includes("關心要有理由"), "關心規則還在");
    assert.ok(section.includes("時間只是背景"), "此刻段完整");
    assert.ok(!section.includes("本來在睡覺"), "醒著的那格不寫在睡");

    // 照雲端的寫法把請求裡的此刻段換掉
    const body = { messages: built.llmMessages.map(m => ({ role: m.role, content: textOf(m) })) };
    const before = body.messages.find(m => m.content.includes("### 此刻\n"))!.content;
    assert.ok(before.includes("晚上 21:30"));
    const next = cloud.refreshNowSection(JSON.parse(JSON.stringify(body)), section) as typeof body;
    const after = next.messages.find(m => m.content.includes("### 此刻\n"))!.content;
    assert.ok(!after.includes("晚上 21:30"), "舊時間換掉");
    assert.equal(after.split("### 此刻").length, 2, "只有一段此刻");
    assert.ok(after.includes("關心要有理由") && after.includes("對方一直沒有回覆"));

    // 再下一發（第三發）：同一份算好的格子接著用，上一段換得乾淨
    const plan3 = cloud.planIdleChainFire(plan.fireAt + 60_000 + intervalMs, meta.quietWin, slots);
    const section3 = cloud.idleSlotNowSection(slots, plan3.slotIndex);
    assert.ok(section3, "第三發也有此刻");
    const third = cloud.refreshNowSection(JSON.parse(JSON.stringify(next)), section3!) as typeof body;
    const thirdNow = third.messages.find(m => m.content.includes("### 此刻\n"))!.content;
    assert.equal(thirdNow.split("對方一直沒有回覆").length, 2, "提醒只出現一次");
    assert.ok(!thirdNow.includes(section.split("\n")[1]), "第二發的時間不留");
});

test("舊版個人雲（不認得作息格子）：他的睡覺時間併進安靜時段，續排也會等他醒來", async () => {
    const { meta } = await armChain(4 * HOUR);
    const quiet = meta.quietWin!;
    assert.ok(quiet, "沒設安靜時段時用他的睡覺時間");
    const toTaipei = (min: number) => ((min - quiet.tzOffsetMin + 480) % 1440 + 1440) % 1440;
    assert.ok(Math.abs(toTaipei(quiet.startMin) - 60) <= 60, `約 01:00 開始（${toTaipei(quiet.startMin)}）`);
    assert.ok(Math.abs(toTaipei(quiet.endMin) - 450) <= 60, `約 07:30 結束（${toTaipei(quiet.endMin)}）`);
    // 舊版雲端只看 quietWin：01:30 那一發也會延到他醒來
    const legacy = cloud.planIdleChainFire(EVENING + 60_000 + 4 * HOUR, quiet);
    assert.ok(taipeiHour(legacy.fireAt) >= 6.5 && taipeiHour(legacy.fireAt) < 9);
});

test("安靜時段與睡覺時間：接得上就合成一段，分開時保留使用者自己設的", () => {
    const sleep = { startMs: Date.parse("2026-12-22T17:00:00Z"), endMs: Date.parse("2026-12-22T23:30:00Z") }; // 台北 01:00–07:30
    assert.deepEqual(mergeSleepIntoQuietWindow(null, sleep, 480), { startMin: 60, endMin: 450, tzOffsetMin: 480 });
    assert.deepEqual(mergeSleepIntoQuietWindow({ startMin: 23 * 60, endMin: 2 * 60, tzOffsetMin: 480 }, sleep, 0), { startMin: 23 * 60, endMin: 450, tzOffsetMin: 480 });
    const daytime = { startMin: 13 * 60, endMin: 14 * 60, tzOffsetMin: 480 };
    assert.deepEqual(mergeSleepIntoQuietWindow(daytime, sleep, 480), daytime, "分開兩段：不拿掉她的設定");
    assert.equal(mergeSleepIntoQuietWindow(null, null, 480), null);
    assert.equal(timeZoneOffsetMinutes("Asia/Taipei", EVENING), 480);
    assert.equal(timeZoneOffsetMinutes("America/New_York", EVENING), -300);
});
