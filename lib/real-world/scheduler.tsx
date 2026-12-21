"use client";

// lib/real-world/scheduler.tsx — 畫面可見時每 30 分鐘更新一次天氣快取。
import { useEffect } from "react";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { refreshRealWorldWeather } from "./weather";

export function RealWorldWeatherScheduler(): null {
  useEffect(() => {
    void refreshRealWorldWeather().catch(() => { /* 靜默 */ });
  }, []);
  useVisibleInterval(() => {
    void refreshRealWorldWeather().catch(() => { /* 靜默 */ });
  }, 30 * 60 * 1000);
  return null;
}
