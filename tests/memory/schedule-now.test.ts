// 「此刻」空檔給事實、跟使用者一起的事要真的約好才算約好（Amber 12/24）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { formatCalendarScheduleForPrompt, saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekStartIso, parseIsoDate } from "../../lib/calendar-utils";
import { saveCharacters } from "../../lib/character-storage";
import { saveUserIdentities } from "../../lib/settings-storage";
import { describeScheduleNow, getScheduleNow, scheduleNowKey } from "../../lib/schedule-now";
import { isUnagreedUserPlan, USER_PLAN_TAG } from "../../lib/schedule-user-plan";
import { buildCalendarTriggerInstruction, parseScheduleLines } from "../../lib/calendar-engine";
import { privateChatCurrentSchedule } from "../../lib/chat-engine";
import { getPresence } from "../../lib/char-presence";
import { NOW_CACHE_KEY, readNowCache } from "../../lib/now-moment";
import { kvSet } from "../../lib/kv-db";

const HER = { names: ["葉安冉"], others: [], canMeet: true };
const TZ = "Asia/Tokyo";
const at = (iso: string) => new Date(`${iso}+09:00`);
let n = 0;
function seed(rows: Array<[string, string, string, string, string]>, timeZone = TZ) {
    const id = `sn-${++n}`;
    saveCharacters([{ id, name: "夏以晝", timeZone } as never]);
    const weeks = new Map<string, unknown[]>();
    rows.forEach(([date, startTime, endTime, location, title], i) => {
        const week = getWeekStartIso(parseIsoDate(date));
        weeks.set(week, [...(weeks.get(week) ?? []), { id: `${id}-${i}`, date, weekday: "", startTime, endTime, location, title, colorKey: "blue", source: "generated", createdAt: "", updatedAt: "" }]);
    });
    for (const [weekStart, items] of weeks) saveCalendarWeekPlan({ id: `${id}${weekStart}`, ownerType: "character", ownerId: id, weekStart, updatedAt: "", items } as never);
    return id;
}
const EVENING: Array<[string, string, string, string, string]> = [
    ["2026-12-24", "16:30", "17:30", "遠空艦隊辦公室", "處理雜務"],
    ["2026-12-24", "17:30", "18:30", "遠空艦隊→衛島住處", "搭專線回家"],
    ["2026-12-24", "18:30", "19:20", "衛島住處", "做晚餐"],
    ["2026-12-24", "20:00", "21:30", "衛島住處", "翻新舊模型"],
];

test("空檔：給人在哪、剛結束、接下來，私聊同一份", () => {
    const id = seed(EVENING);
    const now = at("2026-12-24T19:31:00");
    const text = describeScheduleNow(id, now);
    assert.match(text, /人在：衛島住處/);
    assert.match(text, /上一項：18:30-19:20 做晚餐（已經結束）/);
    assert.match(text, /下一項：20:00 翻新舊模型（還沒開始）/);
    assert.ok(!text.includes("艦隊"));
    assert.match(privateChatCurrentSchedule(id, now, { aiSelf: false, hasNowBlock: true }), /人在：衛島住處/);
    const presence = getPresence(id, now);
    assert.equal(presence?.place, "衛島住處");
    assert.ok(presence?.previousId && presence.nextId && !presence.currentId);
});

test("移動中：標明還在路上，到了之後人在目的地", () => {
    const id = seed(EVENING.slice(0, 2));
    assert.match(describeScheduleNow(id, at("2026-12-24T18:00:00")), /還在路上，沒到衛島住處/);
    assert.equal(getScheduleNow(id, at("2026-12-24T18:40:00")).place, "衛島住處");
});

test("第一項之前用昨晚的地點，最後一項之後看得到明天（跨週、跨午夜）", () => {
    // 2026-12-27 是週日、28 是週一
    const id = seed([["2026-12-27", "20:00", "23:00", "朋友家", "看球賽"], ["2026-12-28", "08:00", "09:00", "", "吃早餐"]]);
    const before = describeScheduleNow(id, at("2026-12-28T00:30:00"));
    assert.match(before, /人在：朋友家/);
    assert.match(before, /上一項：昨天 20:00-23:00/);
    assert.match(describeScheduleNow(id, at("2026-12-27T23:30:00")), /下一項：明天 08:00 吃早餐/);
});

test("照角色的時區，不看裝置時區；今天沒排日程就不猜", () => {
    const id = seed(EVENING, "Pacific/Kiritimati");
    assert.match(describeScheduleNow(id, new Date("2026-12-24T19:31:00+14:00")), /衛島住處/);
    assert.equal(describeScheduleNow(seed(EVENING), at("2026-12-26T12:00:00")), "無");
});

test("此刻快取：走到下一項、或日程重排過就失效", () => {
    const id = seed(EVENING);
    const gap = scheduleNowKey(id, at("2026-12-24T19:31:00"));
    kvSet(NOW_CACHE_KEY, JSON.stringify({ [id]: { line: "x", schedule: "", fetchedAt: 1000, lastMsgId: "m", scheduleKey: gap } }));
    assert.ok(readNowCache(id, 2000, "m", gap));
    assert.equal(readNowCache(id, 2000, "m", scheduleNowKey(id, at("2026-12-24T20:01:00"))), null);
});

test("跟她一起的事：約好的標記收得到，沒約的讀出來標成打算", () => {
    const rows = parseScheduleLines([
        "2026-12-27|週日|18:30|20:30|家裡|🎮|【約好】跟葉安冉連線打遊戲|空閒|說好八點半前收",
        "2026-12-27|週日|21:00|22:00|家裡|📞|跟葉安冉通報戰況|空閒|",
        "2026-12-27|週日|22:00|22:30|家裡|💬|傳照片給葉安冉|空閒|",
    ].join("\n"), ["2026-12-27"]);
    assert.deepEqual(rows.map(row => isUnagreedUserPlan(row, HER)), [false, true, false]);
    assert.equal(rows[0].title, "跟葉安冉連線打遊戲");
    assert.ok(!isUnagreedUserPlan({ ...rows[1], source: "manual" }, HER), "手動新增算約好");
});

test("每個讀整週日程的地方都看得到「還沒約好」，此刻也是", () => {
    saveUserIdentities([{ id: "u", name: "葉安冉" } as never]);
    const id = seed([["2026-12-27", "18:30", "20:30", "家裡", "跟葉安冉跨世界連線打遊戲"], ["2026-12-27", "21:00", "22:00", "家裡", "買禮物給葉安冉"]]);
    const week = formatCalendarScheduleForPrompt("character", id, "2026-12-21");
    assert.equal(week.split("打遊戲【").length, 2);
    assert.ok(!week.includes(`買禮物給葉安冉${USER_PLAN_TAG}`));
    assert.match(week, /不能說成已經約好/);
    assert.ok(describeScheduleNow(id, at("2026-12-27T19:00:00")).includes(USER_PLAN_TAG));
});

test("排日程的提示詞：約好才排、只寫計畫不寫結果", () => {
    const text = buildCalendarTriggerInstruction("夏以晝", ["2026-12-26", "2026-12-27"], { recentLines: [], threads: [], routine: "", lateFact: "", userName: "葉安冉" });
    assert.match(text, /使用者（葉安冉/);
    assert.match(text, /禁止替使用者安排沒約好的時間/);
    assert.match(text, /傳訊息給對方，照樣可以排/);
    assert.match(text, /禁止先寫好還沒發生的結果/);
});
