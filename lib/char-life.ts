// lib/char-life.ts — 他自己的事：從目標延伸、跨好幾天慢慢發展（買材料、失敗、再試、會了）。
// 跟目標存在同一份（char-goals），進度跟著排日程那一次一起寫，不另外呼叫模型。
// 每一步綁著日程的一條：時間過了才算發生；日程改了就跟著改，跟使用者說過的不改。
import { cleanScheduleTitle, loadCalendarWeekPlan, zonedWallClock } from "./calendar-storage";
import type { CalendarScheduleItem } from "./calendar-types";
import { formatIsoDate, getWeekStartIso, parseIsoDate } from "./calendar-utils";
import { loadCharGoals, removeCharGoal, completeCharGoal, writeCharGoals, type LifeEvent, type LifeStep, type LifeStepState } from "./char-goals";
import { scheduleTimeZoneOf } from "./char-routine";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { COMMON_WORDS, isPlainChar } from "./rested-topics";
import { getScheduleNow } from "./schedule-now";

/** 同時進行的最多幾件 */
export const LIFE_ONGOING_MAX = 2;
const EVENTS_KEPT = 8;
const STEPS_KEPT = 12;
const TEXT_MAX = 40;
/** 找「說過沒有」時往回看幾則 */
const TOLD_LOOKBACK = 60;

export const LIFE_STATE_LABEL: Record<LifeStepState, string> = { progress: "有進展", fail: "失敗", stuck: "卡住", done: "完成", quit: "放棄" };
const STATES = Object.keys(LIFE_STATE_LABEL) as LifeStepState[];
const isEnd = (step: LifeStep) => step.state === "done" || step.state === "quit";

type Wall = { date: string; time: string };
export function lifeWall(characterId: string, now: number = Date.now()): Wall {
  const wall = zonedWallClock(new Date(now), scheduleTimeZoneOf(characterId));
  return { date: formatIsoDate(wall), time: `${String(wall.getHours()).padStart(2, "0")}:${String(wall.getMinutes()).padStart(2, "0")}` };
}
const happened = (step: LifeStep, wall: Wall) => step.date < wall.date || (step.date === wall.date && step.endTime <= wall.time);
const inOrder = (a: LifeStep, b: LifeStep) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`);
const weekOf = (date: string) => getWeekStartIso(parseIsoDate(date));

/** 專門講這件事的詞：到處都有的字（今天、一下）不算 */
const pairs = (text: string): Set<string> => {
  const out = new Set<string>();
  for (const run of text.match(/[\u4e00-\u9fff]{2,}|[A-Za-z0-9]{3,}/g) ?? []) {
    if (/^[A-Za-z0-9]/.test(run)) { out.add(run.toLowerCase()); continue; }
    for (let i = 0; i + 1 < run.length; i++) {
      const word = run.slice(i, i + 2);
      if (!COMMON_WORDS.has(word) && ![...word].some(isPlainChar)) out.add(word);
    }
  }
  return out;
};
/** 還沒做、只是打算的半句不算說過這一步 */
const NOT_YET = /還沒(?:去|要|買|做|開始|試)|打算|準備要|明天|後天|下次|改天|要不要|想去|如果/;
/** 沒照原句、只講結果的說法；要同時提到那件事的名稱才算 */
const STATE_WORDS: Record<LifeStepState, RegExp | null> = {
  progress: null,
  fail: /失敗|沒收穫|沒成功|搞砸|白忙|空手/,
  stuck: /卡住|卡關|沒進展|做不下去/,
  done: /學會了|會了|成功了|完成了|搞定|做好了|修好了/,
  quit: /放棄|不學了|不做了|不玩了|算了/,
};
const contentChars = (text: string) => new Set([...text].filter(char => /[\u4e00-\u9fff]/.test(char) && !isPlainChar(char)));
/** 帶數字的量：三小時、一條、兩次 */
const amounts = (text: string) => new Set(text.match(/[一二兩三四五六七八九十半幾\d]+(?:個?(?:小時|分鐘|星期|月)|[天次條個遍張頁公里圈隻件])/g) ?? []);
/**
 * 這則訊息有沒有講到這一步，不是只提到那件事的名稱。
 * 用詞重疊兩個以上；或同一句裡有這一步自己的一個詞，再加另一個字或那件事的名稱；或提到名稱又講了量或結果。
 */
function mentions(message: string, event: LifeEvent, step: LifeStep): boolean {
  const name = pairs(event.what), nameChars = contentChars(event.what);
  const own = [...pairs(step.text)].filter(word => !name.has(word)), chars = [...contentChars(step.text)], numbers = [...amounts(step.text)];
  const sentences = message.split(/[。！？!?\n]+/).map(text => text.split(/[，,、；;]/).filter(part => !NOT_YET.test(part)).join("，")).filter(Boolean);
  const all = pairs(sentences.join("，")), named = [...name].some(word => all.has(word));
  const hits = own.filter(word => all.has(word));
  if (hits.length >= 2 || (hits.length === 1 && named)) return true;
  if (named && (numbers.filter(word => sentences.some(text => text.includes(word))).length >= 2 || sentences.some(text => STATE_WORDS[step.state]?.test(text)))) return true;
  return sentences.some(text => {
    const said = pairs(text), word = own.find(entry => said.has(entry));
    return !!word && chars.some(char => !word.includes(char) && !nameChars.has(char) && text.includes(char))
      // 零件、快門這種夾著常用字的詞湊不成對：同一句有名稱，再對上兩個字也算
      || ([...name].some(entry => said.has(entry)) && chars.filter(char => !nameChars.has(char) && text.includes(char)).length >= 2);
  });
}

/** 看最近的私聊，把他已經跟使用者講過的步驟記下來。只比對文字，不打 API。 */
function withTold(characterId: string, events: LifeEvent[], wall: Wall, messages?: readonly ChatMessage[]): LifeEvent[] {
  const pending = events.some(event => event.steps.some(step => !step.toldAt && happened(step, wall)));
  if (!pending) return events;
  const session = messages ? null : loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
  const recent = (messages ?? (session ? loadChatMessages(session.id) : [])).slice(-TOLD_LOOKBACK).filter(message => message.role === "assistant" && !message.isRetracted && message.content);
  if (!recent.length) return events;
  let changed = false;
  const next = events.map(event => ({
    ...event,
    steps: event.steps.map(step => {
      if (step.toldAt || !happened(step, wall)) return step;
      const hit = recent.find(message => {
        const at = Date.parse(message.createdAt), when = Number.isFinite(at) ? lifeWall(characterId, at) : null;
        return when && `${when.date}${when.time}` >= `${step.date}${step.startTime}` && mentions(message.content, event, step);
      });
      if (!hit) return step;
      changed = true;
      return { ...step, toldAt: Date.parse(hit.createdAt) };
    }),
  }));
  return changed ? next : events;
}

/** 照現在的日程對一次：說過的不動；改期的跟著改；那條被刪掉或換成別的事，這一步就不算。整週都沒有紀錄（例如只還原了一部分備份）時照原樣留著。 */
function followSchedule(characterId: string, events: LifeEvent[]): LifeEvent[] {
  const weeks = new Map<string, CalendarScheduleItem[] | null>();
  const itemsOf = (week: string) => {
    if (!weeks.has(week)) weeks.set(week, loadCalendarWeekPlan("character", characterId, week)?.items ?? null);
    return weeks.get(week)!;
  };
  let changed = false;
  const next = events.map(event => {
    const steps = event.steps.flatMap(step => {
      if (step.toldAt) return [step];
      const week = weekOf(step.date), items = itemsOf(week);
      if (!items) return [step];
      const item = items.find(entry => entry.id === step.itemId)
        // 改到前一週或後一週
        ?? [-7, 7].flatMap(days => { const day = parseIsoDate(week); day.setDate(day.getDate() + days); return itemsOf(formatIsoDate(day)) ?? []; }).find(entry => entry.id === step.itemId);
      if (!item || cleanScheduleTitle(item.title) !== step.itemTitle) { changed = true; return []; }
      if (item.date === step.date && item.startTime === step.startTime && item.endTime === step.endTime) return [step];
      changed = true;
      return [{ ...step, date: item.date, startTime: item.startTime, endTime: item.endTime }];
    }).sort(inOrder);
    return { ...event, steps };
  }).filter(event => event.steps.length > 0); // 一步都不剩：等於沒有這件事
  return changed ? next : events;
}

export type LifeView = { events: LifeEvent[]; wall: Wall };
/** 對過日程和聊天的紀錄。沒有事情時不讀聊天也不讀日程。 */
export function loadLife(characterId: string, now: number = Date.now(), messages?: readonly ChatMessage[]): LifeView {
  const wall = lifeWall(characterId, now);
  const goals = loadCharGoals(characterId), stored = goals.events ?? [];
  if (!stored.length || isAiSelfCharacter(characterId)) return { events: [], wall };
  // 先記下說過的，再對日程：說過的才不會因為日程改了就不見
  const events = followSchedule(characterId, withTold(characterId, stored, wall, messages));
  if (events !== stored) writeCharGoals(characterId, { ...goals, events });
  return { events, wall };
}

const happenedSteps = (event: LifeEvent, wall: Wall) => event.steps.filter(step => step.toldAt || happened(step, wall));
export const isLifeOver = (event: LifeEvent, wall: Wall): boolean => !!event.closed || happenedSteps(event, wall).some(isEnd);

/** 給畫面用：只列發生過的步驟，還沒到的不先講 */
export function lifeForDisplay(characterId: string): Array<{ id: string; what: string; status: string; over: boolean; steps: LifeStep[] }> {
  const { events, wall } = loadLife(characterId);
  return events.map(event => {
    const steps = happenedSteps(event, wall), last = steps.at(-1);
    return { id: event.id, what: event.what, steps, over: isLifeOver(event, wall), status: event.closed && !(last && isEnd(last)) ? "沒再繼續" : last ? LIFE_STATE_LABEL[last.state] : "還沒開始" };
  }).sort((a, b) => Number(a.over) - Number(b.over));
}

export function removeLifeEvent(characterId: string, id: string): void {
  const cur = loadCharGoals(characterId);
  writeCharGoals(characterId, { ...cur, events: (cur.events ?? []).filter(event => event.id !== id) });
}

/** 目標沒了，從它延伸的事也停下來。keepAll：標記做到時，發生過的都留；刪掉目標時只留跟使用者說過的。 */
function closeEventsOf(characterId: string, goalId: string, keepAll: boolean): void {
  const { events, wall } = loadLife(characterId);
  if (!events.some(event => event.goalId === goalId)) return;
  writeCharGoals(characterId, {
    ...loadCharGoals(characterId),
    events: events.flatMap(event => {
      if (event.goalId !== goalId) return [event];
      const steps = event.steps.filter(step => step.toldAt || (keepAll && happened(step, wall)));
      return steps.length ? [{ ...event, steps, closed: true }] : [];
    }),
  });
}
export function removeGoalWithLife(characterId: string, goalId: string): void {
  closeEventsOf(characterId, goalId, false);
  removeCharGoal(characterId, goalId);
}
export function completeGoalWithLife(characterId: string, goalId: string): void {
  closeEventsOf(characterId, goalId, true);
  completeCharGoal(characterId, goalId);
}

// ── 給模型看的 ──────────────────────────────────────

const stepLine = (step: LifeStep) => `${step.date} ${step.text}（${LIFE_STATE_LABEL[step.state]}）`;

export type LifePlace = "chat" | "group" | "diary" | "moments" | "checkphone";
const PLACE_RULE: Record<LifePlace, string> = {
  chat: "聊得順時可以主動挑一件還沒跟對方說過的來講，一次一件，說發生了什麼、自己怎麼想，禁止報告進度，禁止每次都提。標了「還沒跟對方說過」的，對方不知道，要提就從頭講起；標了「跟對方說過」的，有新進展才再提，禁止當成第一次講。",
  group: "只有你自己知道，別的成員沒聽你說過就不會知道；聊得順時可以主動挑一件來講，一次一件，說發生了什麼、自己怎麼想，講過的有新進展才再提，禁止報告進度。",
  diary: "日記只寫你自己的感受和別處沒寫的細節，不用每篇都寫。",
  moments: "要發就只挑其中一個片段，不用每篇都寫；沒跟對方說過的，禁止寫得像對方早就知道。",
  checkphone: "手機裡只留下做這件事會有的痕跡，每個 App 留不同的細節，不用每個 App 都有。",
};

/** 他這陣子自己的事。聊天、朋友圈、日記、查手機都讀這一份；沒有就是空字串。 */
export function buildLifePromptLine(characterId: string, place: LifePlace, now: number = Date.now(), messages?: readonly ChatMessage[]): string {
  if (isAiSelfCharacter(characterId)) return "";
  const { events, wall } = loadLife(characterId, now, messages);
  const day = parseIsoDate(wall.date); day.setDate(day.getDate() - 14);
  const recent = formatIsoDate(day), showTold = place === "chat" || place === "moments";
  const lines = events.flatMap(event => {
    const steps = happenedSteps(event, wall), last = steps.at(-1);
    if (!last || (isLifeOver(event, wall) && last.date < recent)) return [];
    return [`${event.what}：${steps.slice(-4).map(step => stepLine(step) + (showTold ? (step.toldAt ? "［跟對方說過］" : "［還沒跟對方說過］") : "")).join("；")}${event.closed ? "。後來沒再繼續" : ""}`];
  });
  if (!lines.length) return "";
  return `【你這陣子自己的事】\n${lines.join("\n")}\n日期、做到哪、成功或失敗以這裡為準，禁止改寫；沒列出的進展就是還沒發生，禁止說成做過。${PLACE_RULE[place]}禁止照抄上面的句子。`;
}

/** 他一直重複時，可以改聊哪幾類：手上真的有資料才列，沒有就是空的。本體只有共同回憶 */
export function otherTopics(characterId: string, input: { now: Date; messages?: readonly ChatMessage[]; remembers: boolean; userName: string; held?: (text: string) => boolean }): string[] {
  const found: string[] = [];
  if (!isAiSelfCharacter(characterId)) {
    const { events, wall } = loadLife(characterId, input.now.getTime(), input.messages);
    if (events.some(event => event.steps.some(step => !step.toldAt && happened(step, wall)) && !input.held?.(event.what))) found.push("這陣子自己的事");
    const { previous, next, today } = getScheduleNow(characterId, input.now);
    if (previous?.date === today && !input.held?.(previous.title)) found.push("今天做完的事");
    if (next && !input.held?.(next.title)) found.push("接下來的行程");
    if (loadCharGoals(characterId).goals.some(goal => !input.held?.(goal.text))) found.push("自己的目標");
  }
  if (input.remembers) found.push(`跟${input.userName}的共同回憶`);
  return found;
}
export const otherTopicsLine = (topics: readonly string[], who = ""): string[] => topics.length ? [`${who}要說自己的就換一件：${topics.join("、")}，挑還沒說過的，一次一件。`] : [];

/** 排日程時附上：現在做到哪、可以從哪些目標開始、每一步怎麼寫。batch：一起排好幾個人時不帶目標，避免寫進別人那裡。 */
export function buildLifeScheduleLines(characterId: string, dates: readonly string[], options: { batch?: boolean; hideNames?: readonly string[]; hideIf?: (text: string) => boolean } = {}): string {
  if (isAiSelfCharacter(characterId)) return "";
  const { events, wall } = loadLife(characterId);
  const hidden = (text: string) => Boolean(options.hideIf?.(text)) || (options.hideNames ?? []).some(name => name && text.includes(name));
  const ongoing = ongoingEvents(events, wall);
  const lines = ongoing.map((event, i) => {
    // 正要重排的那幾天，原本排好但還沒發生的不給看，免得照抄
    const steps = event.steps.filter(step => (step.toldAt || happened(step, wall) || !dates.includes(step.date)) && !hidden(step.text));
    return `事${i + 1}：${hidden(event.what) ? "自己的事" : event.what}。${steps.length ? `做到哪：${steps.slice(-5).map(stepLine).join("；")}` : "還沒開始"}`;
  });
  const goals = options.batch ? [] : loadCharGoals(characterId).goals.map((goal, i) => ({ goal, i })).filter(({ goal }) => !ongoing.some(event => event.goalId === goal.id));
  const room = LIFE_ONGOING_MAX - ongoing.length;
  return [
    lines.length ? `他自己正在進行的事：\n${lines.join("\n")}` : "",
    room <= 0 ? "" : goals.length ? `可以開始的新事從這些目標延伸：${goals.map(({ goal, i }) => `目標${i + 1} ${goal.text}`).join("、")}。` : "",
    room <= 0 ? `已經有 ${LIFE_ONGOING_MAX} 件進行中，禁止再開始新的。` : `還可以開始最多 ${room} 件新的，沒有合適的就不開始。`,
  ].filter(Boolean).join("\n");
}

/** 每一步怎麼寫；單人和一起排共用。 */
export const lifeStepRules = (prefix = ""): string[] => [
  "每個人自己的事要跨好幾天慢慢發展，中間隔幾天很正常；一件事一週走一到三步，要排進日程裡。",
  `走了一步，就在那一天最後一條日程後面另起一行寫：${prefix}進展：哪件事|日期|開始時間|狀態|那天做了什麼、結果怎樣。日期和開始時間必須跟日程裡做這件事的那一條一樣。`,
  "哪件事：進行中的寫「事1」「事2」；從目標開始的新事寫「目標1：事情的名稱」；其他新事寫「新：事情的名稱」，名稱 12 字內。狀態只能填「有進展」「失敗」「卡住」「完成」「放棄」。結果 30 字內，只寫在這一行，禁止寫進日程條目。",
  "可以失敗、卡住、放慢或放棄，照這件事的難度和他的個性決定；禁止每一步都順利，也禁止為了曲折硬湊。已經發生的步驟禁止改寫或重來一次，下一步要接得上。完成或放棄之後，這件事就結束。",
  "進展只寫他自己的事，禁止寫使用者參與、知道或說過什麼。沒有事情要走就不寫。",
];

/** 還沒結束的（連排好還沒到的結局都算沒結束） */
function ongoingEvents(events: LifeEvent[], wall: Wall): LifeEvent[] {
  return events.filter(event => !isLifeOver(event, wall));
}

export type ParsedLifeStep = { ref: string; name: string; date: string; startTime: string; state: LifeStepState; text: string };
export function parseLifeLines(raw: string): ParsedLifeStep[] {
  return raw.split(/\r?\n/).flatMap(line => {
    const body = /^\s*(?:[-*]\s*)?進展[：:]\s*(.+)$/.exec(line)?.[1].split(/[|｜]/).map(part => part.trim());
    if (!body || body.length < 5) return [];
    const who = /^(事|目標|新)\s*(\d*)\s*[：:]?\s*(.*)$/.exec(body[0]);
    const state = STATES.find(key => LIFE_STATE_LABEL[key] === body[3]);
    const time = /^(\d{1,2}):(\d{2})/.exec(body[2]);
    const text = body.slice(4).join("，").replace(/\s+/g, " ").slice(0, TEXT_MAX);
    if (!who || !state || !time || !text || !/^\d{4}-\d{2}-\d{2}$/.test(body[1])) return [];
    return [{ ref: `${who[1]}${who[2]}`, name: who[3].slice(0, 16).trim(), date: body[1], startTime: `${time[1].padStart(2, "0")}:${time[2]}`, state, text }];
  });
}

/** 一起排或存檔前先記下「事1、事2、目標1」是哪幾件；存檔時日程已經換過，要用寫提示詞那時的順序 */
export type LifeSnapshot = { events: LifeEvent[]; ongoing: string[]; goals: string[]; wall: Wall };
export function snapshotLife(characterId: string): LifeSnapshot {
  const { events, wall } = loadLife(characterId);
  return { events, wall, ongoing: ongoingEvents(events, wall).map(event => event.id), goals: loadCharGoals(characterId).goals.map(goal => goal.id) };
}

/**
 * 日程存好之後接著存進度。before：換掉日程之前的樣子。
 * 重排的那幾天：發生過或說過的留著，還沒發生的整批換新；只排一天、寫到一半斷掉時，沒有新的就把舊的接到同名或同時間的那一條。
 */
export function saveLifeProgress(characterId: string, weekStart: string, done: readonly string[], raw: string, before: LifeSnapshot, options: { keepOld?: boolean; userNames?: readonly string[] } = {}): void {
  if (isAiSelfCharacter(characterId)) return;
  const cur = loadCharGoals(characterId);
  const parsed = parseLifeLines(raw).filter(step => done.includes(step.date) && !(options.userNames ?? []).some(name => name && `${step.name}${step.text}`.includes(name)));
  if (!before.events.length && !parsed.length) return;
  const { wall } = before;
  const items = (loadCalendarWeekPlan("character", characterId, weekStart)?.items ?? []).filter(item => done.includes(item.date));
  const covering = (date: string, time: string) => items.find(item => item.date === date && item.startTime === time) ?? items.find(item => item.date === date && item.startTime <= time && time < item.endTime);
  const bind = (step: LifeStep, item: CalendarScheduleItem): LifeStep => ({ ...step, date: item.date, startTime: item.startTime, endTime: item.endTime, itemId: item.id, itemTitle: cleanScheduleTitle(item.title) });
  const rewritten = new Set(parsed.map(step => step.date));

  const events: LifeEvent[] = before.events
    // 等模型的時候使用者可能刪掉了
    .filter(event => (cur.events ?? []).some(entry => entry.id === event.id))
    .map(event => ({ ...event, closed: event.closed || cur.events?.find(entry => entry.id === event.id)?.closed, steps: event.steps.flatMap(step => {
      if (step.toldAt || !done.includes(step.date)) return [step];
      const past = happened(step, wall);
      if (!past && (!options.keepOld || rewritten.has(step.date))) return [];
      const item = items.find(entry => entry.date === step.date && cleanScheduleTitle(entry.title) === step.itemTitle) ?? covering(step.date, step.startTime);
      return item ? [bind(step, item)] : [];
    }) }));

  const isOpen = (event: LifeEvent) => !event.closed && !event.steps.some(isEnd);
  // 新的一件從哪天開始，就看那天之前結束了沒：排好但還沒到的結局不算結束
  const openOn = (event: LifeEvent, at: string) => !event.closed && !event.steps.some(step => isEnd(step) && `${step.date}${step.startTime}` < at);
  const byRef = new Map<string, LifeEvent>();
  before.ongoing.forEach((id, i) => { const event = events.find(entry => entry.id === id); if (event) byRef.set(`事${i + 1}`, event); });
  for (const step of [...parsed].sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))) {
    const item = covering(step.date, step.startTime);
    // 對不到日程的、今天已經過去的（那時候沒有這件事）都不收
    if (!item || happened({ date: item.date, endTime: item.endTime } as LifeStep, wall)) continue;
    const key = step.ref.startsWith("事") ? step.ref : `${step.ref}|${step.name}`;
    let event = byRef.get(key) ?? events.find(entry => step.name && entry.what === step.name && isOpen(entry));
    if (!event) {
      if (step.ref.startsWith("事") || !step.name || events.filter(entry => openOn(entry, `${item.date}${item.startTime}`)).length >= LIFE_ONGOING_MAX) continue;
      const goalId = step.ref.startsWith("目標") ? before.goals[Number(step.ref.slice(2)) - 1] : undefined;
      if (step.ref.startsWith("目標") && !cur.goals.some(goal => goal.id === goalId)) continue; // 目標剛被刪掉
      event = { id: `l_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, what: step.name, ...(goalId ? { goalId } : {}), steps: [], createdAt: Date.now() };
      events.push(event);
    }
    byRef.set(key, event);
    if (!isOpen(event) || event.steps.some(old => old.date === step.date)) continue;
    event.steps.push(bind({ id: `s_${Math.random().toString(36).slice(2, 9)}`, state: step.state, text: step.text, date: "", startTime: "", endTime: "", itemId: "", itemTitle: "" }, item));
  }
  const kept = events.filter(event => event.steps.length > 0).map(event => ({ ...event, steps: event.steps.sort(inOrder).slice(-STEPS_KEPT) }));
  // 進行中的一定留；結束的只留最近幾件
  const over = kept.filter(event => isLifeOver(event, wall)).slice(-(EVENTS_KEPT - LIFE_ONGOING_MAX));
  writeCharGoals(characterId, { ...cur, events: kept.filter(event => !isLifeOver(event, wall) || over.includes(event)) });
}
