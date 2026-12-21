"use client";

// lib/future-letters-scheduler.tsx — 畫面可見時，開啟與每 10 分鐘檢查一次到期的信。
import { useEffect } from "react";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { deliverDueFutureLetters } from "./future-letters";

export function FutureLettersScheduler(): null {
  useEffect(() => {
    deliverDueFutureLetters();
  }, []);
  useVisibleInterval(() => {
    deliverDueFutureLetters();
  }, 10 * 60 * 1000);
  return null;
}
