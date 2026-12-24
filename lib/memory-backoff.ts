// lib/memory-backoff.ts
// 背景整理失敗後的冷卻：失敗一次記一次，5 分鐘起每次加倍、最長 6 小時才自動再試；成功就清掉。
// 只是這台裝置上的狀態，不進備份。手動按「現在整理」不受限。

import { kvGet, kvSet } from "./kv-db";

export const BACKOFF_BASE_MS = 5 * 60_000;
export const BACKOFF_MAX_MS = 6 * 3_600_000;
export const SUMMARY_BACKOFF_KEY = "float_memory_summary_backoff_v1";

export type BackoffState = { failures: number; lastAttemptAt: number };

export function backoffMs(failures: number, base = BACKOFF_BASE_MS, max = BACKOFF_MAX_MS): number {
    if (failures <= 0) return 0;
    return Math.min(max, base * 2 ** (failures - 1));
}

/** 現在還在冷卻中嗎。 */
export function inBackoff(state: BackoffState | undefined, now: number): boolean {
    // 上次記的時間比現在還晚：手機時間被調回來過，不算在冷卻
    return Boolean(state && state.failures > 0 && now >= state.lastAttemptAt && now < state.lastAttemptAt + backoffMs(state.failures));
}

function readAll(key: string): Record<string, BackoffState> {
    try {
        const raw = kvGet(key);
        const data: unknown = raw ? JSON.parse(raw) : {};
        return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, BackoffState> : {};
    } catch {
        return {};
    }
}

export function loadBackoff(key: string, id: string): BackoffState | undefined {
    return readAll(key)[id];
}

export function recordBackoffFailure(key: string, id: string, now = Date.now()): void {
    const all = readAll(key);
    all[id] = { failures: (all[id]?.failures ?? 0) + 1, lastAttemptAt: now };
    kvSet(key, JSON.stringify(all));
}

export function clearBackoff(key: string, id: string): void {
    const all = readAll(key);
    if (!all[id]) return;
    delete all[id];
    kvSet(key, JSON.stringify(all));
}
