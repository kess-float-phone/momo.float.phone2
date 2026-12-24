// lib/memory-revise-runner.ts — 復原一筆「跟著訊息改過」的記憶（規則見 memory-revise.ts）。角色正在整理記憶時不動。
import { loadMemoryConfig, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { isMemoryBusy, markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { loadReviseRecords, planReviseUndo, removeReviseRecord, type ReviseRecord } from "./memory-revise";
import { updateCoreRetracted } from "./changed-messages";
import { versionedAutoCores } from "./core-memory-versions";
import { loadCognitionState, loadProfile, saveCognitionBlock, saveProfile, type ProfileFieldId } from "./memory-cognition";
import type { CognitionBlockId } from "./memory-types";

/** 從核心記憶、常駐認知拿掉的：把那幾句加回現在這版，其他不動。 */
async function restoreScrubbed(characterId: string, record: ReviseRecord): Promise<boolean> {
    const from = record.from!;
    const text = record.entry.content;
    if (from.kind === "core") {
        const now = new Date().toISOString();
        const latest = versionedAutoCores((await loadMemoryEntries(characterId, { strict: true })).filter(entry => entry.type === "core"))[0];
        if (!latest) return false;
        if (latest.content.includes(text)) return true;
        return saveMemoryEntry({ ...latest, content: `${latest.content.trimEnd()}\n${text}`, updatedAt: now, embedding: undefined, metadata: { ...(latest.metadata ?? {}), contentEditedAt: now } });
    }
    if (from.kind === "cognition") {
        const block = from.block as CognitionBlockId;
        const items = (await loadCognitionState(characterId))[block];
        if (!items) return false;
        if (!items.some(item => item.text.includes(text))) await saveCognitionBlock(characterId, block, [...items, { text, ...(from.since ? { since: from.since } : {}), ...(from.seen ? { seen: from.seen } : {}) }]);
        return true;
    }
    const { profile } = await loadProfile(characterId);
    const field = from.field as ProfileFieldId;
    if (!profile[field]?.includes(text)) await saveProfile(characterId, { ...profile, [field]: [text, profile[field]].filter(Boolean).join("，") });
    return true;
}

export async function undoRevision(characterId: string, recordId: string): Promise<{ success: boolean; busy?: boolean; error?: string }> {
    if (isMemoryBusy(characterId)) return { success: false, busy: true };
    markMemoryBusy(characterId);
    try {
        const record = loadReviseRecords(characterId).find(item => item.id === recordId);
        if (!record) return { success: false };
        // 復原是她要留著：還沒輪到核心整理的，也不再去拿掉
        const keep = () => {
            const befores = new Set(record.reasons.filter(reason => reason.after === null).map(reason => reason.before));
            updateCoreRetracted(characterId, item => befores.has(item.before) ? null : item);
        };
        if (record.from) {
            if (!(await restoreScrubbed(characterId, record))) return { success: false };
            keep();
            await removeReviseRecord(characterId, record.id);
            return { success: true };
        }
        const current = (await loadMemoryEntries(characterId, { strict: true })).find(entry => entry.id === record.entry.id);
        const next = planReviseUndo(record, current, new Date().toISOString());
        if (!next) return { success: false, error: "這條之後又改過或刪掉了，沒有動它" };
        // 有設向量就補算一次；算不出來先不帶，照關鍵字想起
        const config = loadMemoryConfig();
        const apiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        if (apiConfig && resolveEmbeddingModel(apiConfig)) {
            try { next.embedding = (await generateEmbedding(next.content, apiConfig, { timeoutMs: 15000 })) ?? undefined; } catch { /* 先不帶 */ }
        }
        if (!(await saveMemoryEntry(next))) return { success: false };
        keep();
        await removeReviseRecord(characterId, record.id);
        return { success: true };
    } finally {
        unmarkMemoryBusy(characterId);
    }
}
