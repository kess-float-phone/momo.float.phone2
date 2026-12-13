// lib/use-line-bridge.ts
// React hook：管理所有 LINE Bot 的輪詢生命週期（與 use-weixin-bridge.ts 同模式）。
// 輪詢只在手機 App 開著時跑；關掉後 webhook 繼續收件進佇列，下次開 App 再回覆。

import { useEffect, useRef, useState, useCallback } from "react";
import { loadLineBots, type LineBotConfig } from "./line-storage";
import { runLineLoop } from "./line-bridge";

export type LineBotRunStatus = {
    status: "running" | "stopped" | "error";
    message?: string;
};

// 模組級狀態：讓設定頁面也能讀到
const _statusMap = new Map<string, LineBotRunStatus>();

export function getLineBotStatus(id: string): LineBotRunStatus {
    return _statusMap.get(id) ?? { status: "stopped" };
}

function broadcastStatus() {
    window.dispatchEvent(new CustomEvent("line-status-changed"));
}

export function useLineBridge() {
    const [bots, setBots] = useState<LineBotConfig[]>([]);
    const abortMap = useRef(new Map<string, AbortController>());

    // 初始載入 + 監聽配置變更
    useEffect(() => {
        setBots(loadLineBots());
        const handler = () => setBots(loadLineBots());
        window.addEventListener("line-config-changed", handler);
        return () => window.removeEventListener("line-config-changed", handler);
    }, []);

    // 啟動 bot（可複用：首次 + 回前臺恢復）
    const startBot = useCallback((bot: LineBotConfig) => {
        if (abortMap.current.has(bot.id)) return;

        const ctrl = new AbortController();
        abortMap.current.set(bot.id, ctrl);

        _statusMap.set(bot.id, { status: "running" });
        broadcastStatus();

        runLineLoop(
            bot,
            ctrl.signal,
            (status, message) => {
                _statusMap.set(bot.id, { status, message });
                broadcastStatus();
            },
        ).finally(() => {
            abortMap.current.delete(bot.id);
            if (!_statusMap.get(bot.id)?.message) {
                _statusMap.set(bot.id, { status: "stopped" });
                broadcastStatus();
            }
        });
    }, []);

    // 同步輪詢 loop
    useEffect(() => {
        const activeBots = bots.filter(b => b.enabled && b.channelAccessToken.trim());

        for (const bot of activeBots) startBot(bot);

        // 停止已停用或已刪除的 bot
        for (const [id, ctrl] of abortMap.current) {
            if (!activeBots.find(b => b.id === id)) {
                ctrl.abort();
                _statusMap.set(id, { status: "stopped" });
            }
        }
        broadcastStatus();
    }, [bots, startBot]);

    // 回到前臺：恢復被掛起的輪詢
    useEffect(() => {
        const onVisibility = () => {
            if (document.visibilityState !== "visible") return;

            const activeBots = loadLineBots().filter(b => b.enabled && b.channelAccessToken.trim());
            for (const bot of activeBots) {
                if (!abortMap.current.has(bot.id)) {
                    startBot(bot);
                }
            }
        };
        document.addEventListener("visibilitychange", onVisibility);
        return () => document.removeEventListener("visibilitychange", onVisibility);
    }, [startBot]);

    // 解除安裝時全部停止
    useEffect(() => {
        return () => {
            for (const ctrl of abortMap.current.values()) ctrl.abort();
        };
    }, []);
}
