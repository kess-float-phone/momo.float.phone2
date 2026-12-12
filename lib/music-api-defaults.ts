// 預設網易雲 API 地址由部署方通過環境變數提供；留空時線上音樂功能自動隱藏，
// 使用者也可在音樂 APP 設定裡填自己的 API 地址。不要把具體例項地址寫進原始碼。
export const DEFAULT_NETEASE_API_BASE =
    (process.env.NEXT_PUBLIC_DEFAULT_NETEASE_API_BASE || "").replace(/\/+$/, "");

// Bases that used to be the built-in default. Treated as "default" so devices
// that stored an old default get auto-migrated to the current upstream.
// 逗號分隔，由部署方通過環境變數提供。
const LEGACY_DEFAULT_NETEASE_API_BASES = new Set(
    (process.env.NEXT_PUBLIC_LEGACY_NETEASE_API_BASES || "")
        .split(",")
        .map((s) => s.trim().replace(/\/+$/, ""))
        .filter(Boolean),
);

export function normalizeMusicApiBaseUrl(baseUrl: string): string {
    return baseUrl.trim().replace(/\/+$/, "");
}

export function isDefaultNeteaseApiBase(baseUrl: string): boolean {
    const normalized = normalizeMusicApiBaseUrl(baseUrl);
    if (!normalized) return false;
    return normalized === DEFAULT_NETEASE_API_BASE || LEGACY_DEFAULT_NETEASE_API_BASES.has(normalized);
}
