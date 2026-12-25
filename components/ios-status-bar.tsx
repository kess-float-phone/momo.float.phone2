"use client";

import { useEffect } from "react";

import { installIOSStatusBarEdge } from "@/lib/ios-status-bar-edge";
import { installIOSStandaloneViewport } from "@/lib/ios-standalone";

/**
 * iOS 狀態列邊緣安裝器（Plan A #50 全介面去霧）。
 *
 * 掛在 app/layout.tsx（與 PWAManifestInjector／PWARegistrar 同層），
 * 只在客戶端 useEffect 執行，不參與 SSR。
 *
 * 順序有講究（SullyOS 原註解：install before measuring safe areas）：
 *   1. installIOSStatusBarEdge——先切 viewport-fit=contain（iOS 27+ standalone
 *      才裝），再量安全區，否則量到的是 cover 的舊值。
 *   2. installIOSStandaloneViewport——安全區 JS 探針＋穩定視口高度
 *      --float-app-height（任何 iOS standalone 都裝；edge 沒裝時它量的值
 *      等於 100lvh，版面不動）。
 *
 * 不裝時（桌機／瀏覽器模式／舊 iOS）兩個 install 都是 noop，版面與現在完全一致。
 * 安裝狀態可查：<html data-ios-status-bar-edge="installed|skipped:<原因>">、
 * window.__floatIOSStatusBar。
 */
export function IOSStatusBarInstaller() {
  useEffect(() => {
    // 築境開在另一個視窗：那裡切成 contain 只會縮高度、位置不會下移，頂欄被狀態列蓋住、
    // 底下多一條黑。築境整頁深色沒有霧的問題，維持全幅，自己讓開狀態列（world-builder.css）。
    const standalonePage = window.location.pathname.startsWith("/world-builder");
    const disposeEdge = standalonePage ? () => {} : installIOSStatusBarEdge();
    const disposeViewport = installIOSStandaloneViewport();
    return () => {
      disposeEdge();
      disposeViewport();
    };
  }, []);

  return null;
}
