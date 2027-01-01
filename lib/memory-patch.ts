// lib/memory-patch.ts — 「先讀整批、等模型幾十秒、再寫回」的流程共用：寫入時一定以資料庫裡最新的那條為準。
// 等待期間她改過或刪掉的，不能被舊資料蓋回去、也不能讓刪掉的復活。
import type { MemoryEntry } from "./memory-types";
import { patchMemoryEntry } from "./memory-storage";
import { compareTime } from "./time-order";

/** 比對用：這條有沒有被改過（向量不比） */
export function memorySnapshot(entry: MemoryEntry): string {
    return JSON.stringify([entry.content, entry.importance, entry.category, entry.tags, entry.updatedAt, entry.createdAt, entry.metadata]);
}

/** 讀出來之後沒被改、沒被刪才寫。回傳有沒有寫。 */
export async function saveIfUnchanged(entry: MemoryEntry, loaded: MemoryEntry): Promise<boolean> {
    const before = memorySnapshot(loaded);
    let written = false;
    await patchMemoryEntry(entry.id, current => {
        written = memorySnapshot(current) === before;
        return written ? entry : null;
    });
    return written;
}

/** 使用者手動新增或改過的記憶。 */
export function isUserMemory(entry: MemoryEntry): boolean {
    const origin = String(entry.metadata?.origin ?? "");
    return origin === "user_manual" || origin === "user_edited" || entry.id.includes("_manual_") || entry.metadata?.editedByUser === true;
}

/**
 * 使用者改過一條記憶後的標記（記憶庫、用到的記憶、校準共用）。
 * 事件盒保留 origin: "box"，不然成員清單、拆盒、重新整合全會失效。
 */
export function userEditMeta(source: MemoryEntry, contentChanged: boolean, nowIso: string): Record<string, unknown> {
    const origin = String(source.metadata?.origin ?? "");
    const isBoxEntry = origin === "box" || Array.isArray(source.metadata?.memberIds);
    const manual = origin === "user_manual" || origin === "user_edited" || source.id.includes("_manual_");
    return {
        origin: isBoxEntry ? "box" : manual ? "user_manual" : "user_edited",
        editedByUser: true,
        // 她改過字：寫的就是現在的樣子，改之前記的「做完、取消、後來變了」說的是舊的那句
        ...(contentChanged ? { contentEditedAt: nowIso, state: undefined, closedBy: undefined, past: undefined } : {}),
    };
}

/** 內容最後一次被改（糾正、校準、手動編輯）是什麼時候；沒改過回空字串。 */
/** 提煉核心時照這個排：記下的時間，之後改過內容就用改的時間 */
export const coreOrder = (entry: MemoryEntry): string => { const changed = contentChangedAt(entry); return compareTime(changed, entry.createdAt) > 0 ? changed : entry.createdAt; };

export function contentChangedAt(entry: MemoryEntry): string {
    const meta = entry.metadata ?? {};
    const lastAt = (list: unknown) => Array.isArray(list)
        ? list.map(item => String((item as { at?: unknown } | null)?.at ?? "")).sort(compareTime).pop() ?? ""
        : "";
    const edited = typeof meta.contentEditedAt === "string" ? meta.contentEditedAt : "";
    // 以前的手動編輯沒記時間：用最後更新時間代替
    const legacy = !edited && meta.editedByUser === true && !Array.isArray(meta.calibrations) ? entry.updatedAt ?? "" : "";
    return [lastAt(meta.corrections), lastAt(meta.calibrations), edited, legacy].sort(compareTime).pop() ?? "";
}
