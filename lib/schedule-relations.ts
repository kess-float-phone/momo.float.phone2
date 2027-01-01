// lib/schedule-relations.ts — 排日程時看一眼「有關係的人」已經排了什麼，讓一起做的事時間地點對得上。
// 只讀本機已排好的日程，不呼叫模型；不同世界的角色不帶，別人跟使用者的約定與細節（可能是私事）也不帶。
import { carryScheduleExtras, deleteCalendarScheduleItem, loadCalendarWeekPlan, upsertCalendarScheduleItem } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { areCharactersInSameWorld, getCharacterWorldGroup } from "./character-world-storage";
import { loadChatSessions } from "./chat-storage";
import { getWeekStartIso, parseIsoDate, timeToMinutes } from "./calendar-utils";
import { isUserPromise, loadUserPlanContext, mayNameUser, namesUser, planTitle } from "./schedule-user-plan";

const MAX_PEOPLE = 5;
const MAX_SHARED_LINES = 24;
const MAX_OTHER_LINES = 24;

const mentions = (text: string | undefined, name: string): boolean => name.length >= 2 && !!text && text.includes(name);
const escapeName = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 寫明瞞著他、沒有跟他一起，或只是想約、還在問的 */
export function isApartItem(text: string, name: string): boolean {
  if (!mentions(text, name)) return false;
  const who = escapeName(name);
  return new RegExp(`(?:瞞|背|避開|躲|不讓|別讓|不想讓|不告訴|沒告訴|別告訴)[^，。；！？]{0,4}${who}`).test(text)
    // 「不跟他吃飯」「沒空陪他」：寫明沒有一起
    || new RegExp(`(?:不|沒|別|無法)[^，。；！？]{0,3}(?:和|跟|與|陪|約|找)[^，。；！？]{0,6}${who}`).test(text)
    // 「想約他」「問他要不要一起」：還沒說好
    || new RegExp(`(?:想(?!辦法)|打算|考慮)[^，。；！？]{0,3}(?:和|跟|與|陪|約|找)[^，。；！？]{0,6}${who}|(?<![慰訪])問[^，。；！？]{0,3}${who}`).test(text);
}

/** 明確寫一起做的事才算同行：「和他吃飯」「一起」「約好」。只提到名字、替他準備、瞞著他的都不算。 */
export function isTogetherItem(text: string, name: string): boolean {
  if (!mentions(text, name) || isApartItem(text, name)) return false;
  const who = escapeName(name);
  if (new RegExp(`(?:和|跟|與|陪|約|找)[^，。；！？]{0,6}${who}(?!的(?:禮物|生日|驚喜|事|資料|報告|信|東西)|有關|無關)`).test(text)) return true;
  return new RegExp(`${who}[^，。；！？]{0,8}(?:一起|一同|同行|約好|約了|相約|碰面|會合)|(?:一起|一同|同行|約好|約了|相約|碰面|會合)[^，。；！？]{0,8}${who}`).test(text);
}

export const itemText = (item: CalendarScheduleItem): string => `${item.title} ${item.location} ${item.detail ?? ""}`;
const profileText = (c: Character): string => `${c.persona ?? ""}\n${c.personality ?? ""}`;

/** 到處都有的地方：兩個人都寫「餐廳」「辦公室」不代表同一個地方、更不代表一起 */
const COMMON_PLACE_RE = /住處|住所|公寓|宿舍|臥室|客廳|廚房|浴室|書房|陽台|房間|家裡|家中|家|基地|總部|辦公室|辦公桌|辦公大樓|公司|單位|會議室|休息室|餐廳|食堂|飯廳|麵店|小吃店|早餐店|咖啡廳|咖啡店|便利商店|超市|商店|商場|百貨|健身房|圖書館|公園|學校|教室|醫院|車站|停車場|街上|街道|路上|外面|戶外|室內|線上|網路|附近|樓下|樓上|自己|他的|某|未定|[\d一二三四五六七八九十第]+(?:樓|號|區|室|間|層)?|[的旁內裡外]/g;
/** 自己過日子的事：沒寫名字就不會是一起 */
const DAILY_RE = /睡|就寢|補眠|起床|賴床|洗澡|盥洗|淋浴|泡澡|刷牙|梳洗|休息|發呆|放空|滑手機|通勤|移動|搭車|開車|騎車|步行|走路|回家|出門|前往|返回|出發/;
/** 誰都可能同時在做的事，拿掉之後還剩下的才是這件事的關鍵詞 */
const COMMON_WORDS_RE = /吃飯|用餐|聚餐|早午餐|早餐|午餐|晚餐|宵夜|下午茶|咖啡|開會|會議|例會|工作|公務|公事|上班|加班|下班|值班|值勤|輪值|任務|訓練|練習|討論|報告|資料|文件|清單|準備|整理|處理|確認|檢查|核對|例行|日常|行程|安排|聊天|散步|逛街|購物|運動|健身|看書|讀書|看電影|電影|遊戲|手機|今天|下午|上午|晚上|早上|一起|同事|隊友|繼續|進行|完成|參加|協助|負責|[吃喝去到在的了把跟和與對做]|[^\p{L}\p{N}]+/gu;
const MEAL_RE = /吃|餐|宵夜|飯|火鍋|下午茶/;
const MEETING_RE = /開會|會議|例會|簡報/;
const plainPlace = (text: string): string => text.replace(/[^\p{L}\p{N}→]/gu, "").toLowerCase();
const isMoving = (item: CalendarScheduleItem): boolean => item.location.includes("→") || item.title.includes("→");

/** 事項拿掉泛詞、地點、人名之後，過半的字是一樣的（至少兩個字連在一起） */
function sharesKeyword(a: CalendarScheduleItem, b: CalendarScheduleItem, names: readonly string[]): boolean {
  const parts = (item: CalendarScheduleItem) => [...names, item.location].filter(word => word.trim().length >= 2)
    .reduce((text, word) => text.split(word).join(" "), item.title).toLowerCase().replace(COMMON_WORDS_RE, " ").split(" ").filter(part => part.length >= 2);
  const x = parts(a), y = parts(b);
  const size = (list: string[]) => list.join("").length;
  const [small, big] = size(x) <= size(y) ? [x, y] : [y, x];
  let same = 0;
  for (const part of small) {
    const hit = new Set<number>();
    for (let i = 0; i + 2 <= part.length; i++) if (big.some(other => other.includes(part.slice(i, i + 2)))) { hit.add(i); hit.add(i + 1); }
    same += hit.size;
  }
  return same >= 2 && same > size(small) / 2;
}

export type ScheduleSide = { id: string; /** 同一個世界有兩個人叫這個名字時給空字串：分不出寫的是誰 */ name: string; item: CalendarScheduleItem };
/** sure：兩邊都寫明跟對方一起，可以連動；likely：看起來是同一件，只拿來提醒，禁止照這個改或刪別人的日程 */
export type TogetherLevel = "sure" | "likely" | null;

const overlapMinutes = (a: CalendarScheduleItem, b: CalendarScheduleItem): number => a.date !== b.date ? 0
  : Math.min(timeToMinutes(a.endTime), timeToMinutes(b.endTime)) - Math.max(timeToMinutes(a.startTime), timeToMinutes(b.startTime));
const lengthOf = (item: CalendarScheduleItem): number => timeToMinutes(item.endTime) - timeToMinutes(item.startTime);
/** 同一天，重疊半小時以上，或蓋過比較短那件的一半 */
export function overlapsEnough(a: CalendarScheduleItem, b: CalendarScheduleItem): boolean {
  const minutes = overlapMinutes(a, b);
  return (a.date === b.date && a.startTime === b.startTime) || minutes > 0 && (minutes >= 30 || minutes * 2 >= Math.min(lengthOf(a), lengthOf(b)));
}
/** 兩邊都寫了地方、而且不一樣 */
export const placesDiffer = (a: CalendarScheduleItem, b: CalendarScheduleItem): boolean => {
  const x = plainPlace(a.location), y = plainPlace(b.location);
  return Boolean(x && y) && !x.includes(y) && !y.includes(x);
};

/** 兩個人各自的一條日程是不是同一件一起做的事。全 App 只有這一套：改期連動、排日程對齊、「最近跟誰一起做過」都用它。純比對，不呼叫模型。 */
export function togetherLevel(a: ScheduleSide, b: ScheduleSide, related: () => boolean): TogetherLevel {
  if (a.item.cancelled || b.item.cancelled || !overlapsEnough(a.item, b.item)) return null;
  const textA = itemText(a.item), textB = itemText(b.item);
  if (isApartItem(textA, b.name) || isApartItem(textB, a.name)) return null;
  const aSays = isTogetherItem(textA, b.name), bSays = isTogetherItem(textB, a.name);
  if (aSays && bSays) return a.item.startTime === b.item.startTime || !placesDiffer(a.item, b.item) ? "sure" : null;
  const place = plainPlace(a.item.location);
  if (!place || place !== plainPlace(b.item.location)) return null;
  const names = [a.name, b.name].filter(Boolean);
  if (aSays || bSays) {
    // 只有一邊寫了名字：另一邊要在同一個地方做同一類的事
    const other = aSays ? b.item : a.item;
    if (DAILY_RE.test(other.title)) return null;
    const both = (re: RegExp) => re.test(a.item.title) && re.test(b.item.title);
    return both(MEAL_RE) || both(MEETING_RE) || sharesKeyword(a.item, b.item, names) ? "likely" : null;
  }
  // 兩邊都沒寫名字：具體地點一樣、不是自己過日子的事、事項的關鍵詞也一樣，而且本來就有關係
  if (isMoving(a.item) || isMoving(b.item) || DAILY_RE.test(a.item.title) || DAILY_RE.test(b.item.title)) return null;
  const specific = names.reduce((text, name) => text.split(plainPlace(name)).join(""), place).replace(COMMON_PLACE_RE, "");
  return specific.length >= 2 && sharesKeyword(a.item, b.item, names) && related() ? "likely" : null;
}

/** 同一個世界的每個人；名字重複的給空字串 */
export function worldPeople(characterId: string): { self: Character; selfName: string; others: Array<{ character: Character; name: string }> } | null {
  const characters = loadCharacters();
  const self = characters.find(c => c.id === characterId);
  if (!self?.name?.trim()) return null;
  const members = new Set(getCharacterWorldGroup(characterId)?.memberIds ?? []);
  const near = characters.filter(c => c.id === characterId || members.has(c.id));
  const nameOf = (c: Character) => { const name = c.name?.trim() ?? ""; return near.filter(x => x.name?.trim() === name).length === 1 ? name : ""; };
  return { self, selfName: nameOf(self), others: near.filter(c => c.id !== characterId).map(character => ({ character, name: nameOf(character) })) };
}

/** 兩個人有沒有關係：設了關係、人設提到對方，或在同一個群組裡 */
function relationScore(self: Character, other: Character, groups = loadChatSessions().filter(s => s.isGroup)): number {
  const linked = (getCharacterWorldGroup(self.id)?.relations ?? []).some(r => (r.fromCharacterId === self.id && r.toCharacterId === other.id) || (r.fromCharacterId === other.id && r.toCharacterId === self.id));
  return (linked ? 8 : 0)
    + (mentions(profileText(self), other.name?.trim() ?? "") || mentions(profileText(other), self.name?.trim() ?? "") ? 2 : 0)
    + (groups.some(s => s.participantIds?.includes(self.id) && s.participantIds.includes(other.id)) ? 1 : 0);
}

/** 一次要比很多條時用：同兩個人只查一次 */
export function relatedLookup(): (a: Character, b: Character) => boolean {
  const seen = new Map<string, boolean>();
  let groups: ReturnType<typeof loadChatSessions> | undefined;
  return (a, b) => {
    const key = [a.id, b.id].sort().join("|");
    if (!seen.has(key)) seen.set(key, relationScore(a, b, groups ??= loadChatSessions().filter(s => s.isGroup)) > 0);
    return seen.get(key)!;
  };
}

/** 有關係的人：同一個世界，而且設了關係、人設提到對方、日程提到對方，或在同一個群組裡。 */
export function findScheduleRelatedCharacters(characterId: string, weekStart: string): Character[] {
  const characters = loadCharacters();
  const self = characters.find(c => c.id === characterId);
  const selfName = self?.name?.trim() ?? "";
  if (!self || !selfName) return [];
  const groups = loadChatSessions().filter(s => s.isGroup);
  const selfItems = loadCalendarWeekPlan("character", characterId, weekStart)?.items ?? [];

  return characters
    .filter(other => other.id !== characterId && !!other.name?.trim() && areCharactersInSameWorld(characterId, other.id))
    .map(other => {
      const name = other.name.trim();
      const otherItems = loadCalendarWeekPlan("character", other.id, weekStart)?.items ?? [];
      const score =
        relationScore(self, other, groups) +
        (otherItems.some(item => mentions(itemText(item), selfName)) || selfItems.some(item => mentions(itemText(item), name)) ? 4 : 0);
      return { other, score };
    })
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PEOPLE)
    .map(entry => entry.other);
}

const weekOf = (date: string): string => getWeekStartIso(parseIsoDate(date));

const forUser = (item: CalendarScheduleItem): boolean => item.kind === "meetup" || Boolean(item.agreed);

/** 別人日程裡跟這一條是同一件的。跟使用者約好的不算（那是他跟她兩個人的事）。 */
function findTwins(characterId: string, item: CalendarScheduleItem): Array<{ other: Character; twin: CalendarScheduleItem; level: TogetherLevel }> {
  const world = worldPeople(characterId);
  if (!world || forUser(item)) return [];
  const related = relatedLookup(), week = weekOf(item.date);
  return world.others.flatMap(({ character: other, name }) => {
    const found = (loadCalendarWeekPlan("character", other.id, week)?.items ?? []).filter(entry => !forUser(entry))
      .map(twin => ({ other, twin, level: togetherLevel({ id: characterId, name: world.selfName, item }, { id: other.id, name, item: twin }, () => related(world.self, other)) }))
      .filter(entry => entry.level)
      .sort((x, y) => Number(y.level === "sure") - Number(x.level === "sure") || Number(y.twin.startTime === item.startTime) - Number(x.twin.startTime === item.startTime) || overlapMinutes(item, y.twin) - overlapMinutes(item, x.twin));
    return found.slice(0, 1);
  });
}

/** 看起來也在做這件事、但沒寫清楚的人：改了或刪了只提醒，不動他們的日程 */
export const findUnsureCompanions = (characterId: string, item: CalendarScheduleItem): string[] =>
  findTwins(characterId, item).filter(entry => entry.level === "likely").map(entry => entry.other.name.trim());

/**
 * 兩個人一起的事（兩邊都寫明跟對方一起）：一邊改了時間地點或取消，另一邊跟著改。
 * next＝null 是取消。回傳跟著改的人名。
 */
export function syncSharedSchedule(characterId: string, prev: CalendarScheduleItem, next: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location"> | null): string[] {
  if (next && next.date === prev.date && next.startTime === prev.startTime && next.endTime === prev.endTime && next.location === prev.location) return [];
  const changed: string[] = [];
  for (const { other, twin, level } of findTwins(characterId, prev)) {
    if (level !== "sure") continue;
    const week = weekOf(prev.date);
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
    changed.push(other.name.trim());
  }
  return changed;
}

const PRIVATE_PLAN = "有私人安排";
export const isPrivatePlan = (item: CalendarScheduleItem): boolean => item.title === PRIVATE_PLAN;
/** 寫著瞞誰的：群聊裡不拿出來 */
export const hidesFromSomeone = (text: string): boolean => /瞞著|背著|不讓|別讓|不想讓|不告訴|別告訴|偷偷|秘密/.test(text);

/**
 * 群聊共用的「誰現在在做什麼」只寫在場的人本來就看得到的：跟使用者約的事不寫是什麼、跟誰、在哪，細節也不寫。
 * 完整的那句只放在他自己的區塊。
 */
export function toGroupVisibleItem(item: CalendarScheduleItem, characterId: string, userName?: string): CalendarScheduleItem {
  const context = loadUserPlanContext(characterId);
  const extra = userName?.trim() ?? "";
  const who = { names: [...context.names, ...(extra.length > 1 ? [extra] : [])], short: [...(context.short ?? []), ...(extra.length === 1 ? [extra] : [])] };
  const withUser = ((item.kind === "meetup" || item.agreed) && isUserPromise(item, context)) || namesUser(`${planTitle(item, context)} ${item.location} ${item.detail ?? ""}`, who);
  const { detail: _detail, ...rest } = item;
  return withUser ? { ...rest, title: PRIVATE_PLAN, location: "", kind: undefined, agreed: undefined } : rest;
}

/** 給提示詞用的幾行；沒有可以對的就回空陣列。 */
export function buildRelatedScheduleLines(characterId: string, weekStart: string, dates: readonly string[], userName?: string, /** 這次一起重排的人：舊的不看 */ skip: readonly string[] = []): string[] {
  const world = worldPeople(characterId), selfName = world?.self.name.trim() ?? "";
  if (!world) return [];
  // 跟使用者有關的都不帶：她的全名、只叫後兩個字，還有標題沒寫名字但標了約好的
  const mine = loadUserPlanContext(characterId), extra = userName?.trim() ?? "";
  const wanted = new Set(dates);
  const shared: string[] = [];
  const maybe: string[] = [];
  const others: string[] = [];
  const own = (loadCalendarWeekPlan("character", characterId, weekStart)?.items ?? []).filter(item => wanted.has(item.date) && !forUser(item));
  const related = relatedLookup();
  for (const person of findScheduleRelatedCharacters(characterId, weekStart)) {
    if (skip.includes(person.id)) continue;
    const personName = world.others.find(other => other.character.id === person.id)?.name ?? "";
    // 每個人叫她的名字可能不一樣：那個人那邊的叫法也要認
    const theirs = loadUserPlanContext(person.id);
    const who = { names: [...mine.names, ...theirs.names, ...(extra.length > 1 ? [extra] : [])], short: [...(mine.short ?? []), ...(theirs.short ?? []), ...(extra.length === 1 ? [extra] : [])] };
    const items = (loadCalendarWeekPlan("character", person.id, weekStart)?.items ?? [])
      .filter(item => wanted.has(item.date) && !item.cancelled && !forUser(item) && !namesUser(`${item.title} ${item.location}`, who));
    for (const item of items) {
      const when = `${item.date} ${item.startTime}-${item.endTime} ${person.name.trim()}`;
      if (isTogetherItem(itemText(item), world.selfName)) shared.push(`${when}：${item.title.slice(0, 40)}${item.location ? ` @${item.location.slice(0, 20)}` : ""}`);
      else {
        // 沒寫他的名字、看起來是同一件：只寫他自己那份的內容來提醒
        const same = own.find(entry => togetherLevel({ id: characterId, name: world.selfName, item: entry }, { id: person.id, name: personName, item }, () => related(world.self, person)));
        if (same && !mayNameUser(itemText(same), who)) maybe.push(`${when}：可能跟${selfName}的「${same.title.slice(0, 40)}」同場${same.location ? ` @${same.location.slice(0, 20)}` : ""}`);
        // 別人自己的事只給時段：做什麼、在哪裡、為了誰都不寫（可能是瞞著他的）
        else if (item.availability !== "free") others.push(`${when}：忙`);
      }
    }
  }
  if (shared.length === 0 && maybe.length === 0 && others.length === 0) return [];
  return [
    ...(shared.length > 0
      ? [`別人已經排好、有${selfName}一起的事：`, ...shared.sort().slice(0, MAX_SHARED_LINES), `這些事也要出現在${selfName}的日程裡：日期、開始時間和地點照上面寫，內容換成${selfName}的角度，寫出對方的名字。跟${selfName}已經固定的行程撞到時，保留固定的那件，這件不排。`]
      : []),
    ...(maybe.length > 0
      ? ["看起來是一起的，但沒寫清楚（只是提醒）：", ...maybe.sort().slice(0, MAX_SHARED_LINES), `${selfName}這次還排這件事、而且真的同場，才寫出對方的名字；不確定就照${selfName}自己的排。`]
      : []),
    ...(others.length > 0
      ? ["他認識的人那幾天忙碌的時段（只用來避開，他不知道對方在忙什麼，禁止猜或寫出來）：", ...others.sort().slice(0, MAX_OTHER_LINES), "要跟這些人見面或共事時，挑對方有空的時間。"]
      : []),
  ];
}
