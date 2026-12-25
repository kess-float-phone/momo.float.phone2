// 角色作息要像活人：午休看得到訊息、他自己發的早安不算熬夜、被叫醒一次就不再每一則都擋。
// 標題、此刻面板（getPresence）、延後回覆（holdReplyIfNeeded）、提示詞、主動訊息要講同一件事。
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { getPresence } from "../../lib/char-presence";
import { buildRoutineNowLines, findLateChatAt, isRestTitle, isSleepTitle, loadScheduleHints, resolveRoutineState, saveCharRoutine, type CharRoutine } from "../../lib/char-routine";
import { REPLY_HOLD_KEY, bypassReplyHoldOnce, getReplyHold, holdReplyIfNeeded, isSameHold } from "../../lib/reply-hold";
import { characterRestingAt, nextAwakeAt } from "../../lib/proactive-timing";
import { describeMemberNow } from "../../lib/group-now";
import { describeMomentsRoutineNow } from "../../lib/moments-now";
import { saveCharacters } from "../../lib/character-storage";
import { replaceCalendarWeekItems, saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { loadChatMessages, pushChatMessage, saveChatSessions, type ChatMessage } from "../../lib/chat-storage";
import { kvSet } from "../../lib/kv-db";

let C = "";
let S = "";
let serial = 0;
const WEEK = "2026-12-21";
const TP = "Asia/Taipei";
const NIGHT_OWL: CharRoutine = { sleepStart: "01:00", sleepEnd: "07:30", busy: [], regularity: "normal" };
let zone = TP;
const OFFSET: Record<string, string> = { "Asia/Taipei": "+08:00", "America/New_York": "-05:00" };
/** 他那邊 12/23 的鐘點；day 可換別天 */
const at = (hm: string, day = "2026-12-23"): Date => new Date(`${day}T${hm}:00${OFFSET[zone]}`);

function setup(opts: { routine?: CharRoutine | null; tz?: string; items?: Array<[string, string, string, string?]> } = {}) {
    zone = opts.tz ?? TP;
    serial += 1; // 每次換一個角色和聊天室，不留上一段的紀錄
    C = `awake-c${serial}`;
    S = `awake-s${serial}`;
    saveCharacters([{ id: C, name: "夏以晝", timeZone: zone } as never]);
    saveChatSessions([{ id: S, contactId: C, isGroup: false, createdAt: "", updatedAt: "" } as never]);
    kvSet(REPLY_HOLD_KEY, "{}");
    saveCharRoutine(C, opts.routine === undefined ? NIGHT_OWL : opts.routine);
    replaceCalendarWeekItems("character", C, WEEK, []);
    saveCalendarWeekPlan({
        ownerType: "character", ownerId: C, weekStart: WEEK, updatedAt: "", items: (opts.items ?? []).map(([startTime, endTime, title, availability], i) =>
            ({ id: `i${i}`, date: "2026-12-23", weekday: "", startTime, endTime, location: "", title, source: "manual", createdAt: "", updatedAt: "", ...(availability ? { availability } : {}) })),
    } as never);
}
const say = (role: "user" | "assistant", when: Date, content = "嗯") => pushChatMessage({ sessionId: S, role, content, createdAt: when.toISOString() } as never);
const history = (): ChatMessage[] => loadChatMessages(S);
const label = (now: Date) => getPresence(C, now)?.label;
const held = (now: Date) => holdReplyIfNeeded(S, C, history(), now);
const nowLine = (now: Date, routine = NIGHT_OWL) => buildRoutineNowLines(routine, history(), now, zone, loadScheduleHints(C, now)).filter(l => /^(狀態|事實)：/.test(l)).join("\n");

beforeEach(() => setup());

test("標題判斷：午休、休息是醒著；午睡、小睡、補眠是真的在睡", () => {
    for (const title of ["午休", "公司午休", "休息一下", "午休滑手機"]) assert.ok(isRestTitle(title) && !isSleepTitle(title), title);
    for (const title of ["午睡", "小睡", "補眠", "午休小睡一下", "睡個午覺"]) assert.ok(isSleepTitle(title) && !isRestTitle(title), title);
    for (const title of ["休息室開會", "午休後回公司", "午休時間開會", "休息站加油", "沒休息趕稿"]) assert.ok(!isRestTitle(title) && !isSleepTitle(title), title);
});

test("日程午休 13:02：休息中、照常回、不出現提示條；各處說法一致；不因此多出主動訊息", () => {
    for (const availability of [undefined, "free", "busy", "dnd"]) {
        setup({ items: [["13:00", "14:00", "午休", availability]] });
        const now = at("13:02");
        say("user", now);
        const p = getPresence(C, now);
        assert.deepEqual([p?.status, p?.label, p?.doing], ["rest", "休息中", "午休"], String(availability));
        assert.equal(held(now), false, "直接回");
        assert.equal(getReplyHold(S), null, "沒有「他在睡覺」提示條");
        assert.equal(nowLine(now), "狀態：休息中（午休，到約 14:00）");
        const hints = loadScheduleHints(C, now);
        assert.equal(describeMemberNow({ id: C, name: "夏以晝", timeZone: TP, routine: NIGHT_OWL, hints }, now), "休息中（午休，到約 14:00）");
        assert.equal(describeMomentsRoutineNow(NIGHT_OWL, now, TP, hints), "你在休息（午休，到約 14:00）");
        assert.equal(characterRestingAt(C, now.getTime()), true, "主動訊息照舊等午休過後");
        assert.equal(nextAwakeAt(C, now.getTime()), at("14:02").getTime());
        assert.equal(hints?.firstStartMin, null, "午休不算今天要起床的事");
        assert.equal(label(at("03:00")), "睡覺中", "夜間睡覺照舊");
    }
});

test("一般的「休息」：沒標或標空閒是休息中，標忙碌、繁忙就照標的；原本不擋主動訊息，照舊不擋", () => {
    setup({ items: [["20:00", "21:00", "回家休息"]] });
    assert.equal(label(at("20:10")), "休息中");
    assert.equal(characterRestingAt(C, at("20:10").getTime()), false);
    setup({ items: [["20:00", "21:00", "回家休息", "dnd"]] });
    assert.equal(label(at("20:10")), "勿擾");
});

test("午睡、補眠：真的在睡，先放著；叫醒回過之後同一段不再擋、不再提示；醒來時照舊不主動找人", () => {
    for (const title of ["午睡", "補眠", "小睡"]) {
        setup({ items: [["13:00", "14:00", title]] });
        say("user", at("13:02"));
        assert.equal(label(at("13:02")), "睡覺中", title);
        assert.equal(held(at("13:02")), true);
        const first = getReplyHold(S);
        assert.equal(first?.untilMs, at("14:00").getTime());
        // 又傳一則：同一段，標記不變（畫面不重複跳提示）
        say("user", at("13:04"));
        assert.equal(held(at("13:04")), true);
        assert.ok(isSameHold(first, getReplyHold(S)));
        // 叫醒他
        bypassReplyHoldOnce(S);
        assert.equal(held(at("13:05")), false);
        say("assistant", at("13:05"));
        say("user", at("13:06"));
        assert.equal(held(at("13:06")), false, "已經醒了，照常回");
        assert.equal(getReplyHold(S), null);
        assert.equal(label(at("13:06")), "線上");
        assert.equal(nowLine(at("13:06")), "狀態：醒著（這段時間本來在睡覺，中途醒了）");
        assert.equal(characterRestingAt(C, at("13:30").getTime()), true, "不因為被叫醒多出主動訊息");
        assert.equal(label(at("03:00")), "睡覺中", "只排了短睡的日子，半夜照樣在睡");
    }
});

test("只有他早上 7 點自己發訊息：不算熬夜，下午不會在睡", () => {
    say("user", at("22:00", "2026-12-22"));
    say("assistant", at("22:05", "2026-12-22"));
    say("assistant", at("07:00"), "早安");
    assert.equal(findLateChatAt(NIGHT_OWL, history(), at("13:02"), TP), null);
    assert.equal(label(at("07:05")), "線上", "剛發完訊息就是醒著");
    for (const hm of ["08:40", "10:00", "13:02"]) assert.equal(label(at(hm)), "線上", hm);
    say("user", at("13:02"));
    assert.equal(held(at("13:02")), false);
    assert.equal(nowLine(at("13:02")), "狀態：空閒", "不說「昨晚聊到 07:00 才睡」");
});

test("早上互道早安也不算熬夜；半夜自己發一則、沒人回，也不算", () => {
    say("user", at("06:50"), "早安");
    say("assistant", at("06:51"), "早");
    assert.equal(findLateChatAt(NIGHT_OWL, history(), at("13:02"), TP), null);
    assert.equal(nowLine(at("06:55")).includes("還在聊"), false, "早上醒來不是「過了平常睡覺的時間還在聊」");
    assert.equal(held(at("06:55")), false);
    assert.equal(label(at("13:02")), "線上");
    setup();
    say("assistant", at("02:00"), "睡不著");
    assert.equal(findLateChatAt(NIGHT_OWL, history(), at("08:30"), TP), null);
    assert.equal(label(at("08:30")), "線上");
});

test("昨晚聊到 2 點：聊的時候醒著，停了 90 分鐘才算睡著，今天晚一小時起；下午是醒的", () => {
    for (let m = 0; m < 60; m += 10) {
        say("user", at(`01:${String(m).padStart(2, "0")}`));
        say("assistant", at(`01:${String(m + 1).padStart(2, "0")}`));
    }
    say("user", at("02:00"));
    say("assistant", at("02:00"));
    assert.equal(label(at("02:30")), "線上");
    assert.equal(nowLine(at("02:30")), "狀態：空閒\n事實：已經過了平常睡覺的時間，你們還在聊，你還醒著。");
    assert.equal(label(at("04:00")), "睡覺中");
    assert.equal(label(at("08:00")), "睡覺中", "平常 07:30 起，今天晚起");
    assert.equal(label(at("08:31")), "線上", "2 點睡、睡滿 6.5 小時");
    assert.match(nowLine(at("13:02")), /^狀態：空閒\n事實：昨晚聊到 02:00 才睡，距今約 11 小時/);
    // 晚起那段被叫醒：不再每一則都說他在睡
    say("user", at("08:00"));
    assert.equal(held(at("08:00")), true);
    bypassReplyHoldOnce(S);
    held(at("08:01"));
    say("assistant", at("08:01"));
    say("user", at("08:02"));
    assert.equal(held(at("08:02")), false);
    assert.equal(label(at("08:20")), "線上");
});

test("整夜聊到早上 6 點才停：前半夜就在聊，算熬夜；今天有早事就早起，至少睡 4 小時", () => {
    const allNight = () => {
        for (let t = at("00:30").getTime(); t <= at("06:00").getTime(); t += 30 * 60_000) {
            say("user", new Date(t));
            say("assistant", new Date(t + 60_000));
        }
    };
    allNight();
    assert.equal(findLateChatAt(NIGHT_OWL, history(), at("10:00"), TP)?.getTime(), at("06:01").getTime());
    assert.equal(label(at("12:00")), "睡覺中");
    assert.equal(label(at("12:35")), "線上");
    setup({ items: [["10:00", "11:00", "開會", "busy"]] });
    allNight();
    assert.equal(label(at("09:50")), "睡覺中");
    assert.equal(label(at("10:05")), "忙碌", "睡滿 4 小時起來開會");
});

test("睡到一半被叫醒聊幾句：聊的時候醒著，停久了再睡回去，早上照平常時間起", () => {
    say("user", at("05:00"));
    assert.equal(held(at("05:00")), true);
    bypassReplyHoldOnce(S);
    held(at("05:01"));
    say("assistant", at("05:01"));
    say("user", at("05:03"));
    assert.equal(held(at("05:03")), false);
    assert.equal(label(at("06:40")), "睡覺中");
    assert.equal(label(at("07:31")), "線上");
});

test("睡前就聊完：不算熬夜，睡前也不說「已經過了平常睡覺的時間」", () => {
    say("user", at("23:30", "2026-12-22"));
    say("assistant", at("23:31", "2026-12-22"));
    assert.equal(nowLine(at("23:40", "2026-12-22")), "狀態：空閒");
    assert.equal(label(at("01:30")), "睡覺中");
    assert.equal(label(at("07:31")), "線上");
});

test("夜班：白天 09:00–16:00 睡，13:02 是真的在睡；聊到早上 11 點才會晚起", () => {
    const shift: CharRoutine = { sleepStart: "09:00", sleepEnd: "16:00", busy: [{ label: "夜班", start: "22:00", end: "07:00", days: [] }], regularity: "normal" };
    setup({ routine: shift });
    assert.equal(label(at("13:02")), "睡覺中");
    assert.equal(label(at("16:01")), "線上");
    assert.equal(label(at("03:00")), "忙碌");
    say("assistant", at("15:00"), "起床上班了");
    assert.equal(label(at("18:00")), "線上", "快起床時自己發的訊息不算熬夜");
    setup({ routine: shift });
    say("user", at("10:58"));
    say("assistant", at("11:00"));
    assert.equal(label(at("17:30")), "睡覺中");
    assert.equal(label(at("18:01")), "線上");
});

test("別的時區：照他那邊的鐘點算（紐約）", () => {
    setup({ tz: "America/New_York", items: [["13:00", "14:00", "午休"]] });
    assert.equal(label(at("13:02")), "休息中");
    say("user", at("01:58"));
    say("assistant", at("02:00"));
    assert.equal(label(at("08:00")), "睡覺中");
    assert.equal(label(at("08:31")), "線上");
    setup({ tz: "America/New_York" });
    say("assistant", at("07:00"), "早安");
    assert.equal(label(at("13:02")), "線上");
});

test("沒有日程只有作息：習慣裡寫的午休、午睡也照同一套（上班中間也是）", () => {
    const office: CharRoutine = { ...NIGHT_OWL, busy: [{ label: "上班", start: "09:00", end: "18:00", days: [] }, { label: "午休", start: "12:30", end: "13:30", days: [] }] };
    setup({ routine: office });
    say("user", at("13:02"));
    assert.equal(label(at("13:02")), "休息中");
    assert.equal(held(at("13:02")), false);
    assert.equal(label(at("14:00")), "忙碌");
    assert.equal(label(at("03:00")), "睡覺中");
    setup({ routine: { ...office, busy: [office.busy[0], { ...office.busy[1], label: "午睡" }] } });
    assert.equal(label(at("13:02")), "睡覺中");
    assert.equal(resolveRoutineState(office, [], at("13:02"), TP).state.endsAt?.getTime(), at("13:30").getTime());
});

test("繁忙行程：先放著一次；硬要他回之後，同一段照常回；下一段才重新提示", () => {
    setup({ items: [["14:00", "15:00", "開會", "dnd"], ["15:00", "16:00", "手術", "dnd"]] });
    say("user", at("14:05"));
    assert.equal(held(at("14:05")), true);
    const first = getReplyHold(S);
    bypassReplyHoldOnce(S);
    held(at("14:06"));
    say("assistant", at("14:06"));
    say("user", at("14:07"));
    assert.equal(held(at("14:07")), false);
    assert.equal(label(at("14:07")), "勿擾", "還在開會");
    assert.equal(characterRestingAt(C, at("14:07").getTime()), true, "不主動找人");
    say("assistant", at("14:08"));
    say("user", at("15:05"));
    assert.equal(held(at("15:05")), true);
    assert.equal(isSameHold(first, getReplyHold(S)), false, "狀態變了才再提示");
});

test("沒設作息、只有日程寫睡覺：也先不回；午休照常回；叫得醒", () => {
    setup({ routine: null, items: [["01:00", "08:00", "睡覺"]] });
    say("assistant", at("22:00", "2026-12-22"));
    say("user", at("03:00"));
    assert.equal(label(at("03:00")), "睡覺中");
    assert.equal(held(at("03:00")), true, "先不回");
    assert.equal(getReplyHold(S)?.kind, "sleep");
    // 叫醒他
    bypassReplyHoldOnce(S);
    assert.equal(held(at("03:01")), false, "叫醒就回");
    say("assistant", at("03:02"));
    say("user", at("03:05"));
    assert.equal(held(at("03:05")), false, "剛醒，接著聊");
    assert.equal(label(at("03:05")), "線上");
    // 停了很久又睡回去
    say("user", at("05:30"));
    assert.equal(held(at("05:30")), true);
    // 睡覺時間過了
    say("assistant", at("08:10"));
    say("user", at("08:20"));
    assert.equal(held(at("08:20")), false);

    setup({ routine: null, items: [["13:00", "14:00", "午休"]] });
    say("user", at("13:02"));
    assert.equal(held(at("13:02")), false);
    assert.equal(label(at("13:02")), "休息中");

    // 聊到一半日程的睡覺時間到了，不會突然睡著
    setup({ routine: null, items: [["01:00", "08:00", "睡覺"]] });
    say("user", at("00:55"));
    say("assistant", at("00:58"));
    say("user", at("01:05"));
    assert.equal(held(at("01:05")), false);

    // 午睡叫醒一次，同一段就照常回
    setup({ routine: null, items: [["13:00", "14:30", "午睡"]] });
    say("user", at("13:05"));
    assert.equal(held(at("13:05")), true);
    say("assistant", at("13:07"));
    say("user", at("13:20"));
    assert.equal(held(at("13:20")), false);

    // 日程也沒寫：跟以前一樣直接回
    setup({ routine: null });
    say("user", at("03:00"));
    assert.equal(held(at("03:00")), false);
});
