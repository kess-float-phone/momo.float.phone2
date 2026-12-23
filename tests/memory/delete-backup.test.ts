import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { DELETE_BACKUP_KEEP, deleteWithBackup, lastDeleteRecord, loadDeleteRecords, restoreDeleted } from "../../lib/memory-delete-backup";
import { kvSet } from "../../lib/kv-db";
import type { MemoryEntry } from "../../lib/memory-types";
import { mem } from "./helpers/factory";

function fakeDb(entries: MemoryEntry[]) {
    const db = new Map(entries.map(entry => [entry.id, entry]));
    const order: string[] = [];
    return {
        db,
        order,
        deps: {
            remove: async (id: string) => { order.push(`remove:${id}`); db.delete(id); },
            save: async (entry: MemoryEntry) => { db.set(entry.id, entry); },
            write: async (key: string, value: string) => { order.push("backup"); kvSet(key, value); },
        },
    };
}

test("多選刪除：先備份再刪，復原照原樣放回（含向量與盒的標記）", async () => {
    const a = mem({ content: "一", embedding: [1, 2], meta: { boxId: "box1" } });
    const b = mem({ content: "二" });
    const keep = mem({ content: "三" });
    const { db, order, deps } = fakeDb([a, b, keep]);
    const record = await deleteWithBackup("cd1", [a, b], deps);
    assert.equal(order[0], "backup");
    assert.deepEqual([...db.keys()], [keep.id]);
    assert.equal(lastDeleteRecord("cd1")?.id, record?.id);
    const result = await restoreDeleted("cd1", deps);
    assert.equal(result.restored, 2);
    assert.deepEqual(db.get(a.id), a);
    assert.equal(loadDeleteRecords("cd1").length, 0);
});

test("備份寫不進去就一條都不刪", async () => {
    const a = mem();
    const { db, deps } = fakeDb([a]);
    await assert.rejects(deleteWithBackup("cd2", [a], { ...deps, write: async () => { throw new Error("滿了"); } }));
    assert.ok(db.has(a.id));
});

test("只留最近幾次；沒有備份時復原什麼都不做", async () => {
    const { deps } = fakeDb([]);
    for (let i = 0; i < DELETE_BACKUP_KEEP + 2; i++) await deleteWithBackup("cd3", [mem()], { ...deps, now: () => 1000 + i });
    assert.equal(loadDeleteRecords("cd3").length, DELETE_BACKUP_KEEP);
    assert.equal((await restoreDeleted("cd4", deps)).restored, 0);
});
