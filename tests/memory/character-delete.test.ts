// 刪角色時選不選記憶：預設留著；一起刪要先備份、能復原、不碰別人
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { cleanupDeletedCharacter, listDeletedCharacterMemories, type CharacterDeleteDeps } from "../../lib/character-delete";
import { loadDeleteRecords, restoreDeleted } from "../../lib/memory-delete-backup";
import { kvSet } from "../../lib/kv-db";
import type { MemoryEntry } from "../../lib/memory-types";
import { mem } from "./helpers/factory";

function setup(id: string) {
    const entries = [mem({ characterId: id, content: "一", embedding: [1, 2] } as never), mem({ characterId: id, content: "二" }), mem({ characterId: "other", content: "群聊裡別人的" })];
    const db = new Map<string, MemoryEntry>(entries.map(entry => [entry.id, entry]));
    const log: string[] = [];
    const deps: CharacterDeleteDeps = {
        // 故意把全部都回傳：就算讀取混到別人的，也不能刪
        load: async () => [...db.values()],
        cleanup: async () => { log.push("cleanup"); },
        remove: async key => { db.delete(key); },
        removeAll: async keys => { log.push(`remove${keys.length}`); keys.forEach(key => db.delete(key)); },
        save: async entry => { db.set(entry.id, entry); },
        write: async (key, value) => { log.push("backup"); kvSet(key, value); },
    };
    return { db, log, deps, entries };
}

test("沒勾：記憶全部留著，也不留備份", async () => {
    const { db, log, deps } = setup("x1");
    assert.equal(await cleanupDeletedCharacter({ id: "x1", name: "甲" }, false, deps), 0);
    assert.equal(db.size, 3);
    assert.deepEqual(log, ["cleanup"]);
    assert.equal(loadDeleteRecords("x1").length, 0);
});

test("勾了：先備份再刪，只刪他自己的；角色不在了也找得到、放得回去", async () => {
    const { db, log, deps, entries } = setup("x2");
    assert.equal(await cleanupDeletedCharacter({ id: "x2", name: "甲" }, true, deps), 2);
    assert.deepEqual(log, ["backup", "remove2", "cleanup"]);
    assert.deepEqual([...db.values()].map(entry => entry.content), ["群聊裡別人的"]);
    const [item] = listDeletedCharacterMemories(new Set(["other"]));
    assert.equal(item.name, "甲");
    assert.equal(listDeletedCharacterMemories(new Set(["x2"])).length, 0, "角色還在的不列");
    await restoreDeleted("x2", deps, item.record.id);
    assert.deepEqual(db.get(entries[0].id), entries[0]);
    assert.equal(db.size, 3);
    assert.equal(listDeletedCharacterMemories(new Set()).length, 0);
});

test("備份寫不進去：什麼都不刪；後面清理失敗：記憶放回去", async () => {
    const a = setup("x3");
    await assert.rejects(cleanupDeletedCharacter({ id: "x3", name: "甲" }, true, { ...a.deps, write: async () => { throw new Error("滿了"); } }));
    assert.equal(a.db.size, 3);
    assert.deepEqual(a.log, []);
    const b = setup("x4");
    await assert.rejects(cleanupDeletedCharacter({ id: "x4", name: "甲" }, true, { ...b.deps, cleanup: async () => { throw new Error("清理失敗"); } }));
    assert.equal(b.db.size, 3);
    assert.equal(loadDeleteRecords("x4").length, 0);
});
