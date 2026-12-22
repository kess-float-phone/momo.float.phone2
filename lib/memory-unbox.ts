// lib/memory-unbox.ts
// 拆盒：把事件盒拆開，盒裡的記憶回到原本的房間各自被想起。
// - 動手前先把盒本身和成員的 boxId 備份到 float_memory_unbox_backup_v1（跟記憶一起備份），可以復原
// - 盒裡的記憶一條都不刪，只拿掉 boxId；盒本身（整理出來的那段經過）在備份裡留著
// - 可以單拆一盒，也可以整批拆掉之前用相似度開的舊盒

import type { MemoryEntry } from "./memory-types";
import { kvGet, kvSet } from "./kv-db";
import { isBox, isLegacySimilarityBox } from "./memory-boxes";

export const UNBOX_BACKUP_KEY = "float_memory_unbox_backup_v1";
export const UNBOX_BACKUP_KEEP = 20;

export type UnboxRecord = {
    id: string;
    at: string;
    /** 拆掉的盒（原樣） */
    boxes: MemoryEntry[];
    /** 拆盒前每條成員記憶的 boxId */
    members: Array<{ id: string; boxId: string }>;
};

export type UnboxPlan = { record: UnboxRecord; memberUpdates: MemoryEntry[]; deleteBoxIds: string[] };

/** 拆這些盒（純函式）：備份紀錄＋要更新的成員（拿掉 boxId）＋要拿掉的盒。 */
export function planUnbox(boxIds: string[], entries: MemoryEntry[], now: number, makeId: () => string): UnboxPlan | null {
    const wanted = new Set(boxIds);
    const boxes = entries.filter(entry => isBox(entry) && wanted.has(entry.id));
    if (boxes.length === 0) return null;
    const boxSet = new Set(boxes.map(box => box.id));
    const members = entries.filter(entry => !isBox(entry) && boxSet.has(String(entry.metadata?.boxId ?? "")));
    const memberUpdates = members.map(entry => {
        const metadata = { ...(entry.metadata ?? {}) };
        delete metadata.boxId;
        return { ...entry, metadata };
    });
    return {
        record: {
            id: makeId(),
            at: new Date(now).toISOString(),
            boxes,
            members: members.map(entry => ({ id: entry.id, boxId: String(entry.metadata!.boxId) })),
        },
        memberUpdates,
        deleteBoxIds: [...boxSet],
    };
}

/** 復原一筆拆盒（純函式）：盒放回去；成員還在、而且現在沒在別的盒裡的才放回盒裡。 */
export function planRestore(record: UnboxRecord, entries: MemoryEntry[]): { boxes: MemoryEntry[]; memberUpdates: MemoryEntry[] } {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const memberUpdates: MemoryEntry[] = [];
    for (const { id, boxId } of record.members) {
        const entry = byId.get(id);
        if (!entry || entry.metadata?.boxId) continue;
        memberUpdates.push({ ...entry, metadata: { ...(entry.metadata ?? {}), boxId } });
    }
    return { boxes: record.boxes.filter(box => !byId.has(box.id)), memberUpdates };
}

/** 之前用相似度開的舊盒。 */
export function legacySimilarityBoxIds(entries: MemoryEntry[]): string[] {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    return entries.filter(entry => isLegacySimilarityBox(entry, byId)).map(entry => entry.id);
}

function readAll(): Record<string, UnboxRecord[]> {
    try {
        const raw = kvGet(UNBOX_BACKUP_KEY);
        const data: unknown = raw ? JSON.parse(raw) : {};
        return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, UnboxRecord[]> : {};
    } catch {
        return {};
    }
}

export function loadUnboxRecords(characterId: string): UnboxRecord[] {
    const list = readAll()[characterId];
    return Array.isArray(list) ? list : [];
}

/** 存一筆拆盒備份（最新的在後面，最多留 20 筆）。 */
export function saveUnboxRecord(characterId: string, record: UnboxRecord): void {
    const all = readAll();
    all[characterId] = [...(all[characterId] ?? []), record].slice(-UNBOX_BACKUP_KEEP);
    kvSet(UNBOX_BACKUP_KEY, JSON.stringify(all));
}

export function removeUnboxRecord(characterId: string, recordId: string): void {
    const all = readAll();
    all[characterId] = (all[characterId] ?? []).filter(record => record.id !== recordId);
    kvSet(UNBOX_BACKUP_KEY, JSON.stringify(all));
}
