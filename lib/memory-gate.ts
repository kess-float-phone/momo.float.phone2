// lib/memory-gate.ts — 記憶存進去之前的共用檢查：長期、核心、常駐認知、側寫、事件盒、消化都走這裡。
// 拿要存的那句跟來源比：誰對誰做、是說定了還是在問、是不是她的喜好、有沒有約成、是不是真的發生過。
// 三種結果：對得上（ok）、確定反了（wrong）、看不出來（unsure）。只看字，不打 API，不改任何存著的東西。
import { SPOKE, answerOf, asPeople, canon, clausesOf, directions, longestRun, negatedAround } from "./memory-stance";
import { currentContent, howKnownOf, type HowKnown } from "./memory-how-known";
import { DREAM } from "./memory-same-thing";
import { isRetelling } from "./memory-repeat";
import { memoryEventDateKey } from "./memory-event-time";
import { getSystemTimeZone } from "./character-time";
import type { MemoryEntry } from "./memory-types";

/** by 由程式照訊息編號判斷，不是模型填的 */
export type SaidLine = { by: "user" | "me" | "other"; text: string };
export type GateSource = { id: string; text: string; said: SaidLine[]; day: string; known?: HowKnown; fiction?: boolean; saidAs?: SaidAs; event?: string; entities?: string[] };
export type GateNames = { user: string; she: string; /** 第三人稱寫的（核心記憶）：角色的名字 */ char?: string };
export type Verdict = { kind: "ok" | "wrong" | "unsure"; reason: string; source?: GateSource };

/** 模型在同一次整理裡標的：事實、提問、猜測、願望、約定 */
export const SAID_AS = ["fact", "ask", "guess", "wish", "promise"] as const;
export type SaidAs = (typeof SAID_AS)[number];
export const isSaidAs = (value: unknown): value is SaidAs => (SAID_AS as readonly unknown[]).includes(value);

export function sourceOf(entry: MemoryEntry, timeZone?: string): GateSource {
  const meta = entry.metadata ?? {};
  const said = Array.isArray(meta.said) ? (meta.said as SaidLine[]).filter(line => line && typeof line.text === "string" && ["user", "me", "other"].includes(line.by)) : [];
  const event = meta.boxId ?? meta.sameEventAs;
  return {
    id: entry.id, text: currentContent(entry), said, day: memoryEventDateKey(entry, timeZone ?? getSystemTimeZone()),
    ...(howKnownOf(entry) ? { known: howKnownOf(entry) } : {}), ...(meta.fiction ? { fiction: true } : {}),
    ...(isSaidAs(meta.saidAs) ? { saidAs: meta.saidAs } : {}), ...(event ? { event: String(event) } : {}),
    ...(Array.isArray(meta.entities) ? { entities: (meta.entities as unknown[]).map(String) } : {}),
  };
}

// ── 一小句一小句比 ──

const ASKING = /[?？]|嗎|(.)[不沒]\1|是不是|好不好|還是[^，。；！？?]{1,12}(?:[?？]|呢$)|[要吃喝去選][^了，。；！？?]{0,6}還是|問(?:了|過|起)?[UC]|在想|考慮/;
const UNSURE_WORDS = /猜|好像|似乎|也許|可能|說不定|搞不好|應該是|聽說|如果|假如/;
const SOFT = new RegExp(`${ASKING.source}|${UNSURE_WORDS.source}|還沒|再看看|等[UC]?(?:回|答)`);
const STORY = new RegExp(`故事|劇情|小劇場|漫卷|扮演|一起寫|${DREAM}`);
const DREAMT = new RegExp(DREAM);
const THIRD = /朋友|同事|同學|媽|爸|哥哥|弟弟|姊姊|姐姐|妹妹|老師|老闆|主管|室友|鄰居|奶奶|爺爺|外婆|外公|阿姨|叔叔|舅舅|客戶|有人|別人|人家|他們|她們/g;
const HEDGED = /再看看|看看再|看情況|再說|不一定|到時|考慮|還不|不確定|再想/;

type Unit = { text: string; plain: string; whole: string; by: "her" | "him" | "other"; raw: boolean; /** 前面那一小句說的是誰 */ before?: "U" | "C"; asked: boolean; open: boolean; source: GateSource };

const people = (text: string, by: Unit["by"], names: GateNames) => by === "other" ? text : asPeople(names.char ? text.split(names.char).join("我") : text, by, names);
const agreed = (text: string) => !HEDGED.test(text) && (answerOf(text) === "yes" || (answerOf(text) !== "no" && !/[不沒別?？]|嗎/.test(text) && /可以|沒問題|好[啊呀喔的耶]|答應|一言為定/.test(text)));

function unitsOf(source: GateSource, names: GateNames): Unit[] {
  const out: Unit[] = [];
  source.said.forEach((line, i) => {
    const by = line.by === "user" ? "her" as const : line.by === "me" ? "him" as const : "other" as const;
    const reply = source.said.slice(i + 1).find(next => next.by !== line.by && next.by !== "other");
    const answered = Boolean(reply && agreed(reply.text)), whole = people(canon(line.text), by, names);
    // 標點留著看是不是在問；「好不好」「可以嗎」問的是前面那一小句
    const pieces = line.text.split(/(?<=[，。？！；,?!;\n\s])/).filter(piece => piece.trim());
    let subject: "U" | "C" | undefined;
    pieces.forEach((piece, at) => {
      const tag = pieces[at + 1]?.trim() ?? "";
      const asked = ASKING.test(people(piece, by, names)) || /要不要|一起.*[吧嗎]$/.test(piece) || (tag.length <= 6 && ASKING.test(tag));
      for (const part of clausesOf(piece)) {
        const plain = people(canon(part), by, names);
        const last = /[UC](?!.*[UC])/.exec(plain)?.[0] as "U" | "C" | undefined;
        out.push({ text: canon(part), plain, whole, by, raw: true, asked, open: (asked && !answered) || UNSURE_WORDS.test(part), before: subject, source });
        subject = last ?? subject;
      }
    });
  });
  const parts = source.text.split(/[，,。；;！!\n]/).map(part => part.trim()).filter(Boolean);
  parts.forEach((part, i) => {
    const plain = people(canon(part), "him", names);
    const answered = parts.slice(i + 1, i + 3).some(next => { const said = /^U?(?:說|回|答|點頭|答應|同意)[了說：:「]*(.*)$/.exec(people(next, "him", names)); return said && !HEDGED.test(next) && !/[不沒]/.test(next) && (/點頭|答應|同意/.test(next) || agreed(said[1]) || /[想要]/.test(said[1])); });
    out.push({ text: canon(part), plain, whole: people(canon(source.text), "him", names), by: "him", raw: false, asked: ASKING.test(plain), open: ((ASKING.test(plain) || UNSURE_WORDS.test(part)) && !answered), source });
  });
  return out;
}

const FILLER = /[UC\u0001]|我們|一起|今天|明天|昨天|後天|今晚|明晚|現在|最近|剛剛|剛才|時候|還是|已經|真的|覺得|知道|可以|沒有|什麼|怎麼|這個|那個|一個|喜歡|答應|約好|說好|想要|打算|[了的]/g;
const segments = (plain: string) => plain.replace(FILLER, "|").split("|").filter(part => part.length >= 1);
/** 兩小句有幾個字連在一起是一樣的（名字、常用字不算） */
function overlap(a: string, b: string): { size: number; words: string } {
  let best = "", total = 0;
  for (const one of segments(a)) {
    let mine = "";
    for (const other of segments(b)) { const run = longestRun(one, other)?.text ?? ""; if (run.length > mine.length) mine = run; }
    total += mine.length; if (mine.length > best.length) best = mine;
  }
  return { size: total, words: best };
}

const HELPING = /[幫替給為陪跟和對向把與]$/;
/** 做那件事的是誰：離那幾個字最近、前面不是「幫、陪、跟」的那個人 */
function doer(plain: string, words: string, fallback?: "U" | "C"): "U" | "C" | undefined {
  const at = plain.indexOf(words);
  const before = at < 0 ? plain : plain.slice(0, at);
  if (/被|\u0001|[UC][和與][UC]/.test(before)) return undefined;
  for (let i = before.length - 1; i >= 0; i -= 1) if ((before[i] === "U" || before[i] === "C") && !HELPING.test(before.slice(0, i))) return before[i] as "U" | "C";
  return /[UC]/.test(before) ? undefined : fallback;
}
const COMMAND = /^(?:再|先|快|來)?(?:說|唸|念|講|唱|幫|陪|教|給|傳|拍|記得|去|過來|等)|一下|就好$|[吧嘛]$/;

/** 要存的這小句，來源的那小句撐不撐得起；撐得起回空的 */
function against(claim: string, claimPlain: string, unit: Unit, names: GateNames): string {
  const shared = overlap(claimPlain, unit.plain).words;
  // 寫明是別人說的（「誰說他…」）就對得上
  if (unit.by === "other") return doer(claimPlain, shared) === "U" && !/^[^UC，]{1,8}(?:說|講|提到|告訴)/.test(claimPlain) ? "那句不是你說的" : "";
  const verbs = /接|載|送|陪|等|帶|教|借|還|請|找|幫|給|約|餵|照顧|唸|念|哄|問|告訴|提醒|答應|拜託|安慰|邀請?|勸/g;
  const first = (text: string) => names.char ? text.split(names.char).join("我") : text;
  const mine = directions(first(claim), "him", names, verbs), theirs = directions(first(unit.text), unit.by, names, verbs);
  for (const one of mine) {
    const same = theirs.filter(other => other.verb === one.verb);
    if (same.length && !same.some(other => other.to === one.to && (!one.by || !other.by || one.by === other.by))) return "誰對誰做跟原話相反";
  }
  for (const hit of unit.text.matchAll(THIRD)) {
    const at = unit.text.indexOf(shared);
    if (hit.index < at && !claim.includes(hit[0]) && !HELPING.test(unit.text.slice(0, hit.index)) && !unit.text.slice(hit.index, at).includes("我")) return "原話說的是別人";
  }
  const asks = /問|約|邀|提議|想|考慮|說|[要叫請]我/.test(claim);
  // 她問、她提議的，寫成「她問、她想」可以；寫成說定了不行
  const said = directions(first(claim), "him", names, new RegExp(SPOKE.source, "g")).find(act => act.verb === "問");
  if (unit.raw && said && ASKING.test(unit.whole) && said.to === (unit.by === "her" ? "U" : "C")) return "問的人跟原話相反";
  if ((unit.source.saidAs === "ask" || unit.source.saidAs === "guess") && !SOFT.test(claimPlain) && /想|要|打算|決定|準備|喜歡|約好|答應/.test(claim) && !/想|要|打算|決定|準備|喜歡|約好|答應/.test(unit.text)) return "原話只是在問或在猜，沒有說定";
  if (unit.open && !SOFT.test(claimPlain) && !(unit.raw && asks && !/打算|決定/.test(claim) && (/[UC]/.exec(claimPlain)?.[0] ?? (unit.by === "her" ? "U" : "C")) === (unit.by === "her" ? "U" : "C"))) return "原話只是在問或在猜，沒有說定";
  const who = doer(claimPlain, shared);
  if (who && !mine.length) {
    const other = doer(unit.plain, shared, unit.raw && !unit.open && !unit.asked && !COMMAND.test(unit.text) ? unit.before ?? (unit.by === "her" ? "U" : "C") : undefined);
    if (other && other !== who && !directions(unit.text, unit.by, names, verbs).length) return "做的人跟原話不一樣";
  }
  const a = claim.indexOf(shared), b = unit.text.indexOf(shared);
  if (shared.length >= 2 && a >= 0 && b >= 0 && !(/不能|不可以|不宜/.test(claim) && !/能|可以/.test(unit.text)) && negatedAround(claim, a, shared.length) !== negatedAround(unit.text, b, shared.length)) return "意思跟原話相反";
  if (/[了過]/.test(claim) && !/想|要|打算|希望|準備/.test(claim) && new RegExp(`(?:想要?|希望|打算|如果)[^了過]{0,4}${shared.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(unit.text) && !/[了過]/.test(unit.text)) return "原話只是想，還沒做";
  return "";
}

// ── 喜好 ──

const LIKING = /不(?:太|怎麼|是很)?喜歡|喜歡|最愛|(?<![可親戀])愛(?=吃|喝|聽|看|玩|用|買|逛)|偏好|過敏|(?<![恐哪])怕(?!是)/;
const TASTE = (word: string) => /不/.test(word) ? "no" : /怕/.test(word) ? "fear" : /過敏/.test(word) ? "allergy" : "yes";
const PAST = /以前|之前|小時候|本來|原本|曾經/;
const THIS_TIME = /這次|今天|今晚|現在想|突然想|想[吃喝看玩買]/;

type Taste = { kind: string; object: string };
/** 這小句說她喜歡、討厭什麼；說的不是她就沒有 */
function tasteOf(plain: string, fallback?: "U" | "C"): Taste | null {
  const hit = LIKING.exec(plain);
  if (!hit || doer(plain, plain.slice(hit.index), fallback) !== "U") return null;
  const after = plain.slice(hit.index + hit[0].length).replace(/^[的了過吧啊耶]+/, "");
  return { kind: TASTE(hit[0]), object: segments(after).join("").length ? after : plain.slice(0, hit.index) };
}
const sharesObject = (object: string, text: string) => segments(object).length === 0 || overlap(object, text).words.length >= 2 || (segments(object).join("").length <= 2 && segments(object).some(part => text.includes(part)));

/** 她自己明講：回 yes／no；沒講過回空的 */
function declared(taste: Taste, unit: Unit): "yes" | "no" | "" {
  if (unit.by === "other" || (unit.raw && unit.by !== "her")) return "";
  const parts = unit.raw ? clausesOf(unit.whole) : unit.whole.split(/[，,。；;！!\n]/);
  if (!sharesObject(taste.object, unit.whole)) return "";
  let answer: "yes" | "no" | "" = "";
  for (const part of parts) {
    const theirs = tasteOf(part, unit.raw ? "U" : "U");
    if (!theirs || PAST.test(part) || ASKING.test(part) || UNSURE_WORDS.test(part) || (THIS_TIME.test(part) && !/一直|都|很|最|超/.test(part))) continue;
    if ([...part.matchAll(THIRD)].some(hit => hit.index < (LIKING.exec(part)?.index ?? 0))) continue;
    if (parts.length > 1 && segments(theirs.object).length > 0 && !sharesObject(taste.object, theirs.object) && !sharesObject(theirs.object, taste.object)) continue;
    answer = theirs.kind === taste.kind || (theirs.kind !== "yes" && taste.kind !== "yes") ? "yes" : "no";
  }
  return answer;
}

const OFTEN = /每[天日週周晚早次]|常常|經常|總是|一直|老是|都會|都要/;
const TRIP = /旅行|旅遊|出遊|出差|之旅|那趟|這趟|行程|那次/;
const TALKING = /聊到|提到|說起|想起|回想|回味|懷念|照片|還在說|又說/;
/** 她自己做過幾次：同一趟、同一件、同一天都只算一次，光是又提起不算 */
export function timesDone(object: string, sources: readonly GateSource[], names: GateNames): number {
  const counted: GateSource[] = [];
  const near = new Set(pairsOf(object));
  for (const source of sources) {
    if (![...near].some(pair => source.text.includes(pair))) continue;
    if (!isReal(source) || TALKING.test(source.text) || isRetelling(source.text)) continue;
    const plain = people(canon(source.text), "him", names), clause = clausesOf(plain).find(part => overlap(object, part).words.length >= 2);
    if (!clause || SOFT.test(clause) || /[不沒]/.test(clause) || doer(clause, overlap(object, clause).words, "U") !== "U") continue;
    const same = counted.some(other => !source.day || !other.day || other.day === source.day || (source.event && (source.event === other.event || source.event === other.id)) || other.event === source.id
      || (TRIP.test(source.text) && TRIP.test(other.text) && (source.entities ?? []).some(name => other.entities?.includes(name) || other.text.includes(name))));
    if (!same) counted.push(source);
  }
  return counted.length;
}

const isReal = (source: GateSource) => !source.fiction && source.known !== "story" && source.known !== "joke" && source.known !== "guess" && source.known !== "other" && !STORY.test(source.text);
/** 寫明了是猜的、聽說的、故事裡的，就不算寫成真的 */
const marked = (claim: string, source: GateSource) => source.known === "guess" ? UNSURE_WORDS.test(claim) : source.known === "other" ? /聽說|有人說|聽.{0,4}說/.test(claim) : source.known === "joke" ? /玩笑|說笑/.test(claim) : STORY.test(claim);

const PROMISED = /(?:答應|約好|說好|講好|約定|約了|說定)(?!過?的)/;
/** 有在約、在打算的字 */
const PLANNED = /約|一起|答應|同意|說好|保證|承諾|發誓|決定|打算|準備|計畫|預定|下次|以後|之後|到時|明天|後天|今晚|週|周末|禮拜|星期|月|日|號|訂|買票|不再|戒|記得|點頭|勾|要|會|等|還沒/;

export type JudgeOptions = { block?: string; /** 喜好要數次數時，一起看以前記下的 */ history?: () => readonly GateSource[] };

/** 要存的這句，跟指到的來源比 */
export function judge(claim: string, sources: readonly GateSource[], names: GateNames, { block, history = () => [] }: JudgeOptions = {}): Verdict {
  if (!sources.length) return { kind: "unsure", reason: "沒有來源" };
  const units = sources.flatMap(source => unitsOf(source, names));
  const first = (text: string) => names.char ? text.split(names.char).join("我") : text;
  let ok = false, best: { size: number; source: GateSource } | undefined, wrong = "";
  for (const raw of claim.split(/[，,。；;！!？?\n]/).map(part => part.trim()).filter(Boolean)) {
    const text = canon(first(raw)), plain = people(text, "him", { ...names, char: undefined });
    const scored = units.map(unit => ({ unit, size: overlap(plain, unit.plain).size })).filter(item => item.size >= 2).sort((a, b) => b.size - a.size);
    if (scored[0] && scored[0].size > (best?.size ?? 0)) best = { size: scored[0].size, source: scored[0].unit.source };
    const taste = SOFT.test(plain) ? null : tasteOf(plain, block === "user_likes" ? "U" : undefined);
    if (taste) {
      const real = units.filter(unit => isReal(unit.source));
      // 後來說的算數
      const answers = real.map(unit => declared(taste, unit)).filter(Boolean), last = answers.at(-1);
      if (last === "yes") { ok = true; continue; }
      if (last === "no") return { kind: "wrong", reason: "跟你說的喜好相反", source: best?.source };
      // 每天、常常這樣的，或怕、過敏這種一個字都對不上的：程式看不出對不對，不當成錯
      if (real.some(unit => OFTEN.test(unit.whole)) || (taste.kind !== "yes" && !scored.length)) continue;
      if (taste.kind === "yes" && timesDone(taste.object, [...new Map([...history(), ...sources].map(source => [source.id, source])).values()], names) >= 2) { ok = true; continue; }
      return { kind: "wrong", reason: "你沒有說過喜歡或討厭，也還沒在不同天出現過", source: best?.source };
    }
    if (!scored.length) continue;
    const top = scored.filter(item => item.size >= scored[0].size * 0.7);
    const checked = top.map(({ unit }) => ({ unit, reason: (!isReal(unit.source) && !marked(claim, unit.source)) || (unit.raw && DREAMT.test(unit.whole) && !STORY.test(claim)) ? "不是真的發生的事，或不是你說的" : against(text, plain, unit, names) }));
    const fine = checked.find(item => !item.reason);
    if (!fine) { wrong ||= checked[0].reason; continue; }
    if (PROMISED.test(raw) && !SOFT.test(plain) && top.every(({ unit }) => unit.open || HEDGED.test(unit.whole))) { wrong ||= "還沒有說好"; continue; }
    ok = true;
  }
  if (wrong) return { kind: "wrong", reason: wrong, source: best?.source };
  if (block === "promises" && best && !PLANNED.test(claim) && !PLANNED.test(best.source.text)) return { kind: "wrong", reason: "不是約定", source: best.source };
  return { kind: ok ? "ok" : "unsure", reason: ok ? "" : "看不出跟來源說的是同一件事", source: best?.source };
}

/** 哪一句都會有的字、「改了」「取消」這種只說有變的字：一樣也不代表在講同一件事 */
const COMMON_CHARS = /取消|改[到成為]|換成|記錯|其實|現在|後來|不用|[的了在是有要去她他我你妳說小把這那個不沒很都也就還跟和會吃喝到上下一好又再想來年月日點天次號\d\s\p{P}]/gu;
/** 糾正的這句跟舊的那條是不是在講同一件事：至少有一個有意思的字一樣 */
export function sameSubject(old: string, next: string, names: readonly string[] = []): boolean {
  const bare = (text: string) => names.filter(Boolean).reduce((value, name) => value.split(name).join(""), text.replace(/（[^）]*）/g, "")).replace(COMMON_CHARS, "");
  const words = new Set(bare(old));
  return !words.size || !bare(next) || [...bare(next)].some(char => words.has(char));
}

const pairsOf = (text: string) => { const plain = canon(text).replace(/[^\p{L}\p{N}]/gu, ""); return Array.from({ length: Math.max(0, plain.length - 1) }, (_, i) => plain.slice(i, i + 2)); };
/** 一次建好索引，每句只拿最像的幾條來比：記憶幾千條也不會慢 */
export function sourceFinder(sources: readonly GateSource[]): (text: string, max?: number) => GateSource[] {
  const index = new Map<string, number[]>();
  sources.forEach((source, i) => { for (const pair of new Set(pairsOf(source.text))) { const list = index.get(pair); if (list) list.push(i); else index.set(pair, [i]); } });
  return (text, max = 8) => {
    const score = new Map<number, number>();
    for (const pair of new Set(pairsOf(text))) { const list = index.get(pair) ?? []; for (const i of list) score.set(i, (score.get(i) ?? 0) + 1 / Math.sqrt(list.length)); }
    return [...score].sort((x, y) => y[1] - x[1]).slice(0, max).map(([i]) => sources[i]);
  };
}

/** 一段文字（核心、事件盒）：一句一句看，確定反了的拿掉，其他照留。keep 裡已經有的那句不看 */
export function dropWrong(text: string, find: (text: string) => readonly GateSource[], names: GateNames, keep = "", old: (text: string) => boolean = () => false): { text: string; removed: string[] } {
  const removed: string[] = [];
  const bad = (raw: string) => {
    const plain = raw.trim().replace(/^[-・•*\d.、\s]+/, "").replace(/[，。！？!?；;\s]+$/, "");
    if (plain.length < 4 || /^[【#]/.test(plain)) return false;
    return old(plain) || (!keep.includes(plain) && judge(plain, find(plain), names).kind === "wrong");
  };
  const left = text.split(/(?<=[。！？!?\n])/).flatMap(sentence => {
    const parts = sentence.split(/(?<=[，；])/);
    if (!parts.some(bad) && !bad(sentence)) return [sentence];
    const kept = parts.filter(part => !bad(part));
    // 拿掉的是開頭那一小句，後面又沒寫是誰：整句都不留，免得變成別人的事
    const headless = kept[0] !== parts[0] && !/[UC]/.test(people(canon(kept[0] ?? ""), "him", names));
    if (parts.length === 1 || !kept.length || headless || kept.length === parts.length) { removed.push(sentence.trim()); return []; }
    removed.push(parts.filter(part => !kept.includes(part)).join("").trim());
    return [kept.join("").replace(/[，；]$/, "") + (kept[kept.length - 1] === parts[parts.length - 1] ? "" : /[。！？!?]?\n?$/.exec(sentence)![0])];
  }).join("");
  return { text: left.trim(), removed };
}

// ── 近況什麼時候過期 ──

/** 只發生一次的事：過了就是以前的事 */
const ONCE = /換了|換(?:成)?新|搬(?:了)?家|搬到|搬去|剛|第一次|買了|收到|考完|看了|去了|參加了|開始|結束|完成|辦了|到貨/;
/** 還在進行、要等結束的 */
const ONGOING = /正在|還在|出差|生病|感冒|發燒|住院|養傷|復健|準備|計畫|打算|要去|等待|在等|考試|忙|趕|旅行中|期間|直到|每天|一直|這陣子|持續|還沒/;
export const isOneTime = (text: string): boolean => ONCE.test(text) && !ONGOING.test(text);
export const ONE_TIME_DAYS = 7;
export const daysSince = (day: string, today: string): number => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
/** 一次性的事過了 7 天：不再當近況 */
export const isStale = (text: string, day: string | undefined, today: string): boolean => Boolean(day) && isOneTime(text) && daysSince(day!, today) > ONE_TIME_DAYS;
/** 送給模型時接在後面：幾天前的事 */
export function agoNote(text: string, day: string | undefined, today: string): string {
  if (!day) return isOneTime(text) ? "（哪一天的事不確定，禁止說成剛發生）" : "";
  const days = daysSince(day, today);
  if (!Number.isFinite(days) || days < 0) return "";
  return `（${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 的事，${days === 0 ? "今天" : `${days} 天前`}）`;
}
