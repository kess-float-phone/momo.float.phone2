// 現實世界：定位開著時角色只知道她選的那幾項；平常城市看隱藏地點；三個天氣來源（假定位、假網路）
process.env.TZ = "Asia/Taipei";
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { defaultRealWorldSettings, loadRealWorldSettings, LOCATION_SHARE_ALL, LOCATION_SHARE_WEATHER, normalizeRealWorldSettings, saveRealWorldSettings, weatherSourceOf, type LocationShare, type PrivacyZone, type RealWorldSettings } from "../../lib/real-world/types";
import { awayFromHome, buildUserLocationLine, fillZoneCities, locatedWeatherCity, resetLocationStateForTests, type LocationResult } from "../../lib/real-world/location";
import { buildRealWorldGroupBlock, buildRealWorldPromptParts } from "../../lib/real-world/prompt";
import { parseWttr, readWeatherCache, refreshRealWorldWeather, testWeatherSource, usedWeatherSource } from "../../lib/real-world/weather";
import { myWeather } from "../../components/real-world/weather-page";
import { kvRemove, kvSet } from "../../lib/kv-db";

const STUDIO: PrivacyZone = { id: "z1", name: "工作室", lat: 25.03396, lng: 121.56447, radiusM: 500, city: "臺北市", country: "臺灣" };
const HOME: PrivacyZone = { id: "z2", name: "老家", lat: 24, lng: 121.6, radiusM: 500, city: "花蓮縣", country: "臺灣" };
const at = (city: string, country = "臺灣", district = ""): LocationResult => ({ kind: "place", city, country, district, at: Date.now() });
const inStudio: LocationResult = { kind: "zone", zoneName: "工作室", maybe: false, at: Date.now() };
const make = (share: Partial<LocationShare> | undefined, over: Partial<RealWorldSettings["location"]> = {}, user = {}): RealWorldSettings => {
  const s = defaultRealWorldSettings();
  s.weatherEnabled = true; s.user = { ...s.user, ...user };
  s.location = { ...s.location, enabled: true, zones: [STUDIO, HOME], ...(share ? { share: { outings: false, trips: false, where: false, weather: false, ...share } } : {}), ...over };
  return s;
};
const only = (key: keyof LocationShare) => ({ [key]: true });
const wx = (city: string) => ({ city, resolvedName: city, fetchedAt: Date.now(), tempC: 18, feelsC: 17, humidity: 60, text: "多雲", maxC: 21, minC: 15, rainChance: 10 });
const prompt = (s: RealWorldSettings, location: LocationResult | null) => { saveRealWorldSettings(s); return buildRealWorldPromptParts({ characterId: "c1", characterName: "阿澈", userName: "小滿", includeLocation: true, location, timeAware: false }).live.join("\n"); };
const left = (hours: number) => localStorage.setItem("float-location-presence-v1", JSON.stringify({ zone: "", since: Date.now() - hours * 3_600_000, seen: Date.now(), from: "工作室", fromSeen: Date.now() - hours * 3_600_000 - 60_000 }));

let sent: string[] = [];
let answer: (url: string) => unknown = () => { throw new Error("offline"); };
(globalThis as { fetch: unknown }).fetch = async (url: string) => { sent.push(String(url)); const data = answer(String(url)); return { ok: data !== null, json: async () => data }; };
beforeEach(() => {
  localStorage.clear(); resetLocationStateForTests(); sent = []; answer = () => { throw new Error("offline"); };
  kvRemove("float_real_world_geocode_cache_v2");
  kvSet("float_real_world_weather_cache_v1", JSON.stringify(Object.fromEntries(["臺北市", "花蓮縣", "臺中市", "大阪市"].map(city => [city, wx(city)]))));
});

test("只開天氣：每個地方都只有天氣，不露出城市、隱藏地點、出門、外地", () => {
  for (const where of [inStudio, at("臺中市"), at("大阪市", "日本")]) {
    left(1);
    const text = prompt(make(only("weather"), {}, { city: "臺北市" }), where);
    assert.match(text, /小滿那邊的天氣：多雲 18°C/);
    assert.doesNotMatch(text, /臺北|臺中|大阪|日本|工作室|家附近|外地|國外|定位|所在地|離開/, JSON.stringify(where));
  }
  saveRealWorldSettings({ ...make(only("weather"), {}, { city: "臺北市" }), characters: { c1: { ...normalizeRealWorldSettings({ characters: { c1: { city: "東京" } } }).characters.c1 } } });
  assert.doesNotMatch(buildRealWorldGroupBlock([{ id: "c1", name: "阿澈" }], "小滿"), /臺北/, "群聊也不露出");
});

test("四個開關各管各的，關掉的不從別句帶出來", () => {
  left(1);
  const go = (share: Partial<LocationShare>, r: LocationResult) => prompt(make(share), r);
  assert.match(go(only("outings"), at("臺中市")), /離開工作室附近/); assert.doesNotMatch(go(only("outings"), at("臺中市")), /臺中|外地|多雲/);
  assert.match(go(only("trips"), at("臺中市")), /不在平常住的城市（在外地）/); assert.doesNotMatch(go(only("trips"), at("臺中市")), /臺中|工作室|多雲/);
  assert.match(go(only("trips"), at("大阪市", "日本")), /正在國外/); assert.doesNotMatch(go(only("trips"), at("大阪市", "日本")), /大阪|日本/);
  assert.match(go(only("where"), at("臺中市")), /在臺中市一帶/); assert.doesNotMatch(go(only("where"), at("臺中市")), /外地|離開|多雲/);
  assert.equal(go({}, at("臺中市")), "");
  assert.match(go(LOCATION_SHARE_ALL, at("大阪市", "日本")), /在日本的大阪市一帶，正在國外/);
});

test("平常的城市看隱藏地點：兩個地點之間來回不算出遠門；沒填城市也分得出外地和國外；都沒有就不判斷", () => {
  const s = make(LOCATION_SHARE_ALL);
  assert.deepEqual(awayFromHome(s, at("花蓮縣")), { away: false, abroad: false });
  assert.deepEqual(awayFromHome(s, at("臺中市")), { away: true, abroad: false });
  assert.deepEqual(awayFromHome(s, at("大阪市", "日本")), { away: true, abroad: true });
  assert.deepEqual(awayFromHome(make(LOCATION_SHARE_ALL, { zones: [] }), at("臺中市")), { away: false, abroad: false });
  assert.deepEqual(awayFromHome(make(LOCATION_SHARE_ALL, { zones: [] }, { city: "台中" }), at("臺中市")), { away: false, abroad: false });
});

test("在隱藏地點：天氣用那裡的城市，只說在附近；虛擬地名在平常城市照用，去外地就讓他知道", () => {
  assert.equal(locatedWeatherCity(make(LOCATION_SHARE_ALL), inStudio), "臺北市");
  const zone = prompt(make(LOCATION_SHARE_ALL), inStudio);
  assert.match(zone, /在工作室附近/); assert.match(zone, /小滿那邊的天氣：多雲/); assert.doesNotMatch(zone, /臺北/);
  const usual = prompt(make(LOCATION_SHARE_ALL, {}, { virtualName: "花圃區" }), at("花蓮縣"));
  assert.match(usual, /花圃區/); assert.doesNotMatch(usual, /花蓮/);
  const trip = prompt(make(LOCATION_SHARE_ALL, {}, { virtualName: "花圃區" }), at("大阪市", "日本"));
  assert.match(trip, /大阪市/); assert.match(trip, /正在國外/); assert.doesNotMatch(trip, /花圃區/);
});

test("出門超過 2 小時：還知道在外面，不報多久；沒有這一輪的定位就不說", () => {
  const s = make(LOCATION_SHARE_ALL);
  left(3); const line = buildUserLocationLine(s, "c1", "小滿", at("花蓮縣"));
  assert.match(line, /還在外面，沒有回工作室/); assert.doesNotMatch(line, /小時|分鐘/);
  left(24 * 20); assert.equal(buildUserLocationLine(s, "c1", "小滿", null), "");
  assert.equal(buildUserLocationLine(s, "c1", "小滿", inStudio), "小滿現在的定位：在工作室附近（只是參考，以小滿說的為準）", "太久沒開、現在在工作室：不說還在外面");
});

test("舊的隱藏地點補查城市：只送粗到約 1 公里的座標；失敗晚點再試；補上後不改其他設定", async () => {
  const old = { ...STUDIO, city: undefined, country: undefined };
  saveRealWorldSettings(make(LOCATION_SHARE_ALL, { zones: [old] }));
  await fillZoneCities(); await fillZoneCities();
  assert.equal(sent.length, 1, "剛失敗過不一直重打");
  assert.match(sent[0], /latitude=25\.03&longitude=121\.56&/); assert.doesNotMatch(sent[0], /25\.033|121\.564/);
  answer = () => ({ city: "臺北市", countryName: "臺灣" });
  await fillZoneCities(Date.now() + 31 * 60_000);
  const [zone] = loadRealWorldSettings().location.zones;
  assert.equal(zone.city, "臺北市"); assert.equal(zone.country, "臺灣"); assert.equal(zone.lat, 25.03396);
  await fillZoneCities(Date.now() + 90 * 60_000); assert.equal(sent.length, 2, "查到就不再查");
});

test("舊設定：開著的四項都給、不用再選；關著的第一次打開才問；備份來回不變", () => {
  const old = normalizeRealWorldSettings({ location: { enabled: true, weatherFollow: false, zones: [] } });
  assert.deepEqual(old.location.share, { ...LOCATION_SHARE_ALL, weather: false });
  assert.equal(normalizeRealWorldSettings({ location: { enabled: false } }).location.share, undefined);
  const s = make(LOCATION_SHARE_WEATHER); s.weatherSource = "wttr";
  assert.deepEqual(normalizeRealWorldSettings(JSON.parse(JSON.stringify(s))).location, { ...s.location, weatherFollow: true });
  assert.equal(normalizeRealWorldSettings(JSON.parse(JSON.stringify(s))).weatherSource, "wttr");
});

const OM = { current: { temperature_2m: 25, apparent_temperature: 26, relative_humidity_2m: 70, weather_code: 2 }, daily: { temperature_2m_max: [28], temperature_2m_min: [22], precipitation_probability_max: [20] }, timezone: "Asia/Taipei" };
const GEO = (code: string, name: string) => ({ results: [{ latitude: 25, longitude: 121, name, admin1: name, country_code: code, population: 9, timezone: "Asia/Taipei" }] });
const WT = { current_condition: [{ temp_C: "-0", FeelsLikeC: "", humidity: "73", weatherCode: "116", "lang_zh-cn": [{ value: "局部多云" }] }], weather: [{ maxtempC: "8", mintempC: "-1", hourly: [{ chanceofrain: "2" }, { chanceofrain: "40" }] }] };
const CWA = (name: string) => ({ records: { location: [{ locationName: name, weatherElement: [["Wx", "陰短暫雨"], ["MaxT", "20"], ["MinT", "17"], ["PoP", "60"]].map(([elementName, v]) => ({ elementName, time: [{ parameter: { parameterName: v } }] })) }] } });
const serve = (o: { om?: boolean; wttr?: boolean; cwa?: boolean; code?: string; name?: string }) => { answer = url => /geocoding/.test(url) ? GEO(o.code ?? "TW", o.name ?? "臺北市") : /api\.open-meteo/.test(url) ? o.om ? OM : null : /wttr/.test(url) ? o.wttr ? WT : null : /cwa/.test(url) ? o.cwa ? CWA(o.name ?? "臺北市") : null : null; };
async function weather(over: Partial<RealWorldSettings>, city = "臺北市") { const s = defaultRealWorldSettings(); saveRealWorldSettings({ ...s, weatherEnabled: true, user: { ...s.user, city }, ...over }); await refreshRealWorldWeather({ force: true }); return readWeatherCache(city)!; }

test("天氣來源：舊資料照有沒有授權碼決定；免費的連不上換另一個；換來源時授權碼還在", async () => {
  assert.equal(weatherSourceOf({ cwaAuthCode: "CWA-x" }), "cwa"); assert.equal(weatherSourceOf({}), "openmeteo"); assert.equal(weatherSourceOf({ cwaAuthCode: "CWA-x", weatherSource: "wttr" }), "wttr");
  serve({ om: true, wttr: true });
  assert.equal(usedWeatherSource(await weather({})), "openmeteo"); assert.ok(!sent.some(url => /wttr/.test(url)));
  serve({ om: false, wttr: true }); assert.equal(usedWeatherSource(await weather({})), "wttr");
  serve({ om: true, wttr: false }); assert.equal(usedWeatherSource(await weather({ weatherSource: "wttr" })), "openmeteo");
  assert.equal(normalizeRealWorldSettings({ weatherSource: "wttr", cwaAuthCode: "CWA-x" }).cwaAuthCode, "CWA-x");
  assert.ok(!sent.some(url => /wttr.*(?:lat|lng|\d{2}\.\d)/.test(url)), "只送城市名");
});

test("氣象署：有碼用它；沒碼、碼錯、國外、不是台灣縣市都退全球天氣", async () => {
  const code = { weatherSource: "cwa" as const, cwaAuthCode: "CWA-x" };
  serve({ om: true, cwa: true }); const ok = await weather(code); assert.equal(usedWeatherSource(ok), "cwa"); assert.equal(ok.text, "陰短暫雨"); assert.equal(ok.tempC, 25);
  serve({ om: true, cwa: false }); assert.equal(usedWeatherSource(await weather(code)), "openmeteo");
  serve({ om: true, cwa: true }); assert.equal(usedWeatherSource(await weather({ weatherSource: "cwa" })), "openmeteo");
  sent = []; serve({ om: true, cwa: true, code: "JP", name: "大阪市" }); assert.equal(usedWeatherSource(await weather(code, "大阪市")), "openmeteo"); assert.ok(!sent.some(url => /cwa/.test(url)));
});

test("沒給的欄位留空不補數字，天氣文字一律繁體；測試鈕只問那一個", async () => {
  const w = parseWttr(WT, "大阪市", Date.now())!;
  assert.equal(w.text, "多雲"); assert.equal(Object.is(w.tempC, 0), true); assert.ok(Number.isNaN(w.feelsC)); assert.equal(w.rainChance, 40);
  serve({ om: false, wttr: true }); await weather({ weatherSource: "wttr" }, "大阪市");
  const s = loadRealWorldSettings(); const line = buildRealWorldPromptParts({ characterId: "c1", characterName: "阿澈", userName: "小滿", timeAware: false }).live.join("\n");
  assert.match(line, /多雲 0°C，今天 -1–8°C/); assert.doesNotMatch(line, /體感|NaN|null/); assert.match(myWeather(s).line, /多雲/);
  sent = []; assert.equal((await testWeatherSource("openmeteo", "臺北市")).ok, false); assert.ok(!sent.some(url => /wttr/.test(url)), "不偷換別的");
  assert.match((await testWeatherSource("cwa", "臺北市")).text, /還沒填授權碼/); assert.match((await testWeatherSource("cwa", "大阪", "CWA-x")).text, /不是台灣的縣市/);
  const bad = await testWeatherSource("cwa", "臺北市", "CWA-secret"); assert.equal(bad.ok, false); assert.doesNotMatch(bad.text, /secret/);
});

test("沒有天氣時寫原因和怎麼辦", () => {
  kvRemove("float_real_world_weather_cache_v1");
  assert.match(myWeather({ ...defaultRealWorldSettings(), weatherEnabled: true }).problem, /還沒填我住的城市/);
  assert.match(myWeather(make(LOCATION_SHARE_ALL, { zones: [] })).problem, /還沒定位/);
  assert.match(myWeather(make(only("where"), { zones: [] })).problem, /「那邊的天氣」關著/);
  assert.match(myWeather(make(LOCATION_SHARE_ALL, {}, { city: "臺北市" })).problem, /還沒查到「臺北市」/);
});
