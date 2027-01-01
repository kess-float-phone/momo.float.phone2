// lib/memory-mood-context.ts
// 心情評估時帶幾條相關的舊記憶：聊到的事先（關鍵字、標籤），不夠再補還放不下的、心裡的重要事，
// 讓角色會想起舊帳或甜的時候。最多 4 條、合計 240 字，只在這次評估用，不寫回任何東西。

import type { MemoryEntry } from "./memory-types";
import { keywordScores, keywordTokens } from "./memory-scoring";
import { withoutStaleBoxes } from "./memory-boxes";
import { isDormant, moodOf, scoringRoom, unresolvedStateOf } from "./memory-rooms";

export const MOOD_MEMORY_LIMIT = 4;
export const MOOD_MEMORY_MAX_CHARS = 240;
const MOOD_MEMORY_ITEM_CHARS = 80;

/** 這條記憶帶著情緒（不是平靜，或在「放不下」「心裡」房間）。 */
function feltStrongly(entry: MemoryEntry, now: number, recallDays?: number): boolean {
    const mood = moodOf(entry);
    const room = scoringRoom(entry, now, recallDays);
    return (Boolean(mood) && mood !== "calm") || (room === "unresolved" && unresolvedStateOf(entry) === "open") || room === "bond";
}

/** entries：還算數的長期記憶（見 memory-access 的 list），收回的已經不在裡面 */
export function pickMoodMemories(
    entries: MemoryEntry[],
    recentText: string,
    options: { limit?: number; maxChars?: number; recall?: Record<string, { days: number }> } = {},
): string[] {
    const limit = options.limit ?? MOOD_MEMORY_LIMIT;
    const maxChars = options.maxChars ?? MOOD_MEMORY_MAX_CHARS;
    const pool = withoutStaleBoxes(entries).filter(entry => entry.type === "long_term" && entry.content.trim() && !isDormant(entry));
    if (pool.length === 0 || limit <= 0) return [];
    const keyword = keywordScores(keywordTokens(recentText.slice(-2000)), pool);
    const now = Date.now();
    const felt = (entry: MemoryEntry) => feltStrongly(entry, now, options.recall?.[entry.id]?.days);
    const scored = pool.map((entry, i) => ({
        entry,
        relevant: keyword[i] > 0,
        score: keyword[i] + (felt(entry) ? 0.3 : 0) + 0.2 * entry.importance,
    }));
    const relevant = scored.filter(item => item.relevant).sort((a, b) => b.score - a.score);
    // 沒聊到的，只補情緒重、重要度高的（最多 2 條）
    const fallback = scored
        .filter(item => !item.relevant && felt(item.entry) && item.entry.importance >= 0.6)
        .sort((a, b) => b.score - a.score || b.entry.createdAt.localeCompare(a.entry.createdAt))
        .slice(0, 2);
    const out: string[] = [];
    let used = 0;
    for (const { entry } of [...relevant, ...fallback]) {
        if (out.length >= limit) break;
        const text = entry.content.replace(/\s+/g, " ").trim().slice(0, MOOD_MEMORY_ITEM_CHARS);
        if (used + text.length > maxChars) continue;
        out.push(text);
        used += text.length;
    }
    return out;
}
