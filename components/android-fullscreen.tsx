"use client";

import { useEffect } from "react";

import { shouldRequestPwaFullscreen } from "@/lib/pwa-display-mode";

/**
 * 安卓全屏兜底：點選螢幕進入全屏模式（iOS 不支援此 API，會自動忽略）。
 *
 * world-builder（築境）通過 window.open 開在獨立視窗，不在 main-app 的 React 樹內，
 * 因此拿不到 main-app 裡那段「點選進全屏」的監聽，會一直露出瀏覽器位址列。
 * 這個元件把同一套邏輯復刻到 world-builder 視窗，掛上即可。
 */
export function AndroidFullscreen() {
  useEffect(() => {
    const isMobile = window.matchMedia(
      "(max-width: 500px) and (hover: none) and (pointer: coarse)"
    ).matches;
    if (!isMobile) return;

    function tryFullscreen() {
      if (!shouldRequestPwaFullscreen()) return;
      const doc = document.documentElement;
      if (document.fullscreenElement) return;
      doc.requestFullscreen?.().catch(() => { });
    }
    // 每次點選都嘗試進入全屏（退出後可重新進入）
    document.addEventListener("click", tryFullscreen);
    return () => {
      document.removeEventListener("click", tryFullscreen);
    };
  }, []);

  return null;
}
