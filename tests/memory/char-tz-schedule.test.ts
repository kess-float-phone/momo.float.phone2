// 行事曆的睡覺／忙碌狀態、晚點回覆、錢包結算都照角色時區（Amber 12/23 決定，和私聊、群聊的此刻一致）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { saveCalendarWeekPlan, zonedWallClock } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import { saveCharacters } from "../../lib/character-storage";
import { currentItemAt, itemEndsAt, loadScheduleHints, loadTodayItems, scheduleTimeZoneOf, todayAtClock } from "../../lib/char-routine";

const TZ = "Pacific/Kiritimati"; // UTC+14：和裝置時區幾乎一定不同
const hh = (h: number) => `${String((h + 24) % 24).padStart(2, "0")}:00`;

function seed(now: Date) {
    saveCharacters([{ id: "tz-c", name: "時區角色", timeZone: TZ } as never]);
    const there = zonedWallClock(now, TZ);
    const h = there.getHours();
    const end = h === 23 ? "23:59" : hh(h + 1);
    const nap = h === 13 ? 15 : 13; // 他那邊剛好 13 點時錯開，不和值班撞在同一小時
    saveCalendarWeekPlan({
        id: "p-tz", ownerType: "character", ownerId: "tz-c", weekStart: getWeekStartIso(there), updatedAt: "",
        items: [
            { id: "work", date: formatIsoDate(there), weekday: "", startTime: hh(h), endTime: end, location: "", title: "值班", availability: "dnd", source: "manual", createdAt: "", updatedAt: "" },
            { id: "nap", date: formatIsoDate(there), weekday: "", startTime: hh(nap), endTime: hh(nap + 1), location: "", title: "午休睡覺", source: "manual", createdAt: "", updatedAt: "" },
        ] as never,
    });
    return { there, end, nap };
}

test("時區：角色有設就用他的，沒設用現實世界的使用者時區", () => {
    saveCharacters([{ id: "tz-c", name: "時區角色", timeZone: TZ } as never, { id: "no-tz", name: "沒設" } as never]);
    assert.equal(scheduleTimeZoneOf("tz-c"), TZ);
    assert.ok(scheduleTimeZoneOf("no-tz"), "沒設也有時區可用");
});

test("今天的日程、現在進行哪一項、什麼時候結束，都照他那邊的日期和鐘點", () => {
    const now = new Date();
    const { there, end, nap } = seed(now);
    const items = loadTodayItems("tz-c", now);
    assert.deepEqual(items.map(i => i.id).sort(), ["nap", "work"], "他那邊的今天");
    const cur = currentItemAt(items, now, scheduleTimeZoneOf("tz-c"));
    assert.equal(cur?.id, "work", "他那邊這個小時在值班");
    const ends = itemEndsAt(cur!, now, TZ);
    const endWall = zonedWallClock(ends, TZ);
    assert.equal(`${String(endWall.getHours()).padStart(2, "0")}:${String(endWall.getMinutes()).padStart(2, "0")}`, end, "結束時刻是他那邊的鐘點");
    assert.ok(ends.getTime() > now.getTime() && ends.getTime() - now.getTime() <= 3_600_000, "一小時內結束");
    assert.equal(formatIsoDate(zonedWallClock(ends, TZ)), formatIsoDate(there));
    const hints = loadScheduleHints("tz-c", now);
    assert.deepEqual(hints?.sleepWindows, [[nap * 60, nap * 60 + 60]], "午休算他今天的睡眠時段");
});

test("todayAtClock：他那邊今天 00:00 落在現在之前、24 小時之內", () => {
    const now = new Date();
    const midnight = todayAtClock("00:00", now, TZ).getTime();
    assert.ok(midnight <= now.getTime() && now.getTime() - midnight < 24 * 3_600_000);
    assert.equal(zonedWallClock(new Date(midnight), TZ).getHours(), 0);
});
