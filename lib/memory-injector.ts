// lib/memory-injector.ts
// Formats long-term memory entries into injectable prompt text.

import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { memoryCategoryLabel } from "./memory-types";
import { loadCharacters } from "./character-storage";
import { memoryTimeRange } from "./memory-recall-query";
import { boxTitle, isBox } from "./memory-boxes";

const DAY_MS = 86_400_000;

/** 某個時間在指定時區是哪一天（年、月、日）。時區無效就用本機。 */
function zonedYmd(time: number, timeZone?: string): { y: number; m: number; d: number } {
    try {
        const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(time));
        const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
        return { y: get("year"), m: get("month"), d: get("day") };
    } catch {
        const date = new Date(time);
        return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
    }
}

/**
 * 記憶的日期標籤：相對＋絕對，例如「3 週前（11/30）」「昨天（12/21）」「去年以前寫年份（2024/11/30）」。
 * 用記下的那段時間的結束日；日子照角色那邊的時區算。
 */
export function memoryDateLabel(entry: MemoryEntry, now: number, timeZone?: string): string {
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    // 搬家來的、沒寫日期的：建立時間是搬家那天，不是事情發生的那天
    if (!span && entry.metadata?.origin === "import") return "搬來的舊事";
    const range = memoryTimeRange(entry);
    if (!range) return "";
    // 事件盒的 timeSpan 是盒裡記憶事情發生的起訖（見 boxTimeSpan），不看整合或更新的時間，免得整合完變成「今天」
    const b = zonedYmd(now, timeZone);
    // 只寫日期的（搬家來的）就是那一天，不換時區
    const dateOnly = span.split("~").pop()?.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const a = dateOnly
        ? { y: Number(dateOnly[1]), m: Number(dateOnly[2]), d: Number(dateOnly[3]) }
        : zonedYmd(Math.min(range.end, now), timeZone);
    const days = Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / DAY_MS);
    const relative = days <= 0 ? "今天" : days === 1 ? "昨天" : days < 7 ? `${days} 天前`
        : days < 30 ? `${Math.floor(days / 7)} 週前` : days < 365 ? `${Math.floor(days / 30)} 個月前` : `${Math.floor(days / 365)} 年前`;
    const absolute = a.y === b.y ? `${a.m}/${a.d}` : `${a.y}/${a.m}/${a.d}`;
    return `${relative}（${absolute}）`;
}

function characterTimeZone(entry: MemoryEntry | undefined): string | undefined {
    if (!entry) return undefined;
    try {
        return loadCharacters().find(character => character.id === entry.characterId)?.timeZone || undefined;
    } catch {
        return undefined;
    }
}

/**
 * Format long-term memories for prompt injection.
 * The service layer already handles token-budget filtering,
 * so this just formats the selected entries.
 */
export function formatLongTermMemories(memories: MemoryEntry[], options: { now?: number; timeZone?: string | null } = {}): string {
    if (memories.length === 0) return "";
    const now = options.now ?? Date.now();
    const timeZone = options.timeZone === undefined ? characterTimeZone(memories[0]) : options.timeZone ?? undefined;

    const lines: string[] = [];
    for (const entry of memories) {
        // 事件盒帶標題；每條帶日期（相對＋絕對），讓角色知道是多久以前的事
        const label = isBox(entry) ? `事件：${boxTitle(entry)}` : memoryCategoryLabel(entry.category);
        const date = memoryDateLabel(entry, now, timeZone);
        const head = [label ? `[${label}]` : "", date].filter(Boolean).join(" ");
        lines.push(head ? `- ${head} ${entry.content}` : `- ${entry.content}`);
    }
    return lines.join("\n");
}

/** 多人劇情最多替幾位其他在場角色想起記憶。 */
export const OTHER_MEMORY_MAX_CHARACTERS = 4;

/** 其他在場角色每人最多想起幾條（多人同場時每個角色照一般的條數各自想起，最多 15 條） */
export const OTHER_MEMORY_MAX_ITEMS = 15;
/** 其他在場角色每人至少分到的 token 預算 */
export const OTHER_MEMORY_MIN_BUDGET = 300;

/**
 * 其他在場角色想起記憶用的設定：條數照記憶設定（最多 15 條）；
 * token 預算合計不超過主角色的預算，平分給每個人，每人至少 300。人數上限見 OTHER_MEMORY_MAX_CHARACTERS。
 */
export function otherMemoryConfig(config: MemoryConfig, count: number): MemoryConfig {
    const share = Math.floor(config.longTermTokenBudget / Math.max(1, count));
    return {
        ...config,
        longTermRecallLimit: Math.min(OTHER_MEMORY_MAX_ITEMS, config.longTermRecallLimit),
        longTermTokenBudget: Math.max(OTHER_MEMORY_MIN_BUDGET, share),
    };
}

/** 多人劇情：其他在場角色各自想起的事，每人一小段。 */
export function formatOtherCharacterMemories(list: Array<{ name: string; memories: MemoryEntry[]; timeZone?: string }>, now = Date.now()): string {
    const blocks = list
        .filter(item => item.memories.length > 0)
        .map(item => `【${item.name}】\n${formatLongTermMemories(item.memories, { now, timeZone: item.timeZone ?? null })}`);
    return blocks.length ? `# 其他在場角色記得的事\n各自只知道自己記得的，不要互相轉述：\n${blocks.join("\n")}` : "";
}

export function formatCoreMemories(memories: MemoryEntry[]): string {
    if (memories.length === 0) return "";

    const lines: string[] = [];
    for (const entry of memories) {
        lines.push(`- ${entry.content}`);
    }
    return lines.join("\n");
}
