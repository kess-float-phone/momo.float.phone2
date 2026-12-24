// lib/now-moment.ts — 此刻：他現在在做什麼。一次性短句、快取 60 分鐘；不寫進聊天、不寫進記憶、不注入提示詞。
// 決定他在做什麼的順序（Amber 同意的做法）：
//   1. 最近幾分鐘有在私聊 → 他拿著手機在回你，情緒照他上一輪的內心；
//   2. 沒在聊 → 照日曆裡他這時段的日程和作息（睡覺、忙、上班就寫那個）；
//   3. 只有最後一次互動是線下／劇情、而且你們能見面時，才寫見面之後的樣子。
// 不引用或改寫他說過的話；寫完整一兩句，不硬切成半句。快取以最後一則訊息為準。
import { kvGet, kvSet } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions, type ChatMessage, type StateValue } from "./chat-storage";
import { buildInnerThoughtCarryLine } from "./chat-alive";
import { lastOfflineSceneAt, offlineNoMeeting } from "./chat-offline-bridge";
import { meetingInviteAllowed } from "./world-setting-priority";
import { buildRoutineNowLines, loadCharRoutine, loadScheduleHints, scheduleTimeZoneOf } from "./char-routine";
import { getReplyHold, getWakeStatusLine } from "./reply-hold";
import { describeScheduleNow, scheduleNowKey } from "./schedule-now";
import { formatZonedChineseDateTime, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadRealWorldSettings } from "./real-world/types";
import { readWeatherCache } from "./real-world/weather";
import { fillCardNames } from "./user-macro";

// v2：改寫規則後舊的句子（可能照抄台詞）不再沿用
export const NOW_CACHE_KEY = "float_now_cache_v2";
export const NOW_CACHE_TTL_MS = 60 * 60 * 1000;
export const NOW_LINE_MAX = 70;
/** 最後一次線下見面多久內，還算「剛見完面」 */
const AFTER_MEET_WINDOW_MS = 1 * 60 * 60 * 1000;

/**
 * 最後一次互動是剛結束的聊天線下（比最後一則訊息新、1 小時內、沒在傳訊息）時：
 * 能實際見面＝"meet"；不能見面（不能見面、本體、平行／架空沒另選見面方式、偶爾能見等）＝"together"，
 * 用中性的說法，不寫成真的見了面。其餘回 null。判斷和見面邀請卡同一套。
 */
export function resolveAfterOffline(input: { characterId: string; texting: boolean; offlineAt: number; lastAt: number; nowMs: number }): "meet" | "together" | null {
  const { characterId, texting, offlineAt, lastAt, nowMs } = input;
  if (texting || !(offlineAt > lastAt) || nowMs - offlineAt >= AFTER_MEET_WINDOW_MS) return null;
  return !offlineNoMeeting(characterId) && meetingInviteAllowed(characterId) ? "meet" : "together";
}

/** 剛結束線下時給旁白的那句。 */
export function afterOfflineModeLine(kind: "meet" | "together", minutesAgo: number): string {
  return kind === "meet"
    ? `他 ${minutesAgo} 分鐘前剛和對方實際見完面，寫他見面之後此刻在做什麼、什麼狀態。`
    : `他 ${minutesAgo} 分鐘前剛結束和對方一起的那段（不是真的見面），寫他之後此刻在做什麼、什麼狀態。`;
}
/** 最後一則訊息在這個時間內，視為他正在跟使用者傳訊息 */
const TEXTING_WINDOW_MS = 10 * 60 * 1000;

export type NowEntry = {
  line: string;
  /** 有日程時，當下的日程原文 */
  schedule: string;
  fetchedAt: number;
  /** 生成當下最後一則訊息的 id；有新訊息就視為過期 */
  lastMsgId?: string;
  /** 那則訊息當時的內容指紋（舊快取沒有這欄，照舊用） */
  lastText?: string;
  /** 生成當下日程走到哪裡；換到下一項或重排過就視為過期 */
  scheduleKey?: string;
  /** 一句心情描述（不是台詞） */
  mood?: string;
};

export type NowResult = {
  /** 要顯示的句子；沒有任何可顯示內容時為空字串 */
  line: string;
  /** 他那邊的時間，例如 2026年12月22日14:05 */
  timeLabel: string;
  source: "llm" | "cache" | "schedule" | "none";
  /** 一句心情描述；本體角色只有這一項 */
  mood?: string;
};

/** 沒綁私聊 API 無法生成，不顯示入口。本體角色沒有虛構生活：入口照樣有，但只看心情（isNowMoodOnly）。 */
export function canShowNow(characterId: string): boolean {
  if (!characterId) return false;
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

export function isNowMoodOnly(characterId: string): boolean {
  return isAiSelfCharacter(characterId);
}

export function readNowCache(characterId: string, now = Date.now(), lastMsgId = "", scheduleKey?: string, lastText?: string): NowEntry | null {
  const entry = readCache()[characterId];
  if (!entry || typeof entry.line !== "string" || (!entry.line && !entry.mood)) return null;
  if ((entry.lastMsgId ?? "") !== lastMsgId) return null;
  if (lastText !== undefined && entry.lastText !== undefined && entry.lastText !== lastText) return null;
  if (scheduleKey !== undefined && entry.scheduleKey !== scheduleKey) return null;
  return now - entry.fetchedAt < NOW_CACHE_TTL_MS ? entry : null;
}

/**
 * 他最近一次回覆帶的狀態值（內心獨白卡片上的好感度、佔有慾、焦慮值等，欄位名照狀態列設定）。
 * 此刻面板、此刻的心情、心情評估都讀這一份，不另開一套數值。沒有回 []。
 */
export function getLatestStateValues(characterId: string): StateValue[] {
  try {
    const session = loadChatSessions().find(s => s.contactId === characterId && !s.isGroup);
    if (!session) return [];
    const msgs = loadChatMessages(session.id, 40);
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (m.role === "assistant" && m.stateValues?.length) return m.stateValues;
    }
  } catch { /* 讀不到就當沒有 */ }
  return [];
}

export const formatStateValues = (values: StateValue[], sep = "、") => values.map(v => `${v.name} ${v.value}`).join(sep);

/** 最後一則內容的短指紋：同一則被改過字時，照舊內容寫的那句就不算數 */
export function textMark(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return `${text.length}:${hash.toString(36)}`;
}

/** 此角色私聊最近的可讀訊息（只取尾端，跳過系統／工具／撤回）。 */
function recentChat(characterId: string): { msgs: ChatMessage[]; lastId: string; lastText?: string; lastAt: number; sessionId: string } {
  try {
    const session = loadChatSessions().find(s => s.contactId === characterId && !s.isGroup);
    if (!session) return { msgs: [], lastId: "", lastAt: 0, sessionId: "" };
    const all = loadChatMessages(session.id, 40).filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted && m.content?.trim());
    const msgs = all.slice(-10);
    const last = msgs[msgs.length - 1];
    return { msgs, lastId: last?.id ?? "", lastText: last ? textMark(last.content) : "", lastAt: last ? Date.parse(last.createdAt) || 0 : 0, sessionId: session.id };
  } catch {
    return { msgs: [], lastId: "", lastAt: 0, sessionId: "" };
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

/** 太長時在上限內最後一個句號處斷；找不到句末就整句保留，不硬切成半句加「…」。 */
export function trimToSentence(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const cut = Math.max(head.lastIndexOf("。"), head.lastIndexOf("！"), head.lastIndexOf("？"));
  return cut > 0 ? head.slice(0, cut + 1) : text;
}

const unquote = (t: string) => t.trim().replace(/^[「『"]|[」』"]$/g, "").trim();

/** 拆「此刻：…／心情：…」兩行；模型沒照格式時整段當此刻。 */
export function splitNowOutput(raw: string): { line: string; mood?: string } {
  const text = raw.replace(/\r/g, "").trim();
  const moodMatch = text.match(/心情[:：]\s*([^\n]+)/);
  const mood = moodMatch ? unquote(moodMatch[1]).slice(0, 40) : undefined;
  const nowMatch = text.match(/此刻[:：]\s*([\s\S]*?)(?:\n\s*心情[:：]|$)/);
  const body = nowMatch ? nowMatch[1] : text.replace(/心情[:：][^\n]*/, "");
  return { line: unquote(body.replace(/\n+/g, " ")), mood: mood || undefined };
}

/** 本體角色：沒有虛構生活，只給一句心情。 */
async function generateMoodOnly(
  characterId: string,
  chat: { msgs: ChatMessage[]; lastId: string; lastText?: string },
  now: Date,
  timeLabel: string,
): Promise<NowResult> {
  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!character || !apiConfig) return { line: "", timeLabel, source: "none" };
  const inner = buildInnerThoughtCarryLine(chat.msgs);
  const stateNow = formatStateValues(getLatestStateValues(characterId));
  const recent = chat.msgs.slice(-6).map(m => `${m.role === "user" ? "對方" : "他"}：${m.content.replace(/\s+/g, " ").trim().slice(0, 40)}`);
  if (!inner && !stateNow && recent.length === 0) return { line: "", timeLabel, source: "none" };
  try {
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: `你在旁邊看著「${character.name}」。用一句 25 字內的話描述他現在的心情，第三人稱，繁體中文（台灣用語）。不要引用或改寫任何對話，不是台詞，不要寫他在哪或在做什麼。只輸出那一句。` },
      { role: "user", content: [inner ? `他現在的內心（只用來判斷心情）：${inner}` : "", stateNow ? `他現在的狀態值（0～100，只用來判斷心情）：${stateNow}` : "", recent.length ? `最近幾句（只用來判斷氣氛）：\n${recent.join("\n")}` : ""].filter(Boolean).join("\n") },
    ], { temperature: 0.8, max_tokens: 80, label: character.name });
    const mood = unquote((result.content ?? "").replace(/^心情[:：]/, "").split("\n")[0] ?? "").slice(0, 40);
    if (mood) {
      writeNowCache(characterId, { line: "", schedule: "", fetchedAt: now.getTime(), lastMsgId: chat.lastId, lastText: chat.lastText, mood });
      return { line: "", timeLabel, source: "llm", mood };
    }
  } catch { /* 失敗就不顯示 */ }
  return { line: "", timeLabel, source: "none" };
}

export async function getNowMoment(characterId: string, force = false): Promise<NowResult> {
  const now = new Date();
  const timeLabel = formatZonedChineseDateTime(now, timeZoneOf(characterId));
  if (!canShowNow(characterId)) return { line: "", timeLabel, source: "none" };
  const chat = recentChat(characterId);
  const moodOnly = isNowMoodOnly(characterId);
  const scheduleKey = moodOnly ? undefined : scheduleNowKey(characterId, now);
  if (!force) {
    const cached = readNowCache(characterId, now.getTime(), chat.lastId, scheduleKey, chat.lastText);
    if (cached) return { line: cached.line, timeLabel, source: "cache", mood: cached.mood };
  }
  if (moodOnly) return generateMoodOnly(characterId, chat, now, timeLabel);
  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  const scheduleRaw = describeScheduleNow(characterId, now, scheduleTimeZoneOf(characterId));
  const schedule = scheduleRaw === "無" ? "" : scheduleRaw;
  // 模型沒回時直接顯示的那句：空檔不把整串事實攤給她看
  const shown = schedule.startsWith("這個時段沒有排事") ? "" : schedule;
  if (!character || !apiConfig) return { line: shown, timeLabel, source: shown ? "schedule" : "none" };

  const weather = weatherLine(characterId);
  const tz = timeZoneOf(characterId);
  // 他在睡或在忙、訊息先放著時：他沒在看手機，不能寫成正在傳訊息
  const hold = chat.sessionId ? getReplyHold(chat.sessionId) : null;
  const holding = !!hold && hold.untilMs > now.getTime();
  const texting = !holding && chat.lastAt > 0 && now.getTime() - chat.lastAt < TEXTING_WINDOW_MS;
  let routineLines: string[] = [];
  try {
    const routine = loadCharRoutine(characterId);
    // 沒在聊時是旁觀他此刻的樣子：在睡就是在睡，不寫「被訊息吵醒」「抽空看手機」（跟下面「在睡就寫在睡」打架）
    if (routine) routineLines = buildRoutineNowLines(routine, chat.msgs, now, tz, loadScheduleHints(characterId, now), texting ? undefined : "observe");
    if (holding && hold) routineLines = [...routineLines.filter(l => !l.startsWith("狀態：")), hold.kind === "sleep" ? "狀態：正在睡覺，還沒看到她傳來的訊息。" : "狀態：正在忙，還沒空看手機。"];
    else if (chat.sessionId) {
      const wake = getWakeStatusLine(chat.sessionId, tz, now);
      if (wake) routineLines = [...routineLines.filter(l => !l.startsWith("狀態：")), wake];
    }
  } catch { /* 作息讀不到就略過 */ }
  const inner = buildInnerThoughtCarryLine(chat.msgs);
  // 3. 剛見完面：最後一次互動是線下、比最後一則訊息還新、在 1 小時內，而且你們能實際見面
  const offlineAt = chat.sessionId ? lastOfflineSceneAt(chat.sessionId, characterId) : 0;
  const afterOffline = resolveAfterOffline({ characterId, texting, offlineAt, lastAt: chat.lastAt, nowMs: now.getTime() });
  const afterMeet = afterOffline === "meet";
  const minutesAgo = (t: number) => Math.max(0, Math.round((now.getTime() - t) / 60_000));
  // 氣氛只給「他這一輪的內心」；沒有內心時才給最近幾句當參考，而且不准引用
  // 正在聊的時候一律給：他剛說過自己在哪，比日程新
  const moodLines = texting
    ? chat.msgs.slice(-4).map(m => `${m.role === "user" ? "對方" : "他"}：${m.content.replace(/\s+/g, " ").trim().slice(0, 30)}`)
    : [];
  const mode = holding
    ? (hold?.kind === "sleep" ? "他現在在睡覺，還沒看到對方的訊息。寫他睡著的樣子和環境。" : "他現在正在忙，還沒空看手機。寫他在做那件事的樣子。")
    : texting
    ? "他現在正拿著手機在跟對方傳訊息。寫他在哪、一邊回訊息一邊是什麼狀態和神情，心情照他現在的內心。"
    : afterOffline
      ? afterOfflineModeLine(afterOffline, minutesAgo(offlineAt))
      : "他現在沒在跟對方聊天。照下面他這個時段的日程和作息寫：在睡就寫在睡、在忙或上班就寫在做那件事；沒有日程就照人設和時間合理想像。";
  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system = [
    `你是「${character.name}」的旁白。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    `輸出兩行，繁體中文（台灣用語）：第一行以「此刻：」開頭，用第三人稱寫他此刻在哪、在做什麼、什麼狀態，一到兩句完整的句子，${NOW_LINE_MAX} 字以內；第二行以「心情：」開頭，用 25 字內描述他現在的心情（例：有點累，但想到對方就心軟；不是台詞）。`,
    "絕對不要引用、轉述或改寫他說過的任何台詞和對話內容，不要引號，不要寫他心裡的對白；只寫看得到的狀態與動作。",
    "照他的人設與性格，不要寫成卑微討好、低聲下氣。不要寫和當下情境矛盾的悠閒活動。",
    texting || (afterMeet && !holding) ? "" : "線上沒在見面時，不要寫你們正在見面或剛約會的場景。",
    mode,
    afterOffline ? "" : `他人在哪以「他此刻的日程」寫的為準：寫了「人在」就在那裡，寫了路上就還在路上，不要自己換地方。${texting ? "只有最近幾句明白說他在別處時，才照最近幾句。" : ""}空檔就寫他在那個地方休息、收拾或準備下一件事，不要寫成正在做已經結束或還沒開始的事。`,
  ].filter(Boolean).join("\n");
  const user = [
    `他那邊現在是：${timeLabel}`,
    schedule ? `他此刻的日程（現在 ${timeLabel.slice(-5)}）：${schedule}` : "（他此刻沒有排定的行程）",
    weather ? `他那邊的天氣：${weather}` : "",
    ...routineLines,
    inner ? `他現在的內心（只用來判斷心情，不要引用）：${inner}` : "",
    (() => { const v = formatStateValues(getLatestStateValues(characterId)); return v ? `他現在的狀態值（0～100，只用來判斷心情）：${v}` : ""; })(),
    moodLines.length ? `最近幾句（只用來判斷氣氛和他人在哪，不要引用或改寫）：\n${moodLines.join("\n")}` : "",
    chat.lastAt > 0 ? `最後一則訊息是 ${minutesAgo(chat.lastAt)} 分鐘前。` : "",
  ].filter(Boolean).join("\n");

  try {
    const result = await simpleLLMCall(
      apiConfig,
      [{ role: "system", content: system }, { role: "user", content: user }],
      { temperature: 0.9, max_tokens: 280, label: character.name },
    );
    const { line: rawLine, mood } = splitNowOutput(result.content ?? "");
    if (rawLine) {
      const line = trimToSentence(rawLine, NOW_LINE_MAX + 30);
      writeNowCache(characterId, { line, schedule, fetchedAt: now.getTime(), lastMsgId: chat.lastId, lastText: chat.lastText, scheduleKey, mood });
      return { line, timeLabel, source: "llm", mood };
    }
  } catch {
    /* 失敗就退回日程原文 */
  }
  return { line: shown, timeLabel, source: shown ? "schedule" : "none" };
}
