"use client";
import { useEffect, useRef, type RefObject } from "react";

/**
 * iOS 鍵盤貼合 Fix C（deploy #29，取代 #24/#27/#28 的整包 wrapper 縮放）。
 *
 * Kess 的驗收規格（2026-12-13 08:10，原話）：
 *   「打字時鍵盤升起時輸入框要緊貼鍵盤，角色名字、返回鍵那塊和背景圖不動，
 *    但對話氣泡要被往上推，才能在打字同時看到最新的訊息」
 * 拆解：
 *   1. 輸入列底緣緊貼鍵盤頂緣，空隙歸零。
 *   2. 標題列（角色名字、返回鍵）維持可見、維持在原位，不消失、不亂移。
 *   3. 背景圖不動（不位移、不縮放）。
 *   4. 對話氣泡被往上推，最新訊息在打字時看得到（列表捲到最新訊息停在輸入列上方）。
 * 另加：打字時穩定，不閃爍、不打斷注音組字（08:18 錄影症狀）。
 *
 * 設計（只動輸入列＋訊息列表＋標題列，不動整包 wrapper）：
 *   - wrapper 完全不縮、不搬（不寫 --vv-room-top / --vv-room-height），所以背景
 *     （掛在 wrapper 的 style 上）與標題列的原始版面一動不動。
 *   - 輸入列＋訊息列表沿用既有 dock 機制：CSS translateY(var(--ios-keyboard-dock))，
 *     下移量 = 實測缺口 gap = vv.height - 輸入列自然底緣（見 computeKeyboardDock）。
 *   - 標題列是 wrapper 的絕對定位子元素（top: 0），iOS 鍵盤彈起時 visual
 *     viewport 往上平移 offsetTop，標題列會被帶出可視區；補
 *     translateY(var(--vv-header-shift)) = offsetTop 把它拉回畫面頂部。
 *   - 輸入列下移後會超出 874px 的殼（layout 底緣 874 → 917），會被四層祖先的
 *     overflow: hidden 裁掉；改用 JS 在 <html> 上開關 vv-keyboard-open class，
 *     由 CSS 放開 wrapper / .chat-app / .phone-shell / .app-root / html/body 的
 *     overflow（見 styles/chat.css 與 styles/phone-shell.css）。不用 :has()、
 *     不用 CSS.supports 偵測，#28 的安全閥問題不再存在。
 *   - 打字穩定：不用 React state、不用 500ms 輪詢；只在 visualViewport resize /
 *     scroll、window resize、focusin / focusout（＋鍵盤動畫期間 50/250/600ms 三次
 *     補算）時重算，且只有數值變化超過 0.5px 才寫 DOM。打字期間不碰 textarea、
 *     不重渲染聊天室、不重掛載輸入框，注音組字不會被打斷。
 *   - 列表重釘到底：只在「鍵盤關 → 開」的轉換瞬間做一次（且只在原本已貼底
 *     120px 內時），打字期間不再反覆重釘。
 *
 * 為什麼 #28 在她完全重開後數字跟 #27 一模一樣（431/550，空隙 119）：
 *   #28 的安全閥 CSS.supports("selector(:has(*))") 在她裝置上（或載入的是
 *   #27 舊 bundle）回傳 false → hook 走回夾限版 top = min(offsetTop, 392)，
 *   行為與 #27 完全相同。另有兩個潛伏 bug：phone-shell.css 的兩個 :has() 規則
 *   是「巢狀 :has()」，屬於無效 CSS，瀏覽器整條丟掉；且 wrapper 本身與
 *   html/body 的 overflow 從未被放開，即使不夾限，輸入列也會被裁到看不見。
 *   Fix C 把安全閥與 :has() 全部拿掉，改用 class 開關，線上載入哪一版可由
 *   window.__floatVvDebug.version 直接確認（"fix-c-29"）。
 *
 * 幾何驗證（歸一化 0–1000，截圖 1206×2622）：
 *   無 hook 狀態：offsetTop 435、vv.height 482、輸入列自然底緣 439（layout 874）
 *     → inputShift = 482 - 439 = 43 → 畫面底緣 482 = 鍵盤頂，空隙 0；
 *     headerShift = 435 → 標題列回畫面頂部。
 *   #27 狀態：offsetTop 497、輸入列畫面 377 → inputShift = 482 - 377 = 105
 *     → 畫面底緣 482，空隙 0（公式以實測為準，自動修正）。
 *   PWA 整頁縮小模型（innerHeight 跟著縮到 ~480，offsetTop 0）：
 *     baseline - vv.height ≈ 0 → 不啟動，輸入列本來就貼鍵盤，shifts 全 0。
 */

export const FIX_C_VERSION = "fix-c-29";

/** 允許鍵盤開啟判定的最小高度差（px，沿用 #27 的閾值，防工具列誤觸）。 */
const KEYBOARD_OPEN_THRESHOLD_PX = 100;
/** 列表「已貼底」的判定距離（px，沿用 use-chat-bottom-reserve 的 120px）。 */
const NEAR_BOTTOM_PX = 120;
/** DOM 寫入的變化閾值（px）：小於它不寫，避免打字期間反覆重排。 */
const WRITE_EPSILON_PX = 0.5;

export type KeyboardDockResult = {
    /** 鍵盤是否開啟（且焦點在可編輯元素上）。 */
    active: boolean;
    /** 標題列要往下平移的量（px）＝ visualViewport.offsetTop。 */
    headerShift: number;
    /** 輸入列＋訊息列表要往下平移的量（px）＝ 實測缺口。 */
    inputShift: number;
};

/**
 * 純函式：由實測幾何算出標題列與輸入列的平移量。
 *
 * @param baselineHeight 內頁高度高水位（鍵盤關著時的 window.innerHeight）。
 * @param visualViewportHeight visualViewport.height（鍵盤彈起時變小）。
 * @param visualViewportOffsetTop visualViewport.offsetTop（iOS 平移量，鍵盤關著時 0）。
 * @param inputRowBottom 輸入列 getBoundingClientRect().bottom（畫面座標，含目前已套用的平移）。
 * @param inputRowHeight 輸入列 getBoundingClientRect().height。
 * @param currentDock 目前已套用的 inputShift（用來還原「自然底緣」，避免震盪）。
 * @param hasEditableFocus 焦點是否在可編輯元素（input / textarea / contenteditable）上。
 * @param inputRowBottom 為 null 時表示找不到輸入列（只移標題列，輸入列不動）。
 */
export function computeKeyboardDock(
    baselineHeight: number,
    visualViewportHeight: number,
    visualViewportOffsetTop: number,
    inputRowBottom: number | null,
    inputRowHeight: number | null,
    currentDock: number,
    hasEditableFocus: boolean,
): KeyboardDockResult {
    const inactive: KeyboardDockResult = { active: false, headerShift: 0, inputShift: 0 };
    if (!Number.isFinite(baselineHeight) || baselineHeight <= 0) return inactive;
    if (!Number.isFinite(visualViewportHeight) || visualViewportHeight <= 0) return inactive;
    const shrunk = baselineHeight - visualViewportHeight;
    const keyboardOpen = hasEditableFocus && shrunk > KEYBOARD_OPEN_THRESHOLD_PX;
    if (!keyboardOpen) return inactive;

    const headerShift = Math.max(0, Math.round(visualViewportOffsetTop || 0));

    let inputShift = 0;
    if (inputRowBottom != null && inputRowHeight != null) {
        // 自然底緣 = 目前畫面底緣 - 已套用的平移（還原後才能正確算缺口，否則會越推越遠）。
        const naturalBottom = inputRowBottom - currentDock;
        const gap = Math.max(0, Math.round(visualViewportHeight - naturalBottom));
        // 上限：輸入列整條必須留在可視區內（不被鍵盤蓋掉），且絕不往上推。
        const maxShift = Math.max(0, Math.round(visualViewportHeight - inputRowHeight));
        inputShift = Math.min(gap, maxShift);
    }
    return { active: true, headerShift, inputShift };
}

/**
 * 鍵盤開啟時視窗高度基準：取歷史最大值，避免 iOS PWA 整頁縮小時
 * （innerHeight 跟著鍵盤縮）把基準拉低、導致算不出鍵盤。
 * （沿用 #27 的高水位做法。）
 */
export function computeNextBaseline(current: number, candidate: number): number {
    if (!Number.isFinite(candidate) || candidate <= 0) return current;
    if (!Number.isFinite(current) || current <= 0) return candidate;
    return Math.max(current, candidate);
}

type DebugInfo = {
    version: string;
    innerHeight: number;
    vvHeight: number;
    vvOffsetTop: number;
    baseline: number;
    focused: boolean;
    active: boolean;
    headerShift: number;
    inputShift: number;
    updatedAt: string;
};

declare global {
    interface Window {
        __floatVvDebug?: DebugInfo;
    }
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === "TEXTAREA") return true;
    if (tag === "INPUT") {
        const type = (target as HTMLInputElement).type;
        return type !== "checkbox" && type !== "radio" && type !== "range" && type !== "button" && type !== "submit" && type !== "file";
    }
    return false;
}

/** 找到輸入列（或多選列）：wrapper 的直接子元素，data-ui="input" / "multi-select"。 */
function findBottomOverlay(wrapper: HTMLElement): HTMLElement | null {
    for (const child of Array.from(wrapper.children)) {
        const el = child as HTMLElement;
        const ui = el.getAttribute("data-ui");
        if (ui === "input" || ui === "multi-select") return el;
    }
    // 兜底：直接子元素沒找到時，全樹找（結構變動時仍能運作）。
    return wrapper.querySelector<HTMLElement>('[data-ui="input"]');
}

/** 找到訊息列表：wrapper 的直接子元素，.page-body.chat-room-main-pane。 */
function findMessageList(wrapper: HTMLElement): HTMLElement | null {
    for (const child of Array.from(wrapper.children)) {
        const el = child as HTMLElement;
        if (el.classList.contains("page-body") && el.classList.contains("chat-room-main-pane")) return el;
    }
    return null;
}

/**
 * iOS 鍵盤貼合（Fix C）：只動輸入列＋訊息列表（--ios-keyboard-dock）與標題列
 * （--vv-header-shift），不動整包 wrapper、不動背景。
 *
 * 寫法：直接寫 DOM（style.setProperty / setAttribute / classList），不經 React
 * state，所以打字期間不會觸發聊天室重渲染、不會打斷注音組字。
 * 觸發：visualViewport resize/scroll、window resize、focusin/focusout
 * （＋鍵盤動畫期間 50/250/600ms 三次補算）；沒有輪詢。
 */
export function useIosVisualViewportTrack(wrapperRef: RefObject<HTMLElement | null>) {
    const baselineRef = useRef(0);
    const lastAppliedRef = useRef<{ active: boolean; headerShift: number; inputShift: number }>({
        active: false,
        headerShift: 0,
        inputShift: 0,
    });
    const retryTimersRef = useRef<number[]>([]);

    useEffect(() => {
        if (typeof window === "undefined") return;
        const vv = window.visualViewport;
        if (!vv) return;
        const ua = window.navigator?.userAgent ?? "";
        const isIOS = /iP(hone|ad|od)/i.test(ua) || (/Mac/i.test(ua) && typeof TouchEvent !== "undefined");
        if (!isIOS) return;

        const wrapper = wrapperRef.current;
        if (!wrapper) return;

        const clearRetryTimers = () => {
            for (const id of retryTimersRef.current) window.clearTimeout(id);
            retryTimersRef.current = [];
        };

        /** 列表重釘到底：只在原本已貼底（120px 內）時才釘，不搶使用者自己往上捲的位置。 */
        const pinListToBottomIfNearBottom = () => {
            const list = findMessageList(wrapper);
            if (!list) return;
            const distanceToBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
            if (distanceToBottom < NEAR_BOTTOM_PX) {
                requestAnimationFrame(() => {
                    list.scrollTop = list.scrollHeight;
                });
            }
        };

        const apply = () => {
            const innerHeight = window.innerHeight;
            const vvHeight = vv.height;
            const vvOffsetTop = vv.offsetTop;
            baselineRef.current = computeNextBaseline(baselineRef.current, innerHeight);

            const activeElement = document.activeElement;
            const focused = isEditableTarget(activeElement);

            const overlay = findBottomOverlay(wrapper);
            const rect = overlay?.getBoundingClientRect();
            const currentDock = lastAppliedRef.current.inputShift;
            const result = computeKeyboardDock(
                baselineRef.current,
                vvHeight,
                vvOffsetTop,
                rect ? rect.bottom : null,
                rect ? rect.height : null,
                currentDock,
                focused,
            );

            // 版本識別：下次驗收先讀這個，確認載入的是哪一版（防 PWA 舊 bundle 誤判）。
            window.__floatVvDebug = {
                version: FIX_C_VERSION,
                innerHeight,
                vvHeight,
                vvOffsetTop,
                baseline: baselineRef.current,
                focused,
                active: result.active,
                headerShift: result.headerShift,
                inputShift: result.inputShift,
                updatedAt: new Date().toISOString(),
            };
            wrapper.setAttribute("data-vv-version", FIX_C_VERSION);

            const prev = lastAppliedRef.current;
            const changed =
                prev.active !== result.active ||
                Math.abs(prev.headerShift - result.headerShift) > WRITE_EPSILON_PX ||
                Math.abs(prev.inputShift - result.inputShift) > WRITE_EPSILON_PX;
            if (!changed) return;
            const wasActive = prev.active;
            lastAppliedRef.current = result;

            if (result.active) {
                wrapper.style.setProperty("--ios-keyboard-dock", `${result.inputShift}px`);
                wrapper.style.setProperty("--vv-header-shift", `${result.headerShift}px`);
                wrapper.setAttribute("data-vv-keyboard", "");
                document.documentElement.classList.add("vv-keyboard-open");
                // 只在「關 → 開」的轉換瞬間重釘到底一次；打字期間不再反覆重釘。
                if (!wasActive) {
                    pinListToBottomIfNearBottom();
                    window.setTimeout(pinListToBottomIfNearBottom, 250);
                }
            } else {
                wrapper.style.removeProperty("--ios-keyboard-dock");
                wrapper.style.removeProperty("--vv-header-shift");
                wrapper.removeAttribute("data-vv-keyboard");
                document.documentElement.classList.remove("vv-keyboard-open");
            }
        };

        const scheduleApply = () => {
            clearRetryTimers();
            apply();
            // 鍵盤開合是動畫（約 250–350ms），動畫期間數值一直變，三次補算跟上動畫。
            // 這是有界的三次，不是輪詢；動畫結束後不再觸發。
            for (const delay of [50, 250, 600]) {
                retryTimersRef.current.push(window.setTimeout(apply, delay));
            }
        };

        const onViewportChange = () => apply();
        const onResize = () => apply();
        const onFocusIn = (e: FocusEvent) => {
            if (isEditableTarget(e.target)) scheduleApply();
        };
        const onFocusOut = (e: FocusEvent) => {
            if (isEditableTarget(e.target)) scheduleApply();
        };
        const onOrientationChange = () => {
            baselineRef.current = 0;
            scheduleApply();
        };

        vv.addEventListener("resize", onViewportChange);
        vv.addEventListener("scroll", onViewportChange);
        window.addEventListener("resize", onResize);
        window.addEventListener("focusin", onFocusIn);
        window.addEventListener("focusout", onFocusOut);
        window.addEventListener("orientationchange", onOrientationChange);
        apply();

        return () => {
            clearRetryTimers();
            vv.removeEventListener("resize", onViewportChange);
            vv.removeEventListener("scroll", onViewportChange);
            window.removeEventListener("resize", onResize);
            window.removeEventListener("focusin", onFocusIn);
            window.removeEventListener("focusout", onFocusOut);
            window.removeEventListener("orientationchange", onOrientationChange);
            wrapper.style.removeProperty("--ios-keyboard-dock");
            wrapper.style.removeProperty("--vv-header-shift");
            wrapper.removeAttribute("data-vv-keyboard");
            document.documentElement.classList.remove("vv-keyboard-open");
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
}

export default useIosVisualViewportTrack;
