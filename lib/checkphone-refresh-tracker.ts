// Tracks in-flight check-phone refreshes by key (e.g. `${characterId}:weibo`)
// at module scope, so that navigating away mid-refresh and back still shows the
// spinning indicator and picks up the result when the background request lands.
// Page state alone can't do this: switching apps unmounts the page, dropping its
// local `loading` while the async generate keeps running.

import { useCallback, useEffect, useReducer, useRef, type Dispatch, type SetStateAction } from "react";

import type { CheckPhoneAppId, CheckPhoneSnapshot } from "./checkphone-config";
import { loadPhoneSnapshot } from "./checkphone-storage";
import { beginGenerationRun } from "./generation-runs";

type Listener = () => void;

/** 值是收尾用的函式：同時登記在全站的「正在寫」名單，這時不會自動重新整理 */
const inFlight = new Map<string, () => void>();
/** 離開頁面後才失敗的原因，回來時拿一次 */
const failures = new Map<string, string>();
const listeners = new Set<Listener>();

export function isCheckPhoneRefreshing(key: string): boolean {
  return inFlight.has(key);
}

export function beginCheckPhoneRefresh(key: string): void {
  if (inFlight.has(key)) return;
  failures.delete(key);
  inFlight.set(key, beginGenerationRun(`checkphone:${key}`));
  emit();
}

export function endCheckPhoneRefresh(key: string, failure?: string): void {
  const end = inFlight.get(key);
  if (!end) return;
  inFlight.delete(key);
  if (failure) failures.set(key, failure);
  end();
  emit();
}

export function takeCheckPhoneFailure(key: string): string | null {
  const message = failures.get(key) ?? null;
  failures.delete(key);
  return message;
}

export function subscribeCheckPhoneRefresh(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      /* ignore listener errors */
    }
  }
}

/**
 * Drop-in replacement for `useState(false)` driving a check-phone page's
 * `loading` flag, but backed by the module-level tracker keyed by
 * `${characterId}:${appId}`. Because the state lives outside the component:
 *   - re-entering a page mid-refresh keeps the spinner turning;
 *   - when a background refresh (possibly started by a now-unmounted instance)
 *     finishes, the freshly-saved snapshot is reloaded via `onSnapshot`.
 * `handleRefresh` keeps calling `setLoading(true/false)` exactly as before.
 */
export function useCheckPhoneRefresh<T>(
  characterId: string,
  appId: CheckPhoneAppId,
  onSnapshot: Dispatch<SetStateAction<CheckPhoneSnapshot<T> | null>>,
  onFailure?: (message: string) => void,
): [boolean, (loading: boolean, failure?: string) => void] {
  const key = `${characterId}:${appId}`;
  const [, force] = useReducer((count: number) => count + 1, 0);
  const loading = isCheckPhoneRefreshing(key);
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  const onFailureRef = useRef(onFailure);
  onFailureRef.current = onFailure;
  const wasLoading = useRef(loading);

  useEffect(() => subscribeCheckPhoneRefresh(() => force()), []);

  useEffect(() => {
    if (wasLoading.current && !loading) {
      // A refresh just ended (here or in another mount) → pull the latest snapshot.
      void loadPhoneSnapshot<T>(characterId, appId).then((latest) => onSnapshotRef.current(latest));
    }
    wasLoading.current = loading;
    if (loading) return;
    // 頁面自己進場時會先清掉錯誤，排在那之後再放上來
    let cancelled = false;
    queueMicrotask(() => {
      const failure = cancelled ? null : takeCheckPhoneFailure(key);
      if (failure) onFailureRef.current?.(failure);
    });
    return () => { cancelled = true; };
  }, [loading, characterId, appId, key]);

  const setLoading = useCallback(
    (next: boolean, failure?: string) => {
      if (next) beginCheckPhoneRefresh(key);
      else endCheckPhoneRefresh(key, failure);
    },
    [key],
  );

  return [loading, setLoading];
}
