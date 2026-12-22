// lib/memory-unbox.ts
// 拆盒：把事件盒拆開，盒裡的記憶回到原本的房間各自被想起。
// - 動手前先把盒本身（不含向量）和成員的 boxId 備份起來，確定寫進資料庫才拆；寫不進去就不動
// - 備份每個角色一個鍵（float_memory_unbox_v1_<角色>），跟記憶一起備份，每角色只留最近 20 筆
// - 盒裡的記憶一條都不刪，只拿掉 boxId；復原時盒放回去、還在的成員重新收進盒
// - 可以單拆一盒，也可以整批拆掉之前用相似度開的舊盒

import type { MemoryEntry } from "./memory-types";
import { kvGet, kvSetAsync } from "./kv-db";
import { isBox, isLegacySimilarityBox } from "./memory-boxes";

export const UNBOX_BACKUP_PREFIX = "float_memory_unbox_v1_";
export const UNBOX_BACKUP_KEEP = 20;

export type UnboxRecord = {
    id: string;
    at: string;
    /** 拆掉的盒（不含向量；復原時重算） */
    boxes: MemoryEntry[];
    /** 拆盒前每條成員記憶的 boxId */
    members: Array<{ id: string; boxId: string }>;
};

export type UnboxPlan = { record: UnboxRecord; memberUpdates: MemoryEntry[]; deleteBoxIds: string[] };

function withoutEmbedding(entry: MemoryEntry): MemoryEntry {
    const { embedding: _embedding, ...rest } = entry;
    return rest;
}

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
            boxes: boxes.map(withoutEmbedding),
            members: members.map(entry => ({ id: entry.id, boxId: String(entry.metadata!.boxId) })),
        },
        memberUpdates,
        deleteBoxIds: [...boxSet],
    };
}

/**
 * 復原一筆拆盒（純函式）：盒放回去；成員還在、而且現在沒在別的盒裡的才放回盒裡。
 * 盒的成員清單只留真的放回去的，和本來就指著這盒的。
 */
export function planRestore(record: UnboxRecord, entries: MemoryEntry[]): { boxes: MemoryEntry[]; memberUpdates: MemoryEntry[] } {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const memberUpdates: MemoryEntry[] = [];
    const attached = new Map<string, Set<string>>();
    const attach = (boxId: string, id: string) => (attached.get(boxId) ?? attached.set(boxId, new Set()).get(boxId)!).add(id);
    for (const { id, boxId } of record.members) {
        const entry = byId.get(id);
        if (!entry) continue;
        if (entry.metadata?.boxId === boxId) { attach(boxId, id); continue; }
        if (entry.metadata?.boxId) continue;
        memberUpdates.push({ ...entry, metadata: { ...(entry.metadata ?? {}), boxId } });
        attach(boxId, id);
    }
    for (const entry of entries) {
        const boxId = typeof entry.metadata?.boxId === "string" ? entry.metadata.boxId : "";
        if (boxId && record.boxes.some(box => box.id === boxId)) attach(boxId, entry.id);
    }
    const boxes = record.boxes
        .filter(box => !byId.has(box.id))
        .map(box => {
            const keep = attached.get(box.id) ?? new Set<string>();
            const memberIds = (Array.isArray(box.metadata?.memberIds) ? box.metadata!.memberIds.map(String) : []).filter(id => keep.has(id));
            const metadata: Record<string, unknown> = { ...(box.metadata ?? {}), memberIds };
            if (Array.isArray(box.metadata?.integratedIds)) metadata.integratedIds = box.metadata!.integratedIds.map(String).filter(id => keep.has(id));
            return { ...box, metadata };
        });
    return { boxes, memberUpdates };
}

/** 之前用相似度開的舊盒。 */
export function legacySimilarityBoxIds(entries: MemoryEntry[]): string[] {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    return entries.filter(entry => isLegacySimilarityBox(entry, byId)).map(entry => entry.id);
}

export function unboxBackupKey(characterId: string): string {
    return `${UNBOX_BACKUP_PREFIX}${characterId}`;
}

export function loadUnboxRecords(characterId: string): UnboxRecord[] {
    try {
        const raw = kvGet(unboxBackupKey(characterId));
        const data: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(data) ? data as UnboxRecord[] : [];
    } catch {
        return [];
    }
}

/** 存一筆拆盒備份（最新的在後面，最多留 20 筆）；確定寫進資料庫才回來，寫不進去會丟錯。 */
export async function saveUnboxRecord(characterId: string, record: UnboxRecord, write = kvSetAsync): Promise<void> {
    const next = [...loadUnboxRecords(characterId), record].slice(-UNBOX_BACKUP_KEEP);
    await write(unboxBackupKey(characterId), JSON.stringify(next));
}

export async function removeUnboxRecord(characterId: string, recordId: string, write = kvSetAsync): Promise<void> {
    await write(unboxBackupKey(characterId), JSON.stringify(loadUnboxRecords(characterId).filter(record => record.id !== recordId)));
}

export type UnboxDeps = {
    load: () => Promise<MemoryEntry[]>;
    save: (entry: MemoryEntry) => Promise<unknown>;
    remove: (ids: string[]) => Promise<void>;
    backup: (record: UnboxRecord) => Promise<void>;
    now?: () => number;
};

/** 拆盒的步驟：先備份（失敗就整個不動），再改成員，最後才拿掉盒。 */
export async function runUnbox(boxIds: string[], deps: UnboxDeps): Promise<{ boxes: number; members: number }> {
    const now = (deps.now ?? Date.now)();
    const plan = planUnbox(boxIds, await deps.load(), now, () => `unbox_${now}_${Math.random().toString(36).slice(2, 8)}`);
    if (!plan) return { boxes: 0, members: 0 };
    await deps.backup(plan.record);
    for (const member of plan.memberUpdates) await deps.save(member);
    await deps.remove(plan.deleteBoxIds);
    return { boxes: plan.deleteBoxIds.length, members: plan.memberUpdates.length };
}
