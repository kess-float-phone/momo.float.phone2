// lib/real-world/weather.ts — 天氣。回覆路徑只讀快取，背景才連網；只送城市名，不送座標。
// 三個來源她自己選：Open-Meteo、wttr.in（都免費免 Key，連不上自動換另一個）、中央氣象署。沒給的欄位留空，不補數字。
// 選氣象署而且是台灣的縣市、有授權碼時，天氣描述、高低溫、降雨機率改用氣象署
// 「一般天氣預報－今明 36 小時天氣預報」（F-C0032-001）；氣象署查不到、沒填或連不上就照用全球天氣。
import { kvGet, kvSet } from "@/lib/kv-db";
import { normalizeTimeZone } from "@/lib/character-time";
import { loadRealWorldSettings, weatherSourceOf, type WeatherSource } from "./types";
import { homeWeatherCity, locatedWeatherCity } from "./location";

const CACHE_KEY = "float_real_world_weather_cache_v1";
const GEO_KEY = "float_real_world_geocode_cache_v2"; // v2：名稱改繁體、國名由國碼轉台灣用語
/** 天氣快取有更新；桌面元件靠它重畫 */
export const WEATHER_UPDATED_EVENT = "float-weather-updated";
const TTL_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 8000;
/** 手機時間可能小幅調整；資料時間比現在晚更多就當作不可信 */
const CLOCK_SLACK_MS = 10 * 60 * 1000;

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
  /** 預報來源：cwa＝中央氣象署；wttr＝wttr.in；沒有＝Open-Meteo */
  source?: "cwa" | "wttr";
  /** wttr.in 回報的地區是不是台灣；沒回報就沒有 */
  taiwan?: boolean;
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

/** 抓到的那天跟現在是不是當地的同一天；高低溫和整天降雨只在同一天才算「今天」。 */
export function isWeatherToday(w: WeatherEntry, now = Date.now()): boolean {
  const timeZone = normalizeTimeZone(w.timezone) ?? normalizeTimeZone(readGeoCache(w.city)?.timezone);
  const day = new Intl.DateTimeFormat("en-CA", { ...(timeZone ? { timeZone } : {}), year: "numeric", month: "2-digit", day: "2-digit" });
  return !Number.isFinite(w.fetchedAt) || day.format(w.fetchedAt) === day.format(now);
}

/**
 * 給提示詞、工具與畫面用的降雨機率與時段說明。
 * 不用整天最大值：清晨下過的雨不該變成「下午降雨機率」。
 */
export function rainChanceAhead(w: WeatherEntry, now = Date.now()): { pct: number; label: string } | null {
  if (w.source === "cwa") return Number.isFinite(w.rainChance) ? { pct: w.rainChance, label: "這 12 小時" } : null;
  const ahead = maxRainInWindow(w.rainHourly, now);
  if (ahead !== null) return { pct: ahead, label: `接下來 ${RAIN_WINDOW_HOURS} 小時` };
  if (!Number.isFinite(w.rainChance)) return null;
  // 抓取當時算得出 6 小時內的值，存的就是那個時段的；時段過了、手上沒有新的就不寫
  if (maxRainInWindow(w.rainHourly, w.fetchedAt) !== null) return null;
  // 其他是整天最高；fetchedAt 是 0 代表不知道哪天抓的
  if (w.fetchedAt > 0 && !isWeatherToday(w, now)) return null;
  return { pct: w.rainChance, label: "今天最高" };
}

/** 沒給就是沒有（NaN），不當成 0 */
function given(v: unknown): number {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) + 0 : Number.NaN;
}

/** 一行寫完；沒有的就不寫 */
export function describeWeather(w: WeatherEntry, now = Date.now()): string {
  const ok = Number.isFinite, rain = rainChanceAhead(w, now), today = isWeatherToday(w, now);
  return [
    `${w.text || "天氣不明"}${ok(w.tempC) ? ` ${w.tempC}°C` : ""}`,
    ok(w.feelsC) ? `體感 ${w.feelsC}°C` : "",
    today && ok(w.minC) && ok(w.maxC) ? `今天 ${w.minC}–${w.maxC}°C` : "",
    rain ? `${rain.label}降雨機率 ${rain.pct}%` : "",
  ].filter(Boolean).join("，");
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

async function geocode(city: string, store = true): Promise<GeoEntry> {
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
  if (!store) return entry;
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
  const maxC = given(first("MaxT"));
  const minC = given(first("MinT"));
  const pop = given(first("PoP"));
  if (!text || !Number.isFinite(maxC) || !Number.isFinite(minC)) return null;
  return { text, maxC, minC, rainChance: pop >= 0 && pop <= 100 ? pop : Number.NaN };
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

async function fetchOpenMeteo(city: string, store = true): Promise<WeatherEntry> {
  const geo = await geocode(city, store);
  const data = (await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code` +
      `&hourly=precipitation_probability` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2&timeformat=unixtime`,
  )) as { current?: Record<string, unknown>; daily?: Record<string, unknown[]>; hourly?: Record<string, unknown[]>; timezone?: string };
  const cur = data?.current;
  // 連現在氣溫都沒有就算沒查到，讓另一個來源接手
  if (!cur || !Number.isFinite(given(cur.temperature_2m))) throw new Error("bad_data");
  const now = Date.now();
  const rainHourly = parseRainHourly(data.hourly, now);
  const ahead = maxRainInWindow(rainHourly, now);
  return {
    city,
    resolvedName: geo.name,
    fetchedAt: Date.now(),
    tempC: given(cur.temperature_2m),
    feelsC: given(cur.apparent_temperature),
    humidity: given(cur.relative_humidity_2m),
    text: weatherCodeText(given(cur.weather_code)),
    maxC: given(data.daily?.temperature_2m_max?.[0]),
    minC: given(data.daily?.temperature_2m_min?.[0]),
    rainChance: ahead ?? given(data.daily?.precipitation_probability_max?.[0]),
    ...(rainHourly.length ? { rainHourly } : {}),
    timezone: typeof data.timezone === "string" ? data.timezone : geo.timezone || undefined,
  };
}

/** wttr.in 的天氣代碼（World Weather Online）；認不得就寫天氣不明，不拿它給的簡體或英文 */
export function wttrCodeText(code: number): string {
  if (code === 113) return "晴";
  if (code === 116) return "多雲";
  if (code === 119 || code === 122) return "陰";
  if ([143, 248, 260].includes(code)) return "霧";
  if ([200, 386, 389].includes(code)) return "雷雨";
  if ([392, 395].includes(code)) return "雷雪";
  if ([176, 353, 356, 359].includes(code)) return "陣雨";
  if ([263, 266].includes(code)) return "毛毛雨";
  if ([185, 281, 284, 311, 314].includes(code)) return "凍雨";
  if ([293, 296, 299, 302, 305, 308].includes(code)) return "雨";
  if ([182, 317, 320, 362, 365].includes(code)) return "雨夾雪";
  if ([179, 368, 371].includes(code)) return "陣雪";
  if ([227, 230, 323, 326, 329, 332, 335, 338].includes(code)) return "雪";
  if ([350, 374, 377].includes(code)) return "冰粒";
  return "天氣不明";
}

/** 解析 wttr.in 的 j1。逐小時只給當地鐘點、沒給時區，換不出準確時刻，所以降雨只用整天最高 */
export function parseWttr(data: unknown, city: string, now: number): WeatherEntry | null {
  const root = data as { current_condition?: Array<Record<string, unknown>>; weather?: Array<Record<string, unknown>> } | null;
  const cur = root?.current_condition?.[0], today = root?.weather?.[0];
  if (!cur || !Number.isFinite(given(cur.temp_C))) return null;
  const area = (root as { nearest_area?: Array<{ country?: Array<{ value?: unknown }> }> }).nearest_area?.[0]?.country?.[0]?.value;
  const chances = (Array.isArray(today?.hourly) ? today.hourly as Array<Record<string, unknown>> : []).map(hour => given(hour.chanceofrain)).filter(Number.isFinite);
  return {
    city, resolvedName: city, fetchedAt: now,
    tempC: given(cur.temp_C), feelsC: given(cur.FeelsLikeC), humidity: given(cur.humidity), text: wttrCodeText(given(cur.weatherCode)),
    maxC: given(today?.maxtempC), minC: given(today?.mintempC), rainChance: chances.length ? Math.max(...chances) : Number.NaN,
    source: "wttr",
    ...(typeof area === "string" && area.trim() ? { taiwan: /^taiwan/i.test(area.trim()) } : {}),
  };
}

async function fetchWttr(city: string): Promise<WeatherEntry> {
  const entry = parseWttr(await fetchJson(`https://wttr.in/${encodeURIComponent(city.trim())}?format=j1`), city, Date.now());
  if (!entry) throw new Error("bad_data");
  return entry;
}

/** 兩個免費的：先用選的，連不上或查不到換另一個 */
async function fetchGlobal(city: string, first: "openmeteo" | "wttr"): Promise<WeatherEntry> {
  const [a, b] = first === "wttr" ? [fetchWttr, fetchOpenMeteo] : [fetchOpenMeteo, fetchWttr];
  try { return await a(city); } catch (error) {
    if (!loadRealWorldSettings().weatherEnabled) throw error; // 中途關掉天氣就不再換來源
    return b(city);
  }
}

async function fetchCity(city: string): Promise<WeatherEntry> {
  const settings = loadRealWorldSettings(), source = weatherSourceOf(settings);
  const base = await fetchGlobal(city, source === "wttr" ? "wttr" : "openmeteo");
  const authCode = settings.cwaAuthCode?.trim();
  if (source !== "cwa" || !authCode || !loadRealWorldSettings().weatherEnabled) return base;
  const geo = readGeoCache(city);
  const county = !geo?.countryCode || geo.countryCode === "TW" ? cwaCountyFor(geo?.admin1, geo?.name, city) : "";
  const cwa = county ? await fetchCwaForecast(county, authCode) : null;
  return cwa ? { ...base, text: cwa.text, maxC: cwa.maxC, minC: cwa.minC, rainChance: cwa.rainChance, source: "cwa" } : base;
}

export const weatherSourceName = (source: WeatherSource): string => source === "cwa" ? "中央氣象署" : source === "wttr" ? "wttr.in" : "Open-Meteo";
/** 這筆天氣實際是誰給的 */
export const usedWeatherSource = (w: WeatherEntry): WeatherSource => w.source ?? "openmeteo";

/** 設定頁的「測試」：只問那一個來源，不換別的，也不存。回傳一句白話 */
export async function testWeatherSource(source: WeatherSource, city: string, authCode = ""): Promise<{ ok: boolean; text: string }> {
  const place = city.trim();
  if (!place) return { ok: false, text: "還不知道要查哪個城市，先填城市或打開定位" };
  try {
    if (source === "cwa") {
      if (!authCode.trim()) return { ok: false, text: "還沒填授權碼" };
      const county = cwaCountyFor(place, readGeoCache(place)?.admin1);
      if (!county) return { ok: false, text: `「${place}」不是台灣的縣市，氣象署查不到` };
      const forecast = await fetchCwaForecast(county, authCode.trim());
      return forecast ? { ok: true, text: `可以用。${county}：${forecast.text}，今天 ${forecast.minC}–${forecast.maxC}°C` } : { ok: false, text: "沒有回應，確認授權碼有沒有貼完整，或晚點再試" };
    }
    const entry = source === "wttr" ? await fetchWttr(place) : await fetchOpenMeteo(place, false);
    return { ok: true, text: `可以用。${place}：${describeWeather(entry)}` };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    return { ok: false, text: reason === "not_found" ? `查不到「${place}」，加「市」或改英文再試` : reason === "bad_data" ? "有回應，但沒有天氣數字，晚點再試" : "現在連不上，晚點再試" };
  }
}

let inflight: Promise<WeatherRefreshResult> | null = null;
/** 更新途中又有人按更新：這一輪做完再照最新設定補查 */
let queuedForce = false;

export type WeatherRefreshResult = { updated: number; failed: number; skipped: number };

/** 取得要查天氣的城市（我 + 各角色，去重）。 */
export function collectWeatherCities(): string[] {
  const s = loadRealWorldSettings();
  const seen = new Map<string, string>();
  const add = (c: string) => {
    const t = c.trim();
    if (t && !seen.has(cityKey(t))) seen.set(cityKey(t), t);
  };
  add(locatedWeatherCity(s));
  // 沒帶定位的地方（群聊、其他 App）用的那個城市也要有
  add(homeWeatherCity(s));
  for (const c of Object.values(s.characters)) {
    if (c.worldView !== "ai_self") add(c.city);
  }
  return [...seen.values()];
}

export function refreshRealWorldWeather(opts?: { force?: boolean }): Promise<WeatherRefreshResult> {
  if (inflight) {
    if (opts?.force) queuedForce = true;
    return inflight;
  }
  inflight = (async () => {
    const result: WeatherRefreshResult = { updated: 0, failed: 0, skipped: 0 };
    // 這次已經問過的（城市＋來源＋授權碼），補查時不重問
    const asked = new Set<string>();
    try {
      let force = !!opts?.force;
      for (;;) {
        queuedForce = false;
        const settings = loadRealWorldSettings();
        if (!settings.weatherEnabled && !settings.holidaysEnabled) break;
        const cities = collectWeatherCities();
        const now = Date.now();
        if (!settings.weatherEnabled) {
          // 只開節假日：只需要知道城市在哪個國家，查一次地點就夠，不抓天氣。
          for (const city of cities) {
            if (!loadRealWorldSettings().holidaysEnabled) break;
            if (readGeoCache(city)) { result.skipped++; continue; }
            try { await geocode(city); result.updated++; } catch { result.failed++; }
          }
        } else {
          for (const city of cities) {
            // 前面的城市查到一半，設定可能改了：關掉就停，不再用到的城市不查
            const latest = loadRealWorldSettings();
            if (!latest.weatherEnabled) break;
            if (!collectWeatherCities().some(c => cityKey(c) === cityKey(city))) continue;
            const key = JSON.stringify([cityKey(city), weatherSourceOf(latest), latest.cwaAuthCode ?? ""]);
            if (asked.has(key)) continue;
            const old = readWeatherCache(city);
            const age = old ? now - old.fetchedAt : Number.NaN;
            if (!force && age < TTL_MS && age > -CLOCK_SLACK_MS) {
              result.skipped++;
              continue;
            }
            asked.add(key);
            try {
              saveWeather(city, await fetchCity(city));
              result.updated++;
            } catch {
              result.failed++;
            }
          }
        }
        if (!queuedForce) break;
        force = true;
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
