"use client";

import { useEffect, type RefObject } from "react";

// ── iOS 鍵盤：聊天室跟著 visual viewport 走（deploy #24）──
//
// 問題（Kess 06:26–06:29 實測，全聊天室都一樣，不是單一聊天室接線問題）：
//   1. 鍵盤升起時輸入列浮在鍵盤上方約 50px（CSS px），中間一段黑；
//   2. 鍵盤升起時訊息區整個變黑、看不到訊息、也看不到頂部列；
//   3. 鍵盤收起後頂部標題列（角色名字）沒有回來，視圖沒有恢復。
//
// 根因：聊天室整間都是用 layout viewport 座標排的（殼 100lvh、
// .chat-room-wrapper 是 relative、header / .page-body / .chat-input-bar
// 全是 absolute inset 定位）。iOS Safari 在鍵盤彈起時不縮 layout viewport
// （layout.tsx 的 interactiveWidget: "resizes-content" 要 Safari 27.3 才生效），
// 它只平移 visual viewport：看得見的視窗變成 layout 裡被平移過的一段。
// App 裡原本沒有任何程式去跟著 visual viewport 調整版面——
// useIosKeyboardDockStyle 只量間隙、把輸入列跟訊息列表往下 translate 幾個 px：
//   - 它修不了標題列：header 是 absolute top:0，平移後直接被移出可視區；
//   - 它修不了訊息區變黑：訊息列表沒有跟著可視區縮，看到的是被平移的切片，
//     平移一超出去（實測 Safari 會多平移約 50px，見 06:28 截圖：
//     輸入列底緣 417、^ v ✓ 橫條頂緣 467，中間 50px 是 layout 底緣下方的黑），
//     切片就落在沒有內容的位置，整片黑；
//   - 它修不了收起後不恢復：收鍵盤的部分路徑不發 visualViewport resize
//     （通話畫面已知的同一問題，見 use-call-keyboard-offset.ts 的註解），
//     偏移卡住，視圖停在被平移的狀態。
// LINE 是原生 App，iOS 直接告訴它鍵盤多高、輸入列釘在鍵盤上、訊息區跟著縮；
// 網頁要達到同樣效果，只能讓聊天室自己跟著 visual viewport 走。
//
// 做法：鍵盤彈起時，把聊天室 wrapper 縮成剛好等於 visual viewport：
//   margin-top = visualViewport.offsetTop（wrapper 頂緣對齊可視區頂緣），
//   height = visualViewport.height（wrapper 底緣對齊鍵盤頂緣）。
// 這樣 header 固定在可視區頂部、訊息列表縮到可視區高度、
// 輸入列（absolute bottom:0）底緣剛好貼在鍵盤頂緣——不用量間隙，
// 貼合是結構上保證的。鍵盤收起就把兩個變數跟標記清掉，版面回到整殼，
// 標題列跟最新訊息一起回來。
// 將來 iOS 27.3 後 layout viewport 開始跟著縮，innerHeight − vv.height
// 自然歸零，這個 hook 會自己停用，不疊加。
// Android / 桌機不走這裡（它們的 layout viewport 本來就會縮）。

/** 鍵盤判定門檻：visual viewport 縮了超過這個 px 才算鍵盤彈起。
 *  Safari 底部工具列顯隱只會動約 50px，鍵盤至少 250px，100px 不會誤判。 */
const KEYBOARD_OPEN_THRESHOLD_PX = 100;

/** 純函數：算這次聊天室要不要跟著 visual viewport、跟到哪（可單元測試）。 */
export function computeVisualViewportTrack(
  innerHeight: number,
  visualViewportHeight: number,
  visualViewportOffsetTop: number,
  hasEditableFocus: boolean,
): { active: boolean; top: number; height: number } {
  // 沒有聚焦的可編輯元素就不可能有鍵盤：這是確定性兜底，
  // 收鍵盤不發 visualViewport resize 的路徑也靠它把狀態清掉
  //（跟 use-call-keyboard-offset 同一個做法）。
  // visualViewport 高度異常（<= 0）時也不跟，避免把聊天室壓扁。
  if (visualViewportHeight <= 0) return { active: false, top: 0, height: 0 };
  const shrunk = innerHeight - visualViewportHeight;
  const keyboardOpen = hasEditableFocus && shrunk > KEYBOARD_OPEN_THRESHOLD_PX;
  if (!keyboardOpen) return { active: false, top: 0, height: 0 };
  // wrapper 在畫面上剛好蓋住 visual viewport：
  // 頂緣 = offsetTop（可視區頂緣），高度 = vv.height（底緣 = 鍵盤頂緣）。
  return {
    active: true,
    top: Math.max(0, Math.round(visualViewportOffsetTop)),
    height: Math.max(0, Math.round(visualViewportHeight)),
  };
}

// iPadOS 13+ 的 UA 寫自己是 Macintosh，用 maxTouchPoints 跟 Mac 區分。
function isIOS(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

// 跟 use-call-keyboard-offset / use-ios-keyboard-dock 同一個判定。
function hasFocusedEditable(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * 只在 iOS Safari 上作用。直接改 wrapper 的 DOM（跟 useChatBottomReserve
 * 直接寫 wrapper.style 同一個做法，不經過 React state，避免重渲染）：
 * 鍵盤彈起時寫 --vv-room-top / --vv-room-height 並掛 data-vv-keyboard，
 * styles/chat.css 據此把 wrapper 縮成 visual viewport；
 * 鍵盤收起／失焦／非 iOS 時全部清掉，版面回到整殼。
 * 捲動不用這裡管：useChatBottomReserve 本來就聽 visualViewport resize/scroll，
 * 鍵盤開合時會把訊息列表釘在底部；wrapper 高度恢復時 scrollTop 會被瀏覽器
 * clamp 回新的最大值，也就是底部。
 */
export function useIosVisualViewportTrack<TWrapper extends HTMLElement>(
  wrapperRef: RefObject<TWrapper | null>,
): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    // 只在 iOS Safari 上作用；桌機、Android 走原來的路。
    if (!isIOS()) return;

    const viewport = window.visualViewport;
    if (!viewport) return;

    const apply = () => {
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const track = computeVisualViewportTrack(
        window.innerHeight,
        viewport.height,
        viewport.offsetTop,
        hasFocusedEditable(),
      );
      if (!track.active) {
        wrapper.style.removeProperty("--vv-room-top");
        wrapper.style.removeProperty("--vv-room-height");
        wrapper.removeAttribute("data-vv-keyboard");
        return;
      }
      wrapper.style.setProperty("--vv-room-top", `${track.top}px`);
      wrapper.style.setProperty("--vv-room-height", `${track.height}px`);
      wrapper.setAttribute("data-vv-keyboard", "");
    };

    // focus 切換到另一個輸入框時 focusout 先於 focusin，延遲分批重算，
    // 校驗時若新輸入框已聚焦則不會誤歸零；覆蓋鍵盤開合動畫期。
    const timers: number[] = [];
    const scheduleApply = () => {
      apply();
      for (const delay of [50, 250, 600]) {
        timers.push(window.setTimeout(apply, delay));
      }
    };

    apply();
    viewport.addEventListener("resize", apply);
    viewport.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", scheduleApply);
    window.addEventListener("focusin", scheduleApply);
    window.addEventListener("focusout", scheduleApply);

    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      viewport.removeEventListener("resize", apply);
      viewport.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", scheduleApply);
      window.removeEventListener("focusin", scheduleApply);
      window.removeEventListener("focusout", scheduleApply);
    };
  }, [wrapperRef]);
}
