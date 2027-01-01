// lib/memory-text-dedupe.ts
// 沒設向量 API 時，整理記憶用的「幾乎一樣」文字比對，以及合併的備份與復原。
// - 文字比對只在沒有向量時用；有向量照舊比相似度（findDuplicate）。備份與復原兩種合併共用
// - 寧可漏併也不要併錯：只有一條幾乎完整包含另一條（只差語助詞或幾個字）、
//   數字與時間說法一樣、否定詞一樣、而且兩條記的時間在 3 天內，才算同一件事
// - 每次合併都把被併掉的那條和被併進去那條原本的樣子備份起來（每角色一個鍵，最多 30 筆），可以一筆一筆分開
// 純函式＋備份讀寫，不呼叫模型。

import type { MemoryEntry } from "./memory-types";
import type { SummaryItem } from "./memory-scoring";
import { normalizeForDedup } from "./memory-scoring";
import { saysDifferentThing } from "./memory-same-thing";
import { memoryTimeRange } from "./memory-recall-query";
import { kvGet, kvSetAsync } from "./kv-db";

/** 比對時忽略的語助詞與程度詞（多一個少一個不改變意思） */
const FILLER_CHARS = /[的了著呢啊吧呀喔哦嗎很也都就又還]/g;
/** 「還給、還我、還清」是歸還，不是沒意思的「還」 */
const RETURNED = /還(?=給|[我你妳您他她]|完|清|錢|債)|歸還/g;
const countOf = (text: string, char: string) => text.split(char).length - 1;
/** 時間說法：兩條要一樣才可能是同一件事 */
const TIME_WORDS = /今天|昨天|前天|明天|後天|今早|今晚|昨晚|明早|明晚|早上|中午|下午|晚上|半夜|凌晨|週末|上週|下週|這週|本週|上個月|下個月|這個月|去年|今年|明年|生日|紀念日|星期.|週[一二三四五六日天]/g;
const NEGATION = /[不沒別未無]/g;
/** 太短的不比（幾個字的差異就可能是另一件事） */
const MIN_CHARS = 8;
/** 兩條記的時間差超過這麼久就當成不同次 */
const MAX_TIME_GAP_MS = 3 * 86_400_000;
/** 新的那條比舊的多出幾個字以內才併（多出來的可能是新的事，併了會丟掉；見 SOFT_EXTRA） */
const MAX_NEW_EXTRA_CHARS = 3;

type Shape = { core: string; digits: string; times: string; negations: number; returned: number; lent: number; again: number };

function shapeOf(content: string): Shape {
    const norm = normalizeForDedup(content);
    return {
        core: norm.replace(FILLER_CHARS, ""),
        digits: (norm.match(/\d+/g) ?? []).join(","),
        times: [...new Set(norm.match(TIME_WORDS) ?? [])].sort().join(","),
        negations: (norm.match(NEGATION) ?? []).length,
        returned: (norm.match(RETURNED) ?? []).length,
        lent: countOf(norm, "借"),
        again: countOf(norm, "還"),
    };
}

/** a 的字照順序都在 b 裡時，回傳 b 多出來的字；不是就回傳 null */
function extraChars(a: string, b: string): string[] | null {
    const as = Array.from(a);
    const extra: string[] = [];
    let i = 0;
    for (const char of Array.from(b)) {
        if (i < as.length && as[i] === char) i++;
        else extra.push(char);
    }
    return i === as.length ? extra : null;
}

/** 新的那條多出來的字只能是這些（語氣、程度），多出人名、地名、事情就不併 */
const SOFT_EXTRA = /^[覺得感到真非常特別有點超好些挺蠻]$/;

/**
 * 兩段文字是不是幾乎一樣：去掉語助詞後，短的那條每個字照順序都在長的那條裡，
 * 數字、時間說法、否定詞都一樣；新的比舊的多出的只能是最多 3 個語氣、程度字，舊的比新的多最多 3 字或三成。
 */
export function isNearDuplicateText(candidate: string, existing: string): boolean {
    const a = shapeOf(candidate);
    const b = shapeOf(existing);
    if (a.digits !== b.digits || a.times !== b.times || a.negations !== b.negations) return false;
    // 一條說借、一條說還（「小晴借阿澈」「小晴還阿澈」），或只有一條說歸還，是兩件事
    if (a.returned !== b.returned || (a.lent - b.lent) * (a.again - b.again) < 0) return false;
    const aLen = Array.from(a.core).length;
    const bLen = Array.from(b.core).length;
    if (Math.min(aLen, bLen) < MIN_CHARS) return false;
    if (aLen === bLen) return a.core === b.core;
    if (aLen > bLen) {
        // 新的比較長：多出來的只能是幾個語氣、程度字，不然可能是新的人或事
        const extra = extraChars(b.core, a.core);
        return Boolean(extra && extra.length <= MAX_NEW_EXTRA_CHARS && extra.every(char => SOFT_EXTRA.test(char)));
    }
    // 舊的比較長（新的幾乎被包含）：併了不會丟東西
    const extra = extraChars(a.core, b.core);
    return Boolean(extra && extra.length <= Math.max(MAX_NEW_EXTRA_CHARS, Math.floor(aLen * 0.3)));
}

/**
 * 沒有向量時，找跟新記憶幾乎一樣的舊記憶。batchTime 是這批事件的時間；
 * 舊記憶記的時間跟它差超過 3 天就不算（同樣的話可能是另一次）。找不到回傳 -1。
 */
export function findTextNearDuplicate(content: string, existing: MemoryEntry[], batchTime: number, selfNames: readonly string[] = []): number {
    for (let i = 0; i < existing.length; i++) {
        const other = existing[i];
        const range = memoryTimeRange(other);
        if (!range || !Number.isFinite(batchTime)) continue;
        const gap = batchTime < range.start ? range.start - batchTime : batchTime > range.end ? batchTime - range.end : 0;
        if (gap > MAX_TIME_GAP_MS) continue;
        if (isNearDuplicateText(content, other.content) && !saysDifferentThing(content, other.content, selfNames)) return i;
    }
    return -1;
}

// ── 合併備份與分開 ──

export const TEXT_MERGE_BACKUP_PREFIX = "float_memory_text_merge_v1_";
export const TEXT_MERGE_BACKUP_KEEP = 60;

export type TextMergeRecord = {
    id: string;
    at: string;
    /** 被併進去那條的 id，與合併前的樣子（不含向量） */
    targetId: string;
    targetBefore: MemoryEntry;
    /** 合併後那條的 updatedAt：還一樣才把它換回合併前的樣子 */
    targetAfterUpdatedAt: string;
    /** 被併掉、沒有另存的那條 */
    merged: Pick<SummaryItem, "content" | "importance" | "category" | "tags" | "room" | "mood" | "entities" | "howKnown" | "private">;
    /** 被併掉那條記的時間（那批事件的起訖） */
    timeSpan: string;
    /** 被併掉那條的其他時間與來源（事情發生的時間、便利貼、來自哪些對話），分開時一起放回 */
    extra?: Record<string, unknown>;
    sourceApp: MemoryEntry["sourceApp"];
    /** 補進那條後面的字（原樣）；沒有就是那條的字沒動 */
    added?: string;
    /** 整段重寫過的話，重寫後的字：還一樣才換回原文 */
    rewritten?: string;
    /** 她在「重複的記憶」自己選了合併的：被併掉那條的原樣（含向量），分開時整條照原樣放回去，不重算 */
    mergedEntry?: MemoryEntry;
};

export function textMergeBackupKey(characterId: string): string {
    return `${TEXT_MERGE_BACKUP_PREFIX}${characterId}`;
}

export function loadTextMergeRecords(characterId: string): TextMergeRecord[] {
    try {
        const raw = kvGet(textMergeBackupKey(characterId));
        const data: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(data) ? data as TextMergeRecord[] : [];
    } catch {
        return [];
    }
}

export async function saveTextMergeRecords(characterId: string, records: TextMergeRecord[], write = kvSetAsync): Promise<void> {
    if (records.length === 0) return;
    // 上次寫到一半失敗、這次重來的同一筆：換成新的，不留兩筆
    const key = (record: TextMergeRecord) => `${record.targetId}|${record.merged.content}|${record.timeSpan}|${record.mergedEntry?.id ?? ""}`;
    // 同一批裡重複的只留第一筆：它記的才是合併前的樣子
    const fresh = new Map<string, TextMergeRecord>();
    for (const record of records) if (!fresh.has(key(record))) fresh.set(key(record), record);
    const next = [...loadTextMergeRecords(characterId).filter(record => !fresh.has(key(record))), ...fresh.values()].slice(-TEXT_MERGE_BACKUP_KEEP);
    await write(textMergeBackupKey(characterId), JSON.stringify(next));
}

export async function removeTextMergeRecord(characterId: string, recordId: string, write = kvSetAsync): Promise<void> {
    await write(textMergeBackupKey(characterId), JSON.stringify(loadTextMergeRecords(characterId).filter(record => record.id !== recordId)));
}

export function buildTextMergeRecord(input: {
    target: MemoryEntry;
    mergedTarget: MemoryEntry;
    item: SummaryItem;
    timeSpan: string;
    extra?: Record<string, unknown>;
    sourceApp: MemoryEntry["sourceApp"];
    added?: string;
    rewritten?: string;
    now: number;
}): TextMergeRecord {
    const { embedding: _embedding, ...targetBefore } = input.target;
    return {
        id: `tmerge_${input.now}_${Math.random().toString(36).slice(2, 8)}`,
        at: new Date(input.now).toISOString(),
        targetId: input.target.id,
        targetBefore,
        targetAfterUpdatedAt: input.mergedTarget.updatedAt,
        merged: {
            content: input.item.content,
            importance: input.item.importance,
            ...(input.item.category ? { category: input.item.category } : {}),
            tags: input.item.tags,
            ...(input.item.room ? { room: input.item.room } : {}),
            ...(input.item.mood ? { mood: input.item.mood } : {}),
            ...(input.item.entities?.length ? { entities: input.item.entities } : {}),
            ...(input.item.howKnown ? { howKnown: input.item.howKnown } : {}),
            ...(input.item.private ? { private: true as const } : {}),
        },
        timeSpan: input.timeSpan,
        ...(input.extra ? { extra: input.extra } : {}),
        sourceApp: input.sourceApp,
        ...(input.added ? { added: input.added } : {}),
        ...(input.rewritten ? { rewritten: input.rewritten } : {}),
    };
}

/**
 * 分開一筆合併：被併掉的那條另存回來；被併進去那條在合併後沒再改過，就換回合併前的樣子（向量沿用現在的）。
 * 那條之後又被改過（或已經刪了）就不動它，只把被併掉的另存回來。
 */
/** 合併之後才歸的事件盒、搬的房間照現在的，不退回去；合併之後拆了盒的也不放回去。 */
function keepPlacement(before: MemoryEntry["metadata"], now: MemoryEntry["metadata"]): MemoryEntry["metadata"] {
    const out: Record<string, unknown> = { ...(before ?? {}) };
    for (const key of ["boxId", "room", "roomFrom", "roomMovedAt"]) {
        if (now && key in now) out[key] = now[key];
        else delete out[key];
    }
    // 原本就沒有這一格的，分開後也沒有
    return before || Object.keys(out).length ? out : undefined;
}

export function planTextMergeUndo(
    record: TextMergeRecord,
    current: MemoryEntry | undefined,
    characterId: string,
    now: number,
): { revived: MemoryEntry; restoredTarget: MemoryEntry | null } {
    const iso = new Date(now).toISOString();
    const added = record.added ?? "";
    const untouched = current && current.updatedAt === record.targetAfterUpdatedAt && current.content === (record.rewritten ?? record.targetBefore.content + added);
    const restoredTarget = current && !untouched && added && current.content.includes(added)
        // 之後又補過別的：只拿掉這次補的那段，其他照現在的
        ? { ...current, content: current.content.replace(added, () => ""), updatedAt: iso }
        : untouched ? { ...record.targetBefore, metadata: keepPlacement(record.targetBefore.metadata, current.metadata), ...(current.embedding ? { embedding: current.embedding } : {}) }
        : null;
    const revived: MemoryEntry = record.mergedEntry ?? {
        id: `mem_lt_unmerged_${now}_${Math.random().toString(36).slice(2, 8)}`,
        characterId,
        sourceApp: record.sourceApp,
        type: "long_term",
        content: record.merged.content,
        importance: record.merged.importance,
        ...(record.merged.category ? { category: record.merged.category } : {}),
        ...(record.merged.tags?.length ? { tags: record.merged.tags } : {}),
        createdAt: record.at,
        updatedAt: iso,
        metadata: {
            scoreV: 2,
            ...(record.extra ?? {}),
            ...(record.merged.howKnown ? { howKnown: record.merged.howKnown } : {}),
            ...(record.merged.entities?.length ? { entities: record.merged.entities } : {}),
            ...(record.merged.room === "unresolved" ? { unresolvedState: "open" } : {}),
            ...(record.merged.room === "hopes" ? { hopeState: "active" } : {}),
            ...(record.timeSpan ? { timeSpan: record.timeSpan } : {}),
            ...(record.merged.room ? { room: record.merged.room } : {}),
            ...(record.merged.mood ? { mood: record.merged.mood } : {}),
            // 以前的紀錄沒記這一項：併進去之後那條才變成私下的，就是這條帶來的
            ...(record.merged.private || (current?.metadata?.private === true && record.targetBefore.metadata?.private !== true) ? { private: true } : {}),
            unmergedFrom: record.targetId,
            unmergedAt: iso,
        },
    };
    return { revived, restoredTarget };
}
