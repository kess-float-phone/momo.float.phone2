// 漫卷正在寫回應的章節。離開再進來畫面會重新建立，靠這裡知道還在寫，不會再送一次（一次就是一次模型呼叫）。
import { useCallback, useSyncExternalStore } from "react";
import { beginGenerationRun } from "./generation-runs";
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
