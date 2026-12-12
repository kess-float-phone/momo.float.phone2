"use client";

// 工坊/擴充套件外掛頁的白屏兜底。這兩個頁面一掛載就渲染外掛相關資料，一條損壞
// 資料就能把整頁打成白屏——而解除安裝/停用/退出安全模式按鈕全長在頁面裡，
// 頁面一死使用者就永遠無法自救（實報：匯入工坊外掛後兩頁持久白屏，重新整理、
// 清資料均無效）。外掛安全模式只跳過程式碼載入，救不了渲染期崩潰，所以
// 兜底卡片必須自帶出路：複製錯誤詳情、一鍵進安全模式、清空已匯入外掛。

import { Component, type ErrorInfo, type ReactNode } from "react";
import { setChatPluginSafeMode } from "@/lib/chat-plugin-runtime";
import { saveChatPlugins } from "@/lib/chat-plugin-storage";

type ChatPluginPageBoundaryProps = {
    /** 頁面名，用於錯誤詳情與文案（如「工坊」「擴充套件外掛」） */
    page: string;
    onClose?: () => void;
    children: ReactNode;
};

type ChatPluginPageBoundaryState = {
    error: string;
    componentStack?: string;
    copied: boolean;
    confirmClear: boolean;
};

export class ChatPluginPageBoundary extends Component<ChatPluginPageBoundaryProps, ChatPluginPageBoundaryState> {
    state: ChatPluginPageBoundaryState = { error: "", copied: false, confirmClear: false };

    static getDerivedStateFromError(error: unknown): Partial<ChatPluginPageBoundaryState> {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
    }

    componentDidCatch(error: unknown, info: ErrorInfo): void {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[ChatPluginPage] ${this.props.page} 頁面崩潰：${message}`, info.componentStack);
        this.setState({ componentStack: info.componentStack ?? undefined });
    }

    private buildDiagnostics(): string {
        return [
            `頁面：${this.props.page}`,
            `時間：${new Date().toISOString()}`,
            `錯誤：${this.state.error}`,
            this.state.componentStack ? `元件棧：${this.state.componentStack}` : "",
        ].filter(Boolean).join("\n");
    }

    private copyDiagnostics = (): void => {
        const text = this.buildDiagnostics();
        void navigator.clipboard?.writeText(text)
            .then(() => this.setState({ copied: true }))
            .catch(() => { window.prompt("複製失敗，請手動複製：", text); });
    };

    private enterSafeMode = (): void => {
        setChatPluginSafeMode(true);
        window.location.reload();
    };

    private clearPlugins = (): void => {
        if (!this.state.confirmClear) {
            this.setState({ confirmClear: true });
            return;
        }
        try { saveChatPlugins([]); } catch { /* ignore */ }
        window.location.reload();
    };

    render(): ReactNode {
        if (!this.state.error) return this.props.children;
        return (
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12, maxWidth: 420, margin: "0 auto" }}>
                <div className="menu-group" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                    <span className="menu-label" style={{ fontWeight: 600 }}>「{this.props.page}」頁面出錯了</span>
                    <span className="menu-desc">
                        頁面渲染崩潰，通常由某個已匯入外掛的損壞資料引起。可先複製錯誤詳情反饋，
                        再用下面的按鈕自救：安全模式會跳過全部外掛載入；仍無法進入時可清空已匯入外掛（不可恢復）。
                    </span>
                    <span className="menu-desc" style={{ wordBreak: "break-all", opacity: 0.75 }}>{this.state.error}</span>
                </div>
                <button className="ui-btn ui-btn-outline" onClick={this.copyDiagnostics}>
                    {this.state.copied ? "已複製，可貼上到反饋裡" : "複製錯誤詳情"}
                </button>
                <button className="ui-btn ui-btn-primary" onClick={this.enterSafeMode}>
                    進入外掛安全模式並重新整理
                </button>
                <button className="ui-btn ui-btn-outline" style={{ color: "var(--c-danger)" }} onClick={this.clearPlugins}>
                    {this.state.confirmClear ? "再點一次確認：清空全部已匯入外掛" : "清空已匯入外掛（不可恢復）"}
                </button>
                {this.props.onClose && (
                    <button className="ui-btn ui-btn-ghost" onClick={this.props.onClose}>返回</button>
                )}
            </div>
        );
    }
}
