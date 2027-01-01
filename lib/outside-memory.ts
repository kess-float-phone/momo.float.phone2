// lib/outside-memory.ts — 自裝 App、現實橋直接寫進來的記憶：一模一樣的不重複存；從聊天那則來的，收回、改掉時跟著處理。
// 只管之後寫進來的；已經存著的不動。不呼叫模型。
import { changedMessages, noteCoreRetracted } from "./changed-messages";
import { getSystemTimeZone } from "./character-time";
import { clipText } from "./clip-text";
import { isBox } from "./memory-boxes";
import { isClosed } from "./memory-closure";
import { memoryEventDateKey } from "./memory-event-time";
import { isUserMemory } from "./memory-patch";
import { buildReviseRecord, onlyFrom, saveReviseRecords, sourceIds, withSources, withoutRetracted } from "./memory-revise";
import { loadMemoryEntriesByType, patchMemoryEntry, saveMemoryBatch, saveMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";

/** 現實橋寫的記憶最多幾個字 */
export const BRIDGE_MEMORY_MAX = 1000;

/** 一個做完才做下一個：同時送來兩次一樣的、剛寫完就收回的，都不會漏看 */
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
}

/** 同一位、同一種、字一模一樣的已經有了就不再存。byDay：有觸發時間的長期記憶，隔天又發生一次算另一件事，照存 */
export function saveOutsideMemory(entry: MemoryEntry, { byDay = false } = {}): Promise<"saved" | "same" | "failed"> {
    return inOrder(async () => {
        const zone = getSystemTimeZone(), text = entry.content.trim();
        const stored = withoutRetracted(await loadMemoryEntriesByType(entry.characterId, entry.type), changedMessages(entry.characterId));
        const same = stored.find(old => old.content.trim() === text && !isBox(old) && !old.metadata?.past && !isClosed(old)
            && (!byDay || entry.type === "core" || memoryEventDateKey(old, zone) === memoryEventDateKey(entry, zone)));
        if (!same) return await saveMemoryEntry(entry) ? "saved" : "failed";
        // 另一則訊息又說了一次：兩則都算來源，只收回其中一則時才不會整條拿掉。原本沒記來源的不動
        const from = sourceIds(entry);
        if (from.length && sourceIds(same).length) await patchMemoryEntry(same.id, current => withSources(current, from));
        return "same";
    });
}

/**
 * 收回（after 是 null）或改了現實橋寫的那則聊天：同一次存的記憶一起處理，先留底，記憶庫可以復原。她自己改過的不動。
 * 整理時併進過別的內容的，交給下次整理照句子改（見 memory-revise）。saidAgain：這幾則裡還有沒有說同一句的
 */
export function followBridgeMessage(characterId: string, message: { id: string; sessionId: string; createdAt: string }, before: string, after: string | null, saidAgain: (ids: readonly string[]) => boolean): Promise<void> {
    return inOrder(async () => {
        const gone = new Set([message.id]), now = new Date().toISOString(), old = before.trim();
        const entries = (await Promise.all((["core", "long_term"] as const).map(type => loadMemoryEntriesByType(characterId, type)))).flat()
            .filter(entry => entry.metadata?.origin === "reality_bridge" && !isUserMemory(entry) && sourceIds(entry).includes(message.id));
        for (const entry of entries) {
            const alone = onlyFrom(entry, gone);
            if (after !== null && (!alone || entry.content !== clipText(old, BRIDGE_MEMORY_MAX))) continue;
            if (!alone && !saidAgain(sourceIds(entry).filter(id => id !== message.id))) continue;
            const content = after === null ? null : clipText(after.trim(), BRIDGE_MEMORY_MAX) || null;
            if (alone) await saveReviseRecords(characterId, [buildReviseRecord(entry, { id: entry.id, content, changes: [{ ...message, before: old, after }] }, now, 0)]);
            await saveMemoryBatch([], [{
                id: entry.id,
                change: current => {
                    if (current.content !== entry.content || isUserMemory(current)) return null;
                    // 別則也說過同一句：只拿掉這則來源
                    if (!alone) return { ...current, metadata: { ...current.metadata, sourceMessageIds: sourceIds(current).filter(id => id !== message.id) } };
                    return content === null ? "delete" : { ...current, content, embedding: undefined, updatedAt: now, metadata: { ...current.metadata, contentEditedAt: now } };
                },
            }]);
            if (alone && content === null) noteCoreRetracted([characterId], message.id, old);
        }
    });
}
