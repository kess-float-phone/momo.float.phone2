import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import type { LocationResult } from "../../lib/real-world/location";
import { defaultRealWorldSettings, type RealWorldSettings } from "../../lib/real-world/types";
import type { WeatherEntry } from "../../lib/real-world/weather";
import { buildWeatherWidgetView, weatherIconKind } from "../../lib/real-world/weather-widget";

const H = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 25, 4); // 台北 12/25（五）12:00

const entry = (over: Partial<WeatherEntry> = {}): WeatherEntry => ({
  city: "台南", resolvedName: "臺南", fetchedAt: NOW - 10 * 60 * 1000, tempC: 24, feelsC: 25, humidity: 70, text: "晴",
  maxC: 27, minC: 18, rainChance: 20, timezone: "Asia/Taipei", ...over,
});

function run(opts: { user?: Partial<RealWorldSettings["user"]>; on?: boolean; loc?: Partial<RealWorldSettings["location"]>; location?: LocationResult | null; cache?: Record<string, WeatherEntry>; now?: number; tz?: string } = {}) {
  const s = defaultRealWorldSettings();
  s.weatherEnabled = opts.on ?? true;
  Object.assign(s.user, { city: "台南", timeZone: "Asia/Taipei" }, opts.user);
  Object.assign(s.location, opts.loc);
  const asked: string[] = [];
  const view = buildWeatherWidgetView({
    settings: s, location: opts.location ?? null, now: opts.now ?? NOW, fallbackTimeZone: opts.tz,
    readWeather: c => { asked.push(c); return (opts.cache ?? { 台南: entry() })[c] ?? null; },
  });
  return { view, asked };
}

test("有資料：顯示快取裡的數字、真的今天與更新時間", () => {
  const { view } = run();
  assert.deepEqual(view, {
    status: "ready", weekday: "星期五", date: "12月25日", place: "台南", stale: false, tempC: 24, text: "晴", icon: "sun",
    humidity: 70, rainPct: 20, maxC: 27, minC: 18, updated: "11:50 更新",
  });
});

test("超過 3 小時標成舊資料；超過一天不給任何天氣數字", () => {
  const old = run({ cache: { 台南: entry({ fetchedAt: NOW - 4 * H }) } }).view;
  assert.ok(old.status === "ready" && old.stale && old.rainPct === null);
  assert.equal(old.status === "ready" && old.updated, "08:00 的舊資料");
  const gone = run({ cache: { 台南: entry({ fetchedAt: NOW - 25 * H }) } }).view;
  assert.ok(gone.status === "message" && gone.reason === "expired" && !("tempC" in gone));
  assert.match(gone.status === "message" ? gone.hint : "", /12月24日 11:00/);
  const future = run({ cache: { 台南: entry({ fetchedAt: NOW + H }) } }).view;
  assert.equal(future.status === "message" && future.reason, "expired", "資料時間在未來不可信");
});

test("沒設地點、沒開天氣、沒資料各有說明", () => {
  const reason = (v: ReturnType<typeof run>["view"]) => (v.status === "message" ? [v.reason, v.title] : v.status);
  assert.deepEqual(reason(run({ user: { city: "" } }).view), ["no-place", "還沒設定地點"]);
  assert.deepEqual(reason(run({ user: { city: "", virtualName: "花圃區" } }).view), ["no-place", "還沒填真實城市"]);
  assert.deepEqual(reason(run({ on: false }).view), ["off", "天氣還沒開啟"]);
  assert.deepEqual(reason(run({ cache: {} }).view), ["no-data", "還沒有天氣資料"]);
  assert.equal(reason(run({ cache: { 台南: entry({ tempC: NaN }) } }).view)[0], "no-data", "壞掉的快取不顯示");
});

test("虛擬地名優先，不露出真實城市", () => {
  const { view } = run({ user: { virtualName: "花圃區" }, loc: { enabled: true }, location: { kind: "place", city: "東京", district: "", country: "日本", at: NOW }, cache: { 東京: entry() } });
  assert.equal(view.place, "花圃區");
  assert.doesNotMatch(JSON.stringify(view), /東京|台南|臺南/);
});

test("跟著定位時讀定位到的城市；關掉跟隨就用填的", () => {
  const location: LocationResult = { kind: "place", city: "東京", district: "港區", country: "日本", at: NOW };
  assert.deepEqual(run({ loc: { enabled: true }, location }).asked, ["東京"]);
  assert.deepEqual(run({ loc: { enabled: true, weatherFollow: false }, location }).asked, ["台南"]);
  assert.deepEqual(run({ loc: { enabled: false }, location }).asked, ["台南"]);
});

test("在隱藏地點：只用填的城市，不出現隱藏地點，也看不出原因", () => {
  const location: LocationResult = { kind: "zone", zoneName: "公司", maybe: false, at: NOW };
  const a = run({ loc: { enabled: true }, location });
  assert.deepEqual(a.asked, ["台南"]);
  assert.doesNotMatch(JSON.stringify(a.view), /公司|附近/);
  const hidden = run({ user: { city: "" }, loc: { enabled: true }, location });
  const nothing = run({ user: { city: "" }, loc: { enabled: true }, location: null });
  assert.deepEqual(hidden.view, nothing.view);
  assert.deepEqual(hidden.asked, []);
});

test("跨日與時區：日期照使用者時區，昨天的高低溫不當成今天", () => {
  const now = Date.UTC(2026, 11, 25, 16, 30); // 台北 12/26 00:30
  const v = run({ now, cache: { 台南: entry({ fetchedAt: now - H }) } }).view;
  assert.ok(v.status === "ready");
  assert.deepEqual([v.weekday, v.date, v.maxC, v.minC, v.rainPct, v.tempC], ["星期六", "12月26日", null, null, null, 24]);
  assert.equal(v.updated, "12月25日 23:30 更新");
  assert.equal(run({ now, user: { timeZone: "America/New_York" } }).view.date, "12月25日");
  assert.equal(run({ now, user: { timeZone: "" }, tz: "America/New_York" }).view.weekday, "星期五");
});

test("圖示照天氣文字，晚上不畫太陽", () => {
  assert.equal(weatherIconKind("晴", true), "moon");
  assert.equal(weatherIconKind("晴時多雲", false), "partly");
  assert.equal(weatherIconKind("多雲短暫陣雨或雷雨", false), "thunder");
  assert.equal(weatherIconKind("雷雨夾冰雹", false), "thunder");
  assert.equal(weatherIconKind("天氣不明", false), "unknown");
});
