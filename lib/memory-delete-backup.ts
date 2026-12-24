// lib/memory-delete-backup.ts
// 記憶庫多選刪除：刪之前把選到的記憶整條備份起來（含向量，復原後照原樣想起），可以從記憶頁復原。
// - 每個角色一個鍵（float_memory_delete_v1_<角色>），跟記憶一起備份，只留最近 10 次
// - 刪除走跟單條刪除一樣的路（deleteMemoryEntry 逐條刪）：事件盒與連結裡的 id 不另外改，
//   盒與連結本來就只認還在的記憶；復原時原 id 放回去，盒會重新認得它們
import type { MemoryEntry } from "./memory-types";
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, kvSetAsync } from "./kv-db";
import { resetLinkBackfill } from "./memory-links";

export const DELETE_BACKUP_PREFIX = "float_memory_delete_v1_";
export const DELETE_BACKUP_KEEP = 10;

/** characterName：刪角色時一起刪的，記下名字（角色不在了，復原時要認得是誰的） */
export type DeleteRecord = { id: string; at: string; entries: MemoryEntry[]; characterName?: string };

export function deleteBackupKey(characterId: string): string {
    return `${DELETE_BACKUP_PREFIX}${characterId}`;
}

export function loadDeleteRecords(characterId: string): DeleteRecord[] {
    try {
        const raw = kvGet(deleteBackupKey(characterId));
        const data: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(data) ? data as DeleteRecord[] : [];
    } catch {
        return [];
    }
}

/** 有備份的每個角色（含已經刪掉的角色）。 */
export function listDeleteRecordOwners(): Array<{ characterId: string; records: DeleteRecord[] }> {
    return kvKeysWithPrefix(DELETE_BACKUP_PREFIX)
        .map(key => key.slice(DELETE_BACKUP_PREFIX.length))
        .map(characterId => ({ characterId, records: loadDeleteRecords(characterId) }))
        .filter(owner => owner.records.length > 0);
}

export function lastDeleteRecord(characterId: string): DeleteRecord | undefined {
    return loadDeleteRecords(characterId).at(-1);
}

export type DeleteDeps = {
    remove: (id: string) => Promise<void>;
    /** 一次刪掉全部（同一筆交易，不會只刪一半）；沒給就逐條刪 */
    removeAll?: (ids: string[]) => Promise<void>;
    save: (entry: MemoryEntry) => Promise<unknown>;
    write?: (key: string, value: string) => Promise<void>;
    now?: () => number;
};

/** 先備份（寫不進去就丟錯、一條都不刪），再逐條刪。回傳這次的備份。 */
export async function deleteWithBackup(characterId: string, entries: MemoryEntry[], deps: DeleteDeps, characterName?: string): Promise<DeleteRecord | null> {
    if (entries.length === 0) return null;
    const now = (deps.now ?? Date.now)();
    const record: DeleteRecord = { id: `del_${now}_${Math.random().toString(36).slice(2, 8)}`, at: new Date(now).toISOString(), entries, ...(characterName !== undefined ? { characterName } : {}) };
    const next = [...loadDeleteRecords(characterId), record].slice(-DELETE_BACKUP_KEEP);
    const key = deleteBackupKey(characterId);
    const previous = kvGet(key);
    try {
        await (deps.write ?? kvSetAsync)(key, JSON.stringify(next));
    } catch (error) {
        // 沒刪成：把記憶體裡那筆備份也退掉，免得出現一筆不存在的「復原」
        if (previous === null) kvRemove(key);
        else kvSet(key, previous);
        throw error;
    }
    if (deps.removeAll) await deps.removeAll(entries.map(entry => entry.id));
    else for (const entry of entries) await deps.remove(entry.id);
    return record;
}

/** 復原最近一次（或指定那次）多選刪除：記憶照原樣放回去，備份拿掉。回傳放回幾條。 */
export async function restoreDeleted(characterId: string, deps: DeleteDeps, recordId?: string): Promise<{ restored: number; entries: MemoryEntry[] }> {
    const records = loadDeleteRecords(characterId);
    const record = recordId ? records.find(item => item.id === recordId) : records.at(-1);
    if (!record) return { restored: 0, entries: [] };
    // 資料庫打不開時 save 回傳 false：備份要留著，不能當成已復原
    for (const entry of record.entries) {
        if ((await deps.save(entry)) === false) throw new Error("記憶資料庫打不開");
    }
    await (deps.write ?? kvSetAsync)(deleteBackupKey(characterId), JSON.stringify(records.filter(item => item.id !== record.id)));
    // 刪除時連結已經清掉：排到閒下來時重新補
    resetLinkBackfill(characterId);
    return { restored: record.entries.length, entries: record.entries };
}
