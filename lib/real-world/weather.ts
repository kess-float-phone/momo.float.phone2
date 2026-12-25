// lib/real-world/weather.ts — Open-Meteo 天氣（免 Key）。回覆路徑只讀快取，背景才連網。
// 台灣的縣市且有氣象署授權碼（從匯入的天氣 App 帶過來，或自己填）時，天氣描述、高低溫、降雨機率改用氣象署
// 「一般天氣預報－今明 36 小時天氣預報」（F-C0032-001）；氣象署查不到或連不上就照用 Open-Meteo。
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadRealWorldSettings } from "./types";
import { locatedWeatherCity } from "./location";

const CACHE_KEY = "float_real_world_weather_cache_v1";
const GEO_KEY = "float_real_world_geocode_cache_v2"; // v2：名稱改繁體、國名由國碼轉台灣用語
/** 天氣快取有更新；桌面元件靠它重畫 */
export const WEATHER_UPDATED_EVENT = "float-weather-updated";
const TTL_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 8000;

export type WeatherEntry = {
  city: string;
  resolvedName: string;
  fetchedAt: number;
  tempC: number;
  feelsC: number;
  humidity: number;
  text: string;
  maxC: number;
  minC: number;
  /** 舊快取＝整天最大值；新快取＝抓取當下起 6 小時內最大值。顯示一律用 rainChanceAhead()。 */
  rainChance: number;
  /** 逐小時降雨機率 [時間戳 ms, %]，抓取當下起 24 小時（Open-Meteo）。 */
  rainHourly?: Array<[number, number]>;
  timezone?: string;
  /** 預報來源：cwa＝中央氣象署；沒有＝Open-Meteo */
  source?: "cwa";
};

export type GeoEntry = {
  latitude: number;
  longitude: number;
  name: string;
  country: string;
  countryCode: string;
  timezone: string;
  /** 第一級行政區（台灣是縣市），舊快取沒有 */
  admin1?: string;
};

export function cityKey(city: string): string {
  return city.trim().toLowerCase();
}

function readMap<T>(key: string): Record<string, T> {
  try {
    const raw = kvGet(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function saveWeather(city: string, entry: WeatherEntry): void {
  const map = readMap<WeatherEntry>(CACHE_KEY);
  map[cityKey(city)] = entry;
  kvSet(CACHE_KEY, JSON.stringify(map));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(WEATHER_UPDATED_EVENT));
}

export function readWeatherCache(city: string): WeatherEntry | null {
  if (!city.trim()) return null;
  return readMap<WeatherEntry>(CACHE_KEY)[cityKey(city)] ?? null;
}

export function readGeoCache(city: string): GeoEntry | null {
  if (!city.trim()) return null;
  return readMap<GeoEntry>(GEO_KEY)[cityKey(city)] ?? null;
}

export function weatherCodeText(code: number): string {
  if (code === 0) return "晴";
  if (code === 1) return "大致晴朗";
  if (code === 2) return "多雲";
  if (code === 3) return "陰";
  if (code === 45 || code === 48) return "霧";
  if (code >= 51 && code <= 57) return "毛毛雨";
  if (code >= 61 && code <= 65) return "雨";
  if (code === 66 || code === 67) return "凍雨";
  if (code >= 71 && code <= 77) return "雪";
  if (code >= 80 && code <= 82) return "陣雨";
  if (code === 85 || code === 86) return "陣雪";
  if (code === 95) return "雷雨";
  if (code === 96 || code === 99) return "雷雨夾冰雹";
  return "天氣不明";
}

async function fetchJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
    if (!res.ok) throw new Error("http");
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export const RAIN_WINDOW_HOURS = 6;

/** 逐小時資料取「這個小時起 N 小時內」的最大值；沒有就回 null。 */
export function maxRainInWindow(hourly: Array<[number, number]> | undefined, now: number, hours = RAIN_WINDOW_HOURS): number | null {
  if (!hourly || hourly.length === 0) return null;
  const start = now - 60 * 60 * 1000; // 含正在進行的這個小時
  const end = now + hours * 60 * 60 * 1000;
  const inWindow = hourly.filter(([t]) => t > start && t < end).map(([, p]) => p);
  return inWindow.length ? Math.max(...inWindow) : null;
}

/**
 * 給提示詞、工具與畫面用的降雨機率與時段說明。
 * 不用整天最大值：清晨下過的雨不該變成「下午降雨機率」。
 */
export function rainChanceAhead(w: WeatherEntry, now = Date.now()): { pct: number; label: string } {
  if (w.source === "cwa") return { pct: w.rainChance, label: "這 12 小時" };
  const ahead = maxRainInWindow(w.rainHourly, now);
  if (ahead !== null) return { pct: ahead, label: `接下來 ${RAIN_WINDOW_HOURS} 小時` };
  return { pct: w.rainChance, label: w.rainHourly ? `接下來 ${RAIN_WINDOW_HOURS} 小時` : "今天最高" };
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

const COUNTRY_OVERRIDES: Record<string, string> = { HK: "香港", MO: "澳門" };

/** 國名一律用台灣繁體（API 的國名可能是簡體或英文），由國碼經 Intl 轉換。 */
export function countryNameTW(code: string): string {
  if (!code) return "";
  if (COUNTRY_OVERRIDES[code]) return COUNTRY_OVERRIDES[code];
  try {
    return new Intl.DisplayNames(["zh-Hant-TW"], { type: "region" }).of(code) ?? "";
  } catch {
    return "";
  }
}

/** 中文地名在 Open-Meteo 收錄不一（例：「台北」查不到、「台北市」才有；「臺中市」有、「台中市」沒有），多試幾種寫法。 */
export function geocodeVariants(city: string): string[] {
  const base = city.trim();
  const out: string[] = [];
  const add = (v: string) => { if (v && !out.includes(v)) out.push(v); };
  const swaps = [base, base.replace(/台/g, "臺"), base.replace(/臺/g, "台")];
  for (const s of swaps) add(s);
  if (/[\u4e00-\u9fff]$/.test(base) && !/[市縣區鎮鄉]$/.test(base)) {
    for (const s of swaps) add(`${s}市`);
  }
  return out.slice(0, 6);
}

async function geocode(city: string): Promise<GeoEntry> {
  const cached = readGeoCache(city);
  if (cached) return cached;
  // 各寫法都查，合併後取人口最多的（避免「高雄」配到同名小村）。
  // 先用 zh-TW（回傳繁體名稱）；都查不到才退 zh，那時名稱可能是簡體，改顯示使用者自己輸入的字。
  const search = async (language: string) => {
    const found: Array<Record<string, unknown>> = [];
    for (const name of geocodeVariants(city)) {
      try {
        const data = (await fetchJson(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=${language}&format=json`,
        )) as { results?: Array<Record<string, unknown>> };
        if (Array.isArray(data?.results)) found.push(...data.results);
      } catch { /* 換下一種寫法 */ }
    }
    return found
      .filter(c => typeof c.latitude === "number" && typeof c.longitude === "number")
      .sort((a, b) => num(b.population) - num(a.population))[0];
  };
  let r = await search("zh-TW");
  const traditionalName = !!r;
  if (!r) r = await search("zh");
  if (!r || typeof r.latitude !== "number" || typeof r.longitude !== "number") throw new Error("not_found");
  const countryCode = typeof r.country_code === "string" ? r.country_code.toUpperCase() : "";
  const entry: GeoEntry = {
    latitude: r.latitude,
    longitude: r.longitude,
    name: traditionalName && typeof r.name === "string" ? r.name : city.trim(),
    country: countryNameTW(countryCode),
    countryCode,
    timezone: typeof r.timezone === "string" ? r.timezone : "",
    ...(traditionalName && typeof r.admin1 === "string" ? { admin1: r.admin1 } : {}),
  };
  const map = readMap<GeoEntry>(GEO_KEY);
  map[cityKey(city)] = entry;
  kvSet(GEO_KEY, JSON.stringify(map));
  return entry;
}

/** 氣象署 F-C0032-001 的 22 個縣市名稱。 */
const CWA_COUNTIES = [
  "臺北市", "新北市", "桃園市", "臺中市", "臺南市", "高雄市", "基隆市", "新竹市", "嘉義市", "新竹縣", "苗栗縣",
  "彰化縣", "南投縣", "雲林縣", "嘉義縣", "屏東縣", "宜蘭縣", "花蓮縣", "臺東縣", "澎湖縣", "金門縣", "連江縣",
];

/** 把城市名對到氣象署縣市：先看行政區，再看名稱（「台北」「臺北市」都對到臺北市）。對不到回空字串。 */
export function cwaCountyFor(...names: Array<string | undefined>): string {
  for (const raw of names) {
    const t = (raw ?? "").trim().replace(/台/g, "臺");
    if (!t) continue;
    const exact = CWA_COUNTIES.find(c => c === t || c === `${t}市` || c === `${t}縣`);
    if (exact) return exact;
    const prefix = CWA_COUNTIES.find(c => t.startsWith(c));
    if (prefix) return prefix;
  }
  return "";
}

type CwaForecast = { text: string; maxC: number; minC: number; rainChance: number };

/** 解析 F-C0032-001 回傳：取該縣市各要素的第一個時段（最接近現在的 12 小時）。 */
export function parseCwaForecast(data: unknown, county: string): CwaForecast | null {
  const records = (data as { records?: { location?: unknown[] } } | null)?.records;
  const location = (records?.location ?? []).find(
    (l): l is { locationName: string; weatherElement: unknown[] } => !!l && typeof l === "object" && (l as { locationName?: unknown }).locationName === county,
  );
  if (!location || !Array.isArray(location.weatherElement)) return null;
  const first = (name: string): string => {
    const el = location.weatherElement.find(e => !!e && typeof e === "object" && (e as { elementName?: unknown }).elementName === name) as { time?: Array<{ parameter?: { parameterName?: unknown } }> } | undefined;
    const v = el?.time?.[0]?.parameter?.parameterName;
    return typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
  };
  const text = first("Wx");
  const maxC = Number(first("MaxT"));
  const minC = Number(first("MinT"));
  const pop = Number(first("PoP"));
  if (!text || !Number.isFinite(maxC) || !Number.isFinite(minC)) return null;
  return { text, maxC: Math.round(maxC), minC: Math.round(minC), rainChance: Number.isFinite(pop) ? Math.round(pop) : 0 };
}

async function fetchCwaForecast(county: string, authCode: string): Promise<CwaForecast | null> {
  try {
    const data = await fetchJson(
      `https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-C0032-001?Authorization=${encodeURIComponent(authCode)}&locationName=${encodeURIComponent(county)}&sort=time`,
    );
    return parseCwaForecast(data, county);
  } catch {
    return null;
  }
}

/** Open-Meteo 逐小時（unixtime 秒）→ 從這個小時起 24 小時的 [ms, %]。 */
export function parseRainHourly(hourly: Record<string, unknown[]> | undefined, now: number): Array<[number, number]> {
  const times = hourly?.time;
  const probs = hourly?.precipitation_probability;
  if (!Array.isArray(times) || !Array.isArray(probs)) return [];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    const p = probs[i];
    if (typeof t !== "number" || typeof p !== "number" || !Number.isFinite(p)) continue;
    const ms = t * 1000;
    if (ms <= now - 60 * 60 * 1000 || ms > now + 24 * 60 * 60 * 1000) continue;
    out.push([ms, Math.round(p)]);
  }
  return out;
}

async function fetchCity(city: string): Promise<WeatherEntry> {
  const geo = await geocode(city);
  const data = (await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code` +
      `&hourly=precipitation_probability` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2&timeformat=unixtime`,
  )) as { current?: Record<string, unknown>; daily?: Record<string, unknown[]>; hourly?: Record<string, unknown[]>; timezone?: string };
  const cur = data?.current;
  if (!cur) throw new Error("bad_data");
  const now = Date.now();
  const rainHourly = parseRainHourly(data.hourly, now);
  const ahead = maxRainInWindow(rainHourly, now);
  const authCode = loadRealWorldSettings().cwaAuthCode?.trim();
  const county = authCode && (geo.countryCode === "TW" || !geo.countryCode) ? cwaCountyFor(geo.admin1, geo.name, city) : "";
  const cwa = county && authCode ? await fetchCwaForecast(county, authCode) : null;
  return {
    city,
    resolvedName: geo.name,
    fetchedAt: Date.now(),
    tempC: Math.round(num(cur.temperature_2m)),
    feelsC: Math.round(num(cur.apparent_temperature)),
    humidity: Math.round(num(cur.relative_humidity_2m)),
    text: weatherCodeText(num(cur.weather_code)),
    maxC: Math.round(num(data.daily?.temperature_2m_max?.[0])),
    minC: Math.round(num(data.daily?.temperature_2m_min?.[0])),
    rainChance: ahead ?? Math.round(num(data.daily?.precipitation_probability_max?.[0])),
    ...(rainHourly.length ? { rainHourly } : {}),
    timezone: typeof data.timezone === "string" ? data.timezone : geo.timezone || undefined,
    ...(cwa ? { text: cwa.text, maxC: cwa.maxC, minC: cwa.minC, rainChance: cwa.rainChance, source: "cwa" as const } : {}),
  };
}

/** 給「天氣查詢」工具用：任何城市，30 分鐘內查過就用快取，否則現查並存起來。 */
export async function lookupWeather(city: string): Promise<WeatherEntry> {
  const old = readWeatherCache(city);
  if (old && Date.now() - old.fetchedAt < TTL_MS) return old;
  const entry = await fetchCity(city);
  saveWeather(city, entry);
  return entry;
}

let inflight: Promise<WeatherRefreshResult> | null = null;

export type WeatherRefreshResult = { updated: number; failed: number; skipped: number };

/** 取得要查天氣的城市（我 + 各角色，去重）。 */
export function collectWeatherCities(): string[] {
  const s = loadRealWorldSettings();
  const seen = new Map<string, string>();
  const add = (c: string) => {
    const t = c.trim();
    if (t && !seen.has(cityKey(t))) seen.set(cityKey(t), t);
  };
  add(locatedWeatherCity(s) || s.user.city);
  for (const c of Object.values(s.characters)) {
    if (c.worldView !== "ai_self") add(c.city);
  }
  return [...seen.values()];
}

export function refreshRealWorldWeather(opts?: { force?: boolean }): Promise<WeatherRefreshResult> {
  if (inflight) return inflight;
  inflight = (async () => {
    const result: WeatherRefreshResult = { updated: 0, failed: 0, skipped: 0 };
    try {
      const settings = loadRealWorldSettings();
      if (!settings.weatherEnabled && !settings.holidaysEnabled) return result;
      const cities = collectWeatherCities();
      const now = Date.now();
      if (!settings.weatherEnabled) {
        // 只開節假日：只需要知道城市在哪個國家，查一次地點就夠，不抓天氣。
        for (const city of cities) {
          if (readGeoCache(city)) { result.skipped++; continue; }
          try { await geocode(city); result.updated++; } catch { result.failed++; }
        }
        return result;
      }
      for (const city of cities) {
        const old = readWeatherCache(city);
        if (!opts?.force && old && now - old.fetchedAt < TTL_MS) {
          result.skipped++;
          continue;
        }
        try {
          saveWeather(city, await fetchCity(city));
          result.updated++;
        } catch {
          result.failed++;
        }
      }
    } catch {
      /* 吞掉 */
    }
    return result;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}
