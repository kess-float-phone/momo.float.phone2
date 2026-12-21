"use client";

// 開場頁隱藏診斷：連點右上角「no.001」5 下打開，只顯示量測數字，不改版面。
// 用來在實機冷啟動時拍下視口、安全區與高度變數，找出底部露邊的原因。

import { useEffect, useState } from "react";

type Snapshot = Array<[string, string]>;

const startedAt = typeof performance !== "undefined" ? performance.now() : 0;

function px(value: number | undefined | null): string {
  return typeof value === "number" && Number.isFinite(value) ? `${Math.round(value * 10) / 10}` : "—";
}

function probeEnvInsets(): { top: string; bottom: string } {
  if (typeof document === "undefined" || !document.body) return { top: "—", bottom: "—" };
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe);
  const result = { top: computed.paddingTop, bottom: computed.paddingBottom };
  probe.remove();
  return result;
}

function readSnapshot(): Snapshot {
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const vv = window.visualViewport;
  const env = probeEnvInsets();
  const splash = document.querySelector(".app-root")?.getBoundingClientRect();
  const shell = document.querySelector(".phone-shell")?.getBoundingClientRect();
  const viewportMeta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content ?? "—";
  const ios = navigator.userAgent.match(/OS (\d+)[_.](\d+)/);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  const fullscreen = window.matchMedia("(display-mode: fullscreen)").matches;
  const edgeState = (window as Window & { __floatIOSStatusBar?: { reason?: string; contained?: boolean } }).__floatIOSStatusBar;
  return [
    ["經過秒數", px((performance.now() - startedAt) / 1000)],
    ["iOS", ios ? `${ios[1]}.${ios[2]}` : "非 iOS"],
    ["display-mode", fullscreen ? "fullscreen" : standalone ? "standalone" : "browser"],
    ["navigator.standalone", String((navigator as Navigator & { standalone?: boolean }).standalone ?? "—")],
    ["innerHeight", px(window.innerHeight)],
    ["innerWidth", px(window.innerWidth)],
    ["visualViewport.height", px(vv?.height)],
    ["visualViewport.offsetTop", px(vv?.offsetTop)],
    ["screen.height", px(window.screen?.height)],
    ["screen.width", px(window.screen?.width)],
    ["documentElement.clientHeight", px(root.clientHeight)],
    ["--float-app-height", rootStyle.getPropertyValue("--float-app-height").trim() || "未設定"],
    ["env 上／下", `${env.top} / ${env.bottom}`],
    ["探針 上／下", `${rootStyle.getPropertyValue("--standalone-safe-area-top").trim() || "—"} / ${rootStyle.getPropertyValue("--standalone-safe-area-bottom").trim() || "—"}`],
    ["contain 啟用", root.hasAttribute("data-ios-status-bar-contained") ? "是" : "否"],
    ["邊緣狀態", root.getAttribute("data-ios-status-bar-edge") ?? "—"],
    ["邊緣原因", edgeState?.reason ?? "—"],
    ["app-root 高", splash ? `${px(splash.height)}（top ${px(splash.top)}）` : "—"],
    ["phone-shell 高", shell ? `${px(shell.height)}（bottom ${px(shell.bottom)}）` : "—"],
    ["viewport meta", viewportMeta],
  ];
}

export function ViewportDiagnostic({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Snapshot>(() => readSnapshot());

  useEffect(() => {
    // 只在面板開著時每秒更新一次，關掉就停
    const timer = window.setInterval(() => setRows(readSnapshot()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      role="dialog"
      aria-label="畫面量測"
      onClick={onClose}
      style={{
        position: "fixed",
        left: 12,
        right: 12,
        top: "50%",
        transform: "translateY(-50%)",
        zIndex: 99999,
        padding: "12px 14px",
        borderRadius: 12,
        background: "var(--c-card-bg, Canvas)",
        color: "var(--c-text, CanvasText)",
        border: "1px solid var(--c-border, GrayText)",
        font: "12px/1.55 ui-monospace, Menlo, monospace",
        wordBreak: "break-all",
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 6 }}>畫面量測（截圖後點一下關閉）</div>
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", gap: 8 }}>
          <span style={{ opacity: 0.65, flex: "0 0 46%" }}>{label}</span>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
}
