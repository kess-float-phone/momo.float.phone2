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

import { loadRealWorldSettings, LOCATION_SHARE_ALL, REAL_WORLD_UPDATED_EVENT, saveRealWorldSettings, type LocationShare, type PrivacyZone, type RealWorldSettings } from "./types";
import { readGeoCache } from "./weather";

export type LocationResult =
  | { kind: "zone"; zoneName: string; zoneId?: string; maybe: boolean; at: number }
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

/** gen：這次定位照哪一版設定做的；還在等權限時沒有 */
type Job = { promise: Promise<LocationResult | null>; deadlineAt: number | null; startedAt: number; gen?: number };
/** 剛成功過，短時間切來切去不用重抓 */
export const JUST_LOCATED_MS = 60 * 1000;
/** 跑這麼久還沒回來就當卡住（切到背景時會停在半路），重新開始 */
const STUCK_MS = 10 * 1000;
/** 打開時失敗，隔多久再試 */
const RETRY_WAIT_MS = 1500;

let current: LocationResult | null = null;
let job: Job | null = null;
/** 這次開著的期間她拒絕過授權：不再跳 */
let declined = false;
let lastSuccessAt = 0;
let lastFailure: { reason: string; at: number } | null = null;

/** 最近一次成功的時間（0＝這次打開後還沒有）與最近一次失敗的原因；只在記憶體。 */
export function getLocationHistory(): { successAt: number; failure: { reason: string; at: number } | null } {
  return { successAt: lastSuccessAt, failure: lastFailure };
}
/** 設定一改就換代，查到一半的結果作廢 */
let generation = 0;
/** 設定改過之後，舊的那次結果一定作廢，不能共用 */
const outdated = (j: Job) => j.gen !== undefined && j.gen !== generation;
const stillEnabled = () => loadRealWorldSettings().location.enabled;
/** 手機時鐘往回調：時間在未來超過這麼多的結果不算數 */
const FUTURE_SLACK_MS = 5 * 60 * 1000;
const within = (at: number, maxAge: number, now = Date.now()) => now - at <= maxAge && at - now <= FUTURE_SLACK_MS;
/** 上一次查地名：座標只在記憶體 */
let lookupCache: { lat: number; lng: number; at: number; place: { city: string; district: string; country: string } } | null = null;

let lastLocationKey = "";
if (typeof window !== "undefined") {
  window.addEventListener(REAL_WORLD_UPDATED_EVENT, () => {
    const s = loadRealWorldSettings();
    // 只有定位相關設定真的變了才換代（其他欄位存檔不影響查到一半的結果）
    // 補上隱藏地點的城市不算改設定
    const key = JSON.stringify({ ...s.location, zones: s.location.zones.map(({ city: _city, country: _country, ...zone }) => zone) }) + "|" + s.user.virtualName;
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

/** rough：先拿到的一般精度，誤差大，不拿來記進出隱藏地點 */
function setCurrent(next: LocationResult | null, rough = false): void {
  if (next?.kind === "fail") {
    lastFailure = { reason: next.reason, at: next.at };
    // 失敗不蓋掉還在有效時間內的結果
    const kept = getLocationResult();
    if (!kept || kept.kind === "fail") current = next;
  } else {
    current = next;
    if (next) {
      lastSuccessAt = next.at;
      if (!rough) recordPresence(next);
    }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LOCATION_UPDATED_EVENT));
}

/** 目前（記憶體裡）的定位結果；太舊或功能關著回 null。 */
export function getLocationResult(): LocationResult | null {
  if (!current || !within(current.at, FRESH_MS)) return null;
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
export function getDevicePosition(timeoutMs = 15000, highAccuracy = true): Promise<GeolocationPosition> {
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
        if (err.code === 1) declined = true;
        reject(new Error(err.code === 1 ? "沒有定位權限，請到手機設定允許" : err.code === 3 ? "定位逾時" : "暫時拿不到定位"));
      },
      { enableHighAccuracy: highAccuracy, timeout: timeoutMs, maximumAge: 0 },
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
async function reverseLookup(lat: number, lng: number, digits = 5): Promise<{ city: string; district: string; country: string }> {
  const url = `${LOOKUP_URL}?latitude=${lat.toFixed(digits)}&longitude=${lng.toFixed(digits)}&localityLanguage=zh`;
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

/** 隱藏地點在哪個城市：每個只查一次，座標先粗到約 1 公里才送出去。查不到的隔一段再試 */
const ZONE_RETRY_MS = 30 * 60 * 1000;
const zoneTriedAt = new Map<string, number>();
let fillingZones: Promise<void> | null = null;
export function fillZoneCities(now = Date.now()): Promise<void> {
  if (fillingZones) return fillingZones;
  const s = loadRealWorldSettings();
  const todo = s.location.enabled ? s.location.zones.filter(zone => !zone.city && now - (zoneTriedAt.get(zone.id) ?? -Infinity) >= ZONE_RETRY_MS) : [];
  if (!todo.length) return Promise.resolve();
  fillingZones = (async () => {
    // 每次送出前、寫回前都照最新的設定：關掉定位或刪掉的圈不再送、不再寫
    const stillThere = (s: RealWorldSettings, zone: PrivacyZone) => s.location.enabled && s.location.zones.some(item => item.id === zone.id && item.lat === zone.lat && item.lng === zone.lng);
    for (const zone of todo) {
      if (!stillThere(loadRealWorldSettings(), zone)) continue;
      zoneTriedAt.set(zone.id, now);
      try {
        const place = await reverseLookup(zone.lat, zone.lng, 2);
        // 查的時候她可能改了名字、範圍或刪掉：照最新的補
        const latest = loadRealWorldSettings();
        if (!stillThere(latest, zone)) continue;
        saveRealWorldSettings({ ...latest, location: { ...latest.location, zones: latest.location.zones.map(item => item.id === zone.id ? { ...item, ...(place.city ? { city: place.city } : {}), ...(place.country ? { country: place.country } : {}) } : item) } });
      } catch { /* 晚點再試 */ }
    }
  })().finally(() => { fillingZones = null; });
  return fillingZones;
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

/** 座標換成結果：先比對隱藏地點，圈外且誤差夠小才查地名。 */
async function resolvePosition(pos: GeolocationPosition, gen: number, fresh: boolean): Promise<LocationResult> {
  const { latitude: lat, longitude: lng, accuracy } = pos.coords;
  // 隱藏地點用這次的座標重新比對，比對完才考慮重用查過的地名
  const hit = matchPrivacyZone(loadRealWorldSettings().location.zones, lat, lng, accuracy);
  if (hit) return { kind: "zone", zoneName: hit.zone.name, zoneId: hit.zone.id, maybe: hit.maybe, at: Date.now() };
  if (!(accuracy <= MAX_ACCURACY_M)) return { kind: "fail", reason: "定位誤差太大，先用填的城市", at: Date.now() };
  const place = await lookupPlace(lat, lng, gen, fresh);
  return { kind: "place", ...place, at: Date.now() };
}

const failed = (err: unknown): LocationResult => ({ kind: "fail", reason: err instanceof Error ? err.message : "暫時拿不到定位", at: Date.now() });
const wait = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

/**
 * 打開 Float、從背景回來時：一定真的去定位一次。
 * 先用一般精度快速拿到，再用高精度更新；都沒拿到就隔一下用高精度再試一次。最多約 40 秒，不擋畫面和聊天。
 * 還沒授權時可以跳出系統詢問；拒絕過就不再跳。剛成功不到 1 分鐘、功能關著都不呼叫。
 */
export function locateOnForeground(): Promise<LocationResult | null> {
  if (typeof window === "undefined" || !loadRealWorldSettings().location.enabled) return Promise.resolve(null);
  if (current && current.kind !== "fail" && within(current.at, JUST_LOCATED_MS - 1)) return Promise.resolve(current);
  if (job && !outdated(job) && Date.now() - job.startedAt < STUCK_MS) return job.promise;
  const created: Job = { deadlineAt: null, startedAt: Date.now(), promise: Promise.resolve(null) };
  // 換掉卡住的那次：它晚到的結果不算
  job = created;
  const gen = generation;
  created.gen = gen;
  const stale = () => job !== created || gen !== generation || !stillEnabled();
  created.promise = (async (): Promise<LocationResult | null> => {
    const perm = await permissionState();
    if (stale()) return current;
    if (perm === "granted") declined = false;
    if (perm === "denied" || (declined && perm !== "granted")) {
      setCurrent(failed(new Error("沒有定位權限，請到手機設定允許")));
      return current;
    }
    let got: LocationResult | null = null;
    let last: LocationResult | null = null;
    // 高精度拿到就結束；只有一般精度時再更新一次，更新失敗就留著
    for (const step of [{ high: false, timeout: 6000, again: 0 }, { high: true, timeout: 15000, again: RETRY_WAIT_MS }, { high: true, timeout: 12000, again: 0 }]) {
      try {
        const pos = await getDevicePosition(step.timeout, step.high);
        if (stale()) return current; // 等座標時關掉了：不比對、不查地名
        const result = await resolvePosition(pos, gen, false);
        if (stale()) return current;
        if (result.kind !== "fail") {
          got = result;
          setCurrent(result, !step.high);
          if (step.high) break;
          continue;
        }
        last = result;
      } catch (err) {
        if (stale()) return current;
        last = failed(err);
      }
      if (declined || (got && step.high)) break;
      if (step.again) await wait(step.again);
      if (stale()) return current;
    }
    if (!got && last) setCurrent(last);
    return got ?? last;
  })();
  return track(created);
}

/** 跑完就讓出位置，下一次呼叫一定是新的 */
function track(created: Job): Promise<LocationResult | null> {
  created.promise = created.promise.finally(() => { if (job === created) job = null; });
  void created.promise.catch(() => null);
  return created.promise;
}

/** 真的去定位一次。background：沒授權就不定位（不跳授權）；turn：已拒絕就不定位（前景可以跳授權）。 */
function startJob(opts: { background?: boolean; fresh?: boolean; deadlineAt: number | null }): Job {
  const created: Job = { deadlineAt: opts.deadlineAt, startedAt: Date.now(), promise: Promise.resolve(null) };
  job = created;
  created.promise = (async (): Promise<LocationResult | null> => {
    const s = loadRealWorldSettings();
    if (!s.location.enabled || typeof window === "undefined") {
      setCurrent(null);
      return null;
    }
    const perm = await permissionState();
    // 等權限時關掉了（或已經換成新的一次）：不再向手機要定位
    if (job !== created || !stillEnabled()) return current;
    if (opts.background && perm !== "granted" && (perm !== "unknown" || declined)) return current;
    const gen = generation;
    created.gen = gen;
    // 設定改了，或這次卡太久已經被換掉
    const stale = () => gen !== generation || job !== created || !stillEnabled();
    let result: LocationResult;
    try {
      if (perm === "denied") throw new Error("沒有定位權限，請到手機設定允許");
      const pos = await getDevicePosition();
      if (stale()) return current;
      result = await resolvePosition(pos, gen, opts.fresh === true);
    } catch (err) {
      result = failed(err);
    }
    if (stale()) return current;
    setCurrent(result);
    return result;
  })();
  void track(created);
  return created;
}

/** 重新定位一次（排程、設定頁用）。已有定位在跑就共用。功能關著直接清空；查到一半設定改了就丟掉結果。
 *  background：排程呼叫時傳 true，沒授權就不定位（不跳授權）。fresh：手動重新定位，不重用查過的地名。 */
export function refreshUserLocation(opts?: { background?: boolean; fresh?: boolean }): Promise<LocationResult | null> {
  // 手動重新定位時，卡住的那次不等
  if (job && !outdated(job) && (opts?.background || Date.now() - job.startedAt < STUCK_MS)) return job.promise;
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
  return within(current.at, TURN_STALE_MS, now) ? current : null;
}

/**
 * 前景聊天這一輪要用的位置：角色看得到才定位，定位＋查地名最多等 budgetMs（預設約 5 秒）。
 * - 同時有好幾個請求就共用同一次定位；後來的請求不延長前一個的截止時間。
 * - 等不到：用 10 分鐘內的結果，再舊就這輪不帶（回 null）。晚到的結果仍會存起來給下一輪，這輪不用。
 * - 結果回來後再確認一次角色還看得到、設定沒改。
 */
export async function locationForTurn(characterId: string, budgetMs = TURN_BUDGET_MS): Promise<LocationResult | null> {
  if (typeof window === "undefined") return null;
  const asked = loadRealWorldSettings();
  // 看不到、或四項都不讓他知道：這一輪用不到位置，不定位
  if (!locationVisibleTo(asked, characterId) || !Object.values(locationShare(asked)).some(Boolean)) return null;
  const now = Date.now();
  let deadlineAt = now + budgetMs;
  let running = job && !outdated(job) ? job : null;
  // 還在截止時間內的前景定位：跟著它的截止時間，不往後延
  if (running?.deadlineAt != null && running.deadlineAt > now) deadlineAt = Math.min(deadlineAt, running.deadlineAt);
  if (!running) running = startJob({ deadlineAt });
  const gen = generation;
  const settled = await settleBy(running.promise, deadlineAt);
  if (gen !== generation || !locationVisibleTo(loadRealWorldSettings(), characterId)) return null;
  if (!settled.done) return recentResult();
  const r = settled.value;
  // 這次沒拿到，或共用到背景排程交回的舊結果：一樣只收 10 分鐘內的
  return r && r.kind !== "fail" && within(r.at, TURN_STALE_MS) ? r : recentResult();
}

// ── 離開／回到隱藏地點（只記地點名字與時間，不記座標） ──

/** zone：現在在哪個隱藏地點（"" = 在外面）；since／seen：第一次／最後一次看到這個狀態；
 *  from：之前的狀態（"" = 在外面，null = 不知道）；fromSeen：最後一次看到之前狀態的時間。 */
export type PresenceNote = { zone: string; since: number; seen: number; from: string | null; fromSeen: number; /** 這段只看到「可能在圈裡」 */ unsure?: boolean };

let presence: PresenceNote | null | undefined;

function readPresence(): PresenceNote | null {
  if (presence !== undefined) return presence;
  presence = null;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(PRESENCE_KEY) : null;
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (v && typeof v.zone === "string" && typeof v.since === "number" && typeof v.seen === "number" && typeof v.fromSeen === "number"
      && (v.from === null || typeof v.from === "string")) {
      presence = { zone: v.zone.slice(0, 40), since: v.since, seen: v.seen, from: v.from === null ? null : v.from.slice(0, 40), fromSeen: v.fromSeen, ...(v.unsure === true ? { unsure: true } : {}) };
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
  const unsure = r.kind === "zone" && r.maybe;
  const prev = readPresence();
  if (prev && prev.zone === zone) {
    const { unsure: was, ...rest } = prev;
    writePresence({ ...rest, seen: Math.max(prev.seen, r.at), ...(was && unsure ? { unsure: true } : {}) });
    return;
  }
  // 之前只是「可能在圈裡」的話，不能接著說確定離開了
  const known = prev && !prev.unsure ? prev : null;
  writePresence({ zone, since: r.at, seen: r.at, from: known ? known.zone : null, fromSeen: known ? known.seen : 0, ...(unsure ? { unsure: true } : {}) });
}

function agoText(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `約 ${min} 分鐘前`;
  return min < 120 ? "約 1 個多小時前" : "約 2 小時前";
}

/** 這輪結果搭配的進出說明；結果和紀錄對不上（例如晚到的結果已經改了紀錄）或超過 2 小時就不說。 */
export function presencePhrase(s: RealWorldSettings, r: LocationResult | null, now = Date.now()): { kind: "left" | "returned" | "out"; text: string } | null {
  const note = readPresence();
  if (!note || !r || r.kind === "fail" || note.from === null) return null;
  const names = new Set(s.location.zones.map(z => z.name));
  if (now < note.since) return null;
  // 出門久了：r 是這一輪剛拿到的位置，還在外面才說；不報出門多久
  const stillOut = r.kind === "place" && note.zone === "" && note.from && names.has(note.from) ? { kind: "out" as const, text: `還在外面，沒有回${note.from}` } : null;
  if (now - note.since > PRESENCE_WINDOW_MS) return stillOut;
  const gap = note.since - note.fromSeen;
  const sure = gap >= 0 && gap <= 30 * 60 * 1000;
  // 轉換大約發生在最後一次看到前一個狀態與第一次看到新狀態之間
  const at = note.since - Math.max(0, gap) / 2;
  if (r.kind === "place" && note.zone === "" && note.from && names.has(note.from)) {
    if (sure) return { kind: "left", text: now - at < 3 * 60 * 1000 ? `剛離開${note.from}附近` : `${agoText(now - at)}離開${note.from}附近` };
    if (now - note.fromSeen > PRESENCE_WINDOW_MS) return stillOut;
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

/** 定位開著時角色會知道哪些 */
export const locationShare = (s: RealWorldSettings): LocationShare => s.location.share ?? { ...LOCATION_SHARE_ALL, weather: s.location.weatherFollow };

/** 這筆結果指的是哪個圈：照編號找（名字可能重複） */
export const zoneOf = (zones: PrivacyZone[], r: Extract<LocationResult, { kind: "zone" }>): PrivacyZone | undefined =>
  zones.find(zone => (r.zoneId ? zone.id === r.zoneId : zone.name === r.zoneName));

/** 天氣跟著定位：只拿城市名；在隱藏地點用那裡的城市（還沒查到就回空，用填的城市）。r 沒給就用記憶體裡的結果。 */
export function locatedWeatherCity(s: RealWorldSettings, r: LocationResult | null = getLocationResult()): string {
  if (!s.location.enabled || !locationShare(s).weather) return "";
  if (r?.kind === "zone") return zoneOf(s.location.zones, r)?.city ?? "";
  return r?.kind === "place" ? r.city : "";
}

/** 沒有這一輪的定位時查天氣用的城市：填的城市，沒填就第一個查到城市的隱藏地點 */
export function homeWeatherCity(s: RealWorldSettings): string {
  return s.user.city.trim() || (s.location.enabled && locationShare(s).weather ? s.location.zones.find(zone => zone.city)?.city ?? "" : "");
}

/** 提示詞可以寫出來的「使用者在哪個地方」（不是這一輪的定位）。定位開著、又不想讓角色知道在哪裡時，只給虛擬地名 */
export function userPlaceLabel(s: RealWorldSettings): string {
  return s.user.virtualName || (s.location.enabled && !locationShare(s).where ? "" : s.user.city);
}

/** 比城市名用：臺／台、去掉市縣區等字尾、忽略大小寫空白。 */
function cityKeyLoose(name: string): string {
  return name.trim().toLowerCase().replace(/臺/g, "台").replace(/\s+/g, "").replace(/(市|縣|區|都|府|省|city|county)$/i, "");
}

/** 平常會待的城市：每個隱藏地點的城市，加上自己填過的城市。在這些城市之間移動不算出遠門 */
function usualPlaces(s: RealWorldSettings): { cities: string[]; countries: string[] } {
  const home = readGeoCache(s.user.city);
  // 填的城市可能是英文或別的寫法：查天氣時拿到的正式名稱也算（只讀已經查過的，不另外查）
  const cities = [s.user.city, home?.name ?? "", ...s.location.zones.map(zone => zone.city ?? "")].map(cityKeyLoose).filter(Boolean);
  const countries = [home?.country ?? "", ...s.location.zones.map(zone => zone.country ?? "")].map(cityKeyLoose).filter(Boolean);
  return { cities: [...new Set(cities)], countries: [...new Set(countries)] };
}

/** 離開平常所在地：不在任何一個平常的城市；國家也都不同算出國。一個平常的城市都不知道就不判斷。r 沒給就用記憶體裡的結果。 */
export function awayFromHome(s: RealWorldSettings, r: LocationResult | null = getLocationResult()): { away: boolean; abroad: boolean } {
  if (!s.location.enabled || r?.kind !== "place") return { away: false, abroad: false };
  const { cities, countries } = usualPlaces(s), here = cityKeyLoose(r.city), land = cityKeyLoose(r.country);
  const abroad = !!land && countries.length > 0 && !countries.includes(land);
  if (!here || !cities.length) return { away: abroad, abroad };
  return { away: abroad || !cities.some(city => here.includes(city) || city.includes(here)), abroad };
}

export function locationVisibleTo(s: RealWorldSettings, characterId: string): boolean {
  if (!s.location.enabled) return false;
  return s.location.visibleTo === null || s.location.visibleTo.includes(characterId);
}

/** 給提示詞的一句；不能看、沒結果或失敗回空。r 是這一輪取得的結果（不從記憶體另外讀）。
 *  只寫她選了要給的：出門和回來、去外地和出國、現在在哪裡各自獨立，關掉的不從別句帶出來。
 *  填了虛擬地名時不帶查到的細節（隱藏地點名字照用），離開平常的城市才恢復。 */
export function buildUserLocationLine(s: RealWorldSettings, characterId: string, userName: string, r: LocationResult | null, now = Date.now()): string {
  if (!locationVisibleTo(s, characterId)) return "";
  if (!r || r.kind === "fail") return "";
  const share = locationShare(s);
  const tail = `（只是參考，以${userName}說的為準）`;
  const moved = share.outings ? presencePhrase(s, r, now) : null;
  const line = (text: string) => text ? `${userName}現在的定位：${text}${tail}` : "";
  if (r.kind === "zone") {
    const maybe = r.maybe ? "可能" : "";
    if (moved?.kind === "returned") return line(`${maybe}${moved.text}`);
    return share.where ? line(`${maybe}在${r.zoneName}附近`) : "";
  }
  const leftNote = moved && moved.kind !== "returned" ? moved.text : "";
  const { away, abroad } = awayFromHome(s, r);
  const trip = !share.trips ? "" : abroad ? "正在國外" : away ? "不在平常住的城市（在外地）" : "";
  const place = share.where && !(s.user.virtualName && !away) ? formatPlace(r, s.location.precision) : "";
  // 出了遠門就不用再說「還沒回家附近」
  const note = trip && moved?.kind === "out" ? "" : leftNote;
  return line([place ? `在${abroad && share.trips && r.country && r.country !== place ? `${r.country}的` : ""}${place}一帶` : "", trip, note].filter(Boolean).join("，"));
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
  declined = false;
  lastSuccessAt = 0;
  lastFailure = null;
  lookupCache = null;
  presence = undefined;
  zoneTriedAt.clear();
  fillingZones = null;
  generation += 1;
}
