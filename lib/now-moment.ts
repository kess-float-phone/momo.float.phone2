// lib/now-moment.ts — 此刻：他現在在做什麼。一次性短句、快取 60 分鐘；不寫進聊天紀錄、不寫進記憶。
// 還有效的那句會給他本人看（私聊、日記的「此刻」），答的才跟畫面一致；沒有快取就不給，不為了這個去生成。群聊不給。
// 決定他在做什麼的順序（Amber 同意的做法）：
//   1. 最近幾分鐘有在私聊 → 他拿著手機在回你，情緒照他上一輪的內心；
//   2. 沒在聊 → 照日曆裡他這時段的日程和作息（睡覺、忙、上班就寫那個）；
//   3. 只有最後一次互動是線下／劇情、而且你們能見面時，才寫見面之後的樣子。
// 不引用或改寫他說過的話；寫完整一兩句，不硬切成半句。快取以最後一則訊息為準。
import { neutralCallEnd } from "./call-marker";
import { isToolFlowMessage } from "./tool-flow-message";
import { toneAfter } from "./tone-rule";
import { clipText } from "./clip-text";
import { BODY_NUMBERS_RULE } from "./plain-talk";
import { plainTalkAndRested, restedBlock } from "./rested-topics";
import { quietFor } from "./rested-text";
import { kvGet, kvSet } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions, type ChatMessage, type StateValue } from "./chat-storage";
import { buildInnerThoughtCarryLine } from "./chat-alive";
import { lastOfflineSceneAt, offlineNoMeeting } from "./chat-offline-bridge";
import { extractHiddenBlocks } from "./hidden-blocks";
import { agreedMeetingCounts } from "./world-setting-priority";
import { buildRoutineNowLines, getRoutineState, loadCharRoutine, NO_ROUTINE, loadScheduleHints, scheduleTimeZoneOf } from "./char-routine";
import { getReplyHold, getWakeStatusLine } from "./reply-hold";
import { describeScheduleNow, scheduleNowKey } from "./schedule-now";
import { formatZonedChineseDateTime, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadRealWorldSettings } from "./real-world/types";
import { getMeetMode, specialMeetNote } from "./real-world/relationship";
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
  if (texting || offlineAt > nowMs || !(offlineAt > lastAt) || nowMs - offlineAt >= AFTER_MEET_WINDOW_MS) return null;
  // 特殊方式只是聊天裡不能約：線下那段照舊算見到（有寫描述的由 offlineNoMeeting 決定）
  const canMeet = agreedMeetingCounts(characterId) || getMeetMode(characterId).mode === "special";
  return !offlineNoMeeting(characterId) && canMeet ? "meet" : "together";
}

/** 剛結束線下時給旁白的那句。special：她寫了特殊見面方式，不說成沒見到 */
export function afterOfflineModeLine(kind: "meet" | "together", minutesAgo: number, special = false): string {
  return kind === "meet"
    ? `他 ${minutesAgo} 分鐘前剛和對方實際見完面，寫他見面之後此刻在做什麼、什麼狀態。`
    : `他 ${minutesAgo} 分鐘前剛結束和對方一起的那段${special ? "" : "（不是真的見面）"}，寫他之後此刻在做什麼、什麼狀態。`;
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
  /** 生成當下作息是哪一段（睡覺、上班…）；換了就視為過期。舊快取沒有這欄，照舊用 */
  routineKey?: string;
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

export function readNowCache(characterId: string, now = Date.now(), lastMsgId = "", scheduleKey?: string, lastText?: string, routineKey?: string): NowEntry | null {
  const entry = readCache()[characterId];
  if (!entry || typeof entry.line !== "string" || (!entry.line && !entry.mood)) return null;
  if ((entry.lastMsgId ?? "") !== lastMsgId) return null;
  if (lastText !== undefined && entry.lastText !== undefined && entry.lastText !== lastText) return null;
  if (scheduleKey !== undefined && entry.scheduleKey !== scheduleKey) return null;
  if (routineKey !== undefined && entry.routineKey !== undefined && entry.routineKey !== routineKey) return null;
  const age = now - entry.fetchedAt;
  return age >= 0 && age < NOW_CACHE_TTL_MS ? entry : null;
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
      if (m.role === "assistant" && !m.isRetracted && m.stateValues?.length) return m.stateValues;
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
    const all = loadChatMessages(session.id, 40).filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted && !isToolFlowMessage(m) && m.content?.trim());
    const msgs = all.slice(-10);
    const last = msgs[msgs.length - 1];
    return { msgs, lastId: last?.id ?? "", lastText: last ? textMark(last.content) : "", lastAt: last ? Date.parse(last.createdAt) || 0 : 0, sessionId: session.id };
  } catch {
    return { msgs: [], lastId: "", lastAt: 0, sessionId: "" };
  }
}

/** 作息走到哪一段：只看鐘點和日程，不看聊天 */
function routineNowKey(characterId: string, now: Date): string {
  try {
    const routine = loadCharRoutine(characterId) ?? NO_ROUTINE;
    const tz = scheduleTimeZoneOf(characterId);
    const state = getRoutineState(routine, now, tz, null, loadScheduleHints(characterId, now, tz));
    return `${state.kind}|${state.label ?? ""}`;
  } catch {
    return "";
  }
}

/** 他說了自己在做什麼、在哪、要去哪：以他說的為準，畫面那句不再算數（寧可多算，聊天紀錄裡本來就看得到他說的） */
const SAYS_DOING_RE = /正在|剛剛?(?:到|吃|洗|回|睡|醒|起|做|忙|下|出|買|開|弄|結束|運動|健身)|到家|回家|回到|出門|出發|[上下]班|[上下]課|開會|開車|洗澡|起床|睡覺|睡著|準備睡|躺|吃完|洗完|忙完|在(?:家|外面|公司|辦公|學校|路上|車上|床上|捷運|店裡|超商|吃|喝|洗|看|睡|等|做|弄|煮|買|走|跑|搭|開|打|忙|寫|讀|練|整理|收拾|散步|運動)|(?:先|要|正要|準備)去|換(?:了)?(?:個)?地方/;
/** 一小句一小句看；問她、講她的那句不算他自己 */
const saysDoing = (text: string): boolean => (text.match(/[^，,。.！!？?；;\n]+[？?]?/g) ?? [])
  .some(part => !/[你妳您]|[？?]$|[嗎沒]$/.test(part.trim()) && SAYS_DOING_RE.test(part));

/**
 * 畫面上那句現在還算不算數：60 分鐘內、日程和作息沒換段、寫完之後他沒說自己在做別的、也沒有線下見過面。
 * 只讀快取，不生成。history：這次送出去的聊天（重新生成時，被拿掉的那則之後寫的不算）。
 */
export function readLiveNowLine(characterId: string, now: Date = new Date(), history?: readonly Pick<ChatMessage, "id">[]): string {
  try {
    const entry = readCache()[characterId];
    if (!entry || typeof entry.line !== "string" || !entry.line.trim() || isNowMoodOnly(characterId)) return "";
    const age = now.getTime() - entry.fetchedAt;
    if (!(age >= 0 && age < NOW_CACHE_TTL_MS)) return "";
    if (entry.scheduleKey !== scheduleNowKey(characterId, now)) return "";
    if (entry.routineKey !== undefined && entry.routineKey !== routineNowKey(characterId, now)) return "";
    const session = loadChatSessions().find(s => s.contactId === characterId && !s.isGroup);
    const msgs = session ? loadChatMessages(session.id, 200).filter(m => m.role === "user" || m.role === "assistant") : [];
    const seenAt = entry.lastMsgId ? msgs.findIndex(m => m.id === entry.lastMsgId) : -1;
    if (entry.lastMsgId) {
      const seen = msgs[seenAt];
      if (!seen || seen.isRetracted || (entry.lastText !== undefined && textMark(seen.content) !== entry.lastText)) return "";
      if (history) {
        const ids = new Set(history.map(m => m.id));
        const last = msgs.reduce((found, m, i) => (ids.has(m.id) ? i : found), -1);
        if (last >= 0 && last < seenAt) return "";
      }
    }
    if (msgs.slice(seenAt + 1).some(m => m.role === "assistant" && !m.isRetracted && saysDoing(extractHiddenBlocks(m.content ?? "").cleaned))) return "";
    if (session && lastOfflineSceneAt(session.id, characterId) > entry.fetchedAt) return "";
    return entry.line.replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

/** 給他本人的那一行；沒有還有效的句子回空字串，提示詞跟沒有這個功能時一樣。 */
export function buildLiveNowPromptLine(characterId: string, now: Date, userName: string, use: "chat" | "diary", history?: readonly Pick<ChatMessage, "id">[]): string {
  const line = readLiveNowLine(characterId, now, history);
  // 畫面是他睡著的樣子：會回話就是醒了，由作息那行交代，不叫他照睡著的樣子答
  if (!line || routineNowKey(characterId, now).startsWith("sleep")) return "";
  return use === "chat"
    ? `${userName}剛才在畫面上看到你此刻的樣子：「${line}」被問到在哪、在做什麼，要跟這句一致，細節可以補，禁止說成在別處或在做別的事；沒被問到不用提。`
    : `你此刻的樣子：「${line}」日記寫到現在在哪、在做什麼時要跟這句一致；沒寫到就不用提。`;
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
  const mood = moodMatch ? clipText(unquote(moodMatch[1]), 40) : undefined;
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
  const recent = chat.msgs.slice(-6).map(m => `${m.role === "user" ? "對方" : "他"}：${neutralCallEnd(m, m.content).replace(/\s+/g, " ").trim().slice(0, 40)}`);
  const rested = restedBlock(characterId, resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方");
  if (!inner && !stateNow && recent.length === 0) return { line: "", timeLabel, source: "none" };
  try {
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: `你在旁邊看著「${character.name}」。用一句 25 字內的話描述他現在的心情，第三人稱，繁體中文（台灣用語）。不要引用或改寫任何對話，不是台詞，不要寫他在哪或在做什麼。只輸出那一句。${rested ? `\n\n${rested}` : ""}` },
      { role: "user", content: toneAfter([inner ? `他現在的內心（只用來判斷心情）：${inner}` : "", stateNow ? `他現在的狀態值（0～100，只用來判斷心情）：${stateNow}` : "", recent.length ? `最近幾句（只用來判斷氣氛）：\n${quietFor(characterId)(recent.join("\n"))}` : ""].filter(Boolean).join("\n")) },
    ], { temperature: 0.8, max_tokens: 80, label: character.name });
    const mood = clipText(unquote((result.content ?? "").replace(/^心情[:：]/, "").split("\n")[0] ?? ""), 40);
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
  const routineKey = moodOnly ? undefined : routineNowKey(characterId, now);
  if (!force) {
    const cached = readNowCache(characterId, now.getTime(), chat.lastId, scheduleKey, chat.lastText, routineKey);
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
    if (holding && hold) routineLines = [...routineLines.filter(l => !l.startsWith("狀態：")), hold.kind === "sleep" ? "狀態：正在睡覺，還沒看到對方傳來的訊息。" : "狀態：正在忙，還沒空看手機。"];
    else if (chat.sessionId) {
      const wake = getWakeStatusLine(chat.sessionId, tz, now);
      if (wake) routineLines = [...routineLines.filter(l => !l.startsWith("狀態：")), wake];
    }
  } catch { /* 作息讀不到就略過 */ }
  const inner = buildInnerThoughtCarryLine(chat.msgs);
  // 上一次看到的那句還算數：接著同一件事寫，不會聊一句就換一件事
  const before = readLiveNowLine(characterId, now);
  // 3. 剛見完面：最後一次互動是線下、比最後一則訊息還新、在 1 小時內，而且你們能實際見面
  const offlineAt = chat.sessionId ? lastOfflineSceneAt(chat.sessionId, characterId) : 0;
  const afterOffline = resolveAfterOffline({ characterId, texting, offlineAt, lastAt: chat.lastAt, nowMs: now.getTime() });
  const afterMeet = afterOffline === "meet";
  const minutesAgo = (t: number) => Math.max(0, Math.round((now.getTime() - t) / 60_000));
  // 氣氛只給「他這一輪的內心」；沒有內心時才給最近幾句當參考，而且不准引用
  // 正在聊的時候一律給：他剛說過自己在哪，比日程新
  const moodLines = texting
    ? chat.msgs.slice(-4).map(m => `${m.role === "user" ? "對方" : "他"}：${neutralCallEnd(m, m.content).replace(/\s+/g, " ").trim().slice(0, 30)}`)
    : [];
  const mode = holding
    ? (hold?.kind === "sleep" ? "他現在在睡覺，還沒看到對方的訊息。寫他睡著的樣子和環境。" : "他現在正在忙，還沒空看手機。寫他在做那件事的樣子。")
    : texting
    ? "他現在正拿著手機在跟對方傳訊息。寫他在哪、一邊回訊息一邊是什麼狀態和神情，心情照他現在的內心。"
    : afterOffline
      ? afterOfflineModeLine(afterOffline, minutesAgo(offlineAt), Boolean(specialMeetNote(characterId)))
      : "他現在沒在跟對方聊天。照下面他這個時段的日程和作息寫：在睡就寫在睡、在忙或上班就寫在做那件事；沒有日程就照人設和時間合理想像。";
  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system = [
    `你是「${character.name}」的旁白。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    `輸出兩行，繁體中文（台灣用語）：第一行以「此刻：」開頭，用第三人稱寫他此刻在哪、在做什麼、什麼狀態，一到兩句完整的句子，${NOW_LINE_MAX} 字以內；第二行以「心情：」開頭，用 25 字內描述他現在的心情（例：有點累，但想到對方就心軟；不是台詞）。`,
    "絕對不要引用、轉述或改寫他說過的任何台詞和對話內容，不要引號，不要寫他心裡的對白；只寫看得到的狀態與動作。",
    plainTalkAndRested(characterId, userName),
    BODY_NUMBERS_RULE,
    "照他的人設與性格，不要寫成卑微討好、低聲下氣。不要寫和當下情境矛盾的悠閒活動。",
    texting || (afterMeet && !holding) ? "" : "線上沒在見面時，不要寫你們正在見面或剛約會的場景。",
    mode,
    afterOffline ? "" : `他人在哪以「他此刻的日程」寫的為準：寫了「人在」就在那裡，寫了路上就還在路上，不要自己換地方。${texting ? "只有最近幾句明白說他在別處時，才照最近幾句。" : ""}空檔就寫他在那個地方休息、收拾或準備下一件事，不要寫成正在做已經結束或還沒開始的事。`,
  ].filter(Boolean).join("\n");
  const user = [
    `他那邊現在是：${timeLabel}`,
    schedule ? `他此刻的日程（現在 ${timeLabel.slice(-5)}）：${schedule}` : "（他此刻沒有排定的行程）",
    weather ? `他那邊的天氣：${weather}` : "",
    before ? `對方剛才看到他此刻的樣子：「${before}」（還是同一段時間：接著這件事往後寫一點，不要換地方、不要換成別的事，也不要整句照抄。）` : "",
    ...routineLines,
    inner ? `他現在的內心（只用來判斷心情，不要引用）：${inner}` : "",
    (() => { const v = formatStateValues(getLatestStateValues(characterId)); return v ? `他現在的狀態值（0～100，只用來判斷心情）：${v}` : ""; })(),
    moodLines.length ? `最近幾句（只用來判斷氣氛和他人在哪，不要引用或改寫）：\n${quietFor(characterId)(moodLines.join("\n"))}` : "",
    chat.lastAt > 0 ? `最後一則訊息是 ${minutesAgo(chat.lastAt)} 分鐘前。` : "",
  ].filter(Boolean).join("\n");

  try {
    const result = await simpleLLMCall(
      apiConfig,
      [{ role: "system", content: system }, { role: "user", content: toneAfter(user) }],
      { temperature: 0.9, max_tokens: 280, label: character.name },
    );
    const { line: rawLine, mood } = splitNowOutput(result.content ?? "");
    if (rawLine) {
      const line = trimToSentence(rawLine, NOW_LINE_MAX + 30);
      writeNowCache(characterId, { line, schedule, fetchedAt: now.getTime(), lastMsgId: chat.lastId, lastText: chat.lastText, scheduleKey, routineKey, mood });
      return { line, timeLabel, source: "llm", mood };
    }
  } catch {
    /* 失敗就退回日程原文 */
  }
  return { line: shown, timeLabel, source: shown ? "schedule" : "none" };
}
