"use client";

import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/**
 * Fix E（deploy #31）：聊天室 visual viewport 容器。
 *
 * 取代 #24–#29 的所有鍵盤補償（整包 wrapper 縮放、dock 平移、header 平移、
 * 輪詢、安全閥）。新架構是 portal＋fixed 容器：聊天室掛到 document.body，
 * 容器本身就是 visual viewport，header／訊息列表／輸入列不再各自平移。
 *
 * 座標目標：composer 底緣＝visual viewport 底緣
 * targetBottom ＝ vv.offsetTop ＋ vv.height，也就是原生附屬列（^ v ✓ 藥丸列，
 * WKFormAccessoryView）的上緣。絕對不要再加減 43px——那 43px 很可能就是
 * 原生列本身佔的空間，舊量測把原生列上緣當成鍵盤頂在量。
 *
 * Fix D（#30）實測結果（Kess 09:29 截圖，1206×2622，螢幕 874 CSS px）：
 * 輸入列其實已經貼住（白輸入區底緣 472 CSS px、鍵盤區頂緣 472、空隙 0），
 * 唯一的問題是標題列：鍵盤開啟時標題列完全消失、桌布被往上推 340 CSS px。
 * 原因是她的手機是 pan 模型：鍵盤開時 layout viewport 只縮到 812、
 * visual viewport 平移 offsetTop＝340（340＋472＝812），模式 A（零補償）
 * 的容器頂留在 layout 0，標題與桌布一起被推出可視區。
 * 所以 Fix E 把模式 B 改為預設：容器跟著 visual viewport 走
 * （y＝offsetTop、height＝vv.height），標題留在可視區頂部，輸入列維持貼住。
 *
 * 兩種模式（不要同時混用）：
 *   模式 B（預設）：hook 把容器定位到 visual viewport（--chat-x／--chat-y／
 *     --chat-width／--chat-height），處理 fixed layout viewport 與可見 viewport
 *     不一致的情況（pan 模型與 resize 模型都適用；resize 模型 offsetTop＝0，
 *     結果與模式 A 相同）。
 *   模式 A（覆寫）：容器純 position:fixed inset:0，零 vv 補償。只在模式 B
 *     出問題時由 ?kbd=a 或 localStorage float.chatViewportMode 切回。
 *
 * Probe 座標系自校準（Fix E 關鍵）：getBoundingClientRect 在 WebKit 上可能是
 * layout 座標也可能是 visual 座標；舊公式 y＝offsetTop－probeRect.top 只在
 * layout 座標下正確，visual 座標下會把 offsetTop 算兩次（y＝2·offsetTop，
 * 輸入列被鍵盤蓋住）。detectRectCoordSystem() 用 fixed probe（top:0）的 rect
 * 在執行時判定：probeRect.top ≈ 0 → layout；≈ −offsetTop → visual；
 * 兩者都不是 → ambiguous（暫用 layout 公式＋把 y 夾在 [0, offsetTop]，
 * 下一輪更新再判定）。診斷快照（chat-viewport-diagnostics.ts）用同一判定
 * 算 headerError／composerError／wallpaperError。
 */

export type ChatViewportMode = "a" | "b";

/** Fix E：模式 B 改為預設（Kess 的手機是 pan 模型，模式 A 修不了）。 */
export const CHAT_VIEWPORT_DEFAULT_MODE: ChatViewportMode = "b";

/** 模式覆寫：網址 ?kbd=a|b 優先，其次 localStorage，預設 B。 */
const MODE_STORAGE_KEY = "float.chatViewportMode";

/** 有沒有手動指定模式（網址 ?kbd= 或存過的設定） */
export function isViewportModeOverridden(): boolean {
    if (typeof window === "undefined") return false;
    try {
        const valid = (value: string | null) => value === "a" || value === "b";
        return valid(new URLSearchParams(window.location.search).get("kbd")) || valid(window.localStorage.getItem(MODE_STORAGE_KEY));
    } catch {
        return false;
    }
}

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

export type RectCoordSystem = "layout" | "visual" | "ambiguous";

/**
 * 判定 getBoundingClientRect() 的座標系（Fix E 關鍵，純函式，harness 直接測）。
 *
 * probe 是 position:fixed;top:0;left:0 的元素，它的 rect 應該是：
 *   layout 座標：probeRect.top ≈ fixed 原點（通常 0）
 *   visual 座標：probeRect.top ≈ fixed 原點 − offsetTop（通常 −offsetTop）
 * offsetTop 很小時兩者無法區分也不需要區分（兩種公式結果相同）。
 * 優先用垂直軸判定（鍵盤是垂直平移）；垂直軸無法判定（offsetTop≈0 或
 * 數值落在兩者之間）時再看水平軸；都無法判定回 "layout"（與 Fix D 相同）。
 */
export function detectRectCoordSystem(
    probeTop: number,
    offsetTop: number,
    probeLeft = 0,
    offsetLeft = 0,
): RectCoordSystem {
    const decide = (probe: number, offset: number): RectCoordSystem | null => {
        if (Math.abs(offset) <= 2) return null;
        const tol = Math.max(2, Math.abs(offset) * 0.02);
        if (Math.abs(probe) <= tol) return "layout";
        if (Math.abs(probe + offset) <= tol) return "visual";
        return "ambiguous";
    };
    const vertical = decide(probeTop, offsetTop);
    if (vertical !== null && vertical !== "ambiguous") return vertical;
    const horizontal = decide(probeLeft, offsetLeft);
    if (horizontal !== null && horizontal !== "ambiguous") return horizontal;
    if (vertical === "ambiguous" || horizontal === "ambiguous") return "ambiguous";
    return "layout";
}

function clamp(value: number, lo: number, hi: number): number {
    return value < lo ? lo : value > hi ? hi : value;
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
    /** probe 座標系判定結果（Fix E）。 */
    coordSystem: RectCoordSystem;
    /** 桌布頂部在螢幕上的位置：0 表示桌布頂部貼住螢幕頂部（開／關不動）。 */
    wallpaperScreenTop: number;
};

/**
 * 純函式：由實測幾何算出容器位置與鍵盤開合狀態（harness 直接測這個，不測 hook 本體）。
 * 容器底緣（layout 座標）＝ y ＋ height ＝ offsetTop ＋ vvHeight ＝ targetBottom，
 * 也就是原生附屬列上緣；這裡沒有任何 43px 補償。
 *
 * Fix E：y／x 由 probe 座標系自校準算出。容器頂的 CSS top ＝ layout 座標 offsetTop
 * 減掉 fixed 原點；原點由 probe rect 與判定結果推出（layout：原點＝probeRect；
 * visual：原點＝probeRect＋offset）。再把 y／x 夾在 [0, offset] 內當安全網：
 * 座標系誤判時 offsetTop 會被算兩次（y＝2·offsetTop），夾住後最多只錯一個
 * 原點偏移，不會把輸入列推到鍵盤底下。
 * 桌布錨在容器頂部（.chat-wallpaper top:0）：桌布的 layout 頂＝原點＋y，
 * 螢幕位置＝layout 頂 − offsetTop；校準正確時恆為 0（開／關不動）。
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
    // Fix E：probe 座標系自校準。
    const coordSystem = detectRectCoordSystem(
        input.fixedOriginTop,
        offsetTop,
        input.fixedOriginLeft,
        offsetLeft,
    );
    const originTop =
        coordSystem === "visual" ? input.fixedOriginTop + offsetTop : input.fixedOriginTop;
    const originLeft =
        coordSystem === "visual" ? input.fixedOriginLeft + offsetLeft : input.fixedOriginLeft;
    // visual 座標系下 −probeTop 就是 offsetTop − origin，與 layout 公式同值。
    let y = offsetTop - originTop;
    let x = offsetLeft - originLeft;
    // 安全網：容器頂不得超出可視區頂。
    y = clamp(y, Math.min(0, offsetTop), Math.max(0, offsetTop));
    x = clamp(x, Math.min(0, offsetLeft), Math.max(0, offsetLeft));
    // 桌布螢幕位置（校準正確時恆為 0；診斷快照用實際 rect 再驗一次）。
    const wallpaperScreenTop = originTop + y - offsetTop;
    const key = [x, y, width, height, baseline, keyboardOpen].join("|");
    return { x, y, width, height, baseline, keyboardOpen, key, coordSystem, wallpaperScreenTop };
}

export type UseChatViewportOptions = {
    /** 模式 B（預設）：寫 x／y／width／height，把容器定位到 visual viewport。
        模式 A（覆寫）：不寫 x／y／width／height，只寫 baseline＋data-keyboard＋捲到底。 */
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
