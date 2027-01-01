// lib/plan-cooldown.ts — 約好的事、期待的事：他今天主動提過一次、她沒接著聊，就先不再主動帶。
// 同一條便利貼、約定、目標裡寫到的詞算同一件事（猜燈謎、划船、竹筏），提了一個就整件冷卻。
// 只做字串比對，不打 API；記在本機，私聊、群聊、通話、主動訊息、線下共用。她問起或自己說到時照常回答。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { ChatMessage } from "./chat-storage";
import { zonedDay } from "./letter-post";
import { COMMON_WORDS, isPlainChar, speechOf, spokenText } from "./rested-topics";

export const PLAN_COOLDOWN_KEY = "float_plan_cooldown_v1";
registerKvMigration(PLAN_COOLDOWN_KEY);

type Line = Pick<ChatMessage, "role" | "content" | "createdAt" | "isRetracted" | "mediaType" | "responseBatchId" | "senderCharacterId">;
type Mention = { words: string[]; day: string; loose?: boolean };
/** loose：便利貼上特地記的 */
export type Plan = { text: string; loose?: boolean };
export type CoolingPlan = { words: string[]; shown: string[]; text: string };

/** 熬夜聊到半夜還算同一天 */
const LATE_MS = 5 * 3_600_000;
/** 同一則訊息會被問很多次（微信雲端按時段重算幾百次），換算時區很慢：算過的記著 */
const days = new Map<string, string>();
const logicalDay = (at: number, timeZone: string) => {
  const key = `${at}|${timeZone}`, known = days.get(key);
  if (known !== undefined) return known;
  if (days.size >= 1000) days.clear();
  const day = zonedDay(new Date(at - LATE_MS), timeZone);
  days.set(key, day);
  return day;
};

/** 一條約定裡的關鍵詞：把到處都有的字當成分隔，剩下的就是專門講這件事的詞 */
export function planWords(text: string, skip: string[] = []): string[] {
  const words = new Set<string>();
  const keep = (word: string) => { if (word.length >= 2 && !COMMON_WORDS.has(word) && !skip.some(item => item && (item.includes(word) || word.includes(item)))) words.add(word); };
  // 附在後面的日期說明、分類標籤、名字不算內容（名字先拿掉，才不會跟旁邊的字黏成一個詞）
  const names = skip.filter(item => item && item.length <= 6);
  const body = names.reduce((left, name) => left.split(name).join(" "), text).replace(/（[^（）]*(?:記的|說的「|後來取消了|以前的說法|後來說)[^（）]*）/g, " ").replace(/\[[^\]\n]{1,12}\]/g, " ");
  // 三個字裡已經包著常用詞的（用語音陪）只是句子片段，不是一件事
  const filler = (word: string) => word.length === 3 && [word.slice(0, 2), word.slice(1)].some(part => COMMON_WORDS.has(part));
  let run = "";
  const flush = () => {
    if (run.length >= 2 && run.length <= 8) {
      if (!filler(run)) keep(run);
      // 四個字以上多半是兩個詞連在一起
      if (run.length >= 4) for (let i = 0; i + 2 <= run.length; i += 2) keep(run.slice(i, i + 2));
    }
    run = "";
  };
  for (const char of body) {
    if (/[\u4e00-\u9fff]/.test(char) && !isPlainChar(char) && !"週月日號點分天年".includes(char)) run += char;
    else flush();
  }
  flush();
  return [...words];
}
const hits = (text: string, words: string[]) => words.filter(word => text.includes(word));
/** 說的是不是這件事。loose：便利貼上特地記的，講到一個詞就算；記憶裡的句子長，要三個字以上的詞、或兩個詞才算 */
export const aboutPlan = (text: string, words: string[], loose: boolean): boolean => {
  const found = hits(text, words);
  return loose ? found.length > 0 : found.some(word => word.length >= 3) || found.length >= 2;
};

function readAll(): Record<string, Mention[]> {
  try {
    const saved: unknown = JSON.parse(kvGet(PLAN_COOLDOWN_KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, Mention[]> : {};
  } catch { return {}; }
}

/** 想起的長期記憶裡，分類是約定、還沒過期的那幾條（前面「今天（12/28）」是記下的日子，不是約好的日子，拿掉） */
export const promisedPlans = (memories: string): Plan[] => (memories.match(/^ *- \[約定\].*$/gm) ?? [])
  .filter(line => !line.includes("已經過了"))
  .map(line => ({ text: line.replace(/^ *- \[約定\] *(?:[^（）\s]*(?: [^（）]{1,6})?（[\d/]+） *)?/, "") }));

/** 今天就是那一天：時間到了，可以自然提起 */
function dueToday(text: string, today: string): boolean {
  const month = Number(today.slice(5, 7)), date = Number(today.slice(8, 10));
  // 有寫年份的，年份也要對
  return [...text.matchAll(new RegExp(`(?:(\\d{4}) *[/年] *)?(?<!\\d)0?${month}(?:/|月 ?)0?${date}(?!\\d| ?記的)`, "g"))].some(match => !match[1] || match[1] === today.slice(0, 4)) || text.includes("就是今天");
}

/** 這次先不主動提的那幾件。plans：他知道的約定、便利貼、目標，一條一件 */
export function coolingPlans(input: { characterId: string; plans: Plan[]; history: readonly Line[]; now: number; timeZone: string; skip: string[]; /** 線下正在演的可以連著寫 */ offline?: boolean; /** 群聊只看這個人說的 */ speaker?: string }): CoolingPlan[] {
  const { characterId, history, now, timeZone, skip, offline, speaker } = input;
  const today = zonedDay(new Date(now), timeZone), day = logicalDay(now, timeZone);
  const plans = input.plans.map(({ text, loose }) => ({ text, loose: loose === true, words: planWords(text, skip), due: dueToday(text, today) })).filter(plan => plan.words.length > 0);
  const all = readAll();
  const saved = (all[characterId] ?? []).filter(item => item.day === day);
  const mentions = [...saved];
  const hers: string[] = [];
  const recentHis: string[] = [];
  for (const line of history.slice(-160)) {
    if (speechOf(line, "user")) { hers.push(spokenText(line.content)); continue; }
    if (!speechOf(line, "assistant") || (speaker && line.senderCharacterId !== speaker)) continue;
    const text = spokenText(line.content);
    recentHis.push(text);
    if (logicalDay(Date.parse(line.createdAt), timeZone) !== day) continue;
    const asked = hers.slice(-3).join("\n");
    for (const plan of plans) {
      // 她剛講到才接的不算他主動帶
      if (!aboutPlan(text, plan.words, plan.loose) || hits(asked, plan.words).length) continue;
      // 記憶裡的句子只留真的講到的那幾個詞，其他字不拿來當同一件事
      const words = plan.loose ? plan.words : hits(text, plan.words);
      if (!mentions.some(item => hits(item.words.join("|"), words).length)) mentions.push({ words, day, ...(plan.loose ? { loose: true } : {}) });
    }
  }
  if (JSON.stringify(mentions) !== JSON.stringify(all[characterId] ?? [])) {
    if (mentions.length) all[characterId] = mentions.slice(-12); else delete all[characterId];
    kvSet(PLAN_COOLDOWN_KEY, JSON.stringify(all));
  }
  const talking = hers.slice(-6).join("\n");
  const scene = offline ? recentHis.slice(-4).join("\n") : "";
  return mentions.flatMap(item => {
    const same = plans.filter(plan => aboutPlan(item.words.join("|"), plan.words, plan.loose));
    const words = [...new Set([...item.words, ...same.flatMap(plan => plan.loose ? plan.words : [])])];
    if (same.some(plan => plan.due) || hits(talking, words).length || (scene && hits(scene, words).length)) return [];
    const shown = words.filter(word => !words.some(other => other !== word && other.includes(word))).slice(0, 6);
    return [{ words, shown, text: same.map(plan => plan.text).join("；") }];
  });
}

export function coolingLines(plans: CoolingPlan[], userName: string, who = ""): string[] {
  return plans.map(plan => `${who ? `${who}：` : ""}${plan.shown.map(word => `「${word}」`).join("、")}${plan.shown.length > 1 ? "說的是同一件事" : "這件事"}，${who ? "" : "你"}今天已經主動提過了。這次禁止再主動帶到，內心也禁止繞回去，換相關的詞講也算；${userName}問起或自己說到時照常回答。${!who && plan.text ? `（你知道的：${plan.text}）` : ""}`);
}
