// lib/memory-cognition.ts
// 常駐認知層：每個角色幾塊有上限的清單（近況、喜好、約定、關係），隨核心記憶一起注入。
// 每次整理全量重寫並淘汰舊條目；使用者手動修正的條目原樣保留，不會被整理蓋掉。
// 每塊存成記憶資料庫裡一筆 type: "cognition" 的記錄，跟著記憶一起備份與還原。

import type { CognitionBlockId, MemoryEntry } from "./memory-types";
import { COGNITION_BLOCKS, DEFAULT_COGNITION_PROMPT } from "./memory-types";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { normalizeForDedup, parseCognitionBlocks } from "./memory-scoring";

export type CognitionItem = { text: string; manual?: boolean };
export type CognitionState = Record<CognitionBlockId, CognitionItem[]>;

const ITEM_MAX_CHARS = 120;

export function cognitionEntryId(characterId: string, blockId: CognitionBlockId): string {
    return `mem_cog_${characterId}_${blockId}`;
}

function emptyState(): CognitionState {
    return Object.fromEntries(COGNITION_BLOCKS.map(block => [block.id, []])) as unknown as CognitionState;
}

function itemsOf(entry: MemoryEntry | undefined): CognitionItem[] {
    const raw = entry?.metadata?.items;
    if (!Array.isArray(raw)) return [];
    return raw
        .map(item => (item && typeof item === "object" ? item as Record<string, unknown> : null))
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map(item => ({ text: String(item.text ?? "").trim().slice(0, ITEM_MAX_CHARS), manual: item.manual === true }))
        .filter(item => item.text);
}

export function readCognitionState(entries: MemoryEntry[]): CognitionState {
    const state = emptyState();
    for (const block of COGNITION_BLOCKS) {
        state[block.id] = itemsOf(entries.find(entry => entry.type === "cognition" && entry.metadata?.block === block.id));
    }
    return state;
}

export async function loadCognitionState(characterId: string): Promise<CognitionState> {
    return readCognitionState(await loadMemoryEntriesByType(characterId, "cognition"));
}

/** 注入用：每塊一筆，內容是「【區塊名】條目；條目」。空的區塊略過。 */
export function cognitionEntriesForPrompt(entries: MemoryEntry[]): MemoryEntry[] {
    const state = readCognitionState(entries);
    const result: MemoryEntry[] = [];
    for (const block of COGNITION_BLOCKS) {
        const items = state[block.id];
        if (items.length === 0) continue;
        const source = entries.find(entry => entry.metadata?.block === block.id)!;
        result.push({ ...source, content: `【${block.label}】${items.map(item => item.text).join("；")}` });
    }
    return result;
}

/** 寫入一塊清單（整理結果或使用者修正）。 */
export async function saveCognitionBlock(
    characterId: string,
    blockId: CognitionBlockId,
    items: CognitionItem[],
): Promise<void> {
    const now = new Date().toISOString();
    const existing = (await loadMemoryEntriesByType(characterId, "cognition"))
        .find(entry => entry.metadata?.block === blockId);
    const clean = items
        .map(item => ({ text: item.text.trim().slice(0, ITEM_MAX_CHARS), ...(item.manual ? { manual: true } : {}) }))
        .filter(item => item.text);
    await saveMemoryEntry({
        id: cognitionEntryId(characterId, blockId),
        characterId,
        sourceApp: "chat",
        type: "cognition",
        content: clean.map(item => item.text).join("；"),
        importance: 0.9,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        metadata: { block: blockId, items: clean },
    });
}

/** 合併整理結果：手動條目原樣保留在前，再補模型條目（去掉和手動重複的），補到上限為止。 */
export function mergeCognitionBlock(current: CognitionItem[], rewritten: string[], limit: number): CognitionItem[] {
    const manual = current.filter(item => item.manual);
    const seen = new Set(manual.map(item => normalizeForDedup(item.text)));
    const merged: CognitionItem[] = [...manual];
    for (const text of rewritten) {
        if (merged.length >= limit) break;
        const key = normalizeForDedup(text);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push({ text: text.slice(0, ITEM_MAX_CHARS) });
    }
    return merged;
}

function describeBlocks(state: CognitionState): string {
    return COGNITION_BLOCKS.map(block => {
        const items = state[block.id];
        const lines = items.length
            ? items.map(item => `  - ${item.text}${item.manual ? "（手動）" : ""}`).join("\n")
            : "  （空）";
        return `${block.id}「${block.label}」（最多 ${block.limit} 條）：\n${lines}`;
    }).join("\n");
}

/**
 * 依新增的記憶重寫整份認知清單。沒設記憶總結 API、模型失敗、截斷或解析不出來時整份不動。
 */
export async function rewriteCognition(
    characterId: string,
    characterName: string,
    newMemoriesText: string,
): Promise<{ success: boolean; error?: string }> {
    if (!newMemoriesText.trim()) return { success: false, error: "沒有新增的記憶" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "未配置記憶總結 API" };

    const state = await loadCognitionState(characterId);
    const prompt = DEFAULT_COGNITION_PROMPT
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{blocks\}\}/gi, describeBlocks(state))
        .replace(/\{\{events\}\}/gi, newMemoriesText);

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.2, label: `常駐認知·${characterName}` },
    );
    if (!result.content) return { success: false, error: result.error || "常駐認知整理失敗" };
    if (result.wasTruncated) return { success: false, error: "常駐認知整理結果疑似被截斷，已保留原清單" };

    const parsed = parseCognitionBlocks(result.content, COGNITION_BLOCKS.map(block => block.id));
    if (!parsed) return { success: false, error: "常駐認知整理結果無法解析，已保留原清單" };

    for (const block of COGNITION_BLOCKS) {
        const next = mergeCognitionBlock(state[block.id], parsed[block.id] ?? [], block.limit);
        await saveCognitionBlock(characterId, block.id, next);
    }
    return { success: true };
}
