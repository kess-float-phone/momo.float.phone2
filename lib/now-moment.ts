// lib/now-moment.ts — 此刻：他現在在做什麼。只讀日程與天氣快取，一次性短句、快取 60 分鐘；
// 不寫進聊天、不寫進記憶、不注入提示詞。
import { kvGet, kvSet } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { getCurrentCalendarScheduleForPrompt } from "./calendar-storage";
import { formatZonedChineseDateTime, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadRealWorldSettings } from "./real-world/types";
import { readWeatherCache } from "./real-world/weather";

export const NOW_CACHE_KEY = "float_now_cache_v1";
export const NOW_CACHE_TTL_MS = 60 * 60 * 1000;
export const NOW_LINE_MAX = 60;

export type NowEntry = {
  line: string;
  /** 有日程時，當下的日程原文 */
  schedule: string;
  fetchedAt: number;
};

export type NowResult = {
  /** 要顯示的句子；沒有任何可顯示內容時為空字串 */
  line: string;
  /** 他那邊的時間，例如 2026年12月22日14:05 */
  timeLabel: string;
  source: "llm" | "cache" | "schedule" | "none";
};

/** 本體角色沒有虛構生活；沒綁私聊 API 也無法生成，兩者都不顯示入口。 */
export function canShowNow(characterId: string): boolean {
  if (!characterId || isAiSelfCharacter(characterId)) return false;
  if (!loadCharacters().some(c => c.id === characterId)) return false;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  return !!(slot.apiConfigId && loadApiConfigs().some(c => c.id === slot.apiConfigId));
}

function readCache(): Record<string, NowEntry> {
  try {
    const raw = kvGet(NOW_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, NowEntry>) : {};
  } catch {
    return {};
  }
}

export function readNowCache(characterId: string, now = Date.now()): NowEntry | null {
  const entry = readCache()[characterId];
  if (!entry || typeof entry.line !== "string" || !entry.line) return null;
  return now - entry.fetchedAt < NOW_CACHE_TTL_MS ? entry : null;
}

function writeNowCache(characterId: string, entry: NowEntry): void {
  const map = readCache();
  map[characterId] = entry;
  kvSet(NOW_CACHE_KEY, JSON.stringify(map));
}

function timeZoneOf(characterId: string): string {
  const character = loadCharacters().find(c => c.id === characterId);
  return normalizeTimeZone(character?.timeZone) ?? getSystemTimeZone();
}

function weatherLine(characterId: string): string {
  try {
    const s = loadRealWorldSettings();
    if (!s.weatherEnabled) return "";
    const city = s.characters[characterId]?.city;
    const w = city ? readWeatherCache(city) : null;
    return w ? `${w.text}，${Math.round(w.tempC)}°C` : "";
  } catch {
    return "";
  }
}

export async function getNowMoment(characterId: string, force = false): Promise<NowResult> {
  const now = new Date();
  const timeLabel = formatZonedChineseDateTime(now, timeZoneOf(characterId));
  if (!canShowNow(characterId)) return { line: "", timeLabel, source: "none" };
  if (!force) {
    const cached = readNowCache(characterId, now.getTime());
    if (cached) return { line: cached.line, timeLabel, source: "cache" };
  }
  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  const scheduleRaw = getCurrentCalendarScheduleForPrompt("character", characterId, now);
  const schedule = scheduleRaw === "無" ? "" : scheduleRaw;
  if (!character || !apiConfig) return { line: schedule, timeLabel, source: schedule ? "schedule" : "none" };

  const weather = weatherLine(characterId);
  const system = [
    `你是「${character.name}」的旁白。`,
    character.persona ? `人設：\n${character.persona}` : "",
    character.personality ? `性格：\n${character.personality}` : "",
    `用第三人稱，描寫他此刻正在做什麼，一到兩句，不超過 ${NOW_LINE_MAX} 個字，繁體中文（台灣用語），生動有畫面。`,
    "只寫他自己的此刻，不要提到對話、不要引號、不要多餘說明。",
  ].filter(Boolean).join("\n");
  const user = [
    `他那邊現在是：${timeLabel}`,
    schedule ? `他此刻的日程：${schedule}` : "（他此刻沒有排定的行程，請依人設與時間自然想像）",
    weather ? `他那邊的天氣：${weather}` : "",
  ].filter(Boolean).join("\n");

  try {
    const result = await simpleLLMCall(
      apiConfig,
      [{ role: "system", content: system }, { role: "user", content: user }],
      { temperature: 0.9, max_tokens: 200, label: character.name },
    );
    const text = result.content?.replace(/\r/g, "").replace(/\n+/g, " ").trim() ?? "";
    if (text) {
      const line = text.length > NOW_LINE_MAX ? `${text.slice(0, NOW_LINE_MAX - 1)}…` : text;
      writeNowCache(characterId, { line, schedule, fetchedAt: now.getTime() });
      return { line, timeLabel, source: "llm" };
    }
  } catch {
    /* 失敗就退回日程原文 */
  }
  return { line: schedule, timeLabel, source: schedule ? "schedule" : "none" };
}
