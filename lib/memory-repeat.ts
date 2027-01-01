// lib/memory-repeat.ts — 整理時模型標了「這條跟舊的那條講的是同一件事」（repeat_of）：核對對不對得上、挑出舊的沒有的細節。
// 日期、金額、人、否定、取消對不上的不算同一件事，照原本另外存。分不清就當成不同：多一條看得到也刪得掉。純函式，不呼叫模型。

import { factsConflict, hasNewFacts, meaningMarks, readNumber, sameFactSet, weekdaysOf } from "./memory-same-thing";
import { canon, contradicts } from "./memory-stance";

export type RepeatSide = {
    content: string;
    /** 記下的那天（YYYY-MM-DD）：「後天」「下週六」從這天算起 */
    day: string;
    entities?: readonly string[];
};
export type RepeatNames = { user: string; she: string; character: string };

const DAY = 86_400_000;
const dayNumber = (key: string) => Math.round(Date.parse(`${key}T00:00:00Z`) / DAY);
/** 週一是 0 */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/** 換成同一種寫法：全形負號、金額 */
const tidy = (text: string) => text.normalize("NFKC").replace(/−/g, "-").replace(/(?:nt|us)?\$\s*(-?[\d,]*\d(?:\.\d+)?)/gi, "$1元").replace(/(\d),(?=\d{3})/g, "$1").replace(/塊錢?/g, "元");
const COUNTDOWN = /(?:還有|再過?|剩下?|倒數)\s*(\d+|[一二兩三四五六七八九十]+)\s*天/g;
const FUTURE: Array<[RegExp, number]> = [[/大後天/, 3], [/(?<!大)後天/, 2], [/明[天日早晚]/, 1]];
const RECENT: Array<[RegExp, number]> = [[/今[天日早晚]/, 0], [/昨[天日晚]/, -1], [/大前天/, -3], [/(?<!大)前天/, -2]];

/** 講的是哪幾天：寫了日期看日期，再來看「後天」「還有三天」；「今天、昨天」多半是講那件事的時候，分開算 */
function daysOf({ content, day }: RepeatSide): { days: number[]; recent: boolean } {
    const from = dayNumber(day);
    if (!Number.isFinite(from)) return { days: [], recent: false };
    const dates = [...content.matchAll(/(?:(\d{4})[年\/.-])?(?<![\d.])(\d{1,2}|十[一二]?|[一二三四五六七八九])[月\/-](\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])(?!\d)/g)].flatMap(hit => {
        const month = readNumber(hit[2]), date = readNumber(hit[3]);
        if (!(month >= 1 && month <= 12 && date >= 1 && date <= 31)) return [];
        const year = Number(day.slice(0, 4));
        return [(hit[1] ? [Number(hit[1])] : [year - 1, year, year + 1]).map(y => Math.round(Date.UTC(y, month - 1, date) / DAY)).sort((a, b) => Math.abs(a - from) - Math.abs(b - from))[0]];
    });
    if (dates.length) return { days: dates, recent: false };
    const read = (list: typeof FUTURE) => list.filter(([pattern]) => pattern.test(content)).map(([, offset]) => from + offset);
    const ahead = [...read(FUTURE), ...[...content.matchAll(COUNTDOWN)].map(hit => from + readNumber(hit[1]))];
    return ahead.length ? { days: ahead, recent: false } : { days: read(RECENT), recent: true };
}
/** 「這週六」「下週六」是哪一週；沒寫就不知道 */
function weekOf({ content, day }: RepeatSide): number | null {
    const hit = /(上上|上|下下|下|這|本)個?(?:週|周|星期|禮拜)/.exec(content);
    const from = dayNumber(day);
    return hit && Number.isFinite(from) ? Math.floor((from + 3) / 7) + ({ 上上: -2, 上: -1, 這: 0, 本: 0, 下: 1, 下下: 2 }[hit[1]] ?? 0) : null;
}

function otherDay(a: RepeatSide, b: RepeatSide): boolean {
    const x = daysOf(a), y = daysOf(b);
    if (x.days.length && y.days.length && x.recent === y.recent) return !x.days.some(day => y.days.includes(day));
    const one = weekdaysOf(a.content), other = weekdaysOf(b.content);
    const off = (days: typeof x, weekdays: number[]) => days.days.length > 0 && !days.recent && weekdays.length > 0 && !days.days.some(day => weekdays.includes(weekdayOf(day)));
    if (off(x, other) || off(y, one)) return true;
    if (!one.length || !other.length) return false;
    const weeks = [weekOf(a), weekOf(b)];
    if (weeks[0] !== null && weeks[1] !== null) return weeks[0] !== weeks[1];
    // 都只寫「週六」：隔一週以上就不是同一個週六
    return Math.abs(dayNumber(a.day) - dayNumber(b.day)) >= 7;
}

/** 記下的時候還沒到的那幾天：「12/31」「後天」「下週六」。只寫「週六」要 planned（在約、在盼）才當成接下來那個週六 */
export function upcomingDays(side: RepeatSide, planned: boolean): number[] {
    const at = { ...side, content: tidy(side.content) }, from = dayNumber(side.day), { days, recent } = daysOf(at);
    if (days.length && !recent) return days.filter(day => day > from);
    const week = weekOf(at);
    if (!Number.isFinite(from) || days.length || (week === null && !planned)) return [];
    return weekdaysOf(at.content).map(weekday => week === null ? from + ((weekday - weekdayOf(from) + 7) % 7 || 7) : week * 7 - 3 + weekday).filter(day => day > from);
}

const PERSON = /媽媽|爸爸|爸媽|哥哥|弟弟|姊姊|姐姐|妹妹|同事|朋友|同學|老師|老闆|室友|鄰居|奶奶|爺爺|外婆|外公|阿姨|叔叔|舅舅|醫生|[小阿](?![時心吃聲])[\u4e00-\u9fff]/g;
/** 句子裡她和他以外的人 */
function peopleIn(text: string, known: readonly string[], names: RepeatNames): Set<string> {
    const mine = [names.user, names.character].filter(Boolean);
    const bare = mine.reduce((out, name) => out.split(name).join("|"), text);
    const named = known.filter(name => name.length >= 2 && bare.includes(name)
        && new RegExp(`(?:[和跟與陪找約幫接送]|叫)${escape(name)}|${escape(name)}(?:也|要|會|想)?(?:來|去|說|約|陪|找|接|送|答應|一起)`).test(bare));
    return new Set([...named, ...bare.match(PERSON) ?? []]);
}
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 取消、改期、假設、作夢（見 memory-same-thing） */
const STRONG_MARKS = ["\uE002", "\uE003", "\uE007", "\uE009"];
/** 標成同一件事，但日期、金額、人、否定、取消對不上：要分開存。retold：只是回想以前那件事，多說一句「不後悔」是補充，不算意思相反 */
export function repeatClash(fresh: RepeatSide, old: RepeatSide, names: RepeatNames, retold = false): boolean {
    const a = { ...fresh, content: tidy(fresh.content) }, b = { ...old, content: tidy(old.content) };
    // 「還有五天」和三天後說的「還有兩天」是同一天：看算出來的日子，不看數字
    const plain = (text: string) => text.replace(COUNTDOWN, " ");
    if (otherDay(a, b) || factsConflict(plain(a.content), plain(b.content))) return true;
    const marks = [meaningMarks(a.content), meaningMarks(b.content)];
    // 在回想時，多說一句「不後悔」不算；取消、改期、作夢這些還是要分開
    const strong = (list: string[]) => (retold ? list.filter(mark => STRONG_MARKS.includes(mark)) : list).join();
    if (strong(marks[0]) !== strong(marks[1])) return true;
    const why = contradicts(canon(a.content), { text: canon(b.content), speaker: "him" }, { user: names.user, she: names.she });
    if (why.startsWith("誰對誰") || (!retold && marks[0].length > 0 && why.includes("意思相反"))) return true;
    const known = [...new Set([...(a.entities ?? []), ...(b.entities ?? [])])];
    const mine = peopleIn(a.content, known, names), theirs = peopleIn(b.content, known, names);
    if (mine.size && theirs.size) return ![...mine].some(name => theirs.has(name));
    // 一邊只講別人、一邊講的是她：換了人
    const her = (text: string) => [names.user, names.she, "你", "妳", "您", "對方", "我們"].some(word => word && text.includes(word));
    return (mine.size > 0 && !her(a.content) && her(b.content)) || (theirs.size > 0 && !her(b.content) && her(a.content));
}

/** 人稱、語氣、只是在期待的字：只剩這些的不算新的細節 */
const EMPTY = /期待|盼望|盼著|等不及|迫不及待|真的|非常|我們|自己|[我你妳您她他很好的了著呢啊吧呀喔哦嗎也都就又還要會]/g;
/** 換個說法時常換位置的字：舊的也有才不算新的 */
const LOOSE = /一起|說好|約好|答應|[來去]/g;
/** 新的那條裡，舊的沒寫過的那幾小句（原字照抄）；每個字詞舊的都有才算寫過 */
export function newDetails(content: string, old: string, names: RepeatNames): string {
    const loose = (text: string) => text.match(LOOSE) ?? [];
    const strip = (text: string) => [names.user, names.character].filter(Boolean).reduce((out, name) => out.split(name).join("|"), tidy(text)).replace(EMPTY, "|").replace(LOOSE, "|").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const words = (parts: string[]) => parts.flatMap(part => { const chars = Array.from(part); return chars.length < 2 ? chars : chars.slice(1).map((char, i) => chars[i] + char); });
    const had = words(strip(old)), whole = strip(old).join("|"), seen = new Set(had);
    return content.split(/(?<=[，。！？；,!?;\n])/)
        .filter(clause => loose(clause).some(word => !old.includes(word)) || words(strip(clause)).some(word => Array.from(word).length < 2 ? !whole.includes(word) : !seen.has(word)))
        .join("").replace(/[，；,;\s]+$/, "").trim();
}

/** 又提起、回想以前的事 */
const RECALL = /(?:又|再|還|再次|重新|突然|忽然)*(?:跟[她他]|和[她他]|對[她他])?(?:提起|提到|重提|想起|回想起?|回憶起?|說起|聊起|講起|談起|聊到|說到|講到|翻出)(?:了|過)?/;
/** 這一小句講的是剛發生的事，不是在回想 */
const HAPPENED = /(?:今天|今晚|今早|昨天|昨晚|剛剛|剛才|這次|後來|終於|真的|總算)[^，。！？；]*(?:了|完|過)|又(?:一起)?(?:去|吃|做|買|來|見|看|玩|喝|打|搭|發生|吵)/;
const clausesOf = (text: string) => text.match(/[^，。！？；,!?;\n]+[，。！？；,!?;\n]*/g) ?? [text];
const bareOf = (text: string, names: RepeatNames) => [names.user, names.character].filter(Boolean).reduce((out, name) => out.split(name).join("|"), tidy(text));

/** 整條只是在回想以前那件事；裡面有剛發生的新事就不是 */
export function isRetelling(content: string): boolean {
    const clauses = clausesOf(content);
    return RECALL.test(clauses[0]) && !clauses.some(clause => HAPPENED.test(clause.replace(RECALL, "")));
}

/** 裡面有剛發生的新事 */
export const happenedNow = (content: string): boolean => clausesOf(content).some(clause => HAPPENED.test(clause.replace(RECALL, "")));

const PAST = /那[次天場回晚件題段時]|上次|當時|當初|之前|以前/;
/** 模型標了記過了、沒寫 new_fact：看得出在講以前那件事、或在解釋當時說的話，就不當成又發生一次 */
export function looksBack(content: string, old: string, names: RepeatNames): boolean {
    if (happenedNow(content)) return false;
    if (PAST.test(content)) return true;
    const mine = [...new Set(words(content, names))], had = new Set(Array.from(tidy(old).toLowerCase()));
    return /[說講]|指的是|意思是/.test(content) && mine.length > 0 && mine.filter(char => had.has(char)).length >= mine.length * 0.6;
}

/** 沒有特別意思的字：只多了這些不算新內容 */
const PLAIN = new Set("我你妳您她他它們的地得了著過呢啊吧呀喔哦嗎嘛是在有就都也又還再才很太那這個一件次天時候事跟和與對把被給讓說講提起到想回聊談記得以前之前當初上來去會要能可".split(""));
const matter = (text: string) => Array.from(text.replace(RECALL, "").toLowerCase()).filter(char => /[\p{L}\p{N}]/u.test(char) && !PLAIN.has(char));
/** 在講心情、想法、坦白的：換個說法就會多出一堆新的字，字面看不出是不是新的 */
const FEELING = /坦白|坦承|承認|其實|心[裡想意動跳情]|腦[中海袋]|浮現|念頭|覺得|感覺|感受|感動|後悔|喜歡|愛|在乎|在意|想[念著的要到]|期待|開心|高興|難過|害怕|緊張|安心|慶幸|認真|真心|明白|知道|相信|確定|記得|忘/;
const words = (text: string, names: RepeatNames) => matter(bareOf(text, names));
/** 模型漏填 new_fact 時才用，比較嚴：回想只留寫了新日期、數量、或多出別的人的；其他的不收講心情的 */
export function sureDetails(content: string, old: string, names: RepeatNames, retold: boolean): string {
    const hard = (clause: string) => hasNewFacts(clause, old) || [...peopleIn(clause, [], names)].some(person => !old.includes(person));
    const picked = retold ? clausesOf(content).filter(hard).join("") : clausesOf(newDetails(content, old, names)).filter(clause => hard(clause) || !FEELING.test(clause)).join("");
    return picked.replace(/[，；,;\s]+$/, "").trim();
}

/** 模型寫的新事實能不能用：那條真的沒寫過，而且就是這次 content 裡講的（出處核對過的只有 content）。不能用回 null */
export function usableFact(fact: string, content: string, old: string, names: RepeatNames): string | null {
    if (!fact) return "";
    const mine = words(fact, names), said = new Set(Array.from(tidy(content).toLowerCase()));
    const known = new Set(Array.from(tidy(old).toLowerCase()));
    if (mine.every(char => known.has(char)) && !hasNewFacts(fact, old)) return "";
    if (hasNewFacts(fact, `${content}，${old}`) || mine.filter(char => said.has(char) || known.has(char)).length < mine.length * 0.8) return null;
    return fact;
}

/** 那條補過幾次了 */
export const additionsIn = (content: string): number => content.split("\n補充：").length - 1;
/** 補過這麼多次還有新的，就不再往下接，改用重寫的那份 */
export const MAX_ADDITIONS = 2;

const NOT_WORDS = /對不起|不好意思|不過|不只|不但|不僅|不論|不管|忍不住|不小心|差不多|沒想到|不錯|不得不|特別|分別|別人|(.)[不沒]\1/g;
const denials = (text: string) => new Set(text.replace(NOT_WORDS, "，").match(/(?:沒有|無法|不會|不能|不要|不想|不是|[不沒未別])[\p{Script=Han}]/gu) ?? []);
/** 重寫的那份能不能用：日期、數字、人名、專有名稱、否定一個都沒少，也沒有多出原本沒寫過的 */
export function rewriteHolds(text: string, old: string, fact: string, entities: readonly string[], names: RepeatNames): boolean {
    const sources = [old, fact], before = sources.join("，").replace(/\n補充：/g, "，");
    if (/補充[：:]/.test(text) || text.length > before.length || text.length < 12 || !sameFactSet(text, [before])) return false;
    const inside = (words: Iterable<string>, where: string) => [...words].every(word => where.includes(word));
    if (!inside(denials(before), text) || !inside(denials(text), before)) return false;
    const proper = [names.user, names.character, ...entities].filter(name => name && before.includes(name));
    if (!inside(proper, text) || !inside(peopleIn(before, [], names), text) || !inside(peopleIn(text, [], names), before)) return false;
    const quoted = (value: string) => value.match(/[「『《][^」』》]+[」』》]|[\p{Script=Latin}\d][\p{Script=Latin}\d.:-]*/gu) ?? [];
    if (!inside(quoted(before), text) || !inside(quoted(text), before)) return false;
    // 每一小句大部分的字都在（補充裡只講心情的除外，那些本來就可能是重複的）；多出來的字很少
    const kept = (source: string, least: number) => { const mine = new Set(words(source, names)), wrote = new Set(Array.from(text.toLowerCase())); return mine.size === 0 || [...mine].filter(char => wrote.has(char)).length >= mine.size * least; };
    const had = new Set(Array.from(before.toLowerCase())), extra = new Set(words(text, names).filter(char => !had.has(char)));
    const [first, ...additions] = old.split("\n補充：");
    return clausesOf(first).every(clause => kept(clause, 0.6)) && [...additions.flatMap(clausesOf).filter(clause => !FEELING.test(clause)), ...clausesOf(fact)].every(clause => kept(clause, 0.6)) && extra.size <= 6;
}

/** 模型沒標、內容看得出在回想的：找回想的是哪一條。至少一小句的字那條全都有，而且夠具體；找不到或分不出是哪條回 -1 */
export function findRetold(content: string, olds: readonly string[], names: RepeatNames): number {
    if (!isRetelling(content)) return -1;
    const scores = olds.map(old => {
        const had = new Set(Array.from(tidy(old).toLowerCase()));
        return Math.max(0, ...clausesOf(content).map(clause => { const chars = new Set(matter(bareOf(clause, names))); return [...chars].every(char => had.has(char)) ? chars.size : 0; }));
    });
    const best = Math.max(0, ...scores);
    return best >= RETOLD_MIN && scores.filter(score => score === best).length === 1 ? scores.indexOf(best) : -1;
}
const RETOLD_MIN = 6;
