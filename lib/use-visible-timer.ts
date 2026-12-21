"use client";

import { useEffect, useRef, useState } from "react";

function isHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/**
 * 只在畫面可見時執行的 interval：放到背景就停，回到前景先跑一次再繼續。
 * 只給「純顯示」的輪詢用；主動訊息、推播心跳這類背景也要跑的排程請用 bg-timer。
 */
export function useVisibleInterval(callback: () => void, ms: number, enabled = true): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    let timer: number | undefined;
    const start = () => {
      if (timer !== undefined || isHidden()) return;
      timer = window.setInterval(() => callbackRef.current(), ms);
    };
    const stop = () => {
      if (timer === undefined) return;
      window.clearInterval(timer);
      timer = undefined;
    };
    const onVisibility = () => {
      if (isHidden()) {
        stop();
      } else {
        callbackRef.current();
        start();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ms, enabled]);
}

/** 顯示到分鐘的時鐘：對齊整分鐘更新，背景暫停，回前景立刻校正。 */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (typeof window === "undefined") return;
    let timer: number | undefined;
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      if (isHidden()) return;
      const current = new Date();
      const wait = 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds()) + 50;
      timer = window.setTimeout(() => {
        timer = undefined;
        setNow(new Date());
        schedule();
      }, wait);
    };
    const onVisibility = () => {
      if (!isHidden()) setNow(new Date());
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return now;
}
