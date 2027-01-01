// lib/proactive-log.ts — 最近 20 次主動訊息：幾點、哪一種、哪個聊天、有沒有放進去、沒放進去的原因。
// 通知跳了卻找不到訊息時查原因用。不記內容；只存在這台裝置，不進備份。
import { loadCharacters } from "./character-storage";
import { loadChatSessions } from "./chat-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const KEY = "float_proactive_log_v1";
registerKvMigration(KEY);
const MAX = 20;
export const PROACTIVE_LOG_EVENT = "proactive-log-changed";

const KINDS = {
  followup: "沒回時追著傳", idle_wake: "冷場", user_timed_wake: "定時訊息", timed_wake: "他約好再來", said_wake: "說了晚點就會來",
  random_visit: "隨機找你", period_care: "經期關心", reply: "關著 App 時的回覆",
} as const;
export type ProactiveKind = keyof typeof KINDS;
export type ProactiveNote = { id: string; /** ISO 時間 */ at: string; kind: ProactiveKind; sessionId?: string; characterId?: string; placed: boolean; note?: string };

/** 照掛單時的標籤認；舊單沒有標籤就看鍵 */
export function proactiveKind(tags: readonly string[] | undefined, triggerKey: string | null): ProactiveKind {
  const tagged = (Object.keys(KINDS) as ProactiveKind[]).find(kind => tags?.includes(kind));
  if (tagged) return tagged;
  const start = triggerKey?.split(":")[0];
  return start === "idle" ? "idle_wake" : start === "timedwake" ? "timed_wake" : start === "periodcare" ? "period_care" : start === "followup" ? "followup" : "reply";
}

export function loadProactiveLog(): ProactiveNote[] {
  try {
    const saved: unknown = JSON.parse(kvGet(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((item): item is ProactiveNote => Boolean(item) && typeof item.id === "string" && typeof item.at === "string" && item.kind in KINDS) : [];
  } catch { return []; }
}

/** 同一則再記就換成最新的結果。回她訊息的那種放得進去就不記，免得把主動的擠掉 */
export function noteProactive(note: ProactiveNote): void {
  if (note.kind === "reply" && note.placed) return;
  const list = loadProactiveLog(), old = list.find(item => item.id === note.id);
  if (old && old.placed === note.placed && old.note === note.note) return;
  const characterId = note.characterId ?? loadChatSessions().find(item => item.id === note.sessionId)?.contactId;
  const next = [...list.filter(item => item.id !== note.id), { ...note, characterId }].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX);
  kvSet(KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROACTIVE_LOG_EVENT));
}

/** 手機自己送的那幾種 */
export function noteLocalProactive(kind: ProactiveKind, sessionId: string, placed: boolean, note?: string): void {
  const at = new Date().toISOString();
  noteProactive({ id: `local_${at}_${sessionId}_${kind}`, at, kind, sessionId, placed, note });
}

export type ProactiveLine = { id: string; who: string; what: string; placed: boolean };
/** 畫面上的一行 */
export function proactiveLines(now = new Date()): ProactiveLine[] {
  const names = new Map(loadCharacters().map(item => [item.id, item.name]));
  return loadProactiveLog().map(item => {
    const at = new Date(item.at), day = at.toDateString() === now.toDateString() ? "今天" : `${at.getMonth() + 1}月${at.getDate()}日`;
    const time = `${day} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    const result = item.note ?? (item.placed ? "放進聊天了" : "沒有放進去");
    return { id: item.id, who: (item.characterId && names.get(item.characterId)) || (item.characterId ? "已刪除的角色" : "認不出是誰"), what: `${time}，${KINDS[item.kind]}。${result}`, placed: item.placed };
  });
}
