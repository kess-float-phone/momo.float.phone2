// lib/group-aftertalk.ts — 群聊告一段落後，群裡某個角色私下來找使用者，講剛才群裡的事。
// 這裡只管設定、用了幾次、要不要傳、傳給模型的那段話；真的送出在 follow-up-service（跟其他背景回覆同一條路）。
// 要不要傳全在本機判斷，不花 API；決定要傳才用 1 次。
import { neutralCallEnd } from "./call-marker";
import { isAutoApiPaused } from "./auto-api-pause";
import { getPresence } from "./char-presence";
import { loadCharacters } from "./character-storage";
import { getActiveChatSessionId, loadAllFollowUpSchedules, loadChatMessages, loadChatSessions, type ChatMessage, type ChatSession } from "./chat-storage";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { isGenerationRunning } from "./generation-runs";
import { isCharacterGone } from "./gone";
import { isGroupExtraId } from "./group-extras";
import { presenceIn } from "./group-membership";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { characterRestingAt } from "./proactive-timing";
import { isWithinPushQuietHours } from "./push-client";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";

export const GROUP_AFTERTALK_KEY = "float_group_aftertalk_v1";
registerKvMigration(GROUP_AFTERTALK_KEY);
export const AFTERTALK_CAP = 2;
export const AFTERTALK_CAP_MAX = 10;

const MIN = 60_000;
const DAY = 86_400_000;
/** 群裡停這麼久才算告一段落；停太久就不再提 */
const QUIET_MS = 10 * MIN;
const STALE_MS = 3 * 60 * MIN;
/** 中間隔超過這麼久，前面的就不算同一段 */
const BREAK_MS = 45 * MIN;
/** 這一段至少幾則、使用者至少說幾則、他自己至少說幾則，才值得私下再講 */
const MIN_LINES = 12;
const MIN_USER = 2;
const MIN_OWN = 3;
/** 這段時間內私聊過就算正在聊 */
const PRIVATE_RECENT_MS = 30 * MIN;
/** 只看最後這幾則；帶給模型的再少一點 */
const TAIL = 200;
const PROMPT_LINES = 40;
const KEEP_USED = 200;

export type AftertalkUse = { groupId: string; characterId: string; at: number };
type Store = { on?: string[]; cap?: number; used?: AftertalkUse[] };

function read(): Store {
  try {
    const saved: unknown = JSON.parse(kvGet(GROUP_AFTERTALK_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Store : {};
  } catch { return {}; }
}
const write = (change: Partial<Store>): void => kvSet(GROUP_AFTERTALK_KEY, JSON.stringify({ ...read(), ...change }));
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
const uses = (value: unknown): AftertalkUse[] => Array.isArray(value) ? value.filter(item => item && typeof item.groupId === "string" && Number.isFinite(item.at)) : [];

/** 沒設過就是關 */
export const isAftertalkOn = (characterId: string): boolean => strings(read().on).includes(characterId);
export function setAftertalkOn(characterId: string, on: boolean): void {
  const rest = strings(read().on).filter(id => id !== characterId);
  write({ on: on ? [...rest, characterId] : rest });
}
export function getAftertalkCap(): number {
  const cap = read().cap;
  return Number.isInteger(cap) && cap! >= 1 && cap! <= AFTERTALK_CAP_MAX ? cap! : AFTERTALK_CAP;
}
export function setAftertalkCap(cap: number): void {
  if (Number.isInteger(cap) && cap >= 1 && cap <= AFTERTALK_CAP_MAX) write({ cap });
}

// 兩個分頁各有自己的一份存檔：用掉的次數另外記在兩邊都看得到的地方，另一邊才不會再傳一次
const SHARED_KEY = "float_group_aftertalk_used_v1";
function sharedUses(): AftertalkUse[] {
  try { return uses(JSON.parse(window.localStorage.getItem(SHARED_KEY) ?? "[]")); } catch { return []; }
}
function saveShared(list: AftertalkUse[]): void {
  try { window.localStorage.setItem(SHARED_KEY, JSON.stringify(list)); } catch { /* 存不了就只靠自己這份 */ }
}
const same = (a: AftertalkUse, b: AftertalkUse) => a.groupId === b.groupId && a.at === b.at;
export function aftertalkUses(): AftertalkUse[] {
  const own = uses(read().used);
  return [...own, ...sharedUses().filter(item => !own.some(mine => same(mine, item)))].sort((a, b) => a.at - b.at);
}
/** 送出前就記：失敗也算用過，不會重送 */
export function markAftertalkUsed(use: AftertalkUse): void {
  const list = [...aftertalkUses(), use].slice(-KEEP_USED);
  write({ used: list });
  saveShared(list);
}
/** 別的分頁正在回這個人、根本沒有送出：不算用過 */
export function unmarkAftertalkUsed(use: AftertalkUse): void {
  write({ used: uses(read().used).filter(item => !same(item, use)) });
  saveShared(sharedUses().filter(item => !same(item, use)));
}
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
export const aftertalkUsedLately = (days: number, now = Date.now()): number => aftertalkUses().filter(item => item.at > now - days * DAY && item.at <= now).length;

/** 說出口的部分：內心和狀態只有本人知道 */
const spoken = (msg: ChatMessage): string => (msg.role === "assistant" ? stripStateAndInnerForPrompt(msg.content || "") : msg.content || "").trim();
/** 群裡大家都看得到的話；收回的、系統和工具的、只有內心的都不算 */
const isTalk = (msg: ChatMessage) => (msg.role === "user" || msg.role === "assistant") && !msg.isRetracted
  && !["tool_call", "tool_result", "tool_notice", "system_instruction"].includes(msg.mediaType ?? "") && Boolean(msg.mediaType || spoken(msg));

/** 剛結束的那一段；還沒停、停太久、太短就回空的 */
function lastStretch(group: ChatSession, now: number): ChatMessage[] {
  const talk = loadChatMessages(group.id, TAIL).filter(isTalk);
  const last = talk[talk.length - 1];
  const quiet = last ? now - Date.parse(last.createdAt) : NaN;
  if (!(quiet >= QUIET_MS && quiet <= STALE_MS)) return [];
  let start = talk.length - 1;
  while (start > 0 && Date.parse(talk[start].createdAt) - Date.parse(talk[start - 1].createdAt) <= BREAK_MS) start -= 1;
  return talk.slice(start);
}

const worth = (lines: readonly ChatMessage[], characterId: string) => lines.length >= MIN_LINES
  && lines.filter(msg => msg.role === "user").length >= MIN_USER
  && lines.filter(msg => msg.role === "assistant" && msg.senderCharacterId === characterId).length >= MIN_OWN;

const nameOf = (characterId: string) => loadCharacters().find(item => item.id === characterId)?.name ?? "";
/** 他在場時看得到的那幾則 */
function seenBy(group: ChatSession, characterId: string, lines: readonly ChatMessage[]): ChatMessage[] {
  const present = presenceIn(group, loadChatMessages(group.id), characterId, nameOf(characterId));
  return lines.filter(msg => present(msg.createdAt));
}

/** 他現在方便、你們也沒有正在私聊 */
function canReachOut(session: ChatSession, now: number): boolean {
  if (session.isBlacklisted || getActiveChatSessionId() === session.id || isGenerationRunning(`chat:${session.id}`)) return false;
  if (loadAllFollowUpSchedules().some(item => item.sessionId === session.id)) return false;
  if (characterRestingAt(session.contactId, now) || getPresence(session.contactId, new Date(now))?.status === "busy") return false;
  const isSaid = (msg: ChatMessage) => (msg.role === "user" || msg.role === "assistant") && !msg.isRetracted;
  // 最後 40 則都是通知時才往前找，不然會漏掉還沒回的那句
  const last = loadChatMessages(session.id, 40).filter(isSaid).pop() ?? loadChatMessages(session.id).filter(isSaid).pop();
  // 最後一句是使用者說的：他欠的是回覆，不是另外起頭
  return !last || (last.role !== "user" && now - Date.parse(last.createdAt) >= PRIVATE_RECENT_MS);
}

function hasChatApi(characterId: string): boolean {
  const id = resolveBinding(loadBindingConfig(), characterId, "chat").apiConfigId;
  return Boolean(id && loadApiConfigs().some(item => item.id === id));
}

export type AftertalkPlan = { groupId: string; characterId: string; sessionId: string };

/** 現在該不該有人私下來找。全在本機看，不花 API；沒開或今天用滿了，連訊息都不讀 */
export function planAftertalk(now = Date.now()): AftertalkPlan | null {
  if (isAutoApiPaused()) return null;
  const on = strings(read().on);
  if (!on.length) return null;
  if (isWithinPushQuietHours(now) || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;
  const used = aftertalkUses(), today = used.filter(item => sameDay(item.at, now));
  if (today.length >= getAftertalkCap()) return null;
  const sessions = loadChatSessions();
  for (const group of sessions) {
    // 圍觀的群使用者不在裡面，他不會知道使用者看得到
    if (!group.isGroup || group.isSpectator || today.some(item => item.groupId === group.id)) continue;
    const members = on.filter(id => group.participantIds?.includes(id));
    // 先用群的更新時間擋掉大部分的群，不必每分鐘讀訊息
    if (!members.length || !(now - Date.parse(group.updatedAt) <= STALE_MS) || isGenerationRunning(`chat:${group.id}`)) continue;
    const lines = lastStretch(group, now);
    if (lines.length < MIN_LINES) continue;
    const latest = used.filter(item => item.groupId === group.id).pop(), before = latest?.characterId;
    // 這一段已經有人私下說過：過了半夜 12 點也不再排
    if (latest && latest.at >= Date.parse(lines[0].createdAt)) continue;
    const people = members.flatMap(characterId => {
      const session = sessions.find(item => !item.isGroup && item.contactId === characterId);
      if (!session || isCharacterGone(characterId) || !hasChatApi(characterId) || !canReachOut(session, now)) return [];
      const seen = seenBy(group, characterId, lines);
      if (!worth(seen, characterId)) return [];
      const name = nameOf(characterId);
      const own = seen.filter(msg => msg.senderCharacterId === characterId).length;
      const named = seen.filter(msg => msg.senderCharacterId !== characterId && name && msg.content?.includes(name)).length;
      return [{ characterId, sessionId: session.id, score: own + named * 2 }];
    });
    // 上次就是他：這次先讓別人
    const next = people.sort((a, b) => Number(a.characterId === before) - Number(b.characterId === before) || b.score - a.score)[0];
    if (next) return { groupId: group.id, characterId: next.characterId, sessionId: next.sessionId };
  }
  return null;
}

/** 每次都帶的規則。只寫規則，不放例句 */
export const AFTERTALK_RULES = [
  "- 只挑一件你自己真的有感覺的：看不慣的、覺得好笑的、在意的，或在群裡沒說出口的話。",
  "- 用什麼情緒、講多直接，照你的人設、你們的關係和你此刻的心情。吃醋不是預設：只有你的個性會在意、剛才也真的有那樣的事才可以。之前私下找對方時用過的情緒和開頭，這次換掉。",
  "- 對方剛才也在群裡，都看到了。禁止重述經過，禁止整理或總結，禁止逐一評論每個人，禁止說明你為什麼傳這則。",
  "- 你只知道上面這些群裡大家都看得到的話，加上你自己跟對方的私聊。禁止提到、猜測或暗示群裡其他人私下跟對方說過什麼。有人收回的訊息，內容你不知道，禁止猜。",
  "- 像平常私下打字，一到三則短訊息。禁止傳照片、語音條、打電話、發動態、用任何動作或工具，也禁止說自己傳了。",
];

/** 附在他私聊提示詞最後的那一段。lines 是「[名字]: 內容」 */
export function buildAftertalkPrompt(input: { groupName: string; userName: string; groupUserName?: string; lines: readonly string[] }): string {
  const { userName, groupUserName } = input;
  return [
    "<group_aftertalk_instruction>",
    `群聊「${input.groupName}」剛才告一段落。這是你在群裡看到的：`,
    ...input.lines,
    ...(groupUserName && groupUserName !== userName ? [`（群裡的${groupUserName}就是${userName}。）`] : []),
    "",
    `現在你私下傳訊息給${userName}，說剛才群裡的事。這裡只有你們兩個，群裡其他人看不到。`,
    ...AFTERTALK_RULES,
    "- 內容照 chat_output_format 的格式。",
    "</group_aftertalk_instruction>",
  ].join("\n");
}

/** 照現在的設定還能不能傳：他還在群裡、不是圍觀、他的開關還開著 */
function wantedGroup(plan: AftertalkPlan): ChatSession | null {
  const group = loadChatSessions().find(item => item.id === plan.groupId);
  return group?.participantIds?.includes(plan.characterId) && !group.isSpectator && isAftertalkOn(plan.characterId) ? group : null;
}
export const isAftertalkWanted = (plan: AftertalkPlan): boolean => Boolean(wantedGroup(plan));

/** 送出前才組：等模組載好才讀設定和訊息，剛關掉、剛收回的不會帶到。已經不成一段就回空字串 */
export async function aftertalkPromptFor(plan: AftertalkPlan, now = Date.now()): Promise<string> {
  const { groupTopicLines } = await import("./group-chat-engine");
  const group = wantedGroup(plan);
  if (!group?.participantIds) return "";
  const seen = seenBy(group, plan.characterId, lastStretch(group, now));
  if (!worth(seen, plan.characterId)) return "";
  const userName = resolveUserIdentity(plan.characterId, "chat")?.name?.trim() || "對方";
  const groupUserName = resolveUserIdentity(undefined, "group_chat")?.name?.trim() || userName;
  // 內心和狀態只有本人知道，不能給別人看
  const open = seen.slice(-PROMPT_LINES).map(msg => ({ ...msg, content: neutralCallEnd(msg, stripStateAndInnerForPrompt(msg.content || "")) }))
    .filter(msg => msg.content.trim() || (msg.mediaType && !isGroupExtraId(msg.senderCharacterId)));
  return buildAftertalkPrompt({ groupName: group.groupName || "群聊", userName, groupUserName, lines: groupTopicLines(open, group.participantIds, groupUserName).map(line => line.text) });
}
