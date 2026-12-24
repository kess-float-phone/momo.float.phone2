// lib/dream-wake.ts — 夢醒之後：他在自己真實的此刻醒來（所在地、時間、日程、世界觀照真實設定），寫一段他自己的反應。
// 偷看一場夢與寫一場夢共用。醒來段落只存在夢境劇場，不寫回聊天與記憶。
import { formatZonedChineseDateTime, getSystemTimeZone, getZonedWeekday, normalizeTimeZone } from "./character-time";
import { getCurrentCalendarScheduleForPrompt, loadCalendarWeekPlan, zonedWallClock } from "./calendar-storage";
import { formatIsoDate, getWeekStartIso } from "./calendar-utils";
import { getScheduleNow } from "./schedule-now";
import { isUnagreedUserPlan, loadUserPlanContext, USER_PLAN_TAG } from "./schedule-user-plan";
import { buildAppRealWorldBlock, isAiSelfCharacter } from "./real-world/prompt";

export const DREAM_WAKE_MIN_CHARS = 300;
export const DREAM_WAKE_MAX_CHARS = 500;

/** 他醒來的這一刻：時間、正在進行的日程、今天接下來的安排，加上現實世界段（世界觀、所在地、天氣）。讀不到的就不寫。 */
export function buildDreamWakeReality(input: { characterId: string; name: string; userName: string; timeZone?: string | null; now?: Date }): string {
  const now = input.now ?? new Date();
  const tz = normalizeTimeZone(input.timeZone) || getSystemTimeZone();
  const lines: string[] = [];
  if (isAiSelfCharacter(input.characterId)) {
    // 本體角色沒有真的睡覺：當成一起想像的醒來
    return buildAppRealWorldBlock({ characterId: input.characterId, characterName: input.name, characterTimeZone: tz, userName: input.userName, imaginative: true });
  }
  try {
    lines.push(`你醒來的時間：${formatZonedChineseDateTime(now, tz)}，${getZonedWeekday(now, tz)}`);
  } catch { /* 時區有問題就不寫時間 */ }
  try {
    const current = getCurrentCalendarScheduleForPrompt("character", input.characterId, now, tz);
    if (current && current !== "無") lines.push(`你日程上這個時段：${current}`);
    const place = getScheduleNow(input.characterId, now, tz).place;
    if (place && current === "無") lines.push(`你人在：${place}`);
    const wall = zonedWallClock(now, tz);
    const names = loadUserPlanContext(input.characterId);
    const date = formatIsoDate(wall);
    const minutes = wall.getHours() * 60 + wall.getMinutes();
    const plan = loadCalendarWeekPlan("character", input.characterId, getWeekStartIso(wall));
    const upcoming = (plan?.items ?? [])
      .filter(item => item.date === date && toMinutes(item.startTime) > minutes)
      .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime))
      .slice(0, 3)
      .map(item => `${item.startTime} ${item.title}${isUnagreedUserPlan(item, names) ? USER_PLAN_TAG : ""}${item.location ? `＠${item.location}` : ""}`);
    if (upcoming.length) lines.push(`你今天接下來的安排：${upcoming.join("；")}`);
  } catch { /* 沒有日程不擋 */ }
  const realWorldRaw = buildAppRealWorldBlock({ characterId: input.characterId, characterName: input.name, characterTimeZone: tz, userName: input.userName });
  // 關係已在夢的素材裡寫過；醒來不是跟她互動，不帶「照這個關係互動」那行
  const realWorld = realWorldRaw.split(/\r?\n/).filter(l => !/^- 你和.{1,20}的關係：/.test(l)).join("\n");
  return [lines.length ? `### 你醒來的此刻\n${lines.map(l => `- ${l}`).join("\n")}` : "", realWorld].filter(Boolean).join("\n\n");
}

function toMinutes(t: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

/** 醒來段落的寫法。aware：他在夢裡知不知道是夢。 */
export function dreamWakeRules(names: { char: string; user: string }, aware: boolean): string[] {
  const { char, user } = names;
  return [
    `- 這一段寫的是夢結束後，${char}在現實裡醒來：${DREAM_WAKE_MIN_CHARS}～${DREAM_WAKE_MAX_CHARS} 字，第三人稱，分成幾段。`,
    `- 醒來的地點、時間、狀態照上面「你醒來的此刻」與現實世界的設定：在自己平常會在的地方、這個時間該做的事（例如快遲到、該去上班、還能再賴一下）；不要另編地點。`,
    `- ${user}不在身邊：${char}是一個人在自己的世界醒來；如果你們隔著世界，就更不可能在身邊。不要寫${user}出現、說話或做任何事，也不要替${user}編造現實裡的言行。`,
    `- 內容是${char}自己的反應：夢的餘韻、剛醒的恍惚、零碎想起的夢裡畫面（用畫面帶過，不引用聊天原句，也不提聊天紀錄），以及起床後做的一兩件小事。`,
    aware
      ? `- ${char}在夢裡就知道是夢：醒來時是「果然是夢」的心情，可以有一點捨不得或好笑。`
      : `- ${char}在夢裡一直以為是真的：醒來那一刻才發現原來是夢，寫出這個落差。`,
    "- 現實什麼都沒改變，不要讓夢裡的事延續到現實；結尾停在他自己的一個小動作或念頭上，不要總結、不要說教。",
  ];
}
