"use client";

// lib/auto-schedule-scheduler.tsx — 畫面可見時，開啟約 1 分鐘後與每 30 分鐘檢查一次要不要補當天日程。
import { useEffect } from "react";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { maybeAutoGenerateSchedules } from "./auto-schedule";

export function AutoScheduleScheduler(): null {
  useEffect(() => {
    const timer = window.setTimeout(() => void maybeAutoGenerateSchedules(), 60 * 1000);
    return () => window.clearTimeout(timer);
  }, []);
  useVisibleInterval(() => {
    void maybeAutoGenerateSchedules();
  }, 30 * 60 * 1000);
  return null;
}
