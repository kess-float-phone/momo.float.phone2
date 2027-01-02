// lib/memory-same-thing.ts
// 兩條記憶是不是同一件事（向量很像、或文字幾乎一樣之後的第二關）。
// 向量看的是整體意思，三點／四點、喜歡／討厭、陸聞川／許野這種只差幾個字的，向量幾乎一樣，併了新的那句就不見了。
// 做法：先把兩句裡的日期、時刻、星期、數量抽出來各自比，剩下的字換成同一種說法、拿掉不影響意思的字，再對齊看差在哪：
// - 新的那條有舊的沒有的東西（換了人、換了事、多講了一件）→ 不同
// - 舊的多出來的是否定、取消、打算、以前這類會改變意思的，或是換了主詞、多了一個人 → 不同
// - 其他（新的那條說的舊的都說過了）→ 同一件事
// 分不清就當成不同：多存一條看得到也刪得掉，併錯了那件事就沒了。純函式，不呼叫模型。

/** 真的在講作夢；名字、形容詞裡的「夢」不算（夢婷、夢幻） */
export const DREAM = "夢(?=[到見裡裏中境])|[做作個場惡噩美]夢";
const TOLD = new RegExp(`故事|劇情|小劇場|漫卷|扮演|一起寫的|${DREAM}`);
/** 寫明是在那裡面發生的 */
const INSIDE = new RegExp(`(?:故事|劇情|小劇場|漫卷|扮演)(?:裡|裏|中|的時候|時|情節|[：:])|一起寫的|${DREAM}`);
/** 真的事：聽故事、講故事、看故事書、聊電影劇情、玩角色扮演、聽他講做了什麼夢、做惡夢沒睡好 */
const REAL_LIFE = new RegExp([
    "(?:一起)?(?:聽|講|說|寫(?!的)|看|唸|念|讀|編|買|借|畫|翻)(?![^，。；！？\\n]{0,5}(?:了|個)[^，。；！？\\n]{0,5}故事[，,：:])[^，。；！？\\n]{0,6}故事(?!裡|裏|中|情節|[：:])(?:書|繪本)?", "故事書", "(?:床邊|睡前)故事(?!裡|裏|中|[：:])",
    "(?:電影|影集|漫畫|小說|遊戲|動畫|戲)的?劇情(?!裡|裏|中)", "劇情片", "(?:聊|討論|追|看|劇透)[^，。；！？\\n]{0,6}劇情(?!裡|裏|中|的時候|[：:])",
    "(?:喜歡|愛|玩|討厭|想)[^，。；！？\\n]{0,4}扮演(?!的時候|時|中|裡|裏|[：:])", "角色扮演(?=遊戲|社|服)",
    "(?:聽|講|說|聊|分享|記)(?![^，。；！？\\n]{0,8}夢[，,：:])[^，。；！？\\n]{0,8}夢(?![到見裡裏中境])", "(?:怕|常常?|老是|一直|總是|沒有?)[^，。；！？\\n]{0,3}做?[惡噩]夢", "做?了?[個場]?[惡噩]夢(?=[，,\\s]*(?:沒睡|睡不|嚇醒|驚醒|醒來|所以|$))",
].join("|"), "g");
/** 內容是故事、劇情、扮演或夢裡的，不是真的發生。sure：已經知道是親眼看到或親口說的，寫明在裡面才算 */
export const inStory = (text: string, sure = false): boolean => (sure ? INSIDE : TOLD).test(text.replace(REAL_LIFE, " "));

const CN_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN = "[零〇一二兩三四五六七八九十百千萬]+";
const N = `(\\d+(?:\\.\\d+)?|${CN})`;

/** 中文或阿拉伯數字 → 數值；讀不懂回 NaN */
export function readNumber(text: string): number {
    if (/^[\d.]+$/.test(text)) return Number(text);
    if (/^[零〇一二兩三四五六七八九]+$/.test(text)) return Number([...text].map(char => CN_DIGIT[char]).join(""));
    let total = 0;
    let section = 0;
    let digit = 0;
    for (const char of text) {
        if (char in CN_DIGIT) digit = CN_DIGIT[char];
        else if (char === "萬") { total += (section + digit || 1) * 10_000; section = 0; digit = 0; }
        else {
            const unit = char === "十" ? 10 : char === "百" ? 100 : char === "千" ? 1000 : NaN;
            section += (digit || 1) * unit;
            digit = 0;
        }
    }
    return total + section + digit;
}

// 會改變意思的說法換成單一記號；只有一邊有就是不同的事
const NEG = "\uE001";
const LIKE = "\uE010";
const HATE = "\uE011";
const TOGETHER = "\uE012";
const MARKS = /[\uE001-\uE00F\uE012]/;

const ACT = "(?=去|要|買|吃|喝|學|當|換|搬|看|找|養|做|試|出|回|考|辭|離|開|約|送|跟|和|帶|住)";

/** 同一個意思的不同說法、會改變意思的記號、沒有意思的字。照順序換。 */
const REWRITES: Array<[RegExp, string]> = [
    // 長得像否定、其實不是
    [/對不起|不好意思/g, "抱歉"], [/不過|不只|不但|不僅|不論|不管|不知不覺|忍不住|不小心|差不多|沒想到|特別|無論/g, ""], [/不錯/g, "好"],
    // 喜惡
    [/(?:不|沒)(?:太|怎麼|是很|那麼|再)?(?:喜歡|愛)|討厭|厭惡|反感|受不了/g, HATE],
    [/最喜歡|喜歡|喜愛|熱愛|偏愛|鍾愛|(?:最|很|超|好)愛|愛(?=吃|喝|看|聽|玩|貓|狗|去|買|穿)/g, LIKE],
    [/([\uE010\uE011])[吃喝]/g, "$1"],
    // 取消、改期、打算、約定、以前、假設、不確定、夢、希望
    [/取消|作罷|告吹|泡湯|放鴿子|爽約/g, "\uE002"], [/改期|延期|延後|改到|改成/g, "\uE003"],
    [new RegExp(`打算|計畫|計劃|預計|考慮|準備${ACT}|想要?${ACT}`, "g"), "\uE004"],
    [/約好|約定|說好|答應|承諾|保證/g, "\uE005"], [/以前|曾經|從前|小時候/g, "\uE006"], [/如果|假如|要是/g, "\uE007"],
    [/可能|也許|或許|大概|好像|似乎|差點/g, "\uE008"], [/夢到|夢見/g, "\uE009"], [/希望|盼望|期待/g, "\uE00A"],
    [/沒有|不|沒|未(?!來)|無(?!聊|奈|數|名|辜|線)|別(?=再|去|忘|擔|讓|管|碰|吃|喝|跟|給|說|想|怕|哭|走|亂|太)/g, NEG],
    [/她(?:說|覺得|提到|表示|告訴我)(?:她|自己)/g, "她"],
    // 我和她一起
    [/(?:我們兩個|我們倆|我們|咱們|[我她他]?[和跟與陪][我她他])(?:一起|一塊|一同)?|一起|一塊|一同/g, TOGETHER],
    // 換個說法
    [/貓咪|貓貓/g, "貓"], [/狗狗|小狗/g, "狗"], [/媽咪|母親/g, "媽媽"], [/爸比|父親/g, "爸爸"], [/常常/g, "常"], [/跟|與/g, "和"], [/上班/g, "工作"], [/碰面|會合/g, "見面"], [/測驗/g, "考試"],
    [/高興|快樂/g, "開心"], [/傷心/g, "難過"], [/害怕/g, "怕"], [/爭吵|爭執/g, "吵架"], [/辭職/g, "離職"], [/搬家到|搬到|搬去/g, "搬"], [/裏/g, "裡"], [/臺/g, "台"],
    // 不影響意思的字
    [/覺得|感覺|真的|非常|有一?點|一點點|十分|超級|其實|已經|終於|後來|然後|而且|還有|因為|所以|但是|就是|還是|名字|叫做|自己|告訴我?|提到|表示|跟我說|家的|家裡的/g, ""],
    [/養(?=了|著|的|貓|狗|一|\d)|好(?=\uE010|想|開心|累|難|美|可愛)|[的了著過地得呢啊吧呀喔哦嗎啦耶嘛很太超最也都就又還再才並說叫是去到在會要有給把]/g, ""],
];

const UNIT = "(?:小時|分鐘|公斤|公分|公里|個月|個|隻|次|杯|塊|元|歲|樓|本|張|件|顆|瓶|場|位|題|頁|人|天|年|週|分|倍|條|台|間|句|集|關|名|票|%)";
const PEOPLE = /媽媽|爸爸|爸媽|哥哥|弟弟|姊姊|姐姐|妹妹|同事|朋友|同學|老師|老闆|室友|鄰居|奶奶|爺爺|外婆|外公|阿姨|叔叔|舅舅|男友|女友|老公|老婆|醫生/;
/** 接在這些字後面的通常是另一個人 */
const COMPANION = /[和陪幫替送]/;

type Facts = {
    dates: Set<string>; months: Set<string>; weekdays: Set<string>; relative: Set<string>; times: Set<string>; partOfDay: Set<string>; halves: Set<string>;
    numbers: Map<string, Set<string>>; emoji: Set<string>; clauses: string[]; body: string;
};

const PART_OF_DAY: Array<[RegExp, string]> = [
    [/凌晨|半夜|深夜/g, "夜"], [/清晨|早上|早晨|上午/g, "早"], [/中午/g, "午"], [/下午|傍晚|黃昏/g, "下"], [/晚上|夜裡|夜晚/g, "晚"],
];

function factsOf(text: string, selfNames: readonly string[]): Facts {
    const facts: Facts = { dates: new Set(), months: new Set(), weekdays: new Set(), relative: new Set(), times: new Set(), partOfDay: new Set(), halves: new Set(), numbers: new Map(), emoji: new Set(), clauses: [], body: "" };
    let s = text.normalize("NFKC").replace(/\u2212/g, "-").toLowerCase();
    for (const name of selfNames) if (name) s = s.split(name.toLowerCase()).join("她");
    s = s.replace(/妳|你|對方|使用者/g, "她").replace(/\p{Extended_Pictographic}/gu, icon => { facts.emoji.add(icon); return " "; });
    const take = (pattern: RegExp, read: (match: string[]) => boolean | void) => {
        s = s.replace(pattern, (whole: string, ...groups: unknown[]) => read([whole, ...groups.slice(0, -2) as string[]]) === false ? whole : " ");
    };
    const addDate = (month: number, day: number, year = "") => {
        if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return false;
        facts.dates.add([month, day, year].filter(Boolean).join("/"));
    };
    take(/(\d{4})[年\/.-](\d{1,2})[月\/.-](\d{1,2})[日號]?/g, m => addDate(+m[2], +m[3], m[1]));
    take(new RegExp(`${N}月(?:份)?${N}[日號]?(?!${UNIT})`, "g"), m => addDate(readNumber(m[1]), readNumber(m[2])));
    take(/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/])/g, m => addDate(+m[1], +m[2]));
    take(/(?:(上上|上|下下|下|這|本)個?)?(?:週|周|星期|禮拜)(一(?![起直樣些])|[二三四五六日天末])/g, m => {
        facts.weekdays.add(m[2] === "天" ? "日" : m[2]);
        if (m[1]) facts.relative.add(`${m[1]}週`);
    });
    take(/(上上|上|下下|下|這|本)個?(週|周|星期|禮拜|月)/g, m => void facts.relative.add(`${m[1]}${m[2] === "月" ? "月" : "週"}`));
    take(/大前天|前天|昨天|昨日|昨晚|今天|今日|今早|今晚|大後天|明天|明日|明早|明晚|後天|前年|去年|今年|明年|後年/g, m => {
        facts.relative.add(m[0].replace(/[日早晚]$/, "天"));
        if (/早$/.test(m[0])) facts.partOfDay.add("早");
        if (/晚$/.test(m[0])) facts.partOfDay.add("晚");
    });
    take(new RegExp(`${N}月(?:份)?`, "g"), m => { const month = readNumber(m[1]); if (!(month >= 1 && month <= 12)) return false; facts.months.add(String(month)); });
    take(new RegExp(`${N}[日號]`, "g"), m => { const day = readNumber(m[1]); if (!(day >= 1 && day <= 31)) return false; facts.dates.add(`?/${day}`); });
    for (const [pattern, part] of PART_OF_DAY) take(pattern, () => { facts.partOfDay.add(part); if (part === "早") facts.halves.add("上午"); if (part === "下" || part === "晚") facts.halves.add("下午"); });
    // 「有一點、早一點」是程度，不是一點鐘
    s = s.replace(/[有早晚差好多少快慢大小高低再這那]一?點(?![半整\d])|一點(?=[點也都])/g, "");
    const clock = (hour: number, minute: number) => { if (!(hour >= 0 && hour <= 24 && minute < 60)) return false; facts.times.add(String((hour % 12) * 60 + minute)); if (hour > 12) facts.halves.add("下午"); };
    take(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g, m => {
        if (/^0/.test(m[1])) facts.halves.add("上午");
        // 只寫 12:30、沒說早晚的是中午；00:30 才是半夜
        else if (m[1] === "12" && !facts.partOfDay.size) facts.halves.add("下午");
        return clock(+m[1], +m[2]);
    });
    take(new RegExp(`${N}點(?:(半)|整|(一刻)|(三刻)|${N}分|(\\d{2}|[二三四五]?十[一二三四五六七八九]?))?`, "g"), m => clock(readNumber(m[1]), m[2] ? 30 : m[3] ? 15 : m[4] ? 45 : m[5] || m[6] ? readNumber(m[5] || m[6]) : 0));
    const quantity = (value: number, unit: string) => {
        if (!Number.isFinite(value)) return false;
        const key = String(value);
        facts.numbers.set(key, (facts.numbers.get(key) ?? new Set()).add(unit));
    };
    s = s.replace(/我們兩個人?|兩個人|兩人/g, "我們");
    // 負的金額、溫度跟正的不是同一個數
    take(new RegExp(`(?:(?<![\\da-z])-|負)(\\d+(?:\\.\\d+)?) *(${UNIT})?`, "g"), m => quantity(-Number(m[1]), m[2] ?? ""));
    take(new RegExp(`${N} *(${UNIT})`, "g"), m => quantity(readNumber(m[1]), m[2]));
    take(/\d+(?:\.\d+)?/g, m => quantity(Number(m[0]), ""));

    s = s.replace(/[^\S\n]+/g, "");
    facts.clauses = s.split(/[^\p{L}\p{N}]+/u).map(clause => REWRITES.reduce((value, [pattern, to]) => value.replace(pattern, to), clause)).filter(Boolean);
    facts.body = facts.clauses.join("");
    return facts;
}

const dateKnown = (date: string, others: Set<string>): boolean => {
    const [month, day, year] = date.split("/");
    return [...others].some(other => {
        const [m, d, y] = other.split("/");
        return d === day && (m === month || m === "?" || month === "?") && (!y || !year || y === year);
    });
};
const missingFrom = (a: Set<string>, b: Set<string>) => [...a].some(item => !b.has(item));
const missingNumber = (a: Facts["numbers"], b: Facts["numbers"]) => [...a].some(([value, units]) => {
    const other = b.get(value);
    if (other) return ![...units].some(unit => !unit || other.has(unit) || other.has(""));
    // 「一隻貓」和「貓」沒差；對面寫了同一種東西的別的數量才算不同
    return value !== "1" || [...b.values()].some(set => [...units].some(unit => unit && set.has(unit)));
});

/** 都講得出是上午還下午，而且不一樣：08:30 和 20:30 */
const otherHalf = (a: Facts, b: Facts) => a.times.size > 0 && b.times.size > 0 && a.halves.size === 1 && b.halves.size === 1 && missingFrom(a.halves, b.halves);

/** a 說了 b 沒說過的日期、時刻、數量 */
function newFacts(a: Facts, b: Facts): boolean {
    if ([...a.dates].some(date => !dateKnown(date, b.dates))) return true;
    if (missingFrom(a.months, new Set([...b.months, ...[...b.dates].map(date => date.split("/")[0])]))) return true;
    if (missingFrom(a.weekdays, b.weekdays) || missingFrom(a.times, b.times) || missingNumber(a.numbers, b.numbers) || otherHalf(a, b)) return true;
    // 「今天（12/20）」和「12/20」：寫了日期就不看相對說法
    if (!a.dates.size && missingFrom(a.relative, b.relative)) return true;
    return missingFrom(a.partOfDay, b.partOfDay) && (b.partOfDay.size > 0 || !a.times.size);
}

type Gap = { a: string; b: string; start: boolean; before: string; end: boolean };

/** 照順序對齊，列出兩邊對不上的每一段 */
function gapsOf(a: string, b: string): Gap[] {
    const x = Array.from(a);
    const y = Array.from(b);
    const width = y.length + 1;
    const table = new Uint16Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
        table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
    const gaps: Gap[] = [];
    let i = 0;
    let j = 0;
    let gap: Gap = { a: "", b: "", start: true, before: "", end: false };
    const flush = () => { if (gap.a || gap.b) gaps.push(gap); };
    while (i < x.length || j < y.length) {
        if (i < x.length && j < y.length && x[i] === y[j]) {
            flush();
            gap = { a: "", b: "", start: false, before: y[j], end: false };
            i++; j++;
        } else if (j >= y.length || (i < x.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) gap.a += x[i++];
        else gap.b += y[j++];
    }
    gap.end = true;
    flush();
    return gaps;
}

/** 子句先後不同不算差別：把 b 的子句排成最接近 a 的順序 */
function arrange(a: string[], b: string[]): string {
    if (a.length < 2 && b.length < 2) return b.join("");
    const left = [...b];
    const out: string[] = [];
    for (const clause of a) {
        const chars = new Set(clause);
        let best = -1;
        let score = 0.5;
        left.forEach((other, index) => {
            const list = Array.from(other);
            const hit = list.filter(char => chars.has(char)).length / Math.max(1, Math.min(chars.size, list.length));
            if (hit > score) { score = hit; best = index; }
        });
        if (best >= 0) out.push(...left.splice(best, 1));
    }
    return [...out, ...left].join("");
}

const MAX_BODY = 1500;

/**
 * 新的那條（candidate）能不能併進舊的那條：回傳 true 就是不同的事，要另外存。
 * selfNames：使用者的名字，跟「她」當成同一個人。
 */
export function saysDifferentThing(candidate: string, existing: string, selfNames: readonly string[] = []): boolean {
    if (candidate === existing) return false;
    const a = factsOf(candidate, selfNames);
    const b = factsOf(existing, selfNames);
    if (newFacts(a, b)) return true;
    if (a.emoji.size && b.emoji.size && missingFrom(a.emoji, b.emoji)) return true;
    if (a.body.length > MAX_BODY || b.body.length > MAX_BODY) return a.body !== b.body;
    if (!a.body) return Boolean(b.body);
    const gaps = gapsOf(a.body, arrange(a.clauses, b.clauses));
    // 子句換了先後，主詞跟著換位置（「她睡不好，考試很緊張」和「她考試很緊張，睡不好」）
    if (a.clauses.length > 1) {
        const from = gaps.find(gap => gap.a === "她" && !gap.b);
        const to = gaps.find(gap => gap.b === "她" && !gap.a);
        if (from && to) from.a = to.b = "";
    }
    let extra = 0;
    for (const gap of gaps) {
        if (!gap.a && !gap.b) continue;
        // 主詞「我」常常省略
        if ((gap.a === "我" && !gap.b) || (gap.b === "我" && !gap.a)) continue;
        if (gap.a) return true;
        if (MARKS.test(gap.b) || PEOPLE.test(gap.b) || gap.start || COMPANION.test(gap.b[0]) || COMPANION.test(gap.before)) return true;
        extra += gap.b.length;
    }
    return extra > Math.max(8, a.body.length);
}

/** 兩句講同一件事時，日期、星期、時間、同一種單位的數量兩邊都有寫、卻沒有一個一樣 */
export function factsConflict(one: string, other: string): boolean {
    const a = factsOf(one, []);
    const b = factsOf(other, []);
    const apart = (x: Set<string>, y: Set<string>) => x.size > 0 && y.size > 0 && ![...x].some(item => y.has(item));
    if (apart(a.weekdays, b.weekdays) || apart(a.times, b.times) || otherHalf(a, b)) return true;
    if (a.dates.size && b.dates.size && ![...a.dates].some(date => dateKnown(date, b.dates))) return true;
    const byUnit = (facts: Facts) => { const out = new Map<string, Set<string>>(); for (const [value, units] of facts.numbers) for (const unit of units) if (unit) out.set(unit, (out.get(unit) ?? new Set()).add(value)); return out; };
    const theirs = byUnit(b);
    return [...byUnit(a)].some(([unit, values]) => apart(values, theirs.get(unit) ?? new Set()));
}

/** text 有沒有寫齊 sources 裡的日期、星期、時刻、數量，也沒有多出 sources 沒寫過的 */
export function sameFactSet(text: string, sources: readonly string[]): boolean {
    const mine = factsOf(text, []), theirs = sources.map(source => factsOf(source, []));
    const all = (key: "dates" | "months" | "weekdays" | "relative" | "times" | "partOfDay") => new Set(theirs.flatMap(facts => [...facts[key]]));
    for (const key of ["dates", "months", "weekdays", "relative", "times", "partOfDay"] as const) if (missingFrom(all(key), mine[key]) || missingFrom(mine[key], all(key))) return false;
    // 「一次」「一個」多半只是說法，不算數量
    const amounts = (facts: Facts) => [...facts.numbers].filter(([value]) => value !== "1").map(([value]) => value);
    const wrote = new Set(amounts(mine)), had = new Set(theirs.flatMap(amounts));
    return !missingFrom(wrote, had) && !missingFrom(had, wrote);
}
/** a 寫了 b 沒寫過的日期、時刻、數量 */
export const hasNewFacts = (a: string, b: string): boolean => newFacts(factsOf(a, []), factsOf(b, []));

/** 句子裡會改變意思的記號：否定、取消、改期、假設、夢、討厭 */
export const meaningMarks = (text: string): string[] => { const { body } = factsOf(text, []); return [NEG, "\uE002", "\uE003", "\uE007", "\uE009", HATE].filter(mark => body.includes(mark)); };
/** 提到星期幾：週一是 0 */
export const weekdaysOf = (text: string): number[] => [...factsOf(text, []).weekdays].map(day => "一二三四五六日".indexOf(day === "末" ? "六" : day));

/** 有一小句字都一樣、順序不同：「阿青去接小雨」和「小雨去接阿青」，主客對調了 */
function turnedAround(one: string, other: string): boolean {
    const clauses = (text: string) => text.split(/[，,。.！!？?；;、\s]+/).filter(clause => clause.length >= 5);
    const letters = (clause: string) => [...clause].sort().join("");
    const said = new Map(clauses(other).map(clause => [letters(clause), clause]));
    return clauses(one).some(clause => { const same = said.get(letters(clause)); return same !== undefined && same !== clause; });
}

/**
 * 兩段都在講同一個話題時（字詞大多重疊），細節明顯對不上：日期、時刻、星期、數量兩邊都有但不一樣；
 * strict 再看同一個位置是不是換了一個人或一件事。只是一邊講得比較多不算。
 */
export function detailsClash(one: string, other: string, options: { strict?: boolean } = {}): boolean {
    const a = factsOf(one, []);
    const b = factsOf(other, []);
    const clash = (x: Set<string>, y: Set<string>) => x.size > 0 && y.size > 0 && missingFrom(x, y) && missingFrom(y, x);
    if (a.dates.size && b.dates.size && [...a.dates].some(date => !dateKnown(date, b.dates)) && [...b.dates].some(date => !dateKnown(date, a.dates))) return true;
    if (clash(a.weekdays, b.weekdays) || clash(a.times, b.times) || (missingNumber(a.numbers, b.numbers) && missingNumber(b.numbers, a.numbers))) return true;
    if (otherHalf(a, b)) return true;
    if (options.strict && !a.dates.size && !b.dates.size && clash(a.relative, b.relative)) return true;
    if (!options.strict || a.body.length > MAX_BODY || b.body.length > MAX_BODY) return false;
    if (turnedAround(one, other) || clash(a.partOfDay, b.partOfDay)) return true;
    return gapsOf(a.body, arrange(a.clauses, b.clauses))
        .some(gap => MARKS.test(gap.a + gap.b) || (!gap.end && !gap.start && gap.a.length > 0 && gap.b.length > 0 && gap.a.length <= 4 && gap.b.length <= 4));
}
