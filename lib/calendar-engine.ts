import type { Character } from "./character-types";
import { recordAppRecall } from "./memory-usage-log";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import type { UserIdentity } from "@/components/settings/user-identity";
import type { AssemblerInput, LLMMessage } from "./llm-prompt-assembler";
import type { CalendarAvailability, CalendarOwnerType, CalendarScheduleItem } from "./calendar-types";
import { loadCharacters } from "./character-storage";
import {
  loadBindingConfig,
  loadApiConfigs,
  loadPresets,
  loadWorldBooks,
  loadRegexes,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { assemblePromptPayload } from "./llm-prompt-assembler";
import { buildGoalsScheduleLine } from "./char-goals";
import { buildWalletScheduleLine } from "./char-wallet";
import { loadCharRoutine, describeRoutine, findLateChatAt, isChatHeated, REGULARITY_LABEL } from "./char-routine";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadScheduleThreads, parseThreadLines, saveScheduleThreads } from "./schedule-threads";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { getCustomStickerExample, getCustomStickerNames } from "./custom-sticker-storage";
import { previewMessagesForApi, sendLLMRequest, type ChatEngineError } from "./chat-engine";
import { buildCalendarScheduleMarker, clearGeneratedWeekItems, formatCalendarScheduleItemForPrompt, loadCalendarWeekPlan, cloneWeekPlanWithManualEdits, normalizeGeneratedScheduleItems, restoreCalendarWeekItems } from "./calendar-storage";
import { kvGet, kvSet } from "./kv-db";
import { getTaiwanHoliday } from "./taiwan-holidays";
import {
  formatIsoDate,
  getWeekDates,
  getWeekStartIso,
  getWeekdayLabel,
  isCalendarTimeRangeAllowed,
  normalizeTime,
  parseIsoDate,
  sanitizeScheduleEmoji,
  CALENDAR_MEETUP_LABEL,
} from "./calendar-utils";

type CalendarAssemblerResolved = {
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  llmMessages: LLMMessage[];
  ownerName: string;
};

function buildSyntheticUserCharacter(identity: UserIdentity | null): Character {
  const now = new Date().toISOString();
  const personaLines = [
    identity?.bio?.trim(),
    identity?.occupation ? `職業：${identity.occupation}` : "",
    identity?.age ? `年齡：${identity.age}` : "",
    identity?.gender && identity.gender !== "保密" ? `性別：${identity.gender}` : "",
    identity?.customSettings?.trim(),
  ].filter(Boolean);

  return {
    id: "__calendar_user__",
    name: identity?.name?.trim() || "使用者",
    avatar: identity?.avatarUrl || null,
    persona: personaLines.join("\n") || "這是使用者本人。",
    wechatID: "",
    createdAt: now,
    updatedAt: now,
  };
}

type CalendarContinuity = { recentLines: string[]; threads: string[]; routine: string; lateFact: string; goals?: string; outline?: string[] };

/** 週大綱 → 每日細化：每角色最近一次細化完成的日期（快取性質，不進備份）。 */
const SCHEDULE_REFINED_KEY = "float_schedule_refined_v1";

function readRefinedMap(): Record<string, string> {
  try {
    const raw = kvGet(SCHEDULE_REFINED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** 這一天是否已經用「只生成今天」細化過（自動排日程據此決定要不要再細化週大綱）。 */
export function isScheduleDayRefined(characterId: string, date: string): boolean {
  return readRefinedMap()[characterId] === date;
}

/** 讓日程像真人過的一天：具體、有細節、有前因後果。週大綱與每日細化共用。 */
export const CALENDAR_ALIVE_RULES: readonly string[] = [
  "事項要寫具體的事，不要寫職稱或分類：不寫「例行工作」「處理公務」「突發狀況處理」「訓練」，要寫發生了什麼、跟誰（例如「跟副手對下週的補給清單」「被叫去收拾新人弄壞的設備」）。人物照角色設定、世界書和記憶裡出現過的人，沒有就用合理的同事、朋友、店員。",
  "一段工作最多 2～3 小時，長的就拆開；中間會有被打斷、喝咖啡、走去別處、等人這類空檔。每段長短不一，不要每天都是一整塊。",
  "穿插真實生活的細節：三餐吃什麼、在哪吃、跟誰（不要每天一樣）；通勤時在想什麼；午休、發呆、滑手機；跑腿買東西、遇到的小事；累了、煩了、心情好了也可以寫在細節裡。",
  "偶爾（不是每條、也不是每天硬塞）有一兩件跟使用者有關的小事：路過想到對方、買了想給對方的東西、記下等等要跟對方說的事、空檔傳訊息。要符合你們目前的關係和最近聊天的內容。",
  "事情要有因果和後續：前一天開始的事隔天要接上（修好了沒、談成了沒、還在煩），也可以打亂原本的計畫；同一件事的後續要寫出進展，不要只換個說法重排一次。",
  "平日、週末、國定假日與節日要明顯不同：休假可以睡晚、出門、見朋友、宅在家、補眠、處理私事；他的工作若要輪班或值班，就寫清楚是值班以及為什麼。",
  "每天的組成和寫法都要不同：同類的事換不同的具體內容和說法，不要重複前幾天的事項標題或句型。",
];

const FESTIVALS: Record<string, string> = {
  "02-14": "情人節", "10-31": "萬聖節", "12-24": "平安夜", "12-25": "聖誕節", "12-31": "跨年夜",
};

/** 每個日期是平日、週末還是假日／節日（使用者所在地的日曆；角色的世界若有自己的假期，照他的世界）。 */
export function buildDayTypeLine(dates: string[]): string {
  const parts = dates.map(date => {
    const tags: string[] = [];
    const holiday = getTaiwanHoliday(date);
    if (holiday) tags.push(holiday.name === "連假" ? `${holiday.periodName}連假` : holiday.name);
    const festival = FESTIVALS[date.slice(5)];
    if (festival && !tags.includes(festival)) tags.push(festival);
    const dow = parseIsoDate(date).getDay();
    if (tags.length === 0 || (holiday == null && (dow === 0 || dow === 6))) tags.unshift(dow === 0 || dow === 6 ? "週末" : "平日");
    return `${date}（${getWeekdayLabel(date)}）${tags.join("、")}`;
  });
  return `日子的種類（使用者這邊的日曆；他的世界若有自己的假期或不放這個假，就照他的世界）：${parts.join("；")}。`;
}

function buildCalendarTriggerInstruction(ownerName: string, weekDates: string[], onlyDate?: string, continuity?: CalendarContinuity): string {
  const scope = onlyDate
    ? [
        `請只為${ownerName}生成 ${onlyDate}（${getWeekdayLabel(onlyDate)}）這一天的日程安排，其他日期不要生成。`,
        "請參考已有日程，生成這一天的完整日程安排。",
      ]
    : [
        `請為${ownerName}生成 ${weekDates[0]} 到 ${weekDates[6]} 這一週的日程安排。`,
        "請參考已有日程，生成這一週的完整日程安排。",
      ];
  return [
    ...scope,
    "每行一條，格式：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項|狀態|細節。emoji 段填一個最貼合該事項的表情符號。",
    "狀態只能填「空閒」「忙碌」「繁忙」其中之一：空閒＝隨時能回訊息；忙碌＝在做事但能抽空看手機（上班、上課、逛街）；繁忙＝完全沒辦法看手機（睡覺、開會、手術、騎車開車、考試、表演）。",
    "細節填一句 40 字內的描述：在做什麼、跟誰、怎麼去，可以帶一點當下的心情或念頭。地點用他所在世界觀裡合理的具體地點名稱（不用真實門牌）。",
    "人不能瞬移：連續兩項地點不同時，中間要排一條移動（事項寫「搭捷運去公司」這類，地點寫「出發地→目的地」，細節寫交通方式和大約多久，emoji 用交通工具；開車騎車算繁忙，其他通常是空閒）。",
    "作息時間不受限制（早起、夜跑、通宵都可以安排）。",
    ...CALENDAR_ALIVE_RULES,
    buildDayTypeLine(onlyDate ? [onlyDate] : weekDates),
    `若某條是你與使用者約好要見面的安排，請在事項開頭加上【${CALENDAR_MEETUP_LABEL}】；其他日程不要加。`,
    ...(continuity?.routine
      ? [
          `${ownerName}的作息習慣（只是大概，不是鐵律）：${continuity.routine}。`,
          "依規律程度讓每天自然波動（很亂的人每天差很多）；可以有臨時夜班、加班、熬夜或賴床，這些請直接排成日程條目（例如「睡覺」「夜班」並寫上時間，睡覺條目事項就寫「睡覺」，時間不能跨午夜，跨夜就拆成兩條）。當天日程為準，習慣只是參考。",
          ...(continuity.lateFact ? [continuity.lateFact] : []),
        ]
      : []),
    ...(continuity?.goals ? [continuity.goals] : []),
    ...(onlyDate
      ? [
          ...(continuity && continuity.recentLines.length > 0 ? ["前幾天的日程（日期 時間 事項 地點）：", ...continuity.recentLines] : []),
          ...(continuity?.outline && continuity.outline.length > 0
            ? ["本週大綱原本替這一天排了（時間 事項 地點 狀態）：", ...continuity.outline, "請以這份大綱為骨架細化成完整的一天：主要安排保留（時間可微調），把大段工作拆成具體的小段，補上三餐、移動、休息、瑣事與細節；只有前幾天的後續或臨時狀況真的需要時才改動，改了要合理。"]
            : []),
          ...(continuity && continuity.threads.length > 0
            ? [`還沒了結的事：${continuity.threads.join("；")}。請自然延續或收尾（幾天內解決），它可能影響今天和之後的安排。`]
            : []),
          "這一天排 8～14 條（含吃飯與移動），要看得出他這個人怎麼過日子，不是一張工作表。",
          "每天的安排要有變化：不要重複前幾天吃過的東西或做過的同類活動；偶爾可以有一件小意外或臨時改變的安排，臨時狀況（東西壞了、生病、臨時加班）要有後續，不要當天就憑空消失。",
          "排完日程後，若有事件還沒了結（例如東西壞了還沒修好、事情還沒談完），另起一行寫「未完：簡短描述」，最多 3 行；沒有就不寫。",
          "若使用者最近在聊天裡提過計畫或建議，你可以採納一部分，但由你自己決定，也可以婉拒或改變安排。",
        ]
      : [
          // 一次排一週（週大綱）：每天再照它細化，所以這裡著重一週的起伏與事件的前因後果
          ...(continuity && continuity.recentLines.length > 0 ? ["這週開始前幾天的日程（日期 時間 事項 地點）：", ...continuity.recentLines] : []),
          ...(continuity && continuity.threads.length > 0
            ? [`還沒了結的事：${continuity.threads.join("；")}。請在這週前幾天自然延續或收尾。`]
            : []),
          "這是一週的骨架：每天排 3～6 條主要安排就好（具體的工作事件、約會、運動、休假、家事、跟誰見面），吃飯、移動和瑣事之後每天會再細化。",
          "七天要有起伏：工作日和假日不同，有一兩天特別忙或特別閒；不要每天同一套，也不要重複吃同樣的東西或做同類活動。",
          "可以安排一件會延續幾天的小事，並把後續排進之後的日子（例如某天東西壞了→當晚改行程去處理→隔天影響到工作→後天才搞定），不要當天出現當天就消失。",
          "若使用者最近在聊天裡提過計畫或建議，你可以採納一部分，但由你自己決定，也可以婉拒或改變安排。",
        ]),
  ].join("\n");
}

function stripCodeFences(text: string): string {
  return text
    .replace(/^```[a-zA-Z]*\s*/g, "")
    .replace(/\s*```$/g, "")
    .trim();
}

const AVAILABILITY_WORDS: Record<string, CalendarAvailability> = { 空閒: "free", 忙碌: "busy", 繁忙: "dnd", 空闲: "free", 繁忙中: "dnd" };

const MEETUP_TAG_RE = new RegExp(`^[\\[【]${CALENDAR_MEETUP_LABEL}[\\]】]\\s*`);

function parseScheduleLines(rawText: string, weekStart: string, onlyDate?: string): CalendarScheduleItem[] {
  const weekDates = new Set(onlyDate ? [onlyDate] : getWeekDates(weekStart));
  const lines = stripCodeFences(rawText)
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);

  const parsed: Array<{
    date: string;
    startTime: string;
    endTime: string;
    location: string;
    title: string;
    emoji?: string;
    kind?: "meetup";
    availability?: CalendarAvailability;
    detail?: string;
  }> = [];

  for (const rawLine of lines) {
    const line = rawLine
      .replace(/^[-*]\s*/, "")
      .replace(/^\d+[.)、]\s*/, "")
      .trim();
    if (!line.includes("|")) continue;
    const parts = line.split("|").map(part => part.trim());
    if (parts.length < 6) continue;

    const date = parts[0];
    const startTime = normalizeTime(parts[2]);
    const endTime = normalizeTime(parts[3]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !weekDates.has(date)) continue;
    if (!startTime || !endTime || !isCalendarTimeRangeAllowed(startTime, endTime)) continue;

    const location = parts[4] === "無" ? "" : parts[4];
    // 新格式第 6 段為 emoji（YYYY-MM-DD|周幾|開始|結束|地點|emoji|事項）；
    // 相容舊格式（第 6 段直接是事項）：僅當該段確實是 emoji 時才按新格式取。
    let emoji = "";
    let title: string;
    if (parts.length >= 7) {
      const candidate = sanitizeScheduleEmoji(parts[5]);
      if (candidate && Array.from(parts[5]).length <= 3) {
        emoji = candidate;
        title = parts.slice(6).join("|");
      } else {
        title = parts.slice(5).join("|");
      }
    } else {
      title = parts[5];
    }
    // 新格式最後兩段是「狀態|細節」：從事項之後找狀態段，找得到就拆開；舊格式沒有就維持原樣
    let availability: CalendarAvailability | undefined;
    let detail = "";
    {
      const segs = title.split("|");
      const idx = segs.findIndex((seg, i) => i > 0 && AVAILABILITY_WORDS[seg.trim()] !== undefined);
      if (idx > 0) {
        availability = AVAILABILITY_WORDS[segs[idx].trim()];
        detail = segs.slice(idx + 1).join("|").trim();
        title = segs.slice(0, idx).join("|");
      }
    }
    let kind: "meetup" | undefined;
    if (MEETUP_TAG_RE.test(title.trim())) {
      kind = "meetup";
      title = title.trim().replace(MEETUP_TAG_RE, "");
    }
    if (!title.trim()) continue;

    parsed.push({
      date,
      startTime,
      endTime,
      location,
      title,
      emoji,
      kind,
      availability,
      detail,
    });
  }

  return normalizeGeneratedScheduleItems(parsed);
}

async function resolveCalendarAssemblerInput(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  /** 真的要生成才算「被想起」；預覽提示詞不算 */
  countRecall = false,
): Promise<CalendarAssemblerResolved> {
  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, ownerType === "character" ? ownerId : undefined, "calendar");

  if (!activeSlot.apiConfigId) {
    throw new Error("未綁定日曆 API，請先在配置綁定中為日曆設定 API。");
  }

  const apiConfigs = loadApiConfigs();
  const apiConfig = apiConfigs.find(entry => entry.id === activeSlot.apiConfigId);
  if (!apiConfig) {
    throw new Error("日曆 API 配置不存在。");
  }

  const presets = loadPresets();
  let preset = activeSlot.presetId ? presets.find(entry => entry.id === activeSlot.presetId) ?? null : null;
  if (!preset) preset = presets.find(entry => entry.builtIn) ?? null;

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (activeSlot.worldBookIds || [])
    .map(id => allWorldBooks.find(entry => entry.id === id))
    .filter(Boolean) as WorldBookConfig[];

  const allRegexes = loadRegexes();
  const regexes = (activeSlot.regexIds || [])
    .map(id => allRegexes.find(entry => entry.id === id))
    .filter(Boolean) as RegexConfig[];

  const userIdentity = resolveUserIdentity(ownerType === "character" ? ownerId : undefined, "calendar");
  const character =
    ownerType === "character"
      ? loadCharacters().find(entry => entry.id === ownerId)
      : buildSyntheticUserCharacter(resolveUserIdentity(undefined, "calendar"));

  if (!character) {
    throw new Error("日曆目標不存在。");
  }

  const memConfig = loadMemoryConfig();
  let coreMemories = "";
  let longTermMemories = "";
  let recentBlocks: import("./short-term-assembler").RecentBlock[] = [];
  let unifiedRecentItems: import("./short-term-assembler").UnifiedRecentItem[] = [];
  let wbActivationContext = "";

  if (ownerType === "character") {
    const prepared = prepareShortTermContext(ownerId, "calendar", { history: [] });
    recentBlocks = prepared.recentBlocks;
    unifiedRecentItems = prepared.unifiedRecentItems;
    wbActivationContext = prepared.wbActivationContext;
    const [coreResults, longResults] = await Promise.all([
      retrieveCoreMemoriesForPrompt(ownerId, memConfig).catch(() => []),
      retrieveMemoriesForPrompt(ownerId, wbActivationContext, memConfig, { events: prepared.recallEvents }).catch(() => []),
    ]);
    coreMemories = formatCoreMemories(coreResults);
    longTermMemories = formatLongTermMemories(longResults);
    if (countRecall) recordAppRecall(ownerId, longResults);
  }

  const scheduleSummary = buildCalendarScheduleMarker(ownerType, ownerId, weekStart);
  const llmMessages = assemblePromptPayload({
    character,
    history: [],
    // 行事曆排的是現實的一週：帶所在地、天氣、節假日
    includeRealWorld: true,
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "calendar",
    scheduleSummary,
    coreMemories,
    longTermMemories,
    worldBookActivationContext: wbActivationContext || undefined,
    recentBlocks,
    unifiedRecentItems,
    customStickerNames: ownerType === "character" ? getCustomStickerNames(ownerId) : "",
    customStickerExample: ownerType === "character" ? getCustomStickerExample(ownerId) : "",
  } as AssemblerInput);

  return {
    apiConfig,
    preset,
    regexes,
    llmMessages,
    ownerName: character.name,
  };
}

/** 只生成今天：沿用週生成引擎，指令限定當天，只替換當天的 AI 條目。 */
export function generateTodayCalendarSchedule(
  ownerType: CalendarOwnerType,
  ownerId: string,
) {
  const now = new Date();
  return generateWeeklyCalendarSchedule(ownerType, ownerId, getWeekStartIso(now), formatIsoDate(now));
}

export async function generateWeeklyCalendarSchedule(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  onlyDate?: string,
): Promise<{ success: boolean; error?: string; items?: CalendarScheduleItem[] }> {
  if (ownerType !== "character") {
    return { success: false, error: "使用者日程不支援 AI 生成，請手動填寫。" };
  }
  if (isAiSelfCharacter(ownerId)) {
    return { success: false, error: "這個角色在「現實世界」設成本體：他是 AI 本人，沒有實體行程，不生成日程。" };
  }
  // 先清掉本週舊的 AI 生成條目（保留手動條目），讓隨後的 marker 組裝讀不到舊結果——
  // 否則舊日程會進提示詞被模型原樣照抄，"重新生成"永遠一字不差。失敗時恢復。
  const removedGenerated = clearGeneratedWeekItems(ownerType, ownerId, weekStart, onlyDate);
  const restoreRemoved = () => restoreCalendarWeekItems(ownerType, ownerId, weekStart, removedGenerated);
  try {
    const resolved = await resolveCalendarAssemblerInput(ownerType, ownerId, weekStart, true);
    const weekDates = getWeekDates(weekStart);
    const routineObj = loadCharRoutine(ownerId);
    const continuity: CalendarContinuity = { recentLines: [], threads: [], routine: routineObj ? `${describeRoutine(routineObj)}（規律程度：${REGULARITY_LABEL[routineObj.regularity]}）` : "", lateFact: "", goals: ownerType === "character" ? [buildGoalsScheduleLine(ownerId, resolved.ownerName), buildWalletScheduleLine(ownerId, resolved.ownerName)].filter(Boolean).join("\n") : "" };
    // 前幾天的日程與還沒了結的事：只排今天時看今天之前，排一整週時看這週開始之前（上週末），讓週大綱接得上
    const anchorDate = onlyDate || weekDates[0];
    {
      const [y, m, d] = anchorDate.split("-").map(Number);
      const lines: string[] = [];
      for (let back = 3; back >= 1; back -= 1) {
        const prevDate = new Date(y, m - 1, d - back);
        const prev = formatIsoDate(prevDate);
        const dayItems = (loadCalendarWeekPlan(ownerType, ownerId, getWeekStartIso(prevDate))?.items ?? [])
          .filter(item => item.date === prev)
          .sort((a, b) => a.startTime.localeCompare(b.startTime));
        for (const item of dayItems) {
          const title = item.title.replace(/^[\[【][^\]】]*[\]】]\s*/, "").slice(0, 24);
          lines.push(`${prev} ${item.startTime} ${title}${item.location ? ` @${item.location.slice(0, 12)}` : ""}`);
        }
      }
      continuity.recentLines = lines.slice(-15);
      continuity.threads = loadScheduleThreads(ownerId, anchorDate).map(t => `${t.text}（${t.date} 起）`);
    }
    if (onlyDate) {
      if (routineObj) {
        try {
          // 昨晚聊太晚：只告知事實，睡多久、要不要補眠由他依今天日程判斷
          const sess = loadChatSessions().find(s => !s.isGroup && s.contactId === ownerId);
          const now = new Date();
          const tz = normalizeTimeZone(loadCharacters().find(c => c.id === ownerId)?.timeZone) || getSystemTimeZone();
          const lateHistory = sess ? loadChatMessages(sess.id) : [];
          const late = sess ? findLateChatAt(routineObj, lateHistory, now, tz) : null;
          const lateHeated = late ? isChatHeated(lateHistory, late.getTime()) : false;
          if (late) {
            const hm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour12: false, hour: "2-digit", minute: "2-digit" }).format(late);
            continuity.lateFact = `事實：他昨晚跟使用者聊到 ${hm} 才睡${lateHeated ? "，睡前還在吵架或情緒激動" : ""}。今天若有重要的事，可能只睡了幾小時、精神差；若沒什麼要緊的，也可以睡晚一點。請自己依今天的安排判斷並反映在日程裡。`;
          }
        } catch { /* 取不到就略過 */ }
      }
      // 週大綱 → 每日細化：剛清掉的這一天 AI 條目就是週大綱，交給模型當骨架
      continuity.outline = removedGenerated
        .filter(item => item.date === onlyDate)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
        .slice(0, 14)
        .map(formatCalendarScheduleItemForPrompt);
    }
    const triggerInstruction = buildCalendarTriggerInstruction(resolved.ownerName, weekDates, onlyDate, continuity);

    const messages: LLMMessage[] = [
      ...resolved.llmMessages,
      {
        role: "user",
        content: triggerInstruction,
        _debugMeta: { marker: "calendar_trigger" },
      },
    ];

    const rawText = await sendLLMRequest(
      resolved.apiConfig,
      resolved.preset,
      messages,
      resolved.regexes,
      { characterName: `日曆:${resolved.ownerName}` },
      { appId: "calendar", appTags: ["calendar"] },
    );

    const items = parseScheduleLines(rawText, weekStart, onlyDate);
    if (items.length === 0) {
      restoreRemoved();
      return { success: false, error: "日曆生成結果為空，或格式無法解析。" };
    }

    cloneWeekPlanWithManualEdits(ownerType, ownerId, weekStart, items, onlyDate);
    if (onlyDate) {
      saveScheduleThreads(ownerId, onlyDate, parseThreadLines(stripCodeFences(rawText)));
      try { kvSet(SCHEDULE_REFINED_KEY, JSON.stringify({ ...readRefinedMap(), [ownerId]: onlyDate })); } catch { /* 記錄失敗不影響日程 */ }
    }
    return { success: true, items };
  } catch (error) {
    restoreRemoved();
    const err = error as ChatEngineError | Error;
    return { success: false, error: err?.message || "生成日曆失敗" };
  }
}

export async function previewCalendarPromptPayload(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  if (ownerType !== "character") {
    throw new Error("使用者日程不支援 AI 生成預覽。");
  }
  const resolved = await resolveCalendarAssemblerInput(ownerType, ownerId, weekStart);
  const weekDates = getWeekDates(weekStart);
  const triggerInstruction = buildCalendarTriggerInstruction(resolved.ownerName, weekDates);

  const messages: LLMMessage[] = [
    ...resolved.llmMessages,
    {
      role: "user",
      content: triggerInstruction,
      _debugMeta: { marker: "calendar_trigger" },
    },
  ];

  const apiMessages = previewMessagesForApi(resolved.apiConfig, resolved.preset, messages);
  return {
    messages: apiMessages,
    characterName: `日曆:${resolved.ownerName}`,
    model: resolved.apiConfig.defaultModel,
    presetName: resolved.preset?.name ?? "(無預設)",
  };
}

export function createDefaultScheduleDraft(date: string) {
  return {
    date,
    weekday: getWeekdayLabel(date),
    startTime: "09:00",
    endTime: "10:00",
    location: "",
    title: "",
    emoji: "",
    source: "manual" as const,
  };
}

export function getCurrentWeekStart(): string {
  return getWeekStartIso(new Date());
}
