// lib/real-world/weather-widget.ts — 桌面天氣元件要顯示什麼。只讀設定與天氣快取，不連網、不定位。
import { getSystemTimeZone, normalizeTimeZone } from "@/lib/character-time";
import { homeWeatherCity, locatedWeatherCity, type LocationResult } from "./location";
import type { RealWorldSettings } from "./types";
import { rainChanceAhead, type WeatherEntry } from "./weather";

/** 跟提示詞一樣：超過 3 小時就不算「現在」，標成較舊 */
export const WIDGET_STALE_MS = 3 * 60 * 60 * 1000;
/** 超過一天就不再顯示數字 */
export const WIDGET_EXPIRED_MS = 24 * 60 * 60 * 1000;
/** 手機時間可能小幅調整；資料時間比現在晚更多就當作不可信 */
const CLOCK_SLACK_MS = 10 * 60 * 1000;

export type WeatherIconKind = "sun" | "moon" | "partly" | "partlyNight" | "cloud" | "fog" | "rain" | "thunder" | "snow" | "unknown";

type Base = { weekday: string; date: string; place: string };
export type WeatherWidgetView =
  | (Base & {
      status: "ready";
      stale: boolean;
      tempC: number;
      text: string;
      icon: WeatherIconKind;
      humidity: number | null;
      /** 只在資料還新、還是同一天時才有 */
      rainPct: number | null;
      maxC: number | null;
      minC: number | null;
      updated: string;
    })
  | (Base & { status: "message"; reason: "no-place" | "off" | "no-data" | "expired"; title: string; hint: string });

function dayKey(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function formatDay(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("zh-TW", { timeZone, month: "long", day: "numeric" }).format(at);
}

export function formatWhen(at: number, now: number, timeZone: string): string {
  const time = new Intl.DateTimeFormat("zh-TW", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return dayKey(at, timeZone) === dayKey(now, timeZone) ? time : `${formatDay(at, timeZone)} ${time}`;
}

export function weatherIconKind(text: string, night: boolean): WeatherIconKind {
  if (/雷/.test(text)) return "thunder";
  if (/雪/.test(text)) return "snow";
  if (/雨|冰雹/.test(text)) return "rain";
  if (/霧/.test(text)) return "fog";
  if (/陰/.test(text)) return "cloud";
  if (/多雲|大致/.test(text)) return night ? "partlyNight" : "partly";
  if (/晴/.test(text)) return night ? "moon" : "sun";
  return "unknown";
}

/** 今天的日期與星期，照使用者時區。 */
export function widgetToday(timeZone: string, now: number): { weekday: string; date: string } {
  return {
    weekday: new Intl.DateTimeFormat("zh-TW", { timeZone, weekday: "long" }).format(now),
    date: formatDay(now, timeZone),
  };
}

export function buildWeatherWidgetView(input: {
  settings: RealWorldSettings;
  location: LocationResult | null;
  readWeather: (city: string) => WeatherEntry | null;
  now: number;
  /** 沒在現實世界選時區時用的 */
  fallbackTimeZone?: string;
}): WeatherWidgetView {
  const { settings: s, now } = input;
  const timeZone = normalizeTimeZone(s.user.timeZone) ?? normalizeTimeZone(input.fallbackTimeZone) ?? getSystemTimeZone();
  // 跟背景更新查的是同一個城市；在隱藏地點用那裡的城市，不寫出隱藏地點的名字
  const city = (locatedWeatherCity(s, input.location) || homeWeatherCity(s)).trim();
  const virtualName = s.user.virtualName.trim();
  const base: Base = { ...widgetToday(timeZone, now), place: virtualName || city };
  const message = (reason: "no-place" | "off" | "no-data" | "expired", title: string, hint: string): WeatherWidgetView =>
    ({ ...base, status: "message", reason, title, hint });

  // 不說明是定位失敗還是在隱藏地點，免得從桌面看得出來
  if (!city) return message("no-place", virtualName ? "還沒填真實城市" : "還沒設定地點", "點這裡到現實世界設定");
  if (!s.weatherEnabled) return message("off", "天氣還沒開啟", "點這裡到現實世界開啟");
  const w = input.readWeather(city);
  if (!w || ![w.tempC, w.fetchedAt].every(Number.isFinite)) return message("no-data", "還沒有天氣資料", "連上網路後會自動更新");
  const age = now - w.fetchedAt;
  if (age > WIDGET_EXPIRED_MS || age < -CLOCK_SLACK_MS) {
    return message("expired", "天氣資料太舊了", `上次更新 ${formatWhen(w.fetchedAt, now, timeZone)}`);
  }

  const stale = age > WIDGET_STALE_MS;
  const weatherZone = normalizeTimeZone(w.timezone) ?? timeZone;
  // 高低溫是當地那一天的，跨日就不能當成今天
  const sameDay = dayKey(w.fetchedAt, weatherZone) === dayKey(now, weatherZone);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: weatherZone, hour: "2-digit", hourCycle: "h23" }).format(w.fetchedAt));
  const pick = (v: number, ok: boolean): number | null => (ok && Number.isFinite(v) ? v : null);
  return {
    ...base,
    status: "ready",
    stale,
    tempC: w.tempC,
    text: w.text || "天氣不明",
    icon: weatherIconKind(w.text || "", hour < 6 || hour >= 18),
    humidity: pick(w.humidity, true),
    rainPct: pick(rainChanceAhead(w, now)?.pct ?? Number.NaN, !stale && sameDay),
    maxC: pick(w.maxC, sameDay),
    minC: pick(w.minC, sameDay),
    updated: `${formatWhen(w.fetchedAt, now, timeZone)} ${stale ? "的舊資料" : "更新"}`,
  };
}

/** 元件庫預覽用；畫面上一定要標「示範」。 */
export function demoWeatherWidgetView(timeZone: string, now: number): WeatherWidgetView {
  return {
    ...widgetToday(timeZone, now), place: "你的城市", status: "ready", stale: false,
    tempC: 24, text: "多雲", icon: "partly", humidity: 65, rainPct: 10, maxC: 27, minC: 19, updated: "示範",
  };
}
