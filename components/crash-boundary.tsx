"use client";

// 某個 App、某則訊息、某個小元件畫不出來時，只有那一塊停下來，不會整個 Float 變白。
// 壞掉的資料不刪；畫面上給「返回桌面」和「再試一次」。

import { Component, type ErrorInfo, type ReactNode } from "react";
import { isChunkLoadError, reportChunkFailure } from "@/lib/stale-build";

type CrashBoundaryProps = {
    /** 出錯的是哪裡，寫進紀錄 */
    name: string;
    /** 換了就重畫一次（例如換到別的 App、訊息內容改過） */
    resetKey?: unknown;
    fallback: ReactNode | ((error: string, retry: () => void) => ReactNode);
    children: ReactNode;
};

export class CrashBoundary extends Component<CrashBoundaryProps, { error: string }> {
    state = { error: "" };

    static getDerivedStateFromError(error: unknown): { error: string } {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) || "Error" };
    }

    componentDidCatch(error: unknown, info: ErrorInfo): void {
        console.warn(`[Crash] ${this.props.name} 畫面出錯：`, error, info.componentStack);
        if (isChunkLoadError(error)) void reportChunkFailure(String((error as Error).message));
    }

    componentDidUpdate(prev: CrashBoundaryProps): void {
        if (this.state.error && prev.resetKey !== this.props.resetKey) this.retry();
    }

    private retry = (): void => this.setState({ error: "" });

    render(): ReactNode {
        if (!this.state.error) return this.props.children;
        const { fallback } = this.props;
        return typeof fallback === "function" ? fallback(this.state.error, this.retry) : fallback;
    }
}

export function AppCrashBoundary({ appId, appName, onClose, children }: {
    appId: string;
    appName: string;
    onClose: () => void;
    children: ReactNode;
}) {
    return (
        <CrashBoundary
            name={appName}
            resetKey={appId}
            fallback={(error, retry) => (
                <div role="alert" style={{ height: "100%", padding: "72px 20px 20px", display: "flex", flexDirection: "column", gap: 12, background: "var(--c-page-body-bg)" }}>
                    <div className="menu-group" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                        <span className="menu-label" style={{ fontWeight: 600 }}>「{appName}」打不開</span>
                        <span className="menu-desc">可能是其中一筆資料壞了。資料都還在，沒有刪掉；其他 App 可以照常用。</span>
                        <span className="menu-desc" style={{ wordBreak: "break-all", opacity: 0.75 }}>{error}</span>
                    </div>
                    <button type="button" className="ui-btn ui-btn-primary" onClick={onClose}>返回桌面</button>
                    <button type="button" className="ui-btn ui-btn-outline" onClick={retry}>再試一次</button>
                </div>
            )}
        >
            {children}
        </CrashBoundary>
    );
}
