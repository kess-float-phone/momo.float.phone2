// 漫卷正在寫回應的章節。離開再進來畫面會重新建立，靠這裡知道還在寫，不會再送一次（一次就是一次模型呼叫）。
import { useCallback, useSyncExternalStore } from "react";
import { beginGenerationRun, claimAcrossTabs, isGenerationRunning, isOtherTabWriting, listGenerationRuns } from "./generation-runs";
import type { VnMessage } from "./vn-types";

/** 同時登記在全站的「正在寫」名單：這時不會自動重新整理 */
const running = new Map<string, () => void>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

/** 已經在寫就回傳 false，呼叫方不可再送 */
export function beginVnReply(key: string): boolean {
  if (running.has(key)) return false;
  running.set(key, beginGenerationRun(`vn-reply:${key}`));
  emit();
  return true;
}

export function endVnReply(key: string): void {
  const end = running.get(key);
  if (!end) return;
  running.delete(key);
  end();
  emit();
}

/** 這個分頁正在等別的分頁那把鎖：畫面重新建立也不能再送 */
const claiming = new Set<string>();

/**
 * 寫使用者那句之前先佔位：同一章一次只送一份（含別的分頁，遇到會先問）。
 * null＝這裡已經在送。沒有瀏覽器鎖時直接回放開的函式，不必等。
 */
export function claimVnReply(key: string): (() => void) | Promise<(() => void) | null> | null {
  if (running.has(key) || claiming.has(key)) return null;
  if (typeof navigator === "undefined" || !(navigator as { locks?: unknown }).locks) return () => undefined;
  claiming.add(key);
  return claimAcrossTabs(`vn-reply:${key}`, { ask: true }).finally(() => claiming.delete(key));
}

const writeLock = (sessionId: string) => `vn-write:${sessionId}`;

/** 寫回應的時候拿著：別的分頁要刪這一篇時看得到。拿不到也照常寫 */
export async function holdVnWriting(sessionId: string): Promise<() => void> {
  return (await claimAcrossTabs(writeLock(sessionId)).catch(() => null)) ?? (() => undefined);
}

/** 這幾篇有沒有哪一章正在寫、正在整理總結（這裡或別的分頁） */
export async function isVnWriting(sessionIds: string[]): Promise<boolean> {
  const here = () => sessionIds.some(id => isGenerationRunning(`vn-summary:${id}`) || listGenerationRuns(`vn-reply:${id}:`).length > 0);
  for (const id of sessionIds) {
    if (here() || await isOtherTabWriting(writeLock(id)) || await isOtherTabWriting(`vn-summary:${id}`)) return true;
  }
  return here();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useVnReplyRunning(key: string): boolean {
  return useSyncExternalStore(subscribe, useCallback(() => running.has(key), [key]), () => false);
}

/** 最後一則是使用者寫的：還沒有回應，可以直接再試，不必重送那句 */
export function isAwaitingVnReply(messages: Pick<VnMessage, "role">[]): boolean {
  return messages[messages.length - 1]?.role === "user";
}
