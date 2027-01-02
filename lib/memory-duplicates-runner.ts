// lib/memory-duplicates-runner.ts — 「重複的記憶」實際的讀寫：找、合併、標成不是同一件（規則見 memory-duplicates.ts）。
// 合併先留底（跟「合併紀錄」同一份，可以分開），留底寫不進去就不併；記憶那邊是同一筆交易，有一條剛被改過或刪掉就整組不動。不呼叫模型，也不算向量。

import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { kvGet, kvReload, kvRemove, kvSet, kvSetAsync } from "./kv-db";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy, withTabLock } from "./memory-busy";
import { findDuplicateGroups, pairKey, planDuplicateMerge, type DuplicateContext } from "./memory-duplicates";
import { isHowKnown } from "./memory-how-known";
import { memorySnapshot } from "./memory-patch";
import { sourceIds, withSources } from "./memory-revise";
import { talkedOf, withTalk } from "./memory-talked";
import { isMemoryMood } from "./memory-rooms";
import { mergeDuplicateInto, type SummaryItem } from "./memory-scoring";
import { loadMemoryEntriesByType, saveMemoryBatch } from "./memory-storage";
import { buildTextMergeRecord, loadTextMergeRecords, saveTextMergeRecords, textMergeBackupKey, type TextMergeRecord } from "./memory-text-dedupe";
import { isFromMyNote, type MemoryEntry } from "./memory-types";
import { undoTextMerge } from "./memory-text-merge-runner";
import { resolveUserIdentity } from "./settings-storage";
import { userPronouns } from "./user-pronouns";

export const NOT_SAME_PREFIX = "float_memory_not_same_v1_";
const NOT_SAME_KEEP = 3000;
const notSameKey = (characterId: string) => `${NOT_SAME_PREFIX}${characterId}`;

export function loadNotSame(characterId: string): string[] {
    try {
        const data: unknown = JSON.parse(kvGet(notSameKey(characterId)) ?? "[]");
        return Array.isArray(data) ? data.map(String) : [];
    } catch {
        return [];
    }
}

/** 加上或拿掉幾對「不是同一件」；照最新那份改，別的分頁剛標的不會不見。回傳真的新加的。 */
async function changeNotSame(characterId: string, add: readonly string[], remove: readonly string[] = []): Promise<string[]> {
    await kvReload(notSameKey(characterId));
    const before = loadNotSame(characterId), had = new Set(before), gone = new Set(remove);
    const fresh = [...new Set(add)].filter(key => !had.has(key));
    if (!fresh.length && !remove.length) return [];
    await kvSetAsync(notSameKey(characterId), JSON.stringify([...before.filter(key => !gone.has(key)), ...fresh].slice(-NOT_SAME_KEEP)));
    return fresh;
}

/** 這一組不是同一件：之後不再列。回傳記下的那幾對，反悔時拿掉。 */
export async function markNotSame(characterId: string, ids: readonly string[]): Promise<string[]> {
    return changeNotSame(characterId, ids.flatMap((id, i) => ids.slice(i + 1).map(other => pairKey(id, other))));
}
export async function unmarkNotSame(characterId: string, pairs: readonly string[]): Promise<void> {
    await changeNotSame(characterId, [], pairs);
}

export function duplicateContext(characterId: string): DuplicateContext {
    const character = loadCharacters().find(item => item.id === characterId);
    const identity = resolveUserIdentity(characterId, "chat");
    return {
        names: { user: identity?.name?.trim() || "使用者", she: userPronouns(identity?.gender).third, character: character?.name ?? "" },
        timeZone: normalizeTimeZone(character?.timeZone) ?? getSystemTimeZone(),
        now: Date.now(),
    };
}

/** 讀不到記憶會丟錯，不能當成沒有重複。 */
export async function loadDuplicateGroups(characterId: string, stopped?: () => boolean): Promise<MemoryEntry[][]> {
    await kvReload(notSameKey(characterId));
    const entries = await loadMemoryEntriesByType(characterId, "long_term", { strict: true });
    return findDuplicateGroups(entries.filter(entry => !isFromMyNote(entry)), duplicateContext(characterId), new Set(loadNotSame(characterId)), stopped);
}

export type DuplicateMerge = { recordIds: string[]; notSame: string[] };
export type DuplicateMergeResult = { status: "ok"; done: DuplicateMerge } | { status: "busy" | "changed" | "failed" };

const CHANGED = new Error("這幾條剛被改過");

// 房間照留下那條的，不帶過去：分開時才回得到一模一樣
const asItem = (entry: MemoryEntry): SummaryItem => ({
    content: entry.content, importance: entry.importance, category: entry.category, tags: entry.tags ?? [],
    ...(isMemoryMood(entry.metadata?.mood) ? { mood: entry.metadata.mood } : {}),
    ...(isHowKnown(entry.metadata?.howKnown) ? { howKnown: entry.metadata.howKnown } : {}),
});

/** 併成一條。members 是畫面上勾著的那幾條（讀出來的樣子），left 是同一組裡沒勾的：之後不再跟這條列在一起。 */
export async function mergeDuplicates(characterId: string, members: readonly MemoryEntry[], left: readonly MemoryEntry[] = []): Promise<DuplicateMergeResult> {
    if (isMemoryBusy(characterId)) return { status: "busy" };
    return withTabLock<DuplicateMergeResult>("summary", characterId, async () => {
        markMemoryBusy(characterId);
        try { return await mergeLocked(characterId, members, left); } finally { unmarkMemoryBusy(characterId); }
    }, { status: "busy" });
}

async function mergeLocked(characterId: string, members: readonly MemoryEntry[], left: readonly MemoryEntry[]): Promise<DuplicateMergeResult> {
    const { names, now, timeZone } = duplicateContext(characterId);
    const plan = planDuplicateMerge(members, { names, now });
    if (!plan) return { status: "changed" };
    let result = plan.kept;
    // 兩條各自是哪幾天聊到的，合在一起
    const talkOf = (entry: MemoryEntry) => { const talked = talkedOf(entry, timeZone); return talked ? [talked.first, talked.last] : []; };
    /** 有別條寫著「是它說的」：併掉之後照樣找得到是哪一條 */
    const idsOf = (entry: MemoryEntry): string[] => [entry.id, ...(Array.isArray(entry.metadata?.absorbed) ? entry.metadata.absorbed as string[] : [])];
    const records: TextMergeRecord[] = plan.merged.map(({ entry, added }, i) => {
        const target = result, item = asItem(entry), at = new Date(now + i).toISOString();
        const joined = withSources(mergeDuplicateInto(withTalk(target, talkOf(entry), timeZone), item, now + i), sourceIds(entry));
        const merged = { ...joined, metadata: { ...joined.metadata, absorbed: [...new Set([...idsOf(target).slice(1), ...idsOf(entry)])], ...(entry.metadata?.private ? { private: true } : {}) } };
        result = added ? { ...merged, content: target.content + added, metadata: { ...merged.metadata, contentEditedAt: at } } : merged;
        return { ...buildTextMergeRecord({ target, mergedTarget: result, item, timeSpan: String(entry.metadata?.timeSpan ?? ""), sourceApp: entry.sourceApp, added, now: now + i }), mergedEntry: entry };
    });

    const key = textMergeBackupKey(characterId);
    await kvReload(key);
    const before = kvGet(key);
    const dropBackup = async () => {
        if (before === null) kvRemove(key);
        else await kvSetAsync(key, before).catch(() => kvSet(key, before));
    };
    try { await saveTextMergeRecords(characterId, records); } catch { await dropBackup(); return { status: "failed" }; }

    const seen = new Set<string>();
    const unchanged = (shown: MemoryEntry, current: MemoryEntry) => {
        if (memorySnapshot(shown) !== memorySnapshot(current)) throw CHANGED;
        seen.add(current.id);
    };
    try {
        const saved = await saveMemoryBatch([], [
            { id: plan.kept.id, change: current => { unchanged(plan.kept, current); return { ...result, ...(current.embedding ? { embedding: current.embedding } : {}) }; } },
            ...plan.merged.map(({ entry }) => ({ id: entry.id, change: (current: MemoryEntry) => { unchanged(entry, current); return "delete" as const; } })),
        ], () => {
            // 有一條已經不在了：整組都不動
            if (seen.size !== members.length) throw CHANGED;
            return [];
        });
        if (!saved) { await dropBackup(); return { status: "failed" }; }
    } catch (error) {
        await dropBackup();
        return { status: error === CHANGED ? "changed" : "failed" };
    }

    // 沒勾的那幾條，和以前說過跟被併掉那條不是同一件的，都改成跟留下的這條比；記不下來不影響合併
    const gone = new Set(plan.merged.map(({ entry }) => entry.id));
    const carried = loadNotSame(characterId).map(pair => pair.split("|")).flatMap(([a, b]) => gone.has(a) && !gone.has(b) ? [b] : gone.has(b) && !gone.has(a) ? [a] : []).filter(id => id !== plan.kept.id);
    const notSame = await changeNotSame(characterId, [...members.flatMap(member => left.map(other => pairKey(member.id, other.id))), ...carried.map(id => pairKey(plan.kept.id, id))]).catch(() => []);
    return { status: "ok", done: { recordIds: records.map(record => record.id), notSame } };
}

/** 復原剛才那次合併：從最後併進去的開始分開，每一條都回到原本的樣子。 */
export async function undoDuplicateMerge(characterId: string, done: DuplicateMerge): Promise<"ok" | "busy" | "failed"> {
    await kvReload(textMergeBackupKey(characterId));
    // 已經分開過的（上次分到一半、或在合併紀錄裡按了）就跳過
    const left = new Set(loadTextMergeRecords(characterId).map(record => record.id));
    for (const id of done.recordIds.filter(id => left.has(id)).reverse()) {
        const result = await undoTextMerge(characterId, id);
        if (!result.success) return result.busy ? "busy" : "failed";
    }
    await unmarkNotSame(characterId, done.notSame).catch(() => { /* 還是不列，不影響記憶 */ });
    return "ok";
}
