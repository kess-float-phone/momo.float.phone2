// lib/now-moment.ts — 此刻：他現在在做什麼。只讀日程與天氣快取，一次性短句、快取 60 分鐘；
// 不寫進聊天、不寫進記憶、不注入提示詞。生成時參考最近聊天、他的內心想法與作息，快取以最後一則訊息為準。
import { kvGet, kvSet } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";
import { buildInnerThoughtCarryLine } from "./chat-alive";
import { buildRoutineNowLines, loadCharRoutine, loadScheduleHints } from "./char-routine";
import { getCurrentCalendarScheduleForPrompt } from "./calendar-storage";
import { formatZonedChineseDateTime, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadRealWorldSettings } from "./real-world/types";
import { readWeatherCache } from "./real-world/weather";

export const NOW_CACHE_KEY = "float_now_cache_v1";
export const NOW_CACHE_TTL_MS = 60 * 60 * 1000;
export const NOW_LINE_MAX = 60;
/** 最後一則訊息在這個時間內，視為他正在跟使用者傳訊息 */
const TEXTING_WINDOW_MS = 10 * 60 * 1000;

export type NowEntry = {
  line: string;
  /** 有日程時，當下的日程原文 */
  schedule: string;
  fetchedAt: number;
  /** 生成當下最後一則訊息的 id；有新訊息就視為過期 */
  lastMsgId?: string;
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

export function readNowCache(characterId: string, now = Date.now(), lastMsgId = ""): NowEntry | null {
  const entry = readCache()[characterId];
  if (!entry || typeof entry.line !== "string" || !entry.line) return null;
  if ((entry.lastMsgId ?? "") !== lastMsgId) return null;
  return now - entry.fetchedAt < NOW_CACHE_TTL_MS ? entry : null;
}

/** 此角色私聊最近的可讀訊息（只取尾端，跳過系統／工具／撤回）。 */
function recentChat(characterId: string): { msgs: ChatMessage[]; lastId: string; lastAt: number } {
  try {
    const session = loadChatSessions().find(s => s.contactId === characterId && !s.isGroup);
    if (!session) return { msgs: [], lastId: "", lastAt: 0 };
    const all = loadChatMessages(session.id, 40).filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted && m.content?.trim());
    const msgs = all.slice(-10);
    const last = msgs[msgs.length - 1];
    return { msgs, lastId: last?.id ?? "", lastAt: last ? Date.parse(last.createdAt) || 0 : 0 };
  } catch {
    return { msgs: [], lastId: "", lastAt: 0 };
  }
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
  const chat = recentChat(characterId);
  if (!force) {
    const cached = readNowCache(characterId, now.getTime(), chat.lastId);
    if (cached) return { line: cached.line, timeLabel, source: "cache" };
  }
  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  const scheduleRaw = getCurrentCalendarScheduleForPrompt("character", characterId, now);
  const schedule = scheduleRaw === "無" ? "" : scheduleRaw;
  if (!character || !apiConfig) return { line: schedule, timeLabel, source: schedule ? "schedule" : "none" };

  const weather = weatherLine(characterId);
  const tz = timeZoneOf(characterId);
  const texting = chat.lastAt > 0 && now.getTime() - chat.lastAt < TEXTING_WINDOW_MS;
  let routineLines: string[] = [];
  try {
    const routine = loadCharRoutine(characterId);
    if (routine) routineLines = buildRoutineNowLines(routine, chat.msgs, now, tz, loadScheduleHints(characterId, now));
  } catch { /* 作息讀不到就略過 */ }
  const inner = buildInnerThoughtCarryLine(chat.msgs);
  const chatLines = chat.msgs.map(m => `${m.role === "user" ? "對方" : "他"}：${m.content.replace(/\s+/g, " ").trim().slice(0, 40)}`);
  const system = [
    `你是「${character.name}」的旁白。`,
    character.persona ? `人設：\n${character.persona}` : "",
    character.personality ? `性格：\n${character.personality}` : "",
    `用第三人稱，描寫他此刻正在做什麼，一到兩句，不超過 ${NOW_LINE_MAX} 個字，繁體中文（台灣用語），生動有畫面。`,
    "只寫他自己的此刻，不要引號、不要多餘說明。要和下面的最近聊天、他的心情、日程作息一致：不要寫出與當下情緒或情境矛盾的悠閒活動（例如剛吵架、深夜還沒睡時的狀態要合理）。",
    texting ? "他正在和對方傳訊息：寫他拿著手機、一邊回訊息的狀態與神情，帶出他此刻的心情。" : "",
  ].filter(Boolean).join("\n");
  const user = [
    `他那邊現在是：${timeLabel}`,
    schedule ? `他此刻的日程：${schedule}` : "（他此刻沒有排定的行程，請依人設與時間自然想像）",
    weather ? `他那邊的天氣：${weather}` : "",
    ...routineLines,
    inner,
    chatLines.length ? `最近的聊天（由舊到新）：\n${chatLines.join("\n")}` : "",
    chat.lastAt > 0 ? `最後一則訊息是 ${Math.max(0, Math.round((now.getTime() - chat.lastAt) / 60_000))} 分鐘前。` : "",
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
      writeNowCache(characterId, { line, schedule, fetchedAt: now.getTime(), lastMsgId: chat.lastId });
      return { line, timeLabel, source: "llm" };
    }
  } catch {
    /* 失敗就退回日程原文 */
  }
  return { line: schedule, timeLabel, source: schedule ? "schedule" : "none" };
}
