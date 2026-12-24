"use client";

import { useEffect } from "react";

import { isCloudBackupConfigured, loadCloudBackupConfig } from "@/lib/cloud-backup/config";
import { loadCloudBackupState, runCloudBackup } from "@/lib/cloud-backup/engine";

// Module-level guard so overlapping timers/mounts never run two backups at once.
let backupRunning = false;
// 自動備份失敗時提示一次；之後每 5 分鐘重試若仍失敗，6 小時內不重複提示。
let lastFailureNoticeAt = 0;
const FAILURE_NOTICE_INTERVAL_MS = 6 * 3600_000;

/**
 * Invisible component that drives auto cloud backup. Mounted once at the app
 * root. It checks every few minutes whether a backup is due (per the user's
 * interval) and, when idle, runs an incremental backup in the background. The
 * engine skips when nothing changed and processes module-by-module with awaits,
 * so it stays off the critical path and doesn't freeze the UI.
 */
export function CloudBackupScheduler() {
  useEffect(() => {
    let cancelled = false;

    const runWhenIdle = (fn: () => void) => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(() => fn(), { timeout: 4000 });
      } else {
        window.setTimeout(fn, 400);
      }
    };

    const tick = () => {
      // 沒網路時不試：一定失敗，還會跳「備份失敗」；連上後馬上補
      if (cancelled || backupRunning || navigator.onLine === false) return;
      const config = loadCloudBackupConfig();
      if (!config.enabled || !isCloudBackupConfigured(config)) return;

      const state = loadCloudBackupState();
      const dueMs = config.intervalHours * 3600_000;
      const last = state.lastCreatedAt ? Date.parse(state.lastCreatedAt) : 0;
      if (Number.isFinite(last) && last > 0 && Date.now() - last < dueMs) return;

      runWhenIdle(async () => {
        if (cancelled || backupRunning) return;
        backupRunning = true;
        try {
          // Cloud uploads are chunked, so large media is fine — always back up in full.
          await runCloudBackup(config, { excludeMedia: false });
        } catch (error) {
          // 狀態頁仍會記下失敗原因；這裡另外跳一則提示，免得備份默默停掉都不知道
          if (Date.now() - lastFailureNoticeAt > FAILURE_NOTICE_INTERVAL_MS) {
            lastFailureNoticeAt = Date.now();
            const reason = error instanceof Error && error.message ? `（${error.message.slice(0, 60)}）` : "";
            window.dispatchEvent(new CustomEvent("global-notice", {
              detail: `雲端自動備份失敗${reason}，可到「資料管理」查看`,
            }));
          }
        } finally {
          backupRunning = false;
        }
      });
    };

    const interval = window.setInterval(tick, 5 * 60_000);
    const initial = window.setTimeout(tick, 30_000);
    window.addEventListener("online", tick);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.clearTimeout(initial);
      window.removeEventListener("online", tick);
    };
  }, []);

  return null;
}
