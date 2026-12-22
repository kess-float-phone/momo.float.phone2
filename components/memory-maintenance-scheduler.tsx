"use client";

import { useEffect } from "react";

const CHECK_EVERY_MS = 10 * 60_000;

/**
 * 看不見的元件，掛在 App 最外層：打開 App 後閒下來時，以及之後每 10 分鐘檢查一次，
 * 距離上次超過一小時就在背景整理記憶房間（不呼叫模型，見 lib/memory-maintenance）。
 */
export function MemoryMaintenanceScheduler() {
  useEffect(() => {
    let cancelled = false;
    const runWhenIdle = () => {
      const go = () => {
        if (cancelled) return;
        // 用到才載入，不加重開 App 的負擔
        void import("@/lib/memory-maintenance")
          .then(mod => mod.runMemoryMaintenanceIfDue())
          .catch(() => undefined);
      };
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(go, { timeout: 8000 });
      else window.setTimeout(go, 3000);
    };
    // 開 App 後先等一下，讓畫面與資料先載好
    const first = window.setTimeout(runWhenIdle, 15_000);
    const timer = window.setInterval(runWhenIdle, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
