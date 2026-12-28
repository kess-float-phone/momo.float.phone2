// lib/memory-rescore.ts
// 重新評分舊記憶：之前把模型給的「1 瑣碎」當成最重要（1.0），瑣碎的事被搬進「心裡」。
// 這裡請記憶總結 API 重新給這些記憶打 1～5 分，只改重要度與房間欄位；內容、向量、日期、連結都不動。
// - 候選：模型打分的長期記憶（長期總結、認知消化、搬家），重要度 ≥ 0.99，而且沒有新版打分標記（scoreV）
//   使用者手動新增或改過的、工具或其他 App 寫的、事件盒、群聊話題、核心記憶都不算；最近 3 次已經檢查過的也不再算
// - 一次送 20 條；解析不出來或缺的那條維持原樣
// - 房間：原本是因為重要度從近況搬進心裡的，照一般整理房間的規則（planRoomConsolidation）重新判斷，不夠格就搬回近況
// - 寫入前先把每條要改的舊值備份到 float_memory_rescore_v1_<角色>（確定寫進資料庫才改，失敗就整個不動），留最近 3 次，可復原

import type { MemoryEntry } from "./memory-types";
import { kvGet, kvSetAsync } from "./kv-db";
import { extractJson, importanceFromLevel, importanceScaleOf } from "./memory-scoring";
import { applyRoomMove, planRoomConsolidation, roomOf } from "./memory-rooms";

export const RESCORE_PREFIX = "float_memory_rescore_v1_";
export const RESCORE_KEEP = 3;
export const RESCORE_BATCH = 20;
export const RESCORE_MIN_IMPORTANCE = 0.99;
/** 新版打分（1～5 正確換算）存的記憶會帶 scoreV = 2 */
export const SCORE_VERSION = 2;

const MODEL_ORIGINS = new Set(["", "digest", "import"]);

/** 這條是不是舊 bug 可能打錯分的記憶。 */
export function isRescoreCandidate(entry: MemoryEntry, checked: ReadonlySet<string> = new Set()): boolean {
    if (entry.type !== "long_term" || checked.has(entry.id)) return false;
    if (entry.importance < RESCORE_MIN_IMPORTANCE) return false;
    const meta = entry.metadata ?? {};
    if (Number(meta.scoreV) >= SCORE_VERSION) return false;
    const origin = typeof meta.origin === "string" ? meta.origin : "";
    if (!MODEL_ORIGINS.has(origin) || entry.id.includes("_manual_")) return false;
    // 沒有 origin 的要是長期總結寫的（有 batchId 或 summarizedEvents）；舊的一段式總結重要度固定 0.8，不會到這裡
    if (!origin && meta.batchId === undefined && meta.summarizedEvents === undefined) return false;
    return true;
}

export type RescoreBackupItem = {
    id: string; importance: number; room?: unknown; roomFrom?: unknown; roomMovedAt?: unknown;
    /** 評分寫完的樣子：之後又被改過的不退（舊紀錄沒有） */
    after?: { importance: number; room?: unknown };
};
export type RescoreRun = { id: string; at: string; checked: string[]; items: RescoreBackupItem[] };

export function rescoreKey(characterId: string): string {
    return `${RESCORE_PREFIX}${characterId}`;
}

export function loadRescoreRuns(characterId: string): RescoreRun[] {
    try {
        const raw = kvGet(rescoreKey(characterId));
        const data: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(data) ? data as RescoreRun[] : [];
    } catch {
        return [];
    }
}

export function checkedIds(runs: RescoreRun[]): Set<string> {
    return new Set(runs.flatMap(run => run.checked));
}

export function rescoreCandidates(entries: MemoryEntry[], runs: RescoreRun[]): MemoryEntry[] {
    const checked = checkedIds(runs);
    return entries.filter(entry => isRescoreCandidate(entry, checked));
}

export function buildRescorePrompt(characterName: string, batch: MemoryEntry[]): string {
    return `下面是${characterName}記得的幾件事。請重新判斷每一件對${characterName}有多重要。

${batch.map((entry, i) => `[R${i + 1}] ${entry.content}`).join("\n")}

評分：1（瑣碎的日常）、2（小事）、3（有意義）、4（重要）、5（非常重要、長期影響關係）。大部分日常小事是 1 或 2。
每一條都要給分，只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"id":"R1","importance":2}]`;
}

/** 解析新分數：id → 0～1。整批刻度照 importanceScaleOf 判斷；解析不出來、缺的、id 對不上的不放進來。 */
export function parseRescore(text: string, batch: MemoryEntry[]): Map<string, number> {
    const out = new Map<string, number>();
    const data = extractJson(text, "[");
    if (!Array.isArray(data)) return out;
    const valid = (value: unknown) => typeof value === "number" || (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)));
    const entryOf = (row: Record<string, unknown>) => {
        const match = /^R(\d+)$/i.exec(String(row.id ?? "").trim());
        return match ? batch[Number(match[1]) - 1] : undefined;
    };
    const rows = data.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && valid((row as Record<string, unknown>).importance) && Boolean(entryOf(row as Record<string, unknown>)));
    // 刻度只看有效的分數，而且真的有那一條：混進一個 null 或不存在的編號，整批會誤判成 0～1、瑣事變滿分
    const scale = importanceScaleOf(rows.map(row => row.importance));
    for (const row of rows) {
        const entry = entryOf(row);
        const value = Number(row.importance);
        if (!entry || !Number.isFinite(value)) continue;
        if (!out.has(entry.id)) out.set(entry.id, importanceFromLevel(value, scale));
    }
    return out;
}

/**
 * 套用新分數（純函式）：只改重要度；原本因為重要度從近況搬進心裡的，照一般規則重判，不夠格就搬回近況。
 * 回傳有變的記憶與它們的舊值。
 */
export function applyRescore(
    entries: MemoryEntry[],
    scores: Map<string, number>,
    recall: Record<string, { days: number; last: number }>,
    now: number,
): { updates: MemoryEntry[]; backup: RescoreBackupItem[] } {
    const updates: MemoryEntry[] = [];
    const backup: RescoreBackupItem[] = [];
    for (const entry of entries) {
        const score = scores.get(entry.id);
        if (score === undefined) continue;
        let next: MemoryEntry = { ...entry, importance: score };
        const movedForImportance = roomOf(entry, now) === "bond" && entry.metadata?.roomFrom === "recent" && entry.metadata?.roomMovedAt !== undefined;
        if (movedForImportance) {
            // 當作還在近況，用整理房間的規則看看新分數還夠不夠格待在心裡
            const asRecent: MemoryEntry = { ...next, metadata: { ...(next.metadata ?? {}), room: "recent" } };
            const { moves } = planRoomConsolidation([asRecent], id => recall[id]?.last, now, Number.MAX_SAFE_INTEGER);
            if (moves.length === 0) next = applyRoomMove(next, "recent", now);
        }
        const roomChanged = next.metadata?.room !== entry.metadata?.room;
        if (score === entry.importance && !roomChanged) continue;
        updates.push(next);
        backup.push({
            id: entry.id,
            importance: entry.importance,
            after: { importance: next.importance, room: next.metadata?.room },
            ...(entry.metadata && "room" in entry.metadata ? { room: entry.metadata.room } : {}),
            ...(entry.metadata && "roomFrom" in entry.metadata ? { roomFrom: entry.metadata.roomFrom } : {}),
            ...(entry.metadata && "roomMovedAt" in entry.metadata ? { roomMovedAt: entry.metadata.roomMovedAt } : {}),
        });
    }
    return { updates, backup };
}

/** 復原（純函式）：還在的記憶把重要度與房間欄位放回去，刪掉的略過。 */
export function planRescoreUndo(run: RescoreRun, entries: MemoryEntry[]): MemoryEntry[] {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const out: MemoryEntry[] = [];
    for (const item of run.items) {
        const entry = byId.get(item.id);
        if (!entry) continue;
        const metadata: Record<string, unknown> = { ...(entry.metadata ?? {}) };
        // 評分之後又改過重要度、搬過房間的，照現在的
        const importance = item.after && entry.importance !== item.after.importance ? entry.importance : item.importance;
        const moved = item.after && entry.metadata?.room !== item.after.room;
        if (!moved) for (const key of ["room", "roomFrom", "roomMovedAt"] as const) {
            if (key in item) metadata[key] = item[key];
            else delete metadata[key];
        }
        out.push({ ...entry, importance, metadata });
    }
    return out;
}

export type RescoreDeps = {
    load: () => Promise<MemoryEntry[]>;
    call: (prompt: string) => Promise<{ content: string | null; error?: string; wasTruncated?: boolean }>;
    save: (entry: MemoryEntry) => Promise<unknown>;
    runs: () => RescoreRun[];
    writeRuns: (runs: RescoreRun[]) => Promise<void>;
    recall: Record<string, { days: number; last: number }>;
    now?: () => number;
};

/** failed：評好了但沒存進去的條數（有才給） */
export type RescoreResult = { checked: number; changed: number; failedBatches: number; failed?: number };

/** 重新評分：分批問模型 → 算出要改的 → 先存備份（失敗就整個不動）→ 寫入。 */
export async function runRescore(characterName: string, deps: RescoreDeps): Promise<RescoreResult> {
    const now = (deps.now ?? Date.now)();
    const runs = deps.runs();
    const candidates = rescoreCandidates(await deps.load(), runs);
    if (candidates.length === 0) return { checked: 0, changed: 0, failedBatches: 0 };
    const scores = new Map<string, number>();
    let failedBatches = 0;
    for (let i = 0; i < candidates.length; i += RESCORE_BATCH) {
        const batch = candidates.slice(i, i + RESCORE_BATCH);
        try {
            const result = await deps.call(buildRescorePrompt(characterName, batch));
            if (!result.content || result.wasTruncated) { failedBatches++; continue; }
            const parsed = parseRescore(result.content, batch);
            if (parsed.size === 0) failedBatches++;
            for (const [id, score] of parsed) scores.set(id, score);
        } catch {
            failedBatches++;
        }
    }
    // 問模型期間記憶可能被改：用最新的資料算，被刪的、她改過內容或重要度的就不管
    const asked = new Map(candidates.map(entry => [entry.id, entry]));
    const latest = rescoreCandidates(await deps.load(), runs).filter(entry => {
        const was = scores.has(entry.id) && asked.get(entry.id);
        return was && was.content === entry.content && was.importance === entry.importance;
    });
    const { updates, backup } = applyRescore(latest, scores, deps.recall, now);
    const run: RescoreRun = { id: `rescore_${now}`, at: new Date(now).toISOString(), checked: latest.map(entry => entry.id), items: backup };
    if (run.checked.length) await deps.writeRuns([...runs, run].slice(-RESCORE_KEEP));
    const failed = new Set<string>();
    for (const entry of updates) {
        try {
            if (await deps.save(entry) === false) failed.add(entry.id);
        } catch { failed.add(entry.id); }
    }
    if (failed.size === 0) return { checked: scores.size, changed: updates.length, failedBatches };
    // 沒存進去的不算檢查過，下次還能再評
    const done: RescoreRun = { ...run, checked: run.checked.filter(id => !failed.has(id)), items: run.items.filter(item => !failed.has(item.id)) };
    await deps.writeRuns(done.checked.length ? [...runs, done].slice(-RESCORE_KEEP) : runs);
    return { checked: scores.size, changed: updates.length - failed.size, failedBatches, failed: failed.size };
}

export async function writeRescoreRuns(characterId: string, runs: RescoreRun[], write = kvSetAsync): Promise<void> {
    await write(rescoreKey(characterId), JSON.stringify(runs));
}
