import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { maxRainInWindow, parseRainHourly, rainChanceAhead, type WeatherEntry } from "../../lib/real-world/weather";

const H = 60 * 60 * 1000;
// 2026-12-23 台南實際資料：清晨 05 點 76%，下午只有 1x–2x%。
const dayStart = Date.UTC(2026, 11, 22, 16); // 台北 12/23 00:00
const probs = [9, 23, 37, 53, 70, 76, 63, 40, 24, 24, 31, 35, 32, 25, 20, 17, 14, 12, 11, 10, 10, 11, 11, 12];
const hourly = { time: probs.map((_, i) => (dayStart + i * H) / 1000), precipitation_probability: probs };

const base = (over: Partial<WeatherEntry>): WeatherEntry => ({
  city: "台南", resolvedName: "臺南", fetchedAt: 0, tempC: 24, feelsC: 24, humidity: 70, text: "大致晴朗",
  maxC: 27, minC: 18, rainChance: 76, ...over,
});

test("下午 13:23 不再報整天最大值 76%，只看接下來 6 小時", () => {
  const now = dayStart + 13 * H + 23 * 60 * 1000;
  const rainHourly = parseRainHourly(hourly, now);
  assert.equal(rainHourly[0][0], dayStart + 13 * H, "含正在進行的 13 點");
  assert.equal(maxRainInWindow(rainHourly, now), 25);
  const r = rainChanceAhead(base({ rainHourly }), now);
  assert.deepEqual(r, { pct: 25, label: "接下來 6 小時" });
});

test("清晨要下雨時照樣報高", () => {
  const now = dayStart + 2 * H + 10 * 60 * 1000;
  const rainHourly = parseRainHourly(hourly, now);
  assert.equal(rainChanceAhead(base({ rainHourly }), now).pct, 76);
});

test("時間不受快取影響：抓取後過 3 小時，視窗跟著現在走", () => {
  const fetched = dayStart + 4 * H;
  const rainHourly = parseRainHourly(hourly, fetched);
  assert.equal(rainChanceAhead(base({ rainHourly }), dayStart + 13 * H).pct, 25);
});

test("舊快取（沒有逐小時）標成今天最高；氣象署照用它的時段", () => {
  assert.deepEqual(rainChanceAhead(base({})), { pct: 76, label: "今天最高" });
  assert.deepEqual(rainChanceAhead(base({ source: "cwa", rainChance: 10 })), { pct: 10, label: "這 12 小時" });
});
