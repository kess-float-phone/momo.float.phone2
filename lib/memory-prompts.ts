// lib/memory-prompts.ts — 她存的整理提示詞是哪一份：現在內建的、以前內建的、只差幾個字的、自己寫的。
// 前三種自動換成現在內建的，原本那份跟設定存在一起、可以還原；還原過的不再換。自己寫的一個字都不動。
import { PAST_PROMPTS } from "./memory-prompt-history";
import { DEFAULT_CORE_MEMORY_PROMPT, DEFAULT_SUMMARIZATION_PROMPT, type MemoryConfig } from "./memory-types";

export type PromptKind = "summary" | "core";
export const PROMPT_KINDS: readonly PromptKind[] = ["summary", "core"];
export const PROMPT_FIELD = { summary: "summarizationPrompt", core: "coreMemoryPrompt" } as const;
export const BUILTIN = { summary: DEFAULT_SUMMARIZATION_PROMPT, core: DEFAULT_CORE_MEMORY_PROMPT } as const;
/** 換過內建的提示詞就加一：每台手機比對一次 */
export const PROMPTS_ROUND = 1;
/** 行數一樣、總共改不到這麼多字的，算只差幾個字。多寫一行就是自己寫的 */
const FEW = 12;

export type PromptMatch = {
    /** now 現在內建的；past 以前內建的；near 跟某一版只差幾個字；own 自己寫的 */
    kind: "now" | "past" | "near" | "own";
    /** 最像哪一版（那一版開始用的日子；現在這版是空的） */
    from: string;
    /** 跟那一版不一樣的句子 */
    diff: string[];
};
const linesOf = (text: string) => text.replace(/\r/g, "").split("\n").map(line => line.trim()).filter(Boolean);

/** 兩行差幾個字；超過 limit 就不用再算 */
function apart(a: string, b: string, limit: number): number {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (Math.min(...next) > limit) return limit + 1;
        row = next;
    }
    return row[b.length];
}

/** 跟歷代內建版逐份比 */
export function matchPrompt(kind: PromptKind, text: string): PromptMatch {
    const mine = linesOf(text), all = [{ from: "", text: BUILTIN[kind] }, ...PAST_PROMPTS.filter(item => item.kind === kind)];
    let best: { from: string; diff: string[]; few: number } | undefined;
    for (const version of all) {
        const theirs = linesOf(version.text), known = new Set(theirs), diff = mine.filter(line => !known.has(line));
        let few = mine.length === theirs.length ? 0 : FEW + 1;
        for (let i = 0; i < mine.length && few <= FEW; i++) if (mine[i] !== theirs[i]) few += apart(mine[i], theirs[i], FEW);
        if (few === 0) return { kind: version.from ? "past" : "now", from: version.from, diff: [] };
        if (!best || few < best.few || (few === best.few && diff.length < best.diff.length)) best = { from: version.from, diff, few };
    }
    return { kind: best!.few <= FEW ? "near" : "own", from: best!.from, diff: best!.diff };
}

const NO_JSON = /(?:不要|禁止|別)[^，。]{0,6}json/i;
/** 程式會在後面接上新格式：她那份裡跟新格式打架的句子。只看欄位名字和輸出格式，不猜意思 */
export function clashing(kind: PromptKind, text: string): string[] {
    const lines = linesOf(text);
    if (kind === "summary") return lines.filter(line => /\b(?:correct|repeat_of|same_event)\b/i.test(line) || (!/json/i.test(text) && /輸出|格式/.test(line)) || NO_JSON.test(line));
    return lines.filter(line => /json/i.test(line) && !NO_JSON.test(line));
}

/** 讀設定時做一次：不是自己寫的就換成現在內建的，原本那份留著。沒有要動的回 null */
export function refreshPrompts(stored: Partial<MemoryConfig>, at = new Date().toISOString()): Partial<MemoryConfig> | null {
    if (stored.promptsRound === PROMPTS_ROUND) return null;
    const patch: Partial<MemoryConfig> = { promptsRound: PROMPTS_ROUND }, backup = { ...stored.promptBackup };
    for (const kind of PROMPT_KINDS) {
        const field = PROMPT_FIELD[kind], text = stored[field];
        if (!text?.trim()) { patch[field] = BUILTIN[kind]; continue; }
        if (stored.promptKept?.[kind]) continue;
        const match = matchPrompt(kind, text);
        if (match.kind === "own" || text === BUILTIN[kind]) continue;
        patch[field] = BUILTIN[kind];
        // 一字不差的舊內建版也留：要回到以前那份隨時可以
        if (match.kind !== "now") backup[kind] = { text, at, from: match.from, diff: match.diff };
    }
    if (Object.keys(backup).length) patch.promptBackup = backup;
    return patch;
}

/** 換回自動換掉之前的那份，以後不再自動換 */
export function restorePrompt(config: MemoryConfig, kind: PromptKind): MemoryConfig {
    const kept = config.promptBackup?.[kind];
    return kept ? { ...config, [PROMPT_FIELD[kind]]: kept.text, promptKept: { ...config.promptKept, [kind]: true } } : config;
}

const dayText = (from: string) => { const [year, month, day] = from.split("-").map(Number); return `${year}/${month}/${day} 起的內建版`; };
/** 平常用的是哪一份，寫給人看的一句 */
export function promptSay(config: Pick<MemoryConfig, "summarizationPrompt" | "coreMemoryPrompt">, kind: PromptKind): string {
    const match = matchPrompt(kind, config[PROMPT_FIELD[kind]] || BUILTIN[kind]);
    return match.kind === "now" ? "內建的" : match.kind === "past" ? `以前的內建版（${dayText(match.from)}）` : `你自己的（最像${match.from ? dayText(match.from) : "現在的內建版"}，不一樣的有 ${match.diff.length} 句）`;
}
