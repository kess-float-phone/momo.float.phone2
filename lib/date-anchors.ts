// lib/date-anchors.ts — 把「明天、下週三、12/29」算成真正的日期和還有幾天，免得他自己推錯。
// 全部是純函式；照記下那天、照那個人的時區算。只改送出的文字，不改存檔。
import { beforeSleep } from "./memory-time-anchor";
import { getZonedWeekday } from "./character-time";
import { nextDay, zonedDay } from "./letter-post";

const DAY_MS = 86_400_000;
const WEEK = "一二三四五六日";
const stamp = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** b 比 a 晚幾天 */
export const daysBetween = (a: string, b: string): number => Math.round((stamp(b) - stamp(a)) / DAY_MS);
const weekdayOf = (day: string) => `週${WEEK[(new Date(stamp(day)).getUTCDay() + 6) % 7]}`;

export function countdown(day: string, today: string): string {
  const days = daysBetween(today, day);
  if (days === 0) return "就是今天";
  if (days === 1) return "明天，還有 1 天";
  if (days === 2) return "後天，還有 2 天";
  if (days > 2) return `還有 ${days} 天`;
  return days === -1 ? "是昨天，已經過了" : `${-days} 天前，已經過了`;
}
const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const full = (day: string, today: string) => `${day.slice(0, 4) === today.slice(0, 4) ? "" : `${Number(day.slice(0, 4))}/`}${short(day)} ${weekdayOf(day)}`;

const REL = /大後天|後天|明[天日早晚]|(下下|下|這|本)(?:個)?(?:週|星期|禮拜)([一二三四五六日天])/g;
const ABS = /(?:(\d{4})[/年-])?(\d{1,2})(?:\/|月)(\d{1,2})日?/g;

/** 文字裡說到的將來的日子：{原本的說法, 真正的日期} */
export function futureDaysIn(text: string, saidOn: string): Array<{ word: string; day: string }> {
  const out: Array<{ word: string; day: string }> = [];
  const add = (word: string, day: string) => { if (!out.some(item => item.word === word)) out.push({ word, day }); };
  for (const m of text.matchAll(REL)) {
    if (m[2]) {
      const monday = nextDay(saidOn, -((new Date(stamp(saidOn)).getUTCDay() + 6) % 7));
      const weeks = m[1] === "下下" ? 14 : m[1] === "下" ? 7 : 0;
      add(m[0], nextDay(monday, weeks + WEEK.indexOf(m[2] === "天" ? "日" : m[2])));
    } else add(m[0], nextDay(saidOn, m[0] === "大後天" ? 3 : m[0] === "後天" ? 2 : 1));
  }
  for (const m of text.matchAll(ABS)) {
    const month = Number(m[2]), date = Number(m[3]);
    if (month < 1 || month > 12 || date < 1 || date > 31) continue;
    // 「8/10 分」是打分數，不是日子
    if (!m[1] && m[0].includes("/") && /^ ?分(?![手組享開店配班別批頭局校部隊])/.test(text.slice(m.index + m[0].length))) continue;
    const at = (year: number) => `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
    let day = at(m[1] ? Number(m[1]) : Number(saidOn.slice(0, 4)));
    // 年底說 1/2，指的是明年
    if (!m[1] && daysBetween(saidOn, day) < -180) day = at(Number(saidOn.slice(0, 4)) + 1);
    if (nextDay(day, 0) === day && daysBetween(saidOn, day) >= 0) add(m[0], day);
  }
  // 「2027-01-04」這種寫法
  for (const m of text.matchAll(/(?<![\d-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d-])/g)) {
    const day = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    if (Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= 31 && nextDay(day, 0) === day && daysBetween(saidOn, day) >= 0) add(m[0], day);
  }
  // 只說幾號：這個月還沒過就是這個月，過了就是下個月
  for (const m of text.matchAll(/(^|[^\d月/])(\d{1,2}) ?號(?!線|碼|公車|樓|房|出口)/g)) {
    const date = Number(m[2]);
    if (date < 1 || date > 31) continue;
    const [year, month] = saidOn.split("-").map(Number);
    const at = (add: number) => new Date(Date.UTC(year, month - 1 + add, date)).toISOString().slice(0, 10);
    const day = [at(0), at(1), at(2)].find(item => Number(item.slice(8)) === date && daysBetween(saidOn, item) >= 0);
    if (day) add(`${date} 號`, day);
  }
  return out;
}

/** 接在那句後面的日期說明；沒說到將來的日子回空字串 */
export function dayNote(text: string, saidAt: Date, now: Date, timeZone: string): string {
  if (!Number.isFinite(saidAt.getTime())) return "";
  const saidOn = zonedDay(saidAt, timeZone), today = zonedDay(now, timeZone);
  const all = futureDaysIn(text, saidOn);
  if (!all.length) return "";
  // 凌晨說的「明天」常常是指睡醒後的同一天：分不出來就不給日期，寫明是哪天凌晨說的。後面已經寫了日期的照寫的
  const midnight = saidAt.getUTCMinutes() === 0 && saidAt.getUTCSeconds() === 0 && hourIn(saidAt, timeZone) === 0;
  const late = /凌晨說的/.test(text) || (!midnight && beforeSleep(saidAt.toISOString(), [], timeZone));
  const unsure = late ? all.filter(({ word }) => /^明/.test(word) && !new RegExp(`${word}\\s*[（(]?\\s*\\d{1,2}(?:\\/|月)\\d{1,2}(?!\\s*凌晨)`).test(text)) : [];
  const days = all.filter(item => !unsure.includes(item) && !(unsure.length && item.day === saidOn));
  const vague = unsure.length ? `「${unsure[0].word}」是 ${short(saidOn)} 凌晨說的，可能是睡醒後的當天，也可能是隔天，看前後文` : "";
  if (!days.length) return `（${vague}）`;
  return `（${days.map(({ word, day }) => `說的「${word}」是 ${full(day, today)}，${countdown(day, today)}`).join("；")}${vague ? `；${vague}` : ""}）`;
}

const dayText = (day: string) => `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日（${weekdayOf(day)}）`;
const hourIn = (now: Date, timeZone: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now));

/** 此刻段裡的今天、明天；凌晨多寫一句睡醒還是今天 */
export function todayLines(input: { now: Date; userTimeZone: string; characterTimeZone?: string; userName: string; /** 他那邊的日期另外算（本體、不同世界）：只寫她那邊的 */ onlyUser?: boolean }): string[] {
  const { now, userTimeZone, characterTimeZone, userName, onlyUser } = input;
  const one = (zone: string, whose: string, sleeper: string) => {
    const today = zonedDay(now, zone);
    const lines = [`${whose}今天是 ${dayText(today)}，明天是 ${dayText(nextDay(today))}。`];
    if (hourIn(now, zone) < 6) lines.push(`${whose}已經過了半夜，現在算 ${dayText(today)}：${sleeper}睡一覺醒來還是 ${dayText(today)}，不是隔天。`);
    return lines;
  };
  const sameDay = !characterTimeZone || (zonedDay(now, characterTimeZone) === zonedDay(now, userTimeZone) && hourIn(now, characterTimeZone) === hourIn(now, userTimeZone));
  const lines = onlyUser ? one(userTimeZone, `${userName}那邊`, userName) : sameDay ? one(userTimeZone, "", `你或${userName}`) : [...one(characterTimeZone!, "你那邊", "你"), ...one(userTimeZone, `${userName}那邊`, userName)];
  return [...lines, "約好的事在哪一天、還有幾天，照那件事後面附的日期說；禁止自己推，禁止每天都說成明天。"];
}
