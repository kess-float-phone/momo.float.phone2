// 各 App 說法一致：日程改了、取消了、約好了，狀態、此刻、私聊、群聊、朋友圈、日記要講同一件事；
// 群聊共用段落不能洩漏別人跟她的約定。用同一套她的假資料走真正的組裝入口，時間固定在週三 14:30。
process.env.TZ = "Asia/Taipei";
import "./helpers/env";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import "./helpers/fake-idb";
import { XIA, herHistory, installFakeNetwork, setupHer, textOf } from "./helpers/her-setup";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import type { CalendarScheduleItem } from "../../lib/calendar-types";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { previewMomentsPostPrompt } from "../../lib/moments-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { CALENDAR_UPDATED_EVENT, buildCalendarScheduleMarker, deleteCalendarScheduleItem, loadCalendarWeekPlan, loadOwnerCalendarPlans, replaceCalendarWeekItems, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { describeScheduleNow } from "../../lib/schedule-now";
import { SCHEDULE_CHANGES_KEY } from "../../lib/schedule-changes";
import { buildRelatedScheduleLines, syncSharedSchedule } from "../../lib/schedule-relations";
import { getPresence } from "../../lib/char-presence";
import { getRoutineState, isSleepTitle, loadScheduleHints, type CharRoutine } from "../../lib/char-routine";
import { executeToolCalls } from "../../lib/tool-executor";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { editChatMessage, loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { acceptFloatInvite, FLOAT_INVITES_KEY, getLiveFloatInvite } from "../../lib/float-invites";
import { NOW_CACHE_KEY, readNowCache, textMark } from "../../lib/now-moment";
import { CALENDAR_MANAGEMENT_CAPABILITY_ID, loadInternalCapabilities, saveInternalCapabilities } from "../../lib/internal-capability-storage";
import { addMomentComment, addMomentPost, loadMomentPosts, saveMomentPosts } from "../../lib/moments-storage";
import { kvSet } from "../../lib/kv-db";

const NOW = Date.parse("2026-12-23T14:30:00+08:00");
const WEEK = "2026-12-21";
const NEXT_WEEK = "2026-12-28";
const SHEN = "c_0"; // 沈星回
let env: Awaited<ReturnType<typeof setupHer>>;
const all = (msgs: LLMMessage[]) => msgs.map(textOf).join("\n");
const item = (over: Partial<CalendarScheduleItem>) => ({
    date: "2026-12-23", startTime: "14:00", endTime: "15:30", location: "", title: "", source: "generated" as const,
    createdAt: new Date(NOW - 86_400_000).toISOString(), ...over,
});
const put = (over: Partial<CalendarScheduleItem>, week = WEEK, who = XIA) => upsertCalendarScheduleItem("character", who, week, item(over));
const find = (id: string, who = XIA) => loadOwnerCalendarPlans("character", who).flatMap(p => p.items).find(i => i.id === id);
const tool = (name: string, args: Record<string, unknown>) => executeToolCalls([{ name, args } as never], { characterId: XIA, appId: "chat", sourceEngine: "chat", sessionId: env.priv.id } as never);

const privateText = async () => all((await buildChatPromptMessages(env.priv as never, herHistory(env.priv.id, NOW).slice(-6) as never, { appTags: ["chat", "text"] } as never)).llmMessages);
const groupText = async () => all((await previewGroupPromptPayload(env.group as never, herHistory(env.group.id, NOW).slice(-6).map(m => m.role === "assistant" ? { ...m, senderCharacterId: SHEN } : m) as never)).messages);
const momentsText = async () => all((await previewMomentsPostPrompt(XIA))!.messages);
const diaryText = async () => all((await previewDiaryEntryPromptPayload(XIA, [])).messages);

before(async () => {
    mock.timers.enable({ apis: ["Date"], now: NOW });
    installFakeNetwork([]);
    env = await setupHer(NOW);
    saveInternalCapabilities(loadInternalCapabilities().map(c => c.id === CALENDAR_MANAGEMENT_CAPABILITY_ID ? { ...c, enabled: true, mode: "visible" } as never : c));
});
beforeEach(() => {
    for (const who of [XIA, SHEN]) for (const week of [WEEK, NEXT_WEEK]) replaceCalendarWeekItems("character", who, week, []);
    kvSet(SCHEDULE_CHANGES_KEY, "{}");
});

test("日程排了休假：狀態、私聊、群聊、朋友圈都不再說他在上班（作息習慣 9～18 點值勤）", async () => {
    assert.equal(getPresence(XIA)?.label, "忙碌");
    put({ id: "a", location: "咖啡館", title: "休假喝咖啡", availability: "free" });
    assert.equal(getPresence(XIA)?.label, "線上");
    for (const [name, text] of [["私聊", await privateText()], ["群聊", await groupText()], ["朋友圈", await momentsText()]]) {
        assert.ok(!text.includes("正在忙（艦橋值勤"), `${name}還說在值勤`);
        assert.ok(text.includes("@咖啡館 休假喝咖啡"), name);
    }
});

test("日程標勿擾或忙碌：狀態和「此刻」寫的是那件事，不是習慣裡的上班", async () => {
    put({ id: "a", location: "會議室", title: "跨艦會議", availability: "dnd" });
    const presence = getPresence(XIA);
    assert.deepEqual([presence?.label, presence?.doing], ["勿擾", "跨艦會議"]);
    assert.ok((await privateText()).includes("狀態：正在忙（跨艦會議，到約 15:30）"));
    put({ id: "a", location: "會議室", title: "跨艦會議", availability: "busy" });
    assert.equal(getPresence(XIA)?.label, "忙碌");
});

test("改時間地點：忙不忙、約好的標記留著；換了地點細節才拿掉；換了別的事就都不留", () => {
    put({ id: "a", location: "會議室", title: "開會", availability: "dnd", agreed: true, detail: "坐在窗邊" });
    upsertCalendarScheduleItem("character", XIA, WEEK, { id: "a", date: "2026-12-23", startTime: "16:00", endTime: "17:00", location: "會議室", title: "開會", source: "manual" });
    assert.deepEqual([find("a")?.availability, find("a")?.agreed, find("a")?.detail], ["dnd", true, "坐在窗邊"]);
    upsertCalendarScheduleItem("character", XIA, WEEK, { id: "a", date: "2026-12-23", startTime: "16:00", endTime: "17:00", location: "大廳", title: "開會", source: "manual" });
    assert.deepEqual([find("a")?.availability, find("a")?.detail], ["dnd", undefined]);
    upsertCalendarScheduleItem("character", XIA, WEEK, { id: "a", date: "2026-12-23", startTime: "16:00", endTime: "17:00", location: "大廳", title: "在家休息", source: "manual" });
    assert.equal(find("a")?.availability, undefined);
});

test("改期、取消：每個 App 都知道原本和現在；改回原樣就不提；剛新增就改的不算", async () => {
    put({ id: "m", date: "2026-12-25", location: "美術館", title: "和小美看展", kind: "meetup", source: "manual" });
    // 搬到下週：先刪再加
    deleteCalendarScheduleItem("character", XIA, WEEK, "m");
    put({ id: "m", date: "2026-12-28", startTime: "19:00", endTime: "21:00", location: "電影院", title: "和小美看展", kind: "meetup", source: "manual" }, NEXT_WEEK);
    const moved = "- 和小美看展：原本 2026-12-25 14:00-15:30 @美術館，現在改成 2026-12-28 19:00-21:00 @電影院";
    for (const text of [await privateText(), await groupText(), await momentsText(), await diaryText()]) {
        assert.ok(text.includes(moved));
        assert.ok(text.includes("之後已經約好的：2026-12-28 週一 19:00-21:00 @電影院 和小美看展"), "下週約好的也看得到");
    }
    deleteCalendarScheduleItem("character", XIA, NEXT_WEEK, "m");
    const cancelled = await privateText();
    assert.ok(cancelled.includes("- 和小美看展：原本 2026-12-25 14:00-15:30 @美術館，已經取消") && !cancelled.includes("之後已經約好的"));
    put({ id: "m", date: "2026-12-25", location: "美術館", title: "和小美看展", kind: "meetup", source: "manual" });
    assert.ok(!(await privateText()).includes("改過的安排"));
    put({ id: "typo", title: "打錯", createdAt: new Date(NOW - 1000).toISOString() });
    deleteCalendarScheduleItem("character", XIA, WEEK, "typo");
    assert.ok(!(await privateText()).includes("打錯"));
});

test("改動紀錄：後來整週重排、那一項不在了就不提；過去的日子不提；看舊的週不帶", () => {
    put({ id: "x", date: "2026-12-24", title: "練跑" });
    put({ id: "x", date: "2026-12-24", startTime: "16:00", endTime: "17:00", title: "練跑" });
    assert.ok(buildCalendarScheduleMarker("character", XIA, WEEK).includes("改過的安排"));
    assert.ok(!buildCalendarScheduleMarker("character", XIA, "2026-12-14").includes("改過的安排"));
    replaceCalendarWeekItems("character", XIA, WEEK, []);
    assert.ok(!buildCalendarScheduleMarker("character", XIA, WEEK).includes("改過的安排"));
    put({ id: "old", date: "2026-12-21", title: "週一的事" });
    deleteCalendarScheduleItem("character", XIA, WEEK, "old");
    assert.ok(!buildCalendarScheduleMarker("character", XIA, WEEK).includes("週一的事"));
});

test("約好的時間過了：提醒不能當成已經一起做過；還沒到就不提", () => {
    const note = "沒提過就禁止說成已經一起做過";
    put({ id: "m", date: "2026-12-24", title: "和小美看展", kind: "meetup", source: "manual" });
    assert.ok(!buildCalendarScheduleMarker("character", XIA, WEEK).includes(note));
    put({ id: "m", date: "2026-12-22", title: "和小美看展", kind: "meetup", source: "manual" });
    assert.ok(buildCalendarScheduleMarker("character", XIA, WEEK).includes(note));
});

test("跨年：12/31 的約改到 1/2，兩邊年份都對", () => {
    mock.timers.setTime(Date.parse("2026-12-30T12:00:00+08:00"));
    try {
        put({ id: "ny", date: "2026-12-31", title: "和小美跨年", kind: "meetup", source: "manual" }, NEXT_WEEK);
        put({ id: "ny", date: "2027-01-02", title: "和小美跨年", kind: "meetup", source: "manual" }, NEXT_WEEK);
        const text = buildCalendarScheduleMarker("character", XIA, NEXT_WEEK);
        assert.ok(text.includes("2027-01-02 週六：14:00-15:30") && text.includes("原本 2026-12-31 14:00-15:30，現在改成 2027-01-02 14:00-15:30"));
    } finally {
        mock.timers.setTime(NOW);
    }
});

test("群聊隔離：他跟她約的事，共用段落只寫有私人安排；完整內容只在他自己的成員區塊", async () => {
    put({ id: "m", endTime: "16:00", location: "美術館", title: "和小美看展", kind: "meetup", source: "manual", availability: "busy", detail: "買了花要給小美" });
    const msgs = (await previewGroupPromptPayload(env.group as never, herHistory(env.group.id, NOW).slice(-4) as never)).messages;
    const outside = all(msgs).replace(/<member name="夏以晝">[\s\S]*?<\/member>/g, "");
    assert.ok(all(msgs).includes("和小美看展"), "他自己的區塊要有");
    for (const secret of ["看展", "美術館", "買了花"]) assert.ok(!outside.includes(secret), `共用段落洩漏「${secret}」`);
    assert.ok(outside.includes("夏以晝：14:00-16:00 @未定 有私人安排") && outside.includes("夏以晝：正在忙（有私人安排，到約 16:00）"));
    // 結束之後的空檔：不說上一項是什麼、也不說他人在哪
    mock.timers.setTime(NOW + 2 * 3_600_000);
    try {
        const later = all((await previewGroupPromptPayload(env.group as never, [] as never)).messages).replace(/<member name="夏以晝">[\s\S]*?<\/member>/g, "");
        assert.ok(!later.includes("美術館") && !later.includes("看展") && !later.includes("上一項：") && later.includes("這個時段沒有排事"), "全群共用的只寫現在有沒有事，結束的、之後的留在他自己的區塊");
    } finally {
        mock.timers.setTime(NOW);
    }
});

test("排別人的日程：他跟她約好的線上活動、只叫後兩個字的，都不會寫給別的角色", () => {
    const lines = () => buildRelatedScheduleLines(SHEN, WEEK, ["2026-12-24"], "林小美").join("\n");
    put({ id: "p", date: "2026-12-24", title: "整理裝備" });
    put({ id: "q", date: "2026-12-24", startTime: "20:00", endTime: "21:00", title: "連線打遊戲", agreed: true });
    put({ id: "r", date: "2026-12-24", startTime: "21:00", endTime: "22:00", title: "挑禮物給小美" });
    assert.ok(/夏以晝：忙/.test(lines()) && !lines().includes("整理裝備"), "他們同一個群，只知道對方那段時間在忙");
    assert.ok(!lines().includes("連線打遊戲") && !lines().includes("小美"));
});

test("兩個角色一起的事：一邊改時間地點，另一邊跟著改、忙不忙留著；取消也一起；只是剛好同時間的不動", () => {
    put({ id: "x1", date: "2026-12-24", location: "食堂", title: "和沈星回吃飯" });
    put({ id: "s1", date: "2026-12-24", location: "食堂", title: "跟夏以晝吃飯", availability: "busy" }, WEEK, SHEN);
    put({ id: "s2", date: "2026-12-24", startTime: "18:00", endTime: "19:00", title: "自己看書" }, WEEK, SHEN);
    const prev = find("x1")!;
    assert.deepEqual(syncSharedSchedule(XIA, prev, { date: "2026-12-29", startTime: "18:00", endTime: "19:00", location: "港口" }), ["沈星回"]);
    const twin = find("s1", SHEN)!;
    assert.deepEqual([twin.date, twin.weekday, twin.startTime, twin.location, twin.availability], ["2026-12-29", "週二", "18:00", "港口", "busy"]);
    assert.ok(buildCalendarScheduleMarker("character", SHEN, WEEK).includes("跟夏以晝吃飯：原本 2026-12-24 14:00-15:30 @食堂，現在改成 2026-12-29 18:00-19:00 @港口"));
    assert.deepEqual(syncSharedSchedule(XIA, { ...prev, date: "2026-12-29", startTime: "18:00" }, null), ["沈星回"]);
    assert.equal(find("s1", SHEN), undefined);
    assert.ok(find("s2", SHEN), "別的事不動");
    // 不同世界或跟她約的：不連動
    put({ id: "x3", date: "2026-12-24", title: "和小美、沈星回看展", kind: "meetup" });
    put({ id: "s3", date: "2026-12-24", title: "跟夏以晝值班" }, WEEK, SHEN);
    assert.deepEqual(syncSharedSchedule(XIA, find("x3")!, null), []);
});

test("角色在聊天裡改日程：同名的改還沒過的那次；只說新時間也改得成；手動、約好、忙碌的標記留著", async () => {
    put({ id: "last", date: "2026-12-22", title: "部門會議", availability: "dnd" });
    put({ id: "next", date: "2026-12-24", title: "部門會議", location: "會議室", availability: "dnd", source: "manual" });
    const [res] = await tool("修改日程", { keyword: "部門會議", startTime: "17:00" });
    assert.ok(res.success, res.error);
    assert.equal(find("last")?.startTime, "14:00", "過完的那次不動");
    const next = find("next")!;
    assert.deepEqual([next.date, next.startTime, next.endTime, next.location, next.availability, next.source], ["2026-12-24", "17:00", "18:30", "會議室", "dnd", "manual"]);
    await tool("取消日程", { keyword: "部門會議" });
    assert.ok(find("last") && !find("next"), "取消的是還沒過的那次");
});

test("角色在聊天裡記下說好的事：標了約好就算約好，沒標的照舊是他的打算", async () => {
    await tool("新增日程", { date: "2026-12-24", startTime: "20:00", endTime: "21:00", title: "【約好】和小美打遊戲" });
    await tool("新增日程", { date: "2026-12-24", startTime: "21:00", endTime: "22:00", title: "和小美通話" });
    const text = buildCalendarScheduleMarker("character", XIA, WEEK);
    assert.match(text, /和小美打遊戲(?!【只是)/);
    assert.ok(text.includes("和小美通話【只是他的打算，沒約好】"));
    assert.ok(!text.includes("【約好】"), "標記不留在標題裡");
});

test("日程一有變動就發事件：開著的狀態、日曆、邀約卡不用重新整理", () => {
    let fired = 0;
    const onUpdate = () => { fired += 1; };
    window.addEventListener(CALENDAR_UPDATED_EVENT, onUpdate);
    put({ id: "e", title: "開會" });
    deleteCalendarScheduleItem("character", XIA, WEEK, "e");
    window.removeEventListener(CALENDAR_UPDATED_EVENT, onUpdate);
    assert.equal(fired, 2);
});

test("重排的時候：存檔裡原本的日程還在（狀態、聊天照看得到），只是不進排日程的提示詞", () => {
    put({ id: "g", title: "舊的生成" });
    put({ id: "h", startTime: "16:00", endTime: "17:00", title: "手動的", source: "manual" });
    const marker = buildCalendarScheduleMarker("character", XIA, WEEK, ["2026-12-23"]);
    assert.ok(!marker.includes("舊的生成") && marker.includes("手動的"));
    assert.ok(loadCalendarWeekPlan("character", XIA, WEEK)?.items.some(i => i.id === "g"));
});

test("答應的邀約：在日曆改期或刪掉，卡片跟著變；給角色看的標題寫她的名字，不寫「和你出門」", () => {
    kvSet(FLOAT_INVITES_KEY, JSON.stringify([{ id: "i1", characterId: XIA, place: "動物園", date: "2026-12-25", time: "14:00", message: "走吧", createdAt: "", status: "pending" }]));
    acceptFloatInvite("i1");
    const id = "calendar_item_invite_i1";
    const marker = buildCalendarScheduleMarker("character", XIA, WEEK);
    assert.ok(marker.includes("【見面約定】和小美出門") && !marker.includes("和你出門"));
    put({ ...find(id)!, date: "2026-12-26", startTime: "10:00", endTime: "12:00", location: "水族館" });
    const live = getLiveFloatInvite("i1");
    assert.deepEqual([live?.date, live?.time, live?.place, live?.cancelled], ["2026-12-26", "10:00", "水族館", undefined]);
    deleteCalendarScheduleItem("character", XIA, WEEK, id);
    assert.equal(getLiveFloatInvite("i1")?.cancelled, true);
});

test("「睡前看書」不是在睡覺；午休是休息、午睡才是在睡；只排了這些的日子，半夜照樣在睡", () => {
    for (const title of ["睡覺", "午睡", "補眠", "準備睡覺"]) assert.ok(isSleepTitle(title), title);
    for (const title of ["睡前看書", "哄妹妹睡覺", "睡醒賴床", "失眠睡不著"]) assert.ok(!isSleepTitle(title), title);
    const routine: CharRoutine = { sleepStart: "01:00", sleepEnd: "07:30", busy: [], regularity: "normal" };
    put({ id: "nap", startTime: "13:00", endTime: "13:30", title: "午休" });
    put({ id: "am", startTime: "05:00", endTime: "05:30", title: "緊急出勤", availability: "dnd" });
    const hints = loadScheduleHints(XIA, new Date(NOW));
    const at = (hm: string) => getRoutineState(routine, new Date(`2026-12-23T${hm}:00+08:00`), "Asia/Taipei", null, hints);
    assert.equal(at("03:00").kind, "sleep");
    assert.deepEqual([at("13:10").kind, at("13:10").rest], ["free", true], "午休醒著，可以回");
    assert.deepEqual([at("05:10").kind, at("05:10").label], ["busy", "緊急出勤"], "半夜排了事就以日程為準");
    // 排了正式的睡覺：習慣只是備案
    put({ id: "bed", startTime: "04:00", endTime: "04:30", title: "睡覺" });
    assert.equal(getRoutineState(routine, new Date("2026-12-23T03:00:00+08:00"), "Asia/Taipei", null, loadScheduleHints(XIA, new Date(NOW))).kind, "free");
});

test("角色改名：別人那邊帶到的群聊舊訊息、朋友圈回覆對象，也用現在的名字", () => {
    pushChatMessage({ sessionId: env.group.id, role: "assistant", content: "收到", senderCharacterId: SHEN, senderName: "沈星回" } as never);
    const post = addMomentPost({ authorType: "user", authorId: "user", content: "今天風大", visibility: [XIA, SHEN] } as never)!;
    const first = addMomentComment({ postId: post.id, authorType: "character", authorId: SHEN, content: "多穿點" } as never);
    addMomentComment({ postId: post.id, authorType: "character", authorId: XIA, content: "你自己呢", replyToCommentId: first.id, replyToAuthorId: SHEN, replyToAuthorType: "character", replyToAuthorName: "沈星回" } as never);
    saveCharacters(loadCharacters().map(c => c.id === SHEN ? { ...c, name: "沈大校" } : c));
    try {
        const moments = loadNativeTimeline(XIA).filter(e => e.sourceApp === "moments").map(e => e.content).join("\n");
        assert.ok(moments.includes("沈大校評論") && moments.includes("夏以晝→沈大校") && !moments.includes("沈星回"));
        // 刪掉朋友圈：別的 App 的短期內容也跟著沒有
        saveMomentPosts(loadMomentPosts().filter(p => p.id !== post.id));
        assert.ok(!loadNativeTimeline(XIA).some(e => e.content.includes("今天風大")));
        const lines = loadNativeTimeline(XIA).filter(e => e.sourceDetail === "group").map(e => e.content).join("\n");
        assert.ok(lines.includes("沈大校: 收到") && !lines.includes("沈星回: 收到"));
    } finally {
        saveCharacters(loadCharacters().map(c => c.id === SHEN ? { ...c, name: "沈星回" } : c));
    }
});

test("編輯、收回訊息：引用它的那則、短期內容、此刻快取都跟著變", () => {
    const sid = env.priv.id;
    const src = pushChatMessage({ sessionId: sid, role: "assistant", content: "我三點到咖啡館" } as never);
    const quote = pushChatMessage({ sessionId: sid, role: "user", content: "好", mediaType: "quote", mediaData: { quoteMessageId: src.id, quotePreview: "我三點到咖啡館", quoteRole: "assistant" } } as never);
    const preview = () => loadChatMessages(sid).find(m => m.id === quote.id)?.mediaData?.quotePreview;
    const recent = () => loadNativeTimeline(XIA).map(e => e.content).join("\n");
    editChatMessage(src.id, "我五點到圖書館");
    assert.equal(preview(), "我五點到圖書館");
    assert.ok(recent().includes("五點到圖書館") && !recent().includes("三點到咖啡館"));
    retractChatMessage(src.id);
    assert.equal(preview(), "已撤回的訊息");
    assert.ok(!recent().includes("五點到圖書館"));
    // 此刻：最後一則改過字，照舊字寫的那句不沿用；舊快取沒有指紋的照用（不多花一次呼叫）
    kvSet(NOW_CACHE_KEY, JSON.stringify({ [XIA]: { line: "他在咖啡館", schedule: "", fetchedAt: NOW, lastMsgId: "z", lastText: textMark("舊") }, [SHEN]: { line: "他在看書", schedule: "", fetchedAt: NOW, lastMsgId: "z" } }));
    assert.ok(readNowCache(XIA, NOW, "z", undefined, textMark("舊")));
    assert.equal(readNowCache(XIA, NOW, "z", undefined, textMark("新")), null);
    assert.ok(readNowCache(SHEN, NOW, "z", undefined, textMark("新")));
});

test("角色在別的時區：她那邊週三下午，他那邊還是週三清晨，此刻和狀態照他的鐘", () => {
    const before = loadCharacters();
    saveCharacters(before.map(c => c.id === XIA ? { ...c, timeZone: "Europe/London" } : c));
    try {
        put({ id: "ldn", startTime: "06:00", endTime: "07:00", location: "公園", title: "晨跑" });
        put({ id: "tpe", title: "下午茶" });
        assert.equal(getPresence(XIA)?.doing, "晨跑");
        assert.ok(describeScheduleNow(XIA).startsWith("06:00-07:00 @公園 晨跑"));
    } finally {
        saveCharacters(before);
    }
});
