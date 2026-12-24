// lib/memory-recall-query.ts
// 想起記憶的查詢：只看這次對話，使用者說的每一則各自查一次，角色上一句另外查但比重減半。
// 另外抓兩種明確線索：
// - 實體：使用者提到的人名、地名、物品剛好是某條記憶的標籤 → 直接帶出那條
// - 日期：「去年 12 月」「3 月 4 號」「上週」「昨天」→ 帶出那段時間記下的事
// 純函式，不碰儲存。

import type { MemoryEntry } from "./memory-types";

export type RecallRoute = { text: string; weight: number };

export type RecallQuery = {
    /** 每一路查詢（使用者每則／每段一路，角色上一句一路） */
    routes: RecallRoute[];
    /** 使用者這次說的全部文字：比對關鍵字、實體與日期用 */
    userText: string;
};

/** 查詢時當作文字訊息看的類型（其他像圖片、貼圖、語音、轉帳等不查） */
type HistoryLike = { role: string; content: string; mediaType?: string; isRetracted?: boolean };

const MAX_ROUTES = 10;
const MAX_USER_MESSAGES = 6;
const SEGMENT_SPLIT_OVER = 60;
const SEGMENT_MAX_CHARS = 200;
const CHARACTER_ROUTE_WEIGHT = 0.5;

function isTextMessage(msg: HistoryLike): boolean {
    if (msg.isRetracted) return false;
    if (msg.mediaType && msg.mediaType !== "quote") return false;
    const text = msg.content?.trim() ?? "";
    // 內嵌圖片資料不查
    return Boolean(text) && !/^data:/.test(text);
}

/** 長訊息照標點拆段；太短的段併到前一段。 */
export function splitSegments(text: string): string[] {
    const clean = text.replace(/data:[^\s]+/g, "").trim();
    if (clean.length <= SEGMENT_SPLIT_OVER) return clean ? [clean.slice(0, SEGMENT_MAX_CHARS)] : [];
    const parts = clean.split(/(?<=[。！？!?；;\n])/).map(part => part.trim()).filter(Boolean);
    const out: string[] = [];
    for (const part of parts) {
        if (out.length && (part.length < 8 || out[out.length - 1].length < 8)) out[out.length - 1] += part;
        else out.push(part);
    }
    return out.map(part => part.slice(0, SEGMENT_MAX_CHARS));
}

/**
 * 從這次對話組出查詢：角色上次回話之後使用者說的話（沒有就取最近幾則使用者訊息），
 * 每則（長的拆段）各一路，最多 10 路；再加角色上一句一路，比重 0.5。
 */
export function buildRecallQuery(history: HistoryLike[]): RecallQuery | null {
    const textMessages = history.filter(isTextMessage);
    let lastAssistant = -1;
    for (let i = textMessages.length - 1; i >= 0; i--) {
        if (textMessages[i].role === "assistant") { lastAssistant = i; break; }
    }
    let userMessages = textMessages.slice(lastAssistant + 1).filter(msg => msg.role === "user");
    if (userMessages.length === 0) userMessages = textMessages.filter(msg => msg.role === "user").slice(-3);
    userMessages = userMessages.slice(-MAX_USER_MESSAGES);
    const userSegments = userMessages.flatMap(msg => splitSegments(msg.content)).slice(-MAX_ROUTES);
    if (userSegments.length === 0) return null;
    const routes: RecallRoute[] = userSegments.map(text => ({ text, weight: 1 }));
    const assistant = lastAssistant >= 0 ? textMessages[lastAssistant].content.trim() : "";
    if (assistant) routes.push({ text: assistant.slice(-300), weight: CHARACTER_ROUTE_WEIGHT });
    return { routes, userText: userMessages.map(msg => msg.content.trim()).join("\n") };
}

/** 事件前面的「[私聊 12/01 10:00]」這類標籤（含時間），查詢時拿掉，免得被當成提到的日期。 */
function stripEventLabel(text: string): string {
    return text.split("\n").map(line => line.replace(/^\s*\[[^\]\n]{0,60}\]\s*/, "")).join("\n").trim();
}

const MAX_EVENTS = 6;

/**
 * 沒有對話的 App（日記、朋友圈、查手機、雲端回覆以外的生成）：最近幾件事各自查一次。
 * events 是依時間排好的事件文字（舊到新），取最後 6 件，長的拆段，最多 10 路。
 */
export function buildEventRecallQuery(events: string[]): RecallQuery | null {
    const cleaned = events.map(stripEventLabel).filter(Boolean).slice(-MAX_EVENTS);
    const routes = cleaned.flatMap(text => splitSegments(text)).slice(-MAX_ROUTES).map(text => ({ text, weight: 1 }));
    if (routes.length === 0) return null;
    return { routes, userText: cleaned.join("\n") };
}

// ── 實體 ───────────────────────────────────────────────

/** 使用者文字裡出現了哪條記憶的標籤（兩個字以上、不是太常見的標籤）。回傳 記憶 id → 命中幾個。 */
export function entityHits(userText: string, entries: MemoryEntry[]): Map<string, number> {
    const hits = new Map<string, number>();
    if (!userText.trim()) return hits;
    const text = userText.toLowerCase();
    const tagCount = new Map<string, number>();
    for (const entry of entries) {
        for (const tag of new Set((entry.tags ?? []).map(tag => tag.trim().toLowerCase()).filter(tag => tag.length >= 2))) {
            tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
        }
    }
    const maxDf = Math.max(3, Math.floor(entries.length * 0.08));
    for (const entry of entries) {
        let count = 0;
        for (const tag of new Set((entry.tags ?? []).map(tag => tag.trim().toLowerCase()))) {
            if (tag.length >= 2 && (tagCount.get(tag) ?? 0) <= maxDf && text.includes(tag)) count++;
        }
        if (count > 0) hits.set(entry.id, count);
    }
    return hits;
}

// ── 日期 ───────────────────────────────────────────────

/** vague：今天、最近、這週這類順口帶到的時間，有講到具體的事時只當小加分 */
export type DateRange = { start: number; end: number; vague?: true };

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };

function num(value: string): number {
    if (/^\d+$/.test(value)) return Number(value);
    if (CN_NUM[value]) return CN_NUM[value];
    const m = value.match(/^十([一二三四五六七八九])$/);
    if (m) return 10 + CN_NUM[m[1]];
    const n = value.match(/^([二三])十([一二三四五六七八九])?$/);
    if (n) return CN_NUM[n[1]] * 10 + (n[2] ? CN_NUM[n[2]] : 0);
    return NaN;
}

function dayStart(year: number, month: number, day: number): number {
    return new Date(year, month - 1, day).getTime();
}

const N = "(\\d{1,2}|[一二兩三四五六七八九十]{1,3})";

/**
 * 從使用者文字找出指到的日期範圍（本機時間）：
 * 2024年3月4日、2024-03-04、2024年3月、2024年；去年／今年／前年（＋幾月、幾號）；幾月幾號、12/15；
 * 三天前、兩週前、三個月前、半年前、兩年前、前幾天、去年今天、上週五；
 * 上上週／上週／這週、上上個月／上個月／這個月、今天、昨天、前天、大前天、這幾天、最近（簡體寫法也認）。
 * 沒寫年份的月份或日期：比今天晚就當去年。
 */
export function parseDateRanges(text: string, now: number): DateRange[] {
    const ranges: DateRange[] = [];
    const today = new Date(now);
    const y = today.getFullYear();
    const todayStart = dayStart(y, today.getMonth() + 1, today.getDate());
    const DAY = 86_400_000;
    const consumed: Array<[number, number]> = [];
    const overlaps = (i: number, len: number) => consumed.some(([s, e]) => i < e && i + len > s);
    const take = (re: RegExp, fn: (m: RegExpMatchArray) => DateRange | null) => {
        for (const m of text.matchAll(re)) {
            if (m.index === undefined || overlaps(m.index, m[0].length)) continue;
            const range = fn(m);
            if (range) { ranges.push(range); consumed.push([m.index, m.index + m[0].length]); }
        }
    };
    const yearOf = (word: string | undefined, month: number): number => {
        if (word === "去年") return y - 1;
        if (word === "前年") return y - 2;
        if (word === "今年") return y;
        return month > today.getMonth() + 1 ? y - 1 : y;
    };
    /** 幾月幾號；沒寫年份、今年的那天還沒到，指的是去年 */
    const dayRange = (word: string | undefined, month: number, day: number): DateRange => {
        let start = dayStart(yearOf(word, month), month, day);
        if (!word && start > todayStart) start = dayStart(y - 1, month, day);
        return { start: start - DAY, end: start + 2 * DAY };
    };
    const monthsAgo = (count: number) => {
        // 31 號往回推到沒有 31 號的月份，取那個月最後一天
        const last = new Date(y, today.getMonth() - count + 1, 0).getDate();
        return new Date(y, today.getMonth() - count, Math.min(today.getDate(), last)).getTime();
    };
    const around = (center: number, days: number): DateRange => ({ start: center - days * DAY, end: center + (days + 1) * DAY });
    // 寫出年份的
    take(/(?<!\d)(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})[號\u53f7日]?(?!\d)/g, m => {
        const year = Number(m[1]); const month = Number(m[2]); const day = Number(m[3]);
        if (!(year >= 1990 && year <= y + 1 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
        const start = dayStart(year, month, day);
        return { start: start - DAY, end: start + 2 * DAY };
    });
    take(new RegExp(`(?<!\\d)(\\d{4})年${N}月(份)?`, "g"), m => {
        const year = Number(m[1]); const month = num(m[2]);
        if (!(year >= 1990 && year <= y + 1 && month >= 1 && month <= 12)) return null;
        return { start: dayStart(year, month, 1), end: dayStart(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1) };
    });
    take(new RegExp(`(?:(去年|前年|今年)的?\\s*)?${N}月${N}[號\\u53f7日]`, "g"), m => {
        const month = num(m[2]); const day = num(m[3]);
        if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
        return dayRange(m[1], month, day);
    });
    take(new RegExp(`(?:(去年|前年|今年)的?\\s*)?${N}月(份)?`, "g"), m => {
        const month = num(m[2]);
        if (!(month >= 1 && month <= 12)) return null;
        const year = yearOf(m[1], month);
        return { start: dayStart(year, month, 1), end: dayStart(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1) };
    });
    // 12/15 這種寫法；前後接數字、小數點或斜線的不算（2024/1/2、0.5/1、1/2/3）。
    // 像分數的（1/2、2/3、3/4：前面比後面小、後面不超過 10）要後面接「號／日／那天」之類才算日期。
    take(/(?:(去年|前年|今年)的?\s*)?(?<![\d./])(\d{1,2})\/(\d{1,2})(?![\d./])(號|日|那天|當天|那晚|晚上|早上|中午|下午|上午)?/g, m => {
        const month = Number(m[2]); const day = Number(m[3]);
        if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
        if (month < day && day <= 10 && !m[1] && !m[4]) return null;
        return dayRange(m[1], month, day);
    });
    // 去年今天
    take(/(去年|前年)的?今天/g, m => around(dayStart(yearOf(m[1], today.getMonth() + 1), today.getMonth() + 1, today.getDate()), 1));
    // 幾天前、幾週前、幾個月前、幾年前：越久前說得越粗，前後放寬一點
    take(new RegExp(`${N}天前`, "g"), m => {
        const count = num(m[1]);
        return count >= 1 ? around(dayStart(y, today.getMonth() + 1, today.getDate() - count), count <= 3 ? 0 : count <= 10 ? 1 : 3) : null;
    });
    take(/(好)?(幾|几)天前|前(幾|几)天/g, () => ({ start: todayStart - 7 * DAY, end: todayStart - DAY }));
    take(new RegExp(`${N}(?:個|个)?(?:週|周|禮拜|礼拜|星期)前`, "g"), m => {
        const count = num(m[1]);
        return count >= 1 ? around(todayStart - count * 7 * DAY, 3) : null;
    });
    take(new RegExp(`${N}(?:個|个)月前`, "g"), m => {
        const count = num(m[1]);
        return count >= 1 ? around(monthsAgo(count), count === 1 ? 7 : 15) : null;
    });
    take(/半年前/g, () => around(monthsAgo(6), 30));
    take(new RegExp(`(?<!\\d)${N}年前`, "g"), m => {
        const count = num(m[1]);
        if (!(count >= 1)) return null;
        return count === 1 ? around(monthsAgo(12), 45) : { start: dayStart(y - count, 1, 1), end: dayStart(y - count + 1, 1, 1) };
    });
    const weekday = (today.getDay() + 6) % 7; // 週一＝0
    const thisWeek = todayStart - weekday * DAY;
    // 上週五、這週三；後面接別的詞的（這週天氣、上週一起、上週日記）不算星期幾
    take(/(上上|上|這|这|本)(?:個|个)?(?:週|周|禮拜|礼拜|星期)(一(?![起直樣样些下個个])|[二三四五六]|日(?![記记程常子])|天(?![氣气天]))/g, m => {
        const index = "一二三四五六日".indexOf(m[2] === "天" ? "日" : m[2]);
        const week = m[1] === "上上" ? thisWeek - 14 * DAY : m[1] === "上" ? thisWeek - 7 * DAY : thisWeek;
        return { start: week + index * DAY, end: week + (index + 1) * DAY };
    });
    take(/上上(個|个)?(週|周|禮拜|礼拜|星期)/g, () => ({ start: thisWeek - 14 * DAY, end: thisWeek - 7 * DAY }));
    take(/上上(個|个)?月/g, () => ({ start: new Date(y, today.getMonth() - 2, 1).getTime(), end: new Date(y, today.getMonth() - 1, 1).getTime() }));
    take(/上(個|个)?(週|周|禮拜|礼拜|星期)/g, () => ({ start: thisWeek - 7 * DAY, end: thisWeek }));
    take(/(這|这|本)(個|个)?(週|周|禮拜|礼拜|星期)/g, () => ({ start: thisWeek, end: todayStart + DAY, vague: true }));
    take(/(這|这|本)(個|个)?月(?!份)/g, () => ({ start: dayStart(y, today.getMonth() + 1, 1), end: todayStart + DAY, vague: true }));
    take(/上(個|个)?月/g, () => {
        const month = today.getMonth(); // 0-based 本月 → 上個月的 1-based 是 month
        const year = month === 0 ? y - 1 : y;
        const m1 = month === 0 ? 12 : month;
        return { start: dayStart(year, m1, 1), end: dayStart(y, today.getMonth() + 1, 1) };
    });
    take(/大前天/g, () => ({ start: todayStart - 3 * DAY, end: todayStart - 2 * DAY }));
    take(/前天/g, () => ({ start: todayStart - 2 * DAY, end: todayStart - DAY }));
    take(/昨天|昨晚/g, () => ({ start: todayStart - DAY, end: todayStart }));
    take(/今天|今晚|今早/g, () => ({ start: todayStart, end: todayStart + DAY, vague: true }));
    take(/(這|这|最近)(幾|几)天/g, () => ({ start: todayStart - 6 * DAY, end: todayStart + DAY, vague: true }));
    take(/最近/g, () => ({ start: todayStart - 13 * DAY, end: todayStart + DAY, vague: true }));
    // 只說年份（整年）：放最後，前面「去年三月」「2024年3月」這類已經先認走了
    take(/(?<!\d)(\d{4})年(?![\d一二兩三四五六七八九十]{1,3}月)/g, m => {
        const year = Number(m[1]);
        if (!(year >= 1990 && year <= y + 1)) return null;
        return { start: dayStart(year, 1, 1), end: dayStart(year + 1, 1, 1) };
    });
    take(/去年|前年|今年/g, m => {
        const year = m[0] === "去年" ? y - 1 : m[0] === "前年" ? y - 2 : y;
        const range = { start: dayStart(year, 1, 1), end: Math.min(dayStart(year + 1, 1, 1), todayStart + DAY) };
        return m[0] === "今年" ? { ...range, vague: true } : range;
    });
    return ranges;
}

/** 記憶記下的是哪段時間：有 timeSpan（總結的事件起訖）就用它，否則用建立時間。 */
export function memoryTimeRange(entry: MemoryEntry): DateRange | null {
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    // 只有日期（搬家來的）當成本機那天中午，不要被當成 UTC 半夜而跑到前一天
    const [a, b] = span.split("~").map(part => {
        const text = part.trim();
        return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00` : text);
    });
    if (Number.isFinite(a)) return { start: a, end: Number.isFinite(b) ? b : a };
    const created = Date.parse(entry.createdAt);
    return Number.isFinite(created) ? { start: created, end: created } : null;
}

export function dateHits(ranges: DateRange[], entries: MemoryEntry[]): Set<string> {
    const hits = new Set<string>();
    if (ranges.length === 0) return hits;
    for (const entry of entries) {
        const span = memoryTimeRange(entry);
        if (!span) continue;
        if (ranges.some(range => span.start < range.end && span.end >= range.start)) hits.add(entry.id);
    }
    return hits;
}

/** 指到明確日期的加分；只是順口提到「今天／最近」、話裡另有具體的事時的加分 */
export const DATE_BOOST = 0.25;
export const VAGUE_DATE_BOOST = 0.02;

const TIME_WORDS = /今天|今晚|今早|最近|(這|这|最近|前)(幾|几)天|(這|这|本)(個|个)?(週|周|禮拜|礼拜|星期|月)|今年/g;
/** 「最近怎麼樣」「今天過得好嗎」這類沒有指到什麼事的說法 */
const SMALL_TALK = /怎麼樣|怎么样|怎樣|怎样|如何|過得|过得|還好|还好|好不好|好嗎|好吗|在忙|忙不忙|忙|幹嘛|干嘛|做什麼|做什么|做了|什麼|什么|事情|新鮮事|新鲜事|事|發生|发生|有沒有|有没有|告訴我|告诉我|跟我說|跟我说|說說|说说|聊聊|還記得|还记得|記得|记得|哈+|嗯+|[我你妳您他她它們们的了嗎吗呢啊喔哦吧呀啦耶欸是在有都還还也就跟和說说想]/g;

/** 除了時間和寒暄，還有沒有講到具體的人事物。 */
export function hasTopic(text: string): boolean {
    return text.replace(TIME_WORDS, "").replace(SMALL_TALK, "").replace(/[^\p{L}\p{N}]/gu, "").length >= 2;
}

/** 日期線索的加分：記憶 id → 加多少。有主題時，今天／最近不蓋過主題。 */
export function dateBoosts(userText: string, entries: MemoryEntry[], now: number): Map<string, number> {
    const boosts = new Map<string, number>();
    const ranges = parseDateRanges(userText, now);
    const vague = ranges.filter(range => range.vague);
    if (vague.length > 0) {
        const boost = hasTopic(userText) ? VAGUE_DATE_BOOST : DATE_BOOST;
        for (const id of dateHits(vague, entries)) boosts.set(id, boost);
    }
    for (const id of dateHits(ranges.filter(range => !range.vague), entries)) boosts.set(id, DATE_BOOST);
    return boosts;
}
