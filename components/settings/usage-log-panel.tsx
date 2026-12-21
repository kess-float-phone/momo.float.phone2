"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { clearUsageLog, getUsageLog, loadPromptSplit, USAGE_LOG_UPDATED_EVENT, type PromptSplit, type UsageLogEntry } from "@/lib/usage-log";

function formatTime(t: number): string {
    return new Date(t).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function resultLabel(entry: UsageLogEntry): string {
    if (entry.r === "ok") return "成功";
    if (entry.r === "empty") return `空白：${entry.e || "模型回傳空白"}`;
    return `失敗：${entry.e || "未知錯誤"}`;
}

function tokenLabel(entry: UsageLogEntry): string {
    if (entry.p === undefined && entry.o === undefined) return "token 未回傳";
    return `輸入 ${entry.p ?? "?"}・輸出 ${entry.o ?? "?"}`;
}

/** 設定 > API 設定：最近 50 次模型請求與「顯示 token 數」開關（開關存在聊天設定裡）。 */
export function UsageLogPanel() {
    const [entries, setEntries] = useState<UsageLogEntry[]>([]);
    const [showTokens, setShowTokens] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);

    const [split, setSplit] = useState<PromptSplit | null>(null);

    const refresh = useCallback(() => {
        setEntries([...getUsageLog()].reverse());
        setSplit(loadPromptSplit());
    }, []);

    useEffect(() => {
        refresh();
        setShowTokens(loadChatAppSettings().showTokenUsage === true);
        window.addEventListener(USAGE_LOG_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(USAGE_LOG_UPDATED_EVENT, refresh);
    }, [refresh]);

    const updateShowTokens = (value: boolean) => {
        setShowTokens(value);
        saveChatAppSettings({ ...loadChatAppSettings(), showTokenUsage: value });
    };

    return (
        <div className="ui-config-card flex flex-col gap-2" style={{ padding: "12px" }}>
            <span className="text-[calc(14.4px*var(--app-text-scale,1))] font-bold leading-tight text-[var(--c-text-title)]">用量紀錄</span>
            <span className="menu-desc">最近 50 次模型請求，只存在這台裝置。</span>

            <div className="ui-toggle-row">
                <span className="flex min-w-0 flex-col">
                    <span className="menu-label font-medium">顯示 token 數</span>
                    <span className="menu-desc">本體角色的回覆下方，模型名後面加上用量</span>
                </span>
                <Toggle checked={showTokens} onChange={updateShowTokens} />
            </div>

            {split && (
                <div className="usage-prompt-split flex min-w-0 flex-col gap-[2px]">
                    <span className="menu-label font-medium">最近一次送出的內容（約略 token）</span>
                    <span className="menu-desc break-all">
                        {formatTime(split.t)}　{split.c || "未命名"}：人設 {split.persona}・記憶 {split.memory}・聊天紀錄 {split.history}・世界書 {split.worldBook}・其他 {split.other}
                    </span>
                </div>
            )}

            {entries.length === 0 ? (
                <span className="menu-desc">還沒有紀錄</span>
            ) : (
                <>
                    <div className="hide-scrollbar flex max-h-[320px] flex-col gap-2 overflow-y-auto">
                        {entries.map((entry, index) => (
                            <div key={`${entry.t}-${index}`} className="flex min-w-0 flex-col gap-[2px]">
                                <span className="truncate text-[calc(12.5px*var(--app-text-scale,1))] font-medium text-[var(--c-text-title)]">
                                    {formatTime(entry.t)}　{entry.c || "未命名"}　{resultLabel(entry)}
                                </span>
                                <span className="menu-desc break-all">
                                    {entry.m || "未知模型"}・{tokenLabel(entry)}・提示詞 {entry.l} 字
                                </span>
                            </div>
                        ))}
                    </div>
                    <button type="button" onClick={() => setConfirmClear(true)} className="ui-btn self-start">清空</button>
                </>
            )}

            {confirmClear && (
                <ConfirmDialog
                    title="清空用量紀錄？"
                    message="只清掉這份紀錄，不影響聊天內容。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="清空"
                    cancelLabel="取消"
                    onConfirm={() => {
                        clearUsageLog();
                        setConfirmClear(false);
                    }}
                    onCancel={() => setConfirmClear(false)}
                />
            )}
        </div>
    );
}
