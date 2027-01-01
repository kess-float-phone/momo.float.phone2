// lib/memory-access.ts — 各功能讀記憶的唯一入口。還算不算數（收回、結案、過期的事件盒）和有沒有別人在，都在這裡處理。
// 功能引擎禁止直接讀記憶庫、禁止自己接過濾；scripts/qa/gate/arch.mjs 會擋。只讀，不寫、不打額外的 API。
import { selectActiveCoreEntries } from "./core-memory-versions";
import { withoutStaleBoxes } from "./memory-boxes";
import { forSharedScene } from "./memory-private-scale";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt, unretracted, usableMemories } from "./memory-service";
import { loadMemoryEntries } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";

export type RecallMemories = typeof retrieveMemoriesForPrompt;
export type MemoryReader = {
    /** 照現在聊的想起幾條；排序、條數、額度都照記憶引擎 */
    recall: RecallMemories;
    /** 常駐的：核心、清單、側寫、便利貼 */
    core: typeof retrieveCoreMemoriesForPrompt;
    /** 不排序，把現在還算數的全部列出來 */
    list: (characterId: string) => Promise<{ core: MemoryEntry[]; longTerm: MemoryEntry[] }>;
    /** 到現在為止給出去的，有沒有不能給別人看的：照這些寫出來的東西之後別人也讀得到的話，要先看這個 */
    gavePrivate: () => boolean;
};

/**
 * others：這次的內容，除了他和她還有沒有別人看得到（其他角色、配角、公開的貼文）；說不準就當作有。
 * recall：提示詞檢視用不連線的那份，不給就是平常的。
 */
export function memoriesFor(others: boolean, recall: RecallMemories = retrieveMemoriesForPrompt): MemoryReader {
    let mine = false;
    const heard = (entries: MemoryEntry[]) => {
        if (others) return forSharedScene(entries);
        mine ||= entries.some(entry => forSharedScene([entry])[0] !== entry);
        return entries;
    };
    return {
        recall: async (...args) => heard(await recall(...args)),
        core: async (...args) => heard(await retrieveCoreMemoriesForPrompt(...args)),
        list: async characterId => {
            const stored = await loadMemoryEntries(characterId), longTerm = stored.filter(entry => entry.type === "long_term");
            return {
                core: heard(selectActiveCoreEntries(unretracted(characterId, stored).filter(entry => entry.type === "core"))),
                longTerm: heard(withoutStaleBoxes(usableMemories(characterId, longTerm), unretracted(characterId, longTerm))),
            };
        },
        gavePrivate: () => mine,
    };
}
