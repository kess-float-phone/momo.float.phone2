"use client";

// 開場頁隱藏診斷：連點右上角「no.001」5 下打開，只顯示量測數字，不改版面。
// 用來在實機冷啟動時拍下視口、安全區與高度變數，找出底部露邊的原因。
// 另有 ViewportWatcher：冷啟動與每次尺寸變化自動記一筆（本機最近 20 筆），看到異常自動跳出面板；
// 設定 → 關於 →「查看畫面量測紀錄」可事後看。

import { useEffect, useRef, useState } from "react";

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

export function ViewportDiagnostic({ onClose, anomaly }: { onClose: () => void; anomaly?: string }) {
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
        maxHeight: "70vh",
        overflowY: "auto",
        zIndex: 99999,
        padding: "12px 14px",
        borderRadius: 12,
        background: "var(--c-card, Canvas)",
        color: "var(--c-text, CanvasText)",
        border: "1px solid var(--c-input-border, GrayText)",
        font: "12px/1.55 ui-monospace, Menlo, monospace",
        wordBreak: "break-all",
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 6 }}>畫面量測（截圖後點一下關閉）</div>
      {anomaly && <div style={{ marginBottom: 6, color: "var(--c-warning, CanvasText)" }}>偵測到：{anomaly}</div>}
      {rows.map(([label, value]) => (
        <div key={label} style={{ display: "flex", gap: 8 }}>
          <span style={{ opacity: 0.65, flex: "0 0 46%" }}>{label}</span>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
}

// ── 自動紀錄與異常偵測 ──────────────────────────────────

/** 本機最近 20 筆；只是診斷用，直接存 localStorage（開場頁時本機資料庫可能還沒載入），不進備份。 */
export const VIEWPORT_LOG_KEY = "float_viewport_log_v1";
const VIEWPORT_LOG_MAX = 20;

export type ViewportLogEntry = { t: number; reason: string; anomaly: string; rows: Snapshot };

export function loadViewportLog(): ViewportLogEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(VIEWPORT_LOG_KEY) || "[]");
    return Array.isArray(parsed) ? (parsed as ViewportLogEntry[]) : [];
  } catch {
    return [];
  }
}

function pushViewportLog(entry: ViewportLogEntry): void {
  try {
    const list = loadViewportLog();
    list.push(entry);
    localStorage.setItem(VIEWPORT_LOG_KEY, JSON.stringify(list.slice(-VIEWPORT_LOG_MAX)));
  } catch { /* 診斷失敗不影響使用 */ }
}

/** 和 styles/phone-shell.css 的全螢幕手機版面同一條條件；不符合時是電腦上的手機外框版面。 */
export const FULL_SCREEN_PHONE_QUERY = "(max-width: 500px) and (hover: none) and (pointer: coarse)";

/**
 * App 高度、頂端只在全螢幕手機版面才該貼齊視窗；電腦上的外框版面本來就不一樣，
 * 不能算異常（否則每次打開都會跳出量測面板蓋住桌面）。
 */
export function appRootProblems(root: { height: number; top: number } | undefined, inner: number, fullScreenLayout: boolean): string[] {
  if (!root || !fullScreenLayout) return [];
  const problems: string[] = [];
  if (Math.abs(root.height - inner) > 3) problems.push(`App 高度 ${px(root.height)} 和視窗高度 ${px(inner)} 不同`);
  if (Math.abs(root.top) > 1) problems.push(`App 頂端在 ${px(root.top)}`);
  return problems;
}

/** 看起來不對勁就回原因，正常回空字串。門檻刻意放寬（差 3px 以上才算），只抓明顯的露邊。 */
export function detectViewportAnomaly(): string {
  const vv = window.visualViewport;
  const inner = window.innerHeight;
  const problems: string[] = [];
  // 打字時鍵盤會縮小可視範圍，那是正常的，不算異常
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return "";
  if (vv && Math.abs(vv.height - inner) > 3) problems.push(`可視高度 ${px(vv.height)} 和視窗高度 ${px(inner)} 不同`);
  if (vv && Math.abs(vv.offsetTop) > 1) problems.push(`畫面被往下推 ${px(vv.offsetTop)}`);
  const root = document.querySelector(".app-root")?.getBoundingClientRect();
  problems.push(...appRootProblems(root, inner, window.matchMedia(FULL_SCREEN_PHONE_QUERY).matches));
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const screenH = window.screen?.height ?? 0;
  // 主畫面 App 正常只少掉狀態列（約 44～62）；少超過 100 多半是底部露邊
  if (standalone && screenH > 0 && screenH - inner > 100) problems.push(`視窗高度 ${px(inner)} 比螢幕 ${px(screenH)} 少太多`);
  return problems.join("；");
}

/**
 * 冷啟動時 iOS 主畫面 App 偶爾會把整頁往上捲（可視範圍 offsetTop ≈ 螢幕高 − 含入後高度，例如 62），
 * App 跟著上移、底部露出空白條。沒在打字時把頁面捲回頂端即可；打字時不碰（鍵盤 #31 自己處理捲動）。
 * 只做 scrollTo，不改 viewport-fit、殼高或霧效。回傳是否有動手。
 */
export function repairViewportScroll(): boolean {
  const vv = window.visualViewport;
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))) return false;
  if (document.body?.classList.contains("ios-keyboard-open")) return false;
  // 可視高度明顯比視窗矮＝鍵盤或系統面板還開著，不動
  if (vv && window.innerHeight - vv.height > 3) return false;
  const pushed = (vv ? Math.abs(vv.offsetTop) > 1 : false) || window.scrollY > 1 || (document.scrollingElement?.scrollTop ?? 0) > 1;
  if (!pushed) return false;
  window.scrollTo(0, 0);
  if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
  return true;
}

/** 掛在最外層：冷啟動、旋轉、可視範圍變化時記一筆；異常時自動跳出量測面板（每次打開 App 最多自動跳一次）。 */
export function ViewportWatcher() {
  const [open, setOpen] = useState<string | null>(null);
  const autoShownRef = useRef(false);

  useEffect(() => {
    let timer = 0;
    const sample = (reason: string, retried = false) => {
      const anomaly = detectViewportAnomaly();
      pushViewportLog({ t: Date.now(), reason, anomaly, rows: readSnapshot() });
      // 被往上捲：先自己捲回去，過一下再量；修好了就不跳面板
      if (anomaly && !retried && repairViewportScroll()) {
        window.setTimeout(() => sample(`${reason}（已自動捲回頂端）`, true), 250);
        return;
      }
      if (anomaly && !autoShownRef.current) {
        autoShownRef.current = true;
        setOpen(anomaly);
      }
    };
    const later = (reason: string) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => sample(reason), 400);
    };
    const t1 = window.setTimeout(() => sample("冷啟動"), 300);
    const t2 = window.setTimeout(() => sample("冷啟動 2 秒後"), 2000);
    const t3 = window.setTimeout(() => sample("冷啟動 5 秒後"), 5000);
    const onResize = () => later("視窗尺寸變了");
    const onVv = () => later("可視範圍變了");
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) later("從背景回來"); };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    window.addEventListener("pageshow", onShow);
    window.visualViewport?.addEventListener("resize", onVv);
    window.visualViewport?.addEventListener("scroll", onVv);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.removeEventListener("pageshow", onShow);
      window.visualViewport?.removeEventListener("resize", onVv);
      window.visualViewport?.removeEventListener("scroll", onVv);
    };
  }, []);

  return open ? <ViewportDiagnostic anomaly={open} onClose={() => setOpen(null)} /> : null;
}

/** 設定裡事後看紀錄：新到舊，點一筆展開數字。 */
export function ViewportLogViewer({ onClose }: { onClose: () => void }) {
  const [entries] = useState(() => [...loadViewportLog()].reverse());
  const [expanded, setExpanded] = useState<number | null>(null);
  return (
    <div className="viewport-log-overlay" role="dialog" aria-label="畫面量測紀錄" style={{ position: "fixed", inset: 0, zIndex: 99998, display: "flex", alignItems: "center", justifyContent: "center", padding: 12, background: "var(--c-overlay, rgba(0,0,0,0.45))" }}>
      <div className="viewport-log-panel" style={{ width: "min(420px, 100%)", maxHeight: "80vh", overflowY: "auto", padding: "12px 14px", borderRadius: 12, background: "var(--c-panel, Canvas)", color: "var(--c-text, CanvasText)", border: "1px solid var(--c-card-border, GrayText)", font: "12px/1.55 var(--app-font-family, system-ui)", wordBreak: "break-all" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontWeight: 700 }}>畫面量測紀錄（最近 {entries.length} 筆）</span>
          <button type="button" className="ui-btn ui-btn-ghost" onClick={onClose}>關閉</button>
        </div>
        {entries.length === 0 && <div>還沒有紀錄</div>}
        {entries.map((entry, index) => (
          <div key={`${entry.t}-${index}`} style={{ padding: "6px 0", borderTop: index ? "1px solid color-mix(in srgb, var(--c-card-border, GrayText) 40%, transparent)" : "none" }}>
            <button type="button" onClick={() => setExpanded(expanded === index ? null : index)} style={{ all: "unset", cursor: "pointer", display: "block", width: "100%" }}>
              <span>{new Date(entry.t).toLocaleString("zh-TW", { hour12: false })}　{entry.reason}</span>
              <span style={{ display: "block", color: entry.anomaly ? "color-mix(in srgb, var(--c-warning, CanvasText) 50%, var(--c-text-title, CanvasText))" : "var(--c-icon, GrayText)" }}>{entry.anomaly || "正常"}</span>
            </button>
            {expanded === index && entry.rows.map(([label, value]) => (
              <div key={label} style={{ display: "flex", gap: 8 }}>
                <span style={{ opacity: 0.65, flex: "0 0 46%" }}>{label}</span>
                <span>{value}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
