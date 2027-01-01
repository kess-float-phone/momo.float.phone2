import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ChatPluginBootstrap } from "@/components/chat-plugin-bootstrap";
import { ChatReasoningVisibilityController } from "@/components/chat-reasoning-visibility-controller";
import { ColorSchemeSync } from "@/components/color-scheme-sync";
import { CSSImportEnhancer } from "@/components/css-import-enhancer";
import { IOSStatusBarInstaller } from "@/components/ios-status-bar";
import { OutsideExam } from "@/components/memory-exam/outside-exam";
import { PWAManifestInjector } from "@/components/pwa-manifest-injector";
import { PWARegistrar } from "@/components/pwa-registrar";
import { COLOR_SCHEME_BOOT_SCRIPT } from "@/lib/color-scheme";
import { POWER_SAVE_BOOT_SCRIPT } from "@/lib/power-save-boot";
import "../styles/fonts.css";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // 任何輸入框聚焦都不放大：iOS 在字體 <16px 的輸入框聚焦時會自動放大整頁，
  // 放大後 visualViewport 位移不復原就卡住（2026-12 實機：innerWidth 326、
  // offsetTop 152）。maximum-scale=1 只關掉這個自動放大，iOS 仍可雙指縮放；
  // 不加 user-scalable=no。iframe 裡的外掛與匯入 App 也聽這一份。
  // viewport-fit 的執行期切換（lib/ios-status-bar-edge.ts）只換 viewport-fit 那一段，不會把這項拿掉。
  // tests/memory/no-input-zoom.test.ts 守著。
  maximumScale: 1,
  // interactiveWidget: "resizes-content" 保留：模式 A 依賴 layout viewport
  // 隨鍵盤縮小；不支援的瀏覽器會忽略這項，模式 B 的 probe 是備案。
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: "float",
  description: "float",
};

export default function RootLayout({
  children
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    // 深色標記在水合前就由下面的 script 掛上
    <html lang="zh-TW" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: COLOR_SCHEME_BOOT_SCRIPT + POWER_SAVE_BOOT_SCRIPT }} />
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        <meta name="theme-color" content="#f8f7f2" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <link rel="icon" href="/icon-192.png" type="image/png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="float" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="mobile-web-app-capable" content="yes" />
      </head>
      <body>
        {/* #50 Plan A（全介面去霧，SullyOS 移植）：iOS 狀態列邊緣＋安全區探針。
            meta 保持 black-translucent（不改 manifest、不改狀態列 meta），
            執行期 JS 把 viewport-fit 切成 contain——不用重加 PWA。 */}
        <OutsideExam>
          <IOSStatusBarInstaller />
          <ColorSchemeSync />
          <PWAManifestInjector />
          <PWARegistrar />
          <CSSImportEnhancer />
          <ChatPluginBootstrap />
          <ChatReasoningVisibilityController />
        </OutsideExam>
        {children}
      </body>
    </html>
  );
}
