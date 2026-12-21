// lib/real-world/location.ts — 跟隨手機位置（模糊、只在本機）。
//
// 原則：
// - 預設關；打開才向手機要定位。
// - 每次先比對隱藏地點：在圈內（含定位誤差碰到圈邊）就不查地圖，只說「在○○附近」。
// - 圈外且誤差不超過約 1 公里，才由手機直接問免費的 BigDataCloud 反查城市／區（不經我們的伺服器、不帶 cookie）。
//   精度只到城市或區，不取街道、門牌、店名。
// - 座標只在這次查詢的記憶體裡用完就丟：不存、不備份、不給模型、不進日誌。查到的地名也只放記憶體。
// - 提示詞只讀記憶體裡的結果，不在回覆當下定位，聊天不會因此變慢。

import { loadRealWorldSettings, REAL_WORLD_UPDATED_EVENT, type PrivacyZone, type RealWorldSettings } from "./types";
import { readGeoCache } from "./weather";

export type LocationResult =
  | { kind: "zone"; zoneName: string; maybe: boolean; at: number }
  | { kind: "place"; city: string; district: string; country: string; at: number }
  | { kind: "fail"; reason: string; at: number };

export const LOCATION_UPDATED_EVENT = "float-location-updated";
/** 超過這個誤差就不查地圖（公尺） */
export const MAX_ACCURACY_M = 1000;
/** 結果多久內算數 */
const FRESH_MS = 45 * 60 * 1000;
const LOOKUP_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";

let current: LocationResult | null = null;
let inflight: Promise<LocationResult | null> | null = null;
/** 設定一改就換代，查到一半的結果作廢 */
let generation = 0;

let lastLocationKey = "";
if (typeof window !== "undefined") {
  window.addEventListener(REAL_WORLD_UPDATED_EVENT, () => {
    const s = loadRealWorldSettings();
    // 只有定位相關設定真的變了才換代（其他欄位存檔不影響查到一半的結果）
    const key = JSON.stringify(s.location) + "|" + s.user.virtualName;
    if (key === lastLocationKey) return;
    lastLocationKey = key;
    generation += 1;
    if (!s.location.enabled) setCurrent(null);
    else if (current?.kind === "place" || current?.kind === "zone") setCurrent(null); // 圈或精度改了，舊結果不再算數
  });
}

function setCurrent(next: LocationResult | null): void {
  current = next;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LOCATION_UPDATED_EVENT));
}

/** 目前（記憶體裡）的定位結果；太舊或功能關著回 null。 */
export function getLocationResult(): LocationResult | null {
  if (!current) return null;
  if (Date.now() - current.at > FRESH_MS) return null;
  return current;
}

/** 兩點距離（公尺，球面近似）。 */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** 比對隱藏地點：誤差圈碰到隱藏圈就算在裡面；maybe＝不完全在圈內。照清單順序取第一個。 */
export function matchPrivacyZone(zones: PrivacyZone[], lat: number, lng: number, accuracy: number): { zone: PrivacyZone; maybe: boolean } | null {
  for (const zone of zones) {
    const d = distanceMeters(lat, lng, zone.lat, zone.lng);
    if (d - accuracy <= zone.radiusM) return { zone, maybe: d + accuracy > zone.radiusM };
  }
  return null;
}

/** 向手機要一次定位（不重用舊座標）。 */
export function getDevicePosition(timeoutMs = 15000): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("這台裝置不支援定位"));
      return;
    }
    let done = false;
    const guard = window.setTimeout(() => { if (!done) { done = true; reject(new Error("定位逾時")); } }, timeoutMs + 1000);
    navigator.geolocation.getCurrentPosition(
      pos => { if (!done) { done = true; window.clearTimeout(guard); resolve(pos); } },
      err => {
        if (done) return;
        done = true;
        window.clearTimeout(guard);
        reject(new Error(err.code === 1 ? "沒有定位權限，請到手機設定允許" : err.code === 3 ? "定位逾時" : "暫時拿不到定位"));
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

let toTW: ((s: string) => string) | null = null;
async function toTraditional(text: string): Promise<string> {
  if (!text) return text;
  try {
    if (!toTW) {
      const OpenCC = (await import("opencc-js/cn2t")).default;
      toTW = OpenCC.Converter({ from: "cn", to: "twp" });
    }
    return toTW(text);
  } catch {
    return text;
  }
}

function pickText(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, 40) : "";
}

/** 圈外才呼叫：只讀國家、城市、區三個文字欄位，其他全部丟掉。 */
async function reverseLookup(lat: number, lng: number): Promise<{ city: string; district: string; country: string }> {
  const url = `${LOOKUP_URL}?latitude=${lat.toFixed(5)}&longitude=${lng.toFixed(5)}&localityLanguage=zh`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", signal: ctrl.signal });
    if (!res.ok) throw new Error("查地名失敗");
    const data = (await res.json()) as Record<string, unknown>;
    const city = pickText(data.city) || pickText(data.principalSubdivision);
    const locality = pickText(data.locality);
    const district = locality && locality !== city ? locality : "";
    const country = pickText(data.countryName);
    if (!city && !country) throw new Error("查不到地名");
    return {
      city: await toTraditional(city),
      district: await toTraditional(district),
      country: await toTraditional(country),
    };
  } catch (err) {
    throw new Error(err instanceof Error && err.name === "AbortError" ? "查地名逾時" : "查地名失敗");
  } finally {
    window.clearTimeout(timer);
  }
}

/** 背景定位只在已授權時做，不在使用中途跳出授權視窗；查不到授權狀態（舊瀏覽器）時照常定位。 */
async function permissionGranted(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    return !status || status.state === "granted";
  } catch {
    return true;
  }
}

/** 重新定位一次。功能關著直接清空；查到一半設定改了就丟掉結果。
 *  background：排程呼叫時傳 true，沒授權就不定位（不跳授權）。 */
export function refreshUserLocation(opts?: { background?: boolean }): Promise<LocationResult | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    const s = loadRealWorldSettings();
    if (!s.location.enabled || typeof window === "undefined") {
      setCurrent(null);
      return null;
    }
    if (opts?.background && !(await permissionGranted())) return current;
    const gen = generation;
    let result: LocationResult;
    try {
      const pos = await getDevicePosition();
      if (gen !== generation) return current;
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      const hit = matchPrivacyZone(s.location.zones, lat, lng, accuracy);
      if (hit) {
        result = { kind: "zone", zoneName: hit.zone.name, maybe: hit.maybe, at: Date.now() };
      } else if (!(accuracy <= MAX_ACCURACY_M)) {
        result = { kind: "fail", reason: "定位誤差太大，先用填的城市", at: Date.now() };
      } else {
        const place = await reverseLookup(lat, lng);
        if (gen !== generation) return current;
        result = { kind: "place", ...place, at: Date.now() };
      }
    } catch (err) {
      result = { kind: "fail", reason: err instanceof Error ? err.message : "暫時拿不到定位", at: Date.now() };
    }
    if (gen !== generation) return current;
    setCurrent(result);
    return result;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** 依精度設定組出地名（不含國家；只有國家時才用國家）。 */
export function formatPlace(r: Extract<LocationResult, { kind: "place" }>, precision: RealWorldSettings["location"]["precision"]): string {
  const base = r.city || r.country;
  if (precision === "district" && r.district) return `${base}${r.district}`;
  return base;
}

/** 天氣跟著定位：只拿城市名，在隱藏地點或失敗時回空（用填的城市）。 */
export function locatedWeatherCity(s: RealWorldSettings): string {
  if (!s.location.enabled || !s.location.weatherFollow) return "";
  const r = getLocationResult();
  return r?.kind === "place" ? r.city : "";
}

/** 比城市名用：臺／台、去掉市縣區等字尾、忽略大小寫空白。 */
function cityKeyLoose(name: string): string {
  return name.trim().toLowerCase().replace(/臺/g, "台").replace(/\s+/g, "").replace(/(市|縣|區|都|府|省|city|county)$/i, "");
}

/** 離開平常所在地：定位到的城市和填的真實城市不同（填了才比）；國家不同算出國。 */
export function awayFromHome(s: RealWorldSettings): { away: boolean; abroad: boolean } {
  const r = getLocationResult();
  if (!s.location.enabled || r?.kind !== "place" || !s.user.city.trim() || !r.city) return { away: false, abroad: false };
  const a = cityKeyLoose(r.city);
  const b = cityKeyLoose(s.user.city);
  const away = !!a && !!b && !a.includes(b) && !b.includes(a);
  if (!away) return { away: false, abroad: false };
  const homeCountry = readGeoCache(s.user.city)?.country ?? "";
  const abroad = !!homeCountry && !!r.country && cityKeyLoose(homeCountry) !== cityKeyLoose(r.country);
  return { away, abroad };
}

export function locationVisibleTo(s: RealWorldSettings, characterId: string): boolean {
  if (!s.location.enabled) return false;
  return s.location.visibleTo === null || s.location.visibleTo.includes(characterId);
}

/** 給提示詞的一句；不能看、沒結果或失敗回空。填了虛擬地名時不帶查到的細節（隱藏地點名字照用）。 */
export function buildUserLocationLine(s: RealWorldSettings, characterId: string, userName: string): string {
  if (!locationVisibleTo(s, characterId)) return "";
  const r = getLocationResult();
  if (!r || r.kind === "fail") return "";
  const tail = `（只是參考，以${userName}說的為準）`;
  if (r.kind === "zone") return `${userName}現在的定位：${r.maybe ? "可能" : ""}在${r.zoneName}附近${tail}`;
  const { away, abroad } = awayFromHome(s);
  // 在平常的城市又填了虛擬地名：不帶查到的細節；離開平常所在地時虛擬地名先不套用
  if (s.user.virtualName && !away) return "";
  const place = formatPlace(r, s.location.precision);
  if (!place) return "";
  const where = abroad ? `${r.country ? `${r.country}的` : ""}${place}` : place;
  const note = abroad ? "，正在國外" : away ? "，不在平常住的城市（在外地）" : "";
  return `${userName}現在的定位：在${where}一帶${note}${tail}`;
}

/** 設定頁用：讀一次座標，當作隱藏地點的中心（不查地圖）。誤差太大就拒絕，免得圈設錯地方。 */
export async function captureZoneCenter(): Promise<{ lat: number; lng: number; accuracy: number }> {
  const pos = await getDevicePosition();
  const { latitude: lat, longitude: lng, accuracy } = pos.coords;
  if (!(accuracy <= MAX_ACCURACY_M)) throw new Error("定位誤差太大，換個訊號好的地方再試");
  return { lat, lng, accuracy };
}
