// lib/real-world/location.ts — 跟隨手機位置（模糊、只在本機）。
//
// 原則：
// - 預設關；打開才向手機要定位。
// - 每次先比對隱藏地點：在圈內（含定位誤差碰到圈邊）就不查地圖，只說「在○○附近」。
// - 圈外且誤差不超過約 1 公里，才由手機直接問免費的 BigDataCloud 反查城市／區（不經我們的伺服器、不帶 cookie）。
//   精度只到城市或區，不取街道、門牌、店名。
// - 座標只留在記憶體：不存、不備份、不給模型、不進日誌。為了少查地圖，上一次查詢的座標與地名在記憶體裡最多留 10 分鐘。
// - 前景聊天每一輪重新定位一次（locationForTurn），定位＋查地名合計最多等約 5 秒；
//   等不到就這輪不帶位置（10 分鐘內的結果可以用），晚到的結果只留給下一輪。
// - 進出隱藏地點只記「哪個地點、什麼時候」，不記座標，用來在提示詞補一句「剛回到家附近」之類的參考。

import { loadRealWorldSettings, REAL_WORLD_UPDATED_EVENT, type PrivacyZone, type RealWorldSettings } from "./types";
import { readGeoCache } from "./weather";

export type LocationResult =
  | { kind: "zone"; zoneName: string; maybe: boolean; at: number }
  | { kind: "place"; city: string; district: string; country: string; at: number }
  | { kind: "fail"; reason: string; at: number };

export const LOCATION_UPDATED_EVENT = "float-location-updated";
/** 超過這個誤差就不查地圖（公尺） */
export const MAX_ACCURACY_M = 1000;
/** 設定頁與天氣跟隨用：結果多久內算數 */
const FRESH_MS = 45 * 60 * 1000;
/** 前景一輪最多等定位多久（定位與查地名共用） */
export const TURN_BUDGET_MS = 5000;
/** 這輪等不到新定位時，多舊以內的結果還能用 */
export const TURN_STALE_MS = 10 * 60 * 1000;
/** 查地名的結果在記憶體裡重用多久、新座標離上次多近才重用 */
export const LOOKUP_REUSE_MS = 10 * 60 * 1000;
export const LOOKUP_REUSE_M = 50;
/** 離開／回到隱藏地點，多久內才在提示詞提一句 */
export const PRESENCE_WINDOW_MS = 2 * 60 * 60 * 1000;
const PRESENCE_KEY = "float-location-presence-v1";
const LOOKUP_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";

type Job = { promise: Promise<LocationResult | null>; deadlineAt: number | null };

let current: LocationResult | null = null;
let job: Job | null = null;
/** 設定一改就換代，查到一半的結果作廢 */
let generation = 0;
/** 上一次查地名：座標只在記憶體 */
let lookupCache: { lat: number; lng: number; at: number; place: { city: string; district: string; country: string } } | null = null;

let lastLocationKey = "";
if (typeof window !== "undefined") {
  window.addEventListener(REAL_WORLD_UPDATED_EVENT, () => {
    const s = loadRealWorldSettings();
    // 只有定位相關設定真的變了才換代（其他欄位存檔不影響查到一半的結果）
    const key = JSON.stringify(s.location) + "|" + s.user.virtualName;
    if (key === lastLocationKey) return;
    lastLocationKey = key;
    generation += 1;
    lookupCache = null;
    if (!s.location.enabled) {
      clearPresence();
      setCurrent(null);
    } else if (current?.kind === "place" || current?.kind === "zone") setCurrent(null); // 圈或精度改了，舊結果不再算數
  });
}

function setCurrent(next: LocationResult | null): void {
  current = next;
  if (next) recordPresence(next);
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

/** 查地名：10 分鐘內、離上次不到 50 公尺就用上次的（只在記憶體）。fresh＝手動重新定位，一定重查。 */
async function lookupPlace(lat: number, lng: number, gen: number, fresh: boolean): Promise<{ city: string; district: string; country: string }> {
  const now = Date.now();
  const c = lookupCache;
  if (!fresh && c && now - c.at <= LOOKUP_REUSE_MS && distanceMeters(lat, lng, c.lat, c.lng) <= LOOKUP_REUSE_M) return c.place;
  const place = await reverseLookup(lat, lng);
  if (gen === generation) lookupCache = { lat, lng, at: Date.now(), place };
  return place;
}

/** 定位權限狀態；查不到（舊瀏覽器）回 unknown。 */
async function permissionState(): Promise<"granted" | "denied" | "prompt" | "unknown"> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    return status ? status.state : "unknown";
  } catch {
    return "unknown";
  }
}

/** 真的去定位一次。background：沒授權就不定位（不跳授權）；turn：已拒絕就不定位（前景可以跳授權）。 */
function startJob(opts: { background?: boolean; fresh?: boolean; deadlineAt: number | null }): Job {
  const promise = (async (): Promise<LocationResult | null> => {
    const s = loadRealWorldSettings();
    if (!s.location.enabled || typeof window === "undefined") {
      setCurrent(null);
      return null;
    }
    const perm = await permissionState();
    if (opts.background && perm !== "granted" && perm !== "unknown") return current;
    const gen = generation;
    let result: LocationResult;
    try {
      if (perm === "denied") throw new Error("沒有定位權限，請到手機設定允許");
      const pos = await getDevicePosition();
      if (gen !== generation) return current;
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      // 隱藏地點用這次的座標重新比對，比對完才考慮重用查過的地名
      const hit = matchPrivacyZone(loadRealWorldSettings().location.zones, lat, lng, accuracy);
      if (hit) {
        result = { kind: "zone", zoneName: hit.zone.name, maybe: hit.maybe, at: Date.now() };
      } else if (!(accuracy <= MAX_ACCURACY_M)) {
        result = { kind: "fail", reason: "定位誤差太大，先用填的城市", at: Date.now() };
      } else {
        const place = await lookupPlace(lat, lng, gen, opts.fresh === true);
        if (gen !== generation) return current;
        result = { kind: "place", ...place, at: Date.now() };
      }
    } catch (err) {
      result = { kind: "fail", reason: err instanceof Error ? err.message : "暫時拿不到定位", at: Date.now() };
    }
    if (gen !== generation) return current;
    setCurrent(result);
    return result;
  })();
  const created: Job = { promise, deadlineAt: opts.deadlineAt };
  job = created;
  void promise.catch(() => null).finally(() => {
    if (job === created) job = null;
  });
  return created;
}

/** 重新定位一次（排程、設定頁用）。已有定位在跑就共用。功能關著直接清空；查到一半設定改了就丟掉結果。
 *  background：排程呼叫時傳 true，沒授權就不定位（不跳授權）。fresh：手動重新定位，不重用查過的地名。 */
export function refreshUserLocation(opts?: { background?: boolean; fresh?: boolean }): Promise<LocationResult | null> {
  if (job) return job.promise;
  return startJob({ background: opts?.background, fresh: opts?.fresh, deadlineAt: null }).promise;
}

function settleBy<T>(p: Promise<T>, deadlineAt: number): Promise<{ done: true; value: T | null } | { done: false }> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve({ done: false }), Math.max(0, deadlineAt - Date.now()));
    p.then(
      value => { clearTimeout(timer); resolve({ done: true, value }); },
      () => { clearTimeout(timer); resolve({ done: true, value: null }); },
    );
  });
}

/** 10 分鐘內、不是失敗的結果。 */
function recentResult(now = Date.now()): LocationResult | null {
  if (!current || current.kind === "fail") return null;
  return now - current.at <= TURN_STALE_MS ? current : null;
}

/**
 * 前景聊天這一輪要用的位置：角色看得到才定位，定位＋查地名最多等 budgetMs（預設約 5 秒）。
 * - 同時有好幾個請求就共用同一次定位；後來的請求不延長前一個的截止時間。
 * - 等不到：用 10 分鐘內的結果，再舊就這輪不帶（回 null）。晚到的結果仍會存起來給下一輪，這輪不用。
 * - 結果回來後再確認一次角色還看得到、設定沒改。
 */
export async function locationForTurn(characterId: string, budgetMs = TURN_BUDGET_MS): Promise<LocationResult | null> {
  if (typeof window === "undefined") return null;
  if (!locationVisibleTo(loadRealWorldSettings(), characterId)) return null;
  const now = Date.now();
  let deadlineAt = now + budgetMs;
  let running = job;
  // 還在截止時間內的前景定位：跟著它的截止時間，不往後延
  if (running?.deadlineAt != null && running.deadlineAt > now) deadlineAt = Math.min(deadlineAt, running.deadlineAt);
  if (!running) running = startJob({ deadlineAt });
  const gen = generation;
  const settled = await settleBy(running.promise, deadlineAt);
  if (gen !== generation || !locationVisibleTo(loadRealWorldSettings(), characterId)) return null;
  if (!settled.done) return recentResult();
  const r = settled.value;
  // 共用到的可能是背景排程直接交回的舊結果：一樣只收 10 分鐘內的
  return r && r.kind !== "fail" && Date.now() - r.at <= TURN_STALE_MS ? r : null;
}

// ── 離開／回到隱藏地點（只記地點名字與時間，不記座標） ──

/** zone：現在在哪個隱藏地點（"" = 在外面）；since／seen：第一次／最後一次看到這個狀態；
 *  from：之前的狀態（"" = 在外面，null = 不知道）；fromSeen：最後一次看到之前狀態的時間。 */
export type PresenceNote = { zone: string; since: number; seen: number; from: string | null; fromSeen: number };

let presence: PresenceNote | null | undefined;

function readPresence(): PresenceNote | null {
  if (presence !== undefined) return presence;
  presence = null;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(PRESENCE_KEY) : null;
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (v && typeof v.zone === "string" && typeof v.since === "number" && typeof v.seen === "number" && typeof v.fromSeen === "number"
      && (v.from === null || typeof v.from === "string")) {
      presence = { zone: v.zone.slice(0, 40), since: v.since, seen: v.seen, from: v.from === null ? null : v.from.slice(0, 40), fromSeen: v.fromSeen };
    }
  } catch { /* 壞掉就當沒有 */ }
  return presence;
}

function writePresence(next: PresenceNote | null): void {
  presence = next;
  try {
    if (typeof localStorage === "undefined") return;
    if (next) localStorage.setItem(PRESENCE_KEY, JSON.stringify(next));
    else localStorage.removeItem(PRESENCE_KEY);
  } catch { /* 存不了就只留記憶體 */ }
}

function clearPresence(): void {
  writePresence(null);
}

/** 每個成功的結果都記一下在圈內或圈外；失敗不改。 */
function recordPresence(r: LocationResult): void {
  if (r.kind === "fail") return;
  const zone = r.kind === "zone" ? r.zoneName : "";
  const prev = readPresence();
  if (prev && prev.zone === zone) {
    writePresence({ ...prev, seen: Math.max(prev.seen, r.at) });
    return;
  }
  writePresence({ zone, since: r.at, seen: r.at, from: prev ? prev.zone : null, fromSeen: prev ? prev.seen : 0 });
}

function agoText(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `約 ${min} 分鐘前`;
  return min < 120 ? "約 1 個多小時前" : "約 2 小時前";
}

/** 這輪結果搭配的進出說明；結果和紀錄對不上（例如晚到的結果已經改了紀錄）或超過 2 小時就不說。 */
export function presencePhrase(s: RealWorldSettings, r: LocationResult | null, now = Date.now()): { kind: "left" | "returned"; text: string } | null {
  const note = readPresence();
  if (!note || !r || r.kind === "fail" || note.from === null) return null;
  const names = new Set(s.location.zones.map(z => z.name));
  if (now - note.since > PRESENCE_WINDOW_MS || now < note.since) return null;
  const gap = note.since - note.fromSeen;
  const sure = gap >= 0 && gap <= 30 * 60 * 1000;
  // 轉換大約發生在最後一次看到前一個狀態與第一次看到新狀態之間
  const at = note.since - Math.max(0, gap) / 2;
  if (r.kind === "place" && note.zone === "" && note.from && names.has(note.from)) {
    if (sure) return { kind: "left", text: now - at < 3 * 60 * 1000 ? `剛離開${note.from}附近` : `${agoText(now - at)}離開${note.from}附近` };
    if (now - note.fromSeen > PRESENCE_WINDOW_MS) return null;
    return { kind: "left", text: `已經離開${note.from}附近（${agoText(now - note.fromSeen)}還在）` };
  }
  if (r.kind === "zone" && note.zone === r.zoneName && note.from === "" && names.has(r.zoneName)) {
    if (sure && now - at <= 15 * 60 * 1000) return { kind: "returned", text: `剛回到${r.zoneName}附近` };
    if (sure) return { kind: "returned", text: `在${r.zoneName}附近（${agoText(now - at)}回到）` };
    return { kind: "returned", text: `在${r.zoneName}附近（從外面回來了）` };
  }
  return null;
}

/** 依精度設定組出地名（不含國家；只有國家時才用國家）。 */
export function formatPlace(r: Extract<LocationResult, { kind: "place" }>, precision: RealWorldSettings["location"]["precision"]): string {
  const base = r.city || r.country;
  if (precision === "district" && r.district) return `${base}${r.district}`;
  return base;
}

/** 天氣跟著定位：只拿城市名，在隱藏地點或失敗時回空（用填的城市）。r 沒給就用記憶體裡的結果。 */
export function locatedWeatherCity(s: RealWorldSettings, r: LocationResult | null = getLocationResult()): string {
  if (!s.location.enabled || !s.location.weatherFollow) return "";
  return r?.kind === "place" ? r.city : "";
}

/** 比城市名用：臺／台、去掉市縣區等字尾、忽略大小寫空白。 */
function cityKeyLoose(name: string): string {
  return name.trim().toLowerCase().replace(/臺/g, "台").replace(/\s+/g, "").replace(/(市|縣|區|都|府|省|city|county)$/i, "");
}

/** 離開平常所在地：定位到的城市和填的真實城市不同（填了才比）；國家不同算出國。r 沒給就用記憶體裡的結果。 */
export function awayFromHome(s: RealWorldSettings, r: LocationResult | null = getLocationResult()): { away: boolean; abroad: boolean } {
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

/** 給提示詞的一句；不能看、沒結果或失敗回空。r 是這一輪取得的結果（不從記憶體另外讀）。
 *  填了虛擬地名時不帶查到的細節（隱藏地點名字照用）。 */
export function buildUserLocationLine(s: RealWorldSettings, characterId: string, userName: string, r: LocationResult | null, now = Date.now()): string {
  if (!locationVisibleTo(s, characterId)) return "";
  if (!r || r.kind === "fail") return "";
  const tail = `（只是參考，以${userName}說的為準）`;
  const moved = presencePhrase(s, r, now);
  if (r.kind === "zone") {
    if (moved?.kind === "returned") return `${userName}現在的定位：${r.maybe ? "可能" : ""}${moved.text}${tail}`;
    return `${userName}現在的定位：${r.maybe ? "可能" : ""}在${r.zoneName}附近${tail}`;
  }
  const leftNote = moved?.kind === "left" ? moved.text : "";
  const { away, abroad } = awayFromHome(s, r);
  // 在平常的城市又填了虛擬地名：不帶查到的細節（只說離開了哪個隱藏地點）；離開平常所在地時虛擬地名先不套用
  if (s.user.virtualName && !away) return leftNote ? `${userName}現在的定位：${leftNote}${tail}` : "";
  const place = formatPlace(r, s.location.precision);
  if (!place) return leftNote ? `${userName}現在的定位：${leftNote}${tail}` : "";
  const where = abroad ? `${r.country ? `${r.country}的` : ""}${place}` : place;
  const note = abroad ? "，正在國外" : away ? "，不在平常住的城市（在外地）" : "";
  return `${userName}現在的定位：在${where}一帶${note}${leftNote ? `，${leftNote}` : ""}${tail}`;
}

/** 設定頁用：讀一次座標，當作隱藏地點的中心（不查地圖）。誤差太大就拒絕，免得圈設錯地方。 */
export async function captureZoneCenter(): Promise<{ lat: number; lng: number; accuracy: number }> {
  const pos = await getDevicePosition();
  const { latitude: lat, longitude: lng, accuracy } = pos.coords;
  if (!(accuracy <= MAX_ACCURACY_M)) throw new Error("定位誤差太大，換個訊號好的地方再試");
  return { lat, lng, accuracy };
}

/** 測試用：清掉記憶體裡的狀態。 */
export function resetLocationStateForTests(): void {
  current = null;
  job = null;
  lookupCache = null;
  presence = undefined;
  generation += 1;
}
