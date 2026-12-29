// 現實世界・天氣：缺值、時效、跨日、換來源的節日、更新途中改設定（假網路、通用地名）
process.env.TZ = "Asia/Taipei";
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { kvRemove, kvSet } from "../../lib/kv-db";
import { defaultRealWorldSettings, saveRealWorldSettings, type RealWorldSettings } from "../../lib/real-world/types";
import { describeWeather, parseCwaForecast, parseWttr, rainChanceAhead, readGeoCache, readWeatherCache, refreshRealWorldWeather, testWeatherSource, type WeatherEntry } from "../../lib/real-world/weather";
import { describeHolidayToday, isTaiwanCity } from "../../lib/real-world/holidays";
import { myWeather } from "../../components/real-world/weather-page";

const CITY = "臺北市", CACHE = "float_real_world_weather_cache_v1", GEO = "float_real_world_geocode_cache_v2";
const HOUR = 3600_000;
const OM = { current: { temperature_2m: 0, weather_code: 2 } };
const WT = { current_condition: [{ temp_C: "25", weatherCode: "113" }], weather: [{ maxtempC: "31", mintempC: "15", hourly: [{ chanceofrain: "0" }] }] };
const place = { latitude: 1, longitude: 2, name: CITY, country_code: "TW", timezone: "Asia/Taipei" };
let sent: string[] = [];
let forecast: unknown = OM;
let hold: Promise<void> = Promise.resolve();
function setup(over: Partial<RealWorldSettings> = {}, city = CITY) {
  const s = defaultRealWorldSettings();
  saveRealWorldSettings({ ...s, weatherEnabled: true, user: { ...s.user, city }, ...over });
}
const entry = (over: Partial<WeatherEntry> = {}): WeatherEntry => ({ ...parseWttr(WT, CITY, Date.now())!, ...over });
const store = (w: WeatherEntry) => kvSet(CACHE, JSON.stringify({ [w.city]: w }));
const gate = () => { let open!: () => void; hold = new Promise<void>(r => { open = r; }); return open; };

beforeEach(() => {
  kvRemove(CACHE); kvRemove(GEO); setup(); sent = []; forecast = OM; hold = Promise.resolve();
  globalThis.fetch = async url => {
    sent.push(String(url));
    await hold;
    return Response.json(String(url).includes("geocoding") ? { results: [place] } : String(url).includes("wttr") ? WT : forecast);
  };
});

test("氣象署缺值、超界留空；真的 0 保留", () => {
  const parse = (MaxT: string, PoP: string) => parseCwaForecast({ records: { location: [{ locationName: CITY, weatherElement: Object.entries({ Wx: "陰", MaxT, MinT: "0", PoP }).map(([elementName, v]) => ({ elementName, time: [{ parameter: { parameterName: v } }] })) }] } }, CITY);
  assert.equal(parse(" ", "10"), null);
  for (const pop of ["", "--", "120", "-1"]) assert.ok(Number.isNaN(parse("20", pop)!.rainChance), pop);
  assert.deepEqual([parse("0", "0")!.maxC, parse("0", "0")!.rainChance], [0, 0]);
  assert.equal(rainChanceAhead(entry({ source: "cwa", rainChance: null as unknown as number })), null);
});

test("沒有現在氣溫：換另一個來源，測試鈕不說可以用；0 度照收", async () => {
  await refreshRealWorldWeather();
  assert.equal(readWeatherCache(CITY)?.tempC, 0);
  forecast = { current: {} };
  await refreshRealWorldWeather({ force: true });
  assert.equal(readWeatherCache(CITY)?.tempC, 25);
  const r = await testWeatherSource("openmeteo", CITY);
  assert.equal(r.ok, false);
  assert.match(r.text, /沒有天氣數字/);
});

test("跨日後不再寫昨天的高低溫和整天降雨", () => {
  const fetched = Date.parse("2027-01-01T23:59:00+08:00"), w = entry({ fetchedAt: fetched, rainChance: 68 });
  assert.match(describeWeather(w, fetched), /今天 15–31°C，今天最高降雨機率 68%/);
  assert.equal(describeWeather(w, fetched + 120_000), "晴 25°C");
});

test("逐時資料過期就不寫降雨；只有整天最高時不標成 6 小時", () => {
  const now = Date.now();
  assert.equal(rainChanceAhead(entry({ source: undefined, fetchedAt: now - 8 * HOUR, rainHourly: [[now - 8 * HOUR, 90]], rainChance: 90 }), now), null);
  assert.equal(rainChanceAhead(entry({ source: undefined, rainHourly: [[now + 12 * HOUR, 80]], rainChance: 80 }), now)?.label, "今天最高");
});

test("天氣頁照時效顯示", () => {
  const s = { ...defaultRealWorldSettings(), weatherEnabled: true };
  s.user = { ...s.user, city: CITY };
  store(entry()); assert.match(myWeather(s).line, /晴 25°C/); assert.doesNotMatch(myWeather(s).line, /舊資料/);
  store(entry({ fetchedAt: Date.now() - 5 * HOUR })); assert.match(myWeather(s).line, /舊資料/);
  for (const age of [25 * HOUR, -24 * HOUR]) {
    store(entry({ fetchedAt: Date.now() - age }));
    assert.equal(myWeather(s).line, ""); assert.match(myWeather(s).problem, /太舊/);
  }
});

test("資料時間在未來會重抓", async () => {
  store(entry({ fetchedAt: Date.now() + 24 * HOUR }));
  assert.equal((await refreshRealWorldWeather()).updated, 1);
});

test("只用 wttr 也認得台灣節日，不多查地點", async () => {
  setup({ weatherSource: "wttr", holidaysEnabled: true });
  await refreshRealWorldWeather();
  assert.ok(!sent.some(url => url.includes("geocoding")));
  assert.match(describeHolidayToday(CITY, undefined, new Date("2027-01-01T03:00Z")), /元旦/);
  assert.equal(isTaiwanCity("東京"), false);
  kvSet(CACHE, JSON.stringify({ 板橋: parseWttr({ ...WT, nearest_area: [{ country: [{ value: "Taiwan" }] }] }, "板橋", Date.now()) }));
  assert.equal(isTaiwanCity("板橋"), true);
  kvSet(GEO, JSON.stringify({ [CITY]: { countryCode: "JP" } }));
  assert.equal(isTaiwanCity(CITY), false, "有地點快取就以它為準");
});

test("測試來源不寫地點快取", async () => {
  await testWeatherSource("openmeteo", CITY);
  assert.equal(readGeoCache(CITY), null);
});

test("更新途中改城市再按更新：補查新城市，查過的不重查", async () => {
  setup({ weatherSource: "wttr" });
  const open = gate();
  const first = refreshRealWorldWeather();
  const s = defaultRealWorldSettings();
  saveRealWorldSettings({ ...s, weatherEnabled: true, weatherSource: "wttr", user: { ...s.user, city: "基隆市" }, characters: {} });
  const next = refreshRealWorldWeather({ force: true });
  open(); await Promise.all([first, next]);
  assert.ok(readWeatherCache("基隆市"));
  assert.equal(sent.length, 2);
  sent = [];
  await Promise.all([refreshRealWorldWeather({ force: true }), refreshRealWorldWeather({ force: true })]);
  assert.equal(sent.length, 1);
});

test("更新途中關掉天氣：不查下一個城市，也不換來源", async () => {
  const characters = { a: { city: "高雄市" } } as unknown as RealWorldSettings["characters"];
  setup({ weatherSource: "wttr", characters });
  const open = gate();
  const running = refreshRealWorldWeather();
  setup({ weatherEnabled: false, characters });
  open(); await running;
  assert.equal(sent.length, 1);
  setup({ characters }); sent = [];
  const open2 = gate();
  globalThis.fetch = async url => { sent.push(String(url)); await hold; throw new Error("offline"); };
  const failing = refreshRealWorldWeather({ force: true });
  setup({ weatherEnabled: false, characters });
  open2(); await failing;
  assert.ok(!sent.some(url => url.includes("wttr")));
});
