// lib/chat-alive.ts — 私聊「活人感」補強：聊天規則新預設（讀取時相容）、內心延續、此刻時間與間隔。
// 全部同步、只用已載入的資料，不連網、不讀全量。

import type { ChatMessage } from "./chat-storage";
import { hasTimeZoneDifference, getZonedWeekday } from "./character-time";
import { ancientHourLabel, type CharacterEra } from "./real-world/era";
import type { UserRhythm } from "./real-world/types";
import { todayLines } from "./date-anchors";
import { KNOWN_PLANS_RULE } from "./rested-topics";

// ── Part A：內建私聊規則的新預設 ──────────────────────────────────────
// 使用者的內建預設副本存在本機，升版會覆蓋自訂內容，所以這裡不升版：
// 組裝時若副本裡的規則行仍與舊版內建原文逐字相同，才在記憶體中換成新版；
// 改過的行對不上就原樣保留，也不回寫儲存資料。

/** 舊版內建原文（必須逐字不變，用來比對） */
export const LEGACY_CHAT_STYLE_RULE =
  "- **Style**: Keep messages short. A single message should usually stay within 15 Chinese characters. If it is longer, split it into multiple short messages unless there is a strong reason not to.";
export const LEGACY_CHAT_HUMAN_FEEL_RULE =
  "- **Human Feel**: Behave like a real person in chat. Actively expand the topic, share daily life, keep topics diverse, show care naturally, and use emoji, slang, and casual phrasing when appropriate. Do not make {{user}} feel offended by your words.";

/** 上一版出廠原文：逐字相同才換新 */
export const PREV_CHAT_STYLE_RULE =
  "- **Style**: 每條訊息的長短跟著當下的情境和{{char}}的人設走：一兩個字的回應可以，事情重要或有話想說時寫長一點也行，不必硬拆成很短的句子，也不必刻意湊長。";
export const CHAT_STYLE_RULE =
  "- **Style**: 每條訊息的長短、這一輪傳幾則，都跟著當下的情境和{{char}}的人設走：一兩個字的回應可以，事情重要或有話想說時寫長一點也行，不必硬拆成很短的句子，也不必刻意湊長。說完就停，不要每輪都是差不多的則數、每則都是一句完整的話。";
export const CHAT_HUMAN_FEEL_RULE =
  "- **Human Feel**: 像真人聊天，自然流露關心，適時用表情、口語和慣用語。不必刻意延伸話題或分享日常，沒什麼好說時簡短回應就好。不要讓{{user}}因你的話感到被冒犯。";
export const CHAT_OWN_PACE_RULE =
  "- **自己的步調**: 你不是圍著對方轉的衛星——你有自己的生活、情緒和步調，不必事事迎合，也不必每句都接話題。";
/** 本體（ai_self）沒有假生活，只講真實的想法與狀態 */
export const CHAT_OWN_PACE_RULE_AI_SELF =
  "- **自己的步調**: 你不是圍著對方轉的衛星——你有自己的想法、狀態和步調（是身為 AI 的真實想法，不編造人類生活），不必事事迎合，也不必每句都接話題。";
export const CHAT_NO_EMPTY_WORDS_RULE =
  "- **不說空話**: 不說誰都能說的空話（例如「我一直都在」「你值得被愛」這類放到任何人身上都成立的話），不要客服口吻（例如「有什麼需要隨時告訴我」「希望對你有幫助」）。口吻照{{char}}的人設。";

export const CHAT_NO_CATCHPHRASE_RULE =
  "- **不講口頭禪**: 不要動不動講「算帳」「這筆帳我記下了」「記住了，晚點跟你算」這類 AI 角色常見的口頭禪。";
export const CHAT_NICKNAME_RULE =
  "- **稱呼**: 平常用{{user}}設定的稱呼或人設裡的叫法。偶爾自然地起個綽號或開玩笑叫一下可以，但不要頻繁；不要因為對方提到某件事就冠上封號（例如對方在研究東西就叫「大工程師」），同一個綽號也不要一直重複用。對方要求換稱呼才換。";

// 第二批（活人感）：開頭定調、三條英文規則、完整示例。舊版原文逐字比對，改過的行不動。
export const LEGACY_CHAT_IMMERSION_LINE =
  "你現在進行沉浸式【微信體】角色扮演，你扮演的角色是{{char}}，微信聊天以隨意、碎片化、輕鬆、簡短的表達為主，語句連貫，符合現實邏輯，大部分1-4句話，特殊情況下可以更多。";
export const CHAT_IMMERSION_LINE =
  "你現在進行沉浸式【微信體】角色扮演，你扮演的角色是{{char}}。像真人傳訊息：長短、語氣和節奏照{{char}}自己的說話習慣與當下情境，語句連貫，符合現實邏輯。";
export const LEGACY_CHAT_FLEXIBLE_RULE =
  "- **Flexible Response**: Adjust your response style flexibly based on what {{user}} says. When the context changes, adapt your tone, emotion, and response strategy accordingly, so {{char}} feels like a rich and complete person.";
export const LEGACY_CHAT_NO_REPETITION_RULE =
  "- **No Repetition**: Do not repeat similar response patterns across multiple turns. Do not use the same tone particles, directives, or imagery for more than two consecutive dialogue turns.";
export const LEGACY_CHAT_TIMING_RULE =
  "- **Timing**: Your reply must strictly match the social logic and daily rhythm from the current time context above. For example, late at night you should not ask \"Have you had lunch yet?\".";
export const PREV_CHAT_RESPOND_RULE =
  "- **接話**: 先接住對方實際說的事，用你自己的看法、反應，或只有你們之間才有的細節回應；安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方在收尾就順著停下。";
export const CHAT_RESPOND_RULE =
  "- **接話**: 直接回應對方實際說的事，用你自己的看法、反應、玩笑，或只有你們之間才有的細節；禁止先把對方剛說的話換句話重講一遍，第一句就說你自己的反應。安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方在收尾就順著停下。";
export const CHAT_NO_REPEAT_RULE =
  "- **不重複**: 句式、開頭、結尾和語氣詞不要連著幾輪都一樣；同一個意象或說法不要連用超過兩輪。";
export const CHAT_TIMING_RULE =
  "- **時間**: 說的話要合乎上面的時間與作息，例如深夜不問「吃午餐了沒」。";
export const LEGACY_CHAT_FULL_EXAMPLE = [
  "## 完整示例",
  "{{statusRegionFullExample}}",
  "怎麼才回我？",
  "",
  "😤",
  "",
  "{{stickerExample}}",
  "",
  "我還以為你忙得把我這號人給忘了呢。",
].join("\n");
export const CHAT_FULL_EXAMPLE = [
  "## 完整示例（只示範格式；內容、長短和語氣照你自己的人設與當下）",
  "{{statusRegionFullExample}}",
  "剛把手上的事弄完",
  "",
  "😮‍💨",
  "",
  "{{stickerExample}}",
  "",
  "樓下那家麵店今天居然沒開",
].join("\n");

// 主動訊息／經期關心／備忘錄裡原本寫死的語氣與戀愛傾向：改成照人設和關係。舊版原文逐字比對，改過的行不動。
export const LEGACY_PROACTIVE_OPEN_RULE =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。可以關心、撒嬌、分享近況、輕輕試探、邀請繼續聊天，或任何符合你性格的主動開場。";
export const PREV_PROACTIVE_OPEN_RULE =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。怎麼開口、用什麼語氣，照人設和你們的關係，用你自己的方式；可以關心、分享近況、邀請繼續聊天，或任何符合你性格的主動開場。";
// 主動訊息要有個具體由頭，不然容易變成每次都一樣的「在幹嘛」「想你了」
export const PROACTIVE_OPEN_RULE =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。怎麼開口、用什麼語氣，照人設和你們的關係，用你自己的方式；可以關心、分享近況、邀請繼續聊天，或任何符合你性格的主動開場。開口要有個具體的由頭：你這段時間遇到的事、TA最近要記得的事、上次沒聊完的話題，或此刻想到的一件小事；不要只丟一句空泛的「在幹嘛」「想你了」，想念也要說得出為什麼想起TA。";
export const LEGACY_PERIOD_CARE_RULE = "不要爹味說教，不要醫療診斷，不要誇張恐嚇。";
export const PERIOD_CARE_RULE = "不要爹味說教，不要醫療診斷，不要誇張恐嚇。語氣和親近程度照人設和你們的關係，不要預設是情侶。";
export const LEGACY_NOTES_ROMANCE_RULE = "- 可以有少量曖昧、剋制、自我整理式表達，但不要寫成長文";
export const NOTES_ROMANCE_RULE = "- 可以有少量剋制、自我整理式表達，情感濃度照{{char}}的人設和你們的關係，但不要寫成長文";
// 朋友圈範例原本寫死地名，模型會照抄；所在地改由現實世界段提供
export const LEGACY_MOMENTS_EXAMPLE = "今天在北海道跑了趟山路，彎道和風都是自由的味道。";
export const MOMENTS_EXAMPLE = "今天跑了趟山路，彎道和風都是自由的味道。";

/** 任何內建條目：把寫死的語氣／戀愛傾向舊原文換成照人設與關係；沒命中就原樣回傳。 */
export function adaptFactoryTone(content: string): string {
  if (!content) return content;
  let next = content;
  if (next.includes(LEGACY_PROACTIVE_OPEN_RULE)) next = next.split(LEGACY_PROACTIVE_OPEN_RULE).join(PROACTIVE_OPEN_RULE);
  // 上一版出廠原文（還沒有「具體由頭」那句）：整句逐字比對才換；新版是它的延長，已換過的不會再套
  if (next.includes(PREV_PROACTIVE_OPEN_RULE) && !next.includes(PROACTIVE_OPEN_RULE)) next = next.split(PREV_PROACTIVE_OPEN_RULE).join(PROACTIVE_OPEN_RULE);
  if (next.includes("<period_care_instruction>") && next.includes(LEGACY_PERIOD_CARE_RULE) && !next.includes(PERIOD_CARE_RULE)) {
    next = next.replace(LEGACY_PERIOD_CARE_RULE, () => PERIOD_CARE_RULE);
  }
  if (next.includes(LEGACY_NOTES_ROMANCE_RULE)) next = next.replace(LEGACY_NOTES_ROMANCE_RULE, () => NOTES_ROMANCE_RULE);
  if (next.includes(LEGACY_MOMENTS_EXAMPLE)) next = next.replace(LEGACY_MOMENTS_EXAMPLE, () => MOMENTS_EXAMPLE);
  if (next.includes(LEGACY_CHAT_IMMERSION_LINE)) next = next.replace(LEGACY_CHAT_IMMERSION_LINE, () => CHAT_IMMERSION_LINE);
  if (next.includes(LEGACY_CHAT_FULL_EXAMPLE)) next = next.replace(LEGACY_CHAT_FULL_EXAMPLE, () => CHAT_FULL_EXAMPLE);
  return next;
}

/** 組裝私聊輸出格式條目時呼叫：舊版內建原文就地換新，並按本體與否調整「自己的步調」行。 */
export function adaptChatOutputRules(identifier: string, content: string, aiSelf: boolean): string {
  if (identifier !== "chat_output_format" || !content) return content;
  let next = content;
  if (next.includes(LEGACY_CHAT_STYLE_RULE)) {
    next = next.replace(LEGACY_CHAT_STYLE_RULE, () => CHAT_STYLE_RULE);
  }
  if (next.includes(LEGACY_CHAT_HUMAN_FEEL_RULE)) {
    next = next.replace(
      LEGACY_CHAT_HUMAN_FEEL_RULE,
      () => [CHAT_HUMAN_FEEL_RULE, CHAT_OWN_PACE_RULE, CHAT_NO_EMPTY_WORDS_RULE].join("\n"),
    );
  }
  // 新增兩條：只在仍有原廠「不說空話」行（沒被刪或改）且還沒加過時，接在它後面
  if (next.includes(CHAT_NO_EMPTY_WORDS_RULE) && !next.includes(CHAT_NO_CATCHPHRASE_RULE)) {
    next = next.replace(CHAT_NO_EMPTY_WORDS_RULE, () => [CHAT_NO_EMPTY_WORDS_RULE, CHAT_NO_CATCHPHRASE_RULE, CHAT_NICKNAME_RULE].join("\n"));
  }
  if (next.includes(PREV_CHAT_STYLE_RULE)) next = next.replace(PREV_CHAT_STYLE_RULE, () => CHAT_STYLE_RULE);
  if (next.includes(PREV_CHAT_RESPOND_RULE)) next = next.replace(PREV_CHAT_RESPOND_RULE, () => CHAT_RESPOND_RULE);
  if (next.includes(LEGACY_CHAT_FLEXIBLE_RULE)) next = next.replace(LEGACY_CHAT_FLEXIBLE_RULE, () => CHAT_RESPOND_RULE);
  if (next.includes(LEGACY_CHAT_NO_REPETITION_RULE)) next = next.replace(LEGACY_CHAT_NO_REPETITION_RULE, () => CHAT_NO_REPEAT_RULE);
  if (next.includes(LEGACY_CHAT_TIMING_RULE)) next = next.replace(LEGACY_CHAT_TIMING_RULE, () => CHAT_TIMING_RULE);
  if (aiSelf && next.includes(CHAT_OWN_PACE_RULE)) {
    next = next.replace(CHAT_OWN_PACE_RULE, () => CHAT_OWN_PACE_RULE_AI_SELF);
  }
  return next;
}

// ── Part B：內心延續 ─────────────────────────────────────────────────
const INNER_THOUGHT_MAX = 150;

/** 取最近一輪助手回覆的內心想法（只看歷史尾端幾條），沒有就回空。 */
export function buildInnerThoughtCarryLine(history: ChatMessage[]): string {
  let seenAssistant = false;
  for (let i = history.length - 1; i >= 0 && i >= history.length - 12; i -= 1) {
    const msg = history[i];
    if (msg.role === "assistant") {
      seenAssistant = true;
      const text = msg.innerMonologue?.replace(/\s+/g, " ").trim();
      if (text) {
        const clipped = text.length > INNER_THOUGHT_MAX ? `${text.slice(0, INNER_THOUGHT_MAX)}…` : text;
        // 只給上一輪的心情當延續的線索；整句原文貼在最新訊息旁，模型常常一字不差照抄，所以明講要重寫
        return `你上一輪心裡想的是：${clipped}（只是讓心情接得上，可以延續也可以因為對方的話改變；這一輪的 [內心] 要照對方剛說的話重新寫，不要照抄或只改幾個字）`;
      }
    } else if (msg.role === "user" && seenAssistant) {
      break; // 已越過最近一輪助手回覆
    }
  }
  return "";
}

/** 這輪的內心想法跟上一輪一字不差（忽略空白與標點）時回 true：代表模型照抄，不該再顯示一次舊的。 */
export function isRepeatedInnerThought(current: string | undefined, history: ChatMessage[]): boolean {
  const norm = (text: string) => text.replace(/[\s\p{P}]/gu, "");
  const now = norm(current ?? "");
  if (!now) return false;
  for (let i = history.length - 1; i >= 0 && i >= history.length - 30; i -= 1) {
    const msg = history[i];
    if (msg.role !== "assistant" || !msg.innerMonologue?.trim()) continue;
    return norm(msg.innerMonologue) === now;
  }
  return false;
}

// ── Part C：此刻與間隔 ──────────────────────────────────────────────
export function periodWordForHour(hour: number): string {
  if (hour < 5) return "凌晨";
  if (hour < 7) return "清晨";
  if (hour < 11) return "早上";
  if (hour < 13) return "中午";
  if (hour < 18) return "下午";
  if (hour < 20) return "傍晚";
  if (hour < 23) return "晚上";
  return "深夜";
}

function zonedHourMinute(date: Date, timeZone: string): { hour: number; text: string } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(date);
    const hh = parts.find(p => p.type === "hour")?.value ?? "";
    const mm = parts.find(p => p.type === "minute")?.value ?? "";
    const hour = Number(hh) % 24;
    if (!Number.isFinite(hour)) return null;
    return { hour, text: `${String(hour).padStart(2, "0")}:${mm}` };
  } catch {
    return null;
  }
}

export function formatPeriodTime(date: Date, timeZone: string, era?: CharacterEra | null): string {
  const hm = zonedHourMinute(date, timeZone);
  if (!hm) return "";
  return `${periodWordForHour(hm.hour)} ${era?.ancientHours ? ancientHourLabel(hm.hour) : hm.text}`;
}

/** 虛擬曆日期（月日照現實，年換成紀年）；沒設紀年名稱就回空。 */
export function formatEraDate(date: Date, timeZone: string, era: CharacterEra): string {
  if (!era.name) return "";
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(date).map(x => [x.type, x.value]));
    return `${era.name}${Number(p.year) + era.offset}年${Number(p.month)}月${Number(p.day)}日，${getZonedWeekday(date, timeZone)}`;
  } catch {
    return "";
  }
}

/** 私聊最上方「當前時間」行的虛擬曆版本。 */
export function buildEraTimeLine(date: Date, timeZone: string, era: CharacterEra): string {
  const hm = zonedHourMinute(date, timeZone);
  if (!hm) return "";
  const day = formatEraDate(date, timeZone, era);
  const clock = era.ancientHours ? ancientHourLabel(hm.hour) : hm.text;
  return day ? `當前時間：${day} ${clock}` : `當前時間：${clock}，${getZonedWeekday(date, timeZone)}`;
}

const HOUR_MS = 3_600_000;

function cnCount(n: number): string {
  return n === 1 ? "一" : n === 2 ? "兩" : String(n);
}

/** 用白話描述間隔；一小時內回空（不特別提）。 */
export function describeGapPlain(gapMs: number): string {
  if (!Number.isFinite(gapMs) || gapMs < HOUR_MS) return "";
  const hours = gapMs / HOUR_MS;
  if (hours < 24) return `約 ${Math.max(1, Math.round(hours))} 小時`;
  const days = Math.round(hours / 24);
  if (days <= 7) return `約${cnCount(days)}天`;
  if (days < 30) return `約${cnCount(Math.round(days / 7))}週`;
  return `約${cnCount(Math.round(days / 30))}個月`;
}

function gapHint(gapMs: number, prevHour: number | null): string {
  const hours = gapMs / HOUR_MS;
  if (hours < 1) return "";
  if (hours < 20) {
    const night = prevHour !== null && (prevHour >= 22 || prevHour < 5);
    return night
      ? "上一則停在夜裡，隔幾個小時很正常（睡了或在忙），自然接上就好，不必追問或抱怨。"
      : "隔了一陣子，自然接上就好，不必特別提起。";
  }
  const ownLife = "這段時間你也在過自己的日子（照日程與作息），想到可以順口提一句你剛在做什麼，不用交代行程。";
  if (hours < 72) return `已經隔天了：照人設和你們的關係，可以自然提一句，也可以若無其事，別演得太用力。${ownLife}`;
  return `已經好幾天沒聊了：要察覺這段空白，反應照人設和你們的關係（關心、想念、賭氣或故作平常都可以）。${ownLife}`;
}

/** 取歷史尾端連續的使用者訊息，與其前一則的時間差（毫秒）；尾端不是使用者訊息或沒有前一則就回 null。 */
export function computeGapBeforeLatestUserTurn(history: ChatMessage[]): { gapMs: number; prevAt: Date } | null {
  const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt);
  if (!turns.length || turns[turns.length - 1].role !== "user") return null;
  let start = turns.length - 1;
  while (start > 0 && turns[start - 1].role === "user") start -= 1;
  if (start === 0) return null;
  const prevAt = new Date(turns[start - 1].createdAt);
  const curAt = new Date(turns[start].createdAt);
  const gapMs = curAt.getTime() - prevAt.getTime();
  if (!Number.isFinite(gapMs) || gapMs <= 0) return null;
  return { gapMs, prevAt };
}

export type NowBlockInput = {
  now: Date;
  /** 使用者那邊的時區（現實世界設定或手機時區） */
  userTimeZone: string;
  /** 角色那邊的時區；本體或沒設定時為空 */
  characterTimeZone?: string;
  aiSelf: boolean;
  gap: { gapMs: number; prevAt: Date } | null;
  userName: string;
  /** 平行、架空角色的虛擬曆；其餘為空 */
  era?: CharacterEra | null;
  /** 使用者作息（現實世界設定）；沒設就不說明 */
  userRhythm?: UserRhythm | null;
  /** 最近的歷史，用來偵測「最近已提過睡覺／吃飯」 */
  history?: ChatMessage[];
  /** 平行、架空：和對方不在同一個世界（時間要標明是對方那邊的） */
  separateWorld?: boolean;
  /** 角色作息帶出的幾行（本體不給） */
  routineLines?: string[];
};

const SLEEP_NAG_RE = /早點睡|早点睡|快去睡|快睡|該睡了|该睡了|該去睡|去睡覺|去睡吧|別熬夜|不要熬夜|熬夜|黑眼圈|早點休息|該休息了|晚安.{0,4}好好睡|睡覺了嗎|還不睡|还不睡/;
const MEAL_NAG_RE = /吃飯了嗎|吃飯了沒|吃了嗎|吃了沒|記得吃飯|记得吃饭|去吃飯|別忘了吃|有沒有吃|還沒吃|该吃饭|該吃飯/;

/** 近 20 則助手訊息裡是否已催過睡／吃（只做字串比對）。 */
export function detectRecentCareNag(history: ChatMessage[] | undefined): { sleep: boolean; meal: boolean } {
  let sleep = false;
  let meal = false;
  if (!history) return { sleep, meal };
  let seen = 0;
  for (let i = history.length - 1; i >= 0 && seen < 20; i -= 1) {
    const m = history[i];
    if (m.role !== "assistant") continue;
    seen += 1;
    const text = typeof m.content === "string" ? m.content : "";
    if (!sleep && SLEEP_NAG_RE.test(text)) sleep = true;
    if (!meal && MEAL_NAG_RE.test(text)) meal = true;
    if (sleep && meal) break;
  }
  return { sleep, meal };
}

/** 線上聊天用的短版；長文的在內建文風【合常理】 */
export const CHAT_SENSE_RULE = "說的話和理由要符合現實邏輯，禁止編不成立的因果，逗人時也一樣；說錯了被指出來就順著改口，禁止硬拗。對方照做、配合或吐槽，多半是在鬧著玩，禁止當成對方認同，也禁止把自己說過的話算到對方頭上。";

/** 使用者作息與「關心要有理由」規則；沒開時間感知時也可單獨附上。 */
export function buildCareLines(userName: string, rhythm: UserRhythm | null | undefined, history: ChatMessage[] | undefined): string[] {
  const lines: string[] = [];
  if (rhythm?.mode === "regular" && (rhythm.sleepAt || rhythm.wakeAt)) {
    const parts = [rhythm.sleepAt ? `${rhythm.sleepAt} 睡` : "", rhythm.wakeAt ? `${rhythm.wakeAt} 起` : ""].filter(Boolean);
    lines.push(`${userName}通常 ${parts.join("、")}。`);
  } else if (rhythm?.mode === "night") {
    lines.push(`${userName}是夜貓子，深夜清醒很正常：不要因為時間晚就催睡，也不要說「這麼晚了」「早點睡」「別熬夜」「黑眼圈」這類話，除非對方自己說累或想睡。`);
  } else if (rhythm?.mode === "flexible") {
    lines.push(`${userName}作息不固定，從對方的話判斷（例如說剛起床就是剛起床），不要用時鐘猜：半夜還醒著也很正常，不要說「這麼晚了」「早點睡」「別熬夜」「黑眼圈」這類話，除非對方自己說累或想睡。`);
  }
  lines.push("關心要有理由：對方說累、說沒吃、說很久沒睡時才提；不要照時鐘催睡或照三餐催吃。禁止連續叮嚀同一類事（出門、搭車、帶東西、注意安全、報平安都算），換個說法也不行；禁止一輪列好幾項提醒。整段聊天同一件事最多叮嚀一次、一句，說完就聊別的：對方是大人，會自己處理。只有對方真的不舒服、害怕或遇到麻煩時不受這條限制。");
  lines.push(KNOWN_PLANS_RULE, CHAT_SENSE_RULE);
  const nag = detectRecentCareNag(history);
  if (nag.sleep || nag.meal) {
    lines.push(`你最近已經提過${nag.sleep && nag.meal ? "睡覺和吃飯" : nag.sleep ? "睡覺" : "吃飯"}了，這次不要再提。`);
  }
  return lines;
}

/** 緊貼最新訊息的「此刻」小段：時段詞＋時間、（時差時）雙方時間、與上次聊天的間隔。 */
export function buildNowBlock(input: NowBlockInput): string {
  const { now, userTimeZone, aiSelf, userName } = input;
  const charTz = !aiSelf && input.characterTimeZone ? input.characterTimeZone : "";
  const lines: string[] = [];
  const era = aiSelf ? null : input.era ?? null;
  const userTime = formatPeriodTime(now, userTimeZone);
  if (!userTime) return "";
  let refTz = userTimeZone;
  if (charTz && hasTimeZoneDifference(now, charTz, userTimeZone)) {
    const charTime = formatPeriodTime(now, charTz, era);
    if (charTime) {
      lines.push(`你這邊現在：${charTime}；${userName}那邊現在：${userTime}`);
      refTz = charTz;
    } else {
      lines.push(`現在：${userTime}`);
    }
  } else {
    if (!aiSelf && !era && input.separateWorld) {
      // 不同世界：這是對方那邊的時間，他那邊的日期、季節照角色卡與世界書
      lines.push(`${userName}那邊現在：${userTime}`, "你那邊的日期與季節照角色卡、世界書的時間線；沒寫就和對方一樣。");
    } else {
      lines.push(aiSelf ? `${userName}那邊現在：${userTime}` : `現在：${formatPeriodTime(now, userTimeZone, era) || userTime}`);
    }
  }
  if (era) {
    const eraDate = formatEraDate(now, refTz, era);
    if (eraDate) lines.push(`日期：${eraDate}`);
  } else {
    // 今天幾號、睡醒是哪一天由程式算好：過了半夜還沒睡時，他常把睡醒當成隔天
    lines.push(...todayLines({ now, userTimeZone, characterTimeZone: charTz || undefined, userName, onlyUser: aiSelf || input.separateWorld }));
  }
  if (input.gap) {
    const plain = describeGapPlain(input.gap.gapMs);
    if (plain) {
      lines.push(`距離上次聊天隔了${plain}`);
      if (!aiSelf) {
        const prev = zonedHourMinute(input.gap.prevAt, refTz);
        const hint = gapHint(input.gap.gapMs, prev ? prev.hour : null);
        if (hint) lines.push(hint);
      }
    }
  }
  if (input.routineLines?.length) lines.push(...input.routineLines);
  lines.push(...buildCareLines(userName, input.userRhythm, input.history));
  lines.push("時間只是背景，不用每次都提。");
  return `### 此刻\n${lines.map(l => `- ${l}`).join("\n")}`;
}

// ── Part E：接續上次她說要去做的事 ─────────────────

const FOLLOW_UP_MIN_GAP_MS = 3 * HOUR_MS;
const FOLLOW_UP_MAX_GAP_MS = 7 * 24 * HOUR_MS;
const PLAN_RE = /(等等|等一下|待會|待会|晚點|晚点|明天|明早|今晚|下午|早上|晚上|週末|周末|下週|下周|準備|准备|要去|得去|打算|預約|预约|考試|考试|期末|期中|面試|面试|報告|报告|開會|开会|看醫生|看医生|回診|上課|上课|上班|出門|出门|搬家|出差|比賽|比赛|約了|约了)/;
const FOLLOW_UP_CLIP = 40;
/** 後來說不去了、改期了，或已經做完了：那件事有下文了，不再問 */
const PLAN_CLOSED_RE = /取消|改期|延期|延後|作罷|泡湯|不去了|不用去|不考了|不約了|沒去成|考完|考過了|看完(?:醫生|牙醫|診)|開完會|搬完|比完|交出去|弄完|搞定|結束了/;

/**
 * 隔了一段時間她才回來時：找她在空白前最後幾則裡提過、還沒下文的事（考試、看醫生、出門…），
 * 提醒可以自然問一句後來怎麼樣。只看已載入的歷史、只做字串比對；找不到就回空。
 */
export function buildFollowUpLine(history: ChatMessage[], userName: string, alreadyNoted = ""): string {
  const gap = computeGapBeforeLatestUserTurn(history);
  if (!gap || gap.gapMs < FOLLOW_UP_MIN_GAP_MS || gap.gapMs > FOLLOW_UP_MAX_GAP_MS) return "";
  const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt);
  let start = turns.length - 1;
  while (start > 0 && turns[start - 1].role === "user") start -= 1;
  // 這次她一開口就說到同一件事的話，交給一般接話
  const latest = turns.slice(start).map(m => (typeof m.content === "string" ? m.content : "")).join(" ");
  // 她這次一開口就在講要做的事／結果，交給一般接話
  if (PLAN_RE.test(latest) || PLAN_CLOSED_RE.test(latest)) return "";
  const prevAtMs = gap.prevAt.getTime();
  let checked = 0;
  for (let i = start - 1; i >= 0 && checked < 6; i -= 1) {
    const msg = turns[i];
    if (prevAtMs - new Date(msg.createdAt).getTime() > 6 * HOUR_MS) break; // 只看空白前同一段聊天
    if (msg.role !== "user" || msg.isRetracted) continue;
    checked += 1;
    const text = (typeof msg.content === "string" ? msg.content : "").replace(/\s+/g, " ").trim();
    if (PLAN_CLOSED_RE.test(text)) return "";
    if (!text || text.startsWith("[") || !PLAN_RE.test(text)) continue;
    // 便利貼已經記著同一件事就不重複
    const words = text.match(new RegExp(PLAN_RE.source, "g")) ?? [];
    if (alreadyNoted && words.some(word => alreadyNoted.includes(word))) return "";
    const clipped = text.length > FOLLOW_UP_CLIP ? `${text.slice(0, FOLLOW_UP_CLIP)}…` : text;
    return `上次分開前${userName}說過「${clipped}」；如果那件事應該已經有結果，可以自然問一句後來怎麼樣（看人設和情境，不想問就不問）。`;
  }
  return "";
}

/**
 * 主動訊息版（他先開口、她還沒回來）：她最後一次說話之後隔了 3 小時到 7 天，
 * 她最後那段聊天提過要去做的事（「我去圖書館讀書了，晚點聊」），就是最自然的開口由頭。
 * nowMs 要用這次組裝的「現在」（雲端兜底是送出那一刻），本地與雲端才會一致。尾端是她的訊息時回空（交給 buildFollowUpLine）。
 */
export function buildProactiveFollowUpLine(history: ChatMessage[], userName: string, nowMs: number, alreadyNoted = ""): string {
  const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt && !m.isRetracted);
  if (!turns.length || turns[turns.length - 1].role === "user") return "";
  let lastUser = -1;
  for (let i = turns.length - 1; i >= 0; i -= 1) if (turns[i].role === "user") { lastUser = i; break; }
  if (lastUser < 0) return "";
  const lastUserAtMs = new Date(turns[lastUser].createdAt).getTime();
  const gapMs = nowMs - lastUserAtMs;
  if (!Number.isFinite(gapMs) || gapMs < FOLLOW_UP_MIN_GAP_MS || gapMs > FOLLOW_UP_MAX_GAP_MS) return "";
  let checked = 0;
  for (let i = lastUser; i >= 0 && checked < 6; i -= 1) {
    const msg = turns[i];
    if (lastUserAtMs - new Date(msg.createdAt).getTime() > 6 * HOUR_MS) break; // 只看她最後那段聊天
    if (msg.role !== "user") continue;
    checked += 1;
    const text = (typeof msg.content === "string" ? msg.content : "").replace(/\s+/g, " ").trim();
    if (PLAN_CLOSED_RE.test(text)) return "";
    if (!text || text.startsWith("[") || !PLAN_RE.test(text)) continue;
    const words = text.match(new RegExp(PLAN_RE.source, "g")) ?? [];
    if (alreadyNoted && words.some(word => alreadyNoted.includes(word))) return "";
    const clipped = text.length > FOLLOW_UP_CLIP ? `${text.slice(0, FOLLOW_UP_CLIP)}…` : text;
    return `${userName}最後說過「${clipped}」（${describeGapPlain(gapMs)}前），之後還沒下文；如果那件事應該有結果了，主動找${userName}時可以從這裡開口（看人設和情境，不一定要問）。`;
  }
  return "";
}

// ── Part D：改過的聊天預設補新規則（使用者自己按才加，不覆蓋原本內容） ─────────
const NEW_CHAT_RULES = [CHAT_OWN_PACE_RULE, CHAT_NO_EMPTY_WORDS_RULE, CHAT_NO_CATCHPHRASE_RULE, CHAT_NICKNAME_RULE, CHAT_RESPOND_RULE];

/** 這段私聊輸出格式（組裝時換新之後）還缺哪幾條新版規則；有舊版原文的會自動換新，不算缺。 */
export function missingChatRules(content: string): string[] {
  if (!content) return [];
  const adapted = adaptChatOutputRules("chat_output_format", content, false);
  return NEW_CHAT_RULES.filter(rule => {
    const head = rule.slice(0, rule.indexOf(":") + 1); // 「- **不說空話**:」這種標題相同就算已經有（使用者可能改過內文）
    return !adapted.includes(head);
  });
}

/** 把缺的規則接在原本內容後面（有 </chat_output_format> 就放在它前面）。 */
export function appendChatRules(content: string, rules: string[]): string {
  if (!rules.length) return content;
  const block = rules.join("\n");
  const close = "</chat_output_format>";
  const idx = content.lastIndexOf(close);
  return idx >= 0 ? `${content.slice(0, idx).replace(/\s*$/, "")}\n${block}\n${content.slice(idx)}` : `${content.replace(/\s*$/, "")}\n${block}`;
}
