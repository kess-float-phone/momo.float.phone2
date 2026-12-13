"use client";

import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/**
 * Fix D（deploy #30）：聊天室 visual viewport 容器。
 *
 * 取代 #24–#29 的所有鍵盤補償（整包 wrapper 縮放、dock 平移、header 平移、
 * 輪詢、安全閥）。新架構是 portal＋fixed 容器：聊天室掛到 document.body，
 * 容器本身就是 visual viewport，header／訊息列表／輸入列不再各自平移。
 *
 * 座標目標（GPT 追問修正）：composer 底緣＝visual viewport 底緣
 * targetBottom ＝ vv.offsetTop ＋ vv.height，也就是原生附屬列（^ v ✓ 藥丸列，
 * WKFormAccessoryView）的上緣。絕對不要再加減 43px——那 43px 很可能就是
 * 原生列本身佔的空間，舊量測把原生列上緣當成鍵盤頂在量。
 *
 * 兩種模式（不要同時混用）：
 *   模式 A（預設）：容器純 position:fixed inset:0，零 vv 補償。layout viewport
 *     隨鍵盤縮小（iOS PWA resize 模型，innerHeight 約 480）時，容器底緣自然
 *     貼住附屬列上緣。
 *   模式 B（備案）：hook 把容器定位到 visual viewport（--chat-x／--chat-y／
 *     --chat-width／--chat-height），處理 fixed layout viewport 與可見 viewport
 *     不一致的情況。由 ?kbd=b 或 localStorage float.chatViewportMode 切換。
 *
 * 注意：getBoundingClientRect 的座標系在 WebKit 上有歧義（layout vs visual），
 * 模式 B 的 probe 公式假設 rect 與 fixed 定位共用 layout 原點；若裝置實測
 * composer 誤差接近 offsetTop，就是這個假設不成立，診斷快照會直接顯示
 * （見 chat-viewport-diagnostics.ts 的 composerError）。
 */

export type ChatViewportMode = "a" | "b";

export const CHAT_VIEWPORT_DEFAULT_MODE: ChatViewportMode = "a";

/** 模式覆寫：網址 ?kbd=a|b 優先，其次 localStorage，預設 A。 */
const MODE_STORAGE_KEY = "float.chatViewportMode";

export function resolveChatViewportMode(): ChatViewportMode {
    if (typeof window === "undefined") return CHAT_VIEWPORT_DEFAULT_MODE;
    try {
        const q = new URLSearchParams(window.location.search).get("kbd");
        if (q === "a" || q === "b") return q;
        const stored = window.localStorage.getItem(MODE_STORAGE_KEY);
        if (stored === "a" || stored === "b") return stored;
    } catch {
        /* storage 不可用時用預設，不影響聊天室 */
    }
    return CHAT_VIEWPORT_DEFAULT_MODE;
}

/**
 * 是否把聊天室 portal 到 document.body：只有 App 本身全螢幕的手機版才 portal。
 * 桌機瀏覽器是手機框（.phone-shell-wrap 有 transform，會困住 fixed 定位的
 * 反方向問題不存在——桌機沒有虛擬鍵盤，聊天室留在殼裡才是對的）。
 * 與 phone-shell 的手機版 media query 用同一條件。
 */
const PHONE_PORTAL_QUERY = "(max-width: 500px) and (hover: none) and (pointer: coarse)";

export function useChatPortalTarget(): boolean {
    const [matches, setMatches] = useState(false);
    useEffect(() => {
        if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
        const mq = window.matchMedia(PHONE_PORTAL_QUERY);
        const update = () => setMatches(mq.matches);
        update();
        mq.addEventListener("change", update);
        return () => mq.removeEventListener("change", update);
    }, []);
    return matches;
}

export type ChatViewportGeometryInput = {
    innerHeight: number;
    vvHeight: number;
    vvWidth: number;
    offsetTop: number;
    offsetLeft: number;
    /** 關閉時的視口高度高水位；0 表示尚未建立。 */
    baseline: number;
    editing: boolean;
    keyboardWasOpen: boolean;
    /** fixed probe 的矩形（與容器共用 fixed 原點）。 */
    fixedOriginTop: number;
    fixedOriginLeft: number;
};

export type ChatViewportGeometry = {
    x: number;
    y: number;
    width: number;
    height: number;
    baseline: number;
    keyboardOpen: boolean;
    /** 幾何指紋：相同就不重寫 DOM。 */
    key: string;
};

/**
 * 純函式：由實測幾何算出容器位置與鍵盤開合狀態（harness 直接測這個，不測 hook 本體）。
 * 容器底緣（layout 座標）＝ y ＋ height ＝ offsetTop ＋ vvHeight ＝ targetBottom，
 * 也就是原生附屬列上緣；這裡沒有任何 43px 補償。
 */
export function computeChatViewportGeometry(input: ChatViewportGeometryInput): ChatViewportGeometry {
    const height = input.vvHeight;
    const width = input.vvWidth;
    const offsetTop = input.offsetTop;
    const offsetLeft = input.offsetLeft;
    let baseline = input.baseline;
    if (baseline === 0) {
        baseline = Math.max(input.innerHeight, height);
    }
    // 與關閉時的視口比較，不是與 innerHeight 比較。
    const lostHeight = baseline - height;
    // Hysteresis：鍵盤動畫與小幅視口變化不會反覆開關。
    const keyboardOpen = input.keyboardWasOpen
        ? lostHeight > 60
        : input.editing && lostHeight > 120;
    if (!input.editing && !keyboardOpen) {
        baseline = Math.max(input.innerHeight, height);
    }
    // visual viewport 原點相對於實際 fixed 原點。
    const x = offsetLeft - input.fixedOriginLeft;
    const y = offsetTop - input.fixedOriginTop;
    const key = [x, y, width, height, baseline, keyboardOpen].join("|");
    return { x, y, width, height, baseline, keyboardOpen, key };
}

export type UseChatViewportOptions = {
    /** 模式 A（預設）：不寫 x／y／width／height，只寫 baseline＋data-keyboard＋捲到底。 */
    mode?: ChatViewportMode;
    /** 快取中未顯示的聊天室傳 false：不掛監聽、不寫 DOM。 */
    enabled?: boolean;
    /** portal 是否已生效：false 時等 portal 搬好再量（避免量到殼內舊位置）。 */
    portalReady?: boolean;
};

export function useChatViewport(
    viewportRef: RefObject<HTMLDivElement | null>,
    messagesRef: RefObject<HTMLElement | null>,
    opts?: UseChatViewportOptions,
) {
    const mode = opts?.mode ?? CHAT_VIEWPORT_DEFAULT_MODE;
    const enabled = opts?.enabled ?? true;
    const portalReady = opts?.portalReady ?? true;

    useLayoutEffect(() => {
        if (!enabled || !portalReady) return;
        const root = viewportRef.current;
        const list = messagesRef.current;
        if (!root || !list) return;
        const vv = window.visualViewport;
        let raf = 0;
        let baseline = 0;
        let keyboardWasOpen = false;
        let lastGeometry = "";
        let stickToBottom = true;
        const timers = new Set<number>();
        document.documentElement.classList.add("chat-active");

        // fixed 原點參考：量實際 fixed 定位原點，不假設它永遠是 0。
        const probe = document.createElement("div");
        probe.setAttribute("data-chat-viewport-probe", "");
        probe.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 1px;
            height: 1px;
            pointer-events: none;
            visibility: hidden;
        `;
        document.body.appendChild(probe);

        function isEditing() {
            const el = document.activeElement;
            return (
                el instanceof HTMLElement &&
                root!.contains(el) &&
                el.matches(
                    'textarea, input:not([type="button"]):not([type="submit"]), [contenteditable="true"]',
                )
            );
        }

        function distanceFromBottom() {
            return list!.scrollHeight - list!.clientHeight - list!.scrollTop;
        }

        function scrollToLatest() {
            list!.scrollTop = list!.scrollHeight;
        }

        function onListScroll() {
            stickToBottom = distanceFromBottom() < 48;
        }

        function update() {
            raf = 0;
            // 快取中 display:none 的聊天室：不量測、不寫入（等顯示再由事件重算）。
            if (root!.getClientRects().length === 0) return;
            const height = vv?.height ?? window.innerHeight;
            const width = vv?.width ?? window.innerWidth;
            const offsetTop = vv?.offsetTop ?? 0;
            const offsetLeft = vv?.offsetLeft ?? 0;
            const editing = isEditing();
            const fixedOrigin = probe.getBoundingClientRect();
            const g = computeChatViewportGeometry({
                innerHeight: window.innerHeight,
                vvHeight: height,
                vvWidth: width,
                offsetTop,
                offsetLeft,
                baseline,
                editing,
                keyboardWasOpen,
                fixedOriginTop: fixedOrigin.top,
                fixedOriginLeft: fixedOrigin.left,
            });
            baseline = g.baseline;
            const opening = g.keyboardOpen && !keyboardWasOpen;
            const closing = !g.keyboardOpen && keyboardWasOpen;
            if (g.key !== lastGeometry) {
                lastGeometry = g.key;
                // 桌布基準：兩種模式都寫；模式 A 的容器尺寸由 CSS inset:0 決定，不寫 x／y／w／h。
                root!.style.setProperty("--chat-baseline", `${g.baseline}px`);
                if (mode === "b") {
                    root!.style.setProperty("--chat-x", `${g.x}px`);
                    root!.style.setProperty("--chat-y", `${g.y}px`);
                    root!.style.setProperty("--chat-width", `${g.width}px`);
                    root!.style.setProperty("--chat-height", `${g.height}px`);
                } else {
                    root!.style.removeProperty("--chat-x");
                    root!.style.removeProperty("--chat-y");
                    root!.style.removeProperty("--chat-width");
                    root!.style.removeProperty("--chat-height");
                }
                root!.dataset.keyboard = g.keyboardOpen ? "open" : "closed";
                if (opening || closing || stickToBottom) {
                    scrollToLatest();
                    stickToBottom = true;
                }
            }
            keyboardWasOpen = g.keyboardOpen;
        }

        function schedule() {
            if (!raf) {
                raf = requestAnimationFrame(update);
            }
        }

        // 有界 settle，不是輪詢：鍵盤動畫期間補算三次，之後不再觸發。
        function settle() {
            schedule();
            for (const delay of [100, 300, 600]) {
                const timer = window.setTimeout(() => {
                    timers.delete(timer);
                    schedule();
                }, delay);
                timers.add(timer);
            }
        }

        function onOrientationChange() {
            baseline = 0;
            lastGeometry = "";
            settle();
        }

        vv?.addEventListener("resize", schedule);
        vv?.addEventListener("scroll", schedule);
        window.addEventListener("resize", schedule);
        window.addEventListener("orientationchange", onOrientationChange);
        window.addEventListener("pageshow", settle);
        document.addEventListener("focusin", settle);
        document.addEventListener("focusout", settle);
        list.addEventListener("scroll", onListScroll, { passive: true });
        const observer = new ResizeObserver(() => {
            if (stickToBottom) scrollToLatest();
        });
        observer.observe(list);
        update();
        scrollToLatest();

        return () => {
            cancelAnimationFrame(raf);
            timers.forEach(clearTimeout);
            vv?.removeEventListener("resize", schedule);
            vv?.removeEventListener("scroll", schedule);
            window.removeEventListener("resize", schedule);
            window.removeEventListener("orientationchange", onOrientationChange);
            window.removeEventListener("pageshow", settle);
            document.removeEventListener("focusin", settle);
            document.removeEventListener("focusout", settle);
            list.removeEventListener("scroll", onListScroll);
            observer.disconnect();
            probe.remove();
            document.documentElement.classList.remove("chat-active");
        };
    }, [viewportRef, messagesRef, mode, enabled, portalReady]);
}

export default useChatViewport;
