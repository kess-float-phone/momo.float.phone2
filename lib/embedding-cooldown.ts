// lib/embedding-cooldown.ts
// 向量 API 一直回 4xx（例如中轉站沒有 /embeddings）時，暫停呼叫一陣子，
// 免得每則訊息都白打兩次。只記在這台裝置（kv，不進備份），成功就清掉。

import { kvGet, kvSet } from "./kv-db";

export const EMBEDDING_COOLDOWN_KV_KEY = "float_embedding_cooldown_v1";
export const EMBEDDING_COOLDOWN_FAILURES = 3;
export const EMBEDDING_COOLDOWN_MS = 30 * 60 * 1000;

export type EmbeddingCooldownEntry = { failures: number; until?: number };
export type EmbeddingCooldownState = Record<string, EmbeddingCooldownEntry>;

/** 同一組配置、同一個網址和模型才算同一個目標；改了任何一樣就重新算。 */
export function embeddingCooldownKey(configId: string, url: string, model: string): string {
    return `${configId}|${url}|${model}`;
}

/** 只有「對方明確說這請求不行」的 4xx 才算；逾時、斷網、429 限流、5xx 都可能下次就好，不算。 */
export function countsTowardCooldown(status: number): boolean {
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

export function isEmbeddingCoolingDown(state: EmbeddingCooldownState, key: string, now: number): boolean {
    const until = state[key]?.until;
    return typeof until === "number" && until > now;
}

/** 次數只有成功才歸零：暫停結束後試的第一次又錯，就直接再停 30 分鐘。 */
export function recordEmbeddingFailure(state: EmbeddingCooldownState, key: string, now: number): EmbeddingCooldownState {
    const failures = (state[key]?.failures ?? 0) + 1;
    const entry: EmbeddingCooldownEntry = failures >= EMBEDDING_COOLDOWN_FAILURES
        ? { failures, until: now + EMBEDDING_COOLDOWN_MS }
        : { failures };
    return { ...state, [key]: entry };
}

export function recordEmbeddingSuccess(state: EmbeddingCooldownState, key: string): EmbeddingCooldownState {
    if (!(key in state)) return state;
    const next = { ...state };
    delete next[key];
    return next;
}

// ── 裝置上的存取 ──

function readState(): EmbeddingCooldownState {
    try {
        const raw = kvGet(EMBEDDING_COOLDOWN_KV_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? parsed as EmbeddingCooldownState : {};
    } catch {
        return {};
    }
}

function writeState(state: EmbeddingCooldownState): void {
    try {
        kvSet(EMBEDDING_COOLDOWN_KV_KEY, JSON.stringify(state));
    } catch { /* 記不住就算了，最多多打幾次 */ }
}

export function embeddingCooldownUntil(key: string, now = Date.now()): number | null {
    const state = readState();
    return isEmbeddingCoolingDown(state, key, now) ? state[key]!.until! : null;
}

/** 某組配置（不論網址、模型）目前暫停到什麼時候；給設定頁顯示用。 */
export function embeddingCooldownUntilForConfig(configId: string, now = Date.now()): number | null {
    const state = readState();
    let latest: number | null = null;
    for (const key of Object.keys(state)) {
        if (!key.startsWith(`${configId}|`) || !isEmbeddingCoolingDown(state, key, now)) continue;
        latest = Math.max(latest ?? 0, state[key]!.until!);
    }
    return latest;
}

export function noteEmbeddingFailure(key: string, now = Date.now()): void {
    writeState(recordEmbeddingFailure(readState(), key, now));
}

export function noteEmbeddingSuccess(key: string): void {
    const state = readState();
    const next = recordEmbeddingSuccess(state, key);
    if (next !== state) writeState(next);
}
