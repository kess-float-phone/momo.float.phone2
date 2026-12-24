// lib/schedule-relations.ts — 排日程時看一眼「有關係的人」已經排了什麼，讓一起做的事時間地點對得上。
// 只讀本機已排好的日程，不呼叫模型；不同世界的角色不帶，別人跟使用者的約定與細節（可能是私事）也不帶。
import { loadCalendarWeekPlan } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { areCharactersInSameWorld, getCharacterWorldGroup } from "./character-world-storage";
import { loadChatSessions } from "./chat-storage";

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

/** 給提示詞用的幾行；沒有可以對的就回空陣列。 */
export function buildRelatedScheduleLines(characterId: string, weekStart: string, dates: readonly string[], userName?: string): string[] {
  const selfName = loadCharacters().find(c => c.id === characterId)?.name?.trim() ?? "";
  if (!selfName) return [];
  const wanted = new Set(dates);
  const shared: string[] = [];
  const others: string[] = [];
  for (const person of findScheduleRelatedCharacters(characterId, weekStart)) {
    const items = (loadCalendarWeekPlan("character", person.id, weekStart)?.items ?? [])
      .filter(item => wanted.has(item.date) && item.kind !== "meetup" && !(userName && mentions(`${item.title} ${item.location}`, userName)));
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
