// lib/memory-stance.ts — 核對出處用：她那句話撐不撐得起這條記憶。只看字，不打 API。
// 看四件事：肯定還是否定、誰對誰做、說的是不是別人、後來有沒有改口。分不出來的不當成有根據，交給待核對清單。

export type Speaker = "her" | "him";
/** him＝他的話或記憶裡的句子（「我」是他）；her＝她的話（「我」是她） */
type Said = { text: string; speaker: Speaker; /** 她回了「不要」這種：那句的意思要反過來 */ flip?: boolean };
type Names = { user: string; she: string; /** 兩個人平常互相的稱呼 */ calls?: Calls };

import { factsConflict } from "./memory-same-thing";
import { UNKNOWN_CALL, couldBe, otherName, othersIn, withCalls, type Calls } from "./memory-calls";

/** 同一件事的常見說法：先換成一樣的字再比 */
const SYNONYMS: Array<[RegExp, string]> = [
  [/地鐵|地下鐵|MRT/gi, "捷運"], [/(?:搭乘|乘坐|乘|坐|搭)(?=捷運|公車|火車|高鐵|計程車|飛機|船)/g, "搭"], [/上下班|上班/g, "通勤"],
  [/單車|自行車/g, "腳踏車"], [/摩托車/g, "機車"], [/小黃|的士/g, "計程車"], [/叫做|名字是|名叫/g, "叫"],
  [/(?:星期|禮拜|周)(?=[一二三四五六日天末])/g, "週"], [/討厭|厭惡|受不了|不愛/g, "不喜歡"], [/婉拒|拒絕/g, "不要"], [/取消|不算數/g, "不要"],
];
export const canon = (text: string): string => SYNONYMS.reduce((out, [from, to]) => out.replace(from, to), text);

/** 長得像否定、其實不是；「要不要」是在問 */
const NOT_NEGATION = /(.)[不沒]\1|不(?:利|公平|合理|合適|好|當|實|必要|舒服|安|滿|便)的|沒(?:動靜|反應|消息|聲音|回音|道理)|不錯|不過|不只|不但|不僅|不管|不論|不小心|忍不住|差不多|不好意思|對不起|不客氣|沒問題|沒關係|沒錯|沒想到|不得不|不是不|沒有不/g;
const NEGATION = /不|沒|未|別|無法/;
/** 「要不要去」當成「要去」：是在問，不是否定 */
export const clausesOf = (text: string) => text.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, "，").replace(/(.)[不沒]\1/g, "$1").split(/[，,。.；;！!？?、\n～~…]|但是|可是|不過|而且|所以|因為|但/).map(part => part.replace(/\s+/g, "")).filter(Boolean);
/** 只有這些字一樣，不算在講同一件事 */
const EVERYDAY = /^(?:今天|明天|昨天|後天|現在|剛剛|剛才|時候|我們|你們|他們|自己|一起|一個|這個|那個|什麼|怎麼|沒有|可以|知道|覺得|還是|已經|真的|對方|要去|想要|要不|不要|[上下這]?(?:週|周|星期|禮拜)[一二三四五六日天末]?|\d+[月日號點]?)$/;

type Run = { text: string; a: number; b: number };
/** 兩句最長的一段一樣的字 */
export function longestRun(a: string, b: string): Run | null {
  let best: Run | null = null;
  for (let i = 0; i < a.length; i += 1) for (let j = 0; j < b.length; j += 1) {
    let n = 0;
    while (i + n < a.length && a[i + n] === b[j + n]) n += 1;
    if (n >= 2 && n > (best?.text.length ?? 0) && !EVERYDAY.test(a.slice(i, i + n))) best = { text: a.slice(i, i + n), a: i, b: j };
  }
  return best;
}
/** 她明講「是 A 不是 B」「不是 B 是 A」：說的是什麼、對的是什麼、錯的是什麼 */
export function flatNot(line: string): { about: string; right: string; wrong: string } | null {
  const text = canon(line).replace(/[啦喔哦呀啊耶呢]|才對/g, ""), WORD = "[^，。；！？、,.;!?\\s是不]";
  const a = new RegExp(`(?:^|[，。；！？,.;!?\\s])(${WORD}*)是(${WORD}{1,8})[，,\\s]*不是(${WORD}{1,8})(?=$|[，。；！,.;!\\s])`).exec(text);
  if (a) return { about: a[1], right: a[2], wrong: a[3] };
  const b = new RegExp(`(?:^|[，。；！？,.;!?\\s])(${WORD}*)不是(${WORD}{1,8})[，,、\\s]*(?:而|應該|其實)?是(${WORD}{1,8})(?=$|[，。；！,.;!\\s])`).exec(text);
  return b ? { about: b[1], right: b[3], wrong: b[2] } : null;
}
/** 那一段前後有沒有否定（段裡面的兩邊一樣，不用看） */
const negatedAround = (clause: string, at: number, size: number): boolean => {
  const marked = clause.replace(NOT_NEGATION, whole => "\u0001".repeat(whole.length));
  // 「不X的規定」是在形容那個東西，不是說沒做；後面隔了一件別的事的也不算
  const before = marked.slice(Math.max(0, at - 4), at).replace(/^.*的/, "");
  return NEGATION.test(before) !== NEGATION.test(marked.slice(at + size, at + size + 3));
};

const PERSON = /朋友|同事|同學|媽|爸|哥|弟|姊|姐|妹|老師|老闆|主管|室友|鄰居|奶奶|爺爺|外婆|外公|阿姨|叔叔|舅舅|男友|女友|老公|老婆|客戶|家人|大家|別人|人家|他們|她們|他|她|(?:小|阿|老)[\u4e00-\u9fff](?=喜歡|不|很|愛|怕|要|想|說|會|有|在|去|也|最)/g;
/** 她的話裡，那件事是別人的：「我朋友喜歡抹茶」 */
function aboutSomeoneElse(clause: string, at: number, claim: string, names: Names): boolean {
  const before = clause.slice(0, at + 1);
  // 看不出是在叫誰的稱呼：不可能是這條寫的那個人才算別人
  // 「小滿說我煮的湯好好喝」講的是我，不是小滿
  const plain = asPeople(claim, "him", names);
  const who = (/^U[^UC，]{0,3}(?:說|講|覺得|誇|稱讚)(?=[^，]*?([UC]))/.exec(plain)?.[1] ?? /[UC]/.exec(plain)?.[0]) as "U" | "C" | undefined;
  for (const hit of before.matchAll(UNKNOWN_CALL)) if (hit.index < at && !claim.includes(hit[0]) && !before.slice(hit.index).includes("我") && !/[跟和陪幫替與找約送給]$/.test(before.slice(0, hit.index)) && !couldBe(hit[0], who)) return true;
  for (const hit of before.matchAll(PERSON)) {
    if (hit.index >= at) continue;
    if (/[跟和陪幫替與找約送給]$/.test(before.slice(0, hit.index)) || before.indexOf("我", hit.index + hit[0].length) >= 0 || claim.includes(hit[0])) continue;
    return true;
  }
  return false;
}

const AGAIN = "(?:都|又|老是|一直|還)?", TO_OTHERS = "(?:跟|和|對)(?![我你妳])[^，。我]{1,6}", SAYS_ME = "(?:說|講|以為|猜)我";
const TOLD = new RegExp(`(?<![跟和對給向])(?:朋友|同事|同學|鄰居|親戚|別人|人家|大家|[他她]們|有人|室友|客戶|[他她])${AGAIN}(?:${TO_OTHERS})?${SAYS_ME}|^我?(?:媽媽?|爸爸?|[哥弟姊姐妹]{1,2}|奶奶|爺爺|外[婆公]|阿姨|叔叔|舅舅|老師|老闆|主管|老公|老婆|男友|女友|家人)${AGAIN}${TO_OTHERS}${SAYS_ME}`);
/** 別人說她怎樣：「我媽跟親戚說我在醫院上班」「同事都以為我單身」。不是她自己說的 */
export const toldByOthers = (clause: string): boolean => { const name = otherName(clause); return TOLD.test(clause) || (Boolean(name) && new RegExp(`${name}${AGAIN}(?:${TO_OTHERS})?${SAYS_ME}`).test(clause)); };
/** 搬的是書、行李，不是她搬家 */
export const movesThings = (clause: string): boolean => /把(?!我|家)[^，。]{1,8}搬|(?:書|行李|東西|家具|箱子|衣服|電腦|鋼琴|貨|雜物|包裹|車|床|桌|櫃)[^，。我]{0,4}搬/.test(clause);

const TOWARD = /接|載|送|陪|等|帶|教|借|還|請|找|幫|給|約|餵|照顧/g;
/** 誰跟誰說 */
export const SPOKE = /問|告訴|提醒|答應|拜託|安慰|邀請?|勸/g;
/** 把兩個人換成一樣的記號：U 是她、C 是他；我們、自己不算 */
export function asPeople(raw: string, speaker: Speaker, { user, she }: Names): string {
  const clause = raw.replace(/[我你妳]們|自己/g, "\u0001").split(user || "\u0000").join("U").replace(/使用者|對方/g, "U").replace(/我/g, speaker === "her" ? "U" : "C").replace(/[你妳您]/g, speaker === "her" ? "C" : "U");
  return speaker === "him" && she ? clause.split(she).join("U") : clause;
}
type Act = { verb: string; by?: string; to: string };
/** 誰對誰做 */
export function directions(text: string, speaker: Speaker, names: Names, verbs: RegExp = TOWARD): Act[] {
  return clausesOf(text).flatMap(raw => {
    const clause = asPeople(raw, speaker, names);
    const acts = (part: string): Act[] => [...part.matchAll(verbs)].flatMap(hit => {
      const to = part[hit.index + hit[0].length];
      if (to !== "U" && to !== "C") return [];
      const by = [...part.slice(0, hit.index)].reverse().find(char => char === "U" || char === "C");
      return [{ verb: hit[0], ...(by && by !== to ? { by } : {}), to }];
    });
    const verb = new RegExp(verbs.source);
    // 「我被你送回家」「我把她送回家」：前後對調過，照意思看
    const passive = /([UC])?[^UC]*被([UC])(.*)/.exec(clause), moved = passive ? null : /([UC])?[^UC]*把([UC])(.*)/.exec(clause);
    const hit = passive ?? moved, did = hit && verb.exec(hit[3])?.[0];
    if (hit && did) return [passive ? { verb: did, by: hit[2], to: hit[1] ?? (hit[2] === "U" ? "C" : "U") } : { verb: did, ...(hit[1] ? { by: hit[1] } : {}), to: hit[2] }];
    return acts(clause);
  });
}

/** 那句話跟這條記憶衝突的原因；沒有衝突回空的。只看誰對誰、是不是別人的事、日期和數量，不猜意思是不是相反 */
export function conflictWith(raw: string, heard: Said, names: Names): string {
  const claim = withCalls(raw, "him", names.calls, true), said = names.calls ? { ...heard, text: withCalls(heard.text, heard.speaker, names.calls) } : heard;
  const mine = directions(claim, "him", names), theirs = directions(said.text, said.speaker, names);
  for (const one of mine) {
    const same = theirs.filter(other => other.verb === one.verb);
    if (same.length && !same.some(other => other.to === one.to && (!one.by || !other.by || one.by === other.by))) return "誰對誰做跟你說的相反";
  }
  const own = [names.user, ...names.calls?.her ?? []], heardClauses = clausesOf(said.text), others = said.speaker === "her" ? othersIn(heardClauses, own, names.calls?.others) : [], fixed = flatNot(said.text);
  /** 「不是週五 是週六」：核對日期、數量時看對的那個 */
  const meant = (other: string) => fixed ? canon(other).replace(fixed.wrong, fixed.right) : other;
  for (const clause of clausesOf(claim)) {
    const runs = heardClauses.flatMap(other => { const run = longestRun(clause, other); return run ? [{ run, other }] : []; });
    const size = Math.max(0, ...runs.map(({ run }) => run.text.length));
    const best = runs.filter(({ run }) => run.text.length === size);
    if (!best.length) continue;
    const notHers = (other: string) => { const name = others[heardClauses.indexOf(other)]; return Boolean(name && !raw.includes(name)) || (toldByOthers(other) && !/說|講|以為/.test(raw)) || (/搬/.test(clause) && movesThings(other) && !movesThings(clause)); };
    if (said.speaker === "her" && best.every(({ run, other }) => notHers(other) || aboutSomeoneElse(other, run.b, clause, names))) return "那句說的是別人";
    // 講的是同一件事，星期、日期、時間或數量卻不一樣：「買了一件」撐不起「買了十件」
    if (!said.flip && best.every(({ other }) => factsConflict(clause, meant(other)))) return "日期或數量跟你說的不一樣";
  }
  return "";
}

/**
 * 兩條都已經寫好的句子，一條肯定、一條否定：「喜歡香菜」和「不喜歡香菜」。
 * 只給去重、更正、她手動改過的那條用（不能併、不能蓋掉）；拿原話核對時不用，數否定詞猜不準原話的意思。
 */
export function contradicts(raw: string, heard: Said, names: Names): string {
  const clash = conflictWith(raw, heard, names);
  if (clash) return clash;
  const claim = withCalls(raw, "him", names.calls, true), said = names.calls ? withCalls(heard.text, heard.speaker, names.calls) : heard.text, fixed = flatNot(said), others = clausesOf(said);
  for (const clause of clausesOf(claim)) {
    const runs = others.flatMap(other => { const run = longestRun(clause, other); return run ? [{ run, other }] : []; }), size = Math.max(0, ...runs.map(({ run }) => run.text.length));
    if (!runs.length || (fixed && canon(raw).includes(fixed.right) && !canon(raw).includes(fixed.wrong))) continue;
    if (runs.filter(({ run }) => run.text.length === size).every(({ run, other }) => negatedAround(clause, run.a, size) !== negatedAround(other, run.b, size))) return "意思相反";
  }
  return "";
}

/** 「好累」「想睡」「有點煩」開頭的字像答應，說的是別的事 */
const YES = /^(?:好+(?=$|[噠滴啊呀喔哦啦的吧呢嘛了耶欸唷喲噢呦哇就那我你妳您謝約週周明今去來]|沒問題)|嗯|恩|對(?![不面方付著])|可以|ok|yes|行(?![程李為])|要(?![死命睡不是])|沒問題|沒錯|當然|是(?![喔哦嗎誰啥])|會(?![累痛怕冷不])|想(?![睡吐哭死不])|有(?![點夠事病誰嗎])|可(?![惜憐怕惡是能]))/i;
const NO = /^(?:不(?!錯|客氣)|沒(?!問題|關係|錯)|別|免|算了|才不|no)/i;
const PARTICLE = "[啊呀喔哦啦的吧呢嘛了耶欸唷喲噢呦哇噠滴]*";
/** 答完用標點或空白隔開，後面接著問別的：「好啊，幾點？」 */
const ANSWERED = new RegExp(`^\\s*((?:好+|嗯+|恩+|對|可以|ok|yes|行|要|沒問題|沒錯|當然|是|會|想|有|可|不要|不行|不用|不了|算了|沒空|才不要|no)${PARTICLE})[^\\p{L}\\p{N}?？]+(?=[\\p{L}\\p{N}])(?!嗎|吧|呢)`, "iu");
/** 沒隔開也看得出來：「好啊你呢？」 */
const ANSWERED_THEN = new RegExp(`^\\s*((?:好|可以|行|要|沒問題|當然)[啊呀喔哦啦耶欸唷喲噢呦哇]+)(?=[那你妳我幾哪約什怎])`, "u");
/** 先短短答了、後面只接一小句問話（「行，那約幾點？」）：拿出她答的那幾個字 */
export function answerBeforeQuestion(text: string): string {
  const head = /[?？]|嗎/.test(text) ? ANSWERED.exec(text) ?? ANSWERED_THEN.exec(text) : null;
  return head && text.slice(head[0].length).replace(/[^\p{L}\p{N}]/gu, "").length <= 6 ? head[1] : "";
}
/** 應了一聲之後才說的拒絕：「嗯，我不要」「好啊才怪」 */
const REFUSED_AFTER = new RegExp(`^(?:才怪|我(?:才|真的)?不(?:要|想|行|用|去|可以)${PARTICLE}$)`);
/** 她的短答是答應、拒絕，還是看不出來 */
export function answerOf(text: string): "yes" | "no" | "" {
  if (/[?？]|嗎|(.)[不沒]\1/.test(text)) {
    // 「可以嗎？」「是不是」是在反問，不是答應；先答了才問別的，照她答的算
    const head = ANSWERED.exec(text) ?? ANSWERED_THEN.exec(text);
    if (!head) return "";
    const answer = answerOf(head[1]);
    return answer === "yes" && NO.test(text.slice(head[0].length)) ? "" : answer;
  }
  const said = text.replace(/[\s\p{P}\p{S}]+/gu, "");
  if (NO.test(said)) return "no";
  if (!YES.test(said)) return "";
  // 「嗯不要」「可以不要」「好吧算了」：前面只是應一聲，意思在後面
  const rest = said.replace(/^(?:嗯|恩|喔|哦|啊|好[吧啊喔的]+|好(?=算了)|對(?!不起)|可以|ok|行|是|當然(?!不介意))+/i, "");
  return rest !== said && (NO.test(rest) || REFUSED_AFTER.test(rest)) ? "no" : "yes";
}

/** 寫成答應、約好 */
export const AGREED = /答應|同意|約好|說好|講好|約定/;
const DATES = /(?:[上下這]個?)?(?:週|周|星期|禮拜)[一二三四五六日天末]|今天|明天|後天|昨天|今晚|明晚|早上|上午|中午|下午|晚上|\d+[月日號點\/:]\d*/g;
export const withoutDates = (text: string): string => text.replace(DATES, "|");
/** 兩句（日期不算）最長有幾個字一樣 */
export const sharedLength = (a: string, b: string): number => Math.max(0, ...clausesOf(withoutDates(a).replace(/\|/g, "，")).flatMap(one => clausesOf(withoutDates(b).replace(/\|/g, "，")).map(other => longestRun(one, other)?.text.length ?? 0)));
/** 除了日期，還有沒有講到同一件事 */
export const sharesMatter = (a: string, b: string): boolean => clausesOf(withoutDates(a).replace(/\|/g, "，")).some(one => clausesOf(withoutDates(b).replace(/\|/g, "，")).some(other => longestRun(one, other) !== null));

const CHANGED = /改(?:成|到|去|約|了|在)|換(?:成|到|去)|更正|說錯|不(?:去|約|是)了|別去|算了/;
const PLAN = /約|等|去|見|接|到|搭|集合|碰面/;
/** 後面那句是在改前面說好的事，而這條記憶還照舊的寫 */
export function changedLater(claim: string, later: string): boolean {
  if (!CHANGED.test(later) || /改|後來|本來|原本|取消|換/.test(claim) || !PLAN.test(claim)) return false;
  const target = /(?:改|換)(?:成|到|去|約|在)?([\u4e00-\u9fff]{2,4})/.exec(later.replace(/改了|換了/g, "，"))?.[1];
  if (target && claim.includes(target.slice(0, 2))) return false;
  // 講到同一件事；或是你們見面的約，後面說「改去、改到」但沒再提一次原本的地方
  return sharesMatter(claim, later) || (Boolean(target) && /改(?:去|到|約|在)/.test(later) && /約|見面|等|接|集合|碰面/.test(claim) && claim.includes("我"));
}

/** 「我知道她怕打雷」：說的還是她的事；「我問過她怕不怕打雷」不是 */
export function claimsToKnow(text: string, { user, she }: Names): boolean {
  const who = [user, "對方", ...(she ? [she] : [])].map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.split(/[，,。；;！!？?\n]/).some(clause => !/(.)[不沒]\1|還是/.test(clause) && new RegExp(`(?<![不想])(?:知道|曉得|記得|記住|記下|發現|看出來?|看得出來?|原來|明白|確定|了解|確認|得知|聽說|聽到|注意到|覺得|認為|相信|感覺)[^問]{0,6}(?:${who})`).test(clause));
}
