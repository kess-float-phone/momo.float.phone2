"use client";

import { useEffect } from "react";

import { bgSetTimeout } from "@/lib/bg-timer";
import { hydrateKvDb } from "@/lib/kv-db";
import { processBridgeItem } from "@/lib/reality-bridge/engine";
import { bridgeConnection, loadBridgeSettings, pullBridgeInbox } from "@/lib/reality-bridge/storage";

export const REALITY_BRIDGE_FEED_UPDATED_EVENT = "reality-bridge-feed-updated";

let pollRunning = false;

async function pollOnce(force = false): Promise<number> {
  if (pollRunning) return 0;
  pollRunning = true;
  try {
    await hydrateKvDb();
    const settings = loadBridgeSettings();
    /* force = 使用者手動點重新整理，是明確意圖，不受自動接收開關限制 */
    if (!settings.enabled && !force) return 0;
    const { config, ready } = bridgeConnection();
    if (!ready) return 0;
    const items = await pullBridgeInbox(config);
    for (const item of items) {
      await processBridgeItem(item);
    }
    if (items.length > 0 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(REALITY_BRIDGE_FEED_UPDATED_EVENT));
    }
    return items.length;
  } catch (err) {
    console.warn("[現實橋] 輪詢失敗", err);
    return 0;
  } finally {
    pollRunning = false;
  }
}

/** 手動觸發一次拉取（現實橋 APP 的「立即同步」按鈕用），無視自動接收開關。 */
export async function pollRealityBridgeNow(): Promise<number> {
  return pollOnce(true);
}

/** 隱形排程器：掛在 main-app 裡，小手機開啟期間按間隔輪詢收件箱。 */
export function RealityBridgeScheduler() {
  useEffect(() => {
    let cancelTimer: (() => void) | null = null;
    let disposed = false;

    const schedule = () => {
      if (disposed) return;
      const seconds = loadBridgeSettings().pollSeconds;
      // Worker 定時器：iOS 後臺會凍結主執行緒 setTimeout（即使音訊保活讓程序活著），
      // 與追問/日記/朋友圈等後臺服務同款走 bg-timer，保活期間後臺照常輪詢
      cancelTimer = bgSetTimeout(async () => {
        await pollOnce();
        schedule();
      }, Math.max(10, seconds) * 1000);
    };

    const cancelStartDelay = bgSetTimeout(() => {
      void pollOnce();
      schedule();
    }, 2000);

    // iOS PWA 從後臺恢復時 focus 不一定觸發，visibilitychange/pageshow 兜底：
    // 一回到小手機就立刻收取積壓事件
    const onResume = () => { void pollOnce(); };
    const onVisible = () => { if (document.visibilityState === "visible") void pollOnce(); };
    window.addEventListener("focus", onResume);
    window.addEventListener("pageshow", onResume);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      cancelStartDelay();
      if (cancelTimer) cancelTimer();
      window.removeEventListener("focus", onResume);
      window.removeEventListener("pageshow", onResume);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
