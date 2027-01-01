// 她改口、取消，當下就算數：提示詞裡寫明舊的是以前的說法，日程和提醒一起跟上；整理後標成過去，字不改、不刪。
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { loadChatSessions, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { formatCoreMemories, formatLongTermMemories } from "../../lib/memory-injector";
import { saveUserIdentities, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";
import { correctionLines, hitsIn, readCorrection } from "../../lib/her-corrections";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadOwnerCalendarPlans, upsertCalendarScheduleItem, buildCalendarScheduleMarker } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadTimedWakeSchedules, saveTimedWakeSchedule } from "../../lib/timed-wake-storage";
import { syncPlanWakes } from "../../lib/plan-wakes";
import { specialDaysAhead } from "../../lib/his-letters";
import { settleCancelledPlans } from "../../lib/cancelled-plans";
import { isPinned } from "../../lib/memory-rooms";

const DAY = 86_400_000;
beforeEach(() => {
    saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
    const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1" }; saveBindingConfig(binding);
});
let tick = 0;
const say = (sid: string, content: string, role: "user" | "assistant" = "user") => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(Date.now() - 60_000 + (tick += 10)).toISOString() } as never);
const pinned = (days = 5) => ({ pinnedUntil: new Date(Date.now() + days * DAY).toISOString() });
const sent = async (id: string, history: object[] = []) => {
    const long = await retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history: history as never }), core = await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig());
    return { long: formatLongTermMemories(long), core: formatCoreMemories(core), lines: correctionLines(history as never, id, hitsIn(id, [...long, ...core])).join("\n") };
};
const read = (content: string, before: string[] = []) => readCorrection({ id: "m", role: "user", content, createdAt: "2026-12-28T00:00:00Z" }, before);

test("分得出取消、更正、只有這次、說的是別人", () => {
    assert.equal(read("考試取消了")?.kind, "cancel");
    assert.equal(read("老師說考試取消了，好開心")?.kind, "cancel");
    assert.equal(read("我們不去了，下雨")?.kind, "cancel");
    assert.deepEqual([read("怕打雷的是我妹")?.scope, read("不吃蔥的是我妹妹啦")?.scope, read("怕打雷的不是我")?.scope], ["other", "other", "other"]);
    assert.deepEqual([read("今天不要蔥")?.scope, read("我以後都不吃蔥")?.scope], ["today", "now"]);
    assert.equal(read("我說錯了，是週六")?.sure, true);
});

test("開玩笑、反問、引用、別人的事、故事裡的事、還在想的：都不是更正", () => {
    for (const text of ["考試取消了，騙你的啦", "跟你開玩笑，考試取消了", "考試取消了嗎？", "難道考試取消了", "如果考試取消了就好了", "我想取消考試", "考試可能取消了",
        "他傳「考試取消了」給我", "我朋友說她不去了", "我朋友的考試取消了", "我妹的考試取消了", "小說裡他們的婚禮取消了", "我夢到考試取消了", "這部電影裡他說婚約取消了", "考試沒有取消", "我取消訂閱了", "鑰匙不見了", "好累", "嗯"])
        assert.equal(read(text), null, text);
});

test("沒有更正：想起來的和要加的規則都是空的", async () => {
    const { id, sid } = newChar();
    await put(id, "a", "小滿怕打雷，要人陪");
    await put(id, "b", "小滿週五考試", { metadata: pinned() });
    const history = [say(sid, "今天吃了麵"), say(sid, "好吃嗎", "assistant"), say(sid, "我不喜歡下雨")];
    const got = await sent(id, history);
    assert.equal(got.lines, ""); assert.doesNotMatch(got.long + got.core, /後來/);
});

test("「怕打雷的是我妹」：當下就寫明是別人的事，存的一個字不改", async () => {
    const { id, sid } = newChar();
    await put(id, "a", "小滿怕打雷，打雷時要人陪", { category: "preference" });
    await put(id, "b", "小滿喜歡貓", { category: "preference" });
    const got = await sent(id, [say(sid, "要打雷了，我陪妳", "assistant"), say(sid, "怕打雷的是我妹啦")]);
    assert.match(got.long, /怕打雷，打雷時要人陪（小滿後來說那是別人的事，不是小滿自己）/);
    assert.match(got.long, /小滿喜歡貓$/m);
    assert.match(got.lines, /說的是別人，不是小滿自己/);
    assert.equal((await loadMemoryEntries(id)).find(entry => entry.id === "a")!.content, "小滿怕打雷，打雷時要人陪");
});

test("以後都、只有今天、別人：三句結果不同", async () => {
    const run = async (text: string) => {
        const { id, sid } = newChar();
        await put(id, "a", "小滿喜歡吃蔥，湯麵都要加蔥", { category: "preference" });
        return sent(id, [say(sid, "麵好了", "assistant"), say(sid, text)]);
    };
    const always = await run("我以後都不吃蔥"), today = await run("今天不要加蔥"), other = await run("喜歡吃蔥的是我妹");
    assert.match(always.long, /以前的說法；小滿後來說「我以後都不吃蔥」/); assert.match(always.lines, /從現在起都照新的/);
    assert.doesNotMatch(today.long, /後來/); assert.match(today.lines, /只說這一次/);
    assert.match(other.long, /那是別人的事/); assert.match(other.lines, /說的是別人/);
});

test("只是這一次的事，不會把一直都這樣的記憶標成過去", async () => {
    for (const text of ["我昨天沒喝咖啡", "我還沒喝咖啡", "我今天沒喝咖啡", "我不想喝咖啡", "我現在不想喝咖啡", "晚上不要喝咖啡好了"]) {
        const { id, sid } = newChar();
        await put(id, "a", "小滿喜歡喝咖啡，每天都要喝咖啡", { category: "preference" });
        const got = await sent(id, [say(sid, "早", "assistant"), say(sid, text)]);
        assert.doesNotMatch(got.long, /以前的說法/, text); assert.doesNotMatch(got.lines, /從現在起/, text);
    }
});

test("以前不吃、現在喜歡了；不是 A 是 B", async () => {
    const { id, sid } = newChar();
    await put(id, "a", "小滿不吃香菜", { category: "preference" });
    await put(id, "b", "小滿的生日是 3/15", { category: "preference" });
    const first = await sent(id, [say(sid, "我以前不吃香菜，現在喜歡了")]);
    assert.match(first.long, /小滿不吃香菜（這是以前的說法/); assert.match(first.lines, /在更正/);
    const second = await sent(id, [say(sid, "我生日不是3/15，是3/5")]);
    assert.match(second.long, /生日是 3\/15.*（這是以前的說法/);
});

test("考試取消了：便利貼、核心、常駐約定都寫明，隔天沒再說也還算數；後來說沒取消就恢復", async () => {
    const { id, sid } = newChar();
    await put(id, "pin", "小滿週五考試", { metadata: pinned() });
    await put(id, "past", "小滿說上次考試考了八十五分", { createdAt: new Date(Date.now() - 40 * DAY).toISOString() });
    const at = new Date(Date.now() - 2 * DAY).toISOString();
    await put(id, `mem_cog_${id}_promises`, "陪小滿準備考試；週日打電話", { type: "cognition", createdAt: at, updatedAt: at, metadata: { block: "promises", items: [{ text: "陪小滿準備考試" }, { text: "週日打電話" }] } });
    const got = await sent(id, [say(sid, "考試取消了！")]);
    assert.match(got.core, /小滿週五考試.*（小滿後來取消了這件事：禁止再催、再約、再提醒）/);
    assert.match(got.core, /陪小滿準備考試（小滿後來取消了這件事[^；]*；週日打電話$/m);
    assert.doesNotMatch(got.long, /八十五分（/);
    assert.match(got.lines, /在取消一件事/);
    const later = await sent(id, [say(sid, "早"), say(sid, "早安", "assistant")]);
    assert.match(later.core, /後來取消了/); assert.equal(later.lines, "", "規則只貼那一輪");
    say(sid, "考試沒有取消，照常考");
    assert.doesNotMatch((await sent(id)).core, /後來取消了/);
});

test("取消後說是開玩笑、或把那句收回：當作沒取消", async () => {
    const { id, sid } = newChar();
    await put(id, "pin", "小滿週五考試", { metadata: pinned() });
    const said = say(sid, "考試取消了"); assert.match((await sent(id)).core, /後來取消了/);
    say(sid, "騙你的"); assert.doesNotMatch((await sent(id)).core, /後來取消了/);
    const again = say(sid, "真的，考試取消了"); void said; assert.match((await sent(id)).core, /後來取消了/);
    retractChatMessage(again.id); assert.doesNotMatch((await sent(id)).core, /後來取消了/);
});

const md = (days: number) => { const at = new Date(Date.now() + days * DAY); return `${at.getMonth() + 1}/${at.getDate()}`; };
test("對不上是哪一件：兩場考試都不動，只叫他問一句；講了是哪場就只動那場", async () => {
    const { id, sid } = newChar();
    await put(id, "en", `小滿 ${md(3)} 考英文考試`, { metadata: pinned() });
    await put(id, "car", `小滿 ${md(10)} 考駕照考試`, { metadata: pinned(12) });
    const got = await sent(id, [say(sid, "考試取消了")]);
    assert.doesNotMatch(got.core, /後來取消/); assert.match(got.lines, /看不出改的是哪一件，就自然問一句/);
    const one = await sent(id, [say(sid, "駕照考試取消了")]);
    assert.match(one.core, /駕照考試.*後來取消/); assert.equal(one.core.match(/後來取消/g)?.length, 1);
});

const later = (days: number) => { const at = new Date(Date.now() + days * DAY); return { date: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`, week: getWeekStartIso(at) }; };
const plan = (id: string, title: string, over: object = {}, days = 2) => { const { date, week } = later(days); upsertCalendarScheduleItem("character", id, week, { id: `${id}_${title}`, date, startTime: "19:00", endTime: "21:00", location: "海邊", title, source: "generated", kind: "meetup", createdAt: new Date(Date.now() - DAY).toISOString(), ...over } as never); return week; };
const titles = (id: string) => loadOwnerCalendarPlans("character", id).flatMap(item => item.items).map(item => item.title);

test("取消約定：只動講到的那件，別的行程、別的提醒、她自己的都不動", () => {
    const { id, sid } = newChar();
    const week = plan(id, "和小滿看海"); plan(id, "自己健身", { kind: undefined }); plan(id, "跟小滿看海拍照", { source: "manual" });
    const wake = (key: string, over: object = {}) => saveTimedWakeSchedule({ id: key, sessionId: `${sid}_${key}`, characterId: id, fireAt: Date.now() + DAY, createdAt: Date.now() - DAY, delayMinutes: 60, intent: "提醒小滿要去看海", ...over } as never);
    wake("free"); wake("hers", { source: "user" }); wake("other", { intent: "問小滿作業寫完沒" });
    assert.deepEqual(syncPlanWakes().removed, []);
    say(sid, "看海取消了，那天要加班");
    const { held, removed } = syncPlanWakes();
    assert.deepEqual([held.map(item => item.id), removed], [["free"], []]);
    assert.deepEqual(loadTimedWakeSchedules().filter(item => item.characterId === id && !item.cancelled).map(item => item.id).sort(), ["hers", "other"]);
    assert.deepEqual(titles(id).sort(), ["和小滿看海", "自己健身", "跟小滿看海拍照"].sort());
    const marker = buildCalendarScheduleMarker("character", id, week);
    assert.match(marker, /和小滿看海【已經說取消了/); assert.match(marker, /看海拍照【已經說取消了，禁止再催或當成要去】/);
    assert.equal(settleCancelledPlans(id), false);
});

test("她行事曆上的不刪，只是不拿來寫信催", () => {
    const { id, sid } = newChar();
    const { date, week } = later(3);
    upsertCalendarScheduleItem("user", "self", week, { id: `u_${id}`, date, startTime: "09:00", endTime: "10:00", location: "", title: "期末考試", source: "manual", createdAt: new Date(Date.now() - DAY).toISOString() } as never);
    const before = specialDaysAhead(id, "小滿", { his: "", hers: "" });
    say(sid, "期末考試取消了");
    assert.ok(!specialDaysAhead(id, "小滿", { his: "", hers: "" }).some(text => text.includes("期末考試")), before.join());
    assert.ok(loadOwnerCalendarPlans("user", "self").flatMap(item => item.items).some(item => item.id === `u_${id}`));
});

test("真的組出私聊提示詞：規則緊貼在後段，提醒寫明取消；沒更正時完全沒有這段", async () => {
    const { id, sid } = newChar();
    await put(id, "pin", "小滿週五考試", { metadata: pinned() });
    const session = loadChatSessions().find(item => item.id === sid)!;
    const history = [say(sid, "妳準備得怎麼樣", "assistant"), say(sid, "有點累")];
    const plain = JSON.stringify((await buildChatPromptMessages(session, history)).llmMessages);
    assert.doesNotMatch(plain, /剛剛改口|後來取消/);
    const { llmMessages } = await buildChatPromptMessages(session, [...history, say(sid, "好喔", "assistant"), say(sid, "考試取消了")]);
    const at = llmMessages.findIndex(item => typeof item.content === "string" && item.content.startsWith("### 小滿剛剛改口"));
    assert.ok(at > llmMessages.map(item => item.role).lastIndexOf("user"), "在最新訊息後面");
    assert.match(JSON.stringify(llmMessages), /小滿週五考試.{0,80}小滿後來取消了這件事/);
});

test("只跟甲說的，乙不知道；群裡說的，在場的都知道", async () => {
    const { id, sid } = newChar();
    await put(id, "pin", "小滿週五考試", { metadata: pinned() });
    await put("other_char", "pin2", "小滿週五考試", { metadata: pinned() });
    say(sid, "考試取消了");
    assert.match((await sent(id)).core, /後來取消/); assert.doesNotMatch((await sent("other_char")).core, /後來取消/);
});

