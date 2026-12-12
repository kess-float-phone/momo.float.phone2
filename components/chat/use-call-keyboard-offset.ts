"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";

// iOS 收起鍵盤的部分路徑（切後臺回來、字典收起、工具欄變化等）不會觸發
// visualViewport resize，偏移會永遠卡在鍵盤高度上，整個通話介面停在上移
// 狀態、底部露白（實報：語音/視訊通話下半屏白屏）。系統鍵盤跟隨輸入框
// 焦點，沒有聚焦的可編輯元素就不可能有鍵盤——以此作為確定性兜底。
function hasEditableFocus(): boolean {
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return el instanceof HTMLElement && el.isContentEditable;
}

export function useCallKeyboardOffsetStyle(): CSSProperties {
    const [offset, setOffset] = useState(0);

    useEffect(() => {
        if (typeof window === "undefined") return;

        const isAndroidMobile =
            /Android/i.test(navigator.userAgent) &&
            window.matchMedia("(max-width: 500px) and (hover: none) and (pointer: coarse)").matches;

        if (isAndroidMobile) {
            setOffset(0);
            return;
        }

        const viewport = window.visualViewport;
        const update = () => {
            if (!viewport || !hasEditableFocus()) {
                setOffset(0);
                return;
            }
            const next = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
            setOffset(next);
        };

        // focus 切換到另一個輸入框時 focusout 先於 focusin，延遲分批重算，
        // 校驗時若新輸入框已聚焦則不會誤歸零；覆蓋鍵盤收起動畫期。
        const timers: number[] = [];
        const scheduleUpdate = () => {
            update();
            for (const delay of [50, 250, 600]) {
                timers.push(window.setTimeout(update, delay));
            }
        };

        update();
        viewport?.addEventListener("resize", update);
        viewport?.addEventListener("scroll", update);
        window.addEventListener("resize", update);
        window.addEventListener("focusin", scheduleUpdate);
        window.addEventListener("focusout", scheduleUpdate);

        return () => {
            for (const timer of timers) window.clearTimeout(timer);
            viewport?.removeEventListener("resize", update);
            viewport?.removeEventListener("scroll", update);
            window.removeEventListener("resize", update);
            window.removeEventListener("focusin", scheduleUpdate);
            window.removeEventListener("focusout", scheduleUpdate);
        };
    }, []);

    return useMemo(() => ({ "--call-keyboard-offset": `${offset}px` } as CSSProperties), [offset]);
}
