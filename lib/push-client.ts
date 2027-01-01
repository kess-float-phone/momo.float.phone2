// 離線推送（Web Push）客戶端：訂閱/退訂/狀態查詢。
// 前提：主螢幕 PWA（iOS 16.4+）或支援 Push API 的瀏覽器，且已登入賬號。

import { requestNotificationPermission } from "./browser-notification";
import { kvGet, kvRemove, kvSet } from "./kv-db";
import {
    isPersonalPushCloudActive,
    personalPushFetch,
    readPersonalPushTable,
    PERSONAL_PUSH_SW_SCOPE,
} from "./personal-push-cloud";

export type OfflinePushState = "unsupported" | "off" | "on";

// ── 訂閱門控：賬號沒有任何推送訂閱時，兜底預約/心跳完全不發起，不產生任何請求 ──

const PUSH_GATE_KV = "push_account_subscribed_v1";
const PUSH_GATE_TTL_MS = 24 * 60 * 60 * 1000;

/** 手動重新整理門控快取（開啟推送 → true；關閉 → null 強制下次重查，因為其他裝置可能還訂著）。 */
export function markAccountPushSubscribed(value: boolean | null): void {
    if (typeof window === "undefined") return;
    if (value === null) kvRemove(PUSH_GATE_KV);
    else kvSet(PUSH_GATE_KV, JSON.stringify({ subscribed: value, checkedAt: Date.now() }));
}

// ── 推送安靜時段：時段內不掛"角色主動"類兜底（追問/定時喚醒/經期關懷），
//    不影響"回覆你訊息"的兜底。格式 "23:00-08:00"，空 = 不啟用 ──

const QUIET_HOURS_KV = "push_quiet_hours_v1";

export function loadPushQuietHours(): string {
    if (typeof window === "undefined") return "";
    return (kvGet(QUIET_HOURS_KV) || "").trim();
}

export function savePushQuietHours(value: string): void {
    if (typeof window === "undefined") return;
    const trimmed = value.trim();
    if (trimmed) kvSet(QUIET_HOURS_KV, trimmed);
    else kvRemove(QUIET_HOURS_KV);
}

/** 某個時間點是否落在安靜時段內（支援跨零點，如 23:00-08:00）。格式非法視為未啟用。 */
export function isWithinPushQuietHours(atMs: number): boolean {
    const setting = loadPushQuietHours();
    const match = setting.match(/^([01]?\d|2[0-3]):([0-5]\d)\s*[-~—]\s*([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!match) return false;
    const startMinutes = Number(match[1]) * 60 + Number(match[2]);
    const endMinutes = Number(match[3]) * 60 + Number(match[4]);
    if (startMinutes === endMinutes) return false;
    const date = new Date(atMs);
    const nowMinutes = date.getHours() * 60 + date.getMinutes();
    return startMinutes < endMinutes
        ? nowMinutes >= startMinutes && nowMinutes < endMinutes
        : nowMinutes >= startMinutes || nowMinutes < endMinutes;
}

/** 同步讀門控快取：true/false=有效快取值，null=未知（未查過或已過期）。 */
export function peekAccountPushSubscribed(): boolean | null {
    if (typeof window === "undefined") return false;
    try {
        const cached = kvGet(PUSH_GATE_KV);
        if (!cached) return null;
        const parsed = JSON.parse(cached) as { subscribed?: boolean; checkedAt?: number };
        if (typeof parsed.subscribed !== "boolean") return null;
        if (Date.now() - (parsed.checkedAt ?? 0) >= PUSH_GATE_TTL_MS) return null;
        return parsed.subscribed;
    } catch {
        return null;
    }
}

/** 當前賬號（任意裝置）是否有推送訂閱。結果快取 24 小時。 */
export async function hasAccountPushSubscription(): Promise<boolean> {
    if (typeof window === "undefined") return false;
    try {
        const cached = kvGet(PUSH_GATE_KV);
        if (cached) {
            const parsed = JSON.parse(cached) as { subscribed?: boolean; checkedAt?: number };
            if (typeof parsed.subscribed === "boolean" && Date.now() - (parsed.checkedAt ?? 0) < PUSH_GATE_TTL_MS) {
                return parsed.subscribed;
            }
        }
    } catch {
        // fall through to refetch
    }
    try {
        const response = isPersonalPushCloudActive()
            ? await personalPushFetch("status")
            : await fetch("/api/push/status", { credentials: "include" });
        if (!response.ok) return false;
        const data = await response.json().catch(() => ({})) as { ok?: boolean; subscribed?: boolean };
        const subscribed = data.ok === true && data.subscribed === true;
        markAccountPushSubscribed(subscribed);
        return subscribed;
    } catch {
        return false;
    }
}

/** 是否執行在安卓殼（FloatShell App）的 WebView 裡。殼自帶長連線推送通道，不走 Web Push。 */
export function isShellEnvironment(): boolean {
    return typeof navigator !== "undefined" && navigator.userAgent.includes("FloatShell/");
}

function isPushSupported(): boolean {
    return typeof window !== "undefined"
        && "serviceWorker" in navigator
        && "PushManager" in window
        && "Notification" in window;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const output = new Uint8Array(new ArrayBuffer(rawData.length));
    for (let i = 0; i < rawData.length; i += 1) {
        output[i] = rawData.charCodeAt(i);
    }
    return output;
}

/** `navigator.serviceWorker.ready` 在 SW 未註冊時（開發環境）會永遠掛起——加超時。 */
async function getReadyRegistration(timeoutMs: number): Promise<ServiceWorkerRegistration | null> {
    if (!("serviceWorker" in navigator)) return null;
    const timeout = new Promise<null>(resolve => window.setTimeout(() => resolve(null), timeoutMs));
    try {
        return await Promise.race([navigator.serviceWorker.ready, timeout]);
    } catch {
        return null;
    }
}

async function getPersonalPushRegistration(create: boolean): Promise<ServiceWorkerRegistration | null> {
    if (!("serviceWorker" in navigator)) return null;
    try {
        const existing = await navigator.serviceWorker.getRegistration(PERSONAL_PUSH_SW_SCOPE);
        // 這個 scope 下沒有任何頁面，瀏覽器不會自發做 SW 更新檢查；不主動 update
        // 的話，已部署使用者的通知點選邏輯會永遠停在舊版指令碼上。
        if (existing) await existing.update().catch(() => undefined);
        const registration = existing || (create
            ? await navigator.serviceWorker.register("/personal-push-sw.js", { scope: PERSONAL_PUSH_SW_SCOPE })
            : null);
        if (!registration) return null;
        const worker = registration.installing || registration.waiting;
        if (!worker) return registration;
        await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 4000);
            worker.addEventListener("statechange", () => {
                if (worker.state === "activated" || worker.state === "redundant") {
                    window.clearTimeout(timer);
                    resolve();
                }
            });
        });
        return registration;
    } catch {
        return null;
    }
}

async function subscribeRegistration(
    registration: ServiceWorkerRegistration,
    publicKey: string,
): Promise<PushSubscription | null> {
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    let subscription = await registration.pushManager.getSubscription().catch(() => null);
    if (subscription) {
        const boundKey = subscription.options?.applicationServerKey;
        const bound = boundKey ? new Uint8Array(boundKey as ArrayBuffer) : null;
        const matches = bound !== null
            && bound.length === applicationServerKey.length
            && bound.every((byte, index) => byte === applicationServerKey[index]);
        if (!matches) {
            await subscription.unsubscribe().catch(() => undefined);
            subscription = null;
        }
    }
    if (!subscription) {
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    }
    return subscription;
}

/** 給個人 Supabase 建立獨立 SW 訂閱；主 PWA 訂閱保留給現實橋/快捷指令，互不覆蓋。 */
export async function ensurePersonalPushSubscription(): Promise<{ ok: boolean; error?: string }> {
    if (!isPersonalPushCloudActive()) return { ok: false, error: "個人離線推送尚未啟用。" };
    const registration = await getPersonalPushRegistration(true);
    if (!registration) return { ok: false, error: "個人推送 Service Worker 註冊失敗。" };
    try {
        const keyResponse = await personalPushFetch("public-key");
        const keyData = await keyResponse.json().catch(() => ({})) as { ok?: boolean; publicKey?: string; error?: string };
        if (!keyResponse.ok || !keyData.ok || !keyData.publicKey) {
            return { ok: false, error: keyData.error || "個人推送公鑰取得失敗。" };
        }
        const subscription = await subscribeRegistration(registration, keyData.publicKey);
        if (!subscription) return { ok: false, error: "個人推送訂閱建立失敗。" };
        const saveResponse = await personalPushFetch("subscribe", {
            method: "POST",
            body: JSON.stringify(subscription.toJSON()),
        });
        const saveData = await saveResponse.json().catch(() => ({})) as { ok?: boolean; error?: string };
        if (!saveResponse.ok || !saveData.ok) return { ok: false, error: saveData.error || "個人推送訂閱儲存失敗。" };
        markAccountPushSubscribed(true);
        return { ok: true };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "個人推送訂閱失敗。" };
    }
}

export async function getOfflinePushState(): Promise<OfflinePushState> {
    if (!isPushSupported()) return "unsupported";
    if (isPersonalPushCloudActive()) {
        const personalRegistration = await getPersonalPushRegistration(false);
        if (!personalRegistration) return "off";
        const personalSubscription = await personalRegistration.pushManager.getSubscription().catch(() => null);
        return personalSubscription ? "on" : "off";
    }
    const registration = await getReadyRegistration(1500);
    if (!registration) return "unsupported";
    try {
        const subscription = await registration.pushManager.getSubscription();
        return subscription ? "on" : "off";
    } catch {
        return "off";
    }
}

let onlyDevice: { at: number; value: Promise<boolean> } | null = null;
/** 整個個人雲只有這一台在收推送。查不到就當作還有別台 */
export function isOnlyPushDevice(): Promise<boolean> {
    if (onlyDevice && Date.now() - onlyDevice.at < 60_000) return onlyDevice.value;
    const value = (async () => {
        const rows = await readPersonalPushTable<{ endpoint?: string }>("push_subscriptions?user_id=eq.owner&select=endpoint&limit=2");
        if (rows?.length !== 1 || !isPushSupported()) return false;
        const registration = await getPersonalPushRegistration(false);
        const mine = await registration?.pushManager.getSubscription().catch(() => null);
        return Boolean(mine && mine.endpoint === rows[0].endpoint);
    })().catch(() => false);
    onlyDevice = { at: Date.now(), value };
    return value;
}

export async function enableOfflinePush(): Promise<{ ok: boolean; error?: string }> {
    if (isShellEnvironment()) {
        return { ok: false, error: "App 版自帶推送通道，無需在此開啟；保持系統通知權限開啟即可收到離線訊息。" };
    }
    if (!isPushSupported()) {
        return { ok: false, error: "目前環境不支援系統推送。iOS 請先「新增到主螢幕」，再從主螢幕的圖示打開。" };
    }
    const granted = await requestNotificationPermission();
    if (!granted) {
        return { ok: false, error: "通知權限未授予。請在系統設定中允許通知後重試。" };
    }
    if (isPersonalPushCloudActive()) {
        return ensurePersonalPushSubscription();
    }
    const registration = await getReadyRegistration(4000);
    if (!registration) {
        return { ok: false, error: "Service Worker 未就緒，請重新整理頁面後重試（開發環境不可用）。" };
    }

    const keyResponse = await fetch("/api/push/public-key", { credentials: "include" }).catch(() => null);
    const keyData = keyResponse ? await keyResponse.json().catch(() => ({})) as { ok?: boolean; publicKey?: string; error?: string } : null;
    if (!keyData?.ok || !keyData.publicKey) {
        return { ok: false, error: keyData?.error || "推送服務連線失敗。" };
    }
    const applicationServerKey = urlBase64ToUint8Array(keyData.publicKey);

    let subscription: PushSubscription | null = null;
    try {
        subscription = await registration.pushManager.getSubscription();
        // 老訂閱可能綁著不同的伺服器公鑰（會導致推送服務 403 拒收）——比對後重訂閱
        if (subscription) {
            const boundKey = subscription.options?.applicationServerKey;
            const bound = boundKey ? new Uint8Array(boundKey as ArrayBuffer) : null;
            const matches = bound !== null
                && bound.length === applicationServerKey.length
                && bound.every((byte, index) => byte === applicationServerKey[index]);
            if (!matches) {
                await subscription.unsubscribe().catch(() => undefined);
                subscription = null;
            }
        }
        if (!subscription) {
            subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        }
    } catch {
        // 舊訂閱可能綁定了不同的伺服器金鑰——退訂後重試一次。
        try {
            const stale = await registration.pushManager.getSubscription();
            if (stale) await stale.unsubscribe();
            subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
        } catch (err) {
            void err;
            return { ok: false, error: "離線推送失敗，可能是裝置或瀏覽器不支援。" };
        }
    }
    if (!subscription) return { ok: false, error: "離線推送失敗，可能是裝置或瀏覽器不支援。" };

    const saveResponse = await fetch("/api/push/subscribe", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
    }).catch(() => null);
    const saveData = saveResponse ? await saveResponse.json().catch(() => ({})) as { ok?: boolean; error?: string } : null;
    if (!saveData?.ok) {
        return { ok: false, error: saveData?.error || "訂閱儲存失敗。" };
    }
    markAccountPushSubscribed(true);
    return { ok: true };
}

export async function disableOfflinePush(): Promise<{ ok: boolean; error?: string }> {
    const registration = await getReadyRegistration(2000);
    const subscription = registration ? await registration.pushManager.getSubscription().catch(() => null) : null;
    // 伺服器那邊刪掉、或瀏覽器這邊退訂，有一邊成功就不會再收到；兩邊都失敗要說
    let stillOn = false;
    if (subscription) {
        const removed = await fetch("/api/push/subscribe", {
            method: "DELETE",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
        }).then(response => response.ok, () => false);
        const left = await subscription.unsubscribe().catch(() => false);
        stillOn = !removed && !left;
    }
    const personalRegistration = await getPersonalPushRegistration(false);
    const personalSubscription = personalRegistration
        ? await personalRegistration.pushManager.getSubscription().catch(() => null)
        : null;
    if (personalSubscription) {
        let removed = false;
        if (isPersonalPushCloudActive()) {
            removed = await personalPushFetch("subscribe", {
                method: "DELETE",
                body: JSON.stringify({ endpoint: personalSubscription.endpoint }),
            }).then(response => response.ok, () => false);
        }
        const left = await personalSubscription.unsubscribe().catch(() => false);
        stillOn ||= !removed && !left;
    }
    if (stillOn) return { ok: false, error: "沒有關成功，可能還會收到推送，等網路好一點再試一次。" };
    markAccountPushSubscribed(null);
    return { ok: true };
}

export async function sendTestOfflinePush(): Promise<{ ok: boolean; error?: string }> {
    const response = await (isPersonalPushCloudActive()
        ? personalPushFetch("test", { method: "POST" })
        : fetch("/api/push/test", { method: "POST", credentials: "include"}))
        .catch(() => null);
    if (!response) return { ok: false, error: "網路異常。" };
    const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
    if (!data.ok) return { ok: false, error: data.error || "傳送失敗。" };
    return { ok: true };
}
