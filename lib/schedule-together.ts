// lib/schedule-together.ts — 「最近跟誰一起做過」：日曆上過去 14 天、跟同世界的角色一起、已經結束也沒取消的事。
// 換週之後日程那段看不到上週，靠這裡接上。只讀本機日程，不呼叫模型、不寫進記憶。是不是一起，判斷在 schedule-relations。
import { loadCalendarWeekPlan, planContextFor, zonedWallClock } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, getWeekStartIso, getWeekdayLabel, timeToMinutes } from "./calendar-utils";
import { scheduleTimeZoneOf } from "./char-routine";
import type { Character } from "./character-types";
import { isAiSelfCharacter } from "./real-world/prompt";
import { hidesFromSomeone, isApartItem, isPrivatePlan, isTogetherItem, itemText, overlapsEnough, placesDiffer, relatedLookup, togetherLevel, toGroupVisibleItem, worldPeople } from "./schedule-relations";
import { isUnagreedUserPlan } from "./schedule-user-plan";

const DAYS = 14;
const MAX_LINES = 6;
const MAX_GROUP_LINES = 4;
export const TOGETHER_TITLE = "最近跟誰一起做過";
const TOGETHER_FACTS = "聊天裡說過沒去、改期或換地方的，以聊過的為準。對方當時的心事和私事不知道，禁止猜。";
/** 聊天、線下、劇情 */
export const TOGETHER_CHAT_NOTE = `${TOGETHER_FACTS}話題有關或使用者問到才講，禁止每次都主動提。`;
/** 日記、朋友圈 */
const TOGETHER_POST_NOTE = `${TOGETHER_FACTS}偶爾自然帶到就好，禁止每篇照念。`;

type Side = { character: Character; name: string; item: CalendarScheduleItem };

/** schedule：這次真的帶進去的日程。那裡已經寫了這件事、也看得出跟誰的，不再重複 */
function alreadyListed(schedule: string, item: CalendarScheduleItem, names: readonly string[]): boolean {
  if (!names.every(name => item.title.includes(name))) return false;
  const spot = `${item.startTime}-${item.endTime} @${item.location || "未定"} `;
  return schedule.split("\n").some(line => (line.startsWith(`${item.date} `) ? [line] : line.split("；").filter(part => part.includes(`${item.date} `)))
    .some(part => part.split("；").some(entry => entry.includes(spot) && entry.includes(item.title))));
}

export function buildRecentTogetherLines(characterId: string, schedule: string, now: Date = new Date(), group?: { userName: string }): string[] {
  const world = worldPeople(characterId);
  if (!world?.others.length || isAiSelfCharacter(characterId)) return [];
  const wall = zonedWallClock(now, scheduleTimeZoneOf(characterId)), minute = wall.getHours() * 60 + wall.getMinutes();
  const day = (back: number) => new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() - back);
  const today = formatIsoDate(day(0)), first = formatIsoDate(day(DAYS));
  const weeks = [...new Set([0, 7, DAYS].map(back => getWeekStartIso(day(back))))];
  const itemsOf = (id: string) => weeks.flatMap(week => loadCalendarWeekPlan("character", id, week)?.items ?? []).filter(item => item.date >= first && item.date <= today);
  // 跟使用者約好的、要使用者一起參與的都不算：有沒有真的做，看聊天
  const userless = (id: string) => {
    let context: ReturnType<typeof planContextFor> | undefined; // 真的有時間疊到的人才讀
    return (item: CalendarScheduleItem) => !item.cancelled && !(context ??= planContextFor(id)).cancelled?.has(item.id) && item.kind !== "meetup" && !item.agreed && !isUnagreedUserPlan({ ...item, source: "generated" }, context);
  };
  const mine = itemsOf(characterId).filter(userless(characterId)).filter(item => item.date < today || timeToMinutes(item.endTime) <= minute)
    .sort((a, b) => b.date.localeCompare(a.date) || timeToMinutes(b.startTime) - timeToMinutes(a.startTime));
  if (!mine.length) return [];
  const others = world.others.filter(({ character }) => !isAiSelfCharacter(character.id)).map(person => ({ ...person, all: itemsOf(person.character.id), ok: userless(person.character.id) }));
  const related = relatedLookup();
  const level = (a: Side, b: Side) => togetherLevel({ id: a.character.id, name: a.name, item: a.item }, { id: b.character.id, name: b.name, item: b.item }, () => related(a.character, b.character));

  const seen = new Map<string, number>(), out: Array<{ item: CalendarScheduleItem; names: string[] }> = [];
  const max = group ? MAX_GROUP_LINES : MAX_LINES;
  for (const item of mine) {
    if (group && (hidesFromSomeone(itemText(item)) || isPrivatePlan(toGroupVisibleItem(item, characterId, group.userName)))) continue;
    const self: Side = { character: world.self, name: world.selfName, item };
    const near = others.map(person => ({ ...person, here: person.all.filter(entry => overlapsEnough(item, entry)) })).filter(person => !isApartItem(itemText(item), person.name));
    const found = new Map<string, Side | null>();
    for (const person of near) {
      const twin = person.here.filter(person.ok).map(entry => ({ ...person, item: entry })).find(side => level(self, side));
      if (twin) found.set(person.character.id, twin);
      // 只有他自己寫了：對方那邊取消了、不是一起、或那時在別處忙，兩個人就對不上，不寫
      else if (isTogetherItem(itemText(item), person.name) && !person.here.some(entry => entry.cancelled || isApartItem(itemText(entry), world.selfName) || (entry.availability !== "free" && placesDiffer(item, entry)))) found.set(person.character.id, null);
    }
    // 三個人以上同一場：跟已經在場的人是同一件的，也在場
    for (let grew = true; grew;) {
      grew = false;
      for (const person of near) {
        if (found.has(person.character.id)) continue;
        const twin = person.here.filter(person.ok).map(entry => ({ ...person, item: entry }))
          .find(side => !placesDiffer(item, side.item) && !isApartItem(itemText(side.item), world.selfName) && [...found.values()].some(there => there && level(there, side)));
        if (twin) { found.set(person.character.id, twin); grew = true; }
      }
    }
    if (!found.size) continue;
    const names = near.filter(person => found.has(person.character.id)).map(person => person.character.name.trim());
    // 同一件被切成兩段的合成一條
    const key = [item.date, item.title, item.location].join("|"), old = seen.get(key);
    if (old !== undefined) { out[old].names = [...new Set([...out[old].names, ...names])]; continue; }
    if (alreadyListed(schedule, item, names)) continue;
    if (out.length >= max) break;
    seen.set(key, out.length);
    out.push({ item, names });
  }
  return out.map(({ item, names }) => `- ${item.date} ${getWeekdayLabel(item.date)}，跟${names.join("、")}${item.location ? `，在${item.location.slice(0, 20)}` : ""}：${item.title.slice(0, 40)}`);
}

/** 接在日程後面。group：群聊、圍觀群每位成員各放自己那份，怎麼用的那句全群只寫一次（TOGETHER_CHAT_NOTE） */
export function withRecentTogether(characterId: string, schedule: string, now: Date = new Date(), { post = false, group }: { post?: boolean; group?: { userName: string } } = {}): string {
  const lines = buildRecentTogetherLines(characterId, schedule, now, group);
  if (!lines.length) return schedule;
  return [schedule, "", `${TOGETHER_TITLE}（日程上已經過去的事，由新到舊）：`, ...lines, ...(group ? [] : [post ? TOGETHER_POST_NOTE : TOGETHER_CHAT_NOTE])].join("\n");
}
