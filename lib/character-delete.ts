// lib/character-delete.ts
// 刪角色：預設留著他的記憶；使用者勾了「一起刪除記憶」才刪，而且先整份備份，可以在記憶庫復原。
// 只碰 characterId 是他的記憶；別的角色（含同一個群聊裡的人）各有自己的記憶，不受影響。
// 以前刪掉的角色留下的記憶不在這裡處理。
import { removeCharacterChatReferences } from "./character-chat-cleanup";
import { clearCharacterVersions } from "./character-version-storage";
import { deleteWithBackup, listDeleteRecordOwners, restoreDeleted, type DeleteDeps, type DeleteRecord } from "./memory-delete-backup";
import { deleteMemoryEntries, deleteMemoryEntry, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";

export type CharacterDeleteDeps = DeleteDeps & {
    load: (characterId: string) => Promise<MemoryEntry[]>;
    /** 私聊、聯絡人、群成員、版本這些原本就會清的 */
    cleanup: (characterId: string) => Promise<void>;
};

const memoryDeps: DeleteDeps = { remove: deleteMemoryEntry, removeAll: deleteMemoryEntries, save: saveMemoryEntry };

const defaultDeps: CharacterDeleteDeps = {
    ...memoryDeps,
    load: loadMemoryEntries,
    cleanup: async characterId => {
        await removeCharacterChatReferences(characterId);
        clearCharacterVersions(characterId);
    },
};

/**
 * 清掉角色在別處的資料（角色檔案本身由畫面拿掉）。withMemories 才動記憶，回傳刪了幾條。
 * 備份寫不進去就丟錯、什麼都不刪；後面的步驟失敗就把記憶放回去。
 */
export async function cleanupDeletedCharacter(
    character: { id: string; name: string },
    withMemories: boolean,
    deps: CharacterDeleteDeps = defaultDeps,
): Promise<number> {
    let record: DeleteRecord | null = null;
    if (withMemories) {
        const own = (await deps.load(character.id)).filter(entry => entry.characterId === character.id);
        record = await deleteWithBackup(character.id, own, deps, character.name);
    }
    try {
        await deps.cleanup(character.id);
    } catch (error) {
        if (record) await restoreDeleted(character.id, deps, record.id);
        throw error;
    }
    return record?.entries.length ?? 0;
}

export type DeletedCharacterMemories = { characterId: string; name: string; record: DeleteRecord };

/** 刪角色時一起刪掉的記憶（角色已經不在的），新的在前。 */
export function listDeletedCharacterMemories(existingIds: ReadonlySet<string>): DeletedCharacterMemories[] {
    return listDeleteRecordOwners()
        .filter(owner => !existingIds.has(owner.characterId))
        .flatMap(owner => owner.records
            .filter(record => record.characterName !== undefined)
            .map(record => ({ characterId: owner.characterId, name: record.characterName || "未命名", record })))
        .sort((a, b) => b.record.at.localeCompare(a.record.at));
}

export function restoreDeletedCharacterMemories(item: DeletedCharacterMemories) {
    return restoreDeleted(item.characterId, memoryDeps, item.record.id);
}
