// lib/chat-rhythm.ts — 私聊「此刻的節奏」：比較對方這一輪和前幾輪的長短、情緒與連發，
// 有明顯變化才給一小段提示（最多兩點）。只看已載入歷史的尾端，不連網、不呼叫模型。

import { HEAVY } from "./memory-quiet-turn";
import { bothSides, COMMON_WORDS, isPlainChar, isStateTalk } from "./rested-topics";
import { wordStarts } from "./short-repeats";

type RhythmMessage = { role: string; content?: string; mediaType?: string };

type TurnStat = { length: number; energy: number; bubbles: number };

const EARLIER_TURNS = 8;
const SCAN_LIMIT = 80;
const MIN_EARLIER = 2;

// 驚嘆、波浪、連續問號、笑聲（哈哈）、拉長的字（啊啊啊）、emoji 各算一次
const ENERGY_RE = /[!！]+|[~～]+|[?？]{2,}|(哈|呵|嘿|嘻)\1+|([^哈呵嘿嘻\s.。…,，、])\2{2,}|\p{Extended_Pictographic}/gu;

function measure(messages: RhythmMessage[]): TurnStat {
  let length = 0;
  let energy = 0;
  for (const m of messages) {
    const text = typeof m.content === "string" ? m.content.trim() : "";
    if (m.mediaType === "sticker" || /^\[表情包[:：]/.test(text)) {
      energy += 1;
      continue;
    }
    length += text.replace(/\s+/g, "").length;
    energy += text.match(ENERGY_RE)?.length ?? 0;
  }
  return { length, energy: Math.min(energy, 6), bubbles: messages.length };
}

/** 把歷史尾端切成「這一輪」（結尾連續的使用者訊息）與前幾輪使用者訊息；最新一則不是使用者就回 null。 */
export function splitUserTurns(history: RhythmMessage[]): { current: RhythmMessage[]; earlier: RhythmMessage[][] } | null {
  const turns: RhythmMessage[][] = [];
  let currentTurn: RhythmMessage[] | null = null;
  let lastRole = "";
  for (let i = history.length - 1, seen = 0; i >= 0 && seen < SCAN_LIMIT; i -= 1, seen += 1) {
    const m = history[i];
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.role === "assistant") {
      if (!lastRole) return null; // 最新一則是助手：這輪不是對方剛說完
      lastRole = "assistant";
      currentTurn = null;
      continue;
    }
    if (!currentTurn) {
      if (turns.length > EARLIER_TURNS) break;
      currentTurn = [];
      turns.push(currentTurn);
    }
    currentTurn.unshift(m);
    lastRole = "user";
  }
  if (!turns.length) return null;
  const [current, ...earlier] = turns;
  return { current, earlier };
}

/** 有明顯變化時回一段提示（最多兩點）；變化不明顯、前面輪數不夠、最新一則不是使用者都回空。 */
export function buildRhythmHint(history: RhythmMessage[], charName = "你"): string {
  const split = splitUserTurns(history);
  if (!split || split.earlier.length < MIN_EARLIER) return "";
  const cur = measure(split.current);
  if (cur.length === 0 && cur.energy === 0) return ""; // 只有圖片、語音等，量不出來
  const prev = split.earlier.map(measure);
  const avg = (key: keyof TurnStat) => prev.reduce((s, t) => s + t[key], 0) / prev.length;
  const avgLen = avg("length");
  const avgEnergy = avg("energy");
  const avgBubbles = avg("bubbles");

  const signals: Array<{ text: string; strength: number }> = [];
  if (avgLen >= 10 && cur.length <= avgLen * 0.4) {
    signals.push({ text: "回得明顯比前面短", strength: avgLen / Math.max(cur.length, 1) / 2.5 });
  } else if (cur.length >= 40 && cur.length >= avgLen * 2.5) {
    signals.push({ text: "說得比前面長很多，像是有話想講", strength: cur.length / Math.max(avgLen, 1) / 2.5 });
  }
  if (avgEnergy >= 1 && cur.energy === 0) {
    signals.push({ text: "語氣明顯平下來（少了驚嘆、笑聲或表情）", strength: avgEnergy });
  } else if (cur.energy >= 2 && cur.energy >= avgEnergy + 2) {
    signals.push({ text: "情緒明顯比前面高", strength: (cur.energy - avgEnergy) / 2 });
  }
  if (cur.bubbles >= 3 && cur.bubbles >= avgBubbles + 2) {
    signals.push({ text: "一口氣連發了好幾則", strength: (cur.bubbles - avgBubbles) / 2 });
  }
  if (!signals.length) return "";
  const picked = signals.sort((a, b) => b.strength - a.strength).slice(0, 2);
  return [
    "### 此刻的節奏",
    "對方這一輪和前幾輪比起來：",
    ...picked.map(s => `- ${s.text}`),
    `察覺到就好；要不要跟著調整長短和語氣、怎麼接，照${charName}自己的性格來，不要學對方的字句。`,
  ].join("\n");
}

// ── 別一直用同一個說法：他最近幾輪的字，語音條和引用一起看 ──
type SayingMessage = RhythmMessage & { mediaData?: { label?: string }; senderCharacterId?: string; responseBatchId?: string; isRetracted?: boolean; createdAt?: string };
/** skip：名字、角色卡（卡上寫好的口頭禪不算）、她說過先不提的事。speaker：群聊只看這個人的。who：提醒裡寫誰 */
type SayingOptions = { speaker?: string; who?: string; skip?: readonly string[]; /** 線下長文另外有「前文用過的不再寫」管：只看開頭 */ openerOnly?: boolean; /** 群聊寫她的名字 */ user?: string; /** 同一件事已經提醒過的說法，不再講一次 */ covered?: (word: string) => boolean };
const OPENER_TURNS = 3, OPENER_MAX = 4;
const SAYING_TURNS = 5, SAYING_TIMES = 3, SAYING_MIN = 3, SAYING_MAX = 8, SAYING_LIMIT = 2;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 叫人的方式：不是要換掉的說法 */
const CALLING = /寶貝|寶寶|大小姐|小姐|少爺|殿下|主人|丫頭|親愛的?|老婆|老公|乖乖|(?:我的?|小)(?:公主|祖宗|朋友|笨蛋|傻瓜|傢伙)|小[\u4e00-\u9fff]{1,2}(?=$)|笨蛋|傻瓜/gu;
/** 到處都會說的整句 */
const EVERYDAY_SAYING = /沒關係|對不起|不好意思|謝謝|沒問題|差不多|一下子|這樣子|辛苦|早安|午安|晚安/;
/** 是一種說法，不是一個東西的名字：至少要有一個這種字 */
const WORDING = /[我你妳您他她它就都也又再還才剛已把被讓給了在不沒別要會能可想說講看聽來去到過著是有真很太更最等先吃睡喝走坐站得懶拿算耍]/;
/** 「妳們主管」：只有你我他的是在講那個人，不是說法 */
const WHOSE = /^(?:[我你妳您他她它咱][們的]?|這個|那個)+/;
const BAD_START = /^[的了嗎呢吧啊啦喔哦嘛得地著們]|^過(?!來)/, BAD_END = /[的把被讓給跟和與或在是就都也又很太更最再還才]$/;
const pairs = (text: string) => Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)).filter(pair => /^[\u4e00-\u9fff]{2}$/.test(pair));
/** 幾點、多少：是在答話，不是一種說法 */
const NUMBER = /[\d一二兩三四五六七八九十半百][點分號天塊元樓歲度]|[點分]半/;
/** 掛在嘴邊、不算真的難過的話。真的難過、不舒服時，他一直說陪著是應該的 */
const LIGHT = /笑死|累死|好累|累|煩|隨便|沒事|沒關係|算了/g;

/** 這個說法帶著的是不是正在聊的事：她這一輪說到、最近說了兩輪，或她提過的特別的詞 */
function topicOf(hers: readonly string[][], live: boolean): (word: string) => boolean {
  const recent = hers.slice(-SAYING_TURNS - 1).map(lines => new Set(pairs(lines.join("\n"))));
  // 她提過一次也算她起的話題；她說「剛醒」他就一直講的那種另外算
  const once = (pair: string, word: string) => !isStateTalk(word) && recent.some(set => set.has(pair));
  const now = live ? recent.at(-1) : undefined, ever = new Set(pairs(hers.flat().join("\n")));
  return word => pairs(word).some(pair => {
    const plain = [...pair].filter(isPlainChar).length;
    return plain < 2 && (now?.has(pair) || recent.filter(set => set.has(pair)).length >= 2 || once(pair, word) || (plain === 0 && ever.has(pair)));
  });
}

/** 只拿名字：角色卡那種長文不拆 */
const namesOf = (skip: readonly string[]) => skip.map(item => item.trim()).filter(item => item.length >= 2 && item.length <= 12)
  .flatMap(name => /^[\u4e00-\u9fff]{3}$/.test(name) ? [name, name.slice(1)] : [name]).sort((a, b) => b.length - a.length);

/** 他老是單獨拿來叫人的那幾個字（「小月亮，過來」） */
function callsOf(lines: readonly string[]): string[] {
  const alone = new Map<string, number>();
  for (const line of lines) for (const run of line.split(/[^\u4e00-\u9fff]+/)) if (run.length >= 2 && run.length <= 4 && !WORDING.test(run)) alone.set(run, (alone.get(run) ?? 0) + 1);
  return [...alone].filter(([, times]) => times >= 2).map(([word]) => word);
}

/**
 * 他最近 5 輪裡，在 3 輪以上出現的同一個說法（三個字以上，不限在開頭），最多兩個。
 * 拿不準就不算：名字和稱呼、她這一輪說到的、正在聊的事、常用字、角色卡寫好的口頭禪、她正難過的時候。
 */
export function repeatedSayings(history: readonly SayingMessage[], { speaker, skip = [] }: SayingOptions = {}): string[] {
  const { his, hers, live } = bothSides(history, speaker);
  const turns = his.slice(-SAYING_TURNS);
  if (turns.length < SAYING_TIMES) return [];
  const saying = live ? hers.at(-1)!.join("\n") : "", before = (hers.at(live ? -2 : -1) ?? []).join("\n");
  if (HEAVY.test(saying.replace(LIGHT, "")) || HEAVY.test(before.replace(LIGHT, ""))) return [];
  const names = [...namesOf(skip), ...callsOf(his.flat())];
  const drop = names.length ? new RegExp(names.map(escape).join("|"), "gu") : null;

  const seen = new Map<string, { turns: Set<number>; before: Set<string>; after: Set<string>; whole: boolean }>();
  turns.forEach((lines, turn) => {
    for (const line of lines) for (const run of (drop ? line.replace(drop, " ") : line).split(/[^\u4e00-\u9fff]+/).flatMap(part => part.replace(CALLING, " ").split(" "))) {
      if (run.length < SAYING_MIN) continue;
      const starts = wordStarts(run);
      for (let i = 0; i + SAYING_MIN <= run.length; i += 1) for (let size = SAYING_MIN; size <= SAYING_MAX && i + size <= run.length; size += 1) {
        const word = run.slice(i, i + size), hit = seen.get(word) ?? { turns: new Set(), before: new Set(), after: new Set(), whole: false };
        hit.turns.add(turn); hit.before.add(run[i - 1] ?? "^"); hit.after.add(run[i + size] ?? "$");
        hit.whole ||= !starts || (starts.has(i) && starts.has(i + size));
        seen.set(word, hit);
      }
    }
  });
  const topical = topicOf(hers, live);
  const ordinary = (word: string) => EVERYDAY_SAYING.test(word) || ![...pairs(word).reduce((rest, pair) => COMMON_WORDS.has(pair) ? rest.split(pair).join("") : rest, word)].some(char => !isPlainChar(char));
  const free = (sides: Set<string>, end: string) => sides.size > 1 || sides.has(end);
  const found = [...seen].filter(([word, hit]) => hit.turns.size >= SAYING_TIMES && hit.whole && free(hit.before, "^") && free(hit.after, "$")
    && WORDING.test(word.replace(WHOSE, "")) && !BAD_START.test(word) && !BAD_END.test(word) && !NUMBER.test(word) && !ordinary(word) && !topical(word) && !skip.some(item => item.includes(word)))
    .sort((a, b) => b[1].turns.size - a[1].turns.size || b[0].length - a[0].length);
  const picked: string[] = [];
  for (const [word] of found) if (picked.length < SAYING_LIMIT && !picked.some(item => pairs(item).some(pair => word.includes(pair)))) picked.push(word);
  return picked;
}

/** 一則訊息的開頭：第一個標點或空白前的字，最多 4 個字。 */
const openerOf = (text: string) => Array.from(text.split(/[\s，,。.！!？?…~～、：:；;「」"']/u)[0] ?? "").slice(0, OPENER_MAX).join("");

// 「某人」「有人」拿來代稱她：不是稱呼。真的在說別人的（有人敲門、公司有人離職）不算，拿不準就不算
const SOMEONE_TIMES = 3, SOMEONE_SPAN = 2 * 3_600_000;
const SOMEONE = /^(?:看來|原來|怎麼|果然|結果|就說|是不是|不知道|跟|被)?(某人|某個人|有人)(.*)$/;
const TEASING = /嘴硬|嘴巴|[兇凶]|裝(?:沒|傻|睡|作)|承認|認帳|害羞|臉紅|吃醋|撒嬌|賴床|賴皮|剛(?:睡)?醒|不乖|不聽話|想我|口是心非|捨不得|逞強/;
function someoneWords(history: readonly SayingMessage[], speaker?: string): string[] {
  const { his, hers, hisAt, live } = bothSides(history, speaker);
  if (live && /某人|某個人|有人/.test(hers.at(-1)!.join("\n"))) return [];
  const newest = hisAt.at(-1) ?? 0, turns = his.filter((_, i) => !(newest - hisAt[i] > SOMEONE_SPAN)).map(lines => lines.flatMap(line => line.split(/[\s，,。.！!？?…~～、：:；;「」]+/)).flatMap(part => {
    const hit = SOMEONE.exec(part);
    return !hit || (hit[1] === "有人" && !TEASING.test(hit[2])) || /公司|同事|客戶|新聞|路上|門口/.test(part) ? [] : [hit[1]];
  }));
  return turns.filter(words => words.length).length >= SOMEONE_TIMES ? [...new Set(turns.flat())] : [];
}

/** 他最近一直用同一個說法、或最近 3 輪的第一則都用同一個開頭時，點出來請他別再用；沒有就回空。 */
export function buildOpenerHint(history: readonly SayingMessage[], options: SayingOptions = {}): string {
  const who = options.who ?? "你", words = options.openerOnly ? [] : repeatedSayings(history, options).filter(word => !options.covered?.(word)), lines: string[] = [];
  if (words.length) lines.push(`${who}最近幾輪一直說到${words.map(word => `「${word}」`).join("和")}：這次禁止再用，換個字講同一件事也不行。說過的就當作彼此都知道，不用再提，直接接對方現在說的話。`);
  const someone = options.openerOnly ? [] : someoneWords(history, options.speaker), user = options.user ?? "對方";
  if (someone.length) lines.push(`${who}最近好幾次用${someone.map(word => `「${word}」`).join("")}代稱${user}：這次禁止再這樣叫，直接說「你」，或照平常的稱呼。`);
  const { his, hers, live } = bothSides(history, options.speaker), firsts = his.slice(-OPENER_TURNS).map(turn => openerOf(turn[0]));
  const same = firsts.length === OPENER_TURNS && firsts[0] && firsts.every(item => item === firsts[0]) ? firsts[0] : "";
  const calling = same && (new RegExp(CALLING.source, "u").test(same) || [...namesOf(options.skip ?? []), ...callsOf(firsts)].some(name => same.includes(name)));
  if (same && !calling && !topicOf(hers, live)(same) && words.length < SAYING_LIMIT && !words.some(word => word.includes(same) || same.includes(word))) lines.push(`${who}最近 ${OPENER_TURNS} 輪的第一句都用「${same}」起頭；這次換個開頭，照${options.who ? "自己平常" : "你自己"}的習慣說。`);
  return lines.join("");
}

// ── 每輪都一樣幾則、每則都是工整的長句：他會照著自己前面的樣子接，規則壓不住，有犯才在最新訊息旁點出來 ──
type PaceMessage = RhythmMessage & { mediaData?: { label?: string }; senderCharacterId?: string; responseBatchId?: string; isRetracted?: boolean };
const PACE_TURNS = 3;
/** 一則算長：去掉標點至少這麼多字 */
const LONG_BUBBLE = 12;
const LONG_AVERAGE = 16;
/** 她認真問、要他說清楚：長一點本來就對 */
const EARNEST = /為什麼|為何|怎麼辦|怎麼做|認真|解釋|說清楚|講清楚|詳細|教我|建議|分析|步驟|完整|原因/;

/** 她這一輪在難過、不舒服、認真問事情：不是岔開聊自己的時候 */
export function needsAnswer(history: readonly SayingMessage[]): boolean {
  const { hers, live } = bothSides(history), said = live ? hers.at(-1)!.join("\n") : "";
  return HEAVY.test(said.replace(LIGHT, "")) || EARNEST.test(said);
}

const words = (text: string) => Array.from(text.replace(/\[[^\]\n]*\]/g, "").replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}]/gu, "")).length;
const isSticker = (m: PaceMessage) => m.mediaType === "sticker" || /^\s*\[表情包[:：]/.test(m.content ?? "");
const isWords = (m: PaceMessage) => !m.mediaType || m.mediaType === "text" || m.mediaType === "quote";

/** 他最近幾輪，舊到新；有語音條、照片、卡片、通話的那一輪不拿來比 */
function hisPace(history: readonly PaceMessage[], speaker?: string): PaceMessage[][] {
  const turns: PaceMessage[][] = [];
  let open = false, batch: string | undefined;
  for (const m of history.slice(-SCAN_LIMIT)) {
    if (m.isRetracted) continue;
    if (m.role === "user") { open = false; continue; }
    if (m.role !== "assistant" || (speaker && m.senderCharacterId !== speaker) || !m.content?.trim() && !m.mediaType) continue;
    if (!open || (m.responseBatchId && m.responseBatchId !== batch)) turns.push([]);
    open = true; batch = m.responseBatchId;
    turns[turns.length - 1].push(m);
  }
  return turns.filter(turn => turn.every(m => isWords(m) || isSticker(m))).slice(-PACE_TURNS);
}

/** 幾則的長度都差不多（本來就只有幾個字的不算） */
const alike = (sizes: readonly number[]) => {
  const most = Math.max(...sizes), average = sizes.reduce((sum, size) => sum + size, 0) / sizes.length;
  return average >= 5 && most - Math.min(...sizes) <= Math.max(3, average * 0.3);
};
/** 他最近幾條語音都偏長、都很短或都差不多長：下一條點一下 */
const VOICE_COUNT = 3, LONG_VOICE = 40, SHORT_VOICE = 8;
function voiceHint(history: readonly PaceMessage[], who: string, speaker?: string): string {
  const sizes = history.slice(-SCAN_LIMIT).filter(m => m.role === "assistant" && m.mediaType === "audio" && !m.isRetracted && (!speaker || m.senderCharacterId === speaker)).slice(-VOICE_COUNT).map(m => words(m.mediaData?.label ?? ""));
  if (sizes.length < VOICE_COUNT) return "";
  if (sizes.every(size => size >= LONG_VOICE)) return `${who}最近幾條語音都偏長：這次要傳語音的話換短的，隨口說的幾個字就好。`;
  if (sizes.every(size => size <= SHORT_VOICE)) return `${who}最近幾條語音都很短：這次要傳語音的話，有事要說就多說一點，禁止又只有幾個字；沒話要說就不用傳。`;
  return alike(sizes) ? `${who}最近幾條語音都差不多長：這次要傳語音的話換一種長短。` : "";
}

/** 沒犯回空。fixedCount：她把最少、最多設成同一個數。who：群聊寫是誰 */
export function buildPaceHint(history: readonly PaceMessage[], options: { speaker?: string; who?: string; fixedCount?: boolean } = {}): string {
  const who = options.who ?? "你", turns = hisPace(history, options.speaker), voice = voiceHint(history, who, options.speaker);
  if (turns.length < PACE_TURNS && !voice) return "";
  const hers: string[] = [];
  for (let i = history.length - 1; i >= 0 && history[i].role !== "assistant"; i -= 1) if (history[i].role === "user" && !history[i].isRetracted) hers.unshift(history[i].content ?? "");
  const said = hers.join("\n").replace(/笑死/g, "");
  if (HEAVY.test(said) || EARNEST.test(said) || words(said) >= 60) return "";
  const lines: string[] = [];
  const enough = turns.length >= PACE_TURNS, count = turns[0]?.length ?? 0;
  if (enough && !options.fixedCount && count > 1 && turns.every(turn => turn.length === count)) lines.push(`${who}最近 ${PACE_TURNS} 輪都是 ${count} 則：這一輪禁止又是 ${count} 則，可以只傳一則。`);
  const sizes = turns.flat().filter(m => !isSticker(m)).map(m => words(m.content ?? ""));
  if (enough && sizes.length >= PACE_TURNS && sizes.filter(size => size >= LONG_BUBBLE).length >= sizes.length * 0.8 && sizes.reduce((sum, size) => sum + size, 0) / sizes.length >= LONG_AVERAGE) lines.push(`${who}最近每一則都偏長、都是講完整的一句：這一輪縮短，禁止每則都寫成完整工整的句子。`);
  else if (enough && sizes.length >= 5 && alike(sizes)) lines.push(`${who}最近每一則都差不多長：這一輪長短要不一樣，隨口的幾個字就好，有話要說的那則可以長；照平常說話的口氣打，禁止每則都寫成工整的書面句子。`);
  if (voice) lines.push(voice);
  return lines.length ? `${lines.join("")}另外寫明則數或字數時照那個。` : "";
}
