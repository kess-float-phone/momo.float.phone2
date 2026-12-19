// lib/package-tracking.ts — 包裹追蹤的客戶端邏輯：
// 呼叫本 App 的 /api/package-track（伺服器再轉發到 Ship24 / 17TRACK 官方 API，
// 金鑰只隨本次請求傳送，伺服器不儲存），以及狀態中文標籤與官方查詢頁深連結。
// 不做爬蟲、不猜物流商、不編造任何物流事件；官方沒回的就顯示「尚未查詢到」。

import type {
  PackagePlatform,
  PackageProvider,
  PackageStatus,
  PackageTrackingSnapshot,
} from "./package-storage";

export const PACKAGE_PLATFORM_LABELS: Record<PackagePlatform, string> = {
  taobao: "淘寶",
  shopee: "蝦皮",
  other: "其他",
};

export const PACKAGE_PROVIDER_LABELS: Record<PackageProvider, string> = {
  ship24: "Ship24",
  "17track": "17TRACK",
};

/** Ship24 免費版：每月 10 件；17TRACK：2026-01-07 後的新帳號一次性 200 個單號。 */
export const PACKAGE_PROVIDER_NOTES: Record<PackageProvider, string> = {
  ship24: "免費版每月可查 10 件，支援 2,500+ 家物流商，建議優先使用。",
  "17track": "新帳號一次性 200 個單號，用完為止；留給 Ship24 查不到的包裹（例如菜鳥、台灣部分物流）。",
};

export const PACKAGE_STATUS_LABELS: Record<PackageStatus, string> = {
  unknown: "尚未查詢",
  pending: "待出貨",
  in_transit: "運送中",
  out_for_delivery: "派送中",
  pickup: "待取件",
  delivered: "已送達",
  exception: "異常",
  not_found: "查無此單號",
  expired: "追蹤已過期",
};

/** 官方查詢頁深連結：讓使用者可以直接到官方頁面核對（不經本 App 的快照）。 */
export function ship24TrackingUrl(trackingNumber: string): string {
  return `https://www.ship24.com/tracking?p=${encodeURIComponent(trackingNumber)}`;
}

export function track17TrackingUrl(trackingNumber: string): string {
  return `https://t.17track.net/zh-tw#nums=${encodeURIComponent(trackingNumber)}`;
}

export function providerTrackingUrl(provider: PackageProvider, trackingNumber: string): string {
  return provider === "ship24"
    ? ship24TrackingUrl(trackingNumber)
    : track17TrackingUrl(trackingNumber);
}

export type TrackParcelResult =
  | { ok: true; snapshot: PackageTrackingSnapshot }
  | { ok: false; error: string };

/**
 * 查一個物流單號。apiKey 是使用者在設定裡填的 BYOK 金鑰；
 * 沒有金鑰時直接回傳錯誤，不發請求（也不會用別人的金鑰）。
 */
export async function trackParcel(
  provider: PackageProvider,
  trackingNumber: string,
  apiKey: string,
): Promise<TrackParcelResult> {
  const key = apiKey.trim();
  if (!key) {
    return {
      ok: false,
      error:
        provider === "ship24"
          ? "尚未設定 Ship24 金鑰，請到「設定金鑰」填入免費金鑰後再查詢。"
          : "尚未設定 17TRACK 金鑰，請到「設定金鑰」填入免費金鑰後再查詢。",
    };
  }
  try {
    const res = await fetch("/api/package-track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, trackingNumber: trackingNumber.trim(), apiKey: key }),
    });
    const data = (await res.json().catch(() => null)) as
      | { ok: true; snapshot: PackageTrackingSnapshot }
      | { ok: false; error?: string }
      | null;
    if (!res.ok || !data || data.ok !== true) {
      const providerError =
        data && "error" in data && typeof data.error === "string" && data.error
          ? data.error
          : null;
      return { ok: false, error: providerError ?? `查詢失敗（HTTP ${res.status}），請稍後再試。` };
    }
    return { ok: true, snapshot: data.snapshot };
  } catch {
    return { ok: false, error: "網路連線失敗，請檢查網路後再試一次。" };
  }
}

/** 依現有金鑰決定預設查詢管道：有 Ship24 用 Ship24，否則用 17TRACK，兩者皆無回傳 null。 */
export function defaultProvider(keys: { ship24: string; track17: string }): PackageProvider | null {
  if (keys.ship24.trim()) return "ship24";
  if (keys.track17.trim()) return "17track";
  return null;
}
