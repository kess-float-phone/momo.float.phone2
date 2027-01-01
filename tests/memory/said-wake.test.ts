// 他說「晚點再找你」就真的會來：抓得到、不誤記、時間、取消、不蓋掉別的、到點接著說。全部用假模型
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readSaidWake } from "../../lib/said-wake-text";
import { dropSaidWakes, forgetSaidWake, noteSaidWake, saidWakeReady, saidWakeTime, syncSaidWakes } from "../../lib/said-wake";
import { SAID_WAKE_KEY, isSaidWakeOn, saidWakeDone, setSaidWakeOn } from "../../lib/said-wake-store";
import { SAID_WAKE_RULES, buildSaidWakePrompt } from "../../lib/said-wake-prompt";
import { TIMED_WAKE_SCHEDULES_KEY, loadTimedWakeSchedules, makeTimedWakeId, saveTimedWakeSchedule, type TimedWakeSchedule } from "../../lib/timed-wake-storage";
import { cancelFollowUp, startFollowUpService, stopFollowUpService } from "../../lib/follow-up-service";
import { deleteChatMessage, editChatMessage, loadChatMessages, pushChatMessage, retractChatMessage, saveChatSessions, loadChatSessions } from "../../lib/chat-storage";
import { beginRegenerate, finishRegenerate, switchReplyVersion } from "../../lib/reply-versions";
import { replaceCalendarWeekItems } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadIdleReconnectRules, upsertIdleReconnectRule } from "../../lib/idle-reconnect-storage";
import { savePushQuietHours } from "../../lib/push-client";
import { listAutoApiFeatures } from "../../lib/auto-api";
import { syncPlanWakes } from "../../lib/plan-wakes";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { hydrateKvDb, kvGet, kvSet } from "../../lib/kv-db";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("時間：他說了就照那個", "睡覺、繁忙、安靜時段先不發", "行程改了跟著改");

(globalThis as { document?: unknown }).document ??= Object.assign(new EventTarget(), { hidden: false, visibilityState: "visible", querySelector: () => null });
const MIN = 60_000, HOUR = 60 * MIN;
/** 台北時間 2026-03-04（週三） */
const at = (clock: string, day = "2026-03-04") => Date.parse(`${day}T${clock}:00+08:00`);
const clock = (ms: number, timeZone = "Asia/Taipei") => new Date(ms).toLocaleString("sv-SE", { timeZone }).slice(5, 16);
const NOON = at("13:00");
const mine = (sid: string) => loadTimedWakeSchedules().filter(item => item.sessionId === sid);
let batch = 0;
const he = (sid: string, content: string, when = NOON, over: object = {}) => pushChatMessage({ sessionId: sid, role: "assistant", content, createdAt: new Date(when).toISOString(), responseBatchId: `b${++batch}`, ...over } as never);
const she = (sid: string, content = "好", when = NOON - MIN) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(when).toISOString() } as never);
const plan = (id: string, items: Array<[string, string, string, string?]>, day = "2026-03-04") => replaceCalendarWeekItems("character", id, getWeekStartIso(new Date(`${day}T12:00:00`)), items.map(([startTime, endTime, title, availability], i) => ({ id: `${id}${i}`, date: day, startTime, endTime, title, location: "", detail: "", emoji: "", availability })) as never);
function room(over = {}) { const x = newChar(over); she(x.sid); return x; }

beforeEach(async () => { await hydrateKvDb(); mock.timers.reset(); kvSet(TIMED_WAKE_SCHEDULES_KEY, "[]"); savePushQuietHours(""); setAutoApiPaused(false); });

test("講法：說要再來的抓得到", () => {
    for (const text of ["晚點進辦公室再跟你聊", "先忙一陣，晚點弄完再找你", "先這樣，晚點聊", "等等再找你", "忙完找你", "我先去開會，再跟你聊", "等我開完會，再跟妳聊", "待會回你", "你先吃飯，我晚點找你", "晚點找你，你吃了嗎？", "我去洗澡 等等再聊", "晚点再找你", "等不忙了再找你", "回到家再跟你講", "晚點再打給你", "不好意思，晚點再跟你聊", "睡醒再聊", "現在不方便，晚點找你", "我晚點會來找你", "先忙\n晚點再找你"])
        assert.ok(readSaidWake(text, ["小晴"]), text);
    assert.equal(readSaidWake("再跟你聊", [], "等我開完會")?.when.kind, "free", "條件寫在前一則");
});

test("講法：否定、問句、別人的、她的、內心、只講行程、當面、沒說清楚的都不記", () => {
    for (const text of ["晚點不能找你了", "晚點可能沒辦法跟你聊", "別等我，晚點不找你了", "我不會晚點再找你", "晚點再聊好不好？", "要不要晚點再聊？", "晚點再跟你聊，好嗎？", "晚點聊什麼", "他晚點會找你", "小晴說晚點再跟你聊", "同事晚點會聯絡你", "叫阿明晚點找你", "你晚點再找我", "你忙完再找我", "等你忙完再跟你聊", "你先忙，忙完再聊", "你說晚點再聊", "晚點要開會", "晚點要去公司", "晚點再說", "晚點見", "晚點去找你", "下班去接你", "下班找你吃飯", "晚點回你家拿", "改天再聊", "週末再聊", "有空再找你", "可能晚點再找你", "如果忙完就找你", "等等，我跟你說", "等一下我跟你說一件事", "我剛剛說晚點找你", "「晚點再找你」是他說的", "（晚點再找她）", "有一點想跟你聊", "今晚跟你聊得很開心", "到家了跟你說一聲", "忙完了找你", "晚點聊天室要更新", "好累，再跟你聊"])
        assert.equal(readSaidWake(text, ["小晴"]), null, text);
    const { sid } = room();
    he(sid, "先去忙", NOON, { innerMonologue: "晚點再找她" }); assert.equal(noteSaidWake(sid, NOON), null);
    he(sid, "好[內心]晚點再找你[/內心]", NOON + 1); assert.equal(noteSaidWake(sid, NOON), null);
    she(sid, "晚點再找你", NOON + 2); assert.equal(noteSaidWake(sid, NOON), null, "她說的");
});

test("時間：他說了就照那個，沒說就等忙完；角色時區、隔天、下班都對", () => {
    const { id } = room(), time = (text: string, from = NOON, jitter = 0) => clock(saidWakeTime(id, { at: from, when: readSaidWake(text)!.when, jitter }));
    assert.equal(time("半小時後找你"), "03-04 13:30"); assert.equal(time("一個半小時後再打給你"), "03-04 14:30"); assert.equal(time("十分鐘後跟你說"), "03-04 13:10");
    assert.equal(time("晚上八點找你"), "03-04 20:00"); assert.equal(time("三點再找你"), "03-04 15:00", "接下來那個三點"); assert.equal(time("三點再找你", at("16:00")), "03-05 03:00");
    assert.equal(time("明天早上再跟你聊"), "03-05 09:00"); assert.equal(time("明天三點再找你"), "03-05 15:00"); assert.equal(time("明晚再聊"), "03-05 20:00");
    assert.equal(time("晚點再找你"), "03-04 13:45"); assert.equal(time("等等再找你"), "03-04 13:15"); assert.equal(time("晚點再找你", NOON, 0.999), "03-04 14:44", "加的隨機有上限");
    plan(id, [["13:00", "15:30", "整理報表", "busy"], ["15:30", "16:30", "跟客戶開會", "dnd"], ["16:30", "17:00", "喝咖啡"], ["17:00", "19:00", "公司趕工"]]);
    assert.equal(time("晚點弄完再找你"), "03-04 16:33", "連著忙的一起算"); assert.equal(time("下班再找你"), "03-04 19:03");
    assert.equal(time("晚點再找你", at("12:20")), "03-04 16:33", "等一下就要開始忙");
    const [me] = loadCharacters(); saveCharacters([{ ...me, timeZone: "America/New_York" }]);
    assert.equal(clock(saidWakeTime(id, { at: NOON, when: { kind: "clock", time: "08:00" }, jitter: 0 }), "America/New_York"), "03-04 08:00");
});

test("睡覺、繁忙、安靜時段先不發，挪到之後", () => {
    const { id, sid } = room();
    plan(id, [["14:00", "16:00", "手術", "dnd"], ["22:00", "23:59", "睡覺"]]);
    const time = (when: object, jitter = 0) => clock(saidWakeTime(id, { at: NOON, when: when as never, jitter }));
    assert.equal(time({ kind: "clock", time: "15:00" }), "03-04 16:03");
    savePushQuietHours("16:00-18:00"); assert.equal(time({ kind: "clock", time: "15:00" }), "03-04 18:03");
    he(sid, "17:00 再找你"); const wake = noteSaidWake(sid, NOON)!; assert.ok(wake.fireAt >= at("18:00"));
    // 到點才發現在忙（後來排的）：改到之後
    savePushQuietHours("18:00-20:00"); assert.equal(saidWakeReady(wake, wake.fireAt), false); assert.ok(mine(sid)[0].fireAt >= at("20:00"));
});

test("記一筆：同一間只留一筆，她設的、他用工具設的都不蓋掉，群聊不記", () => {
    const { id, sid } = room(); he(sid, "晚點再找你"); const first = noteSaidWake(sid, NOON)!;
    assert.deepEqual([first.source, first.said!.quote, mine(sid).length, noteSaidWake(sid, NOON)], ["said", "晚點再找你", 1, null]);
    she(sid, "嗯", NOON + MIN); he(sid, "晚上八點再找你", NOON + 2 * MIN); noteSaidWake(sid, NOON + 2 * MIN);
    assert.deepEqual(mine(sid).map(item => item.said!.quote), ["晚上八點再找你"]);
    for (const source of ["user", "tool"] as const) {
        const own: TimedWakeSchedule = { id: makeTimedWakeId(sid), sessionId: sid, characterId: id, createdAt: NOON, fireAt: NOON + 9 * HOUR, delayMinutes: 540, intent: "x", source };
        assert.equal(saveTimedWakeSchedule(own).length, 1); she(sid, "嗯", NOON + 3 * MIN); he(sid, "忙完找你", NOON + 4 * MIN);
        assert.equal(noteSaidWake(sid, NOON + 4 * MIN), null, source); dropSaidWakes(sid); assert.deepEqual(mine(sid).map(item => item.id), [own.id]);
    }
    const group = room(); saveChatSessions(loadChatSessions().map(item => ({ ...item, isGroup: true }))); he(group.sid, "晚點再找你"); assert.equal(noteSaidWake(group.sid, NOON), null);
});

test("取消：她先傳、收回、刪掉、改掉、重新生成、換版本、他已經又來過、關掉開關、角色刪掉", () => {
    const start = (extra = {}) => { const x = room(), said = he(x.sid, "晚點再找你", NOON, extra); assert.ok(noteSaidWake(x.sid, NOON)); return { ...x, said }; };
    const gone = (sid: string, why: string) => { syncSaidWakes(NOON + MIN); assert.equal(mine(sid).length, 0, why); };
    let x = start(); syncSaidWakes(NOON + MIN); assert.equal(mine(x.sid).length, 1, "沒事就留著");
    he(x.sid, "你記得吃飯", NOON + 1, { responseBatchId: x.said.responseBatchId }); syncSaidWakes(NOON + MIN); assert.equal(mine(x.sid).length, 1, "同一次回覆的後面幾則不算");
    he(x.sid, "？", NOON + 2 * MIN, { followUpIndex: 1 }); syncSaidWakes(NOON + 3 * MIN); assert.equal(mine(x.sid).length, 1, "馬上追著傳的不算來過");
    she(x.sid, "哈囉", NOON + 4 * MIN); gone(x.sid, "她先傳");
    x = start(); retractChatMessage(x.said.id); gone(x.sid, "收回"); x = start(); deleteChatMessage(x.said.id); gone(x.sid, "刪掉");
    x = start(); editChatMessage(x.said.id, "先去忙了"); gone(x.sid, "改掉"); x = start(); he(x.sid, "我回來了", NOON + 10 * MIN); gone(x.sid, "已經來過");
    x = start(); she(x.sid, "很久以前說的", NOON - 9 * HOUR); syncSaidWakes(NOON + MIN); assert.equal(mine(x.sid).length, 1, "後來才補進來的舊訊息不算");
    const kept = loadChatSessions(); saveChatSessions([]); syncSaidWakes(NOON + MIN); assert.equal(mine(x.sid).length, 1, "聊天紀錄還沒讀進來"); saveChatSessions(kept);
    x = start(); cancelFollowUp(x.sid); assert.equal(mine(x.sid).length, 0, "她送出或打電話");
    x = start(); setSaidWakeOn(x.id, false); gone(x.sid, "關掉"); assert.equal(noteSaidWake(x.sid, NOON), null); assert.equal(isSaidWakeOn(x.id), false);
    x = start(); saveCharacters([{ ...loadCharacters()[0], id: "別人" }]); gone(x.sid, "角色刪掉");
    x = start(); beginRegenerate(x.sid, x.said.id); gone(x.sid, "重新生成"); he(x.sid, "先去忙", Date.now()); finishRegenerate(x.sid);
    assert.equal(noteSaidWake(x.sid), null); switchReplyVersion(x.sid, 0); assert.ok(noteSaidWake(x.sid, NOON), "換回說了會來的那版"); switchReplyVersion(x.sid, 1); gone(x.sid, "換版本");
});

test("在清單刪掉的那一句不會又記回來；App 關太久就不來了，沒過太久的補來", () => {
    const { sid } = room(); he(sid, "晚點再找你"); const wake = noteSaidWake(sid, NOON)!; forgetSaidWake(wake); dropSaidWakes(sid);
    assert.equal(noteSaidWake(sid, NOON), null);
    const late = room(); he(late.sid, "晚點再找你"); const again = noteSaidWake(late.sid, NOON + 6 * HOUR)!; assert.ok(again.fireAt > NOON + 6 * HOUR && again.fireAt < NOON + 7 * HOUR, "雲端代回的晚點才拉回來");
    syncSaidWakes(again.fireAt + 20 * HOUR); assert.equal(mine(late.sid).length, 1); syncSaidWakes(again.fireAt + 25 * HOUR); assert.equal(mine(late.sid).length, 0);
    const old = room(); he(old.sid, "晚點再找你"); assert.equal(noteSaidWake(old.sid, NOON + 30 * HOUR), null);
});

test("行程改了跟著改；她取消別的約定不會誤傷", () => {
    const { id, sid } = room(); plan(id, [["13:00", "14:00", "開會", "busy"]]); he(sid, "忙完找你"); const wake = noteSaidWake(sid, NOON)!;
    plan(id, [["13:00", "17:00", "開會", "busy"]]); syncSaidWakes(NOON + MIN, undefined, true);
    assert.equal(mine(sid)[0].fireAt - wake.fireAt, 3 * HOUR); syncPlanWakes(NOON + MIN); assert.equal(mine(sid).length, 1);
});

test("沉默規則不動；兩個快同時到只來一次", () => {
    const { id, sid } = room(), rule = (intervalMinutes: number) => ({ id: `idle_${sid}`, characterId: id, sessionId: sid, intervalMinutes, intent: "", consecutiveCount: 1, lastFiredAt: NOON - 9 * HOUR, createdAt: 1 });
    upsertIdleReconnectRule(rule(60)); he(sid, "一小時後找你"); assert.equal(noteSaidWake(sid, NOON), null, "沉默規則差不多時間會來");
    const before = JSON.stringify(loadIdleReconnectRules()); upsertIdleReconnectRule(rule(300)); assert.ok(noteSaidWake(sid, NOON));
    upsertIdleReconnectRule(rule(60)); syncSaidWakes(NOON + MIN); assert.equal(mine(sid).length, 0, "後來才設的也一樣"); assert.equal(JSON.stringify(loadIdleReconnectRules()), before);
});

test("到點：只送一次，接著剛才的話；來過以後她沒回，又說晚點就不再接著排", async () => {
    const { id, sid } = room(), now = Date.now(); she(sid, "你忙", now - 2 * MIN);
    startFollowUpService();
    try {
        he(sid, "半小時後找你", now); assert.equal(mine(sid).length, 1, "訊息存進去就記好");
        setModel(() => "弄好了\n\n晚點再跟你聊");
        mock.timers.enable({ apis: ["Date"], now: now + 60 * MIN });
        for (let i = 0; i < 60 && !loadChatMessages(sid).some(item => item.content === "弄好了"); i++) await new Promise(done => setTimeout(done, 200));
        await new Promise(done => setTimeout(done, 3500));
        const said = loadChatMessages(sid).filter(item => item.content === "弄好了");
        assert.deepEqual([said.length, Boolean(said[0]?.proactiveId), calls.length, mine(sid).length], [1, true, 1, 0]);
        assert.deepEqual(saidWakeDone().filter(item => item.sessionId === sid).map(item => item.came), [true]);
    } finally { stopFollowUpService(); mock.timers.reset(); }
    assert.ok(id);
});

test("全部暫停時不送；她在等的時候先傳了就不傳", async () => {
    const { sid } = room(), now = Date.now(); she(sid, "你忙", now - 2 * MIN); setModel(() => { she(sid, "我先說", Date.now()); return "弄好了"; });
    startFollowUpService();
    try {
        he(sid, "半小時後找你", now); setAutoApiPaused(true); mock.timers.enable({ apis: ["Date"], now: now + 60 * MIN });
        await new Promise(done => setTimeout(done, 3500)); assert.deepEqual([calls.length, mine(sid).length], [0, 1], "留著，恢復再來");
        setAutoApiPaused(false); for (let i = 0; i < 40 && !calls.length; i++) await new Promise(done => setTimeout(done, 200));
        await new Promise(done => setTimeout(done, 500)); assert.equal(calls.length, 1); assert.ok(!loadChatMessages(sid).some(item => item.content === "弄好了"));
    } finally { stopFollowUpService(); mock.timers.reset(); setAutoApiPaused(false); }
});

test("提示詞：有那句話、規則是禁止、沒有例句；設定頁那列、備份、舊資料", () => {
    const { id, sid } = room(); he(sid, "晚點再找你"); const wake = noteSaidWake(sid, NOON)!, text = buildSaidWakePrompt(wake, NOON + 2 * HOUR);
    assert.match(text, /約 2 小時前你跟.+說過「晚點再找你」/); assert.ok(SAID_WAKE_RULES.every(line => text.includes(line) && line.includes("禁止"))); assert.doesNotMatch(text, /例如|\{\{/);
    const row = () => listAutoApiFeatures().find(item => item.id === "said")!; assert.deepEqual([row().on, row().cost], [true, "來一次用 1 次 API"]);
    row().setPerson!(id, 0); assert.deepEqual([row().on, row().status], [false, "關"]); row().setPerson!(id, 1); assert.equal(row().on, true);
    const chat = JSON.stringify(DATA_MODULES.find(item => item.id === "chat")); assert.ok(chat.includes(SAID_WAKE_KEY) && chat.includes(TIMED_WAKE_SCHEDULES_KEY));
    const old = { id: "o", sessionId: "s", characterId: "c", fireAt: 1, createdAt: 1, delayMinutes: 1, intent: "x" };
    kvSet(TIMED_WAKE_SCHEDULES_KEY, JSON.stringify([old, wake, { ...old, id: "壞", source: "said" }])); assert.deepEqual(loadTimedWakeSchedules().map(item => item.id), ["o", wake.id]);
    kvSet(SAID_WAKE_KEY, "{壞"); assert.equal(isSaidWakeOn(id), true); assert.equal(kvGet(SAID_WAKE_KEY), "{壞");
});
