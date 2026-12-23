import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ChatPluginBootstrap } from "@/components/chat-plugin-bootstrap";
import { ChatReasoningVisibilityController } from "@/components/chat-reasoning-visibility-controller";
import { CSSImportEnhancer } from "@/components/css-import-enhancer";
import { IOSStatusBarInstaller } from "@/components/ios-status-bar";
import { PWAManifestInjector } from "@/components/pwa-manifest-injector";
import { PWARegistrar } from "@/components/pwa-registrar";
import "../styles/fonts.css";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Fix D（deploy #30）：拿掉 maximum-scale=1／user-scalable=no——
  // iOS 會在輸入框聚焦時自動放大（字體 <16px 時），鎖縮放會讓版面
  // 錯位；改由 .chat-input-textarea 固定 16px 防止聚焦放大。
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
    <html lang="zh-TW">
      <head>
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
        <IOSStatusBarInstaller />
        <PWAManifestInjector />
        <PWARegistrar />
        <CSSImportEnhancer />
        <ChatPluginBootstrap />
        <ChatReasoningVisibilityController />
        {children}
      </body>
    </html>
  );
}
