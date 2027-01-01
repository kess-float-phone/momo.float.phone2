// lib/memory-repeat.ts — 整理時模型標了「這條跟舊的那條講的是同一件事」（repeat_of）：核對對不對得上、挑出舊的沒有的細節。
// 日期、金額、人、否定、取消對不上的不算同一件事，照原本另外存。分不清就當成不同：多一條看得到也刪得掉。純函式，不呼叫模型。

import { normalizeForDedup } from "./memory-scoring";
import { factsConflict, hasNewFacts, meaningMarks, readNumber, sameFactSet, weekdaysOf } from "./memory-same-thing";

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
    const known = [...new Set([...(a.entities ?? []), ...(b.entities ?? [])])];
    // 「她送我」和「我送她」：其他字都一樣、兩個人的先後反過來，就分開
    const order = (text: string) => [...text.replace(/我們/g, " ").matchAll(/我|對方|[你妳您]/g), ...(names.user ? [...text.matchAll(new RegExp(names.user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))] : [])].sort((x, y) => x.index - y.index).map(hit => hit[0] === "我" ? "C" : "U").filter((who, i, all) => all.indexOf(who) === i).join("");
    const bare = (text: string) => normalizeForDedup(names.user ? text.split(names.user).join("") : text).replace(/我|對方|[你妳您]/g, "");
    if (bare(a.content) === bare(b.content) && order(a.content).length > 1 && order(b.content).length > 1 && order(a.content) !== order(b.content)) return true;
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
const bareOf = (text: string, names: RepeatNames) => [names.user, names.character].filter(Boolean).reduce((out, name) => out.split(name).join("|"), tidy(text));

/** 沒有特別意思的字：只多了這些不算新內容 */
const PLAIN = new Set("我你妳您她他它們的地得了著過呢啊吧呀喔哦嗎嘛是在有就都也又還再才很太那這個一件次天時候事跟和與對把被給讓說講提起到想回聊談記得以前之前當初上來去會要能可".split(""));
const matter = (text: string) => Array.from(text.replace(RECALL, "").toLowerCase()).filter(char => /[\p{L}\p{N}]/u.test(char) && !PLAIN.has(char));
const words = (text: string, names: RepeatNames) => matter(bareOf(text, names));
