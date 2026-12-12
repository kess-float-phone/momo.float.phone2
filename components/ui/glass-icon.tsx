"use client";

import { GLASS_ICONS } from "./glass-icon-data";

/**
 * 玻璃圖示（Nucleo glass 套裝，授權見 NOTICE）。
 *
 * SVG 直接內聯，不走 /public 靜態資源：原先 29 個圖示是 29 個獨立請求，進頁面那一刻才開始下載，
 * 於是圖示一個個往外蹦；內聯後跟頁面程式碼一起到，零額外請求。
 * 顏色已按各入口的強調色烘進 SVG 漸變裡，不需要 currentColor。
 *
 * 內容來自構建期生成的常量表（scripts/build-glass-icons.mjs），非使用者輸入，故 innerHTML 安全。
 */
export function GlassIcon({ name, className }: { name: string; className?: string }) {
  const markup = GLASS_ICONS[name];
  if (!markup) return null;
  return (
    <span
      className={`glass-icon ${className ?? ""}`}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
