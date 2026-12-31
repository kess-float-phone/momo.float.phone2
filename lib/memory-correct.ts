// lib/memory-correct.ts — 她改口時怎麼改舊的那條：真的在講同一件事才換，沒被新的取代的小句留著，看不準就兩條都留。
// 模型指的代號和寫的新句子都不直接信，程式自己核對。只看字，不打 API。
import { factsConflict } from "./memory-same-thing";
import { canon, flatNot, longestRun, movesThings } from "./memory-stance";
import { otherName, withCalls, type Calls } from "./memory-calls";
import { plainlySaid, saysSerious } from "./her-corrections";

/** 哪一句都會有的字、「改了」「其實」這種只說有變的字、「喜歡」這種說法：一樣也不代表在講同一件事 */
const COMMON = /不?喜歡|最愛|偏好|想要|覺得|取消|改[到成為約]|換成|記錯|說錯|其實|現在|後來|不用|[的了在是有要去她他我你妳說小把這那個不沒很都也就還跟和會吃喝到上下一好又再想來最愛人怕\s\p{P}]/gu;
const DATE = /(?:[上下這]個?)?(?:週|周|星期|禮拜)[一二三四五六日天末]|今天|明天|後天|昨天|今晚|明晚|[\d一二三四五六七八九十]+[月日號點](?:[\d一二三四五六七八九十]+[日號分])?(?:半)?/g;
const CUE = /記錯|說錯|搞錯|弄錯|寫錯|不對|不是|改[成到約去在]|換成|其實|更正|才對|才是|取消|不[去要]了/;

const datesOf = (text: string) => text.match(DATE) ?? [];
const chars = (text: string) => new Set(text);
const shared = (a: string, b: string) => { const other = chars(b); return [...chars(a)].filter(char => other.has(char)).length; };

/** 一個人只住一個地方：「住台北」和「現在住高雄」是同一件事。說的是別人、或只是暫時住的不算 */
const HOME = /(?<!把[^，。]{1,8})搬[到去回](?![^，。]{0,6}(?:公司|辦公室|教室|座位))|住(?!院|宿|[^，。]{0,6}(?:飯店|旅館|民宿|酒店|朋友家|幾天|一晚|[兩三四五]天))/;
const RELATIVE = /媽|爸|哥|姊|姐|弟|妹|爺|奶|外[婆公]|叔|姨|朋友|同事|同學|室友|鄰居/;
const bothHome = (a: string, b: string) => { const x = HOME.exec(a), y = HOME.exec(b); return Boolean(x && y && !RELATIVE.test(a.slice(0, x.index)) && !RELATIVE.test(b.slice(0, y.index))); };

/** 換了工作，原本在哪裡上班就是以前的事 */
const JOB = /在[^，。]{1,12}(?:上班|工作|打工|任職)/, NEW_JOB = /換[^，。]{0,3}(?:工作|公司|老闆)|換[到去成][^，。]{1,10}(?:上班|工作|打工|任職)|離職|跳槽|新工作/;
/** 她喜不喜歡他：嘴上說反話太常見，沒強調是認真的就不改 */
const FOR_HIM = /(?:喜歡|愛|討厭|在乎|在意|想念|想)(?:上|死|著|過)?我(?![的做煮送講說唱買寫們])/;
/** 寫成她討厭他、他是討厭鬼：後面還有別的（「討厭我抽菸」）是真的在說那件事 */
const AGAINST_HIM = /(?:(?:討厭|恨|受不了|[不沒](?:有|再|太|怎麼)*(?:喜歡|愛|在乎|在意|想))(?:上|死|著|過)?我|我[^，,。！!；;]{0,3}(?:討厭鬼|討人厭|[很真好最超]討厭))(?=$|[了，,。！!；;（啦])/;
export type Him = { name: string; calls?: Calls };
/** 他的名字、{{char}}、從名字來的小名（阿澈、澈澈）、她平常叫他的稱呼，都換成「我」再看。只拿來判斷，不改要存的字 */
export function asMe(text: string, him?: Him): string {
  if (!him) return text;
  let out = text.split("{{char}}").join("我"), given = "";
  if (him.name) { out = out.split(him.name).join("我"); given = /^\p{Script=Han}{2,4}$/u.test(him.name) ? him.name.slice(him.name.length > 2 ? -2 : -1) : ""; }
  if (given) out = out.replace(new RegExp(`((?:討厭|恨|受不了|喜歡|愛|在乎|在意|想念?|覺得|說)(?:上|死|著|過)?)(?=[^，,。]{2})[阿小老]?[${given}]{1,2}[哥寶仔]?(?=$|[了，,。！!；;（啦是很真好最超])`, "u"), "$1我");
  return withCalls(out, "him", him.calls, true);
}
export const againstHim = (text: string, him: Him): boolean => AGAINST_HIM.test(asMe(text, him));

/** 說的是舊的那條裡的東西嗎：「豆豆是…」「我養的是…」；說的是別人、別的東西就不是 */
function aboutSame(about: string, old: string): boolean {
  if (/[他她牠它]|朋友|[那這]個人/.test(about) || (RELATIVE.test(about) && !RELATIVE.test(old))) return false;
  const core = about.replace(/我|你|妳|的|了|其實|記錯|說錯|搞錯|弄錯|應該/g, "");
  return !core || [...core].filter(char => old.includes(char)).length * 2 > core.length;
}

/** 她自己講出來、可以拿去換掉舊記憶的那幾句：認真說的、裡面有新的那件事。沒有就是空的 */
export function firmWords(old: string, next: string, said: readonly string[], him?: Him): string[] {
  if ((FOR_HIM.test(asMe(old, him)) || FOR_HIM.test(asMe(next, him)) || AGAINST_HIM.test(asMe(next, him))) && !said.some(saysSerious)) return [];
  if (bothHome(old, next) && said.every(line => movesThings(line) || !HOME.test(line))) return [];
  const before = canon(old), after = canon(next).replace(/（[^）]*）/g, "").replace(/[^\p{L}\p{N}]/gu, "");
  // 新的那條比舊的多出來的字，她那句裡要真的有
  const news = Array.from({ length: Math.max(0, after.length - 1) }, (_, i) => after.slice(i, i + 2)).filter(pair => !before.includes(pair) && [...pair].some(char => !before.includes(char)));
  return said.filter(line => {
    const words = canon(plainlySaid(line, next)), not = flatNot(line);
    if (not && !aboutSame(not.about, before)) return false;
    if (not && before.includes(not.wrong) && after.includes(not.right) && !before.includes(not.right)) return words.includes(not.right);
    return news.some(pair => words.includes(pair));
  });
}

/** 舊的切成一件一件事：「去台中｜順便幫媽媽拿藥」 */
const piecesOf = (text: string) => text.split(/(?<=[，,。；;！!\n])|(?=順便|順道|然後|並且|還要)|(?<=[\p{Script=Han}]{5})(?=幫|陪)/u).filter(part => part.trim());

/** 沒標點連著寫的兩件事：「週六去看展週六要看牙醫」從第二個日期切開；「週五到週日」「週六晚上」是同一段 */
const DAYS = /(?<![到至或和跟與、～~\-改上下這])(?=(?:[上下這]個?)?(?:週|周|星期|禮拜)[一二三四五六日天末]|今天|明天|後天)/u;
const splitDays = (piece: string): string[] => {
  const out: string[] = [];
  for (const part of piece.split(DAYS)) {
    const last = out.at(-1);
    if (last !== undefined && /[\p{Script=Han}]{3}$/u.test(last.replace(DATE, "|")) && datesOf(last).length && part.replace(DATE, "").replace(/[，,。；;！!\s]/g, "").length >= 3) out.push(part);
    else out[Math.max(0, out.length - 1)] = (last ?? "") + part;
  }
  return out;
};
/** 接著上一件說的：「看完要買蛋糕」「之後去散步」。「看完」的看，上一件裡要真的有 */
const continues = (piece: string, before: string): boolean => {
  const text = piece.replace(DATE, "").replace(/^[\s早中下晚傍上午]+/, ""), done = /^(\p{Script=Han})完/u.exec(text);
  return done ? before.includes(done[1]) : /^(?:之後|結束|然後|接著|順便|順道|回來|回程|出來)/.test(text);
};

/** 回改好的整條；不是同一件事、或看不準的回 null。said：她改口的那幾句 */
export function correctedText(old: string, next: string, said: readonly string[], names: readonly string[] = [], him?: Him): string | null {
  const plain = (text: string) => names.filter(Boolean).reduce((out, name) => out.split(name).join(""), canon(text).replace(/（[^）]*）/g, ""));
  const bare = (text: string) => plain(text).replace(DATE, "").replace(COMMON, "");
  // 舊的和新的說的不是同一個人：「阿凱養了一隻狗」換不掉她養的貓
  const [mine, theirs] = [old, next].map(text => otherName(text, names, him?.calls?.others) || (new RegExp(`^(?!我)[^，。]{0,6}?(${RELATIVE.source})(?!$|[，。])`).exec(text)?.[1] ?? ""));
  if ((theirs && !old.includes(theirs) && !RELATIVE.test(old)) || (mine && !next.includes(mine) && !RELATIVE.test(next) && names.some(name => name && next.startsWith(name)))) return null;
  const olds = piecesOf(old).flatMap(splitDays), news = piecesOf(next), cue = CUE.test(next) || said.some(line => CUE.test(line));
  /** 她改口時自己提到了舊的說法：「是週六去南港，不是週五去北港」 */
  const mentioned = (piece: string) => said.some(line => /不是|不對|[記說搞弄寫]錯|改[成到約去在]/.test(line) && [...chars(bare(piece))].some(char => !next.includes(char) && line.includes(char)));
  const same = (piece: string, one: string): boolean => {
    if (FOR_HIM.test(asMe(piece, him)) && FOR_HIM.test(asMe(one, him))) return true;
    const a = bare(piece), b = bare(one), before = datesOf(piece), after = datesOf(one);
    // 「改成週六」：只寫了日期，其他都沒提
    if (!b) return cue && before.length === 1 && after.length === 1 && Boolean(a);
    if (!a) return cue && factsConflict(plain(piece), plain(one));
    if (bothHome(piece, one) || (JOB.test(piece) && NEW_JOB.test(next) && !RELATIVE.test(piece))) return true;
    const count = shared(a, b), ratio = count / Math.min(chars(a).size, chars(b).size);
    // 「我是有妹妹 不是弟弟」：舊的、新的她都說到了
    if (said.some(line => { const not = /不是[^，。；！？\s]*/.exec(canon(line))?.[0]; return Boolean(not && longestRun(a, not) && longestRun(b, canon(line).replace(not, ""))); })) return true;
    if (count >= 2 && (ratio > 0.5 || (cue && ratio >= 0.4 && longestRun(a, b) !== null))) return true;
    if (count >= 1 && ratio === 1 && (cue || factsConflict(piece, one))) return true;
    return count >= 1 && mentioned(piece);
  };
  const replaced = olds.map(piece => news.some(one => same(piece, one)));
  if (!replaced.some(Boolean)) return null;
  // 被改掉的說法：留下的小句裡有它，就是還在講錯的
  const wrong = olds.filter((_, i) => replaced[i]).flatMap(piece => bare(piece).match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter(word => ![...word].some(char => next.includes(char)));
  const oldDates = [...new Set(olds.filter((_, i) => replaced[i]).flatMap(datesOf))], newDates = datesOf(next);
  const redate = (piece: string) => oldDates.length === 1 && newDates.length === 1 ? piece.split(oldDates[0]).join(newDates[0]) : piece;
  // 跟著改日期的只有同一件事：一句接一句往下看，中間換了別件就停。分不出來的不動
  const together: boolean[] = [];
  olds.forEach((piece, i) => together.push(replaced[i] || Boolean(together[i - 1] && continues(piece, olds.slice(0, i).reverse().find((_, back) => replaced[i - 1 - back]) ?? ""))));
  const onlyDate = (piece: string) => [...chars(bare(piece))].some(char => !next.includes(char)) && ![...chars(bare(next))].some(char => !old.includes(char)) && oldDates.length === 1 && newDates.length === 1 && oldDates[0] !== newDates[0];
  const out: string[] = [];
  let put = false;
  olds.forEach((piece, i) => {
    if (replaced[i]) {
      // 同一件事的第二句，還寫了別的（「週五看完牙醫要買蛋糕」）：留著，只換日期
      if (put) { if (onlyDate(piece)) out.push(redate(piece)); return; }
      put = true;
      // 「我養的是貓不是狗」：只換掉說錯的那個字，叫什麼名字、別的事都留著
      const not = said.map(flatNot).find(hit => hit && aboutSame(hit.about, canon(old)) && piece.split(hit.wrong).length === 2 && old.split(hit.wrong).length === 2 && next.includes(hit.right));
      if (not) {
        const fixed = piece.replace(not.wrong, not.right), known = fixed + not.wrong;
        if ([...chars(bare(piece.replace(not.wrong, "")))].some(char => !next.includes(char)) && [...chars(bare(next))].every(char => known.includes(char))) { out.push(fixed); return; }
      }
      // 新的只說改了哪天，舊的那句還寫了別的（跟誰去、去做什麼）：只換日期
      const lost = [...chars(bare(piece))].some(char => !next.includes(char)), adds = [...chars(bare(next))].some(char => !piece.includes(char));
      out.push(lost && !adds && oldDates.length === 1 && newDates.length === 1 && oldDates[0] !== newDates[0] ? redate(piece) : next);
      return;
    }
    if (wrong.some(word => piece.includes(word))) return;
    const rest = bare(piece);
    if (rest && shared(rest, bare(next)) === chars(rest).size) return;
    out.push(together[i] ? redate(piece) : piece);
  });
  const joined = out.map(part => part.trim()).reduce((text, part) => !text ? part : `${text}${/[，,。；;！!\n]$/.test(text) ? "" : "，"}${part}`, "");
  return joined.replace(/[，,；;]$/, "");
}
