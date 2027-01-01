// lib/memory-gate.ts — 記憶存進去之前的共用檢查：長期、核心、常駐認知、側寫、事件盒、消化都走這裡。
// 拿要存的那句跟來源比：誰對誰做、是說定了還是在問、是不是她的喜好、有沒有約成、是不是真的發生過。
// 三種結果：對得上（ok）、確定反了（wrong）、看不出來（unsure）。只看字，不打 API，不改任何存著的東西。
import { SPOKE, answerOf, asPeople, canon, clausesOf, directions, longestRun } from "./memory-stance";
import { currentContent, howKnownOf, type HowKnown } from "./memory-how-known";
import { inStory } from "./memory-same-thing";
import { UNKNOWN_CALL, couldBe, withCalls, type Calls } from "./memory-calls";
import { isRetelling } from "./memory-repeat";
import { memoryEventDateKey } from "./memory-event-time";
import { getSystemTimeZone } from "./character-time";
import type { MemoryEntry } from "./memory-types";

/** by 由程式照訊息編號判斷，不是模型填的 */
export type SaidLine = { by: "user" | "me" | "other"; text: string; /** 哪一則訊息：用之前查現在的內容（見 withSaid） */ id?: string; /** 說笑的，或她後來說是騙人的 */ joke?: true };
export type GateSource = { id: string; text: string; said: SaidLine[]; day: string; known?: HowKnown; fiction?: boolean; saidAs?: SaidAs; event?: string; entities?: string[] };
export type GateNames = { user: string; she: string; /** 第三人稱寫的（核心記憶）：角色的名字 */ char?: string; /** 兩個人平常互相的稱呼 */ calls?: Calls };
export type Verdict = { kind: "ok" | "wrong" | "unsure"; reason: string; source?: GateSource; /** 寫反了、又沒有別件對的事的那幾整句（原字）：只拿掉這幾句，其他照存 */ bad?: string[]; /** 有人問了、看不出對方答應了沒有：可以記下來，不能當成約定，也不能蓋掉已經確定的 */ unsettled?: true };

/** 模型在同一次整理裡標的：事實、提問、猜測、願望、約定、鬧著玩 */
export const SAID_AS = ["fact", "ask", "guess", "wish", "promise", "joke"] as const;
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
const DREAMT = /夢/;
const THIRD = /朋友|同事|同學|媽|爸|哥哥|弟弟|姊姊|姐姐|妹妹|老師|老闆|主管|室友|鄰居|奶奶|爺爺|外婆|外公|阿姨|叔叔|舅舅|客戶|有人|別人|人家|他們|她們|(?<=[我你妳他她UC])(?:哥|姊|姐|弟|妹)/g;
/** 中間又換成我、你在做；「送我回家」的我是被送的，不算 */
const OWN_SUBJECT = /(?<![接載送陪等帶教借還請找幫給約問跟和對把被讓])[我你妳]/;
/** 看不出是在說誰：不算對，也不算錯 */
const CANT_TELL = "?";
const HEDGED = /再看看|看看再|看情況|再說|不一定|到時|考慮|還不|不確定|再想/;

type Unit = { text: string; plain: string; whole: string; by: "her" | "him" | "other"; raw: boolean; joke?: boolean; /** 整則一小句一小句；earlier：同一段話的上一則，東西常常在那裡 */ parts?: string[]; earlier?: string[]; asked: boolean; /** 只是在猜，或問了、對方沒答應 */ open: boolean; /** 問了，看不出對方答應了沒有 */ waiting?: boolean; source: GateSource };

const people = (text: string, by: Unit["by"], names: GateNames) => by === "other" ? text : asPeople(names.char ? text.split(names.char).join("我") : text, by, names);
const agreed = (text: string) => !HEDGED.test(text) && (answerOf(text) === "yes" || (answerOf(text) !== "no" && !/[不沒別?？]|嗎/.test(text) && /可以|沒問題|好[啊呀喔的耶]|答應|一言為定/.test(text)));

function unitsOf(source: GateSource, names: GateNames): Unit[] {
  const out: Unit[] = [];
  source.said.forEach((line, i) => {
    const by = line.by === "user" ? "her" as const : line.by === "me" ? "him" as const : "other" as const;
    // 對方接著回的那幾句：有一句答應了就算說定；明白說不要、還在考慮的才算沒說定；其他的看不出來
    const after = source.said.slice(i + 1), from = after.findIndex(next => next.by !== line.by && next.by !== "other"), until = after.findIndex((next, at) => at > from && next.by === line.by);
    const replies = from < 0 ? [] : after.slice(from, until < 0 ? undefined : until).filter(next => next.by !== "other");
    const answered = replies.some(reply => agreed(reply.text)), refused = !answered && replies.some(reply => answerOf(reply.text) === "no" || HEDGED.test(reply.text)), heard = by === "other" ? line.text : withCalls(line.text, by, names.calls), whole = people(canon(heard), by, names);
    // 標點留著看是不是在問；「好不好」「可以嗎」問的是前面那一小句
    const pieces = heard.split(/(?<=[，。？！；,?!;\n\s])/).filter(piece => piece.trim());
    const last = source.said[i - 1], split = (text: string, who: "her" | "him") => clausesOf(canon(withCalls(text, who, names.calls))).map(part => people(part, who, names));
    const clauses = by === "other" ? [] : split(line.text, by), earlier = last && last.by !== "other" ? split(last.text, last.by === "user" ? "her" : "him") : [];
    pieces.forEach((piece, at) => {
      const tag = pieces[at + 1]?.trim() ?? "";
      const asked = ASKING.test(people(piece, by, names)) || /要不要|一起.*[吧嗎]$/.test(piece) || (tag.length <= 6 && ASKING.test(tag));
      for (const part of clausesOf(piece)) {
        const plain = people(canon(part), by, names);
        out.push({ text: canon(part), plain, whole, by, raw: true, joke: Boolean(line.joke) || source.saidAs === "joke", asked, open: (asked && refused) || UNSURE_WORDS.test(part), waiting: asked && !answered && !refused, parts: clauses, earlier, source });
      }
    });
  });
  const written = withCalls(source.text, "him", names.calls, true);
  const parts = written.split(/[，,。；;！!\n]/).map(part => part.trim()).filter(Boolean);
  parts.forEach((part, i) => {
    const plain = people(canon(part), "him", names);
    const answered = parts.slice(i + 1, i + 3).some(next => { const said = /^U?(?:說|回|答|點頭|答應|同意)[了說：:「]*(.*)$/.exec(people(next, "him", names)); return said && !HEDGED.test(next) && !/[不沒]/.test(next) && (/點頭|答應|同意/.test(next) || agreed(said[1]) || /[想要]/.test(said[1])); });
    out.push({ text: canon(part), plain, whole: people(canon(written), "him", names), by: "him", raw: false, asked: ASKING.test(plain), open: ((ASKING.test(plain) || UNSURE_WORDS.test(part)) && !answered), source });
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
  // 「我不在的時候」只是說什麼時候
  const before = (at < 0 ? plain : plain.slice(0, at)).replace(/(?<=[UC].*)[UC][^UC]*?(?:時候|時(?!間|常)|之前|之後)/, "");
  if (/被|\u0001|[UC][和與][UC]/.test(before)) return undefined;
  for (let i = before.length - 1; i >= 0; i -= 1) if ((before[i] === "U" || before[i] === "C") && !HELPING.test(before.slice(0, i))) return before[i] as "U" | "C";
  return /[UC]/.test(before) ? undefined : fallback;
}
const WAITING = "看不出對方答應了沒有";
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
    if (hit.index < at && !claim.includes(hit[0]) && !HELPING.test(unit.text.slice(0, hit.index)) && !OWN_SUBJECT.test(unit.text.slice(hit.index, at))) return "原話說的是別人";
  }
  // 用稱呼說的、看不出是哪一個：不可能是這條寫的那個人才算錯
  const claimed = doer(claimPlain, shared), cut = unit.plain.indexOf(shared);
  const unknown = [...unit.plain.matchAll(UNKNOWN_CALL)].filter(hit => hit.index < cut && !claim.includes(hit[0]) && !HELPING.test(unit.plain.slice(0, hit.index)) && !/[UC]/.test(unit.plain.slice(hit.index, cut)));
  if (unknown.length) return unknown.every(hit => couldBe(hit[0], claimed)) ? CANT_TELL : "原話說的是別人";
  const asks = /問|約|邀|提議|想|考慮|說|[要叫請]我/.test(claim);
  // 她問、她提議的，寫成「她問、她想」可以；寫成說定了不行
  const said = directions(first(claim), "him", names, new RegExp(SPOKE.source, "g")).find(act => act.verb === "問");
  if (unit.raw && said && ASKING.test(unit.whole) && said.to === (unit.by === "her" ? "U" : "C")) return "問的人跟原話相反";
  const beyond = (unit.source.saidAs === "ask" || unit.source.saidAs === "guess") && !SOFT.test(claimPlain) && /想|要|打算|決定|準備|喜歡|約好|答應/.test(claim) && !/想|要|打算|決定|準備|喜歡|約好|答應/.test(unit.text);
  // 她問、她提議的，寫成「她問、她想」可以；她沒答應，寫成「她不想」也可以
  const asHeard = SOFT.test(claimPlain) || (unit.asked && /[不沒別]/.test(claim)) || (unit.raw && asks && !/打算|決定/.test(claim) && (/[UC]/.exec(claimPlain)?.[0] ?? (unit.by === "her" ? "U" : "C")) === (unit.by === "her" ? "U" : "C"));
  if ((beyond && unit.source.saidAs === "guess") || (unit.open && !asHeard)) return "原話只是在問或在猜，沒有說定";
  if (/[了過]/.test(claim) && !/想|要|打算|希望|準備/.test(claim) && new RegExp(`(?:想要?|希望|打算|如果)[^了過]{0,4}${shared.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(unit.text) && !/[了過]/.test(unit.text)) return "原話只是想，還沒做";
  return beyond || (unit.waiting && !asHeard) ? WAITING : "";
}

// ── 喜好 ──

/** 「我愛你」「超愛哥哥」是在說人，不是喜好；「超愛你做的布丁」才是 */
const NOT_A_PERSON = "(?![死慘上了]*(?:(?:[UC你妳您他她我們]|[\\uE010-\\uE013])(?!.{0,3}(?:做|煮|送|給|買|寫|唱|拍|的))|情|人|心|意|撒嬌))";
const LIKING = new RegExp(`[不沒](?:有|是)?(?:太|怎麼|很|那麼|這麼|特別)*喜歡|喜歡|[不沒](?:有|是)?(?:太|怎麼|很|那麼|這麼|特別)*愛${NOT_A_PERSON}|最愛${NOT_A_PERSON}|(?:超級?|好|很|真|太|非常|特別|一直都?|最)愛${NOT_A_PERSON}|(?<![可親戀])愛(?=[死慘上])${NOT_A_PERSON}|(?<![可親戀])愛(?=吃|喝|聽|看|玩|用|買|逛)|偏好|過敏|(?<![恐哪])怕(?!是)`);
const TASTE = (word: string) => /[不沒]/.test(word) ? "no" : /怕/.test(word) ? "fear" : /過敏/.test(word) ? "allergy" : "yes";
const PAST = /以前|之前|小時候|本來|原本|曾經/;
const THIS_TIME = /這次|今天|今晚|現在想|突然想|想[吃喝看玩買]/;

type Taste = { kind: string; object: string };
/** 這小句說她喜歡、討厭什麼；說的不是她就沒有 */
function tasteOf(plain: string, fallback?: "U" | "C"): Taste | null {
  const hit = LIKING.exec(plain);
  if (!hit || doer(plain, plain.slice(hit.index), fallback) !== "U") return null;
  // 「她說她朋友喜歡抹茶」：喜歡的是朋友，不是她
  const from = plain.lastIndexOf("U", hit.index), between = plain.slice(from + 1, hit.index);
  if (from >= 0 && [...plain.slice(from, hit.index).matchAll(THIRD)].some(one => one.index > 0 && !/[跟和與陪幫替對給][^，]*$/.test(between.slice(0, one.index - 1)))) return null;
  const after = plain.slice(hit.index + hit[0].length).replace(/^[死慘上]?(?:它|(?:這|那)(?:個|家|間|種|款|味|道)?)?[的了過吧啊耶喔哦啦]*(?:它|(?:這|那)(?:個|家|間|種|款|味|道)?$)?/, "");
  return { kind: TASTE(hit[0]), object: segments(after).join("").length ? after : plain.slice(0, hit.index) };
}
const sharesObject = (object: string, text: string) => segments(object).length === 0 || overlap(object, text).words.length >= 2 || (segments(object).join("").length <= 2 && segments(object).some(part => text.includes(part)));
/** 「好好吃」「真的耶」這種沒說是什麼東西的 */
const bareWords = (text: string) => segments(text).join("").replace(/[超好很真太棒香讚甜可愛漂亮好吃喝看聽玩耶喔哦啊呀欸啦嗯哇天]/g, "");

/** 她自己明講：回 yes／no；沒講過回空的 */
function declared(taste: Taste, unit: Unit): "yes" | "no" | "?" | "" {
  if (unit.joke || unit.by === "other" || (unit.raw && unit.by !== "her")) return "";
  const parts = unit.raw ? unit.parts ?? [] : unit.whole.split(/[，,。；;！!\n]/);
  const near = [...unit.earlier ?? [], ...parts], offset = near.length - parts.length;
  if (!sharesObject(taste.object, near.join("，"))) return "";
  let answer: "yes" | "no" | "?" | "" = "";
  for (const [i, part] of parts.entries()) {
    const theirs = tasteOf(part, unit.raw ? "U" : "U");
    if (!theirs || PAST.test(part) || ASKING.test(part) || UNSURE_WORDS.test(part) || (THIS_TIME.test(part) && !/一直|都|很|最|超/.test(part))) continue;
    const at = LIKING.exec(part)?.index ?? 0;
    if ([...part.matchAll(THIRD)].some(hit => hit.index < at && !part.slice(hit.index, at).includes("U"))) continue;
    if (unit.raw && /(?<![其吉])[他她牠](?![^UC]*[UC])/.test(part.slice(0, at))) continue;
    const called = [...part.slice(0, at).matchAll(UNKNOWN_CALL)].filter(hit => !/[UC]/.test(part.slice(hit.index, at)));
    if (called.length) { if (sharesObject(taste.object, part) && called.every(hit => couldBe(hit[0], "U"))) answer ||= "?"; continue; }
    // 「布丁超好吃 我超愛」：喜歡什麼在前一小句；「好好吃，超愛」再往前一句
    if (!segments(theirs.object).length) {
      let back = offset + i - 1;
      while (back >= 0 && bareWords(near[back]) === "") back -= 1;
      if (back >= 0 && !sharesObject(taste.object, near[back])) continue;
    }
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

/** 寫明了是在鬧、在逗 */
export const TEASING = /玩笑|說笑|逗[我你她他]|騙[我你她他]|鬧[我你她他]|鬧著/;
export const JOKED = "你那時候是在開玩笑";
const isReal = (source: GateSource) => !source.fiction && source.saidAs !== "joke" && source.known !== "story" && source.known !== "joke" && source.known !== "guess" && source.known !== "other" && !inStory(source.text, source.known === "self" || source.known === "user");
/** 寫明了是猜的、聽說的、故事裡的，就不算寫成真的 */
const marked = (claim: string, source: GateSource) => source.known === "guess" ? UNSURE_WORDS.test(claim) : source.known === "other" ? /聽說|有人說|聽.{0,4}說/.test(claim) : source.known === "joke" || source.saidAs === "joke" ? TEASING.test(claim) : inStory(claim);

const PROMISED = /(?:答應|約好|說好|講好|約定|約了|說定)(?!過?的)/;
/** 有在約、在打算的字 */
const PLANNED = /約|一起|答應|同意|說好|保證|承諾|發誓|決定|打算|準備|計畫|預定|下次|以後|之後|到時|明天|後天|今晚|週|周末|禮拜|星期|月|日|號|訂|買票|不再|戒|記得|點頭|勾|要|會|等|還沒/;

export type JudgeOptions = { block?: string; /** 喜好要數次數時，一起看以前記下的 */ history?: () => readonly GateSource[] };

const sentencesOf = (text: string) => text.split(/(?<=[。！？!?；;\n])/).filter(part => /[\p{L}\p{N}]/u.test(part));
/** 要存的這條，跟指到的來源比。一整句一整句看：寫反了、同一句裡又沒有別件對的事，才算那句錯 */
export function judge(claim: string, sources: readonly GateSource[], names: GateNames, { block, history = () => [] }: JudgeOptions = {}): Verdict {
  if (!sources.length) return { kind: "unsure", reason: "沒有來源" };
  const units = sources.flatMap(source => unitsOf(source, names));
  const first = (text: string) => names.char ? text.split(names.char).join("我") : text;
  let ok = false, best: { size: number; source: GateSource } | undefined, reason = "", unsettled = false;
  const bad: string[] = [];
  for (const sentence of sentencesOf(claim)) {
  let wrong = "", right = false, holds = false;
  for (const raw of withCalls(sentence, "him", names.calls, true).split(/[，,。；;！!？?\n]/).map(part => part.trim()).filter(Boolean)) {
    const text = canon(first(raw)), plain = people(text, "him", { ...names, char: undefined });
    const scored = units.map(unit => ({ unit, size: overlap(plain, unit.plain).size })).filter(item => item.size >= 2).sort((a, b) => b.size - a.size);
    if (scored[0] && scored[0].size > (best?.size ?? 0)) best = { size: scored[0].size, source: scored[0].unit.source };
    // 寫明是她在逗我：那句真的是在鬧就對得上
    // 只寫「她說…」的，存的時候會另外標成玩笑
    if (scored.some(({ unit }) => unit.joke) && (TEASING.test(claim) || /^[^，]{1,8}說(?!好)/.test(raw))) { holds = true; continue; }
    const taste = SOFT.test(plain) ? null : tasteOf(plain, block === "user_likes" ? "U" : undefined);
    if (taste) {
      const real = units.filter(unit => isReal(unit.source));
      // 整段都是鬧著說的（「我最討厭你了」）：只能寫成她鬧著說
      if (!real.length && units.some(unit => unit.joke)) { if (TEASING.test(claim) || /^[^，]{1,8}說(?!好)/.test(raw)) holds = true; else wrong ||= JOKED; continue; }
      // 後來說的算數
      const answers = real.map(unit => declared(taste, unit)).filter(Boolean), last = answers.at(-1);
      if (last === "?") continue;
      if (last === "yes") { holds = true; continue; }
      if (last === "no") { wrong ||= "跟你說的喜好相反"; continue; }
      // 每天、常常這樣的，或怕、過敏這種一個字都對不上的：程式看不出對不對，不當成錯
      if (real.some(unit => OFTEN.test(unit.whole)) || (taste.kind !== "yes" && !scored.length)) continue;
      if (taste.kind === "yes" && timesDone(taste.object, [...new Map([...history(), ...sources].map(source => [source.id, source])).values()], names) >= 2) { holds = true; continue; }
      wrong ||= "你沒有說過喜歡或討厭，也還沒在不同天出現過"; continue;
    }
    if (!scored.length) continue;
    const top = scored.filter(item => item.size >= scored[0].size * 0.7);
    const checked = top.map(({ unit }) => ({ unit, reason: (!isReal(unit.source) && !marked(claim, unit.source)) || (unit.raw && DREAMT.test(unit.whole) && inStory(unit.whole) && !inStory(claim)) ? "不是真的發生的事，或不是你說的" : against(text, plain, unit, names) }));
    // 鬧完又認真說了一次的，照認真的
    const kidding = units.reduce((found, unit, i) => unit.joke && unit.by === "her" && top.some(item => item.unit === unit) ? i : found, -1);
    if (kidding >= 0 && !units.some((unit, i) => i > kidding && unit.raw && !unit.joke && unit.by === "her" && top.some(item => item.unit === unit))) { wrong ||= JOKED; continue; }
    const fine = checked.find(item => !item.reason), asked = checked.some(item => item.reason === WAITING);
    if (!fine) { if (asked) unsettled = true; else if (!checked.some(item => item.reason === CANT_TELL)) wrong ||= checked[0].reason; continue; }
    if (PROMISED.test(raw) && !SOFT.test(plain) && top.every(({ unit }) => unit.open || unit.waiting || HEDGED.test(unit.whole))) {
      if (top.some(({ unit }) => unit.waiting)) unsettled = true; else wrong ||= "還沒有說好";
      continue;
    }
    holds = true;
    // 寫明是誰、對得上的一件事；「今天下班」這種只是在說什麼時候
    right ||= /[UC]/.test(plain);
  }
  ok ||= holds;
  // 同一句裡還有別件對的事：拆不乾淨，整句留著
  if (wrong && !right) { reason ||= wrong; bad.push(sentence); }
  }
  const wait = unsettled ? { unsettled: true as const } : {};
  if (bad.length) return { kind: "wrong", reason, source: best?.source, bad, ...wait };
  if (block === "promises" && unsettled) return { kind: "wrong", reason: "還沒有說好", source: best?.source, bad: [claim] };
  if (block === "promises" && best && !PLANNED.test(claim) && !PLANNED.test(best.source.text)) return { kind: "wrong", reason: "不是約定", source: best.source, bad: [claim] };
  return { kind: ok ? "ok" : "unsure", reason: ok ? "" : "看不出跟來源說的是同一件事", source: best?.source, ...wait };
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

/** 一段文字（核心、事件盒）：一整句一整句看，確定反了的整句拿掉，其他照留；不切半句，承諾和它說的那件事才會在一起。keep 裡已經有的那句不看 */
export function dropWrong(text: string, find: (text: string) => readonly GateSource[], names: GateNames, keep = ""): { text: string; removed: string[] } {
  const removed: string[] = [];
  const left = text.split(/(?<=[。！？!?\n])/).filter(sentence => {
    const plain = sentence.trim().replace(/^[-・•*\d.、\s]+/, "").replace(/[，。！？!?；;\s]+$/, "");
    if (plain.length < 4 || /^[【#]/.test(plain) || keep.includes(plain)) return true;
    const verdict = judge(plain, find(plain), names);
    if (verdict.kind !== "wrong" && !(verdict.unsettled && verdict.kind === "unsure")) return true;
    removed.push(sentence.trim());
    return false;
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
