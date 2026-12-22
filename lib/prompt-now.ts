// lib/prompt-now.ts — 組裝提示詞時的「現在」。
// 雲端兜底的主動訊息是先組好、晚點才送出：組裝時要用送出那一刻當「現在」，
// 不能用排程當下的時間。純函式，不碰儲存。

/** 「現在」比真實時間晚超過這麼多，就算是替未來組裝（天氣、一起聽這類此刻才成立的資訊不帶）。 */
export const FUTURE_PROMPT_NOW_MS = 60_000;

/** 解析組裝用的現在：有指定就用指定的時刻（毫秒），否則用真實時間。 */
export function resolvePromptNow(nowMs?: number, realNowMs: number = Date.now()): Date {
    return new Date(typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : realNowMs);
}

/** 這次組裝的「現在」是不是在未來（排程送出的訊息）。 */
export function isFuturePromptNow(nowMs?: number, realNowMs: number = Date.now()): boolean {
    return typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs - realNowMs > FUTURE_PROMPT_NOW_MS;
}
