// lib/calendar-batch.ts — 一次呼叫替好幾個角色排這週的日程（她的 API 按次計費）。
// 隔離：合併的提示詞裡只放人設、世界設定、作息、最近的公開日程。
// 私聊、記憶、目標與錢包、跟使用者的約定一律不放進去，所以不可能寫進別人的日程；
// 已經約好的、手動新增的由程式保留，提示詞裡只寫「這段已有安排」。
import { toneAfter } from "./tone-rule";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookEntry } from "./settings-types";
import type { CalendarScheduleItem } from "./calendar-types";
import type { Character } from "./character-types";
import type { LLMMessage } from "./llm-prompt-assembler";
import { GROUP_REST_SILENCE, restedTopicLines, restedTopicsOf } from "./rested-topics";
import { worldBookMatcher } from "./llm-prompt-assembler";
import { loadCharacters } from "./character-storage";
import { getCharacterWorldGroup } from "./character-world-storage";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadRegexes, loadWorldBooks, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { MacroEngine } from "./macro-engine";
import { chainForPlace } from "./worldbook-chain";
import { entryInScenes } from "./worldbook-scenes";
import { isAiSelfCharacter } from "./real-world/prompt";
import { fillCardNames } from "./user-macro";
import { describeRoutine, loadCharRoutine, REGULARITY_LABEL } from "./char-routine";
import { buildLifeScheduleLines, lifeStepRules, saveLifeProgress, snapshotLife, type LifeSnapshot } from "./char-life";
import { isCharacterGone } from "./gone";
import { loadCalendarWeekPlan } from "./calendar-storage";
import { formatIsoDate, getWeekStartIso, getWeekdayLabel, parseIsoDate, timeToMinutes } from "./calendar-utils";
import {
  beginOwnerSchedule,
  buildDayTypeLine,
  CALENDAR_ALIVE_RULES,
  endOwnerSchedule,
  findIncompleteScheduleDates,
  generatingOwners,
  markScheduleDaysRefined,
  ownerToday,
  parseScheduleLines,
  remainingWeekDates,
  requestScheduleText,
  saveGeneratedDays,
  SCHEDULE_DONE_MARK,
  SCHEDULE_ITEM_RULES,
  scheduleLineFormat,
  stripCodeFences,
} from "./calendar-engine";
import { buildRelatedScheduleLines } from "./schedule-relations";
import { loadScheduleThreads, parseThreadLines, saveScheduleThreads } from "./schedule-threads";
import { isUserPromise, loadUserPlanContext, mayNameUser, type UserPlanContext } from "./schedule-user-plan";
import { claimAcrossTabs } from "./generation-runs";
import { beginGenerationJournal, isPageClosing } from "./generation-journal";

/** 一次呼叫最多幾個人、幾個「人×天」：再多輸出太長，容易寫到一半斷掉或越寫越少 */
export const BATCH_MAX_PEOPLE = 4;
export const BATCH_MAX_DAYS = 21;
/** 一次呼叫的設定總字數：人設和世界書一律整份送、不切斷；加起來超過這個數就少排一位，多分一次 */
export const BATCH_MAX_SETTING_CHARS = 60000;
const CODES = ["A", "B", "C", "D"];

type Member = {
  character: Character;
  dates: string[];
  today: string;
  nowMinute: number;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  bookIds: string[];
  worldKey: string;
};

export type BatchPlan = { members: Member[] };
export type BatchStatus = "waiting" | "running" | "done" | "partial" | "failed";
export type BatchProgress = Record<string, { status: BatchStatus; note?: string }>;

/** 這幾位的人設加世界書共多少字（一起綁的世界書只算一次）。 */
function settingChars(members: readonly Member[]): number {
  const personas = members.map(({ character }) => `${character.persona ?? ""}\n${character.personality ?? ""}`);
  const bookIds = [...new Set(members.flatMap(member => member.bookIds))];
  return personas.join("").length + joinEntries(activeEntries(bookIds, personas.join("\n"), mayFire)).length;
}

/** 能一起排的角色：不是本體、有綁日曆 API。 */
export function listBatchCandidates(): Character[] {
  const bindings = loadBindingConfig();
  const apis = new Set(loadApiConfigs().map(config => config.id));
  return loadCharacters().filter(character => {
    if (isAiSelfCharacter(character.id)) return false;
    const id = resolveBinding(bindings, character.id, "calendar").apiConfigId;
    return Boolean(id && apis.has(id));
  });
}

/** 分批：同一個 API、同一個世界的才放在一起；每一批就是一次呼叫。 */
export function planScheduleBatches(characterIds: readonly string[], weekStart: string): BatchPlan[] {
  const bindings = loadBindingConfig();
  const apis = loadApiConfigs();
  const presets = loadPresets();
  const allRegexes = loadRegexes();
  const wanted = new Set(characterIds);
  const groups = new Map<string, Member[]>();
  for (const character of listBatchCandidates()) {
    if (!wanted.has(character.id)) continue;
    const wall = ownerToday(character.id);
    const today = formatIsoDate(wall);
    const nowMinute = wall.getHours() * 60 + wall.getMinutes();
    const remaining = remainingWeekDates(weekStart, today);
    // 晚上九點以後今天剩沒幾件事，不為了它多補一次呼叫
    const dates = remaining.length > 1 && remaining[0] === today && nowMinute >= 21 * 60 ? remaining.slice(1) : remaining;
    if (dates.length === 0) continue;
    const slot = resolveBinding(bindings, character.id, "calendar");
    const worldKey = getCharacterWorldGroup(character.id)?.id ?? `alone:${character.id}`;
    const member: Member = {
      character, dates, today, nowMinute,
      apiConfig: apis.find(config => config.id === slot.apiConfigId)!,
      preset: presets.find(preset => preset.id === slot.presetId) ?? presets.find(preset => preset.builtIn) ?? null,
      regexes: allRegexes.filter(regex => (slot.regexIds ?? []).includes(regex.id)),
      bookIds: slot.worldBookIds ?? [],
      worldKey,
    };
    const key = [slot.apiConfigId, member.preset?.id, [...(slot.regexIds ?? [])].sort().join(","), worldKey].join("|");
    groups.set(key, [...(groups.get(key) ?? []), member]);
  }
  const out: BatchPlan[] = [];
  for (const members of groups.values()) {
    let current: Member[] = [];
    let days = 0;
    for (const member of members) {
      if (current.length > 0 && (current.length >= BATCH_MAX_PEOPLE || days + member.dates.length > BATCH_MAX_DAYS
        || settingChars([...current, member]) > BATCH_MAX_SETTING_CHARS)) {
        out.push({ members: current });
        current = [];
        days = 0;
      }
      current.push(member);
      days += member.dates.length;
    }
    if (current.length > 0) out.push({ members: current });
  }
  return out;
}

const oldItems = (member: SavedMember, weekStart: string): CalendarScheduleItem[] =>
  (loadCalendarWeekPlan("character", member.character.id, weekStart)?.items ?? []).filter(item => member.dates.includes(item.date));

/** 不換掉的：手動新增、約好的、今天已經過完的。 */
function isKept(item: CalendarScheduleItem, member: SavedMember): boolean {
  return isUserPromise(item, loadUserPlanContext(member.character.id))
    || (item.date === member.today && timeToMinutes(item.endTime) <= member.nowMinute);
}

const fillNames = (text: string, character: Character, userName: string): string => fillCardNames(text, character.name, userName);
const mentionsSelf = (entry: WorldBookEntry): boolean => /\{\{\s*char\s*\}\}/i.test(entry.content);

type Matcher = ReturnType<typeof worldBookMatcher>;
/** 只估字數、不送出：會抽的都算進去，機率 0 的不算 */
const mayFire: Matcher = worldBookMatcher(entry => !(entry.useProbability && typeof entry.probability === "number" && entry.probability <= 0));

function activeEntries(bookIds: readonly string[], context: string, matches: Matcher): WorldBookEntry[] {
  const books = filterActiveWorldBooks(loadWorldBooks().filter(book => bookIds.includes(book.id)));
  const candidates = books.flatMap(book => book.entries ?? []).filter(entry => !entry.disable && entryInScenes(entry, ["other_apps"]));
  // 幾個角色共用：名字留給後面各自填，這裡只定隨機抽選
  return chainForPlace(false, candidates.filter(entry => matches(entry, context)), candidates, new MacroEngine("{{char}}", "{{user}}"), matches)
    .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
}

const joinEntries = (entries: WorldBookEntry[]): string => entries.map(entry => entry.content.trim()).filter(Boolean).join("\n");

/** 三天內的公開日程：跟使用者有關的、細節一律不帶。 */
function recentPublicLines(member: Member, user: UserPlanContext): string[] {
  const lines: string[] = [];
  for (let back = 3; back >= 1; back--) {
    const day = parseIsoDate(member.dates[0]);
    day.setDate(day.getDate() - back);
    const date = formatIsoDate(day);
    for (const item of loadCalendarWeekPlan("character", member.character.id, getWeekStartIso(day))?.items ?? []) {
      if (item.date !== date || item.kind === "meetup" || item.agreed || item.source === "manual") continue;
      if (mayNameUser(`${item.title} ${item.location}`, user)) continue;
      lines.push(`${date} ${item.startTime} ${item.title.slice(0, 24)}`);
    }
  }
  return lines.sort().slice(-14);
}

const clock = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
/** 第一天是今天、而且已經過了一段：只排剩下的時段 */
const fromNow = (member: Pick<Member, "dates" | "today" | "nowMinute">): boolean => member.dates[0] === member.today && member.nowMinute > 6 * 60;
/** 例子的時間也落在剩下的時段裡 */
const lateExample = (nowMinute: number): string => {
  const start = Math.min(Math.ceil((nowMinute + 1) / 10) * 10, 23 * 60 + 40);
  return `${clock(start)}|${clock(Math.min(start + 30, 23 * 60 + 59))}|住處|🧺|把晾乾的衣服收進來摺好|空閒|順手把桌面擦了`;
};

/** 「使用者」指的是誰：人設裡寫的是她的名字，不講清楚會被當成另一個人排進日程。 */
const userIsLine = (name: string): string => (name === "使用者" ? "" : `使用者就是「${name}」，人設、世界設定裡寫到${name}都是同一個人。`);

export function buildBatchMessages(plan: BatchPlan, weekStart: string): LLMMessage[] {
  const { members } = plan;
  const codeOf = (i: number) => CODES[i];
  const userNameOf = (member: Member) => resolveUserIdentity(member.character.id, "calendar")?.name?.trim() || "使用者";
  const personas = members.map(member => fillNames([member.character.persona, member.character.personality].map(text => text?.trim()).filter(Boolean).join("\n"), member.character, userNameOf(member)));
  const sharedIds = members[0].bookIds.filter(id => members.every(member => member.bookIds.includes(id)));
  const world = getCharacterWorldGroup(members[0].character.id);
  const memberIds = new Map(members.map((member, i) => [member.character.id, i]));
  const relations = (world?.relations ?? [])
    .filter(relation => memberIds.has(relation.fromCharacterId) && memberIds.has(relation.toCharacterId))
    .map(relation => `${members[memberIds.get(relation.fromCharacterId)!].character.name}是${members[memberIds.get(relation.toCharacterId)!].character.name}的${relation.label}`);
  // 共用的世界書只寫一次；寫到 {{char}} 的條目指的是角色自己，改放進每個人自己那段
  const matches = worldBookMatcher();
  const sharedEntries = activeEntries(sharedIds, personas.join("\n"), matches);
  // 寫角色自己的條目，各看各的人設才算觸發：別人會插花不代表他也會
  const selfEntriesOf = (i: number) => activeEntries(sharedIds, personas[i], matches).filter(mentionsSelf);
  const userNames = [...new Set(members.map(userNameOf))];
  const sharedUser = userNames.length === 1 ? userNames[0] : "使用者";
  const sharedBook = fillCardNames(joinEntries(sharedEntries.filter(entry => !mentionsSelf(entry))), "", sharedUser);
  const names = members.map(member => member.character.name.trim());

  const allUserNames = userNames;
  const people = members.map((member, i) => {
    const { character, dates } = member;
    const user = loadUserPlanContext(character.id);
    const routine = loadCharRoutine(character.id);
    const ownBook = fillNames(joinEntries([...selfEntriesOf(i), ...activeEntries(member.bookIds.filter(id => !sharedIds.includes(id)), personas[i], matches)]), character, userNameOf(member));
    const kept = oldItems(member, weekStart).filter(item => isKept(item, member));
    const threads = loadScheduleThreads(character.id, dates[0]).filter(thread => !mayNameUser(thread.text, user));
    // 批次外的人已經排好、跟他一起的事；批次裡的人這次會一起重排，舊的不看
    const related = buildRelatedScheduleLines(character.id, weekStart, dates, userNameOf(member), members.map(other => other.character.id));
    const recent = recentPublicLines(member, user);
    return [
      `【${codeOf(i)}】${character.name}`,
      allUserNames.length > 1 ? userIsLine(userNameOf(member)) : "",
      `要排的日子：${dates.map(date => `${date}（${getWeekdayLabel(date)}）`).join("、")}`,
      fromNow(member) ? `今天從 ${clock(member.nowMinute)} 之後開始排，稍早的不用寫。` : "",
      `人設（只有${character.name}自己知道，不能寫進別人的日程）：\n${personas[i] || "（沒有）"}`,
      ownBook ? `他的世界設定（同樣只給他用）：\n${ownBook}` : "",
      routine ? `作息習慣（大概）：${describeRoutine(routine)}（規律程度：${REGULARITY_LABEL[routine.regularity]}）` : "",
      recent.length ? `前幾天排過的（接得上、不要重複）：\n${recent.join("\n")}` : "",
      threads.length ? `還沒做完的事：${threads.map(thread => thread.text).join("；")}` : "",
      `他自己的事（同樣只給他用）：\n${buildLifeScheduleLines(character.id, dates, { batch: true, hideNames: user.names, hideIf: text => mayNameUser(text, user) })}`,
      kept.length ? `這些時段已經有安排，繞開它們、不要輸出：${kept.map(item => `${item.date} ${item.startTime}-${item.endTime}`).join("、")}` : "",
      related.join("\n"),
      restedTopicLines(restedTopicsOf(character.id), [], userNameOf(member), character.name).join("\n"),
    ].filter(Boolean).join("\n");
  });

  const sharedUserLine = userNames.length === 1 ? userIsLine(userNames[0]) : "";
  const allDates = [...new Set(members.flatMap(member => member.dates))].sort();
  const system = [
    `你要替 ${members.length} 個人各自排日程。每個人是獨立的人，只能用他自己那一段資料。`,
    world?.description?.trim() ? `他們的世界（${world.name}）：${fillCardNames(world.description.trim(), "他", sharedUser)}` : "",
    sharedBook ? `世界設定：\n${sharedBook}` : "",
    relations.length ? `彼此的關係：${relations.join("；")}` : "",
    ...people,
    members.some(member => restedTopicsOf(member.character.id).length) ? GROUP_REST_SILENCE : "",
  ].filter(Boolean).join("\n\n");
  const user = [
    `請替這 ${members.length} 個人排日程，每個人把自己「要排的日子」全部排完再換下一個人。`,
    scheduleLineFormat("代號|"),
    `例：${codeOf(0)}|${members[0].dates[0]}|${getWeekdayLabel(members[0].dates[0])}|${fromNow(members[0]) ? lateExample(members[0].nowMinute) : "07:10|07:40|住處|🍳|煎蛋配吐司|空閒|順手把昨天的碗洗了"}`,
    ...SCHEDULE_ITEM_RULES,
    // 這裡沒帶最近的對話，不叫他參考
    ...CALENDAR_ALIVE_RULES.map(rule => rule.replace("目前的關係和最近聊天的內容", "目前的關係")),
    buildDayTypeLine(allDates),
    "每個人都要像不同的人：照各自的人設、工作和作息，不要大家同一時間吃飯、睡覺、做一樣的事，也不要共用句型。",
    "這些人當中彼此有關係的，可以有一起做的事：兩個人的日程都要寫，日期、開始結束時間和地點一模一樣，兩邊都要寫出對方的名字，內容各寫各的角度；沒關係的人不要硬湊。禁止把一個人的私事、心事和秘密寫進別人的日程；別人的日程只寫他自己看得到的事。",
    // 沒設名字（只有「使用者」）就不寫；每個人對她的稱呼不同時寫在各自那段
    ...(sharedUserLine ? [sharedUserLine] : []),
    "這裡沒有他們跟使用者最近的對話：禁止排任何需要使用者一起參與的事（見面、一起打遊戲、通話），禁止寫使用者答應、說過或做過什麼，也禁止加【見面約定】【約好】。他自己單方面的小事照上面的，偶爾可以有。",
    (members.some(fromNow)
      ? "完整的一天排 8～14 條（含吃飯與移動），從起床到睡覺；資料裡寫了「今天從幾點之後開始排」的人，今天只從那個時間排到睡覺，條數照剩下的時間減少，禁止補寫更早的時段；"
      : "每個人每一天排 8～14 條（含吃飯與移動），從起床到睡覺；") + "最後一個人、最後一天也要跟第一個人第一天一樣細。睡覺條目事項就寫「睡覺」。",
    ...lifeStepRules("代號|"),
    `某個人排到最後一天還有事情沒做完，另起一行寫「代號|未完：簡短描述」，每人最多 3 行；沒有就不寫。`,
    `全部的人都排完後，最後單獨一行寫「${SCHEDULE_DONE_MARK}」。`,
  ].join("\n");
  return [{ role: "system", content: system }, { role: "user", content: toneAfter(user), _debugMeta: { marker: "calendar_trigger" } }];
}

/** 依代號拆成每個人自己的文字；沒有代號或代號不認得的行一律丟掉，不猜是誰的。 */
export function splitBatchOutput(rawText: string, count: number): string[] {
  const out: string[][] = Array.from({ length: count }, () => []);
  for (const raw of stripCodeFences(rawText).split(/\r?\n/)) {
    const match = /^\s*(?:[-*]\s*)?[【[]?([A-D])[】\]]?\s*[|｜]\s*(.+)$/.exec(raw);
    const index = match ? CODES.indexOf(match[1]) : -1;
    if (match && index >= 0 && index < count) out[index].push(match[2]);
  }
  return out.map(lines => lines.join("\n"));
}

type MemberResult = { items: CalendarScheduleItem[]; incomplete: string[]; /** 有寫出來，但一筆都放不進去 */ blocked?: true };

/** 呼叫一次模型，拆開後各存各的；沒排到的日子保留原本的。 */
async function runOnce(plan: BatchPlan, weekStart: string): Promise<MemberResult[]> {
  const { members } = plan;
  const first = members[0];
  const refs = members.map(member => snapshotLife(member.character.id));
  const journal = beginGenerationJournal("calendar", first.character.id, JSON.stringify({
    weekStart,
    members: members.map(({ character, dates, today, nowMinute }) => ({ id: character.id, dates, today, nowMinute })),
  }));
  try {
    const { text, cut } = await requestScheduleText(
      { apiConfig: first.apiConfig, preset: first.preset, regexes: first.regexes, ownerName: members.map(member => member.character.name).join("、") },
      buildBatchMessages(plan, weekStart),
      true,
      journal.append,
    );
    return saveBatchText(members, weekStart, text, cut, refs);
  } finally {
    journal.end();
  }
}

type SavedMember = Pick<Member, "character" | "dates" | "today" | "nowMinute">;

/** 上次排到一半就被關掉的：已經寫好的部分照存。 */
export function recoverBatchText(saved: ReadonlyArray<{ id: string; dates: string[]; today: string; nowMinute: number }>, weekStart: string, text: string): void {
  const characters = new Map(loadCharacters().map(character => [character.id, character]));
  if (saved.some(item => !characters.has(item.id))) return; // 代號照順序對人，少一位就對不準
  saveBatchText(saved.map(({ id, ...rest }) => ({ ...rest, character: characters.get(id)! })), weekStart, text, true);
}

function saveBatchText(members: readonly SavedMember[], weekStart: string, text: string, cut: boolean, refs?: ReadonlyArray<Pick<LifeSnapshot, "ongoing" | "goals">>): MemberResult[] {
  const finished = !cut && text.includes(SCHEDULE_DONE_MARK);
  const parts = splitBatchOutput(text, members.length);
  const lastWritten = parts.reduce((last, part, i) => (part ? i : last), -1);
  return members.map((member, i) => {
    if (isCharacterGone(member.character.id)) return { items: [], incomplete: [...member.dates] }; // 等的時候他被刪了
    const mine = parts[i];
    // 這裡不排跟使用者的約定：模型多加的標記一律拿掉
    const items = parseScheduleLines(mine, member.dates).map(({ kind: _kind, agreed: _agreed, ...item }) => item);
    if (items.length === 0) return { items: [], incomplete: [...member.dates] };
    // 斷掉只會斷在最後寫到的那個人；前面的人只看有沒有漏掉整天
    const incomplete = findIncompleteScheduleDates(finished || i < lastWritten ? `${mine}\n${SCHEDULE_DONE_MARK}` : mine, items, member.dates, cut && i === lastWritten);
    const done = member.dates.filter(date => items.some(item => item.date === date));
    // 等回覆的時候又過了一段：這段時間結束的也算過完了，照留
    const wall = ownerToday(member.character.id), wallDate = formatIsoDate(wall), wallMinute = wall.getHours() * 60 + wall.getMinutes();
    const over = (item: CalendarScheduleItem) => item.date < wallDate || (item.date === wallDate && timeToMinutes(item.endTime) <= wallMinute);
    const kept = oldItems(member, weekStart).filter(item => item.source !== "manual" && done.includes(item.date) && (isKept(item, member) || over(item)));
    const hasPast = fromNow(member) || kept.some(item => item.date === member.today && timeToMinutes(item.endTime) <= member.nowMinute);
    const overlapsKept = (item: CalendarScheduleItem) => kept.some(other => !other.cancelled && other.date === item.date && timeToMinutes(item.startTime) < timeToMinutes(other.endTime) && timeToMinutes(other.startTime) < timeToMinutes(item.endTime));
    const fresh = items.filter(item => !overlapsKept(item) && !(hasPast && item.date === member.today && timeToMinutes(item.endTime) <= member.nowMinute));
    const life = { ...snapshotLife(member.character.id), ...(refs ? { ongoing: refs[i].ongoing, goals: refs[i].goals } : {}) };
    const added = saveGeneratedDays(member.character.id, weekStart, [...kept, ...fresh], done, mine, new Set(kept.map(item => item.id)));
    saveLifeProgress(member.character.id, weekStart, done, mine, life, { keepOld: cut && i === lastWritten, userNames: loadUserPlanContext(member.character.id).names });
    markScheduleDaysRefined(member.character.id, done.filter(date => !incomplete.includes(date)));
    const threads = parseThreadLines(mine);
    if (threads.length > 0 || incomplete.length === 0) saveScheduleThreads(member.character.id, done[done.length - 1], threads);
    return { items: added, incomplete, ...(added.length === 0 ? { blocked: true as const } : {}) };
  });
}

export type BatchRunResult = { calls: number; progress: BatchProgress };

/** 一批一批排。每批漏掉或斷掉的，合起來只補一次；每排好一批就存好，中途關掉不會弄丟。 */
export async function generateScheduleBatches(
  characterIds: readonly string[],
  weekStart: string,
  onProgress?: (progress: BatchProgress) => void,
): Promise<BatchRunResult> {
  const plans = planScheduleBatches(characterIds, weekStart);
  const progress: BatchProgress = {};
  const planned = new Set(plans.flatMap(plan => plan.members.map(member => member.character.id)));
  for (const id of characterIds) progress[id] = planned.has(id) ? { status: "waiting" } : { status: "failed", note: "這週沒有可以排的日子了" };
  const report = () => onProgress?.({ ...progress });
  report();
  let calls = 0;
  for (const plan of plans) {
    const free = plan.members.filter(member => {
      if (!generatingOwners.has(member.character.id)) return true;
      progress[member.character.id] = { status: "failed", note: "正在排他的行程，等排完再按" };
      return false;
    });
    if (free.length === 0) { report(); continue; }
    for (const member of free) {
      beginOwnerSchedule(member.character.id);
      progress[member.character.id] = { status: "running" };
    }
    report();
    const written = new Set<string>(), blocked = new Set<string>();
    let pending = free;
    let error = "";
    let releases: Array<(() => void) | null> = [];
    try {
      releases = await Promise.all(free.map(member => claimAcrossTabs(`calendar:${member.character.id}`)));
      if (releases.some(release => !release)) throw new Error("另一個分頁正在排他們的行程，等它排完就好");
      for (let attempt = 0; attempt < 2 && pending.length > 0 && !(attempt > 0 && isPageClosing()); attempt++) {
        calls++;
        const results = await runOnce({ members: pending }, weekStart);
        const next: Member[] = [];
        results.forEach((result, i) => {
          if (result.items.length > 0) written.add(pending[i].character.id);
          else if (result.blocked) blocked.add(pending[i].character.id);
          if (result.incomplete.length > 0) next.push({ ...pending[i], dates: result.incomplete });
        });
        // 等的時候刪掉的人：不拿舊的角色卡再送一次
        pending = next.filter(member => !isCharacterGone(member.character.id));
      }
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "生成失敗";
    } finally {
      for (const release of releases) release?.();
      for (const member of free) endOwnerSchedule(member.character.id);
    }
    for (const member of free) {
      const id = member.character.id;
      const left = pending.find(item => item.character.id === id);
      progress[id] = isCharacterGone(id)
        ? { status: "failed", note: "這個角色已經刪掉了" }
        : !left && !written.has(id) && blocked.has(id)
        ? { status: "failed", note: "跟原本的安排同一個時間，沒有新增" }
        : !left
        ? { status: "done" }
        : written.has(id)
          ? { status: "partial", note: `${left.dates.map(getWeekdayLabel).join("、")}沒排完` }
          : { status: "failed", note: error || "沒有排出來，原本的行程沒動" };
    }
    report();
  }
  return { calls, progress };
}
