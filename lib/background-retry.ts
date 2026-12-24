// 背景主動訊息（冷場重連、經期關心）失敗後的重試節奏。
// 以前每 60 秒原樣重試、每次失敗都在聊天裡留一則錯誤：API 壞掉時會一路燒額度、洗版。
// 現在：失敗後等 1、2、4、8… 分鐘（最多 1 小時）再試，同一件事一天最多試 6 次，
// 試滿就停到隔天（本機日期換日後次數歸零，照同樣節奏再試）；錯誤提示同一件事只留一則。
// 成功就清掉紀錄。狀態存在本機，重新整理頁面也接得上；三天沒動的紀錄自動清掉。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const STORE_KEY = "ai_phone_bg_retry_v1";
registerKvMigration(STORE_KEY);

export const BACKGROUND_RETRY_BASE_MS = 60_000;
export const BACKGROUND_RETRY_MAX_DELAY_MS = 60 * 60_000;
export const BACKGROUND_RETRY_MAX_ATTEMPTS = 6;
/** 這麼久沒動的紀錄直接清掉，免得越積越多 */
const STALE_MS = 3 * 24 * 60 * 60_000;

type RetryState = { failures: number; nextAt: number; noticed: boolean; updatedAt: number; day?: string };

/** 本機日期（YYYY-MM-DD）：換日後失敗次數歸零 */
function localDay(now: number): string {
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function readAll(): Record<string, RetryState> {
    try {
        const raw = kvGet(STORE_KEY);
        const parsed = raw ? JSON.parse(raw) as unknown : null;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, RetryState> : {};
    } catch {
        return {};
    }
}

function writeAll(all: Record<string, RetryState>, now: number): void {
    for (const [key, state] of Object.entries(all)) {
        if (!state || now - Number(state.updatedAt || 0) > STALE_MS) delete all[key];
    }
    kvSet(STORE_KEY, JSON.stringify(all));
}

/** 第 n 次失敗後要等多久（n 從 1 開始）：1、2、4、8… 分鐘，最多 1 小時。 */
export function backgroundRetryDelayMs(failures: number): number {
    const n = Math.max(1, Math.floor(failures));
    return Math.min(BACKGROUND_RETRY_MAX_DELAY_MS, BACKGROUND_RETRY_BASE_MS * 2 ** (n - 1));
}

/** 現在還不該試：還在等下一輪，或這件事今天已經試滿次數（隔天再試）。 */
export function isBackgroundRetryBlocked(key: string, now = Date.now()): boolean {
    const state = readAll()[key];
    if (!state) return false;
    // 換日了：今天的次數重新算，只等完上一輪的間隔
    if (state.day !== localDay(now)) return now < state.nextAt;
    if (state.failures >= BACKGROUND_RETRY_MAX_ATTEMPTS) return true;
    return now < state.nextAt;
}

/** 記一次失敗。notify＝這件事第一次失敗，要留一則提示；之後的失敗都不再提示。 */
export function recordBackgroundFailure(key: string, now = Date.now()): { notify: boolean; gaveUp: boolean; retryInMs: number } {
    const all = readAll();
    const prev = all[key];
    const today = localDay(now);
    // 手機沒網路：請求根本沒送出去，不算一次失敗，也不留錯誤；一分鐘後再看。
    // 以前斷網一兩個小時就把當天六次用完，連上後也要等到隔天才會主動說話。
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        all[key] = { failures: prev?.failures ?? 0, nextAt: now + BACKGROUND_RETRY_BASE_MS, noticed: prev?.noticed ?? false, updatedAt: now, day: prev?.day ?? today };
        writeAll(all, now);
        return { notify: false, gaveUp: false, retryInMs: BACKGROUND_RETRY_BASE_MS };
    }
    const failures = (prev && prev.day === today ? prev.failures : 0) + 1;
    const retryInMs = backgroundRetryDelayMs(failures);
    const notify = !prev?.noticed;
    all[key] = { failures, nextAt: now + retryInMs, noticed: true, updatedAt: now, day: today };
    writeAll(all, now);
    return { notify, gaveUp: failures >= BACKGROUND_RETRY_MAX_ATTEMPTS, retryInMs };
}

export function recordBackgroundSuccess(key: string, now = Date.now()): void {
    const all = readAll();
    if (!(key in all)) return;
    delete all[key];
    writeAll(all, now);
}
