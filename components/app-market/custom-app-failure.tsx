"use client";

import { Component, useCallback, useState, type ErrorInfo, type ReactNode } from "react";
import { Check, Copy, TriangleAlert, X } from "lucide-react";

// ── 前臺應用失敗面板 ────────────────────────────────
// 自定義 APP 跑在沙盒 iframe 裡，它內部的報錯既不會冒泡到 React，也不會顯示在
// 介面上——出事時使用者只看到一片白，反饋過來也無從查起。這裡把兩類失敗收口到
// 同一個面板：① 宿主側 runner 元件崩潰（錯誤邊界捕獲）；② 應用側首屏什麼都沒
// 畫出來（bridge 上報 app.blank，附帶它捕獲到的報錯）。面板給出錯誤摘要、退出
// 入口，以及一份可直接貼上給作者的診斷資訊。

export type CustomAppFailureSource = "host" | "app";

export type CustomAppFailureDetail = {
  source: CustomAppFailureSource;
  appName: string;
  appId: string;
  appVersion: string;
  manifestId?: string;
  errors: string[];
  componentStack?: string;
};

const MAX_SHOWN_ERRORS = 3;

function failureHeadline(source: CustomAppFailureSource): string {
  return source === "host" ? "應用介面崩潰了" : "應用沒能正常開啟";
}

function failureHint(detail: CustomAppFailureDetail): string {
  if (detail.source === "host") return "小手機在顯示這個應用時出錯了，不是應用本身的問題。";
  if (detail.errors.length === 0) return "應用載入後沒有畫出任何內容，也沒有報錯。可能是它在等一個沒有返回的請求。";
  return "應用的程式碼在啟動時報錯中斷了，下面是它丟擲的第一處錯誤。";
}

/** 生成可直接貼上給作者/開發者的診斷文本。 */
export function buildCustomAppDiagnostics(detail: CustomAppFailureDetail): string {
  const lines: string[] = [];
  lines.push("【小手機·自定義應用診斷】");
  lines.push(`應用：${detail.appName} v${detail.appVersion}`);
  lines.push(`執行 ID：${detail.appId}${detail.manifestId ? `（包 ID：${detail.manifestId}）` : ""}`);
  lines.push(`失敗型別：${detail.source === "host" ? "宿主介面崩潰" : "應用首屏空白"}`);
  if (detail.errors.length > 0) {
    lines.push("錯誤：");
    detail.errors.forEach((item, index) => lines.push(`  ${index + 1}. ${item}`));
  } else {
    lines.push("錯誤：無（應用沒有丟擲可捕獲的異常）");
  }
  if (detail.componentStack) {
    lines.push("元件棧：");
    lines.push(detail.componentStack.split("\n").slice(0, 8).map(line => `  ${line.trim()}`).join("\n"));
  }
  lines.push("環境：");
  if (typeof window !== "undefined") {
    lines.push(`  地址：${window.location.origin}`);
    lines.push(`  安全上下文：${window.isSecureContext ? "是" : "否（非 HTTPS，部分瀏覽器 API 不可用）"}`);
    lines.push(`  視口：${window.innerWidth}×${window.innerHeight}`);
    lines.push(`  UA：${navigator.userAgent}`);
  }
  lines.push(`  時間：${new Date().toISOString()}`);
  return lines.join("\n");
}

type CustomAppFailurePanelProps = {
  detail: CustomAppFailureDetail;
  closeLabel?: string;
  onClose: () => void;
  onDismiss?: () => void;
};

export function CustomAppFailurePanel({ detail, closeLabel = "返回桌面", onClose, onDismiss }: CustomAppFailurePanelProps) {
  const [copied, setCopied] = useState(false);

  const copyDiagnostics = useCallback(async () => {
    const text = buildCustomAppDiagnostics(detail);
    try {
      // navigator.clipboard 在非安全上下文裡不存在，退回 execCommand
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // 複製失敗就把文本攤開，使用者還能手動選中
      window.prompt("複製下面的診斷資訊：", text);
    }
  }, [detail]);

  return (
    <div className="custom-app-failure" role="alert">
      {onDismiss ? (
        <button type="button" className="custom-app-failure-dismiss" onClick={onDismiss} aria-label="關閉提示">
          <X size={16} />
        </button>
      ) : null}
      <div className="custom-app-failure-card">
        <span className="custom-app-failure-icon">
          <TriangleAlert size={22} strokeWidth={2.2} />
        </span>
        <strong>{failureHeadline(detail.source)}</strong>
        <p className="custom-app-failure-app">{detail.appName} · v{detail.appVersion}</p>
        <p className="custom-app-failure-hint">{failureHint(detail)}</p>
        {detail.errors.length > 0 ? (
          <ul className="custom-app-failure-errors">
            {detail.errors.slice(0, MAX_SHOWN_ERRORS).map((item, index) => (
              <li key={`${index}-${item.slice(0, 24)}`}>{item}</li>
            ))}
          </ul>
        ) : null}
        <div className="custom-app-failure-actions">
          <button type="button" className="custom-app-failure-primary" onClick={onClose}>
            {closeLabel}
          </button>
          <button type="button" className="custom-app-failure-secondary" onClick={() => void copyDiagnostics()}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? "已複製" : "複製診斷資訊"}
          </button>
        </div>
      </div>
    </div>
  );
}

type BoundaryProps = {
  appName: string;
  appId: string;
  appVersion: string;
  manifestId?: string;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
};

type BoundaryState = {
  error: string;
  componentStack?: string;
};

/** 前臺應用錯誤邊界：runner 元件自身崩潰時不再讓整塊介面變空白。 */
export class CustomAppForegroundBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: "" };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[CustomApp] ${this.props.appId} 前臺 runner 崩潰：${message}`, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? undefined });
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="custom-app-runner">
        <CustomAppFailurePanel
          detail={{
            source: "host",
            appName: this.props.appName,
            appId: this.props.appId,
            appVersion: this.props.appVersion,
            manifestId: this.props.manifestId,
            errors: [this.state.error],
            componentStack: this.state.componentStack,
          }}
          closeLabel={this.props.closeLabel}
          onClose={this.props.onClose}
        />
      </div>
    );
  }
}
