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

/**
 * 通話全屏 overlay 的可視視口盒子（Fix：通話下方露出聊天頁，2026-12-13）。
 *
 * 根因：VoiceCallScreen／VideoCallScreen 以 absolute inset-0 經 portal 掛到
 * document.body，高度取 initial containing block＝layout viewport；她 iOS PWA
 * 的 layout viewport 只有 812 CSS px（innerHeight 在鍵盤收起後沒恢復，見
 * 上方舊 hook 的註解），而可視螢幕／100lvh 是 874。overlay 只蓋到 812，
 * 底部 62px（聊天輸入列工具列）露在外面；實機 20:27 截圖量到深藍底止於
 * 812、工具列在 812–874，按鈕底緣 778＝812−34（安全區）完全吻合。
 *
 * 解法：overlay 直接跟 visual viewport 走（top＝vv.offsetTop、
 * height＝vv.height），與聊天室模式 B（use-chat-viewport）同一套數學。
 * 鍵盤沒開：top 0、height 874，蓋滿全螢幕；鍵盤開著（pan 模型）：
 * top 340、height 472，正好是可視區，按鈕／輸入列／頂欄全在可視區內。
 * 這取代了 call-keyboard-shift 的平移補償（該位移在 PWA 是 0，在 pan 模型
 * 會與新定位重複補償），所以改用此 hook 的畫面不再掛 call-keyboard-shift。
 *
 * 只在手機版生效（與 useChatPortalTarget 同一條件：portal 到 body 時才需要；
 * 桌機 overlay 仍以 inset-0 填殼，不動）。回傳 undefined 時呼叫端照舊用
 * inset-0。初值在 render 時就讀（避免首幀閃一下 812 再跳 874）。
 */
const CALL_PHONE_QUERY = "(max-width: 500px) and (hover: none) and (pointer: coarse)";

function readCallViewportBox(): { top: number; height: number } | null {
    if (typeof window === "undefined") return null;
    if (typeof window.matchMedia !== "function") return null;
    if (!window.matchMedia(CALL_PHONE_QUERY).matches) return null;
    const vv = window.visualViewport;
    return {
        top: vv ? Math.round(vv.offsetTop) : 0,
        height: vv ? Math.round(vv.height) : window.innerHeight,
    };
}

export function useCallViewportBoxStyle(): CSSProperties | undefined {
    const [box, setBox] = useState<{ top: number; height: number } | null>(() => readCallViewportBox());

    useEffect(() => {
        if (typeof window === "undefined") return;
        if (typeof window.matchMedia !== "function") return;
        if (!window.matchMedia(CALL_PHONE_QUERY).matches) return;
        const vv = window.visualViewport;
        const update = () => {
            const next = readCallViewportBox();
            setBox((prev) =>
                prev && next && prev.top === next.top && prev.height === next.height ? prev : next,
            );
        };
        update();
        vv?.addEventListener("resize", update);
        vv?.addEventListener("scroll", update);
        window.addEventListener("resize", update);
        window.addEventListener("orientationchange", update);
        return () => {
            vv?.removeEventListener("resize", update);
            vv?.removeEventListener("scroll", update);
            window.removeEventListener("resize", update);
            window.removeEventListener("orientationchange", update);
        };
    }, []);

    return useMemo(
        () =>
            box
                ? ({ top: `${box.top}px`, height: `${box.height}px`, bottom: "auto" } as CSSProperties)
                : undefined,
        [box],
    );
}
