// lib/memory-import.ts
// 搬家：把別的地方帶來的一大段記憶文字（最多 5 萬字）整理成這個角色的長期記憶。
// - 先清理（換行、零寬字元、多餘空行），再按段落切成幾批，每批請模型拆成一件事一條、分好房間
// - 只新增，不取代、不改既有記憶；每條標上 metadata.origin = "import" 與同一個 importId，之後可以整批找出或移除
// - 新記憶之間、新舊記憶之間照平常的規則建連結
// API：角色私聊綁的 API，沒有就用記憶總結 API。

import type { MemoryEntry } from "./memory-types";
import { eventAtForDateKey, isAnotherTime } from "./memory-event-time";
import { getSystemTimeZone } from "./character-time";
import { MEMORY_CATEGORIES } from "./memory-types";
import { MEMORY_MOODS, MEMORY_ROOMS } from "./memory-rooms";
import { extractJson, findDuplicate, parseSummaryItems, type SummaryItem } from "./memory-scoring";

export const IMPORT_MAX_CHARS = 50_000;
/** 一批最多這麼多字，太長模型容易漏或截斷 */
export const IMPORT_CHUNK_CHARS = 4_000;
export const IMPORT_ORIGIN = "import";

/** 清理貼上的文字：統一換行、拿掉零寬字元與行尾空白、空行最多留一行，最多 5 萬字。 */
export function cleanImportText(raw: string): string {
    return raw
        .replace(/\r\n?/g, "\n")
        .replace(/[\u200B-\u200D\uFEFF\u2060]/g, "")
        .replace(/\t/g, " ")
        .split("\n")
        .map(line => line.replace(/[ \u3000]+$/g, ""))
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
        .slice(0, IMPORT_MAX_CHARS);
}

/** 按段落切批；一段本身太長時再按行、最後按字數切。每批不超過 size 字。 */
export function chunkImportText(text: string, size = IMPORT_CHUNK_CHARS): string[] {
    const pieces: string[] = [];
    const pushLong = (part: string) => {
        if (part.length <= size) { pieces.push(part); return; }
        const lines = part.split("\n");
        if (lines.length > 1) { lines.forEach(pushLong); return; }
        for (let i = 0; i < part.length; i += size) pieces.push(part.slice(i, i + size));
    };
    text.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).forEach(pushLong);
    const chunks: string[] = [];
    let current = "";
    for (const piece of pieces) {
        if (current && current.length + piece.length + 2 > size) {
            chunks.push(current);
            current = "";
        }
        current = current ? `${current}\n\n${piece}` : piece;
    }
    if (current) chunks.push(current);
    return chunks;
}

export function buildImportPrompt(characterName: string, chunk: string, part: number, total: number): string {
    return `你是${characterName}。下面是從別的地方帶過來的、你和對方之間的記憶紀錄（第 ${part}／${total} 段）。把它整理成你自己記得的事，一件事一條。

記憶紀錄：
${chunk}

要求：
- 用第一人稱「我」寫，「我」就是${characterName}；保留原文的細節、名字、時間和感受，不要摘要掉、不要合併不同的事、不要編造原文沒有的事
- 原文裡的格式符號、標題、編號、重複的段落不用保留；看不懂的雜訊略過
- 每條 20-120 字，能單獨看懂
- importance：1（瑣碎）到 5（非常重要）的整數
- category 只能從這些分類代號選一個：${MEMORY_CATEGORIES.map(item => `${item.id}（${item.label}）`).join("、")}
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）
- room：這件事放在心裡哪個房間，只能從這些代號選一個：${MEMORY_ROOMS.map(room => `${room.id}（${room.label}：${room.hint}）`).join("、")}
- mood：記下這件事時的心情，只能從這些選一個：${MEMORY_MOODS.join("、")}
- date：原文寫得出這件事的日期就填 YYYY-MM-DD，否則填空字串

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"],"room":"recent","mood":"calm","date":""}]`;
}

export type ImportItem = SummaryItem & { date?: string };

/** 解析模型輸出；整段解析不出來回傳 null。date 不合格式就略過。 */
export function parseImportItems(text: string): ImportItem[] | null {
    const items = parseSummaryItems(text);
    if (!items) return null;
    const raw = extractJson(text, "[");
    const records = Array.isArray(raw) ? raw.filter(item => item && typeof item === "object" && typeof (item as Record<string, unknown>).content === "string" && ((item as Record<string, unknown>).content as string).trim()) : [];
    return items.map((item, i) => {
        const date = String((records[i] as Record<string, unknown> | undefined)?.date ?? "").trim();
        const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date));
        // 搬家不設便利貼、不糾正舊記憶
        const clean: ImportItem = { content: item.content, importance: item.importance, category: item.category, tags: item.tags };
        if (item.room) clean.room = item.room;
        if (item.mood) clean.mood = item.mood;
        if (valid) clean.date = date;
        return clean;
    });
}

/** 一條要新增的記憶（還沒有向量）。跟既有或同批的重複就回傳 null。 */
export function importItemToEntry(
    item: ImportItem,
    context: { characterId: string; importId: string; now: number; index: number; existing: Array<{ content: string; embedding?: number[] }> },
): MemoryEntry | null {
    // 原文寫了日期、跟同樣那次隔 3 天以上的經歷：是另一次
    const zone = getSystemTimeZone();
    const pool = item.date ? context.existing.filter(entry => !("createdAt" in entry) || !isAnotherTime(item, item.date!, entry as MemoryEntry, zone)) : context.existing;
    if (findDuplicate({ content: item.content }, pool) >= 0) return null;
    const iso = new Date(context.now).toISOString();
    return {
        id: `mem_lt_import_${context.now}_${context.index}_${Math.random().toString(36).slice(2, 8)}`,
        characterId: context.characterId,
        sourceApp: "chat",
        type: "long_term",
        content: item.content,
        importance: item.importance,
        ...(item.category ? { category: item.category } : {}),
        ...(item.tags.length ? { tags: item.tags } : {}),
        createdAt: iso,
        updatedAt: iso,
        metadata: {
            origin: IMPORT_ORIGIN,
            scoreV: 2,
            importId: context.importId,
            ...(item.date ? { timeSpan: `${item.date} ~ ${item.date}` } : {}),
            ...(item.date && eventAtForDateKey(item.date) ? { eventAt: eventAtForDateKey(item.date)! } : {}),
            ...(item.room ? { room: item.room } : {}),
            ...(item.mood ? { mood: item.mood } : {}),
            ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}),
            ...(item.room === "hopes" ? { hopeState: "active" } : {}),
        },
    };
}

export function isImported(entry: MemoryEntry): boolean {
    return entry.metadata?.origin === IMPORT_ORIGIN && typeof entry.metadata?.importId === "string";
}

/** 搬來後在真正的聊天裡被印證或糾正過：整批移除時保留。 */
export function isConfirmedOutsideImport(entry: MemoryEntry): boolean {
    return Boolean(entry.metadata?.confirmedOutsideImport);
}

/** count：整批移除會刪的條數；kept：聊天裡印證或糾正過、移除時會保留的條數。 */
export type ImportBatch = { importId: string; count: number; kept: number; at: string };

export type ImportRemovalPlan = { deleteIds: string[]; kept: number; boxUpdates: MemoryEntry[] };

/** 整批移除搬家（純函式）：聊天裡印證過的保留；被刪的從事件盒成員裡拿掉。 */
export function planImportRemoval(entries: MemoryEntry[], importId: string): ImportRemovalPlan {
    const batch = entries.filter(entry => isImported(entry) && entry.metadata?.importId === importId);
    const deleteIds = batch.filter(entry => !isConfirmedOutsideImport(entry)).map(entry => entry.id);
    const removed = new Set(deleteIds);
    const boxUpdates: MemoryEntry[] = [];
    for (const entry of entries) {
        if (entry.metadata?.origin !== "box" || removed.has(entry.id)) continue;
        const memberIds = Array.isArray(entry.metadata.memberIds) ? entry.metadata.memberIds.map(String) : [];
        if (!memberIds.some(id => removed.has(id))) continue;
        const metadata: Record<string, unknown> = { ...entry.metadata, memberIds: memberIds.filter(id => !removed.has(id)) };
        // integratedIds 照留：整合的經過裡還寫著被移除的事，靠它認出經過已經過期（見 isStaleBox）
        boxUpdates.push({ ...entry, metadata });
    }
    return { deleteIds, kept: batch.length - deleteIds.length, boxUpdates };
}

/** 記憶裡有哪幾次搬家（新的在前）。 */
export function listImportBatches(entries: MemoryEntry[]): ImportBatch[] {
    const map = new Map<string, ImportBatch>();
    for (const entry of entries) {
        if (!isImported(entry)) continue;
        const id = String(entry.metadata!.importId);
        const batch = map.get(id) ?? { importId: id, count: 0, kept: 0, at: entry.createdAt };
        if (isConfirmedOutsideImport(entry)) batch.kept++;
        else batch.count++;
        if (entry.createdAt < batch.at) batch.at = entry.createdAt;
        map.set(id, batch);
    }
    return [...map.values()].sort((a, b) => b.at.localeCompare(a.at));
}

export const CORE_IMPORT_MAX = 20;
export const CORE_EVENTS_MAX_CHARS = 12000;

/**
 * 核心記憶整理要讀的長期記憶：搬來、還沒在聊天裡印證過的最多 20 條（重要的先），其他照常；
 * 合計超過 1.2 萬字時只留最新的。回傳依時間排好。
 */
export function selectForCoreRun(entries: MemoryEntry[], maxImports = CORE_IMPORT_MAX, maxChars = CORE_EVENTS_MAX_CHARS): MemoryEntry[] {
    const imported = entries.filter(entry => isImported(entry) && !isConfirmedOutsideImport(entry));
    const keepImports = new Set([...imported].sort((a, b) => b.importance - a.importance).slice(0, maxImports).map(entry => entry.id));
    const pool = entries
        .filter(entry => !isImported(entry) || isConfirmedOutsideImport(entry) || keepImports.has(entry.id))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const out: MemoryEntry[] = [];
    let used = 0;
    for (const entry of pool) {
        const cost = entry.content.length + 30;
        if (out.length && used + cost > maxChars) break;
        out.push(entry);
        used += cost;
    }
    return out.reverse();
}

export type ImportProgress = { done: number; total: number; added: number };

export type ImportResult = { success: boolean; added: number; failedParts: number; importId: string; error?: string };

type ImportDeps = {
    call: (prompt: string, label: string) => Promise<{ content: string | null; error?: string; wasTruncated?: boolean }>;
    loadExisting: () => Promise<MemoryEntry[]>;
    embed?: (text: string) => Promise<number[] | null>;
    save: (entry: MemoryEntry) => Promise<boolean>;
    afterSave?: (added: MemoryEntry[], existing: MemoryEntry[]) => Promise<void> | void;
};

/**
 * 跑一次搬家。每批成功就先存，中途失敗時已存的保留（都標同一個 importId，可以整批移除）。
 * 全部批次都失敗才算失敗。
 */
export async function runMemoryImport(
    characterId: string,
    characterName: string,
    rawText: string,
    deps: ImportDeps,
    onProgress?: (progress: ImportProgress) => void,
    now: () => number = Date.now,
): Promise<ImportResult> {
    const importId = `import_${now()}_${Math.random().toString(36).slice(2, 8)}`;
    const text = cleanImportText(rawText);
    if (!text) return { success: false, added: 0, failedParts: 0, importId, error: "沒有可整理的內容" };
    const chunks = chunkImportText(text);
    const existing = (await deps.loadExisting()).filter(entry => entry.type === "long_term");
    const known: Array<{ content: string; embedding?: number[] }> = [...existing];
    const added: MemoryEntry[] = [];
    let failedParts = 0;
    let firstError: string | undefined;
    onProgress?.({ done: 0, total: chunks.length, added: 0 });
    for (const [i, chunk] of chunks.entries()) {
        const result = await deps.call(buildImportPrompt(characterName, chunk, i + 1, chunks.length), `搬家·${characterName}`);
        const items = result.content && !result.wasTruncated ? parseImportItems(result.content) : null;
        if (!items) {
            failedParts++;
            firstError ??= result.error || (result.wasTruncated ? "結果被截斷" : "結果無法解析");
        } else {
            for (const [index, item] of items.entries()) {
                const entry = importItemToEntry(item, { characterId, importId, now: now(), index: added.length + index, existing: known });
                if (!entry) continue;
                if (deps.embed) {
                    try { entry.embedding = (await deps.embed(entry.content)) ?? undefined; } catch { /* 沒向量也能靠關鍵字 */ }
                }
                let saveError = "";
                try { if (!(await deps.save(entry))) saveError = "記憶資料庫打不開"; } catch (error) { saveError = `記憶寫入失敗（${error instanceof Error ? error.message : String(error)}）`; }
                if (saveError) {
                    // 已經存好的照留，連結也補上
                    if (added.length && deps.afterSave) try { await deps.afterSave(added, existing); } catch { /* 連結之後會補 */ }
                    return { success: added.length > 0, added: added.length, failedParts: failedParts + chunks.length - i, importId, error: saveError };
                }
                known.push(entry);
                added.push(entry);
            }
        }
        onProgress?.({ done: i + 1, total: chunks.length, added: added.length });
    }
    if (added.length && deps.afterSave) {
        try { await deps.afterSave(added, existing); } catch (error) { console.warn("[MemoryImport] links skipped:", error); }
    }
    if (failedParts === chunks.length) return { success: false, added: 0, failedParts, importId, error: firstError };
    return { success: true, added: added.length, failedParts, importId, ...(firstError ? { error: firstError } : {}) };
}
