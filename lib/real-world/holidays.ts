// lib/real-world/holidays.ts — 依各自所在地的當地日期判斷台灣節假日（目前只有台灣資料）。
import { getTaiwanHoliday } from "@/lib/taiwan-holidays";
import { normalizeTimeZone } from "@/lib/character-time";
import { cwaCountyFor, readGeoCache, readWeatherCache } from "./weather";

export function localDateIso(timeZone: string | undefined, now: Date = new Date()): string {
  const tz = normalizeTimeZone(timeZone);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      ...(tz ? { timeZone: tz } : {}),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const get = (t: string) => parts.find(p => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return "";
  }
}

export function isTaiwanCity(city: string): boolean {
  const geo = readGeoCache(city);
  if (geo) return geo.countryCode === "TW";
  // 天氣只走 wttr.in 時沒有地點快取：看它回報的地區，再看是不是台灣縣市名；不為此多查地點
  const reported = readWeatherCache(city)?.taiwan;
  if (reported !== undefined) return reported;
  const name = city.trim().replace(/台/g, "臺"), county = cwaCountyFor(name);
  return !!county && (county === name || county.slice(0, -1) === name);
}

/** 回傳當天節假日文字，非台灣或無節假日回傳 ""。 */
export function describeHolidayToday(city: string, timeZone: string | undefined, now: Date = new Date()): string {
  if (!city.trim() || !isTaiwanCity(city)) return "";
  const geo = readGeoCache(city);
  const iso = localDateIso(timeZone || geo?.timezone || "Asia/Taipei", now);
  if (!iso) return "";
  const h = getTaiwanHoliday(iso);
  if (!h) return "";
  if (h.isMakeup) return `${h.periodName}補假`;
  return h.isMain || h.name !== "連假" ? h.name : `${h.periodName}連假`;
}
