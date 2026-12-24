// lib/stale-build.ts
// 開著 Float 時正式站換了新版本：舊畫面要用到還沒下載的程式檔時，那個檔已經不在了（404）。
// 以前只會是「按了沒反應」。這裡認出這種情況：沒在寫東西、沒打字就自己重新整理一次；
// 正在忙就提醒她，等回到桌面、切回 App 時再處理。

import { kvKeysWithPrefix } from "./kv-db";
import { hasRecentLlmRequest } from "./llm-activity";
import { hasGenerationRunning } from "./generation-runs";

export const STALE_BUILD_NOTICE = "Float 有新版本，這個功能要重新整理才能用。資料都在，聊天打到一半的字也會留著";
/** 記在 sessionStorage：這段時間內只自動重新整理一次，避免一直重開 */
const RELOAD_MARK = "float_stale_build_reload_v1";
const RELOAD_GUARD_MS = 10 * 60_000;
const NOTICE_INTERVAL_MS = 60_000;

let _stale = false;
let _checking = false;
let _lastNoticeAt = 0;
let _isIdle: () => boolean = () => false;

export function isChunkLoadError(reason: unknown): boolean {
    if (!reason || typeof reason !== "object") return false;
    const { name = "", message = "" } = reason as { name?: string; message?: string };
    return name === "ChunkLoadError"
        || /Loading (?:CSS )?chunk [\w./-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message);
}

function chunkUrl(value: string): string | null {
    const match = /(?:https?:\/\/[^\s()"']+)?\/_next\/static\/[^\s()"']+/.exec(value);
    return match ? match[0] : null;
}

/** 真的被換掉（404）才算；斷線、暫時失敗不算。 */
async function isGone(url: string): Promise<boolean> {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    try {
        const response = await fetch(url, { method: "HEAD", cache: "no-store" });
        return response.status === 404 || response.status === 410;
    } catch {
        return false;
    }
}

function hasTypedText(): boolean {
    const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input");
    for (const field of fields) {
        if (field instanceof HTMLInputElement && !/^(?:text|search|url|email|tel|number|password)$/.test(field.type)) continue;
        if (field.value.trim()) return true;
    }
    return document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable;
}

/** 可以自己重新整理：在桌面、沒打字、沒有回覆在寫、最近沒請模型寫東西、這段時間還沒重整過。 */
export function canReloadNow(): boolean {
    try {
        const last = Number(window.sessionStorage.getItem(RELOAD_MARK) ?? 0);
        if (Date.now() - last < RELOAD_GUARD_MS) return false;
    } catch {
        return false; // 記不下來就不自動重整，免得一直重開
    }
    return _isIdle() && !hasTypedText() && kvKeysWithPrefix("chat-generating:").length === 0 && !hasRecentLlmRequest() && !hasGenerationRunning();
}

/** 回到桌面時也會呼叫一次：剛才在忙沒重整的，這時補上。 */
export function settleStaleBuild(): void {
    if (!_stale) return;
    if (canReloadNow()) {
        try { window.sessionStorage.setItem(RELOAD_MARK, String(Date.now())); } catch { return; }
        window.location.reload();
        return;
    }
    if (document.visibilityState !== "visible" || Date.now() - _lastNoticeAt < NOTICE_INTERVAL_MS) return;
    _lastNoticeAt = Date.now();
    window.dispatchEvent(new CustomEvent("global-notice", { detail: STALE_BUILD_NOTICE }));
}

/** 程式檔載不到時呼叫。 */
export async function reportChunkFailure(source: string): Promise<void> {
    if (_stale) { _lastNoticeAt = 0; settleStaleBuild(); return; }
    const url = chunkUrl(source);
    if (_checking || !url) return;
    _checking = true;
    try {
        if (await isGone(url)) {
            _stale = true;
            settleStaleBuild();
        }
    } finally {
        _checking = false;
    }
}

/** isIdle：現在停在桌面、沒有開著 App 或編輯。 */
export function installStaleBuildGuard(isIdle: () => boolean): () => void {
    _isIdle = isIdle;
    const onError = (event: Event) => {
        const target = event.target;
        if (target instanceof HTMLScriptElement) void reportChunkFailure(target.src);
        else if (target instanceof HTMLLinkElement && target.rel === "stylesheet") void reportChunkFailure(target.href);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
        if (isChunkLoadError(event.reason)) void reportChunkFailure(String((event.reason as Error).message));
    };
    const onVisibility = () => { if (document.visibilityState === "visible") settleStaleBuild(); };
    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
        window.removeEventListener("error", onError, true);
        window.removeEventListener("unhandledrejection", onRejection);
        document.removeEventListener("visibilitychange", onVisibility);
    };
}
