// lib/memory-proof.ts — 整理記憶時核對出處：關於使用者的事，要找得到使用者自己說的那句話才存成使用者的事。
// 模型在同一次回覆裡附出處代號和原話，程式自己比對，不另外呼叫。沒過的留一份清單，可以加回去。
// 劇情、線下、日記這類本來就不是一句一句聊天的紀錄：只要原話片段在那則紀錄裡找得到就算。以前存的記憶沒有出處標記，照常使用。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { normalizeForDedup, type ProofRef, type SummaryItem } from "./memory-scoring";
import { spoken } from "./memory-revise";
import { quotedText, withoutQuoteHead } from "./chat-line-notes";
import { AGREED, answerBeforeQuestion, answerOf, canon, changedLater, claimsToKnow, conflictWith, sharesMatter } from "./memory-stance";
import { inStory } from "./memory-same-thing";
import type { Calls } from "./memory-calls";
import { isReadingTogetherEntry } from "./reading-together";
import type { MemoryEntry } from "./memory-types";
import type { NativeTimelineEntry } from "./short-term-assembler";

type Entry = Pick<NativeTimelineEntry, "id" | "content" | "sourceApp" | "sourceDetail" | "byUser" | "herWords" | "momentsMeta" | "timestamp">;

export const proofCode = (index: number) => `T${index + 1}`;

/** 附在整理提示詞後面；自己改過提示詞的也有 */
export function proofSection(user: string): string {
  return `

【核對出處】
事件記錄每則前面的 [T1] 是代號，名字後面是那個人自己說的話。每條記憶另外附上：
- about_user：content 有沒有寫到${user}做了什麼、去了哪裡、身體、心情、喜好、習慣、答應或約定。有就填 true，沒有填 false。
- proof：about_user 是 true 就一定要填，找出${user}自己說的那句，寫成 [["T3","原話的一小段"]]，照抄，禁止改字、禁止自己編。${user}只回「好」「嗯」這種短句時，連同被回答的那句一起附，被回答的放前面。後來改口的，附改口的那句。
- without_user：把 content 裡關於${user}的部分拿掉，剩下我自己的事；拿掉就不剩什麼的，填空字串。
- said_as：這件事在聊天裡是怎麼出現的，只能選一個：fact（說定的事實）、ask（只是在問）、guess（在猜）、wish（想要、還沒做）、promise（兩邊都答應的約定）、joke（看前後文是在鬧、在逗、說反話；content 要寫成${user}逗我說…）。
找不到${user}說的話，就不要寫成${user}的事。
提問、猜測、玩笑，禁止寫成${user}的打算；只想要一次，禁止寫成喜歡。
寫到信、便利貼、等待，要寫出誰寄給誰、誰在等誰。
糾正舊記憶時，content 寫改好的整條，禁止留著錯的說法。`;
}

const FICTION = /故事情節，不是真的發生/;
const FICTION_ITEM = { test: (text: string) => /冒險|一起寫/.test(text) || inStory(text) };
/** 只有這幾種分得出每一句是誰說的，要真的是使用者說的才算 */
const isTalk = (entry: Entry) => entry.sourceApp === "moments" || (entry.sourceApp === "chat" && (entry.sourceDetail === "direct" || entry.sourceDetail === "group"));

/** 這則裡使用者自己說的話；分不出的紀錄回整則 */
function ownWords(entry: Entry, user: string): string[] {
  // 知道作者是誰的（信、便籤牆、日記）：只認她親手寫的字
  if (entry.herWords) return entry.herWords;
  // 現實橋、自訂 App 寫進來的提醒和事件不是她開口說的
  if (entry.sourceApp === "custom_app") return [];
  // 共讀紀錄：只有「看了哪本、看到哪」算得上根據，底下是他寫的批註，不是她的話
  if (isReadingTogetherEntry(entry)) return [entry.content.split("\n")[0]];
  if (!isTalk(entry)) return [entry.content];
  if (entry.sourceApp !== "moments") return entry.byUser ? [withoutQuoteHead(spoken(entry.content))] : [];
  const meta = entry.momentsMeta;
  return meta ? [...(meta.author === user ? [meta.content] : []), ...meta.comments.filter(item => item.author === user).map(item => item.content)] : [];
}

const grams = (text: string) => { const key = normalizeForDedup(text); return new Set(Array.from({ length: Math.max(0, key.length - 1) }, (_, i) => key.slice(i, i + 2))); };
const shared = (a: string, b: string) => { const other = grams(b); return [...grams(a)].filter(gram => other.has(gram)).length; };
/** a 的字詞有多少在 b 裡 */
const covered = (a: string, b: string) => { const size = grams(a).size; return size ? shared(a, b) / size : 0; };

/** 誰都會說的字詞：只有這些一樣，不算在講同一件事 */
const COMMON = /今天|明天|昨天|現在|剛剛|剛才|時候|我們|你們|他們|自己|一起|一個|這個|那個|什麼|怎麼|沒有|可以|知道|覺得|因為|所以|然後|還是|已經|真的|對方/g;
/** 這句原話跟這條記憶有沒有在講同一件事：名字和常用字不算，至少要有一個詞一樣 */
const related = (quote: string, content: string, user: string) => {
  const bare = (text: string) => text.split(user).join("|").replace(COMMON, "|").split("|");
  const words = new Set(bare(quote).flatMap(part => [...grams(part)]));
  return bare(content).some(part => [...grams(part)].some(gram => words.has(gram)));
};

const SHORT = 4;
const ANSWER = /^(?:好|嗯|恩|對|可以|ok|行|要|沒|當然|是|不|別|會|想|有|可|喔|哦|yes|no)/i;
const ANSWER_WITHIN = 6;

type Same = (text: string) => string;
const holds = (words: string[], quote: string, same: Same) => {
  const wanted = normalizeForDedup(same(quote));
  return !!wanted && words.some(text => { const whole = normalizeForDedup(same(text)); return whole.includes(wanted) && wanted.length >= Math.min(SHORT, whole.length); });
};

/** 有寫到使用者的喜好、答應、約定：模型說沒寫到也要查 */
function strongClaim(text: string, user: string, she: string): boolean {
  const who = [user, "對方", ...(she ? [she] : [])].map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.split(/[，。；！？\n]/).some(clause => !/[沒未][有]?(?:回|答|說|講)|還沒|是不是|要不要|想不想|會不會|猜|好像|也許|可能/.test(clause)
    && (new RegExp(`(?:${who})[^我]{0,6}(?:喜歡|討厭|最愛|愛吃|愛喝|習慣|答應|同意|說好|約好)`).test(clause) || /(?:我們|跟我|和我)[^，]{0,8}(?:約好|說好|講好)(?!的)/.test(clause)));
}
/** 有寫到使用者做了、說了什麼；「我答應教她」這種主詞是角色自己的不算 */
const mentions = (text: string, user: string, she: string) => text.split(/[，。；！？\n]/).some(clause => [user, "對方", ...(she ? [she] : [])].some(word => { const at = clause.indexOf(word); return at >= 0 && !clause.slice(0, at).includes("我"); }));

/** 她是做那件事的人；「阿澈幫她準備」是別人做的，不算 */
const doesIt = (text: string, user: string, she: string) => text.split(/[，。；！？\n]/).some(clause => [user, "對方", ...(she ? [she] : [])].some(word => { const at = clause.indexOf(word); return at >= 0 && !/我|[幫替給為把對陪叫讓問送教等找接約被]$/.test(clause.slice(0, at)); }));

/** keep：有一段找不到根據，只存 keep；rest 是拿掉的那段 */
export type ProofResult = { ok: true; proof?: Array<{ id: string; quote: string }>; keep?: string; rest?: string; reason?: string } | { ok: false; reason: string };
type Support = { at: number; text: string; speaker: "her" | "him"; flip?: boolean };

const isQuestion = (text: string) => /[嗎呢？?]|(.)[不沒]\1|好不好|還是/.test(text);
/** 她這句短答前面，他最後那一輪問了什麼 */
function askedBefore(events: readonly Entry[], at: number): number[] {
  let end = at - 1;
  while (end >= 0 && at - end <= ANSWER_WITHIN && (events[end].byUser || !isTalk(events[end]))) end -= 1;
  const burst: number[] = [];
  for (let i = end; i >= 0 && at - i <= ANSWER_WITHIN && isTalk(events[i]) && !events[i].byUser; i -= 1) burst.unshift(i);
  return burst;
}

const STRONG = /喜歡|最愛|愛吃|愛喝|習慣|答應|同意|約好|說好|怕|過敏|不敢|想要/;
/**
 * 一條裡有好幾件她的事：喜好、答應、害怕這些每一件都要自己有根據，不能靠旁邊那句一起過。
 * 沒根據的那段拿掉（放待核對），其餘照存。
 */
function splitUnsupported(content: string, supports: readonly Support[], user: string, she: string, same: Same, calls?: Calls): { keep: string; rest: string } | null {
  const parts = content.split(/(?<=[，；。])/), names = { user, she, calls };
  let hers = false;
  const bad = parts.map(part => {
    const who = [user, "對方", ...(she ? [she] : [])].map(word => part.indexOf(word)).filter(at => at >= 0), me = part.indexOf("我");
    if (who.length || me >= 0) hers = who.length > 0 && (me < 0 || Math.min(...who) < me);
    if (!hers || !STRONG.test(part)) return false;
    return !supports.some(item => sharesMatter(same(part), same(item.text)) && !conflictWith(same(part), { ...item, text: same(item.text) }, names));
  });
  if (!bad.some(Boolean) || bad.every(Boolean)) return null;
  const tidy = (list: string[]) => list.join("").replace(/[，；]$/, "").replace(/^(?:也|還|而且|並且|又)/, "");
  const keep = tidy(parts.filter((_, i) => !bad[i])), rest = tidy(parts.filter((_, i) => bad[i]));
  return { keep: keep.includes(user) || !content.startsWith(user) ? keep : `${user}${keep}`, rest: rest.includes(user) ? rest : `${user}${rest}` };
}

/** 模型附的出處一筆一筆比對；有一筆站得住就算 */
function checkRefs(refs: ProofRef[], events: readonly Entry[], user: string, content: string, same: Same, she = "", calls?: Calls): ProofResult {
  let reason = "沒有附上你說的話";
  const good: Array<{ id: string; quote: string }> = [], supports: Support[] = [], names = { user, she, calls };
  const claim = same(content);
  for (const { code, quote } of refs) {
    const at = /^T\d+$/.test(code) ? Number(code.slice(1)) - 1 : -1, entry = events[at];
    if (!entry) { reason = "附的代號不存在"; continue; }
    const mine = ownWords(entry, user);
    if (!mine.length) { if (!good.length) reason = "那句不是你說的"; continue; }
    if (!holds(mine, quote, same)) {
      const piece = normalizeForDedup(same(quote));
      reason = piece && piece.length < SHORT && mine.some(text => normalizeForDedup(same(text)).includes(piece)) ? "附的話太短，看不出是在說這件事" : "附的那句話在聊天裡找不到";
      continue;
    }
    const whole = mine.find(text => holds([text], quote, same)) ?? mine[0];
    // 「行，那約幾點？」整句超過四個字，答的還是前面那個字；句子自己就講到這件事的，照一般的話比對
    const short = normalizeForDedup((!related(same(whole), claim, same(user)) && answerBeforeQuestion(mine[0])) || mine[0]);
    let support: Support = { at, text: whole, speaker: "her" };
    if (isTalk(entry) && entry.sourceApp === "chat" && short.length <= SHORT && ANSWER.test(short)) {
      // 只回了「好」「不要」：要看得出在回哪一句。「我先去忙」這種不是在回答，照一般的話比對
      // 用引用回的：在回哪一句已經寫在那則上
      let question = quotedText(spoken(entry.content));
      if (!question) {
        const asked = refs.find(ref => { const i = Number(ref.code.slice(1)) - 1; const line = events[i]; return line && i < at && at - i <= ANSWER_WITHIN && !line.byUser && holds([spoken(line.content)], ref.quote, same); });
        if (!asked) { reason = "只回了一兩個字，看不出是在答應什麼"; continue; }
        // 他連問好幾件事：短答算在回最後那一問
        const burst = askedBefore(events, at), last = burst.filter(i => isQuestion(spoken(events[i].content))).at(-1) ?? burst.at(-1);
        const lastText = last === undefined ? "" : spoken(events[last].content);
        if (last !== undefined && last !== Number(asked.code.slice(1)) - 1 && !related(same(lastText), claim, same(user))) { reason = "他後來又問了別的，看不出你在回哪一句"; continue; }
        const askedText = spoken(events[Number(asked.code.slice(1)) - 1].content);
        question = related(same(askedText), claim, same(user)) && last !== undefined && related(same(lastText), claim, same(user)) ? lastText : askedText;
      }
      if (!related(same(question), claim, same(user))) { reason = "回答的不是這件事"; continue; }
      const answer = answerOf(mine[0]);
      if (!answer) { reason = "看不出你答應了沒有"; continue; }
      support = { at, text: question, speaker: "him", flip: answer === "no" };
    } else if (!related(same(quote), claim, same(user))) { reason = "附的那句話跟這件事無關"; continue; }
    else if (AGREED.test(content) && !sharesMatter(claim, same(whole))) { reason = "只有日期一樣，看不出你答應了"; continue; }
    const clash = conflictWith(claim, { ...support, text: same(support.text) }, names);
    // 一條裡有好幾件事：這句只跟其中一件相反，另外那件還有別的根據時，留給下面分開看
    if (clash) { reason = clash; continue; }
    // 附的就是改口的那句，這條卻還照舊的寫
    if (support.speaker === "her" && changedLater(claim, same(whole))) { reason = "你後來改口了"; continue; }
    if (isTalk(entry) && events.some((later, i) => i > at && i - at <= 12 && later.byUser && changedLater(claim, same(ownWords(later, user)[0] ?? "")))) { reason = "你後來改口了"; continue; }
    good.push({ id: entry.id, quote: quote.slice(0, 60) });
    supports.push(support);
  }
  if (!good.length) return { ok: false, reason };
  const split = splitUnsupported(content, supports, user, she, same, calls);
  return { ok: true, proof: good.slice(0, 4), ...(split ? { ...split, reason: "這一段找不到你說過的話" } : {}) };
}

/** 模型整批都沒附出處（舊提示詞、看不懂新欄位）：程式自己在聊天裡找，不重跑 */
function findOwn(content: string, events: readonly Entry[], user: string, same: Same, she = "", calls?: Calls): ProofResult {
  const text = same(content), names = { user, she, calls };
  let reason = "沒有附上你說的話，聊天裡也找不到";
  const near = (words: string) => normalizeForDedup(words).length >= SHORT && (covered(same(words), text) >= 0.35 || shared(same(words), text) >= 3);
  const stands = (support: Support): boolean => {
    const clash = conflictWith(text, { ...support, text: same(support.text) }, names)
      || (support.speaker === "her" && changedLater(text, same(support.text)) ? "你後來改口了" : "")
      || (events.some((later, i) => i > support.at && i - support.at <= 12 && later.byUser && changedLater(text, same(ownWords(later, user)[0] ?? ""))) ? "你後來改口了" : "");
    if (clash) reason = clash;
    return !clash;
  };
  const passed = (proof: Array<{ id: string; quote: string }>, support: Support): ProofResult => {
    const split = splitUnsupported(content, [support, ...events.flatMap((entry, at): Support[] => at === support.at ? [] : ownWords(entry, user).map(words => ({ at, text: words, speaker: "her" })))], user, she, same, calls);
    return { ok: true, proof, ...(split ? { ...split, reason: "這一段找不到你說過的話" } : {}) };
  };
  for (const [at, entry] of events.entries()) {
    const mine = ownWords(entry, user), hit = mine.find(near);
    if (hit && (!AGREED.test(content) || sharesMatter(text, same(hit))) && stands({ at, text: hit, speaker: "her" })) return passed([{ id: entry.id, quote: hit.slice(0, 60) }], { at, text: hit, speaker: "her" });
    if (hit) continue;
    if (entry.sourceApp === "chat" && entry.byUser && mine[0] && normalizeForDedup(answerBeforeQuestion(mine[0]) || mine[0]).length <= SHORT) {
      const answer = answerOf(mine[0]);
      if (!answer) continue;
      const quoted = quotedText(spoken(entry.content));
      if (quoted) {
        if (near(quoted) && stands({ at, text: quoted, speaker: "him", flip: answer === "no" })) return passed([{ id: entry.id, quote: mine[0] }], { at, text: quoted, speaker: "him", flip: answer === "no" });
        continue;
      }
      const burst = askedBefore(events, at), last = burst.filter(i => isQuestion(spoken(events[i].content))).at(-1) ?? burst.at(-1);
      const asked = last === undefined ? undefined : events[last];
      if (asked && near(spoken(asked.content)) && stands({ at, text: spoken(asked.content), speaker: "him", flip: answer === "no" })) return passed([{ id: asked.id, quote: spoken(asked.content).slice(0, 60) }, { id: entry.id, quote: mine[0] }], { at, text: spoken(asked.content), speaker: "him", flip: answer === "no" });
    }
  }
  return { ok: false, reason };
}

// ── 故事裡的事 ──

const STORY_APPS = new Set(["story", "vn", "map", "cocreate"]);
const isFiction = (entry: Entry) => STORY_APPS.has(entry.sourceApp) || FICTION.test(entry.content);
/** 關係變了的說法：故事裡演到的，最容易被記成真的 */
const BOND = /訂婚|求婚|結婚|婚約|未婚[夫妻]|夫妻|交往|男女朋友|情侶|在一起了|分手|離婚|復合|懷孕/g;

/**
 * 這條記憶只有故事當根據嗎。from：對得上的那幾則紀錄。
 * 對得上的全是故事；或是寫到關係變了，這種話只在故事裡出現過，真的聊天裡沒有。
 */
export function onlyFromStory(content: string, from: readonly string[], events: readonly Entry[]): boolean {
  const mine = events.filter(entry => from.includes(entry.id));
  if (mine.length && mine.every(isFiction)) return true;
  if (!events.some(isFiction)) return false;
  const bonds = new Set(content.match(BOND) ?? []);
  if (!bonds.size) return false;
  const real = events.filter(entry => !isFiction(entry)).map(entry => spoken(entry.content)).join("\n");
  return ![...bonds].some(word => real.includes(word));
}
/** 已經寫明是故事的不再加；沒寫的補在最前面 */
export const asStory = (content: string): string => FICTION_ITEM.test(content) ? content : `一起寫的故事裡（不是真的發生）：${content}`;

export type ProofContext = { user: string; /** 使用者的代名詞，沒設性別就空的 */ she?: string; /** 兩個人平常互相的稱呼 */ calls?: Calls; same?: Same };

/** 每條的結果，跟 items 同順序 */
export function checkProof(items: readonly SummaryItem[], events: readonly Entry[], { user, she = "", calls, same: script = text => text }: ProofContext): ProofResult[] {
  const same: Same = text => canon(script(text));
  const silent = items.every(item => item.aboutUser === undefined && !item.proof?.length);
  const fiction = events.some(entry => FICTION.test(entry.content));
  return items.map(item => {
    if (fiction && FICTION_ITEM.test(item.content)) return { ok: true };
    const strict = strongClaim(item.content, user, she);
    if (silent) return strict || mentions(item.content, user, she) ? findOwn(item.content, events, user, same, she, calls) : { ok: true };
    // 模型說沒寫到、其實寫到了：有附就照附的查，沒附就自己在聊天裡找
    if (item.aboutUser === false && !strict && doesIt(item.content, user, she) && !item.proof?.length) return findOwn(item.content, events, user, same, she, calls);
    const about = item.aboutUser === true || strict || (item.aboutUser === undefined ? mentions : doesIt)(item.content, user, she);
    return about ? checkRefs(item.proof ?? [], events, user, item.content, same, she, calls) : { ok: true };
  });
}

/** 拿掉她之後不通，或看不出跟誰有關：「我收到了慢信，等著聽最喜歡哪一段」 */
function isHalf(text: string, whole: string, user: string, she: string): boolean {
  if (/^(?:但|可是|而且|所以|因為|並|然後|也|還)/.test(text) || /(?:的|和|跟|在|把|被|給|向|對|說|問|聽)[。，]?$/.test(text)) return true;
  const named = [user, "對方", ...(she ? [she] : [])].some(word => word && whole.includes(word) && !text.includes(word));
  return named && /信|便[利籤]|收到|等著|回覆|一起|互相|送來|寄/.test(text) && !/信(?:用|任|心|號)|相信/.test(text);
}

/** 核對沒過時還能存的部分：模型給的「只剩我自己的事」，而且真的拿掉了 */
export function ownPart(item: SummaryItem, { user, she = "" }: ProofContext): string {
  const text = item.withoutUser?.trim() ?? "";
  if (isHalf(text, item.content, user, she)) return "";
  return text && normalizeForDedup(text) !== normalizeForDedup(item.content) && normalizeForDedup(text).length >= SHORT && !strongClaim(text, user, she) && !doesIt(text, user, she) && !claimsToKnow(text, { user, she }) ? text : "";
}

/** 繁簡不同也要對得上：真的有對不上的才載入轉換 */
export async function sameScript(): Promise<Same> {
  try {
    const OpenCC = (await import("opencc-js/cn2t")).default;
    return OpenCC.Converter({ from: "cn", to: "tw" });
  } catch { return text => text; }
}

// ── 沒存進去的 ──

export const UNPROVEN_KEY = "float_memory_unproven_v1";
registerKvMigration(UNPROVEN_KEY);
const UNPROVEN_KEEP = 30;
export type UnprovenMemory = { id: string; at: string; reason: string; entry: MemoryEntry; /** 自動重試過幾次：只試一次 */ tries?: number; /** 那次先存下的半句是哪條記憶：重試過了就換掉它 */ half?: string };
/** 記下這幾條重試過了，以後不再試 */
export function markRetried(characterId: string, ids: readonly string[]): void {
  if (ids.length) save(characterId, loadUnproven(characterId).map(item => ids.includes(item.id) ? { ...item, tries: (item.tries ?? 0) + 1 } : item));
}

function readAll(): Record<string, UnprovenMemory[]> {
  try { const data: unknown = JSON.parse(kvGet(UNPROVEN_KEY) || "{}"); return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, UnprovenMemory[]> : {}; } catch { return {}; }
}
function save(characterId: string, list: UnprovenMemory[]): void {
  const all = readAll();
  if (list.length) all[characterId] = list.slice(-UNPROVEN_KEEP); else delete all[characterId];
  kvSet(UNPROVEN_KEY, JSON.stringify(all));
}
export const loadUnproven = (characterId: string): UnprovenMemory[] => { const list = readAll()[characterId]; return Array.isArray(list) ? list.filter(item => item?.entry?.content) : []; };
export function addUnproven(characterId: string, items: UnprovenMemory[]): void {
  if (!items.length) return;
  // 同一句只留最新的一份；數字中間的符號要留著看，「1/23 考試」和「12/3 考試」是兩件事
  const key = (item: UnprovenMemory) => item.entry.content.toLowerCase().replace(/[\s，。、！？；「」『』…~～]+/g, "");
  save(characterId, [...new Map([...loadUnproven(characterId), ...items].map(item => [key(item), item])).values()]);
}
export const removeUnproven = (characterId: string, id: string): void => save(characterId, loadUnproven(characterId).filter(item => item.id !== id));
export const clearUnproven = (characterId: string): void => { if (readAll()[characterId]) save(characterId, []); };
