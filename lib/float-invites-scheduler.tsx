"use client";

// lib/float-invites-scheduler.tsx — 畫面可見時，開啟與每 30 分鐘檢查一次要不要主動約你出門。
import { useEffect } from "react";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { maybeSendFloatInvite } from "./float-invites";

export function FloatInvitesScheduler(): null {
  useEffect(() => {
    void maybeSendFloatInvite();
  }, []);
  useVisibleInterval(() => {
    void maybeSendFloatInvite();
  }, 30 * 60 * 1000);
  return null;
}
