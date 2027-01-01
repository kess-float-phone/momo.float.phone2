// lib/core-memory-restore.ts
// 「換回這版」：把舊版核心記憶的內容存成新的一版。不呼叫模型、不動常駐認知與整理進度、不刪任何版本。
// 有她收回過的內容的版本不給換回（core-retract-marks）；其他版本再對一次字詞，照字面講到的也拿掉。

import type { MemoryEntry } from "./memory-types";
import { loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { coreCoveredUntil, hasPrivateCore, nextCoreVersion, selectActiveCoreEntries } from "./core-memory-versions";
import { CORE_BUSY_MESSAGE, withCoreBuildLock } from "./core-memory-builder";
import { changedMessages, coreRetracted } from "./changed-messages";
import { CORE_BLOCKED_MESSAGE, hasRetractedMark, markFromRecords, markPatches, pendingRetracted } from "./core-retract-marks";
import { scrubRetracted, withoutRetracted } from "./memory-revise";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";

/** 跟著內容走的欄位；使用者編輯的記號不帶 */
const CARRIED_META = ["timeSpan", "sourceSessionIds", "summarizedLongTermEntries", "privatePart"];

export type CoreRestoreResult = { success: boolean; error?: string };

export async function restoreCoreVersion(characterId: string, entryId: string): Promise<CoreRestoreResult> {
    try {
        return await withCoreBuildLock<CoreRestoreResult>(characterId, async () => {
            // 以前的收回還沒補記號的先補；補不進去就不換
            await markFromRecords(characterId);
            const all = await loadMemoryEntries(characterId, { strict: true });
            const cores = all.filter(entry => entry.type === "core");
            const target = cores.find(entry => entry.id === entryId);
            if (!target) return { success: false, error: "這一版已經不在了" };
            if (selectActiveCoreEntries(cores).includes(target)) return { success: true };
            if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
            if (hasRetractedMark(target) || markPatches([target], pendingRetracted(characterId, all)).length) return { success: false, error: CORE_BLOCKED_MESSAGE };
            // 舊版沒經過後來的整理：收回過的全部再對一次（整理過的也算）；別的記憶也講到的照留
            const support = withoutRetracted(all, changedMessages(characterId)).filter(entry => entry.type === "long_term").map(entry => entry.content);
            const { text, removed } = scrubRetracted(target.content, coreRetracted(characterId).map(item => item.before), support);
            if (!text.trim()) return { success: false, error: "這一版的內容都來自收回過的訊息，沒有換回" };
            const now = new Date().toISOString();
            const carried = Object.fromEntries(Object.entries(target.metadata ?? {}).filter(([key]) => CARRIED_META.includes(key)));
            const entry: MemoryEntry = {
                id: `mem_core_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                characterId,
                sourceApp: target.sourceApp,
                type: "core",
                content: text,
                ...(target.embedding && !removed.length ? { embedding: target.embedding } : {}),
                importance: target.importance,
                createdAt: now,
                updatedAt: now,
                // coveredUntil：這版整理到哪。之後的長期記憶，下次自動整理會從那裡一起讀
                // writtenAt：內容是哪時候寫的。換回來不等於她又說了一次，之後的更正照樣算數
                metadata: { ...carried, ...(hasPrivateCore(target) ? { privatePart: true } : {}), coreVersion: nextCoreVersion(cores), restoredFrom: target.id, writtenAt: target.metadata?.writtenAt ?? target.createdAt, coveredUntil: coreCoveredUntil(target) },
            };
            if (!(await saveMemoryEntry(entry))) return { success: false, error: "記憶資料庫打不開，核心記憶沒有變動" };
            return { success: true };
        }, { success: false, error: CORE_BUSY_MESSAGE });
    } catch (error) {
        console.warn("[CoreMemory] restore failed:", error);
        return { success: false, error: "沒有換回成功，請再試一次" };
    }
}
