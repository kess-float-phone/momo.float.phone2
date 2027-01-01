// 一起排多個角色：分批、隔離、只補缺的、該留的留著（假模型）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, loadApiConfigs, loadWorldBooks, saveApiConfigs, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";
import { saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadCalendarWeekPlan, saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekStartIso, getWeekDates } from "../../lib/calendar-utils";
import { BATCH_MAX_SETTING_CHARS, buildBatchMessages, generateScheduleBatches, planScheduleBatches, splitBatchOutput } from "../../lib/calendar-batch";
import { buildCalendarTriggerInstruction, CALENDAR_ALIVE_RULES } from "../../lib/calendar-engine";

// 排日程走串流：假模型回 SSE
type Reply = string | { status: number };
const calls: string[] = [];
let model: () => Reply = () => "";
const setModel = (fn: () => Reply) => { model = fn; calls.length = 0; };
(globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
    calls.push(init.body);
    const reply = model();
    if (typeof reply !== "string") return new Response("bad key", { status: reply.status });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });
};

const next = new Date(); next.setDate(next.getDate() + 7);
const WEEK = getWeekStartIso(next); // 下週：整週七天，跟執行測試的時刻無關
const DATES = getWeekDates(WEEK);
const day = (code: string, date: string, tag: string) => [["07:00", "08:00"], ["08:00", "12:00"], ["12:00", "13:00"], ["13:00", "18:00"], ["19:00", "20:00"], ["21:00", "23:00"]]
    .map(([s, e], i) => `${code}|${date}|週一|${s}|${e}|家裡|📋|${tag}${i}|空閒|細節`).join("\n");
const week = (code: string, tag: string, dates = DATES) => dates.map(date => day(code, date, tag)).join("\n");
const itemsOf = (id: string) => loadCalendarWeekPlan("character", id, WEEK)?.items ?? [];

function setup(names: string[]) {
    newChar();
    saveUserIdentities([{ id: "u", name: "溫以寧" } as never]);
    const ids = names.map((_, i) => `b${i}`);
    saveCharacters(names.map((name, i) => ({ ...createCharacter({ name, persona: `${name}的人設`, avatar: null, tags: [] } as never), id: ids[i] })) as never);
    saveCharacterWorldGroups([{ id: "w", name: "世界", description: "雲嶺市", memberIds: ids, relations: [], createdAt: "", updatedAt: "" } as never]);
    for (const id of ids) saveCalendarWeekPlan({ id: `p${id}`, ownerType: "character", ownerId: id, weekStart: WEEK, updatedAt: "", items: [] } as never);
    return ids;
}

test("分批：整週七天一次 3 位，6 位兩次；不同 API 分開", () => {
    const ids = setup(["甲甲", "乙乙", "丙丙", "丁丁", "戊戊", "己己"]);
    assert.deepEqual(planScheduleBatches(ids, WEEK).map(plan => plan.members.length), [3, 3]);
    saveApiConfigs([...loadApiConfigs(), { ...loadApiConfigs()[0], id: "api2" }]);
    const config = loadBindingConfig();
    saveBindingConfig({ ...config, characterBindings: [{ characterId: ids[0], defaults: { apiConfigId: "api2" }, appOverrides: {} }] } as never);
    assert.equal(planScheduleBatches(["不存在"], WEEK).length, 0);
    assert.deepEqual(planScheduleBatches(ids, WEEK).map(plan => plan.members.length).sort(), [1, 2, 3]);
    saveBindingConfig(config);
});

test("批次沒帶最近對話，就不叫他參考最近聊天；單人排程照舊", () => {
    const [plan] = planScheduleBatches(setup(["甲甲", "乙乙"]), WEEK);
    const text = JSON.stringify(buildBatchMessages(plan, WEEK));
    assert.ok(text.includes("要符合你們目前的關係。") && !text.includes("最近聊天的內容"));
    assert.ok(CALENDAR_ALIVE_RULES.join("").includes("目前的關係和最近聊天的內容"));
});

test("隔離：私聊、約定、手動事項的內容都不進合併的提示詞", () => {
    const ids = setup(["甲甲", "乙乙"]);
    saveChatSessions([...loadChatSessions(), { id: "sb", contactId: ids[0], isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    pushChatMessage({ sessionId: "sb", role: "user", content: "我偷偷告訴你我懷孕的祕密" } as never);
    const base = { weekday: "", location: "祕密基地", colorKey: "blue", createdAt: "", updatedAt: "" };
    saveCalendarWeekPlan({ id: "x", ownerType: "character", ownerId: ids[0], weekStart: WEEK, updatedAt: "", items: [
        { ...base, id: "m", date: DATES[1], startTime: "18:00", endTime: "20:00", title: "跟溫以寧吃紀念日晚餐", source: "generated", kind: "meetup" },
        { ...base, id: "h", date: DATES[2], startTime: "09:00", endTime: "10:00", title: "手動寫的私事", source: "manual" },
    ] } as never);
    const text = JSON.stringify(buildBatchMessages(planScheduleBatches(ids, WEEK)[0], WEEK));
    for (const secret of ["祕密基地", "懷孕", "紀念日", "手動寫的私事"]) assert.ok(!text.includes(secret), secret);
    // 名字只用來講明「使用者」是誰，不會帶出跟她有關的事
    assert.equal(text.split("溫以寧").length - 1, 2);
    assert.ok(text.includes("使用者就是「溫以寧」，人設、世界設定裡寫到溫以寧都是同一個人。"));
    assert.ok(text.includes(`${DATES[1]} 18:00-20:00`), "只寫時段已有安排");
    assert.ok(text.includes("甲甲的人設") && text.includes("雲嶺市"));
});

test("一次呼叫排好兩位，各存各的；約好的、手動的留著", async () => {
    const ids = setup(["甲甲", "乙乙"]);
    const base = { weekday: "", location: "", colorKey: "blue", createdAt: "", updatedAt: "", date: DATES[0] };
    saveCalendarWeekPlan({ id: "x", ownerType: "character", ownerId: ids[0], weekStart: WEEK, updatedAt: "", items: [
        { ...base, id: "keep", startTime: "19:00", endTime: "20:00", title: "約好的晚餐", source: "generated", kind: "meetup" },
        { ...base, id: "old", startTime: "09:00", endTime: "10:00", title: "舊的", source: "generated" },
    ] } as never);
    setModel(() => `${week("A", "甲")}\n${week("B", "乙")}\nB|未完：模型沒組完\n【排完】`);
    const { calls: used, progress } = await generateScheduleBatches(ids, WEEK);
    assert.equal(used, 1);
    assert.equal(calls.length, 1);
    assert.deepEqual(Object.values(progress).map(state => state.status), ["done", "done"]);
    const a = itemsOf(ids[0]);
    assert.ok(a.every(item => !item.title.startsWith("乙")) && itemsOf(ids[1]).every(item => item.title.startsWith("乙")));
    assert.ok(a.some(item => item.id === "keep") && !a.some(item => item.id === "old"));
    assert.ok(!a.some(item => item.date === DATES[0] && item.startTime === "19:00" && item.title.startsWith("甲")), "不疊在約好的上面");
});

test("寫到一半斷掉：只補缺的人和日子，最多一次；第一位不重排", async () => {
    const ids = setup(["甲甲", "乙乙"]);
    let n = 0;
    setModel(() => ++n === 1 ? `${week("A", "甲")}\n${week("B", "乙", DATES.slice(0, 2))}` : `${week("A", "補", DATES.slice(2))}\n【排完】`);
    const { calls: used, progress } = await generateScheduleBatches(ids, WEEK);
    assert.equal(used, 2);
    assert.ok(!calls[1].includes("甲甲的人設"), "排好的人不再放進第二次");
    assert.equal(progress[ids[1]].status, "done");
    assert.ok(itemsOf(ids[0]).every(item => item.title.startsWith("甲")));
    assert.deepEqual([...new Set(itemsOf(ids[1]).map(item => item.date))].sort(), DATES);
});

test("API 失敗：不重試、原本的日程不動", async () => {
    const ids = setup(["甲甲"]);
    saveCalendarWeekPlan({ id: "x", ownerType: "character", ownerId: ids[0], weekStart: WEEK, updatedAt: "", items: [{ id: "old", weekday: "", location: "", colorKey: "blue", createdAt: "", updatedAt: "", date: DATES[0], startTime: "09:00", endTime: "10:00", title: "舊的", source: "generated" }] } as never);
    setModel(() => ({ status: 401 }));
    const { calls: used, progress } = await generateScheduleBatches(ids, WEEK);
    assert.equal(used, 1);
    assert.equal(progress[ids[0]].status, "failed");
    assert.deepEqual(itemsOf(ids[0]).map(item => item.id), ["old"]);
});

test("沒寫代號的行丟掉，不猜是誰的", () => {
    assert.deepEqual(splitBatchOutput("A|x\n2026-01-01|y\nC|z\n【B】|w", 2), ["x", "w"]);
});

/** 每位各綁一本自己的世界書：長長的常駐設定，交通方式排最後 */
function bindOwnBooks(ids: string[], filler: number) {
    const entry = (id: string, content: string, order: number) => ({ id, key: "", content, constant: true, disable: false, insertion_order: order });
    const books = loadWorldBooks();
    const config = loadBindingConfig();
    saveWorldBooks([...books, ...ids.map(id => ({ id: `own_${id}`, name: id, entries: [entry(`${id}1`, "設".repeat(filler), 10), entry(`${id}2`, `{{char}}自己開飛行器${id}號，不搭接駁車`, 99)] }))] as never);
    saveBindingConfig({ ...config, characterBindings: ids.map(id => ({ characterId: id, defaults: { worldBookIds: [`own_${id}`] }, appOverrides: {} })) } as never);
    return () => { saveWorldBooks(books); saveBindingConfig(config); };
}

test("常駐設定很長：排最後的交通方式仍整條送到，而且只在他自己那段", () => {
    const ids = setup(["甲甲", "乙乙"]);
    const restore = bindOwnBooks(ids, 6000);
    const plans = planScheduleBatches(ids, WEEK);
    assert.equal(plans.length, 1, "一般長度不多花呼叫");
    const [system, user] = buildBatchMessages(plans[0], WEEK).map(message => String(message.content));
    const [a, b] = [system.slice(system.indexOf("【A】"), system.indexOf("【B】")), system.slice(system.indexOf("【B】"))];
    assert.ok(a.includes(`甲甲自己開飛行器${ids[0]}號，不搭接駁車`) && !a.includes(`${ids[1]}號`));
    assert.ok(b.includes(`乙乙自己開飛行器${ids[1]}號，不搭接駁車`) && !b.includes(`${ids[0]}號`));
    assert.ok(user.includes("設定寫了不搭、不用的交通工具，禁止安排") && user.includes("以設定為準") && !user.includes("搭捷運去公司"));
    restore();
});

test("設定加起來太長：少排一位、多分一次，不切斷", () => {
    const ids = setup(["甲甲", "乙乙"]);
    const restore = bindOwnBooks(ids, Math.ceil(BATCH_MAX_SETTING_CHARS * 0.6));
    const plans = planScheduleBatches(ids, WEEK);
    assert.deepEqual(plans.map(plan => plan.members.length), [1, 1]);
    for (const plan of plans) assert.ok(JSON.stringify(buildBatchMessages(plan, WEEK)).includes("不搭接駁車"));
    restore();
});

test("單人排也有同一條交通與以設定為準的規則", () => {
    const text = buildCalendarTriggerInstruction("甲甲", DATES);
    assert.ok(text.includes("交通方式照他自己的人設和世界書") && text.includes("禁止照抄舊的寫法"));
});

test("共用的世界書也整份送，只送一次；補排那次同樣完整", async () => {
    const ids = setup(["甲甲", "乙乙", "丙丙"]);
    const books = loadWorldBooks();
    const config = loadBindingConfig();
    saveWorldBooks([...books, { id: "shared", name: "s", entries: [{ id: "s1", key: "", content: "界".repeat(9000), constant: true, disable: false, insertion_order: 1 }, { id: "s2", key: "", content: "這座城沒有地面交通", constant: true, disable: false, insertion_order: 99 }] }] as never);
    saveBindingConfig({ ...config, characterBindings: ids.map(id => ({ characterId: id, defaults: { worldBookIds: ["shared"] }, appOverrides: {} })) } as never);
    let n = 0;
    setModel(() => ++n === 1 ? `${week("A", "甲")}\n${week("B", "乙")}\n${week("C", "丙", DATES.slice(0, 3))}` : `${week("A", "補", DATES.slice(3))}\n【排完】`);
    const { calls: used } = await generateScheduleBatches(ids, WEEK);
    assert.equal(used, 2);
    for (const body of calls) assert.equal(body.split("這座城沒有地面交通").length - 1, 1);
    assert.ok(calls[1].includes("丙丙的人設") && !calls[1].includes("甲甲的人設"));
    saveWorldBooks(books); saveBindingConfig(config);
});
