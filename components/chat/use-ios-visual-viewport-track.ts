"use client";

import { useEffect, useRef, type RefObject } from "react";

// ── iOS 鍵盤：聊天室跟著 visual viewport 走（deploy #24 修復版）──
//
// #24 的 hook 在 Kess 手機上沒有生效（07:07 實測，完全重開後仍有約 41px 空隙，
// 輸入列浮在鍵盤上方）。接線、CSS、wrapperRef、textarea 聚焦、isIOS 全部逐一驗證過
// 都是對的，唯一會讓它不啟動的環節是判定式裡的縮量：
//
//   舊版：shrunk = window.innerHeight − visualViewport.height
//   判定：hasEditableFocus && shrunk > 100
//
// 舊版假設 iOS Safari 鍵盤彈起時 layout viewport 不縮（innerHeight 固定 874，
// 只有 visualViewport 縮到約 480、shrunk ≈ 394）。但這個 App 是以 iOS PWA
// （WKWebView）使用，鍵盤彈起時整個 web view 會跟著縮，innerHeight 也縮到
// 約 480，innerHeight − vv.height ≈ 0，判定永遠不成立，hook 從頭到尾沒啟動。
// #24 的設計甚至寫明「iOS 27.3 後 layout viewport 開始縮，hook 自己停用」——
// 它把「layout 縮了」當成「版面自己會跟上」，但這個 App 的殼是 100lvh（固定 874px），
// 殼不會跟著縮，輸入列就留在 layout 874，頁面被捲動後停在鍵盤上方 41px。
// （鍵盤開著＝一定有可編輯元素聚焦，所以聚焦那道門不是斷點；斷的是縮量。）
//
// 修法（本版）：
//   1. 縮量改用「基準高度」算：baseline = 鍵盤關閉時的滿版高度，
//      以 innerHeight / vv.height 的高水位（high-water mark）維護，
//      鍵盤一律只會讓視口縮小、不會放大，所以高水位就是滿版高度。
//      這在 pan 模型（innerHeight 固定）跟 resize 模型（innerHeight 跟著縮）
//      都成立：baseline − vv.height > 100 就是鍵盤開了。
//   2. 轉向時 baseline 歸零重取（直／橫高度不同，舊高水位在橫屏會把夾限放太鬆）。
//   3. top 加夾限：top = min(offsetTop, baseline − vv.height)，
//      保證 wrapper 底緣不超出殼的 layout 底緣（.chat-app overflow:hidden
//      會把超出的部分裁掉，輸入列會被切掉）。resize 模型 offsetTop ≈ 0，
//      夾限不綁、輸入列直接貼鍵盤；pan 模型會被夾在殼底，標題／訊息回來、
//      不被切掉（41px 空隙在 pan 模型是殼裁切的硬限制，要完全消除得拆
//      .chat-app 的 overflow 或改 fixed 定位，那是下一步，不在本版冒險）。
//   4. 每 500ms 輪詢重算一次（useKeyboardDismissAutoSend 已經這樣做）：
//      有些路徑不發 visualViewport resize / focus 事件，輪詢讓狀態自己收斂，
//      不會卡在舊狀態。只在狀態真的變了才寫 DOM，不會一直重排。
//   5. 每次重算把量測值寫到 window.__floatVvDebug，方便下次直接讀實機數值
//      （innerHeight / vv.height / offsetTop / baseline / focused / active），
//      不用再靠截圖猜是哪個模型。
//
// 介面跟 #24 完全一樣（同一個 hook 名、同一個 signature、同一組 CSS 變數
// --vv-room-top / --vv-room-height 跟 data-vv-keyboard），所以 chat-room.tsx、
// mascot-chat-room.tsx、styles/chat.css 都不用改，本版只有這一個檔案。
// 注意：computeVisualViewportTrack 的第一個參數從 innerHeight 改成 baselineHeight，
// 純函數只給本 hook 跟單元測試用，App 內沒有別處 import 它。

/** 鍵盤判定門檻：visual viewport 縮了超過這個 px 才算鍵盤彈起。
 *  Safari 底部工具列顯隱只會動約 50px，鍵盤至少 250px，100px 不會誤判。 */
const KEYBOARD_OPEN_THRESHOLD_PX = 100;

/** 輪詢間隔：補沒有事件的路徑（部分收鍵盤路徑不發 visualViewport resize）。 */
const POLL_INTERVAL_MS = 500;

/** 純函數：算這次聊天室要不要跟著 visual viewport、跟到哪（可單元測試）。 */
export function computeVisualViewportTrack(
  baselineHeight: number,
  visualViewportHeight: number,
  visualViewportOffsetTop: number,
  hasEditableFocus: boolean,
): { active: boolean; top: number; height: number } {
  // 沒有聚焦的可編輯元素就不可能有鍵盤：這是確定性兜底，
  // 收鍵盤不發 visualViewport resize 的路徑也靠它把狀態清掉
  //（跟 use-call-keyboard-offset 同一個做法）。
  // visualViewport 高度異常（<= 0）或基準高度未知（<= 0）時也不跟，
  // 避免把聊天室壓扁。
  if (visualViewportHeight <= 0) return { active: false, top: 0, height: 0 };
  if (baselineHeight <= 0) return { active: false, top: 0, height: 0 };
  // 基準是鍵盤關閉時的滿版高度（高水位），不是當下的 innerHeight：
  // iOS PWA 鍵盤彈起時 innerHeight 會跟著縮，用它算縮量會得到約 0，
  // hook 永遠不啟動（#24 的問題）。基準 − vv.height 在兩種模型都成立。
  const shrunk = baselineHeight - visualViewportHeight;
  const keyboardOpen = hasEditableFocus && shrunk > KEYBOARD_OPEN_THRESHOLD_PX;
  if (!keyboardOpen) return { active: false, top: 0, height: 0 };
  // wrapper 在畫面上剛好蓋住 visual viewport：
  // 頂緣 = offsetTop（可視區頂緣），高度 = vv.height（底緣 = 鍵盤頂緣）。
  // 但底緣不能超出殼的 layout 底緣（.chat-app overflow:hidden 會裁掉，
  // 輸入列會被切掉），所以 top 夾限在 baseline − vv.height 以內。
  const maxTop = Math.max(0, baselineHeight - visualViewportHeight);
  return {
    active: true,
    top: Math.min(Math.max(0, Math.round(visualViewportOffsetTop)), maxTop),
    height: Math.max(0, Math.round(visualViewportHeight)),
  };
}

/** 純函數：維護基準高度（高水位）。鍵盤只會讓視口縮小、不會放大，
 *  所以 innerHeight / vv.height 曾經到過的最大值就是鍵盤關閉時的滿版高度。
 *  轉向時呼叫端把基準歸零重取（直／橫高度不同）。 */
export function computeNextBaseline(
  prevBaseline: number,
  innerHeight: number,
  visualViewportHeight: number,
): number {
  return Math.max(prevBaseline, innerHeight, visualViewportHeight);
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

type VvDebug = {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
  baseline: number;
  focused: boolean;
  active: boolean;
  top: number;
  height: number;
  updatedAt: number;
};

/**
 * 只在 iOS 上作用。直接改 wrapper 的 DOM（跟 useChatBottomReserve
 * 直接寫 wrapper.style 同一個做法，不經過 React state，避免重渲染）：
 * 鍵盤彈起時寫 --vv-room-top / --vv-room-height 並掛 data-vv-keyboard，
 * styles/chat.css 據此把 wrapper 縮成 visual viewport；
 * 鍵盤收起／失焦／非 iOS 時全部清掉，版面回到整殼。
 * 捲動不用這裡管：useChatBottomReserve 本來就聽 visualViewport
 * resize/scroll，開合時會把列表釘在底部；wrapper 高度恢復時 scrollTop 會被瀏覽器
 * clamp 回新的最大值，也就是底部。
 */
export function useIosVisualViewportTrack<TWrapper extends HTMLElement>(
  wrapperRef: RefObject<TWrapper | null>,
): void {
  const baselineRef = useRef(0);
  const lastAppliedRef = useRef<{ active: boolean; top: number; height: number } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // 只在 iOS 上作用；桌機、Android 走原來的路。
    if (!isIOS()) return;

    const viewport = window.visualViewport;
    if (!viewport) return;

    const apply = () => {
      const innerHeight = window.innerHeight;
      const vvHeight = viewport.height;
      const vvOffsetTop = viewport.offsetTop;
      const focused = hasFocusedEditable();
      // 高水位：鍵盤關閉時的滿版高度（見 computeNextBaseline）。
      // wrapper 還沒掛上時也照樣維護，掛上後第一次 apply 就有正確基準。
      baselineRef.current = computeNextBaseline(baselineRef.current, innerHeight, vvHeight);
      const baseline = baselineRef.current;
      const track = computeVisualViewportTrack(baseline, vvHeight, vvOffsetTop, focused);
      // 除錯：把實機量測值留在 window 上，下次不用猜模型。
      try {
        (window as unknown as { __floatVvDebug?: VvDebug }).__floatVvDebug = {
          innerHeight,
          vvHeight,
          vvOffsetTop,
          baseline,
          focused,
          active: track.active,
          top: track.top,
          height: track.height,
          updatedAt: Date.now(),
        };
      } catch {
        // 寫除錯值失敗不影響版面。
      }
      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const last = lastAppliedRef.current;
      if (last && last.active === track.active && last.top === track.top && last.height === track.height) {
        return; // 狀態沒變，不寫 DOM。
      }
      lastAppliedRef.current = { active: track.active, top: track.top, height: track.height };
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
    const handleOrientationChange = () => {
      // 直／橫高度不同，舊高水位會把夾限放太鬆，歸零重取。
      baselineRef.current = 0;
      lastAppliedRef.current = null;
      scheduleApply();
    };

    apply();
    viewport.addEventListener("resize", apply);
    viewport.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", handleOrientationChange);
    window.addEventListener("focusin", scheduleApply);
    window.addEventListener("focusout", scheduleApply);
    // 有些路徑不發事件（部分收鍵盤路徑不發 visualViewport resize），
    // 輪詢讓狀態自己收斂；狀態沒變時 apply 不寫 DOM。
    const pollId = window.setInterval(apply, POLL_INTERVAL_MS);

    return () => {
      for (const timer of timers) window.clearTimeout(timer);
      window.clearInterval(pollId);
      viewport.removeEventListener("resize", apply);
      viewport.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", handleOrientationChange);
      window.removeEventListener("focusin", scheduleApply);
      window.removeEventListener("focusout", scheduleApply);
    };
  }, [wrapperRef]);
}
