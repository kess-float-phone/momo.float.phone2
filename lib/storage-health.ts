// lib/storage-health.ts
// 本機儲存出狀況時的共用判斷與提示。
// 以前寫入失敗多半只留在 console：畫面上看起來存好了，下次打開卻倒退。
// 這裡把錯誤分成「空間滿了」和「資料庫暫時連不上」，用白話提醒，一段時間最多一次。

export type StorageFailureKind = "full" | "unavailable" | "other";

/** 同一種提示至少隔這麼久才再出現 */
export const STORAGE_NOTICE_INTERVAL_MS = 10 * 60_000;

export const STORAGE_FULL_NOTICE = "手機空間滿了，剛才的變更還沒存進去，會一直重試。先別關掉 Float，到「資料管理」清掉用不到的圖片或快取";
export const STORAGE_UNAVAILABLE_NOTICE = "手機的資料庫暫時連不上，剛才的變更還沒存進去，會一直重試，先別關掉 Float";
export const STORAGE_RECOVERED_NOTICE = "剛才沒存進去的變更都補存好了";

const UNAVAILABLE_NAMES = new Set([
    "InvalidStateError", "UnknownError", "DatabaseClosedError", "OpenFailedError", "TimeoutError",
    "TransactionInactiveError", "NotFoundError", "AbortError",
]);

/** Dexie 會把原本的錯誤包在 inner／failures 裡，一層層找。 */
export function classifyStorageError(err: unknown, depth = 0): StorageFailureKind {
    if (!err || typeof err !== "object" || depth > 5) return "other";
    const e = err as { name?: string; message?: string; inner?: unknown; failures?: unknown[]; failuresByPos?: Record<string, unknown> };
    const text = `${e.name ?? ""} ${e.message ?? ""}`;
    if (/quota|disk(?: is)? full|not enough space|ENOSPC/i.test(text)) return "full";
    const inner = [e.inner, ...(Array.isArray(e.failures) ? e.failures.slice(0, 3) : Object.values(e.failuresByPos ?? {}).slice(0, 3))]
        .filter(Boolean)
        .map(item => classifyStorageError(item, depth + 1));
    if (inner.includes("full")) return "full";
    if (inner.includes("unavailable")) return "unavailable";
    if (UNAVAILABLE_NAMES.has(e.name ?? "") || /database (?:server )?(?:connection )?(?:is )?(?:closing|closed|lost)|server lost|transaction was aborted/i.test(text)) return "unavailable";
    return "other";
}

/** 沒有 IndexedDB 的環境（伺服器、測試）：重試和提醒都沒有意義 */
export function isIndexedDbMissing(err: unknown): boolean {
    if (!err || typeof err !== "object") return false;
    const e = err as { name?: string; inner?: unknown };
    return e.name === "MissingAPIError" || isIndexedDbMissing(e.inner);
}

let _ready = false;
let _queued: string | null = null;
let _failureShown = false;
const _lastShownAt = new Map<StorageFailureKind, number>();

function show(text: string): void {
    if (typeof window === "undefined") return;
    if (!_ready) {
        _queued = text;
        return;
    }
    window.dispatchEvent(new CustomEvent("global-notice", { detail: text }));
}

/** 回報一次「沒存進去」。資料本身由呼叫方保留；這裡只負責讓她知道。 */
export function reportStorageFailure(err: unknown, where: string): StorageFailureKind {
    if (isIndexedDbMissing(err)) return "other";
    const kind = classifyStorageError(err);
    console.warn(`[Storage] ${where} 沒存進去：`, err);
    if (kind === "other") return kind;
    const now = Date.now();
    const last = _lastShownAt.get(kind);
    if (last !== undefined && now - last < STORAGE_NOTICE_INTERVAL_MS) return kind;
    _lastShownAt.set(kind, now);
    _failureShown = true;
    show(kind === "full" ? STORAGE_FULL_NOTICE : STORAGE_UNAVAILABLE_NOTICE);
    return kind;
}

/** 欠著的寫入全部補完時呼叫；之前提醒過才說一聲。 */
export function reportStorageRecovered(): void {
    if (!_failureShown) return;
    _failureShown = false;
    // 時好時壞時不要一直跳：補好之後兩分鐘內再失敗先不說（資料照樣留著重試）
    for (const kind of _lastShownAt.keys()) _lastShownAt.set(kind, Date.now() - STORAGE_NOTICE_INTERVAL_MS + 2 * 60_000);
    show(STORAGE_RECOVERED_NOTICE);
}

/** 桌面殼掛好、收得到提示之後呼叫；開機途中的提示在這時補出來。 */
export function startStorageNotices(): () => void {
    _ready = true;
    if (_queued) {
        const text = _queued;
        _queued = null;
        show(text);
    }
    return () => { _ready = false; };
}

/** 她自己按的動作（換圖、匯入歌曲）沒存成：每次都要說，不受間隔限制。 */
export function noticeSaveError(err: unknown, what: string): void {
    console.warn(`[Storage] ${what} 沒存進去：`, err);
    const kind = classifyStorageError(err);
    const message = err instanceof Error && /[\u4e00-\u9fff]/.test(err.message) ? err.message : "";
    show(message || (kind === "full" ? `手機空間滿了，${what}沒存進去，先到「資料管理」清出空間` : `${what}沒存進去，再試一次`));
}
