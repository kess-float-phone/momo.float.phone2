// lib/whats-new.ts — 每版改了什麼（data/whats-new.json，新的在最上面），和這台看過到哪一版。
// 「這次更新了什麼」「更新紀錄」「更新 Float」都讀這一份。
import whatsNew from "@/data/whats-new.json";
import { loadCharacters } from "./character-storage";
import { kvGet, kvSet } from "./kv-db";
import { loadApiConfigs } from "./settings-storage";

/** 看過到哪一版：只記在這台，不進備份，清快取也不刪 */
const SEEN_KEY = "float_whats_new_seen_v1";
/** 跳出來時最多列幾行，其餘在「更新紀錄」 */
const MAX_LINES = 6;
/** 以前沒記過看到哪的，只講最近幾版 */
const UNKNOWN_SHOWS = 3;

/** date：合併那天（台北），YYYY-MM-DD；較舊的 Float 沒有這一格 */
export type WhatsNewEntry = { version: string; date?: string; lines: string[] };

/** 只收得下正常的樣子：版本是短字串，每版最多十二行 */
export function readWhatsNew(raw: unknown): WhatsNewEntry[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item: { version?: unknown; date?: unknown; lines?: unknown } | null) =>
        item && typeof item.version === "string" && /^[\d.-]{1,20}$/.test(item.version) && Array.isArray(item.lines)
            ? [{
                version: item.version,
                ...(typeof item.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? { date: item.date } : {}),
                lines: item.lines.filter((line): line is string => typeof line === "string" && line.trim() !== "").map(line => line.trim().slice(0, 80)).slice(0, 12),
            }]
            : []);
}

let all: WhatsNewEntry[] | null = null;
export const allNews = (): WhatsNewEntry[] => all ??= readWhatsNew(whatsNew);
export const currentVersion = (): string => allNews()[0]?.version ?? "";

/** 哪一版比較新：一段一段比數字，少的那段當 0 */
export function compareVersion(a: string, b: string): number {
    const left = a.split(/[.-]/).map(Number), right = b.split(/[.-]/).map(Number);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const gap = (left[i] || 0) - (right[i] || 0);
        if (gap) return gap;
    }
    return 0;
}

/** 好幾版合成一份重點：每版先拿最前面那行，還有位置再拿下一行；同一版的排在一起，新的在上 */
export function highlights(entries: WhatsNewEntry[], max = MAX_LINES): { lines: string[]; rest: number } {
    const take = entries.map(() => 0);
    const total = entries.reduce((sum, entry) => sum + entry.lines.length, 0);
    let left = Math.min(max, total);
    while (left > 0) entries.forEach((entry, i) => { if (left > 0 && take[i] < entry.lines.length) { take[i]++; left--; } });
    const lines = entries.flatMap((entry, i) => entry.lines.slice(0, take[i]));
    return { lines, rest: total - lines.length };
}

/** 這台還沒看過的那幾版。第一次安裝的人從現在這版開始記，不跳 */
export function unseenNews(entries = allNews()): WhatsNewEntry[] {
    const seen = kvGet(SEEN_KEY);
    if (seen) return entries.filter(entry => compareVersion(entry.version, seen) > 0);
    if (loadCharacters().length === 0 && loadApiConfigs().length === 0) {
        markNewsSeen(entries);
        return [];
    }
    return entries.slice(0, UNKNOWN_SHOWS);
}

/** 退回舊版再更新時，看過的不會再跳：只往新的記 */
export function markNewsSeen(entries = allNews()): void {
    const version = entries[0]?.version, seen = kvGet(SEEN_KEY);
    if (version && (!seen || compareVersion(version, seen) > 0)) kvSet(SEEN_KEY, version);
}

/** 照日期分組，新的在上 */
export function newsByDay(entries: WhatsNewEntry[]): Array<{ day: string; entries: WhatsNewEntry[] }> {
    const days: Array<{ day: string; entries: WhatsNewEntry[] }> = [];
    for (const entry of entries) {
        const [year, month, date] = (entry.date ?? "").split("-").map(Number);
        const day = year ? `${year} 年 ${month} 月 ${date} 日` : "更早";
        if (days.at(-1)?.day === day) days.at(-1)!.entries.push(entry); else days.push({ day, entries: [entry] });
    }
    return days;
}
