"use client";

// lib/real-world/scheduler.tsx — 畫面可見時每 30 分鐘、以及每次回到前景時，更新一次定位（有開、已授權才會，不跳授權）與天氣快取。
// 回到前景那次由 useVisibleInterval 負責（切回來先跑一次）；聊天每一輪另外由 locationForTurn 重新定位。
import { useEffect } from "react";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { refreshRealWorldWeather } from "./weather";
import { refreshUserLocation } from "./location";
import { loadRealWorldSettings } from "./types";
import { autoImportWeatherAppOnce } from "./migration";

/** 有開定位就先定位（天氣可能要跟著城市），再更新天氣。 */
async function refreshAll(): Promise<void> {
  autoImportWeatherAppOnce();
  try {
    if (loadRealWorldSettings().location.enabled) await refreshUserLocation({ background: true });
  } catch { /* 靜默 */ }
  await refreshRealWorldWeather().catch(() => { /* 靜默 */ });
}

export function RealWorldWeatherScheduler(): null {
  useEffect(() => {
    void refreshAll();
  }, []);
  useVisibleInterval(() => {
    void refreshAll();
  }, 30 * 60 * 1000);
  return null;
}
