// lib/story-continuity.ts — 長篇一來一往的故事共用：帶上整段前文（真的太長才從最舊的縮、結尾一定完整）、
// 從上一段的結尾接、只按繼續時自己往前推進、列出前文用過的描述不再寫。全部是純函式，不打 API。
// 夢自己管前文長度；劇情、線下、漫卷照她在記憶設定裡的短期範圍，這裡只把塞不下的換成摘要、不多送。
import { clipTail } from "./clip-text";
import { estimateTokens } from "./token-counter";
import { repeatedShortWords } from "./short-repeats";
import { isStoryAside } from "./story-file";
import { withoutThoughts } from "./style-texts";

/** 前文最多帶多少（估算 token）：約九萬個中文字，一般的夢、劇情到不了；常見模型的上限都裝得下 */
export const STORY_HISTORY_TOKEN_BUDGET = 60_000;
/** 每輪附在最後的接點長度 */
export const STORY_TAIL_CHARS = 200;

/** 取結尾：從句子開頭開始取，最後一個字一定留著；本來就短就整段 */
export function storyTail(text: string, max = STORY_TAIL_CHARS): string {
  const full = text.trim();
  if (full.length <= max) return full;
  const cut = clipTail(full, max); // 開頭不留半個字
  const start = /[。！？\n]+[」』）]*\s*/.exec(cut);
  const from = start && start.index + start[0].length < max * 0.6 ? start.index + start[0].length : 0;
  return `…${cut.slice(from).trimStart()}`;
}

/**
 * 整段前文都帶；超過預算才從最舊的開始縮成結尾，再不夠才整段略過（回傳 null）。
 * 最近 keepRecent 段永遠是全文，縮過的那幾段結尾也完整。
 */
export function fitStoryTurns(texts: readonly string[], budget = STORY_HISTORY_TOKEN_BUDGET, keepRecent = 8): Array<string | null> {
  const out: Array<string | null> = [...texts];
  const costs = out.map(text => estimateTokens(text ?? ""));
  let total = costs.reduce((sum, cost) => sum + cost, 0);
  const last = Math.max(0, out.length - keepRecent);
  for (const max of [300, 120, 0]) {
    for (let i = 0; i < last && total > budget; i += 1) {
      const next = max === 0 ? null : storyTail(texts[i], max);
      const cost = estimateTokens(next ?? "");
      total += cost - costs[i];
      costs[i] = cost;
      out[i] = next;
    }
  }
  return out;
}

export type StoryNames = { char: string; user: string };

/** 接點：上一段停在哪裡，這一段就從那裡開始 */
export function storyJoinNote(previous: string, who = "兩人"): string {
  const tail = storyTail(previous);
  if (!tail) return "";
  return [
    "【從這裡接】上一段的結尾是：",
    tail,
    `${who}此刻的位置、朝向、姿勢、手上的東西、正在做的事都從這個狀態往下走。禁止退回更早的狀態，禁止重寫上一段寫過的動作，禁止沒有交代就變成另一種狀態。`,
  ].join("\n");
}

/** 她沒打字：由角色自己往前推進。streak＝已經連續幾次沒打字（含這一次） */
export function storyAdvanceNote(names: StoryNames, streak = 1, userAbsent = false): string {
  return [
    `【這一輪由${names.char}推進】${userAbsent ? "" : `${names.user}這次沒有寫什麼，所以`}${names.char}照自己的心意帶著走：先想此刻想要什麼、在意什麼、打算怎麼做，再照${names.char}的個性、彼此的關係和眼前的情況，主動往那個方向去做、去說、去要。`,
    "- 往前走的是心意和彼此之間的事，不是動作的數量：手上的事還沒完就接著寫，同一個動作或姿勢可以延續好幾段、好幾輪，寫它的變化、對方看得見的反應、對白和念頭。",
    "- 禁止為了推進或避免重複，每一段都換動作、換姿勢或換地方。要換，得是自己想換或情況真的變了，並寫出怎麼換過去。",
    "- 禁止只把上一段的描寫換句話再說一次；一輪寫完，要看得出心意或彼此之間的事往前走了一點，場面可以不變。",
    ...(streak > 1 ? [`- 已經連續 ${streak} 次由${names.char}推進：順著同一個心意走下去，不要每次另起新的事；那個心意已經完成了，才由${names.char}決定接下來想做什麼。`] : []),
    ...(userAbsent ? [] : [`- 同一個決定問過一次、${names.user}還沒回答，就禁止換句話再問，也禁止拆成好幾個要求；先做${names.char}自己能做的事，沒回答不算答應。`, `- 禁止替${names.user}決定動作、說話或答應；${names.user}先前說過停或抗拒的事，不能拿來當推進的方式。`]),
  ].join("\n");
}

/** 她有寫：以她寫的為準 */
export function storyFollowNote(names: StoryNames): string {
  return `以${names.user}剛寫的這一步為準，接著往下走：${names.user}換了動作、姿勢或地方，就從換過的狀態寫。禁止忽略、改寫或倒回${names.user}寫的內容。`;
}

// ── 前文用過的描述 ──

/** 只靠這些字湊成的詞沒有內容，不算重複 */
const GLUE = new Set("的了是在有不沒他她它你妳我您們這那個一也就都還又才只很更再把被讓給對從到向和跟與而但卻因為所以如果時候什麼怎麼自己著過得地之下上裡來去會能可要想說道些每次像似乎已經然後於是");
const BAD_START = new Set("的了著過得地們麼候個裡");
const BAD_END = new Set("的是在把被讓給對從向和跟與而但卻他她你妳我這那一不沒很更再就也又");
/** 太平常的詞，不算角色特徵 */
const COMMON = new Set(["喜歡", "說話", "聲音", "時間", "眼睛", "工作", "知道", "覺得", "生活", "開始", "現在", "看見", "聽見", "東西", "事情", "地方", "名字", "身上", "身邊", "關係", "感覺", "習慣", "已經", "沒有", "直接", "忽然", "突然", "慢慢", "成為", "變成", "非常", "需要", "角色", "性格", "溫柔", "安靜", "認真", "平常", "世界", "朋友", "晚上", "早上", "今天", "明天"]);
/** 講到身體、神態、氣息的字：最容易一寫再寫 */
const BODY = /[手臂掌指腕肩頸喉胸背腰腹腿膝髮額眉眼睫鼻唇耳頰頷心吻呼吸嗓聲笑語氣息溫光]/;

const escapeRx = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const clean = (text: string) => text.replace(/<[^>]+>/g, "\n");

type Hit = { text: string; n: number; last: number };

const contentChars = (gram: string) => Array.from(gram).filter(ch => !GLUE.has(ch)).length;

/** 不是身體的「手」「光」 */
const OBJECT = /扶手|把手|扳手|手錶|手套|手帕|手環|手提|手推車|對手|手機|手電筒|手冊|山腰|山脊|月色|燈光|陽光|月光/g;
const bodily = (text: string) => BODY.test(text.replace(OBJECT, ""));

function overlaps(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.includes(short)) return true;
  // 錯開一兩個字的同一句
  for (let n = short.length - 1; n >= Math.max(2, Math.ceil(short.length * 0.6)); n -= 1) {
    if (short.endsWith(long.slice(0, n)) || short.startsWith(long.slice(-n))) return true;
  }
  return false;
}

function sharedStart(a: string, b: string): string {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n += 1;
  while (n > 0 && BAD_END.has(a[n - 1])) n -= 1;
  return a.slice(0, n);
}

/** 出現在兩段以上的字串（四字以上；三字的要講到身體而且三段以上），長的優先 */
function repeatedGrams(runs: string[][]): Hit[] {
  const picked: Hit[] = [];
  for (let len = 14; len >= 3; len -= 1) {
    const seen = new Map<string, Hit>();
    runs.forEach((turn, index) => {
      for (const run of turn) {
        for (let i = 0; i + len <= run.length; i += 1) {
          const gram = run.slice(i, i + len);
          const hit = seen.get(gram);
          if (!hit) seen.set(gram, { text: gram, n: 1, last: index });
          else if (hit.last !== index) { hit.n += 1; hit.last = index; }
        }
      }
    });
    const hits = [...seen.values()].filter(({ text, n }) => {
      if (len === 3 ? n < 3 || !bodily(text) : n < 2) return false;
      if (BAD_START.has(text[0]) || BAD_END.has(text[text.length - 1])) return false;
      return contentChars(text) >= Math.ceil(len * 0.4);
    }).sort((a, b) => b.n - a.n || b.last - a.last);
    for (const hit of hits) {
      if (picked.some(p => overlaps(p.text, hit.text) && p.n >= hit.n * 0.6)) continue;
      // 同一個開頭換個東西：只留共同的那一截
      const same = picked.find(p => sharedStart(p.text, hit.text).length >= 4);
      if (same) { same.text = sharedStart(same.text, hit.text); same.n = Math.max(same.n, hit.n); same.last = Math.max(same.last, hit.last); }
      else picked.push(hit);
    }
  }
  // 「在某處」「怎樣的什麼」多半是地方或東西的名字，要能再寫；留到最後才拿掉，免得只剩半個名字又被列進來
  return picked.filter(({ text }) => !/^[他她]?在/.test(text) && (bodily(text) || !/的.{1,4}$/.test(text)));
}

/** 動作開頭的（拉近距離、擋住視線） */
const ACTS = /^[拉推擋靠湊貼壓抬伸垂移挪攬摟勾扣握牽撫摸蹭傾俯低轉側退逼縮遮攔抵抓收鬆放瞇挑揚]/;
/** 最近兩段裡，同一段自己一講再講的：動作、神態兩句以上，其他三句以上（東西的名字本來就會重複） */
function repeatedInside(turns: readonly string[]): Hit[] {
  return turns.slice(-2).flatMap((text, i, all) => repeatedGrams(text.split(/[。！？!?\n]+/).map(line => line.match(/\p{Script=Han}{2,}/gu) ?? []))
    .filter(hit => hit.text.length >= 4 && hit.n >= (bodily(hit.text) || ACTS.test(hit.text) ? 2 : 3))
    .map(hit => ({ ...hit, last: turns.length - all.length + i })))
    .filter((hit, i, all) => all.findIndex(other => overlaps(other.text, hit.text)) === i);
}

const SIMILE = /(^|[^好想影圖錄偶雕塑佛])(像(?![話樣素])|彷彿|仿佛|宛如|宛若|如同|猶如|好似)([^，。！？；、：…—\s「」『』（）]{2,14})/gm;

function similes(texts: string[]): Hit[] {
  const seen = new Map<string, Hit>();
  texts.forEach((text, index) => {
    for (const match of text.matchAll(SIMILE)) {
      const key = `${match[2]}${match[3]}`;
      const hit = seen.get(key);
      if (!hit) seen.set(key, { text: key, n: 1, last: index });
      else { hit.n += 1; hit.last = index; }
    }
  });
  return [...seen.values()];
}

/** 常被一用再用的句型：最近幾段出現兩段以上就列出來 */
const PATTERNS: Array<{ label: string; used: (text: string) => boolean }> = [
  { label: "先否定再翻轉的句子", used: text => /不是[^。！？\n]{1,24}[，、]?(?:而)?是|沒有[^。！？\n]{1,20}，(?:只是|而是)/.test(text) },
  { label: "先停頓或沉默才開口", used: text => /頓了|停頓|沉默了|沒有(?:立刻|馬上|急著)?(?:說話|回答|開口|出聲)/.test(text) },
  { label: "壓低聲音或嗓音沙啞地說話", used: text => /低聲|啞聲|沙啞|聲音(?:很|更|壓得?很?|放得?很?)?(?:低|啞|輕)/.test(text) },
  { label: "用破折號拖出停頓", used: text => /——|—/.test(text) },
  { label: "用單獨一句短話當段落收尾", /** 停在一句對白是照規則寫的，不算 */ used: text => { const end = text.trim().split(/\n+/).pop() ?? ""; return text.includes("\n") && end.length > 0 && end.length <= 14 && !/[「『“"]/.test(end); } },
  { label: "大半段落都用人名或他／她開頭", used: text => { const ps = text.split(/\n+/).map(p => p.trim()).filter(p => p && !/^[「『]/.test(p)); return ps.length >= 3 && ps.filter(p => /^(?:他|她|\u0001)/.test(p)).length / ps.length > 0.6; } },
];
const PATTERN_WINDOW = 6;

/** 動作、神態最容易一寫再寫，排在景物前面 */
const weight = (hit: Hit) => hit.n * (bodily(hit.text) ? 2 : 1);
/** 一半給最常重複的，一半給最近的 */
function pick(hits: Hit[], limit: number): string[] {
  const often = [...hits].sort((a, b) => weight(b) - weight(a) || b.last - a.last).slice(0, Math.ceil(limit / 2));
  const recent = hits.filter(hit => !often.includes(hit)).sort((a, b) => b.last - a.last || weight(b) - weight(a)).slice(0, limit - often.length);
  return [...often, ...recent].map(hit => hit.text);
}

export type UsedPhraseInput = {
  /** 角色寫過的每一段（舊到新） */
  texts: readonly string[];
  names: StoryNames;
  /** 其他登場人物的名字（同樣不算重複） */
  others?: readonly string[];
  /** 角色卡：前文一講再講的特徵從這裡認 */
  persona?: string;
  /** 她這一輪寫的：她自己用的字不列進去 */
  latest?: string;
  /** 她寫過的每一段：裡面規定要照唸的台詞、暗號、稱呼不列進去 */
  userTexts?: readonly string[];
  /** 最近兩次小劇場的一小段（lastAsides） */
  asides?: readonly string[];
};

type UsedKind = "phrases" | "patterns" | "similes" | "traits";
type UsedItem = { kind: UsedKind; /** 各留一個名額的分類：短詞和整句描述分開算 */ group: string; text: string; n: number };
export type UsedPhrases = Record<UsedKind, string[]> & { /** 全部照重複次數排，最多的在前 */ ranked: UsedItem[] };

const FIXED_CUE = /逐字|一字不[差漏改]|照[念唸著]|固定(?:說|回|用|叫)|每次都?(?:說|回|喊|叫)|暗號|口號|口頭禪|稱呼|台詞|叫(?:我|他|她|你|妳)/;
/**
 * 規定要照說的字：使用者寫的、角色卡裡，提到暗號、台詞、稱呼、照念那幾句的引號內容；沒加引號就看冒號後面。
 * 只認有這樣規定的句子，一般對白照樣算重複。
 */
export function fixedLines(sources: readonly string[]): string[] {
  const found = new Set<string>();
  for (const source of sources) {
    for (const line of source.split(/[\n。！？!?]+(?![」』”"])/)) {
      if (!FIXED_CUE.test(line)) continue;
      const quoted = [...line.matchAll(/[「『“"]([^「」『』“”"]{2,60})[」』”"]/g)].map(m => m[1]);
      const after = /[：:]\s*([^：:「『“]{2,60})$/.exec(line)?.[1];
      for (const text of quoted.length ? quoted : after ? [after] : []) found.add(text.trim());
    }
  }
  return [...found];
}

const PIECE = "[這那一兩半幾][把支部台臺本張件條隻座扇盞捲個塊盒袋杯瓶頂雙輛顆]";
const HOLD = "[把將拿握按推拉修開關接提抱背打放掛撿遞戴穿摸敲轉裝拆壓踩搬抬捧抽翻掀舉拎用][起著住下開出過好回了]?";
/** 最近兩段正在用的東西（拿著、修著、有量詞指著的物件）：名稱可以再寫，不算重複。身體和一整串動作不算 */
function inUse(text: string, last: string): boolean {
  if (!last.includes(text) || bodily(text)) return false;
  const core = text.replace(new RegExp(`^(?:手[上裡邊])?(?:把|將|用)?(?:${PIECE})?`), "");
  if (!core) return true;
  if (core.length > 4 || /[在了著起到過]/.test(core)) return false;
  return core !== text || new RegExp(`(?:${HOLD}(?:${PIECE})?|${PIECE})[^，。！？；：「」\\s]{0,3}${escapeRx(core)}`).test(last);
}
/** 角色卡裡講職業的那一小段：工作上的東西不是特徵 */
const JOB = /[員師匠]$|[船隊店校社站]長$|[員師匠](?:的|，|$)|醫生|護士|教練|司機|老闆|作家|歌手|畫家|警察|消防|學生|技工|工人|職業|工作|上班|任職|擔任|負責|經營|[開擺].*(?:店|攤|館|公司|工作室)|^(?:在.{0,8})?(?:修|賣|教|種|送|駕)/;

export function collectUsedPhrases({ texts, names, others = [], persona = "", latest = "", userTexts = [] }: UsedPhraseInput): UsedPhrases {
  const nameRx = new RegExp([names.char, names.user, ...others].filter(Boolean).map(escapeRx).join("|") || "\u0000", "g");
  // 名字換成記號，不會被當成重複的詞
  const plain = texts.map(text => clean(text).replace(nameRx, "\u0001"));
  const runsOf = (text: string) => text.match(/\p{Script=Han}{2,}/gu) ?? [];
  const runs = plain.map(runsOf);
  const fixed = fixedLines([...userTexts, latest, persona]);
  const fixedText = fixed.map(line => line.replace(nameRx, "\u0001"));
  const allowed = (text: string) => !latest.includes(text) && !fixedText.some(line => line.includes(text));

  const likes = similes(plain).filter(hit => !hit.text.includes("\u0001") && allowed(hit.text));
  const metaphor = pick(likes, 6);
  const using = plain.slice(-2);
  const held = (text: string) => using.some(last => inUse(text, last));
  const personaRuns = runsOf(clean(persona).replace(nameRx, "\u0001"));
  // 職業相關的不算特徵；長相、身體的那幾段照樣算
  const isJob = (run: string) => !bodily(run) && JOB.test(run);
  const jobWords = new Set(personaRuns.filter(isJob).flatMap(run => Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))).filter(word => contentChars(word) === 2 && !COMMON.has(word)));
  const jobThing = (text: string) => text.length <= 6 && !bodily(text) && !/[在了著]/.test(text) && Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)).some(word => jobWords.has(word));
  // 兩、三個字的詞只看最近幾段：隔一陣子就能再用。佔用同一份清單的名額，不另外加長
  const heard = userTexts.slice(-6).join("\n");
  const words = repeatedShortWords(plain, word => !allowed(word) || heard.includes(word) || held(word) || bodily(word) || jobThing(word) || persona.includes(word));
  const across = repeatedGrams(runs), inside = repeatedInside(plain).filter(hit => !across.some(other => overlaps(other.text, hit.text)));
  const gramHits = [...across, ...inside].filter(hit => allowed(hit.text) && !held(hit.text) && !jobThing(hit.text) && !metaphor.some(m => overlaps(m, hit.text)) && !words.some(word => hit.text.includes(word) && hit.text.length <= word.length + 1));
  const grams = pick(gramHits, 14 - words.length);
  const phrases = [...words, ...grams];

  // 照規定說的那句不算句型：先拿掉再看
  const recent = plain.slice(-PATTERN_WINDOW).map(text => fixedText.reduce((out, line) => out.split(line).join(""), text).replace(/[「『“][，。！？!?…、\s]*[」』”]/g, "").trim());
  const patternHits = PATTERNS.map(({ label, used }) => ({ text: label, n: recent.filter(used).length })).filter(hit => hit.n >= 2);
  const patterns = patternHits.map(hit => hit.text);

  const traitHits = new Map<string, Hit>();
  for (const run of personaRuns) {
    if (isJob(run)) continue;
    const looks = bodily(run);
    for (let len = 4; len >= 2; len -= 1) {
      for (let i = 0; i + len <= run.length; i += 1) {
        const gram = run.slice(i, i + len);
        if (traitHits.has(gram) || COMMON.has(gram) || contentChars(gram) < len || (!looks && held(gram))) continue;
        const where = plain.flatMap((text, index) => (text.includes(gram) ? [index] : []));
        if (where.length >= 3 || where.filter(index => index >= plain.length - 4).length >= 2) {
          traitHits.set(gram, { text: gram, n: where.length, last: where[where.length - 1] });
        }
      }
    }
  }
  const traits: Hit[] = [];
  for (const hit of [...traitHits.values()].sort((a, b) => b.text.length - a.text.length || b.n - a.n)) {
    if (allowed(hit.text) && !traits.some(t => overlaps(t.text, hit.text))) traits.push(hit);
  }
  const wordHits = words.map(text => ({ text, n: plain.slice(-6).filter(turn => turn.includes(text)).length }));
  // 動作、神態排在景物前面，跟上面挑描述時一樣
  const rank = (kind: UsedKind, group: string, hits: ReadonlyArray<{ text: string; n: number }>, score = (hit: { text: string; n: number }) => hit.n): UsedItem[] =>
    hits.map(hit => ({ kind, group, text: hit.text, n: score(hit) }));
  const ranked = [...rank("phrases", "short", wordHits), ...rank("phrases", "long", gramHits, hit => weight(hit as Hit)), ...rank("patterns", "patterns", patternHits), ...rank("similes", "similes", likes), ...rank("traits", "traits", traits)].sort((a, b) => b.n - a.n);
  return { phrases, similes: metaphor, patterns, traits: pick(traits, 5), ranked };
}

/** 整份清單（含標題）最多這麼長，不蓋過劇情；裝不下的整個不列，不切在一半 */
export const USED_PHRASES_MAX_CHARS = 150;
const USED_TITLE = "【前文用過，禁止再用】換幾個字、意思一樣也算；人名、地名、正在用的東西，和規定照唸的台詞、暗號、稱呼除外。";
const USED_LABELS: ReadonlyArray<readonly [UsedKind, string]> = [["phrases", "描述與動作"], ["similes", "比喻"], ["patterns", "句型"], ["traits", "特徵"]];
/** 只列重複最多的幾個。先每種各留一個，免得全是同一種；有空位再照次數補 */
const USED_ITEMS = 5;

/** 最近兩次小劇場各取一小段（舊到新）：沒收尾的不取。下一次才不會又寫同樣的旁人議論 */
const ASIDE_CHARS = 36;
export function lastAsides(raws: readonly string[]): string[] {
  const found: string[] = [];
  for (let i = raws.length - 1; i >= 0 && found.length < 2; i -= 1) {
    const raw = raws[i];
    if (!/<(?:story_)?theater\b/i.test(raw)) continue;
    const inner = /<((?:story_)?theater)\b[^>]*>([\s\S]*?)<\/\1\s*>/i.exec(raw.replace(/<(think|thinking)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ""))?.[2] ?? "";
    const text = inner.replace(/<!--[\s\S]*?-->|<(style|script|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#\d]+;/gi, " ").replace(/\s+/g, " ").trim();
    // 開頭常是固定的標題：有整句的就從第一句開始取
    const from = text.length > ASIDE_CHARS ? /[^\s。！？!?]{6,}[。！？!?，,]/.exec(text)?.index ?? 0 : 0;
    const part = Array.from(text.slice(from)).slice(0, ASIDE_CHARS).join("").trim();
    if (part.length >= 6) found.unshift(part);
  }
  return found;
}

/** 每輪附上的「禁止再用」；前文還沒有重複就回空字串 */
export function usedPhrasesNote(input: UsedPhraseInput): string {
  const asides = input.asides?.length ? `- 小劇場寫過的議論和橋段：${input.asides.map(text => `「${text}」`).join("、")}` : "";
  const { ranked } = collectUsedPhrases(input);
  const chosen: UsedItem[] = [];
  const write = (items: readonly UsedItem[]) => [USED_TITLE, ...USED_LABELS.flatMap(([kind, label]) => {
    const texts = items.filter(item => item.kind === kind).map(item => item.text);
    return texts.length ? [`- ${label}：${texts.join("、")}`] : [];
  })].join("\n");
  const add = (item: UsedItem) => {
    if (chosen.length < USED_ITEMS && !chosen.includes(item) && write([...chosen, item]).length <= USED_PHRASES_MAX_CHARS) chosen.push(item);
  };
  for (const item of ranked) if (item.n > 1 && !chosen.some(other => other.group === item.group)) add(item);
  ranked.forEach(add);
  return chosen.length || asides ? [write(chosen), asides].filter(Boolean).join("\n") : "";
}

// ── 劇情、線下：每輪貼在最後的接續提醒 ──

/** 模型回的原文裡只留正文：去掉思考、摘要、狀態列、小劇場、選項和標籤，段落保留 */
export function storyProseOf(raw: string): string {
  // 思考先拿掉（沒收尾的收到正文為止）：裡面舉例寫的 <content> 不是正文
  const said = raw.replace(/<(think|thinking)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "\n").replace(/<think(?:ing)?\b[^>]*>[\s\S]*?(?=<content\b|$)/gi, "\n");
  const inner = /<content>([\s\S]*?)(?:<\/content>|$)/i.exec(said);
  return (inner ? inner[1] : said)
    .replace(/<(think|thinking|summary|story_status|story_theater|status|theater|options|style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n")
    .replace(/<[^>]+>/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 她只按了繼續，或只打了「繼續」這類字 */
export function isStoryContinueOnly(text: string): boolean {
  return /^[\s「」]*(?:請)?(?:繼續|接著寫?|往下寫?|下一段)(?:吧|下去)?[\s」。.…~～!！]*$/.test(text);
}
/** 斷在半路按「接著寫」：另有專門的指示（lib/llm-cut.ts），不要再叫它往前推進 */
const isResumeTrigger = (text: string) => /^上一段寫到「[\s\S]*」就斷了。/.test(text.trim());

export type StoryTurnNotesInput = {
  /** 送給模型的對話（舊到新）；系統訊息不算 */
  turns: ReadonlyArray<{ role: string; content: string }>;
  names: StoryNames;
  others?: readonly string[];
  persona?: string;
  /** 接點那句的主詞：兩人、在場的人 */
  who?: string;
  /** 使用者不在場（圍觀群） */
  userAbsent?: boolean;
  /** 隔空互動只接點、不叫他推進 */
  canAdvance?: boolean;
  /** 她寫過的每一段（前文被截短時給完整的）；沒給就用 turns 裡的 */
  userTexts?: readonly string[];
  /** 她自己設定的寫法優先的那一句 */
  yieldTo?: string;
  /** 最近兩次小劇場的一小段：前文送出時拿掉了小劇場，要從原文取 */
  asides?: readonly string[];
  /** 選了「動作」：推進那段不叫他寫念頭 */
  noThoughts?: boolean;
};

/** 用過的描述＋從上一段接＋這一輪誰推進。還沒有前文、或斷在半路接著寫時回空字串。 */
export function storyTurnNotes(input: StoryTurnNotesInput): string {
  const { names, who, userAbsent = false, canAdvance = true, yieldTo } = input;
  const turns = input.turns.filter(turn => turn.role === "user" || turn.role === "assistant");
  const texts = turns.filter(turn => turn.role === "assistant").map(turn => storyProseOf(turn.content)).filter(Boolean);
  const last = turns[turns.length - 1];
  if (!texts.length || !last || (last.role === "user" && isResumeTrigger(last.content))) return "";
  const waiting = (turn: { role: string; content: string }) => turn.role === "user" && isStoryContinueOnly(turn.content);
  const quiet = last.role === "assistant" || waiting(last);
  let streak = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    if (waiting(turns[i])) continue;
    if (turns[i].role !== "assistant") break;
    streak += 1;
  }
  const used = usedPhrasesNote({ texts: texts.slice(-40), userTexts: input.userTexts ?? turns.filter(turn => turn.role === "user").map(turn => turn.content), names, others: input.others, persona: input.persona, latest: quiet ? "" : last.content, asides: input.asides });
  return [
    used && yieldTo ? `${used}\n${yieldTo}` : used,
    storyJoinNote(texts[texts.length - 1], who),
    quiet ? (canAdvance ? (input.noThoughts ? withoutThoughts : (text: string) => text)(storyAdvanceNote(names, Math.max(1, streak), userAbsent)) : "") : storyFollowNote(names),
  ].filter(Boolean).join("\n\n");
}

// ── 塞不下的前文換成摘要 ──

type FoldItem = { kind: "event"; timestamp: string; text: string } | { kind: "history"; timestamp: string; historyIndex: number };
const FOLD_SHARE = 0.1;
const FOLD_KEEP_RECENT = 8;
const FOLD_QUOTE_SHARE = 0.4;

/** 改口、作廢、約定、交代以後怎麼做：摘要漏了這種，之後就會照舊的走 */
const LASTING = /更正|作廢|取消|不算數|改成|改為|改到|改在|改約|換成|不要再|別再|以後|從現在起|記住|記好|約好|說好|答應|一言為定|不准|禁止|暗號|密碼/;
/** 太長時留頭尾，中間改口、作廢、約定的那一句也留著 */
function keepLasting(text: string): string {
  if (text.length <= 160) return text;
  const cut = (from: number, to: number) => text.slice(from, to).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");
  const at = text.search(LASTING);
  if (at < 80 || at >= text.length - 78) return `${cut(0, 80)}…${cut(text.length - 78, text.length)}`;
  const from = Math.max(50, at - 20), to = Math.min(text.length - 48, at + 38);
  return `${cut(0, 50)}…${cut(from, to)}…${cut(text.length - 48, text.length)}`;
}
/** 前文塞不下時要留原話的那幾句。all：她說的每一句都留（漫卷：選了哪個選項） */
export function keptWords(message: { role?: string; content: string }, userName: string, all = false): string | undefined {
  if (message.role !== "user") return undefined;
  const text = message.content.replace(/\s+/g, " ").trim();
  if (!text || isStoryContinueOnly(text) || (!all && !LASTING.test(text))) return undefined;
  const words = keepLasting(text);
  // 整句寫在括號裡的是給模型的場外指示，不是她在故事裡說的話
  return isStoryAside(message.content.trim()) ? `${userName}的場外指示：${words}` : `${userName}說：「${words}」`;
}

/**
 * 這一段現在還作數的摘要。她改過正文、摘要沒有跟著改（summaryStale，改的時候記下）：
 * 存著的那份是舊版的事，改用現在這份正文的結尾。
 */
export function currentSummary(message: { rawContent: string; storySummary?: string; summaryStale?: boolean }): string {
  return message.summaryStale ? storyTail(storyProseOf(message.rawContent), 600) : message.storySummary?.trim() ?? "";
}

/**
 * 前文超過她設定的短期範圍時，最舊的會整段不見。這裡把不見的那幾段換成它們自己的摘要放回最前面，
 * 總量照樣不超過 budget：摘要要的空間從留下來最舊的幾段讓出來（讓掉的也進摘要）。不打 API，沒有摘要就什麼都不做。
 */
export function foldDroppedTurns<M extends { id: string; content: string; createdAt: string }, I extends FoldItem>(input: {
  history: readonly M[];
  kept: M[];
  /** 依時間排好的短期素材（historyIndex 指向 kept）；沒有就只回 block */
  items: I[];
  budget: number;
  summaryOf: (message: M) => string | undefined;
  /** 一定要先留的原話（她改口、作廢、約定；見 keptWords），最多占四成 */
  quoteOf?: (message: M) => string | undefined;
  /** 每一條摘要最多幾個字（留結尾） */
  lineMax?: number;
  title: string;
}): { kept: M[]; items: Array<I | { kind: "event"; timestamp: string; sourceApp: "story"; sourceTag: string; text: string }>; block: string } {
  const none = { kept: input.kept, items: input.items, block: "" };
  const keptIds = new Set(input.kept.map(message => message.id));
  if (!(input.budget > 0) || input.kept.length === 0 || input.history.every(message => keptIds.has(message.id))) return none;
  const eventCost = input.items.reduce((sum, item) => sum + (item.kind === "event" ? estimateTokens(item.text) + 4 : 0), 0);
  const costOf = (message: M) => estimateTokens(message.content) + 4;
  let total = eventCost + input.kept.reduce((sum, message) => sum + costOf(message), 0);
  let from = 0;
  const blockFor = (limit: number): string => {
    const gone = input.history.filter(message => !keptIds.has(message.id));
    const lines = new Map<number, string>();
    const said = new Set<string>();
    const head = estimateTokens(input.title) + 8;
    let used = head;
    // 先放她的原話（新的先，最多四成），再放摘要（新的先）；最後照發生的順序排
    const fill = (pick: (message: M) => string, order: number, room: number) => {
      for (let i = gone.length - 1; i >= 0; i -= 1) {
        const line = pick(gone[i]);
        if (!line || said.has(line)) continue;
        const cost = estimateTokens(line) + 2;
        if (used + cost > room) break;
        said.add(line);
        lines.set(i * 2 + order, `- ${line}`);
        used += cost;
      }
    };
    if (input.quoteOf) fill(message => input.quoteOf!(message) ?? "", 0, head + Math.floor((limit - head) * FOLD_QUOTE_SHARE));
    fill(message => storyTail((input.summaryOf(message) ?? "").replace(/\s+/g, " "), input.lineMax ?? 240), 1, limit);
    return lines.size ? `${input.title}\n${[...lines].sort((a, b) => a[0] - b[0]).map(item => item[1]).join("\n")}` : "";
  };
  const limit = Math.floor(input.budget * FOLD_SHARE);
  let block = blockFor(limit);
  if (!block) return none;
  while (total + estimateTokens(block) + 4 > input.budget && input.kept.length - from > FOLD_KEEP_RECENT) {
    keptIds.delete(input.kept[from].id);
    total -= costOf(input.kept[from]);
    from += 1;
    block = blockFor(limit);
  }
  if (total + estimateTokens(block) + 4 > input.budget) {
    // 最近幾段都要留：剩多少放多少
    block = blockFor(Math.max(0, input.budget - total - 4));
    if (!block) return none;
  }
  const items: ReturnType<typeof foldDroppedTurns<M, I>>["items"] = [];
  for (const item of input.items) {
    if (item.kind === "event") items.push(item);
    else if (item.historyIndex >= from) items.push({ ...item, historyIndex: item.historyIndex - from });
  }
  const first = items.findIndex(item => item.kind === "history");
  if (items.length) items.splice(Math.max(0, first), 0, { kind: "event", timestamp: input.kept[from].createdAt, sourceApp: "story", sourceTag: "recent_events", text: block });
  return { kept: input.kept.slice(from), items, block };
}
