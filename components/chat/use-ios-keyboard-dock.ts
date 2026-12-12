"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject} from "react";

// ── iOS 鍵盤貼合（dock）：鍵盤彈起時，輸入列要往下貼到 ^ v ✓ 橫條正上方 ──
//
//
// 使用者糾正：往上頂會把聊天區壓得更小，是反的。她要的是鍵盤打開後看到的
// 聊天越多越好、輸入框盡量貼合鍵盤——輸入列要往下移、底緣貼到橫條正上方，
// 上面聊天區同時變大。^ v ✓ 橫條本身留著，只修距離。
//
//
// App 殼是 100lvh，iOS 鍵盤彈起時 layout viewport 不縮；輸入列是
// absolute bottom:0，版面上的底緣固定在殼底。鍵盤彈起時 Safari 平移
// visual viewport 把聚焦的輸入框帶進可視區，但平移會多留一段：實測
// 輸入列底緣 435px、^ v ✓ 橫條頂緣（= visualViewport 底緣）483px，
// 中間 48px 純黑——那 48px 就是平移多出來的部分，殼底下方沒有內容。
// 所以不是 App 裡哪個 bottom/padding 寫錯，CSS 寫死一個數字也修不了，
// 只能在執行時量實際間隙、往下補 exactly 那個間隙。
//
//
// use-call-keyboard-offset 的公式是 innerHeight − vv.height − vv.offsetTop，
// 它假設 visual viewport 底緣對齊 layout 底緣；Safari 平移多出的 48px
// 讓這個假設不成立，公式在實測狀態下算出 −48（844 − 483 − 409），
// clamp 到 0 就是 no-op。所以這裡不用鍵盤高度，改直接量
// visualViewport 底緣 − 輸入列底緣（getBoundingClientRect，visual 座標）。
//
//
// 量到的間隙是「已經扣掉目前 dock 的自然間隙」：rect.bottom 是套用
// transform 後的位置，先減掉 currentDock 還原，再跟 vv.height 比。
// 已經貼上了自然間隙就是 0，不會再補；將來 iOS 27.3 後 dvh 開始縮了，
// 輸入列自然位置就會貼到鍵盤、間隙歸零，dock 自動回到 0，不疊加。
// Android 不走這裡（它的 layout viewport 本來就會縮）。

/** 純函數：算這次要往下貼多少 px（可單元測試）。 */
export function computeIosKeyboardDock(
visualViewportHeight: number,
inputRowBottom: number,
inputRowHeight: number,
currentDock: number,
): number {
// 先扣掉已經套用的位移，還原成「沒有 dock 時」輸入列底緣的位置；
// 否則量一個已經貼上的輸入列會得到 0，dock 會來回震盪。
const naturalBottom = inputRowBottom - currentDock;
const gap = Math.max(0, Math.round(visualViewportHeight - naturalBottom));
// 保底：再怎麼移，整條輸入列都要留在可視區內。
const maxDock = Math.max(0, Math.round(visualViewportHeight - inputRowHeight));
return Math.min(gap, maxDock);
}

// iPadOS 13+ 的 UA 寫自己是 Macintosh，用 maxTouchPoints 跟 Mac 區分。
function isIOS(): boolean {
if (typeof window === "undefined" || typeof navigator === "undefined") return false;
if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

// 跟 use-call-keyboard-offset 同一個判定：沒有聚焦的可編輯元素就不可能有
// 鍵盤。iOS 有些收鍵盤路徑不發 visualViewport resize，這是確定性兜底，
// 避免 dock 卡在鍵盤高度上。
function hasEditableFocus(): boolean {
const el = document.activeElement;
if (!el) return false;
const tag = el.tagName;
if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
return el instanceof HTMLElement && el.isContentEditable;
}

// 跟 use-chat-bottom-reserve 同一個找法：輸入列（或多選列）是 wrapper 下
// data-ui="input" / "multi-select" 的子元素。
function findBottomOverlay(wrapper: HTMLElement): HTMLElement | null {
for (const child of Array.from(wrapper.children)) {
if (!(child instanceof HTMLElement)) continue;
const ui = child.dataset.ui;
if (ui === "input" || ui === "multi-select") return child;
}
return null;
}

/**
* 只在 iOS Safari 上作用。回傳一個 CSSProperties，帶
* `--ios-keyboard-dock: Npx`，由呼叫端併進聊天室 wrapper 的 style；
* styles/chat.css 用這個變數把輸入列與訊息列表一起往下移 N px。
* 非 iOS、鍵盤收起、輸入框失焦時都是 0。
*/
export function useIosKeyboardDockStyle<TWrapper extends HTMLElement>(
wrapperRef: RefObject<TWrapper | null>,
): CSSProperties {
const [dock, setDock] = useState(0);
const dockRef = useRef(0);
const setDockBoth = (next: number) => {
dockRef.current = next;
setDock((prev) => (prev === next? prev: next));
};

useEffect(() => {
if (typeof window === "undefined") return;
// 只在 iOS Safari 上作用；桌機、Android 走原來的路。
if (!isIOS()) return;

const viewport = window.visualViewport;
const update = () => {
const wrapper = wrapperRef.current;
if (!viewport ||!wrapper ||!hasEditableFocus()) {
setDockBoth(0);
return;
}
const overlay = findBottomOverlay(wrapper);
if (!overlay) {
setDockBoth(0);
return;
}
const rect = overlay.getBoundingClientRect();
setDockBoth(
computeIosKeyboardDock(viewport.height, rect.bottom, rect.height, dockRef.current),
);
};

// focus 切換到另一個輸入框時 focusout 先於 focusin，延遲分批重算，
// 校驗時若新輸入框已聚焦則不會誤歸零；覆蓋鍵盤開合動畫期。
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
window.addEventListener("orientationchange", scheduleUpdate);
window.addEventListener("focusin", scheduleUpdate);
window.addEventListener("focusout", scheduleUpdate);

return () => {
for (const timer of timers) window.clearTimeout(timer);
viewport?.removeEventListener("resize", update);
viewport?.removeEventListener("scroll", update);
window.removeEventListener("resize", update);
window.removeEventListener("orientationchange", scheduleUpdate);
window.removeEventListener("focusin", scheduleUpdate);
window.removeEventListener("focusout", scheduleUpdate);
};
}, [wrapperRef]);

return useMemo(() => ({ "--ios-keyboard-dock": `${dock}px`} as CSSProperties), [dock]);
}
