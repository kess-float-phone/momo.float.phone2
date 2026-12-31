// lib/rested-topics.ts — 她說過不要再提的事，和他最近一直重複講的事：這次先不提。
// 只做字串比對，不打 API。她說過的記在本機（隨備份走），新的一天、換成通話或主動訊息都還有效，直到她自己再提起。
import { clipText } from "./clip-text";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { ChatMessage } from "./chat-storage";
import { BODY_NUMBERS_RULE, PLAIN_TALK_RULE } from "./plain-talk";
import { repeatedShortWords } from "./short-repeats";
import { SHORT_TALK_RULE } from "./writing-habits";

export const RESTED_TOPICS_KEY = "float_rested_topics_v1";
registerKvMigration(RESTED_TOPICS_KEY);
/** 她不想聽的事有變：約好晚點才傳的訊息要重新準備 */
export const RESTED_TOPICS_CHANGED_EVENT = "rested-topics-changed";

export type RestedTopic = { word: string; said: string; at: string };
type Line = Pick<ChatMessage, "role" | "content" | "createdAt" | "isRetracted" | "retractedUnseen" | "mediaType" | "responseBatchId" | "senderCharacterId"> & { mediaData?: { label?: string } };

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

const STOP = /(?:可不可以|可以|能不能|拜託|請)?(?:不要|別|不准|不許|不用|禁止|不想)((?:再|又|一直|老是|總是|每次|每句|都|整天|每天|天天|常常|一天到晚|動不動就?|跟我|給我|聽你)*)(提醒我?|叫我|催我|(?:說|提|講|聊|\u5538|扯)(?:到|起)?)/;
/** 「我沒說不要再提」：在否認說過，不是叫他停 */
const DENIES = /(?:沒有?|不是|從來沒|哪有)(?:在)?(?:說|叫|要|講|讓)?(?:你|過)?(?:你)?$/;
const NUDGE = /^(?:提醒|叫我|催我)/;
const EDGE = /^(?:那個|這個|什麼|關於|有關|你的|我們的|了)+|(?:的事情|這件事|那件事|的事|這種話|這些|那些|可以嗎|好不好|好嗎|行嗎|了|啦|啊|嗎|喔|哦|欸|吧|嘛|呢|的)+$/g;
const NOT_A_TOPIC = /^(?:話|謊|謊話|髒話|廢話|出去|出來|不|沒|人|我|你|妳|他|她|它|這|那|別的|太多|下去|不行|不用|不要|沒事|對不起|抱歉|謝謝|晚安)?$/;
const tidy = (text: string) => { let out = text.trim(), last = ""; while (out !== last) { last = out; out = out.replace(EDGE, "").trim(); } return out; };

/** 「你怎麼一直提…」：抱怨。他真的反覆提過才算（見 askedToStop），語氣是開心、好奇的不算 */
const NAGGED = /(?:怎麼|幹嘛|幹麻|為什麼|為何)(?:又|還|都)?(?:一直|老是|總是|每次都?|每天都?|天天|整天|一天到晚)(?:在|都|跟我)*(?:提|講|聊|扯)(?:到|起)?(?!醒)/;
const FOND = /哈|喜歡|可愛|期待|開心|好奇|想聽|多說|再說一點|繼續/;
const NAG_TIMES = 3;

/** 她這句是不是叫他別再說某件事；回那件事的詞。recent：他最近說過的話，用來分辨「別說你不行」這種 */
export function askedToStop(text: string, recent: string[]): string | null {
  for (const clause of text.split(/[，,。.！!？?\n；;～~]+/)) {
    const nag = NAGGED.exec(clause);
    if (nag && !FOND.test(text)) {
      const word = tidy(clause.slice(nag.index + nag[0].length));
      // 「一直提我…」多半是在說她自己；沒真的反覆提過的也不算
      if (word.length >= 2 && word.length <= 12 && !NOT_A_TOPIC.test(word) && !/[我你妳]/.test(word) && recent.filter(line => line.includes(word)).length >= NAG_TIMES) return word;
    }
    const m = STOP.exec(clause);
    if (!m || DENIES.test(clause.slice(0, m.index).trim())) continue;
    const strong = m[1] !== "" || /^提(?!醒)/.test(m[2]);
    const after = tidy(clause.slice(m.index + m[0].length)), before = tidy(clause.slice(0, m.index));
    const word = [after, before].find(item => item.length <= 12 && !NOT_A_TOPIC.test(item));
    const mentioned = (item: string) => recent.some(line => line.includes(item));
    if (word && (strong || mentioned(word))) return word;
    // 「不要再說了」沒說是哪件事：用他最近一直重複的那件
    if (!word && m[1] !== "" && !NUDGE.test(m[2])) return repeatedWords(recent.slice(-6).map(line => [line]), 3)[0] ?? null;
  }
  return null;
}

/** 抱怨、引用、反問：提到了，但不是想聊 */
const COMPLAINT = /(?:又|還|一直|老是|總是|怎麼|幹嘛|幹麻|為什麼|為何|不是|剛剛?|都)[^，,。！？!?\n]{0,8}(?:說|提|講|聊|扯|\u5538)|不想|不要|別再|夠了|很煩|好煩|煩死|煩不煩|受不了|聽膩|膩了|閉嘴|說過(?:了|嗎|吧)/;
/** 她自己開口要聊：問它、講它的安排或感受、叫他說 */
const WANTS = /(?:可以|想|來|我們|跟我|陪我|繼續|再)[^，,。！？!?\n]{0,6}(?:說|講|談|聊|問|看|弄|辦|準備|開始)|什麼時候|幾點|哪天|哪裡|怎麼(?:辦|弄|準備)|準備|期待|好想|我(?:決定|喜歡|覺得|記得|夢到|剛剛?想)|告訴我|幫我/;
/** 她這句是不是真的又想聊那件事了；只是提到、拿來抱怨或反問都不算 */
export function reopensTopic(full: string, word: string): boolean {
  // 「不想聊工作，想聊搬家」：不想聊的那半句說的是別件事，不算在這件頭上
  const text = full.split(/(?<=[，,。.！!？?\n；;～~])/).filter(part => part.includes(word) || !STOP.test(part)).join("");
  if (!text.includes(word)) return false;
  const quoted = new RegExp(`[「『“"']${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text);
  return !quoted && !COMPLAINT.test(text) && text.split(/(?<=[，,。.！!？?\n；;～~])/).some(part => {
    const want = WANTS.exec(part);
    // 「工作先放著，想聊旅行」：想聊的那半句自己說了是哪件事，就不是這件
    return !!want && (part.includes(word) || [...part.replace(want[0], "").replace(/[聊說談講問]/g, "")].filter(char => /[\u4e00-\u9fff]/.test(char) && !PLAIN.has(char)).length < 2);
  });
}

/** 看過這段聊天之後，她還不想聽的有哪些（會順手存起來；她自己再提起就拿掉） */
export function updateRestedTopics(characterIds: string[], history: readonly Line[]): RestedTopic[] {
  const all = readAll();
  const saved = characterIds.flatMap(id => all[id] ?? []);
  const next = restedAfter(saved, history);
  if (JSON.stringify(next) !== JSON.stringify([...new Map(saved.map(item => [item.word, item])).values()])) {
    for (const id of characterIds) { if (next.length) all[id] = next; else delete all[id]; }
    kvSet(RESTED_TOPICS_KEY, JSON.stringify(all));
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") window.dispatchEvent?.(new CustomEvent(RESTED_TOPICS_CHANGED_EVENT, { detail: { characterIds } }));
  }
  return next;
}

/** 同上，只算、不存：朋友圈也會看聊天，但不改清單 */
export const peekRestedTopics = (characterId: string, history: readonly Line[], hers: readonly string[] = []): RestedTopic[] =>
  restedAfter(readAll()[characterId] ?? [], history).filter(item => !hers.some(text => bringsUp(text, item.word)));

function restedAfter(saved: readonly RestedTopic[], history: readonly Line[]): RestedTopic[] {
  const topics = new Map(saved.map(item => [item.word, item]));
  const said: string[] = [];
  const later = (a: string, b: string) => Date.parse(a) > Date.parse(b);
  for (const line of history) {
    // 他沒看到就收回的那句：照它記下的也拿掉
    if (line.role === "user" && line.isRetracted && line.retractedUnseen) {
      for (const [key, item] of topics) if (item.at === line.createdAt) topics.delete(key);
      continue;
    }
    if (speechOf(line, "assistant")) { said.push(spokenText(line.content)); if (said.length > 20) said.shift(); continue; }
    if (!speechOf(line, "user")) continue;
    const text = spokenText(line.content);
    const word = askedToStop(text, said);
    if (word) {
      const old = topics.get(word);
      if (!old || later(line.createdAt, old.at)) topics.set(word, { word, said: clipText(text.replace(/\s+/g, " ").trim(), 40), at: line.createdAt });
    }
    for (const [key, item] of topics) if (key !== word && later(line.createdAt, item.at) && reopensTopic(text, key)) topics.delete(key);
  }
  return [...topics.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-KEEP);
}

// ── 他自己一直重複 ─────────────────────────────

/** 到處都會出現的字：頭尾是這些字的不算特別的詞 */
const PLAIN = new Set("的了是不我你妳您他她它們在有就都也還又再很太更最要會能可以想說講看來去到過給跟和與或但而且因為所如果那這哪什麼怎誰幾多少嗎呢吧啊啦喔哦欸誒唷嘛呀一二兩三四五個些點下上裡外面出好對沒別得地著把被讓叫做等先後今明昨天早晚午時候現在剛才已經自己知道覺真然只像樣次句話件事情回應該吃睡喝走坐站開關快慢大小多少嗯哈嘿");
/** 兩個字的常用詞：重複再多次也很平常 */
export const COMMON_WORDS = new Set("遊戲 一起 晚安 早安 衣服 問題 感覺 其他 旁邊 附近 路上 學校 醫院 醫生 老師 同學 同事 家人 媽媽 爸爸 小時 分鐘 星期 禮拜 消息 計畫 約定 提醒 處理 安排 行程 陪伴 照顧 溫柔 關係 生活 學習 讀書 考試 聊天 傳訊 視訊 語音 房子 車子 飯店 餐廳 水杯 牛奶 蛋糕 甜點 襪子 毛毯 棉被 枕頭 燈光 空氣 太陽 月亮 雨傘 圍巾 睡覺 吃飯 休息 工作 公司 回家 手機 電話 訊息 照片 朋友 開心 難過 喜歡 生氣 擔心 身體 東西 時間 地方 聲音 眼睛 窗戶 外套 咖啡 房間 門口 認真 記得 希望 辛苦 舒服 寶貝 乖乖 慢慢 笑死 抱抱 親愛 老婆 老公 週末 天氣 音樂 電影 早餐 午餐 晚餐 消夜 宵夜 洗澡 頭髮 肩膀 溫度 心情 習慣 突然 直接 繼續 結束 準備 決定 告訴 放心 相信 懷疑 確定 隨便 簡單 重要 可愛 漂亮 故意 委屈 害怕 緊張 安靜 陪著 等著".split(" "));

/** 裡面夾著這些字的是一整句話切出來的，不是一件事的名字 */
const CLAUSE_CHAR = /[我你妳您他她它們就能也都還又再把被讓給了在不要會到著過]/;
let segmenter: { segment: (text: string) => Iterable<{ index: number; segment: string }> } | null | undefined;
/** 每個詞從哪裡開始、到哪裡結束；瀏覽器不會斷詞就回 null，照舊 */
function wordEdges(text: string): Set<number> | null {
  if (segmenter === undefined) {
    try { segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("zh-Hant", { granularity: "word" }) : null; } catch { segmenter = null; }
  }
  if (!segmenter) return null;
  const edges = new Set<number>([0, text.length]);
  for (const part of segmenter.segment(text)) edges.add(part.index);
  return edges;
}

export const isPlainChar = (char: string): boolean => PLAIN.has(char);

/** 每一輪他說的話裡，在至少 min 輪都出現、又不是常用詞的詞（長的優先） */
export function repeatedWords(turns: string[][], min = 3, skip: string[] = []): string[] {
  const seen = new Map<string, { turns: Set<number>; alone: number; total: number }>();
  turns.forEach((lines, turn) => {
    for (const line of lines) for (const segment of line.match(/[\u4e00-\u9fff]+/g) ?? []) {
      const edges = wordEdges(segment);
      for (let size = 2; size <= 6; size += 1) for (let i = 0; i + size <= segment.length; i += 1) {
        const word = segment.slice(i, i + size);
        if (PLAIN.has(word[0]) || PLAIN.has(word[size - 1]) || COMMON_WORDS.has(word)) continue;
        // 從詞的中間切開、或整句切出來的半句：拿去叫他禁止提，只會讓他亂迴避
        if ((edges && !(edges.has(i) && edges.has(i + size))) || CLAUSE_CHAR.test(word)) continue;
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

// ── 誰在哪一輪說了什麼 ─────────────────────────────

type SaidLine = { role: string; content?: string; mediaType?: string; mediaData?: { label?: string }; senderCharacterId?: string; responseBatchId?: string; isRetracted?: boolean; createdAt?: string };
/** 一則裡真的說出口的字，語音條看語音的字；照片、卡片回空 */
export function saidIn(m: SaidLine): string {
  if (m.isRetracted) return "";
  const text = m.mediaType === "audio" ? m.mediaData?.label : !m.mediaType || m.mediaType === "text" || m.mediaType === "quote" ? m.content : "";
  return typeof text === "string" ? spokenText(text).trim() : "";
}

/** 他最近幾輪說的（舊到新），同一輪的幾則放一起；她最近幾輪說的；At：每一輪是什麼時候；live：最後是她在說話 */
export function bothSides(history: readonly SaidLine[], speaker?: string): { his: string[][]; hers: string[][]; hisAt: number[]; hersAt: number[]; live: boolean } {
  const his: string[][] = [], hers: string[][] = [], hisAt: number[] = [], hersAt: number[] = [];
  let batch: string | undefined, last = "";
  for (const m of history.slice(-80)) {
    const text = saidIn(m), at = Date.parse(m.createdAt ?? "");
    if (m.role === "user") {
      if (last !== "user") { hers.push([]); hersAt.push(at); }
      last = "user"; hersAt[hersAt.length - 1] = at;
      if (text) hers[hers.length - 1].push(text);
    } else if (m.role === "assistant" && text && (!speaker || m.senderCharacterId === speaker)) {
      if (last !== "assistant" || (m.responseBatchId && m.responseBatchId !== batch)) { his.push([]); hisAt.push(at); }
      last = "assistant"; batch = m.responseBatchId;
      his[his.length - 1].push(text);
    } else if (m.role === "assistant" && last === "user") last = "other"; // 群聊別人接話：她的下一句是新的一輪
  }
  return { his, hers, hisAt, hersAt, live: last === "user" };
}

// ── 她的狀態：每次換個字講，還是同一件事 ─────────────────────────────
// 這些說法只拿來認，不是禁用詞。

type HerState = {
  name: string;
  talk: RegExp;
  /** 她在說自己正是這樣 */
  own: RegExp;
  /** 她也一直在聊（約吃飯、忙什麼）：是在聊這件事，不是他在重複；光提到不算問起 */
  shared?: true;
  /** 不會聊一聊就好 */
  lasts?: true;
};
const HER_STATES: readonly HerState[] = [
  { name: "剛醒、賴床", talk: /剛醒|睡醒|賴床|起床|下床|床上爬|爬起來|被窩|[再還]賴|賴下去|[還續]躺|躺著/, own: /剛醒|睡醒|剛起(?:床|來)|躺(?:著|在)|賴(?:著|在|床)|不想起|起不來/ },
  { name: "累、想睡", talk: /(?<!連)累(?!積|計)|睏|想睡|睡(?:一下|吧|覺|一會)|先睡|休息|補眠|撐不住|沒力|哈欠/, own: /(?<!連)累(?!積|計)|睏|想睡|[要去]睡|沒睡|沒力|撐不住|晚安/ },
  { name: "吃飯", talk: /餓|吃飯|吃.{0,2}東西|吃了沒|吃過|沒吃|吃什麼|吃飽|[早午晚]餐|宵夜|肚子(?!.{0,2}[痛不])|外送|開飯|筷子|上桌/, own: /餓|沒吃|[想要先去來]吃|一起吃|吃.{1,5}(?:好不好|嗎|吧|呢)|吃什麼/, shared: true },
  { name: "在忙", talk: /(?<!幫)忙(?!人)|加班|開會|趕(?:工|稿|報告|作業)/, own: /(?<!幫)忙(?!人)|加班|開會|趕(?:工|稿|報告|作業)/, shared: true },
  { name: "不舒服", talk: /不舒服|發燒|退燒|生病|感冒|咳|吃藥|看醫生|[頭肚胃喉嚨腰背牙子].{0,3}[痛暈]|生理期|經期|好(?:一)?點(?:了)?沒/, own: /不舒服|發燒|生病|感冒|咳|[痛暈]|生理期|經期/, lasts: true },
];
const STATE_TURNS = 5, STATE_TIMES = 3, STATE_SPAN = 2 * 3_600_000, FRESH = 20 * 60_000, STALE_UNTIL = 3 * 3_600_000;
const ASKS = /[？?]|嗎|什麼|怎麼|幾點|哪|多久|要不要|好不好|有沒有/;
const clausesOf = (text: string) => text.match(/[^，,。.！!？?\n；;～~]+[？?]?/g) ?? [];
/** 她說自己是這樣，說的是他就不算 */
const saysOwn = (lines: readonly string[], state: HerState) => lines.some(line => clausesOf(line).some(part => state.own.test(part) && !/[你妳他她]/.test(part)));
/** 她自己又說到、或問起 */
const opens = (lines: readonly string[], state: HerState) => saysOwn(lines, state) || lines.some(line => clausesOf(line).some(part => state.talk.test(part) && (!state.shared || ASKS.test(part))));

/** 這個說法講的就是那件事：同一件事重複已經提醒過，不再講一次 */
export const isStateTalk = (word: string, states: ReadonlyArray<{ talk: RegExp }> = HER_STATES): boolean => states.some(state => state.talk.test(word));

/** 他最近 5 輪有 3 輪講到她的同一種狀態；她這一輪自己說到或問起、兩個人本來就在聊的不算 */
export function repeatedStates(history: readonly SaidLine[], { speaker, now }: { speaker?: string; now?: number } = {}): Array<{ name: string; talk: RegExp; lasts?: true }> {
  const { his, hers, hisAt, live } = bothSides(history, speaker);
  const end = now ?? hisAt.at(-1) ?? 0;
  const turns = his.map((lines, i) => ({ lines, at: hisAt[i] })).slice(-STATE_TURNS).filter(turn => !(end - turn.at > STATE_SPAN));
  if (turns.length < STATE_TIMES) return [];
  return HER_STATES.filter(state => turns.filter(turn => state.talk.test(turn.lines.join("\n"))).length >= STATE_TIMES
    && !(live && opens(hers.at(-1)!, state))
    && !(state.shared && hers.slice(-STATE_TURNS).filter(lines => opens(lines, state)).length >= 2));
}

/** 她說過、之後一直在聊、超過 20 分鐘沒再提的狀態：不能當成她現在還這樣。中間離開過就不猜 */
export function staleStates(history: readonly SaidLine[], now: number): Array<{ name: string; minutes: number }> {
  const { hers, hersAt } = bothSides(history);
  const times = history.slice(-80).filter(m => m.role === "user" || m.role === "assistant").map(m => Date.parse(m.createdAt ?? "")).filter(Number.isFinite);
  return HER_STATES.flatMap(state => {
    if (state.lasts || !hers.some(lines => saysOwn(lines, state))) return [];
    const at = hersAt[hers.map(lines => opens(lines, state)).lastIndexOf(true)], age = now - at;
    if (!(age > FRESH) || age > STALE_UNTIL) return [];
    const since = [...times.filter(time => time >= at), now];
    return since.some((time, i) => i > 0 && time - since[i - 1] > FRESH) ? [] : [{ name: state.name, minutes: Math.floor(age / 60_000) }];
  });
}

const ago = (minutes: number) => minutes < 60 ? `${minutes} 分鐘` : `${Math.floor(minutes / 60)} 小時${minutes % 60 ? ` ${minutes % 60} 分鐘` : ""}`;
/** who：群聊寫是誰 */
export const repeatedStateLines = (states: ReadonlyArray<{ name: string; lasts?: true }>, userName: string, who = "你"): string[] => states.length
  ? [`${who}最近幾輪一直講到${states.map(state => state.name).join("，也一直講到")}，換個字講也是同一件事：這次先接${userName}剛說的重點，禁止又繞回去；${userName}問起、自己說到，或有新的變化才再提${states.some(state => state.lasts) ? "，過一陣子再關心一次可以" : ""}。`] : [];
export const staleStateLines = (states: ReadonlyArray<{ name: string; minutes: number }>, userName: string): string[] =>
  states.map(state => `${userName}說${state.name}是 ${ago(state.minutes)}前的事，之後沒再提：禁止當成${userName}現在還這樣，禁止再照這個催${userName}、笑${userName}。`);

const RECENT_TURNS = 8;
function hisTurns(history: readonly Line[], speaker?: string): { turns: string[][]; talking: string } {
  const turns: string[][] = [];
  let batch: string | undefined, open = false;
  const hers: string[] = [];
  for (const line of history.slice(-160)) {
    if (speechOf(line, "user")) { open = false; hers.push(spokenText(line.content)); continue; }
    if (!speechOf(line, "assistant") || (speaker && line.senderCharacterId !== speaker)) continue;
    if (!open || (line.responseBatchId && line.responseBatchId !== batch)) turns.push([]);
    open = true; batch = line.responseBatchId;
    turns.at(-1)!.push(saidIn(line));
  }
  return { turns: turns.slice(-RECENT_TURNS), talking: hers.slice(-6).join("\n") };
}

/** 他最近一直掛在嘴上的詞：不是不能講那件事，是別再用同一個詞。她最近也在說的不算 */
export function tiredWords(history: readonly Line[], skip: string[], speaker?: string): string[] {
  const { turns, talking } = hisTurns(history, speaker);
  return repeatedShortWords(turns.map(lines => lines.join("\n")), word => COMMON_WORDS.has(word) || talking.includes(word) || skip.some(item => item && (item.includes(word) || word.includes(item))), { window: RECENT_TURNS, limit: 2 });
}
export const tiredWordLine = (words: string[], who = "你"): string[] => words.length ? [`${words.map(word => `「${word}」`).join("、")}${who}最近用過好幾次，這次換別的說法。`] : [];

/** 他最近幾輪一直帶到的事；她自己最近也在聊的不算 */
export function overusedTopics(history: readonly Line[], skip: string[], speaker?: string): string[] {
  const { turns: recent, talking } = hisTurns(history, speaker);
  // 一般的事講到第三輪才算；期待的事第二輪就算
  const eager = repeatedWords(recent.map(lines => lines.filter(line => LOOKING_FORWARD.test(line))), 2, skip);
  return [...new Set([...eager, ...repeatedWords(recent, 3, skip)])].slice(0, 4).filter(word => !talking.includes(word));
}

// ── 放進提示詞的那幾句 ─────────────────────────────

export const KNOWN_PLANS_RULE = "約好的事、期待的事，知道就好：對方問起、時間快到，或話題剛好講到才說。禁止每次開口都帶到，禁止當成每段話的結尾。同一次回覆裡，同一件事最多一則提到，禁止拆成好幾則反覆講。";

/** 叫他別提的這件事本身也不准講。一份請求只放一次；群聊寫成「他」，不寫是誰說的 */
const REST_SILENCE = (userName: string) => `禁止提到${userName}叫你不要提、你答應不提、你在忍著不說，也禁止用「不說了」的方式又講一次；說出口的話、內心、日記、備忘錄、信、劇情旁白都算。`;
export const GROUP_REST_SILENCE = "寫了「禁止再提」的事，也禁止提到有人叫他不要提、他答應不提、他在忍著不說，禁止用「不說了」的方式又講一次；說出口的話、內心、旁白都算。";

/** who：多角色時寫是誰；呼叫端在最後補一次 GROUP_REST_SILENCE */
export function restedTopicLines(rested: RestedTopic[], overused: string[], userName: string, who = ""): string[] {
  // 群聊每個人都讀得到：不寫她是怎麼說的，只寫誰禁止提什麼
  const lines = rested.map(item => who ? `${who}：禁止再提「${item.word}」，禁止換個說法、換個相關的詞講同一件事；直到${userName}自己再提起。`
    : `${userName}說過不想再聽到「${item.word}」：立刻停，禁止再提「${item.word}」，禁止換個說法、換個相關的詞講同一件事，也禁止嘴上答應不說、接著又繼續；直到${userName}自己再提起。`);
  if (rested.length && !who) lines.push(REST_SILENCE(userName));
  const extra = overused.filter(word => !rested.some(item => item.word.includes(word) || word.includes(item.word)));
  if (extra.length) lines.push(`${extra.map(word => `「${word}」`).join("、")}${who || "你"}最近已經講過好幾次了，這次禁止再提，也禁止換個說法或相關的詞帶到；${userName}自己說起才接。`);
  return lines;
}

// ── 聊天以外的 App：只讀存著的，不更新 ─────────────────────────────

/** 她在這個 App 裡自己寫到那件事（不是又在叫他別提） */
export const bringsUp = (text: string, word: string): boolean => text.split(/[，,。.！!？?\n；;～~]+/)
  .some(part => part.includes(word) && !STOP.test(part) && !NAGGED.test(part) && !/不想|不要|別再|夠了|煩|受不了|膩|閉嘴/.test(part));

/** 她在這個 App 當下寫的（hers）自己提到的，這次不算；存著的不動 */
export function restedTopicsOf(characterId: string, hers: readonly string[] = []): RestedTopic[] {
  const saved = readAll()[characterId];
  return (Array.isArray(saved) ? saved : []).filter(item => item?.word && !hers.some(text => bringsUp(text, item.word)));
}

/** 放進提示詞的整段；沒有就是空字串。給一串角色是同一份請求裡有好幾個人：寫明是誰 */
export function restedBlock(who: string | ReadonlyArray<{ id: string; name: string }>, userName: string, hers: readonly string[] = []): string {
  const lines = typeof who === "string" ? restedTopicLines(restedTopicsOf(who, hers), [], userName)
    : who.flatMap(item => restedTopicLines(restedTopicsOf(item.id, hers), [], userName, item.name));
  if (typeof who !== "string" && lines.length) lines.push(GROUP_REST_SILENCE);
  return lines.length ? `### 先不要提的事\n${lines.map(line => `- ${line}`).join("\n")}` : "";
}

/** 自己組提示詞的 App：接在「感情不是買賣」後面，沒有清單就跟原本一樣 */
/** 角色自己開口、又不走聊天的地方（脆、陪伴、邀約、專注）：多帶一份短的說話規則 */
export const shortTalkAndRested = (...args: Parameters<typeof restedBlock>): string => [`${PLAIN_TALK_RULE}\n${BODY_NUMBERS_RULE}`, SHORT_TALK_RULE, restedBlock(...args)].filter(Boolean).join("\n\n");
export const plainTalkAndRested = (...args: Parameters<typeof restedBlock>): string => [PLAIN_TALK_RULE, restedBlock(...args)].filter(Boolean).join("\n\n");
