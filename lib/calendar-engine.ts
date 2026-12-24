import type { Character } from "./character-types";
import { nextPaint } from "./next-paint";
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
import { loadCharRoutine, describeRoutine, findLateChatAt, isChatHeated, REGULARITY_LABEL, scheduleTimeZoneOf } from "./char-routine";
import { buildRelatedScheduleLines } from "./schedule-relations";
import { CALENDAR_AGREED_LABEL, loadUserPlanContext, isUnagreedUserPlan, dropFalsePromises, USER_PLAN_NOTE, USER_PLAN_TAG } from "./schedule-user-plan";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadScheduleThreads, parseThreadLines, saveScheduleThreads } from "./schedule-threads";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { getCustomStickerExample, getCustomStickerNames } from "./custom-sticker-storage";
import { previewMessagesForApi, sendLLMRequest, sendLLMStreamRequest, type ChatEngineError } from "./chat-engine";
import { buildCalendarScheduleMarker, cleanScheduleTitle, formatCalendarScheduleItemForPrompt, loadCalendarWeekPlan, cloneWeekPlanWithManualEdits, normalizeGeneratedScheduleItems, zonedWallClock } from "./calendar-storage";
import { kvGet, kvSet } from "./kv-db";
import { llmCutReason } from "./llm-cut";
import { getTaiwanHoliday } from "./taiwan-holidays";
import {
  formatIsoDate,
  getWeekDates,
  getWeekStartIso,
  getWeekdayLabel,
  isCalendarTimeRangeAllowed,
  timeToMinutes,
  normalizeTime,
  parseIsoDate,
  sanitizeScheduleEmoji,
  CALENDAR_MEETUP_LABEL,
} from "./calendar-utils";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE, explainProviderError, isStreamingUnsupportedError } from "./provider-error-text";
import { beginGenerationRun, claimAcrossTabs } from "./generation-runs";
import { beginGenerationJournal, isPageClosing } from "./generation-journal";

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

type CalendarContinuity = { recentLines: string[]; threads: string[]; routine: string; lateFact: string; goals?: string; outline?: string[]; pastToday?: string[]; related?: string[]; userName?: string; canMeet?: boolean };

/** 每角色哪幾天已經排到細節（快取性質，不進備份）。舊版只記一個日期字串，讀的時候一起認。 */
const SCHEDULE_REFINED_KEY = "float_schedule_refined_v1";
const REFINED_KEEP_DAYS = 28;

function readRefinedMap(): Record<string, string[]> {
  try {
    const raw = kvGet(SCHEDULE_REFINED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([id, value]) => [
      id,
      (Array.isArray(value) ? value : [value]).filter((d): d is string => typeof d === "string" && !!d),
    ]));
  } catch {
    return {};
  }
}

/** 這一天是否已經排到細節（自動排日程據此不再重排）。 */
export function isScheduleDayRefined(characterId: string, date: string): boolean {
  return (readRefinedMap()[characterId] ?? []).includes(date);
}

export function markScheduleDaysRefined(characterId: string, dates: readonly string[]): void {
  if (dates.length === 0) return;
  try {
    const map = readRefinedMap();
    const all = [...new Set([...(map[characterId] ?? []), ...dates])].sort().slice(-REFINED_KEEP_DAYS);
    kvSet(SCHEDULE_REFINED_KEY, JSON.stringify({ ...map, [characterId]: all }));
  } catch { /* 記錄失敗不影響日程 */ }
}

/** 讓日程像真人過的一天：具體、有細節、有前因後果。週大綱與每日細化共用。 */
export const CALENDAR_ALIVE_RULES: readonly string[] = [
  "事項要寫具體的事，不要寫職稱或分類：不寫「例行工作」「處理公務」「突發狀況處理」「訓練」，要寫做什麼、跟誰（例如「跟副手對下週的補給清單」「盤點器材室的備品」）。人物照角色設定、世界書和記憶裡出現過的人，沒有就用合理的同事、朋友、店員。",
  "一段工作最多 2～3 小時，長的就拆開；中間會有喝咖啡、走去別處、等人這類空檔。每段長短不一，不要每天都是一整塊。",
  "穿插真實生活的細節：三餐吃什麼、在哪吃、跟誰（不要每天一樣）；路上聽什麼、做什麼；午休、發呆、滑手機；跑腿買東西；他的小習慣、小講究和盤算也可以寫在細節裡。",
  "偶爾（不是每條、也不是每天硬塞）有一兩件他自己做的、跟使用者有關的小事：路過想到對方、買想給對方的東西、記下等等要跟對方說的事、空檔傳訊息給對方。要符合你們目前的關係和最近聊天的內容。",
  "事情要有因果和後續：前幾天已經開始的事要接上；同一件事的後續寫下一步要做什麼，不要只換個說法重排一次。",
  "日程是他的計畫，不是日記：只寫他打算做什麼、跟誰、在哪。禁止先寫好還沒發生的結果、輸贏、成敗、別人的反應或他到時的情緒（例如「被朋友們痛宰」）；禁止排別人臨時起意、他事先不可能知道的事（例如「被拉進群組鬥嘴」「臨時被叫去救火」）。這類事改寫成他自己的打算（「跟朋友打幾場遊戲」「看看群組在聊什麼」）。",
  "事項用他自己平常會說的講法，像他寫給自己看的行事曆；不要出現說明設定的字（例如「跨世界連線」「角色」「使用者」「攻略」）。",
  "平日、週末、國定假日與節日要明顯不同：休假可以睡晚、出門、見朋友、宅在家、補眠、處理私事；他的工作若要輪班或值班，就寫清楚是值班以及為什麼。",
  "每天的組成和寫法都要不同：同類的事換不同的具體內容和說法，不要重複前幾天的事項標題或句型。",
];

/** 每一條日程怎麼填；單人與一起排共用。 */
export const SCHEDULE_ITEM_RULES: readonly string[] = [
  "狀態只能填「空閒」「忙碌」「繁忙」其中之一：空閒＝隨時能回訊息；忙碌＝在做事但能抽空看手機（上班、上課、逛街）；繁忙＝完全沒辦法看手機（睡覺、開會、手術、騎車開車、考試、表演）。",
  "細節填一句 40 字內的描述：做什麼、跟誰、怎麼去，可以帶一點他的盤算或小習慣。地點用他所在世界觀裡合理的具體地點名稱（不用真實門牌）。",
  "人不能瞬移：連續兩項地點不同時，中間要排一條移動（事項寫怎麼去、去哪裡，地點寫「出發地→目的地」，細節寫交通方式和大約多久，emoji 用交通工具；開車騎車算繁忙，其他通常是空閒）。同一個時間只做一件事，前後兩條的時間不要重疊。",
  "交通方式照他自己的人設和世界書：設定裡他有自己的車、飛行器、船艦或固定的移動方式，就用那個。設定寫了不搭、不用的交通工具，禁止安排，也禁止換個名字再排。設定沒寫的，才選他的身分和世界裡合理的方式；禁止沒有依據就排捷運、公車、專車、接駁車。",
  "前幾天的日程、已有的大綱或還沒做完的事，只拿來接續內容：裡面的交通方式、住處、習慣跟人設或世界書衝突時，一律以設定為準，禁止照抄舊的寫法。",
  "作息時間不受限制（早起、夜跑、通宵都可以安排）。",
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

/** 跟使用者一起做的事：真的約好的才能排成確定的行程，沒約的只能排他自己那一半。 */
export function buildUserPlanRules(userName?: string, canMeet = true): string[] {
  const who = userName?.trim() ? `使用者（${userName.trim()}，日程裡寫這個名字也是同一個人）` : "使用者";
  const tags = canMeet
    ? `約好見面的在事項開頭加【${CALENDAR_MEETUP_LABEL}】，約好的線上活動在事項開頭加【${CALENDAR_AGREED_LABEL}】；沒說好的不能加。`
    : `約好的線上活動在事項開頭加【${CALENDAR_AGREED_LABEL}】；沒說好的不能加。`;
  return [
    canMeet
      ? "角色卡、世界書或世界觀寫明你們在不同世界、不能見面時，禁止排跟使用者見面、同場或使用者會到場的事；約好的只可能是線上的事。"
      : `你們不在同一個世界或不能見面：禁止排跟使用者見面、同場、使用者會到場的事，禁止用【${CALENDAR_MEETUP_LABEL}】。約好的只可能是線上的事（打遊戲、通話、一起看片）。`,
    `需要${who}一起參與的事（${canMeet ? "見面、" : ""}一起打遊戲、通話、視訊、一起看片），只有聊天裡兩個人真的說好了、或已有日程裡手動寫好的，才能排成確定的行程，時間照說好的。${tags}`,
    `禁止把${canMeet ? `【${CALENDAR_MEETUP_LABEL}】或` : ""}【${CALENDAR_AGREED_LABEL}】加在跟別人約的事、公事或他自己的行程上；那些直接寫事項就好。`,
    "禁止替使用者安排沒約好的時間：只有一方提過、還沒答應、或根本沒提過的，都算沒約好。禁止寫成對方已經答應、會出現，也禁止寫對方做了什麼、說了什麼。這種時候只能排他自己那一半（例如「想找她打遊戲，先問她有沒有空」），或把那段留空閒。",
    "他自己單方面做的小事不受這條限制：想到對方、買東西給對方、傳訊息給對方，照樣可以排。",
  ];
}

/** 每天都排到細節；一次可以排一天或好幾天（她的 API 按次計費，整週一次排完） */
export function buildCalendarTriggerInstruction(ownerName: string, dates: readonly string[], continuity?: CalendarContinuity): string {
  const single = dates.length === 1;
  const dayList = dates.map(date => `${date}（${getWeekdayLabel(date)}）`).join("、");
  return [
    single
      ? `請只為${ownerName}生成 ${dayList}這一天的日程安排，其他日期不要生成。`
      : `請為${ownerName}生成這 ${dates.length} 天的日程安排：${dayList}。每一天都要完整，其他日期不要生成。`,
    "請參考已有日程；手動寫好的安排已經定了，不要重複輸出，其他事繞開它們排。",
    "每行一條，格式：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項|狀態|細節。emoji 段只能填一個最貼合該事項的表情符號，不要填文字；全部用台灣繁體中文。",
    ...SCHEDULE_ITEM_RULES,
    ...CALENDAR_ALIVE_RULES,
    buildDayTypeLine([...dates]),
    ...buildUserPlanRules(continuity?.userName, continuity?.canMeet),
    ...(continuity?.routine
      ? [
          `${ownerName}的作息習慣（只是大概，不是鐵律）：${continuity.routine}。`,
          "依規律程度讓每天自然波動（很亂的人每天差很多）；可以有夜班、加班、熬夜或賴床，這些請直接排成日程條目（例如「睡覺」「夜班」並寫上時間，睡覺條目事項就寫「睡覺」，時間不能跨午夜，跨夜就拆成兩條）。當天日程為準，習慣只是參考。",
          ...(continuity.lateFact ? [continuity.lateFact] : []),
        ]
      : []),
    ...(continuity?.goals ? [continuity.goals] : []),
    ...(continuity && continuity.recentLines.length > 0 ? [`${single ? "" : "這幾天之前，"}前幾天的日程（日期 時間 事項 地點）：`, ...continuity.recentLines] : []),
    ...(continuity?.related && continuity.related.length > 0 ? continuity.related : []),
    ...(continuity?.pastToday && continuity.pastToday.length > 0
      ? ["今天稍早已經過完的部分（照原本的時間和事情寫出來，不要改成別的）：", ...continuity.pastToday]
      : []),
    ...(continuity?.outline && continuity.outline.length > 0
      ? ["原本的大綱（時間 事項 地點 狀態）：", ...continuity.outline, "請以大綱為骨架細化成完整的每一天：主要安排保留（時間可微調），把大段工作拆成具體的小段，補上三餐、移動、休息、瑣事與細節；只有前幾天的後續真的需要時才改動；大綱裡已經寫成結果或別人反應的，改寫成他的打算，改了要合理。"]
      : []),
    ...(continuity && continuity.threads.length > 0
      ? [`還沒了結的事：${continuity.threads.join("；")}。請自然延續或收尾（幾天內解決），它可能影響接下來的安排。`]
      : []),
    `${single ? "這一天" : "每一天都"}排 8～14 條（含吃飯與移動），從起床到睡覺，要看得出他這個人怎麼過日子，不是一張工作表。${single ? "" : "後面幾天要跟第一天一樣細，不要越排越少。"}`,
    ...(single
      ? ["每天的安排要有變化：不要重複前幾天吃過的東西或做過的同類活動；聊天或前幾天日程裡已經發生的狀況（東西壞了、生病）要排後續處理，不要憑空消失。"]
      : [
          "幾天之間要有起伏：工作日和假日不同，有特別忙和特別閒的日子；不要每天同一套，也不要重複吃同樣的東西或做同類活動。",
          "可以安排一件要花幾天做的小事（組模型、整理房間、準備報告、追一部劇），把每天要做的那一步排進去，不要當天出現當天就消失。",
        ]),
    `排完日程後，若${single ? "" : "到最後一天"}有事情還沒做完（例如模型還沒組好、報告還沒交），另起一行寫「未完：簡短描述」，最多 3 行；沒有就不寫。`,
    "若使用者最近在聊天裡提過計畫或建議，你可以採納一部分，但由你自己決定，也可以婉拒或改變安排；要對方一起參與的照上面的規則。",
    `全部排完後，最後單獨一行寫「${SCHEDULE_DONE_MARK}」。`,
  ].join("\n");
}

/** 模型寫完會留這一行；沒看到就可能是寫到一半斷掉 */
export const SCHEDULE_DONE_MARK = "【排完】";

export function stripCodeFences(text: string): string {
  return text
    .replace(/^```[a-zA-Z]*\s*/g, "")
    .replace(/\s*```$/g, "")
    .trim();
}

const AVAILABILITY_WORDS: Record<string, CalendarAvailability> = { 空閒: "free", 忙碌: "busy", 繁忙: "dnd", "空\u95f2": "free", 繁忙中: "dnd" };

const AGREED_TAG_RE = new RegExp(`^[\\[【]${CALENDAR_AGREED_LABEL}[\\]】]\\s*`);
const MEETUP_TAG_RE = new RegExp(`^[\\[【]${CALENDAR_MEETUP_LABEL}[\\]】]\\s*`);

const nextIsoDate = (iso: string): string => {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + 1);
  return formatIsoDate(d);
};

export function parseScheduleLines(rawText: string, dates: readonly string[]): CalendarScheduleItem[] {
  const wanted = new Set(dates);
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
    agreed?: boolean;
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
    const rawEnd = parts[3].replace(/^24:00$/, "00:00");
    let endTime = normalizeTime(rawEnd);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !wanted.has(date)) continue;
    if (!startTime || !endTime) continue;
    // 跨午夜（22:30～07:00、23:00～00:00）：以前整條丟掉，現在排到當天結束，剩下的接到隔天
    let spillEnd = "";
    if (timeToMinutes(endTime) <= timeToMinutes(startTime)) {
      if (timeToMinutes(startTime) < 18 * 60) continue;
      if (endTime !== "00:00") spillEnd = endTime;
      endTime = "23:59";
    }
    if (!isCalendarTimeRangeAllowed(startTime, endTime)) continue;

    const location = parts[4] === "無" ? "" : parts[4];
    // 新格式第 6 段為 emoji（YYYY-MM-DD|周幾|開始|結束|地點|emoji|事項）；
    // 相容舊格式（第 6 段直接是事項）：僅當該段確實是 emoji 時才按新格式取。
    let emoji = "";
    let title: string;
    if (parts.length >= 7) {
      const candidate = sanitizeScheduleEmoji(parts[5]);
      // 第 7 段之後還有狀態欄，就一定是新格式：emoji 段填了文字也不能併進標題
      const isNewFormat = parts.slice(7).some(seg => AVAILABILITY_WORDS[seg] !== undefined);
      if ((candidate && Array.from(parts[5]).length <= 3) || isNewFormat) {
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
    // 大綱裡帶的標記可能被照抄
    title = title.split(USER_PLAN_TAG).join("");
    const agreed = AGREED_TAG_RE.test(title.trim());
    if (agreed) title = title.trim().replace(AGREED_TAG_RE, "");
    title = cleanScheduleTitle(title.trim());
    if (!title) continue;

    const spillDate = spillEnd ? nextIsoDate(date) : "";
    if (spillEnd && wanted.has(spillDate)) {
      parsed.push({ date: spillDate, startTime: "00:00", endTime: spillEnd, location, title, emoji, kind, agreed, availability, detail });
    }
    parsed.push({
      date,
      startTime,
      endTime,
      location,
      title,
      emoji,
      kind,
      agreed,
      availability,
      detail,
    });
  }

  return dropRepeatedSpill(normalizeGeneratedScheduleItems(parsed));
}

/** 模型自己也寫了隔天凌晨那條時，從昨晚接過來的就不重複 */
function dropRepeatedSpill(items: CalendarScheduleItem[]): CalendarScheduleItem[] {
  return items.filter((item, i) => !(item.startTime === "00:00" && items.some((other, j) =>
    j < i && other.date === item.date && other.startTime === "00:00")));
}

/**
 * 這次回覆還缺哪幾天：整天沒出現的，加上寫到一半斷掉的最後一天。
 * 沒有收尾記號時，只有後面還缺日子、或最後一天傍晚前就停了，才算斷掉（有的模型只是忘了寫記號）。
 */
export function findIncompleteScheduleDates(rawText: string, items: readonly CalendarScheduleItem[], dates: readonly string[], cut = false): string[] {
  const missing = dates.filter(date => !items.some(item => item.date === date));
  const present = dates.filter(date => !missing.includes(date));
  const last = present[present.length - 1];
  if (!last || (!cut && rawText.includes(SCHEDULE_DONE_MARK))) return missing;
  const lastItems = items.filter(item => item.date === last);
  const lastEnd = Math.max(...lastItems.map(item => timeToMinutes(item.endTime)));
  const laterMissing = missing.some(date => date > last);
  const stoppedEarly = lastEnd < 18 * 60;
  return cut || (laterMissing && lastEnd < 21 * 60) || (dates.length > 1 && stoppedEarly)
    ? dates.filter(date => missing.includes(date) || (date === last && (stoppedEarly || lastEnd < 21 * 60)))
    : missing;
}

async function resolveCalendarAssemblerInput(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  /** 真的要生成才算「被想起」；預覽提示詞不算 */
  countRecall = false,
  /** 正要重排的日子：提示詞裡不放這幾天舊的 AI 條目 */
  rewriting?: readonly string[],
): Promise<CalendarAssemblerResolved> {
  await nextPaint(); // 先讓「生成中」畫出來
  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, ownerType === "character" ? ownerId : undefined, "calendar");

  if (!activeSlot.apiConfigId) {
    throw new Error(NO_API_MESSAGE);
  }

  const apiConfigs = loadApiConfigs();
  const apiConfig = apiConfigs.find(entry => entry.id === activeSlot.apiConfigId);
  if (!apiConfig) {
    throw new Error(BOUND_API_GONE_MESSAGE);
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

  const scheduleSummary = buildCalendarScheduleMarker(ownerType, ownerId, weekStart, rewriting);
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

/** 只生成今天：指令限定當天，只替換當天的 AI 條目。 */
export function generateTodayCalendarSchedule(
  ownerType: CalendarOwnerType,
  ownerId: string,
) {
  const now = new Date();
  return generateWeeklyCalendarSchedule(ownerType, ownerId, getWeekStartIso(now), formatIsoDate(now));
}

export type ScheduleGenerationResult = {
  success: boolean;
  error?: string;
  items?: CalendarScheduleItem[];
  /** 補過一次還是沒排到的日期（那幾天保留原本的安排） */
  missingDates?: string[];
  /** 這次呼叫了幾次模型 */
  calls?: number;
};

/** 正在排的角色：單人、一起排、自動排共用，同一個人不會同時排兩份 */
export const generatingOwners = new Set<string>();
const ownerRunEnds = new Map<string, () => void>();

/** 開始排某位：畫面離開再回來也看得到正在排 */
export function beginOwnerSchedule(ownerId: string): void {
  generatingOwners.add(ownerId);
  ownerRunEnds.set(ownerId, beginGenerationRun(`calendar:${ownerId}`));
}

export function endOwnerSchedule(ownerId: string): void {
  generatingOwners.delete(ownerId);
  ownerRunEnds.get(ownerId)?.();
  ownerRunEnds.delete(ownerId);
}

/** 他那邊的今天 */
export function ownerToday(ownerId: string): Date {
  return zonedWallClock(new Date(), scheduleTimeZoneOf(ownerId));
}

/** 這一週還能排的日子：今天到週日；過完的不動 */
export function remainingWeekDates(weekStart: string, today: string): string[] {
  return getWeekDates(weekStart).filter(date => date >= today);
}

/** 長輸出用串流：一般回覆要等整段寫完才回，中轉站等太久會斷線。斷線時留住已經收到的部分。 */
export async function requestScheduleText(resolved: Pick<CalendarAssemblerResolved, "apiConfig" | "preset" | "regexes" | "ownerName">, messages: LLMMessage[], long: boolean, onText?: (text: string) => void): Promise<{ text: string; cut: boolean }> {
  // 預設裡的輸出上限是給聊天用的，整週會被切斷；這裡不帶上限
  const preset = resolved.preset ? { ...resolved.preset, openai_max_tokens: 0 } : resolved.preset;
  const meta = { characterName: `日曆:${resolved.ownerName}` };
  const options = { appId: "calendar", appTags: ["calendar"] };
  if (long) {
    let received = "";
    try {
      const result = await sendLLMStreamRequest(resolved.apiConfig, preset, messages, resolved.regexes, meta, options, { onDelta: text => { received += text; onText?.(text); } });
      return { text: result.content, cut: false };
    } catch (error) {
      if (received.trim()) return { text: received, cut: true };
      // 只有「這個服務不收串流」才改用一般請求；其他錯誤照樣回報，不多花一次
      if (!isStreamingUnsupportedError(error)) throw error;
    }
  }
  let finish: string | undefined;
  const text = await sendLLMRequest(resolved.apiConfig, preset, messages, resolved.regexes, meta, { ...options, onFinishReason: reason => { finish = reason; } });
  return { text, cut: llmCutReason(finish) === "length" };
}

/**
 * 排日程。只給 onlyDate 就排那一天；沒給就從今天排到這週日，每天都排到細節，一次呼叫排完。
 * 過完的日子、她手動新增的都不動；輸出斷掉或漏了幾天才再呼叫一次，只補缺的那幾天。
 */
export async function generateWeeklyCalendarSchedule(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  onlyDate?: string,
  options: { dates?: readonly string[]; useOutline?: boolean } = {},
): Promise<ScheduleGenerationResult> {
  if (ownerType !== "character") {
    return { success: false, error: "使用者日程不支援 AI 生成，請手動填寫。" };
  }
  if (isAiSelfCharacter(ownerId)) {
    return { success: false, error: "這個角色在「現實世界」設成本體：他是 AI 本人，沒有實體行程，不生成日程。" };
  }
  const today = formatIsoDate(ownerToday(ownerId));
  const dates = onlyDate ? [onlyDate] : [...(options.dates ?? remainingWeekDates(weekStart, today))];
  if (dates.length === 0) return { success: false, error: "這一週已經過完了，過去的日程不會改動。" };
  if (generatingOwners.has(ownerId)) return { success: false, error: "正在排他的日程，等這次排完再按。" };
  beginOwnerSchedule(ownerId);
  const releaseTab = await claimAcrossTabs(`calendar:${ownerId}`);
  try {
    if (!releaseTab) return { success: false, error: "另一個分頁正在排他的日程，等它排完就好" };
    let calls = 0;
    const first = await generateScheduleDates(ownerId, weekStart, dates, { useOutline: !!onlyDate || options.useOutline === true, today });
    calls += first.calls;
    if (first.items.length === 0) return { success: false, error: first.error ?? "日曆生成結果為空，或格式無法解析。", calls };
    let items = first.items;
    let missing = first.incomplete;
    if (missing.length > 0 && !onlyDate && !isPageClosing()) {
      const second = await generateScheduleDates(ownerId, weekStart, missing, { useOutline: true, today });
      calls += second.calls;
      items = [...items.filter(item => !second.items.some(next => next.date === item.date)), ...second.items];
      missing = second.items.length > 0 ? second.incomplete : missing;
    }
    return { success: true, items, calls, ...(missing.length > 0 && !onlyDate ? { missingDates: missing } : {}) };
  } finally {
    releaseTab?.();
    endOwnerSchedule(ownerId);
  }
}

/** 把模型寫的日程存進這幾天；沒寫到的日子保留原本的條目。 */
export function saveScheduleText(ownerId: string, weekStart: string, dates: readonly string[], rawText: string, cut: boolean): { items: CalendarScheduleItem[]; incomplete: string[] } {
  const items = dropFalsePromises(parseScheduleLines(rawText, dates), loadUserPlanContext(ownerId));
  if (items.length === 0) return { items: [], incomplete: [...dates] };
  const incomplete = findIncompleteScheduleDates(rawText, items, dates, cut);
  const done = dates.filter(date => items.some(item => item.date === date));
  cloneWeekPlanWithManualEdits("character", ownerId, weekStart, items, done);
  // 只寫到一半的那天先留著，但不算排細，之後會再補
  markScheduleDaysRefined(ownerId, dates.length === 1 ? done : done.filter(date => !incomplete.includes(date)));
  saveScheduleThreads(ownerId, done[done.length - 1], parseThreadLines(stripCodeFences(rawText)));
  return { items, incomplete };
}

/** 呼叫一次模型排這幾天並存起來；失敗或沒排到的日子保留原本的條目。 */
async function generateScheduleDates(
  ownerId: string,
  weekStart: string,
  dates: readonly string[],
  opts: { useOutline: boolean; today: string },
): Promise<{ items: CalendarScheduleItem[]; incomplete: string[]; calls: number; error?: string }> {
  const ownerType = "character" as const;
  let calls = 0;
  try {
    // 這幾天舊的 AI 條目不進提示詞，否則會被模型原樣照抄。存檔不動：等新的排好才換掉，
    // 這段時間聊天、此刻、狀態照樣看得到原本的日程，中途失敗或關掉 App 也不會弄丟
    const oldItems = (loadCalendarWeekPlan(ownerType, ownerId, weekStart)?.items ?? []).filter(item => item.source !== "manual" && dates.includes(item.date));
    const resolved = await resolveCalendarAssemblerInput(ownerType, ownerId, weekStart, true, dates);
    const routineObj = loadCharRoutine(ownerId);
    const anchorDate = dates[0];
    const userName = resolveUserIdentity(ownerId, "calendar")?.name?.trim();
    const planContext = loadUserPlanContext(ownerId);
    const continuity: CalendarContinuity = {
      userName,
      canMeet: planContext.canMeet,
      recentLines: [],
      threads: loadScheduleThreads(ownerId, anchorDate).map(t => `${t.text}（${t.date} 起）`),
      routine: routineObj ? `${describeRoutine(routineObj)}（規律程度：${REGULARITY_LABEL[routineObj.regularity]}）` : "",
      lateFact: "",
      goals: [buildGoalsScheduleLine(ownerId, resolved.ownerName), buildWalletScheduleLine(ownerId, resolved.ownerName)].filter(Boolean).join("\n"),
      related: buildRelatedScheduleLines(ownerId, weekStart, dates, userName),
    };
    // 前三天的日程：讓這幾天接得上
    const lines: string[] = [];
    for (let back = 3; back >= 1; back -= 1) {
      const prevDate = parseIsoDate(anchorDate);
      prevDate.setDate(prevDate.getDate() - back);
      const prev = formatIsoDate(prevDate);
      const dayItems = (loadCalendarWeekPlan(ownerType, ownerId, getWeekStartIso(prevDate))?.items ?? [])
        .filter(item => item.date === prev)
        .sort((a, b) => a.startTime.localeCompare(b.startTime));
      for (const item of dayItems) {
        const title = item.title.replace(/^[\[【][^\]】]*[\]】]\s*/, "").slice(0, 24);
        lines.push(`${prev} ${item.startTime} ${title}${isUnagreedUserPlan(item, planContext) ? USER_PLAN_TAG : ""}${item.location ? ` @${item.location.slice(0, 12)}` : ""}`);
      }
    }
    continuity.recentLines = lines.slice(-24);
    if (continuity.recentLines.some(line => line.includes(USER_PLAN_TAG))) continuity.recentLines.push(USER_PLAN_NOTE);
    if (routineObj && anchorDate === opts.today) {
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
    const sortedOld = [...oldItems].sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
    if (opts.useOutline) {
      continuity.outline = sortedOld.slice(0, 14 * dates.length).map(item => `${dates.length > 1 ? `${item.date} ` : ""}${formatCalendarScheduleItemForPrompt(item, planContext)}`);
    } else {
      // 重排本週：今天已經過完的時段不要改寫，聊天可能提過
      const wall = ownerToday(ownerId);
      const nowMinute = wall.getHours() * 60 + wall.getMinutes();
      continuity.pastToday = sortedOld
        .filter(item => item.date === opts.today && timeToMinutes(item.endTime) <= nowMinute)
        .map(item => formatCalendarScheduleItemForPrompt(item, planContext));
    }

    const messages: LLMMessage[] = [
      ...resolved.llmMessages,
      { role: "user", content: buildCalendarTriggerInstruction(resolved.ownerName, dates, continuity), _debugMeta: { marker: "calendar_trigger" } },
    ];
    calls += 1;
    // 整週要寫很久：寫到一半 App 被關掉，已經寫好的那幾天下次開啟照樣存
    const journal = beginGenerationJournal("calendar", ownerId, JSON.stringify({ weekStart, dates }));
    try {
      const { text: rawText, cut } = await requestScheduleText(resolved, messages, dates.length > 1, journal.append);
      return { ...saveScheduleText(ownerId, weekStart, dates, rawText, cut), calls };
    } finally {
      journal.end();
    }
  } catch (error) {
    const err = error as ChatEngineError | Error;
    return { items: [], incomplete: [...dates], calls, error: explainProviderError(err) ?? (err?.message || "生成日曆失敗") };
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
  const remaining = remainingWeekDates(weekStart, formatIsoDate(ownerToday(ownerId)));
  const triggerInstruction = buildCalendarTriggerInstruction(resolved.ownerName, remaining.length > 0 ? remaining : getWeekDates(weekStart), {
    recentLines: [], threads: [], routine: "", lateFact: "", userName: resolveUserIdentity(ownerId, "calendar")?.name?.trim(), canMeet: loadUserPlanContext(ownerId).canMeet,
  });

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
