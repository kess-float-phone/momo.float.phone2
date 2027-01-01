// lib/memory-safety.ts — 過敏、身體狀況、不要提的：每次都從現在還算數的長期記憶直接列，不靠核心和清單有沒有抄到。
// 整條照寫，不切句、不補句；同一樣東西只列最新的那條，後來又講到那樣東西的也列最新一條，好了沒有由模型照日期看。不打 API。
import { safetyThings } from "./core-safety";
import { isClosed } from "./memory-closure";
import { isBox } from "./memory-boxes";
import { currentContent, howKnownOf } from "./memory-how-known";
import { memoryEventIso } from "./memory-event-time";
import { isUserMemory } from "./memory-patch";
import { saysNotToMention } from "./memory-proof";
import type { MemoryState } from "./memory-state";
import type { MemoryEntry } from "./memory-types";

/** 沒有特別標記、只寫「別說、別問」的，最多幾條 */
const LOOSE_LIMIT = 8;
const live = (entry: MemoryEntry): boolean => {
    if (entry.type !== "long_term" || isBox(entry) || entry.metadata?.fiction || isClosed(entry) || ["joke", "story"].includes(howKnownOf(entry) ?? "")) return false;
    // 整條被別條取代的看別條。做完、取消說的是裡面那件事，同一條裡的過敏、不要提的還算數；她寫的照列，後面會接現在怎樣了
    const state = entry.metadata?.state as Partial<MemoryState> | undefined;
    return !state?.by || Boolean(state.partly) || isUserMemory(entry);
};

/** 現在要一直記著的那幾條，新的在前 */
export function safetyNow(memories: readonly MemoryEntry[]): MemoryEntry[] {
    const all = memories.filter(live).map(entry => ({ entry, text: currentContent(entry), at: memoryEventIso(entry) || entry.createdAt }))
        .sort((a, b) => b.at.localeCompare(a.at) || a.entry.id.localeCompare(b.entry.id));
    const seen = new Set<string>(), picked = new Set<(typeof all)[number]>();
    let loose = 0;
    for (const one of all) {
        const things = safetyThings(one.text), fresh = things.filter(thing => !seen.has(thing)), flagged = one.entry.metadata?.keep === true || isUserMemory(one.entry);
        const quiet = saysNotToMention(one.text) && (flagged || one.text.includes("提") || loose++ < LOOSE_LIMIT);
        if (!fresh.length && !quiet && !(one.entry.metadata?.keep === true && !things.length)) continue;
        fresh.forEach(thing => seen.add(thing));
        picked.add(one);
        // 後來又講到同一樣的：一起列，不替它判斷
        for (const thing of fresh) { const later = all.find(other => other.at >= one.at && other !== one && other.text.includes(thing)); if (later) picked.add(later); }
    }
    return all.filter(one => picked.has(one)).map(one => one.entry);
}
