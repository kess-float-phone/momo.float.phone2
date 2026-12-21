// lib/memory-scoring.ts
// Pure helpers for memory retrieval and summarization: scoring, tolerant JSON parsing, de-duplication.
// No browser or storage access here, so these can be checked in isolation.

import type { MemoryCategory, MemoryEntry } from "./memory-types";
import { isMemoryCategory } from "./memory-types";

export type ScoreWeights = { similarity: number; recency: number; importance: number };

/** 有向量時：相似度為主，時近性與重要度輔助。 */
export const VECTOR_SCORE_WEIGHTS: ScoreWeights = { similarity: 0.6, recency: 0.2, importance: 0.2 };

/** 時近性半衰期：30 天前的記憶時近分數剩一半。 */
const RECENCY_HALF_LIFE_DAYS = 30;

export function cosine(a: number[], b: number[]): number {
    if (!a.length || a.length !== b.length) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if (!na || !nb) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export function recencyScore(iso: string | undefined, now: number): number {
    const time = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(time)) return 0;
    const days = Math.max(0, (now - time) / 86_400_000);
    return Math.pow(0.5, days / RECENCY_HALF_LIFE_DAYS);
}

function clamp01(value: number): number {
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export type RankOptions = {
    queryEmbedding?: number[] | null;
    now: number;
    limit: number;
    tokenBudget: number;
    estimateTokens: (text: string) => number;
};

/**
 * 選出要注入的長期記憶。
 * - 有查詢向量：分數 = 相似度 + 時近性 + 重要度（加權）；沒有向量的記憶相似度記 0，仍可靠時近與重要度入選。
 * - 沒有查詢向量：照時間由新到舊。
 * 同一分類最多佔一半名額，避免某一類洗版；名額沒用完時再依序補滿。
 */
export function rankLongTermMemories(entries: MemoryEntry[], options: RankOptions): MemoryEntry[] {
    const { queryEmbedding, now, limit, tokenBudget, estimateTokens } = options;
    if (entries.length === 0 || limit <= 0 || tokenBudget <= 0) return [];

    let ordered: MemoryEntry[];
    if (queryEmbedding && queryEmbedding.length > 0) {
        const w = VECTOR_SCORE_WEIGHTS;
        ordered = entries
            .map(entry => ({
                entry,
                score: w.similarity * clamp01(entry.embedding?.length ? cosine(queryEmbedding, entry.embedding) : 0)
                    + w.recency * recencyScore(entry.createdAt, now)
                    + w.importance * clamp01(entry.importance),
            }))
            .sort((a, b) => b.score - a.score)
            .map(item => item.entry);
    } else {
        ordered = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    const perCategoryCap = Math.max(1, Math.ceil(limit / 2));
    const picked: MemoryEntry[] = [];
    const pickedIds = new Set<string>();
    const perCategory = new Map<string, number>();
    let used = 0;

    const tryPick = (entry: MemoryEntry, respectCap: boolean): boolean => {
        if (picked.length >= limit || pickedIds.has(entry.id)) return false;
        const key = entry.category ?? "";
        if (respectCap && key && (perCategory.get(key) ?? 0) >= perCategoryCap) return false;
        const tokens = estimateTokens(entry.content) + 4;
        if (used + tokens > tokenBudget) return false;
        picked.push(entry);
        pickedIds.add(entry.id);
        perCategory.set(key, (perCategory.get(key) ?? 0) + 1);
        used += tokens;
        return true;
    };

    for (const entry of ordered) tryPick(entry, true);
    for (const entry of ordered) tryPick(entry, false);
    return picked;
}

/** 從模型輸出裡挖出 JSON（容忍程式碼框、前後多餘文字、結尾多一個逗號）。 */
export function extractJson(text: string, open: "[" | "{"): unknown {
    const close = open === "[" ? "]" : "}";
    let body = text.trim().replace(/^```[a-zA-Z]*\s*/, "").replace(/```\s*$/, "").trim();
    const start = body.indexOf(open);
    const end = body.lastIndexOf(close);
    if (start < 0 || end <= start) return undefined;
    body = body.slice(start, end + 1);
    for (const candidate of [body, body.replace(/,\s*([\]}])/g, "$1")]) {
        try {
            return JSON.parse(candidate);
        } catch { /* try next */ }
    }
    return undefined;
}

export type SummaryItem = {
    content: string;
    importance: number;   // 0-1
    category?: MemoryCategory;
    tags: string[];
};

/**
 * 解析總結模型輸出的 JSON 陣列。整段解析不出來回傳 null（呼叫端整批不入庫）；
 * 個別欄位不合規就修正或略過該條。
 */
export function parseSummaryItems(text: string): SummaryItem[] | null {
    const data = extractJson(text, "[");
    if (!Array.isArray(data)) return null;
    const items: SummaryItem[] = [];
    for (const raw of data) {
        if (!raw || typeof raw !== "object") continue;
        const record = raw as Record<string, unknown>;
        const content = typeof record.content === "string" ? record.content.trim() : "";
        if (!content) continue;
        const level = Number(record.importance);
        const importance = Number.isFinite(level)
            ? (level > 1 ? clamp01((Math.round(level) - 1) / 4) : clamp01(level))
            : 0.5;
        const category = typeof record.category === "string" && isMemoryCategory(record.category.trim())
            ? record.category.trim() as MemoryCategory
            : undefined;
        const tags = Array.isArray(record.tags)
            ? Array.from(new Set(record.tags.map(tag => String(tag).trim()).filter(Boolean))).slice(0, 5)
            : [];
        items.push({ content, importance, category, tags });
    }
    return items;
}

/** 解析常駐認知層輸出：{ blockId: string[] }。解析不出來回傳 null。 */
export function parseCognitionBlocks(text: string, blockIds: readonly string[]): Record<string, string[]> | null {
    const data = extractJson(text, "{");
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const record = data as Record<string, unknown>;
    const result: Record<string, string[]> = {};
    for (const id of blockIds) {
        const value = record[id];
        result[id] = Array.isArray(value)
            ? value.map(item => String(item).trim()).filter(Boolean)
            : [];
    }
    return result;
}

/** 文字去重用的正規化：去空白與標點、轉小寫。 */
export function normalizeForDedup(text: string): string {
    return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/** 向量相似度達到這個值就視為同一件事。 */
export const DUPLICATE_SIMILARITY = 0.92;

/**
 * 找出與候選內容重複的既有記憶：有向量就比相似度，否則比正規化後的文字。
 */
export function findDuplicate(
    candidate: { content: string; embedding?: number[] },
    existing: Array<{ content: string; embedding?: number[] }>,
): number {
    const key = normalizeForDedup(candidate.content);
    for (let i = 0; i < existing.length; i++) {
        const other = existing[i];
        if (candidate.embedding?.length && other.embedding?.length
            && cosine(candidate.embedding, other.embedding) >= DUPLICATE_SIMILARITY) return i;
        if (key && key === normalizeForDedup(other.content)) return i;
    }
    return -1;
}
