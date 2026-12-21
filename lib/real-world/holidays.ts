// lib/real-world/holidays.ts — 依各自所在地的當地日期判斷台灣節假日（目前只有台灣資料）。
import { getTaiwanHoliday } from "@/lib/taiwan-holidays";
import { normalizeTimeZone } from "@/lib/character-time";
import { readGeoCache } from "./weather";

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
  return !!geo && geo.countryCode === "TW";
}

/** 回傳當天節假日文字，非台灣或無節假日回傳 ""。 */
export function describeHolidayToday(city: string, timeZone: string | undefined, now: Date = new Date()): string {
  if (!city.trim() || !isTaiwanCity(city)) return "";
  const geo = readGeoCache(city);
  const iso = localDateIso(timeZone || geo?.timezone || undefined, now);
  if (!iso) return "";
  const h = getTaiwanHoliday(iso);
  if (!h) return "";
  if (h.isMakeup) return `${h.periodName}補假`;
  return h.isMain || h.name !== "連假" ? h.name : `${h.periodName}連假`;
}
