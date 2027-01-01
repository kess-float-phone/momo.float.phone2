

import { factsConflict } from "./memory-same-thing";
import { UNKNOWN_CALL, couldBe, otherName, othersIn, withCalls, type Calls } from "./memory-calls";

/** 同一件事的常見說法：先換成一樣的字再比 */
const SYNONYMS: Array<[RegExp, string]> = [
  [/地鐵|地下鐵|MRT/gi, "捷運"], [/(?:搭乘|乘坐|乘|坐|搭)(?=捷運|公車|火車|高鐵|計程車|飛機|船)/g, "搭"], [/上下班|上班/g, "通勤"],
  [/單車|自行車/g, "腳踏車"], [/摩托車/g, "機車"], [/小黃|的士/g, "計程車"], [/叫做|名字是|名叫/g, "叫"],
  [/(?:星期|禮拜|周)(?=[一二三四五六日天末])/g, "週"], [/討厭|厭惡|受不了|不愛/g, "不喜歡"], [/婉拒|拒絕/g, "不要"], [/取消|不算數/g, "不要"],
];
export const canon = (text: string): string => SYNONYMS.reduce((out, [from, to]) => out.replace(from, to), text);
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

const AGAIN = "(?:都|又|老是|一直|還)?", TO_OTHERS = "(?:跟|和|對)(?![我你妳])[^，。我]{1,6}", SAYS_ME = "(?:說|講|以為|猜)我";
const TOLD = new RegExp(`(?<![跟和對給向])(?:朋友|同事|同學|鄰居|親戚|別人|人家|大家|[他她]們|有人|室友|客戶|[他她])${AGAIN}(?:${TO_OTHERS})?${SAYS_ME}|^我?(?:媽媽?|爸爸?|[哥弟姊姐妹]{1,2}|奶奶|爺爺|外[婆公]|阿姨|叔叔|舅舅|老師|老闆|主管|老公|老婆|男友|女友|家人)${AGAIN}${TO_OTHERS}${SAYS_ME}`);
/** 別人說她怎樣：「我媽跟親戚說我在醫院上班」「同事都以為我單身」。不是她自己說的 */
export const toldByOthers = (clause: string): boolean => { const name = otherName(clause); return TOLD.test(clause) || (Boolean(name) && new RegExp(`${name}${AGAIN}(?:${TO_OTHERS})?${SAYS_ME}`).test(clause)); };

/** 「好累」「想睡」「有點煩」開頭的字像答應，說的是別的事 */
const YES = /^(?:好+(?=$|[噠滴啊呀喔哦啦的吧呢嘛了耶欸唷喲噢呦哇就那我你妳您謝約週周明今去來]|沒問題)|嗯|恩|對(?![不面方付著])|可以|ok|yes|行(?![程李為])|要(?![死命睡不是])|沒問題|沒錯|當然|是(?![喔哦嗎誰啥])|會(?![累痛怕冷不])|想(?![睡吐哭死不])|有(?![點夠事病誰嗎])|可(?![惜憐怕惡是能]))/i;
const NO = /^(?:不(?!錯|客氣)|沒(?!問題|關係|錯)|別|免|算了|才不|no)/i;
const PARTICLE = "[啊呀喔哦啦的吧呢嘛了耶欸唷喲噢呦哇噠滴]*";
/** 答完用標點或空白隔開，後面接著問別的：「好啊，幾點？」 */
const ANSWERED = new RegExp(`^\\s*((?:好+|嗯+|恩+|對|可以|ok|yes|行|要|沒問題|沒錯|當然|是|會|想|有|可|不要|不行|不用|不了|算了|沒空|才不要|no)${PARTICLE})[^\\p{L}\\p{N}?？]+(?=[\\p{L}\\p{N}])(?!嗎|吧|呢)`, "iu");
/** 沒隔開也看得出來：「好啊你呢？」 */
const ANSWERED_THEN = new RegExp(`^\\s*((?:好|可以|行|要|沒問題|當然)[啊呀喔哦啦耶欸唷喲噢呦哇]+)(?=[那你妳我幾哪約什怎])`, "u");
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
