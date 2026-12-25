"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
    collectViewportDiagnostics,
    getBuildId,
} from "./chat-viewport-diagnostics";
import { isViewportModeOverridden, type ChatViewportMode } from "./use-chat-viewport";

/**
 * Fix D（deploy #30）：UI 可見的 build 標籤。
 * 放在聊天室標題列右側（更多按鈕旁邊），顯示短 SHA＋模式，點一下把
 * collectViewportDiagnostics() 的 JSON 複製到剪貼簿（附「已複製診斷」提示）。
 * 測試者不用開 devtools 就能確認載入的是哪一版、鍵盤開合前後的幾何。
 */
export function ChatViewportBuildLabel({
    viewportRef,
    mode,
}: {
    viewportRef: RefObject<HTMLDivElement | null>;
    mode: ChatViewportMode;
}) {
    const build = getBuildId();
    const short = build === "dev" ? "dev" : build.slice(0, 7);
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<number | null>(null);

    useEffect(() => {
        (window as unknown as { __floatChatDiagnostics?: unknown }).__floatChatDiagnostics =
            () => collectViewportDiagnostics(viewportRef.current);
        return () => {
            delete (window as unknown as { __floatChatDiagnostics?: unknown })
                .__floatChatDiagnostics;
        };
    }, [viewportRef]);

    useEffect(() => {
        return () => {
            if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        };
    }, []);

    const onCopy = useCallback(async () => {
        const snapshot = collectViewportDiagnostics(viewportRef.current);
        const text = JSON.stringify(snapshot, null, 2);
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // 剪貼簿被拒時改用舊寫法，仍失敗就安靜略過（不擋聊天室）。
            try {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                ta.remove();
            } catch {
                /* ignore */
            }
        }
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 2000);
    }, [viewportRef]);

    // 平常不顯示；要查鍵盤問題時網址加 ?kbd=a 或 ?kbd=b，或已經切過模式才出現
    if (!isViewportModeOverridden()) return null;

    return (
        <button
            type="button"
            className="chat-build-label"
            onClick={onCopy}
            title={copied ? "已複製診斷" : "點一下複製鍵盤診斷快照"}
        >
            {copied ? "已複製診斷" : `${short} · ${mode.toUpperCase()}`}
        </button>
    );
}

export default ChatViewportBuildLabel;
