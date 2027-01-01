// lib/memory-vector-backfill.ts
// 「補上向量」：設好向量 API 以前存的長期記憶（含事件盒的經過）沒有向量，照意思找不到。
// 這裡一批一批補，只寫 embedding 一欄；想起記憶的規則不在這裡，也不動。
// 進度放在模組裡，離開畫面再回來看得到同一份；補好的每一條馬上存，中途關掉也留著。

import { loadCharacters } from "./character-storage";
import { embeddingSetupUsable, resolveEmbeddingSetup } from "./embedding-setup";
import { claimAcrossTabs } from "./generation-runs";
import { isCharacterGone } from "./gone";
import { chunkEmbeddingInputs, EMBEDDING_ITEM_MAX_CHARS, generateEmbedding, generateEmbeddings, knownEmbeddingDimension } from "./memory-embedding";
import { loadMemoryEntriesByType, patchMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";
import { explainApiFailure } from "./api-failure";
import { loadApiConfigs, loadBindingConfig } from "./settings-storage";
import type { ApiConfig } from "./settings-types";

/** length：現在存著的向量有幾格；0＝沒有 */
export type VectorJob = { id: string; text: string; length: number };
export type VectorBackfillState = {
    running: boolean;
    done: number;
    total: number;
    /** 上次停下來時的情形；空的＝還沒跑過，或全部補完 */
    note: string;
};

const CLAIM_KEY = "memory-vector-backfill";
/** 連續這麼多條算不出來就先停 */
const MAX_FAILURES_IN_A_ROW = 3;
const BATCH_TIMEOUT_MS = 60_000;

/** 現在選的、真的能算向量的那組；沒有就 null。 */
export function currentVectorApi(): ApiConfig | null {
    const setup = resolveEmbeddingSetup(loadBindingConfig(), loadApiConfigs());
    return embeddingSetupUsable(setup) ? setup.config : null;
}

/** 所有角色用得到向量的記憶：長期記憶和事件盒的經過。核心、常駐認知不靠向量想起；空的不算。 */
export function vectorJobsOf(entries: MemoryEntry[]): VectorJob[] {
    return entries
        .filter(entry => entry.type === "long_term" && entry.content?.trim())
        .map(entry => ({ id: entry.id, text: entry.content, length: entry.embedding?.length ?? 0 }));
}

async function loadJobs(): Promise<VectorJob[]> {
    const jobs: VectorJob[] = [];
    for (const character of loadCharacters()) {
        if (isCharacterGone(character.id)) continue;
        jobs.push(...vectorJobsOf(await loadMemoryEntriesByType(character.id, "long_term", { strict: true })));
    }
    return jobs;
}

/** 沒有向量，或長度跟現在的模型不一樣（以前別的模型算的，比不出來）。還不知道長度時只算沒有的。 */
export const needsVector = (job: VectorJob, dimension: number | null): boolean =>
    job.length === 0 || (dimension !== null && job.length !== dimension);

/** 平常整理時順便補的：這位缺向量的，新的先補（見 memory-embedding 的 spare） */
export function spareVectorJobs(entries: MemoryEntry[], api: ApiConfig): VectorJob[] {
    const dimension = knownEmbeddingDimension(api);
    return vectorJobsOf([...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt))).filter(job => needsVector(job, dimension)).slice(0, 40);
}

/** 還差幾條、總共幾條；沒設向量 API 回 null。 */
export async function countMissingVectors(): Promise<{ missing: number; total: number } | null> {
    const api = currentVectorApi();
    if (!api) return null;
    const jobs = await loadJobs(), dimension = knownEmbeddingDimension(api);
    return { missing: jobs.filter(job => needsVector(job, dimension)).length, total: jobs.length };
}

// ── 進度 ──

let state: VectorBackfillState = { running: false, done: 0, total: 0, note: "" };
let stopping = false;
const watchers = new Set<() => void>();
const update = (patch: Partial<VectorBackfillState>) => { state = { ...state, ...patch }; for (const tell of watchers) tell(); };

export const vectorBackfillState = (): VectorBackfillState => state;
export function watchVectorBackfill(tell: () => void): () => void { watchers.add(tell); return () => { watchers.delete(tell); }; }
/** 這一批算完、存好就停。 */
export function stopVectorBackfill(): void { stopping = true; }

/** 只寫向量。等的時候被改過、刪掉、或別處已經算好的不動。回傳有沒有寫。 */
export async function writeVector(job: VectorJob, embedding: number[]): Promise<boolean> {
    return Boolean(await patchMemoryEntry(job.id, current =>
        current.content !== job.text || current.embedding?.length === embedding.length ? null : { ...current, embedding }));
}

const sameApi = (a: ApiConfig, b: ApiConfig | null) => Boolean(b) && a.id === b!.id && a.provider === b!.provider && a.baseUrl === b!.baseUrl && a.defaultModel === b!.defaultModel && a.apiKey === b!.apiKey;

/** 把缺的補上。已經在補就什麼都不做；失敗會停下來說明，再按一次接著補。 */
export async function runVectorBackfill(): Promise<void> {
    const api = currentVectorApi();
    if (!api || state.running) return;
    stopping = false;
    update({ running: true, done: 0, total: 0, note: "" });
    let release: (() => void) | null = null, done = 0, note = "";
    try {
        release = await claimAcrossTabs(CLAIM_KEY);
        if (!release) { note = "另一個分頁正在補，等它補完"; return; }
        const jobs = await loadJobs();
        const handled = new Set<string>();
        let dimension = knownEmbeddingDimension(api), failuresInRow = 0, failed = 0, reason = "";
        const waiting = () => jobs.filter(job => !handled.has(job.id) && needsVector(job, dimension));
        let left = waiting();
        update({ total: left.length });

        const settle = async (job: VectorJob, vector: number[]) => {
            handled.add(job.id);
            failuresInRow = 0;
            // 第一次算出來才知道長度：長度不同的舊向量從這裡開始一起算進來
            dimension = vector.length;
            if (await writeVector(job, vector)) done++;
        };

        while (left.length > 0 && !stopping && !reason) {
            if (!sameApi(api, currentVectorApi())) { reason = "向量 API 換了"; break; }
            const batch = chunkEmbeddingInputs(left.slice(0, 10).map(job => ({ job, text: job.text.slice(0, EMBEDDING_ITEM_MAX_CHARS) })))[0].map(item => item.job);
            const vectors = await generateEmbeddings(batch.map(job => job.text), api, { timeoutMs: BATCH_TIMEOUT_MS });
            if (vectors) {
                for (const [index, job] of batch.entries()) await settle(job, vectors[index]);
            } else {
                // 整批沒成功：一條一條試，看是哪一條的問題，還是整個服務不行
                for (const job of batch) {
                    if (stopping) break;
                    try {
                        const vector = await generateEmbedding(job.text, api, { throwOnError: true, timeoutMs: BATCH_TIMEOUT_MS });
                        if (!vector) throw new Error("介面未返回向量資料");
                        await settle(job, vector);
                    } catch (error) {
                        handled.add(job.id);
                        failuresInRow++;
                        failed++;
                        const failure = explainApiFailure(error, api.apiKey);
                        // 換一條也不會好的（金鑰、網址、額度、限流）馬上停，不再多打
                        if (failure.stop || failuresInRow >= MAX_FAILURES_IN_A_ROW) { reason = failure.text; break; }
                    }
                }
            }
            left = waiting();
            update({ done, total: done + left.length });
        }
        if (reason || failed || left.length) note = `${reason ? `${reason}。` : failed ? `有 ${failed} 條算不出來。` : ""}補了 ${done} 條`;
    } catch {
        note = `記憶讀寫不了，先停下來。補了 ${done} 條`;
    } finally {
        release?.();
        update({ running: false, done, note });
    }
}
