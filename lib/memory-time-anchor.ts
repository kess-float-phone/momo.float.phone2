// lib/memory-time-anchor.ts
// 整理記憶時把「昨天、前天、上週、剛才」這類相對說法換成實際日期，時間線才不會亂。
// 1. 給模型的日期對照與換算說明（照角色那邊的時區算每則事件是哪一天）
// 2. 整批都在同一天時，模型還是留下「昨天」之類的說法，就在後面補（M/D）；跨天的批次猜不準就不補
// 純函式，不呼叫模型、不寫資料。

import { getZonedWeekday } from "./character-time";

/** 這個時間在指定時區是哪一天（YYYY-MM-DD）；時間壞掉回空字串 */
export function zonedDateKey(iso: string, timeZone: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    try {
        const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
            timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        }).formatToParts(date).map(part => [part.type, part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
    } catch {
        return "";
    }
}

/** YYYY-MM-DD 往前或往後幾天，回傳 M/D */
export function shiftDateKey(key: string, days: number): string {
    const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "";
    const shifted = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
    return `${shifted.getUTCMonth() + 1}/${shifted.getUTCDate()}`;
}

/** 這批事件分布在哪幾天（照時間先後、不重複） */
export function summaryDateKeys(entries: Array<{ timestamp: string }>, timeZone: string): string[] {
    const keys: string[] = [];
    for (const entry of entries) {
        const key = zonedDateKey(entry.timestamp, timeZone);
        if (key && !keys.includes(key)) keys.push(key);
    }
    return keys.sort();
}

/** 日期對照最多列幾天（太多天就只寫起訖） */
const GUIDE_MAX_DAYS = 14;

/**
 * 給模型的時間換算說明：這批事件是哪幾天、星期幾，相對說法要照那則事件的日期換成實際日期。
 * 事件沒帶時間（關掉時間感知）時不用給，回傳空字串。
 */
/** 這個時刻在那個時區是幾點（0～23） */
const hoursIn = (iso: string, timeZone: string) => { const [hour, minute] = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).split(":").map(Number); return hour + minute / 60; };
/** 睡一覺至少這麼久沒說話 */
const SLEPT_HOURS = 5;
const WOKE = /起床|睡醒|剛醒|醒了|早安/, AWAKE = /還沒睡|沒睡|睡不著|要睡了|去睡|準備睡|熬夜|通宵/;
/**
 * 她說這句的時候，前一天算過完了沒有：過了半夜、還沒睡過，「明天」分不出是睡醒後的當天還是隔天，回 true。
 * 看前面的對話有沒有睡一覺的空檔、有沒有說起床；都沒有前文時，半夜到現在睡不滿一覺的算分不出來。before 只給她說的。
 */
export function beforeSleep(at: string, before: ReadonlyArray<{ at: string; text: string }>, timeZone: string): boolean {
    const now = Date.parse(at);
    if (!Number.isFinite(now)) return false;
    const past = hoursIn(at, timeZone), midnight = now - past * 3_600_000;
    if (past >= 12) return false;
    const lines = before.filter(line => { const time = Date.parse(line.at); return time <= now && now - time < 36 * 3_600_000; }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (!lines.length) return past < 8;
    let slept = false;
    const times = [...lines.map(line => Date.parse(line.at)), now];
    times.forEach((time, i) => {
        // 空檔要有一大段在半夜之後：晚上八點到十二點半沒說話不算睡過
        if (i > 0 && time - times[i - 1] >= SLEPT_HOURS * 3_600_000 && time - midnight >= 4 * 3_600_000) slept = true;
        const text = lines[i]?.text ?? "";
        if (time >= midnight && AWAKE.test(text)) slept = false;
        else if (time >= midnight && WOKE.test(text)) slept = true;
    });
    return !slept;
}

export function zonedHour(iso: string, timeZone: string): number {
    const at = new Date(iso);
    return Number.isFinite(at.getTime()) ? Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(at)) : NaN;
}

export function buildSummaryTimeGuide(entries: Array<{ timestamp: string }>, timeZone: string): string {
    const keys = summaryDateKeys(entries, timeZone);
    if (keys.length === 0) return "";
    const label = (key: string) => {
        const weekday = getZonedWeekday(new Date(`${key}T12:00:00Z`), "UTC");
        return `${shiftDateKey(key, 0)}（${weekday}）`;
    };
    const days = keys.length <= GUIDE_MAX_DAYS
        ? keys.map(label).join("、")
        : `${label(keys[0])} 到 ${label(keys[keys.length - 1])}，共 ${keys.length} 天`;
    return [
        "",
        "",
        "【時間換算】",
        `每則事件前面的時間是我這邊的時間（${timeZone}）。這批事件的日子：${days}。`,
        "事件裡的「今天、昨天、前天、明天、剛才、今天早上、昨晚、上週、上個月」這類說法，要照說這句話那則事件的日期換成實際日期寫進記憶。"
        + "例如 12/21 那則說「昨天去看電影」，就寫「12/20 去看電影」；「上週」這種說不準哪一天的，寫成大約的日期（例如「12/14 那週」）。不要照抄相對說法。",
        "凌晨說的「明天」可能是指睡醒後的同一天：照前後文判斷；分不出來就寫成「12/31 凌晨說的明天」。",
        "上面我之前記得的事裡，同樣的經歷如果又發生了一次（不是重提以前那次），照樣寫一條，並寫明是哪一天。",
    ].join("\n");
}

/** 補日期的相對說法與差幾天；「大前天」「後天」這類容易誤判或另有意思的不補 */
const RELATIVE_DAY_WORDS: Array<{ pattern: RegExp; offset: number }> = [
    { pattern: /(?<!大)前天/g, offset: -2 },
    { pattern: /昨天|昨晚|昨日/g, offset: -1 },
    { pattern: /今天|今早|今晚/g, offset: 0 },
    { pattern: /明天|明早|明晚/g, offset: 1 },
];

/** 相對說法後面緊接著已經寫了日期（例如「昨天（12/20）」「昨天 12/20」「昨天12月20日」） */
const DATE_RIGHT_AFTER = /^\s*[（(]?\s*(\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}[日號])/;

/**
 * 整批事件都在同一天時，模型留下的相對說法後面補上（M/D）。
 * - 只有一天才補：跨天的批次不知道是哪一則說的，補了可能補錯
 * - 同一個日期只補第一次出現的地方；內容裡已經寫了那個日期就不補
 * - 後面已經緊接著日期的不補
 */
export function annotateRelativeDays(content: string, dayKeys: string[], /** 還沒睡過的凌晨說的：「明天」不替她訂是哪一天 */ lateNight = false): string {
    if (dayKeys.length !== 1 || !content) return content;
    const base = dayKeys[0];
    const targets: Array<{ index: number; length: number; label: string }> = [];
    const usedLabels = new Set<string>();
    const matches: Array<{ index: number; length: number; offset: number }> = [];
    for (const { pattern, offset } of RELATIVE_DAY_WORDS) {
        for (const match of content.matchAll(pattern)) matches.push({ index: match.index ?? 0, length: match[0].length, offset });
    }
    matches.sort((a, b) => a.index - b.index);
    for (const match of matches) {
        const label = shiftDateKey(base, match.offset);
        if (!label || usedLabels.has(label)) continue;
        usedLabels.add(label);
        if (lateNight && match.offset === 1) {
            if (!/\d{1,2}\/\d{1,2}|凌晨/.test(content)) targets.push({ index: match.index, length: match.length, label: `${shiftDateKey(base, 0)} 凌晨說的` });
            continue;
        }
        if (new RegExp(`(^|[^\\d])${label.replace("/", "\\/")}(?!\\d)`).test(content)) continue;
        if (DATE_RIGHT_AFTER.test(content.slice(match.index + match.length))) continue;
        targets.push({ index: match.index, length: match.length, label });
    }
    let result = content;
    for (const target of targets.sort((a, b) => b.index - a.index)) {
        const end = target.index + target.length;
        result = `${result.slice(0, end)}（${target.label}）${result.slice(end)}`;
    }
    return result;
}
