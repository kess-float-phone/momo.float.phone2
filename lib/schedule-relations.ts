// lib/schedule-relations.ts — 排日程時看一眼「有關係的人」已經排了什麼，讓一起做的事時間地點對得上。
// 只讀本機已排好的日程，不呼叫模型；不同世界的角色不帶，別人跟使用者的約定與細節（可能是私事）也不帶。
import { carryScheduleExtras, deleteCalendarScheduleItem, loadCalendarWeekPlan, upsertCalendarScheduleItem } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { areCharactersInSameWorld, getCharacterWorldGroup } from "./character-world-storage";
import { loadChatSessions } from "./chat-storage";
import { getWeekStartIso, parseIsoDate } from "./calendar-utils";
import { isUserPromise, loadUserPlanContext, planTitle } from "./schedule-user-plan";

const MAX_PEOPLE = 5;
const MAX_SHARED_LINES = 24;
const MAX_OTHER_LINES = 24;

const mentions = (text: string | undefined, name: string): boolean => name.length >= 2 && !!text && text.includes(name);
const itemText = (item: CalendarScheduleItem): string => `${item.title} ${item.location} ${item.detail ?? ""}`;
const profileText = (c: Character): string => `${c.persona ?? ""}\n${c.personality ?? ""}`;

/** 有關係的人：同一個世界，而且設了關係、人設提到對方、日程提到對方，或在同一個群組裡。 */
export function findScheduleRelatedCharacters(characterId: string, weekStart: string): Character[] {
  const characters = loadCharacters();
  const self = characters.find(c => c.id === characterId);
  const selfName = self?.name?.trim() ?? "";
  if (!self || !selfName) return [];
  const relations = getCharacterWorldGroup(characterId)?.relations ?? [];
  const linked = new Set(relations
    .filter(r => r.fromCharacterId === characterId || r.toCharacterId === characterId)
    .map(r => (r.fromCharacterId === characterId ? r.toCharacterId : r.fromCharacterId)));
  const groupMates = new Set(loadChatSessions()
    .filter(s => s.isGroup && (s.participantIds ?? []).includes(characterId))
    .flatMap(s => s.participantIds ?? []));
  const selfItems = loadCalendarWeekPlan("character", characterId, weekStart)?.items ?? [];

  return characters
    .filter(other => other.id !== characterId && !!other.name?.trim() && areCharactersInSameWorld(characterId, other.id))
    .map(other => {
      const name = other.name.trim();
      const otherItems = loadCalendarWeekPlan("character", other.id, weekStart)?.items ?? [];
      const score =
        (linked.has(other.id) ? 8 : 0) +
        (otherItems.some(item => mentions(itemText(item), selfName)) || selfItems.some(item => mentions(itemText(item), name)) ? 4 : 0) +
        (mentions(profileText(self), name) || mentions(profileText(other), selfName) ? 2 : 0) +
        (groupMates.has(other.id) ? 1 : 0);
      return { other, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PEOPLE)
    .map(entry => entry.other);
}

const weekOf = (date: string): string => getWeekStartIso(parseIsoDate(date));

/**
 * 兩個人一起的事（日程兩邊都有、都寫到對方名字、同一天同時間開始）：一邊改了時間地點或取消，另一邊跟著改。
 * next＝null 是取消。跟使用者約好的不算（那是他跟她兩個人的事）。回傳跟著改的人名。
 */
export function syncSharedSchedule(characterId: string, prev: CalendarScheduleItem, next: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location"> | null): string[] {
  if (next && next.date === prev.date && next.startTime === prev.startTime && next.endTime === prev.endTime && next.location === prev.location) return [];
  const characters = loadCharacters();
  const selfName = characters.find(c => c.id === characterId)?.name?.trim() ?? "";
  if (!selfName || prev.kind === "meetup" || prev.agreed) return [];
  const changed: string[] = [];
  for (const other of characters) {
    const name = other.name?.trim() ?? "";
    if (other.id === characterId || !mentions(itemText(prev), name) || !areCharactersInSameWorld(characterId, other.id)) continue;
    const week = weekOf(prev.date);
    const twin = (loadCalendarWeekPlan("character", other.id, week)?.items ?? []).find(item =>
      item.date === prev.date && item.startTime === prev.startTime && item.kind !== "meetup" && !item.agreed && mentions(itemText(item), selfName));
    if (!twin) continue;
    if (!next) {
      deleteCalendarScheduleItem("character", other.id, week, twin.id);
    } else {
      const nextWeek = weekOf(next.date);
      if (nextWeek !== week) deleteCalendarScheduleItem("character", other.id, week, twin.id);
      upsertCalendarScheduleItem("character", other.id, nextWeek, {
        ...twin,
        weekday: undefined,
        date: next.date,
        startTime: next.startTime,
        endTime: next.endTime,
        location: next.location,
        detail: undefined,
        ...carryScheduleExtras(twin, { title: twin.title, location: next.location }),
      });
    }
    changed.push(name);
  }
  return changed;
}

const PRIVATE_PLAN = "有私人安排";

/**
 * 群聊共用的「誰現在在做什麼」只寫在場的人本來就看得到的：跟使用者約的事不寫是什麼、跟誰、在哪，細節也不寫。
 * 完整的那句只放在他自己的區塊。
 */
export function toGroupVisibleItem(item: CalendarScheduleItem, characterId: string, userName?: string): CalendarScheduleItem {
  const context = loadUserPlanContext(characterId);
  const names = [...context.names, ...(userName?.trim() ? [userName.trim()] : [])];
  const withUser = ((item.kind === "meetup" || item.agreed) && isUserPromise(item, context)) || names.some(name => mentions(`${planTitle(item, context)} ${item.location} ${item.detail ?? ""}`, name));
  const { detail: _detail, ...rest } = item;
  return withUser ? { ...rest, title: PRIVATE_PLAN, location: "", kind: undefined, agreed: undefined } : rest;
}

/** 給提示詞用的幾行；沒有可以對的就回空陣列。 */
export function buildRelatedScheduleLines(characterId: string, weekStart: string, dates: readonly string[], userName?: string): string[] {
  const selfName = loadCharacters().find(c => c.id === characterId)?.name?.trim() ?? "";
  if (!selfName) return [];
  // 跟使用者有關的都不帶：她的全名、只叫後兩個字，還有標題沒寫名字但標了約好的
  const userNames = [...loadUserPlanContext(characterId).names, ...(userName?.trim() ? [userName.trim()] : [])];
  const wanted = new Set(dates);
  const shared: string[] = [];
  const others: string[] = [];
  for (const person of findScheduleRelatedCharacters(characterId, weekStart)) {
    const items = (loadCalendarWeekPlan("character", person.id, weekStart)?.items ?? [])
      .filter(item => wanted.has(item.date) && item.kind !== "meetup" && !item.agreed && !userNames.some(name => mentions(`${item.title} ${item.location}`, name)));
    for (const item of items) {
      const line = `${item.date} ${item.startTime}-${item.endTime} ${person.name.trim()}：${item.title.slice(0, 40)}${item.location ? ` @${item.location.slice(0, 20)}` : ""}`;
      if (mentions(itemText(item), selfName)) shared.push(line);
      else others.push(line);
    }
  }
  if (shared.length === 0 && others.length === 0) return [];
  return [
    ...(shared.length > 0
      ? [`別人已經排好、有${selfName}一起的事：`, ...shared.sort().slice(0, MAX_SHARED_LINES), `這些事也要出現在${selfName}的日程裡：日期、開始時間和地點照上面寫，內容換成${selfName}的角度。`]
      : []),
    ...(others.length > 0
      ? ["他認識的人那幾天在忙什麼（只用來避免撞在一起，不要寫成他知道的事）：", ...others.sort().slice(0, MAX_OTHER_LINES), "要跟這些人見面或共事時，挑對方有空的時間，或跟對方正在做的事對得上。"]
      : []),
  ];
}
