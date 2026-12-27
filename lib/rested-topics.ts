// lib/rested-topics.ts — 她說過不要再提的事，和他最近一直重複講的事：這次先不提。
// 只做字串比對，不打 API。她說過的記在本機（隨備份走），新的一天、換成通話或主動訊息都還有效，直到她自己再提起。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { ChatMessage } from "./chat-storage";

export const RESTED_TOPICS_KEY = "float_rested_topics_v1";
registerKvMigration(RESTED_TOPICS_KEY);
/** 她不想聽的事有變：約好晚點才傳的訊息要重新準備 */
export const RESTED_TOPICS_CHANGED_EVENT = "rested-topics-changed";

export type RestedTopic = { word: string; said: string; at: string };
type Line = Pick<ChatMessage, "role" | "content" | "createdAt" | "isRetracted" | "mediaType" | "responseBatchId" | "senderCharacterId">;

const KEEP = 12;
function readAll(): Record<string, RestedTopic[]> {
  try {
    const saved: unknown = JSON.parse(kvGet(RESTED_TOPICS_KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, RestedTopic[]> : {};
  } catch { return {}; }
}

export const speechOf = (line: Pick<Line, "role" | "content" | "isRetracted" | "mediaType">, role: "user" | "assistant") => line.role === role && !line.isRetracted && line.mediaType !== "tool_call" && line.mediaType !== "tool_notice" && typeof line.content === "string" && line.content.trim() !== "" && !/^\s*\[我/.test(line.content);
/** 內心、狀態這些標籤裡的字不算說出口 */
export const spokenText = (text: string) => text.replace(/\[(內心|狀態列)\][\s\S]*?\[\/\1\]/g, "").replace(/<[^>]+>/g, "").replace(/\[[^\]\n]{1,40}\]/g, "");

// ── 她說不要再提 ─────────────────────────────

const STOP = /(?:可不可以|可以|能不能|拜託|請)?(?:不要|別|不准|不許|不用|禁止|不想)((?:再|又|一直|老是|總是|每次|每句|都|整天|一天到晚|動不動就?|跟我|給我|聽你)*)(說|提|講|聊|\u5538|扯)(?:到|起)?/;
const EDGE = /^(?:那個|這個|什麼|關於|有關|你的|我們的|了)+|(?:的事情|這件事|那件事|的事|這種話|這些|那些|可以嗎|好不好|好嗎|行嗎|了|啦|啊|嗎|喔|哦|欸|吧|嘛|呢|的)+$/g;
const NOT_A_TOPIC = /^(?:話|謊|謊話|髒話|廢話|出去|出來|不|沒|人|我|你|妳|他|她|它|這|那|別的|太多|下去|不行|不用|不要|沒事|對不起|抱歉|謝謝|晚安)?$/;
const tidy = (text: string) => { let out = text.trim(), last = ""; while (out !== last) { last = out; out = out.replace(EDGE, "").trim(); } return out; };

/** 她這句是不是叫他別再說某件事；回那件事的詞。recent：他最近說過的話，用來分辨「別說你不行」這種 */
export function askedToStop(text: string, recent: string[]): string | null {
  for (const clause of text.split(/[，,。.！!？?\n；;～~]+/)) {
    const m = STOP.exec(clause);
    if (!m) continue;
    const strong = m[1] !== "" || m[2] === "提";
    const after = tidy(clause.slice(m.index + m[0].length)), before = tidy(clause.slice(0, m.index));
    const word = [after, before].find(item => item.length <= 12 && !NOT_A_TOPIC.test(item));
    const mentioned = (item: string) => recent.some(line => line.includes(item));
    if (word && (strong || mentioned(word))) return word;
    // 「不要再說了」沒說是哪件事：用他最近一直重複的那件
    if (!word && m[1] !== "") return repeatedWords(recent.slice(-6).map(line => [line]), 3)[0] ?? null;
  }
  return null;
}

/** 看過這段聊天之後，她還不想聽的有哪些（會順手存起來；她自己再提起就拿掉） */
export function updateRestedTopics(characterIds: string[], history: readonly Line[]): RestedTopic[] {
  const all = readAll();
  const saved = characterIds.flatMap(id => all[id] ?? []);
  const topics = new Map(saved.map(item => [item.word, item]));
  const said: string[] = [];
  for (const line of history) {
    if (speechOf(line, "assistant")) { said.push(spokenText(line.content)); if (said.length > 20) said.shift(); continue; }
    if (!speechOf(line, "user")) continue;
    const text = spokenText(line.content);
    const word = askedToStop(text, said);
    if (word) {
      const old = topics.get(word);
      if (!old || line.createdAt > old.at) topics.set(word, { word, said: text.replace(/\s+/g, " ").trim().slice(0, 40), at: line.createdAt });
      continue;
    }
    for (const [key, item] of topics) if (line.createdAt > item.at && text.includes(key)) topics.delete(key);
  }
  const next = [...topics.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-KEEP);
  if (JSON.stringify(next) !== JSON.stringify([...new Map(saved.map(item => [item.word, item])).values()])) {
    for (const id of characterIds) { if (next.length) all[id] = next; else delete all[id]; }
    kvSet(RESTED_TOPICS_KEY, JSON.stringify(all));
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") window.dispatchEvent?.(new CustomEvent(RESTED_TOPICS_CHANGED_EVENT, { detail: { characterIds } }));
  }
  return next;
}

// ── 他自己一直重複 ─────────────────────────────

/** 到處都會出現的字：頭尾是這些字的不算特別的詞 */
const PLAIN = new Set("的了是不我你妳您他她它們在有就都也還又再很太更最要會能可以想說講看來去到過給跟和與或但而且因為所如果那這哪什麼怎誰幾多少嗎呢吧啊啦喔哦欸誒唷嘛呀一二兩三四五個些點下上裡外面出好對沒別得地著把被讓叫做等先後今明昨天早晚午時候現在剛才已經自己知道覺真然只像樣次句話件事情回應該吃睡喝走坐站開關快慢大小多少嗯哈嘿");
/** 兩個字的常用詞：重複再多次也很平常 */
export const COMMON_WORDS = new Set("遊戲 一起 晚安 早安 衣服 問題 感覺 其他 旁邊 附近 路上 學校 醫院 醫生 老師 同學 同事 家人 媽媽 爸爸 小時 分鐘 星期 禮拜 消息 計畫 約定 提醒 處理 安排 行程 陪伴 照顧 溫柔 關係 生活 學習 讀書 考試 聊天 傳訊 視訊 語音 房子 車子 飯店 餐廳 水杯 牛奶 蛋糕 甜點 襪子 毛毯 棉被 枕頭 燈光 空氣 太陽 月亮 雨傘 圍巾 睡覺 吃飯 休息 工作 公司 回家 手機 電話 訊息 照片 朋友 開心 難過 喜歡 生氣 擔心 身體 東西 時間 地方 聲音 眼睛 窗戶 外套 咖啡 房間 門口 認真 記得 希望 辛苦 舒服 寶貝 乖乖 慢慢 笑死 抱抱 親愛 老婆 老公 週末 天氣 音樂 電影 早餐 午餐 晚餐 消夜 宵夜 洗澡 頭髮 肩膀 溫度 心情 習慣 突然 直接 繼續 結束 準備 決定 告訴 放心 相信 懷疑 確定 隨便 簡單 重要 可愛 漂亮 故意 委屈 害怕 緊張 安靜 陪著 等著".split(" "));

export const isPlainChar = (char: string): boolean => PLAIN.has(char);

/** 每一輪他說的話裡，在至少 min 輪都出現、又不是常用詞的詞（長的優先） */
export function repeatedWords(turns: string[][], min = 3, skip: string[] = []): string[] {
  const seen = new Map<string, { turns: Set<number>; alone: number; total: number }>();
  turns.forEach((lines, turn) => {
    for (const line of lines) for (const segment of line.match(/[\u4e00-\u9fff]+/g) ?? []) {
      for (let size = 2; size <= 6; size += 1) for (let i = 0; i + size <= segment.length; i += 1) {
        const word = segment.slice(i, i + size);
        if (PLAIN.has(word[0]) || PLAIN.has(word[size - 1]) || COMMON_WORDS.has(word)) continue;
        const hit = seen.get(word) ?? { turns: new Set<number>(), alone: 0, total: 0 };
        hit.turns.add(turn); hit.total += 1;
        // 前後都是標點：多半是在叫人（綽號、稱呼），不是一件事
        if (size === segment.length) hit.alone += 1;
        seen.set(word, hit);
      }
    }
  });
  const picked: string[] = [];
  const found = [...seen].filter(([word, hit]) => hit.turns.size >= (word.length === 2 ? min + 1 : min) && hit.alone / hit.total < 0.5
    && !skip.some(item => item && (item.includes(word) || word.includes(item))))
    .sort((a, b) => b[0].length - a[0].length || b[1].turns.size - a[1].turns.size);
  for (const [word] of found) if (!picked.some(item => item.includes(word) || word.includes(item))) picked.push(word);
  return picked.slice(0, 3);
}

/** 說的是還沒到的事：約好的、等著的、倒數的 */
const LOOKING_FORWARD = /等(?:著|妳|你|到)|到時|那天|約好|說好|準備好|期待|倒數|還有.{1,4}天|明天|後天|\d+ ?號/;
/** 最近幾輪的內心都繞著同一件事 */
export function repeatedInnerTopics(history: ReadonlyArray<Pick<ChatMessage, "role" | "innerMonologue" | "responseBatchId">>, skip: string[]): string[] {
  const inner = history.filter(line => line.role === "assistant" && line.innerMonologue?.trim()).slice(-5).map(line => [line.innerMonologue!]);
  return repeatedWords(inner, 3, skip);
}

const RECENT_TURNS = 8;
/** 他最近幾輪一直帶到的事；她自己最近也在聊的不算 */
export function overusedTopics(history: readonly Line[], skip: string[], speaker?: string): string[] {
  const turns: string[][] = [];
  let batch: string | undefined, open = false;
  const hers: string[] = [];
  for (const line of history.slice(-160)) {
    if (speechOf(line, "user")) { open = false; hers.push(spokenText(line.content)); continue; }
    if (!speechOf(line, "assistant") || (speaker && line.senderCharacterId !== speaker)) continue;
    if (!open || (line.responseBatchId && line.responseBatchId !== batch)) turns.push([]);
    open = true; batch = line.responseBatchId;
    turns.at(-1)!.push(spokenText(line.content));
  }
  const talking = hers.slice(-6).join("\n");
  const recent = turns.slice(-RECENT_TURNS);
  // 一般的事講到第三輪才算；期待的事第二輪就算
  const eager = repeatedWords(recent.map(lines => lines.filter(line => LOOKING_FORWARD.test(line))), 2, skip);
  return [...new Set([...eager, ...repeatedWords(recent, 3, skip)])].slice(0, 4).filter(word => !talking.includes(word));
}

// ── 放進提示詞的那幾句 ─────────────────────────────

export const KNOWN_PLANS_RULE = "約好的事、期待的事，知道就好：對方問起、時間快到，或話題剛好講到才說。禁止每次開口都帶到，禁止當成每段話的結尾。同一次回覆裡，同一件事最多一則提到，禁止拆成好幾則反覆講。";

export function restedTopicLines(rested: RestedTopic[], overused: string[], userName: string, who = ""): string[] {
  // 群聊每個人都讀得到：不寫她是怎麼說的，只寫誰禁止提什麼
  const lines = rested.map(item => who ? `${who}：禁止再提「${item.word}」，禁止換個說法、換個相關的詞講同一件事；直到${userName}自己再提起。`
    : `${userName}說過「${item.said}」：立刻停，禁止再提「${item.word}」，禁止換個說法、換個相關的詞講同一件事，也禁止嘴上答應不說、接著又繼續；直到${userName}自己再提起。`);
  const extra = overused.filter(word => !rested.some(item => item.word.includes(word) || word.includes(item.word)));
  if (extra.length) lines.push(`${extra.map(word => `「${word}」`).join("、")}${who || "你"}最近已經講過好幾次了，這次禁止再提，也禁止換個說法或相關的詞帶到；${userName}自己說起才接。`);
  return lines;
}
