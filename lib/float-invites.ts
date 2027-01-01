// lib/float-invites.ts — 主動約你：角色偶爾在私聊裡約你（能見面約出門，不能見面約線上的事），答應就寫進日程（見面約定）。
// 每個角色最多每 N 天一次（可設 3/5/7、自己填 1～60、關閉），只在他那邊 09:00–21:00，每天最多擲一次骰、嘗試一次生成。
import { isToolFlowMessage } from "./tool-flow-message";
import { toneAfter } from "./tone-rule";
import { isAutoApiPaused } from "./auto-api-pause";
import { shortTalkAndRested } from "./rested-topics";
import { quietFor } from "./rested-text";
import { kvGet, kvSet } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { isCharacterGone } from "./gone";
import { loadCharacters } from "./character-storage";
import { loadChatSessions, loadChatMessages, createOrGetSession, pushChatMessage, getChatMessagePreview } from "./chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { appRealWorldSection, isAiSelfCharacter } from "./real-world/prompt";
import { getMeetMode } from "./real-world/relationship";
import { agreedMeetingCounts, meetingInviteAllowed } from "./world-setting-priority";
import { formatZonedPromptTimestamp, getSystemTimeZone, hasTimeZoneDifference, normalizeTimeZone } from "./character-time";
import { scheduleTimeZoneOf } from "./char-routine";
import { zonedInstant } from "./letter-post";
import { getMostRecentCharacterId } from "./recent-character";
import { localDateString } from "./future-letters";
import { buildCalendarScheduleMarker, loadOwnerCalendarPlans, upsertCalendarScheduleItem, zonedWallClock } from "./calendar-storage";
import { formatIsoDate, getWeekStartIso } from "./calendar-utils";
import { retrieveCoreMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { characterRestingAt } from "./proactive-timing";
import { fillCardNames } from "./user-macro";
import { exampleDialogueSection } from "./example-dialogue";
import { readSpokenTime } from "./spoken-time";

export const FLOAT_INVITES_KEY = "float_invites_v1";
export const FLOAT_INVITE_PREFS_KEY = "float_invite_prefs_v1";
/** 每角色最近一次擲骰日期（快取性質，不進備份） */
export const FLOAT_INVITE_STATE_KEY = "float_invite_state_v1";
export const FLOAT_INVITES_UPDATED_EVENT = "float-invites-updated";

export const INVITE_INTERVAL_OPTIONS = [3, 5, 7, 0] as const; // 0 = 關閉
export const INVITE_DEFAULT_INTERVAL = 5;
export const INVITE_INTERVAL_MAX = 60;
const isInterval = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= INVITE_INTERVAL_MAX;
export const INVITE_CHANCE = 0.25;
export const INVITE_HOUR_FROM = 9;
export const INVITE_HOUR_TO = 21;
export const INVITE_MESSAGE_MAX = 80;
export const INVITE_PLACE_MAX = 20;
/** 只考慮這段時間內聊過的角色 */
const INVITE_RECENT_DAYS = 7;

export type FloatInviteStatus = "pending" | "accepted" | "declined";

export type FloatInvite = {
  id: string;
  characterId: string;
  place: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  message: string;
  createdAt: string; // ISO
  status: FloatInviteStatus;
  calendarItemId?: string;
  /** 遠距離：約的是線上一起做的事，不是實體見面 */
  online?: boolean;
  /** 兩邊時區不同才有：date、time 是使用者那邊（her）的；日曆記他那邊（his）的。以前存的沒有，照原樣 */
  zones?: { her: string; his: string };
};

type DayTime = { date: string; time: string };
/** 同一刻在另一個時區是哪一天幾點 */
function moveZone({ date, time }: DayTime, from: string, to: string): DayTime {
  const text = formatZonedPromptTimestamp(zonedInstant(date, Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), from), to);
  return { date: text.slice(0, 10), time: text.slice(11, 16) };
}
/** 他那邊的日期和鐘點；兩邊同一個時區就是原本那個 */
const hisDayTime = (invite: FloatInvite): DayTime => invite.zones ? moveZone(invite, invite.zones.her, invite.zones.his) : { date: invite.date, time: invite.time };
/** 寫進聊天的時間：時區不同時寫明各是誰那邊的 */
function whenText(invite: FloatInvite, userName: string, characterName: string): string {
  const his = hisDayTime(invite);
  return `${invite.date} ${invite.time}${invite.zones ? `（${userName}那邊；${characterName}那邊是 ${his.date} ${his.time}）` : ""}`;
}
const inviteNames = (characterId: string) => ({
  userName: resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方",
  characterName: loadCharacters().find(c => c.id === characterId)?.name || "他",
});

/** 偶爾能見時，實體邀約的機率 */
export const INVITE_IN_PERSON_CHANCE_SOMETIMES = 0.2;

/** 依「能不能見面」決定這次邀約型態：實體、線上，或由特殊描述讓模型自己決定。本體不約（canInvite 已擋）。 */
function pickInviteKind(characterId: string): { kind: "inperson" | "online" | "special"; note: string } {
  const m = getMeetMode(characterId);
  if (m.mode === "no") return { kind: "online", note: "" };
  // 平行世界、知道自己是角色（沒選見面方式或選了特殊方式），還有遠距離（沒選「可以見面」）：跟私聊的見面卡同一套，不約出門
  if (!meetingInviteAllowed(characterId)) return { kind: "online", note: "" };
  if (m.mode === "sometimes") return { kind: Math.random() < INVITE_IN_PERSON_CHANCE_SOMETIMES ? "inperson" : "online", note: "" };
  if (m.mode === "special" && m.note) return { kind: "special", note: m.note };
  return { kind: "inperson", note: "" };
}

/** 設定頁那句說明：照你們能不能見面，約的事不一樣 */
export function inviteWayText(characterId: string): string {
  const { mode, note } = getMeetMode(characterId);
  if (!meetingInviteAllowed(characterId)) return "約你一起做線上的事，像視訊、看同一部片，白天才會開口";
  if (mode === "sometimes") return "有時約見面，有時約線上的事，白天才會開口";
  if (mode === "special" && note) return "照你們能見面的方式約，白天才會開口";
  return "約你出門，白天才會開口";
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = kvGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadFloatInvites(): FloatInvite[] {
  if (typeof window === "undefined") return [];
  const parsed = readJson<unknown>(FLOAT_INVITES_KEY, []);
  return Array.isArray(parsed) ? (parsed as FloatInvite[]) : [];
}

function saveFloatInvites(list: FloatInvite[]): void {
  kvSet(FLOAT_INVITES_KEY, JSON.stringify(list.slice(-200)));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FLOAT_INVITES_UPDATED_EVENT));
}

export function getFloatInvite(id: string): FloatInvite | undefined {
  return loadFloatInvites().find(i => i.id === id);
}

const INVITE_DETAIL = /\n(?:💻|📍) [^\n]*・\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}(?:（[^\n]*）)?\s*$/u;
/**
 * 泡泡上只留他說的話，地點和時間看下面那張卡。存檔不改：角色和記憶整理照樣讀得到約了什麼。
 * 卡片找不到了（邀約紀錄已清掉）就整句照顯示，不能看不出約了什麼。
 */
export function inviteBubbleText(content: string, inviteId: string | undefined): string {
  if (!inviteId || !INVITE_DETAIL.test(content) || !getFloatInvite(inviteId)) return content;
  return content.replace(INVITE_DETAIL, "").trim() || content;
}

export type LiveFloatInvite = FloatInvite & {
  /** 答應過、但日曆上那一項已經刪掉 */ cancelled?: boolean;
  /** 時區不同時，他那邊是什麼時候 */ his?: DayTime & { name: string };
};

/** 卡片顯示用：答應之後在日曆改了時間地點或刪掉，卡片跟著變（存檔的邀約不改）。 */
export function getLiveFloatInvite(id: string): LiveFloatInvite | undefined {
  const live = liveInvite(getFloatInvite(id));
  return live?.zones ? { ...live, his: { ...hisDayTime(live), name: inviteNames(live.characterId).characterName } } : live;
}
function liveInvite(invite: FloatInvite | undefined): LiveFloatInvite | undefined {
  if (!invite || invite.status !== "accepted" || !invite.calendarItemId) return invite;
  const plans = loadOwnerCalendarPlans("character", invite.characterId);
  const item = plans.flatMap(plan => plan.items).find(entry => entry.id === invite.calendarItemId);
  if (item) {
    // 日曆上是他那邊的時間，換回使用者那邊
    const at = { date: item.date, time: item.startTime };
    return { ...invite, ...(invite.zones ? moveZone(at, invite.zones.his, invite.zones.her) : at), place: item.location || invite.place };
  }
  // 整份日曆都不在（例如只還原了聊天）就照原本的顯示，不說成取消
  return plans.length > 0 ? { ...invite, cancelled: true } : invite;
}

export function loadInvitePrefs(): Record<string, number> {
  const parsed = readJson<unknown>(FLOAT_INVITE_PREFS_KEY, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
}

export function getInviteInterval(characterId: string): number {
  const v = loadInvitePrefs()[characterId];
  return isInterval(v) ? v : INVITE_DEFAULT_INTERVAL;
}

export function setInviteInterval(characterId: string, days: number): void {
  if (!isInterval(days)) return;
  kvSet(FLOAT_INVITE_PREFS_KEY, JSON.stringify({ ...loadInvitePrefs(), [characterId]: days }));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FLOAT_INVITES_UPDATED_EVENT));
}

/** 本體角色沒有虛構生活、沒綁私聊 API 也無法生成，都不啟用。 */
export function canInvite(characterId: string): boolean {
  if (!characterId || isAiSelfCharacter(characterId)) return false;
  if (!loadCharacters().some(c => c.id === characterId)) return false;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  return !!(slot.apiConfigId && loadApiConfigs().some(c => c.id === slot.apiConfigId));
}

function addDaysLocal(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 嚴格驗證模型輸出；任何不合就回 null（不重試）。日期限明天起 7 天內；時間沒給就從那句話裡讀，讀不出來也回 null。 */
export function parseInviteOutput(
  text: string,
  now: Date = new Date(),
): { place: string; date: string; time: string; message: string; online?: boolean } | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const place = typeof o.place === "string" ? o.place.trim() : "";
  const message = typeof o.message === "string" ? o.message.trim() : "";
  const when = typeof o.when === "string" ? o.when.trim() : "";
  if (!place || place.length > INVITE_PLACE_MAX) return null;
  if (!message || message.length > INVITE_MESSAGE_MAX) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?!\d)(?:[ T]+(\d{1,2})[:：](\d{2})(?!\d))?/.exec(when);
  if (!m) return null;
  // 寫了時間但寫壞了（19:599）：不拿半截來用
  if (m[4] === undefined && /\d\s*[:：]\s*\d/.test(when.slice(m[0].length)) && !readSpokenTime(when.slice(m[0].length))) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const target = new Date(y, mo - 1, d);
  if (target.getFullYear() !== y || target.getMonth() !== mo - 1 || target.getDate() !== d) return null;
  if (target < addDaysLocal(now, 1) || target > addDaysLocal(now, 7)) return null;
  let time: string | null;
  if (m[4] !== undefined) {
    const hh = Number(m[4]);
    const mm = Number(m[5]);
    if (hh > 23 || mm > 59) return null;
    time = `${pad(hh)}:${pad(mm)}`;
    // 話裡明白說了另一個時間：卡片會跟他說的打架，這次就不約
    const said = readSpokenTime(message);
    if (said && said !== time) return null;
  } else {
    time = readSpokenTime(when.slice(m[0].length)) ?? readSpokenTime(message);
  }
  if (!time) return null;
  return { place, date: `${m[1]}-${m[2]}-${m[3]}`, time, message, ...(o.online === true ? { online: true } : {}) };
}

function characterHour(characterId: string, now: Date): number {
  const tz = normalizeTimeZone(loadCharacters().find(c => c.id === characterId)?.timeZone) ?? getSystemTimeZone();
  return Number(formatZonedPromptTimestamp(now, tz).slice(11, 13));
}

function pushNote(characterId: string, content: string): void {
  try {
    const session = createOrGetSession(characterId);
    pushChatMessage({ sessionId: session.id, role: "system", content });
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
  } catch (err) {
    console.warn("[float-invites] note failed", err);
  }
}

function tell(text: string): void {
  window.dispatchEvent(new CustomEvent("global-notice", { detail: text }));
}

export function acceptFloatInvite(id: string): boolean {
  const all = loadFloatInvites();
  const invite = all.find(i => i.id === id);
  if (!invite || invite.status !== "pending") return false;
  if (invite.date < formatIsoDate(invite.zones ? zonedWallClock(new Date(), invite.zones.her) : new Date())) { tell("約的那天已經過了，請他再約一次"); return false; }
  invite.status = "accepted";
  // 行程的結束要比開始晚：23:59 的往前挪一分鐘
  const his = hisDayTime(invite); // 他的日曆記他那邊的時間
  const startMinutes = Math.min(Number(his.time.slice(0, 2)) * 60 + Number(his.time.slice(3)), 23 * 60 + 58);
  const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  const endTime = clock(Math.min(startMinutes + 120, 23 * 60 + 59));
  const [y, mo, d] = his.date.split("-").map(Number);
  try {
    const itemId = `calendar_item_invite_${invite.id}`;
    upsertCalendarScheduleItem("character", invite.characterId, getWeekStartIso(new Date(y, mo - 1, d)), {
      id: itemId,
      date: his.date,
      startTime: clock(startMinutes),
      endTime,
      location: invite.place,
      title: invite.online ? "線上相約" : "和你出門",
      source: "manual",
      kind: "meetup",
    });
    invite.calendarItemId = itemId;
  } catch (err) {
    // 日曆沒寫進去就還沒約好：卡片留著，可以再按一次
    console.warn("[float-invites] calendar write failed", err);
    tell("日曆沒有寫進去，還沒約好，再按一次");
    return false;
  }
  saveFloatInvites(all);
  const { userName, characterName } = inviteNames(invite.characterId);
  pushNote(invite.characterId, `約好了：${whenText(invite, userName, characterName)} ${invite.place}`);
  return true;
}

export function declineFloatInvite(id: string): boolean {
  const all = loadFloatInvites();
  const invite = all.find(i => i.id === id);
  if (!invite || invite.status !== "pending") return false;
  invite.status = "declined";
  saveFloatInvites(all);
  pushNote(invite.characterId, "這次先不去");
  return true;
}

let running = false;

/**
 * 挑日子要看的兩件事：他自己這兩週的日程、她最近要記得的事（便利貼，例如期末考）。
 * 以前都沒給，可能剛好約在她考試那天或他排了會議的時段。讀不到就不帶。
 */
export async function inviteContextLines(characterId: string, now: Date, userName: string): Promise<string[]> {
  const lines: string[] = [];
  try {
    const thisWeek = getWeekStartIso(now);
    const nextWeek = getWeekStartIso(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000));
    const schedule = [thisWeek, nextWeek].map(week => buildCalendarScheduleMarker("character", characterId, week)).join("\n");
    if (schedule.trim()) lines.push(`你這兩週的日程（挑你有空的時段，不要和已排的事撞期）：\n${schedule}`);
  } catch { /* 日程讀不到就不帶 */ }
  try {
    const core = await retrieveCoreMemoriesForPrompt(characterId, loadMemoryConfig());
    const pins = quietFor(characterId)(core.find(entry => entry.id.startsWith("mem_pins_"))?.content?.trim() ?? "");
    if (pins) lines.push(`${userName}最近要記得的事（例如考試、要忙的日子，挑日子時避開，也可以約在那之後）：\n${pins}`);
  } catch { /* 記憶讀不到就不帶 */ }
  return lines;
}

async function generateInvite(characterId: string, now: Date): Promise<boolean> {
  const character = loadCharacters().find(c => c.id === characterId);
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!character || !apiConfig) return false;

  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const session = createOrGetSession(characterId);
  const recent = loadChatMessages(session.id)
    .filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted && !isToolFlowMessage(m))
    .slice(-10)
    .map(m => `${m.role === "user" ? userName : character.name}：${(getChatMessagePreview(m) || m.content || "").slice(0, 120)}`)
    .filter(l => l.trim().length > 0)
    .join("\n");
  const quiet = quietFor(characterId), recentSent = quiet(recent);

  const her = getSystemTimeZone(), his = scheduleTimeZoneOf(characterId);
  const zones = hasTimeZoneDifference(now, his, her) ? { her, his } : undefined;
  // 兩邊時區不同：日期和鐘點一律照使用者那邊
  const herNow = zones ? zonedWallClock(now, her) : now;
  const today = localDateString(herNow);
  const pick = pickInviteKind(characterId);
  const specialAsk = `你和${userName}只能用特殊的方式見面：${pick.note}。你想主動約${userName}，邀約的內容與地點要符合這個設定；若這次約的是線上或遠端的事（視訊、一起看影片、寫信等），JSON 多加 "online":true。今天是 ${today}。挑一個明天起 7 天內的日子，place 寫地點或要一起做的事（${INVITE_PLACE_MAX} 字內），並用你自己的口吻說一句邀約的話（${INVITE_MESSAGE_MAX} 字內，繁體中文台灣用語）。`;
  const ask = pick.kind === "special"
    ? specialAsk
    : pick.kind === "online"
    ? `${agreedMeetingCounts(characterId) ? `你和${userName}相隔兩地，這次只約線上的事` : `你和${userName}沒辦法實體見面`}。你想主動約${userName}一起做一件線上的事（例如視訊吃飯、一起看同一部影片、同時看同一部電影、一起熬夜讀書、寫一封信）。今天是 ${today}。挑一個明天起 7 天內的日子，place 寫要一起做的事（${INVITE_PLACE_MAX} 字內），並用你自己的口吻說一句邀約的話（${INVITE_MESSAGE_MAX} 字內，繁體中文台灣用語）。不要提到見面、出門或去對方那裡。`
    : `你想主動約${userName}出門走走。今天是 ${today}。挑一個明天起 7 天內的日子與一個具體地點（${INVITE_PLACE_MAX} 字內），並用你自己的口吻說一句邀約的話（${INVITE_MESSAGE_MAX} 字內，繁體中文台灣用語）。`;
  const system = [
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    exampleDialogueSection(character, userName),
    ask,
    ...(await inviteContextLines(characterId, now, userName)),
    shortTalkAndRested(characterId, userName),
    '只輸出 JSON，不要說明、不要程式碼框：{"place":"地點","when":"YYYY-MM-DD HH:MM","message":"邀約的話"}',
    "when 一定要寫幾點幾分（24 小時制），和邀約的話裡說的時間一致；禁止只寫日期。",
    zones ? `你們兩邊時間不同：${userName}那邊現在是 ${formatZonedPromptTimestamp(now, her)}，你那邊現在是 ${formatZonedPromptTimestamp(now, his)}。when 寫${userName}那邊的日期和時間；邀約的話裡只講這一個時間，並說清楚是${userName}那邊的。日程寫的是你那邊的時間，先換算再挑，兩邊都要是醒著的時候。` : "",
    // 現實世界（世界觀、能不能見面、所在地、天氣）：約的地點和方式要對得上；放最後，空一行自成一段
    appRealWorldSection({ characterId, characterName: character.name, characterTimeZone: character.timeZone, userName }),
  ].filter(Boolean).join("\n");

  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: system },
      { role: "user", content: toneAfter(recentSent ? `最近的對話：\n${recentSent}` : "（最近沒有對話）") },
    ],
    { temperature: 0.9, max_tokens: 300, label: character.name },
  );
  const parsed = result.content ? parseInviteOutput(result.content, herNow) : null;
  // 等回答的時候她可能已經關掉邀約
  if (!parsed || isCharacterGone(characterId) || getInviteInterval(characterId) === 0) return false;
  const online = pick.kind === "online" || (pick.kind === "special" && parsed.online === true);

  const invite: FloatInvite = {
    id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    characterId,
    place: parsed.place,
    date: parsed.date,
    time: parsed.time,
    message: parsed.message,
    createdAt: now.toISOString(),
    status: "pending",
    ...(online ? { online: true } : {}),
    ...(zones ? { zones } : {}),
  };
  // 先落庫再推訊息；推訊息前重讀一次，避免兩個分頁同時送出
  if (loadFloatInvites().some(i => i.characterId === characterId && now.getTime() - Date.parse(i.createdAt) < 60 * 1000)) return false;
  saveFloatInvites([...loadFloatInvites(), invite]);
  pushChatMessage({
    sessionId: session.id,
    role: "assistant",
    content: `${parsed.message}\n${online ? "💻" : "📍"} ${parsed.place}・${whenText(invite, userName, character.name)}`,
    mediaData: { floatInviteId: invite.id },
  });
  window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
  return true;
}

/**
 * 一次檢查：畫面可見時由排程呼叫。每次最多處理一個角色（最近聊過、符合條件者），
 * 今天已擲過骰就不再擲，所以不會連打模型。
 */
export async function maybeSendFloatInvite(now: Date = new Date()): Promise<void> {
  if (typeof window === "undefined" || running || isAutoApiPaused()) return;
  running = true;
  try {
    const invites = loadFloatInvites();
    const prefs = loadInvitePrefs();
    const state = readJson<Record<string, string>>(FLOAT_INVITE_STATE_KEY, {});
    const today = localDateString(now);
    const cutoff = now.getTime() - INVITE_RECENT_DAYS * 24 * 60 * 60 * 1000;
    const eligible = loadChatSessions()
      .filter(s => !s.isGroup && s.contactId && Date.parse(s.updatedAt || "") >= cutoff)
      .map(s => s.contactId)
      .filter(id => {
        if (!canInvite(id)) return false;
        const days = isInterval(prefs[id]) ? prefs[id] : INVITE_DEFAULT_INTERVAL;
        if (days === 0) return false;
        if (state[id] === today) return false;
        const mine = invites.filter(i => i.characterId === id);
        if (mine.some(i => i.status === "pending" && i.date >= today)) return false;
        const last = mine.reduce((max, i) => Math.max(max, Date.parse(i.createdAt) || 0), 0);
        if (last && now.getTime() - last < days * 24 * 60 * 60 * 1000) return false;
        const hour = characterHour(id, now);
        if (hour < INVITE_HOUR_FROM || hour >= INVITE_HOUR_TO) return false;
        // 白天也可能在睡（夜班）或在繁忙行程：那時不會傳邀約
        return !characterRestingAt(id, now.getTime());
      });
    const characterId = getMostRecentCharacterId(eligible);
    if (!characterId) return;
    // 今天這個角色的骰子只擲一次（無論結果），生成失敗也不重試
    kvSet(FLOAT_INVITE_STATE_KEY, JSON.stringify({ ...state, [characterId]: today }));
    if (Math.random() >= INVITE_CHANCE) return;
    try {
      await generateInvite(characterId, now);
    } catch (err) {
      console.warn("[float-invites] generate failed", err);
    }
  } finally {
    running = false;
  }
}
