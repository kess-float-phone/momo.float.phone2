// lib/cloud-jobs.ts — 雲端排程的帳：這台掛過哪些、哪些要撤還沒撤成。
// 刪角色、刪聊天、合併聊天、她又說了話，都從這裡撤。雲端回成功才算撤掉；沒成就記著，連上再撤。
// 打開 Float 時對一次：雲端排著、這台已經沒有這個角色或聊天的，撤掉；看不出是這台掛的就留著，可能是另一台裝置的。
import { loadCharacters } from "./character-storage";
import { hydrateChatStorage, isChatStorageHydrated, loadChatSessions, type ChatSession } from "./chat-storage";
import { isCharacterGone } from "./gone";
import { loadIdleReconnectRules } from "./idle-reconnect-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadMenstrualConfig, periodCareIds } from "./menstrual-storage";
import { isPersonalPushCloudActive, pushJobsFetch, readPersonalPushTable } from "./personal-push-cloud";
import { isOnlyPushDevice, peekAccountPushSubscribed } from "./push-client";
import { isRandomVisitOn } from "./random-visits-store";
import { isSaidWakeOn } from "./said-wake-store";
import { loadTimedWakeSchedules, removeTimedWakeSchedule } from "./timed-wake-storage";

/** 只跟這台裝置有關，不進備份：還原到另一台時不能把那台當成這台 */
const CLOUD_JOBS_KEY = "float_cloud_jobs_v1";
registerKvMigration(CLOUD_JOBS_KEY);

type Armed = { characterId: string; sessionId: string; at: number; due: number };
type Book = {
  /** 這台裝置的代號，跟著排程一起送，回來時認得出是誰掛的 */
  device: string;
  /** 從什麼時候開始記帳；更早掛的沒有紀錄 */
  since: number;
  armed: Record<string, Armed>;
  /** 要撤還沒撤成的鍵；結尾是 * 的是整批（同一個開頭） */
  undo: string[];
};

const DAY = 86_400_000;
/** 過了預定時間這麼久就不用再認了 */
const KEEP_ARMED_MS = 30 * DAY;
const RETRY_MS = 60_000;
/** 雲端記的時間比這台晚這麼多，就是別台後來又掛的 */
const SAME_JOB_MS = 5 * 60_000;
const WAIT_TURN_MS = 15_000;

function read(): Book {
  let saved: Partial<Book> = {};
  try { const raw: unknown = JSON.parse(kvGet(CLOUD_JOBS_KEY) ?? "{}"); if (raw && typeof raw === "object" && !Array.isArray(raw)) saved = raw; } catch { /* 壞了就重新記 */ }
  if (typeof saved.device === "string" && Number.isFinite(saved.since)) {
    return { device: saved.device, since: saved.since!, armed: saved.armed && typeof saved.armed === "object" ? saved.armed : {}, undo: Array.isArray(saved.undo) ? saved.undo.filter(item => typeof item === "string") : [] };
  }
  const fresh: Book = { device: Math.random().toString(36).slice(2, 12), since: Date.now(), armed: {}, undo: [] };
  write(fresh);
  return fresh;
}
const write = (book: Book): void => kvSet(CLOUD_JOBS_KEY, JSON.stringify(book));

export const cloudDeviceId = (): string => read().device;

const matches = (target: string, key: string): boolean => target.endsWith("*") ? key.startsWith(target.slice(0, -1)) : key === target;
const enabled = (): boolean => typeof window !== "undefined" && isPersonalPushCloudActive() && peekAccountPushSubscribed() !== false;

/** 掛單前記一筆：回應掉在路上也知道是這台掛的 */
export function noteCloudJob(key: string, job: Omit<Armed, "at">, now = Date.now()): void {
  const book = read();
  const armed = Object.fromEntries(Object.entries(book.armed).filter(([, item]) => item?.due > now - KEEP_ARMED_MS));
  write({ ...book, armed: { ...armed, [key]: { ...job, at: now } } });
}

// ── 同一筆的撤和掛照順序送，慢到的舊單不會蓋掉新的 ──
const turns = new Map<string, Promise<unknown>>();
export function inCloudOrder<T>(key: string, run: () => Promise<T>): Promise<T> {
  const group = key.replace(/\*$/, "").split(":").slice(0, 2).join(":"), before = turns.get(group);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 前一個卡住也不會一直等
  const turn = before ? Promise.race([before, new Promise(resolve => { timer = setTimeout(resolve, WAIT_TURN_MS); })]).finally(() => clearTimeout(timer)) : Promise.resolve();
  const mine = turn.then(run);
  const settled = mine.catch(() => undefined);
  turns.set(group, settled);
  void settled.then(() => { if (turns.get(group) === settled) turns.delete(group); });
  return mine;
}

async function send(target: string): Promise<boolean> {
  const body = target.endsWith("*") ? { triggerPrefix: target.slice(0, -1) } : { triggerKey: target };
  const response = await pushJobsFetch({ method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!response?.ok) return false;
  const book = read();
  write({ ...book, undo: book.undo.filter(item => item !== target), armed: Object.fromEntries(Object.entries(book.armed).filter(([key]) => !matches(target, key))) });
  return true;
}

let retry: ReturnType<typeof setTimeout> | undefined;
/** 沒撤成的再撤一次。key：只撤擋著這一筆的 */
export async function flushCloudUndo(key?: string): Promise<boolean> {
  if (!enabled()) return true;
  const left = read().undo.filter(target => !key || matches(target, key));
  if (!left.length) return true;
  // 為了掛某一筆才撤的，外面已經排好順序了
  const done = await Promise.all(left.map(target => key ? send(target) : inCloudOrder(target, async () => !read().undo.includes(target) || send(target))));
  if (done.includes(false) && !key) retryLater(); else if (!read().undo.length) clearTimeout(retry);
  return !done.includes(false);
}
function retryLater(): void {
  clearTimeout(retry);
  retry = setTimeout(() => void flushCloudUndo(), RETRY_MS);
}

/** 撤掉雲端的排程。都撤成才回 true */
export async function revokeCloudJobs(targets: string[]): Promise<boolean> {
  if (!targets.length || !enabled()) return true;
  const book = read();
  write({ ...book, undo: [...new Set([...book.undo, ...targets])] });
  const done = await Promise.all(targets.map(target => inCloudOrder(target, () => send(target))));
  if (!done.includes(false)) return true;
  retryLater();
  return false;
}

/** 這個聊天排在雲端的全部；在本機的排程拿掉之前叫 */
export function revokeSessionJobs(sessionId: string): Promise<boolean> {
  const session = loadChatSessions().find(item => item.id === sessionId);
  return revokeCloudJobs([
    `followup:${sessionId}:*`, `reply:${sessionId}`, `timedwake:timed_wake_${sessionId}_*`,
    ...loadTimedWakeSchedules().filter(item => item.sessionId === sessionId && !item.id.startsWith(`timed_wake_${sessionId}_`)).map(item => `timedwake:${item.id}`),
    ...loadIdleReconnectRules().filter(item => item.sessionId === sessionId).map(item => `idle:${item.id}:*`),
    ...(session && !session.isGroup ? [`periodcare:${session.contactId}:*`] : []),
  ]);
}

/** 刪角色：他的全部撤掉，本機剩下的定時也拿掉 */
export function revokeCharacterJobs(characterId: string): Promise<boolean> {
  const wakes = loadTimedWakeSchedules().filter(item => item.characterId === characterId);
  const targets = [`periodcare:${characterId}:*`, ...wakes.map(item => `timedwake:${item.id}`), ...loadIdleReconnectRules().filter(item => item.characterId === characterId).map(item => `idle:${item.id}:*`)];
  for (const wake of wakes) removeTimedWakeSchedule(wake.id);
  return revokeCloudJobs(targets);
}

/** 她又說話了：這個聊天還沒觸發、照舊聊天準備的先撤掉。沒掛過就不送 */
export function revokeStaleJobs(sessionId: string): Promise<boolean> {
  return revokeCloudJobs(Object.entries(read().armed).filter(([key, item]) => item.sessionId === sessionId && !key.startsWith("followup:") && item.due > Date.now() - DAY)
    // 冷場的連同雲端自己續排的一起
    .map(([key]) => key.startsWith("idle:") ? `idle:${key.split(":")[1]}:*` : key).filter((key, index, all) => all.indexOf(key) === index));
}

// ── 打開 Float 時對一次 ──
/** 他現在的私聊；同一位有好幾個時用最近聊的那個 */
export function currentRoomOf(characterId: string): ChatSession | undefined {
  return loadChatSessions().filter(item => !item.isGroup && item.contactId === characterId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

function stillWanted(key: string): boolean {
  const [kind, id] = key.split(":"), room = (sessionId: string) => loadChatSessions().some(item => item.id === sessionId);
  if (kind === "idle") { const rule = loadIdleReconnectRules().find(item => item.id === id); return Boolean(rule && !isCharacterGone(rule.characterId) && room(rule.sessionId)); }
  if (kind === "timedwake") { const wake = loadTimedWakeSchedules().find(item => item.id === id); if (wake?.source === "said" && !isSaidWakeOn(wake.characterId) || wake?.source === "random" && !isRandomVisitOn(wake.characterId)) return false; return Boolean(wake && !wake.cancelled && !isCharacterGone(wake.characterId) && room(wake.sessionId)); }
  if (kind === "periodcare") return !isCharacterGone(id) && Boolean(currentRoomOf(id)) && periodCareIds(loadMenstrualConfig()).includes(id);
  if (kind === "followup" || kind === "reply") return room(id);
  return true;
}

/** 聊天和角色都讀進來了才能判斷「沒有了」 */
async function localReady(): Promise<boolean> {
  await hydrateChatStorage();
  return isChatStorageHydrated() && loadCharacters().length > 0;
}

/** 沒有記到是誰掛的舊單：只有這一台在收推送，才算是這台的 */
export async function isOwnLegacy(createdAt: string): Promise<boolean> {
  return Date.parse(createdAt) < read().since && await isOnlyPushDevice();
}

let sweeping: Promise<void> | null = null;
export function sweepCloudJobs(): Promise<void> {
  return sweeping ??= sweep().catch(error => { console.warn("[CloudJobs] sweep skipped:", error); }).finally(() => { sweeping = null; });
}
async function sweep(): Promise<void> {
  if (!enabled() || !await localReady()) return;
  await flushCloudUndo();
  const rows = await readPersonalPushTable<{ trigger_key: string; created_at: string }>("push_jobs?user_id=eq.owner&status=eq.pending&select=trigger_key,created_at&order=created_at.asc&limit=500");
  const { armed } = read(), gone: string[] = [];
  for (const row of rows ?? []) {
    if (typeof row?.trigger_key !== "string" || stillWanted(row.trigger_key)) continue;
    const own = armed[row.trigger_key.replace(/\++$/, "")];
    // 續排的是雲端自己晚一點才建的，只看開頭那一筆是不是這台掛的
    const mine = own ? row.trigger_key.endsWith("+") || Date.parse(row.created_at) <= own.at + SAME_JOB_MS : await isOwnLegacy(row.created_at);
    if (mine) gone.push(row.trigger_key);
  }
  await revokeCloudJobs(gone);
}
