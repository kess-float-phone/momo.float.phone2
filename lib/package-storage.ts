// lib/package-storage.ts — 包裹追蹤：包裹資料 + BYOK 金鑰的本機儲存。
//
// 資料只存在這支手機的本機 KV（IndexedDB）裡，不上傳、不備份到任何伺服器。
// Ship24 / 17TRACK 的 API 金鑰由使用者自行在 App 內填入（BYOK），程式碼裡
// 絕對不內建任何金鑰；查詢時金鑰只隨該次請求傳給官方 API（經由
// /api/package-track 轉發，伺服器不儲存金鑰）。
// 只做「查詢」：不下單、不匯入訂單、不編造訂單編號、價格或物流資訊。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type PackagePlatform = "taobao" | "shopee" | "other";

export type PackageProvider = "ship24" | "17track";

export type PackageStatus =
  | "unknown" // 尚未查詢 / 尚無資料
  | "pending" // 已建立追蹤，尚未有物流事件（待出貨 / 資訊已收到）
  | "in_transit" // 運送中
  | "out_for_delivery" // 派送中
  | "pickup" // 已到店 / 待取件
  | "delivered" // 已送達
  | "exception" // 異常（退件、查無此件、損壞等，需看最新事件說明）
  | "not_found" // 查無此單號
  | "expired"; // 追蹤已過期

export interface PackageEvent {
  /** ISO 時間；官方沒給時間時為 null，顯示時只寫事件內容 */
  time: string | null;
  description: string;
  location?: string | null;
}

export interface PackageTrackingSnapshot {
  provider: PackageProvider;
  trackingNumber: string;
  status: PackageStatus;
  courierName?: string | null;
  /** 最新一筆物流事件（沒有事件時為 null） */
  latestEvent?: PackageEvent | null;
  /** 事件時間軸（新 → 舊）；官方沒回事件時為空陣列，絕不自行編造 */
  events: PackageEvent[];
  /** 這次查詢的時間（ISO）；畫面永遠顯示「上次查詢」時間，不把舊快照當成即時狀態 */
  checkedAt: string;
  /** 查詢失敗時的錯誤說明（成功時為 null） */
  error?: string | null;
}

export interface PackageParcel {
  id: string;
  /** 使用者自取的暱稱（例如「淘寶・冬天外套」），可空白 */
  nickname: string;
  platform: PackagePlatform;
  /** 主要物流單號（從淘寶 / 蝦皮 App 複製的物流單號；訂單編號查不到物流） */
  trackingNumber: string;
  /** 選填：第二組單號（跨境包裹到台灣後的最後一哩單號常與大陸段不同） */
  lastMileNumber?: string;
  /** 選填：物流商提示（例如「菜鳥」「新竹物流」），只供顯示參考 */
  courierHint?: string;
  createdAt: string;
  archived: boolean;
  /** 以物流單號為 key 的各次查詢快照 */
  snapshots: Record<string, PackageTrackingSnapshot>;
  lastError?: string | null;
}

/** 使用者自行填入的第三方 API 金鑰（BYOK）。空字串 = 未設定。 */
export interface PackageApiKeys {
  ship24: string;
  track17: string;
}

const PARCELS_KEY = "ai_phone_package_parcels_v1";
const KEYS_KEY = "ai_phone_package_keys_v1";
registerKvMigration(PARCELS_KEY);
registerKvMigration(KEYS_KEY);

export function createPackageId(): string {
  return `pkg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeTrackingNumber(raw: string): string {
  return raw.trim().replace(/\s+/g, "");
}

export function isPlausibleTrackingNumber(value: string): boolean {
  const v = normalizeTrackingNumber(value);
  // 物流單號通常是 8–40 字元的英數字與 - _ 組合；訂單編號也可能長這樣，
  // 但只有物流單號能查到物流，畫面會另外提醒使用者確認貼的是物流單號。
  return v.length >= 8 && v.length <= 64 && /^[A-Za-z0-9][A-Za-z0-9\-_]*$/.test(v);
}

export function loadParcels(): PackageParcel[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(PARCELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<{ parcels: PackageParcel[] }>;
    if (!Array.isArray(parsed.parcels)) return [];
    return parsed.parcels
      .filter(p => p && typeof p.id === "string" && typeof p.trackingNumber === "string")
      .map(p => ({
        ...p,
        nickname: typeof p.nickname === "string" ? p.nickname : "",
        platform: (p.platform === "taobao" || p.platform === "shopee" || p.platform === "other")
          ? p.platform
          : "other",
        trackingNumber: normalizeTrackingNumber(p.trackingNumber),
        lastMileNumber: p.lastMileNumber ? normalizeTrackingNumber(p.lastMileNumber) : undefined,
        courierHint: typeof p.courierHint === "string" ? p.courierHint : undefined,
        createdAt: typeof p.createdAt === "string" ? p.createdAt : new Date().toISOString(),
        archived: p.archived === true,
        snapshots: p.snapshots && typeof p.snapshots === "object" ? p.snapshots : {},
        lastError: typeof p.lastError === "string" ? p.lastError : undefined,
      }));
  } catch {
    return [];
  }
}

export function saveParcels(parcels: PackageParcel[]): void {
  if (typeof window === "undefined") return;
  kvSet(PARCELS_KEY, JSON.stringify({ parcels }));
}

export const PARCELS_CHANGED_EVENT = "float-package-parcels-changed";

/**
 * 改一個包裹：每次都從最新的存檔改起。查詢要等好幾秒，等的時候別的單號可能已經查完、
 * 或她又加了包裹；拿開始查之前的整份清單存回去會把那些蓋掉。包裹已經刪掉就不寫回來。
 */
export function patchParcel(id: string, patch: (parcel: PackageParcel) => PackageParcel): PackageParcel[] {
  const parcels = loadParcels();
  if (!parcels.some(p => p.id === id)) return parcels;
  const next = parcels.map(p => (p.id === id ? patch(p) : p));
  saveParcels(next);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PARCELS_CHANGED_EVENT));
  return next;
}

export function loadPackageApiKeys(): PackageApiKeys {
  if (typeof window === "undefined") return { ship24: "", track17: "" };
  try {
    const raw = kvGet(KEYS_KEY);
    if (!raw) return { ship24: "", track17: "" };
    const parsed = JSON.parse(raw) as Partial<PackageApiKeys>;
    return {
      ship24: typeof parsed.ship24 === "string" ? parsed.ship24.trim() : "",
      track17: typeof parsed.track17 === "string" ? parsed.track17.trim() : "",
    };
  } catch {
    return { ship24: "", track17: "" };
  }
}

export function savePackageApiKeys(keys: PackageApiKeys): void {
  if (typeof window === "undefined") return;
  kvSet(KEYS_KEY, JSON.stringify({ ship24: keys.ship24.trim(), track17: keys.track17.trim() }));
}

/** 該包裹目前最新的快照（主單號優先，其次為最後一哩單號；都沒有回傳 null） */
export function latestSnapshot(parcel: PackageParcel): PackageTrackingSnapshot | null {
  const main = parcel.snapshots[parcel.trackingNumber];
  if (main) return main;
  if (parcel.lastMileNumber) {
    const lastMile = parcel.snapshots[parcel.lastMileNumber];
    if (lastMile) return lastMile;
  }
  const all = Object.values(parcel.snapshots);
  return all.length > 0 ? all.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))[0] : null;
}

/** 真的送到了：有填末端單號的，兩個單號都送達才算（跨境包裹會先顯示送達轉運倉） */
export function isFullyDelivered(parcel: PackageParcel): boolean {
  const numbers = [parcel.trackingNumber, parcel.lastMileNumber].filter((n): n is string => !!n);
  return numbers.length > 0 && numbers.every((n) => parcel.snapshots[n]?.status === "delivered");
}
