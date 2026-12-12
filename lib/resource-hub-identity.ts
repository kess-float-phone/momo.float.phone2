// lib/resource-hub-identity.ts
// 「攤主鑰匙」：一臺裝置一把（可匯出到別的裝置），所有釋出共用。
//
// 為什麼這麼設計：集市不要求註冊登入，服務端沒有可認的身份，所以用
// "誰拿得出鑰匙誰就是作者"。倉庫裡只存鑰匙的 SHA-256 指紋（.owner），
// 鑰匙本體永遠不離開使用者裝置——服務端每次現算現比，比完就扔。
//
// 換裝置時把鑰匙帶過去即可：索引裡帶著每條資源的指紋，新裝置拿鑰匙
// 一算就知道哪些是自己的，「我的貨攤」自動認領回來。

import { hydrateKvDb, kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadMyUploads, type MyUploadRecord } from "./resource-hub-upload";

const IDENTITY_KEY = "ai_phone_resource_hub_identity_v1";
registerKvMigration(IDENTITY_KEY);

const KEY_RE = /^[a-f0-9]{48}$/i;

/**
 * 取本機鑰匙，沒有就生成一把（48 位十六進位制 = 192 bit 隨機）。
 *
 * 必須先等儲存層載入完再判斷"有沒有"：kv 是 IndexedDB 撐的，冷啟動那一小會兒
 * 讀出來是空的，若此時就生成新鑰匙，會把使用者原來的鑰匙覆蓋掉——等於把他
 * 已釋出資源的所有權憑空丟掉。所以這個函式是非同步的，且只有它能建立鑰匙。
 */
export async function ensureIdentityKey(): Promise<string> {
    await hydrateKvDb();
    const existing = peekIdentityKey();
    if (existing) return existing;
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const key = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    kvSet(IDENTITY_KEY, key);
    return key;
}

/** 只讀取，不生成（判斷有沒有設定過） */
export function peekIdentityKey(): string {
    const existing = (kvGet(IDENTITY_KEY) || "").trim().toLowerCase();
    return KEY_RE.test(existing) ? existing : "";
}

export function setIdentityKey(key: string): void {
    const clean = key.trim().toLowerCase();
    if (!KEY_RE.test(clean)) throw new Error("鑰匙格式不對（應為 48 位字母數字）");
    kvSet(IDENTITY_KEY, clean);
}

export async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

// ── 匯出 / 匯入 ──

const EXPORT_PREFIX = "FLOATKEY1:";

type KeyBundle = {
    v: 1;
    /** 攤主鑰匙 */
    id: string;
    /** 早期釋出用的一資源一鑰匙，一併帶走免得舊資源失聯 */
    legacy: Array<{ path: string; key: string }>;
};

/** 匯出成一行短碼：鑰匙 + 早期的單資源憑證 */
export function exportKeyBundle(identityKey: string): string {
    const bundle: KeyBundle = {
        v: 1,
        id: identityKey,
        legacy: loadMyUploads()
            .filter(r => r.ownerKey && r.ownerKey.toLowerCase() !== identityKey)
            .map(r => ({ path: r.path, key: r.ownerKey })),
    };
    const json = JSON.stringify(bundle);
    // 用 base64 包一層，避免使用者複製時被換行/空格弄壞
    const base64 = btoa(unescape(encodeURIComponent(json)));
    return EXPORT_PREFIX + base64;
}

export type ImportResult = { identity: string; legacy: MyUploadRecord[] };

/** 解析匯出碼；也接受直接貼上 48 位鑰匙本體 */
export function parseKeyBundle(text: string): ImportResult {
    const clean = text.trim();
    if (KEY_RE.test(clean)) return { identity: clean.toLowerCase(), legacy: [] };
    if (!clean.startsWith(EXPORT_PREFIX)) throw new Error("這不是一串有效的攤主鑰匙");
    let bundle: KeyBundle;
    try {
        bundle = JSON.parse(decodeURIComponent(escape(atob(clean.slice(EXPORT_PREFIX.length))))) as KeyBundle;
    } catch {
        throw new Error("鑰匙內容已損壞，請重新複製");
    }
    if (!bundle || !KEY_RE.test(bundle.id || "")) throw new Error("鑰匙內容不完整");
    const legacy = Array.isArray(bundle.legacy) ? bundle.legacy : [];
    return {
        identity: bundle.id.toLowerCase(),
        legacy: legacy
            .filter(item => item && typeof item.path === "string" && typeof item.key === "string")
            .map(item => ({
                path: item.path,
                name: item.path.split("/").pop() || item.path,
                ownerKey: item.key,
                uploadedAt: new Date(0).toISOString(),
            })),
    };
}
