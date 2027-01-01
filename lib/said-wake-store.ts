// lib/said-wake-store.ts — 「說了晚點就會來」的設定：哪幾位關掉、哪幾句已經用過。排好的時間在 timed-wake-storage，跟稍後主動聯絡同一份。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const SAID_WAKE_KEY = "float_said_wake_v1";
registerKvMigration(SAID_WAKE_KEY);
const KEEP_DONE = 200;

/** 來過、或她在清單刪掉的那一句：不再記一次。came＝真的來了 */
export type SaidWakeDone = { messageId: string; sessionId: string; at: number; came?: true };
type Store = { off?: string[]; on?: string[]; done?: SaidWakeDone[] };

function read(): Store {
  try {
    const saved: unknown = JSON.parse(kvGet(SAID_WAKE_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Store : {};
  } catch { return {}; }
}
const write = (change: Partial<Store>): void => kvSet(SAID_WAKE_KEY, JSON.stringify({ ...read(), ...change }));
const list = (name: "off" | "on"): string[] => { const saved = read()[name]; return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : []; };

/** 新角色和現有角色都有明確的值（proactive-defaults）；沒有的只剩舊備份還原的，照舊當作開 */
export const isSaidWakeOn = (characterId: string): boolean => !list("off").includes(characterId);
export function setSaidWakeOn(characterId: string, on: boolean): void {
  const without = (name: "off" | "on") => list(name).filter(id => id !== characterId);
  write(on ? { off: without("off"), on: [...without("on"), characterId] } : { off: [...without("off"), characterId], on: without("on") });
}
export function saidWakeDone(): SaidWakeDone[] {
  const { done } = read();
  return Array.isArray(done) ? done.filter(item => item && typeof item.messageId === "string" && typeof item.sessionId === "string" && Number.isFinite(item.at)) : [];
}
export function markSaidWakeDone(item: SaidWakeDone): void {
  write({ done: [...saidWakeDone().filter(old => old.messageId !== item.messageId), item].slice(-KEEP_DONE) });
}
