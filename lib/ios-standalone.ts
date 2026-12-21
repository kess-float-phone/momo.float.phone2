/**
 * iOS standalone 安全區探測＋視口高度變數（float 移植版，Plan A #50）。
 *
 * 來源：SullyOS（糯米機）utils/iosStandalone.ts（kess-float-phone/SullyOS，
 * master 12f62af）。只移植 float 需要的兩件東西，其餘全部不移植：
 *
 *   移植：
 *   (1) readSafeAreaInsets——JS 探針讀安全區。env(safe-area-inset-top)在
 *       iOS 全屏 PWA 下偶發返回 0（SullyOS 原註解），探針是兜底：建一個隱藏
 *       fixed div，padding-top/bottom 設 env(...)，讀 getComputedStyle 的
 *       padding 值。兩邊各自獨立快取：某邊讀到非 0 才鎖定；讀到 0 的邊保持
 *       未快取、下次繼續探，避免「一邊真值、一邊瞬時 0」被整體鎖死。
 *       CSS 單一來源：--safe-top: max(env(...), var(--standalone-safe-area-top))，
 *       env 回 0 時由探測值兜底——這才是處理 env=0 的正確做法（不是寫死 59px，
 *       #43／#44 的教訓）。
 *   (2) setViewportVars——把量到的穩定視口高度寫成 --float-app-height。
 *       含入（contain）後視口 874→812 是異步生效的；穩定高度取「見過的最大
 *       可視高度」，含入下小幅縮小（<100px）也會取代舊基線（SullyOS 原邏輯）。
 *       鍵盤開啟時視口變矮，但基線是最大值所以不動——殼高不跟鍵盤走，
 *       保護 #22「殼高須用 100lvh（非 dvh）」與鍵盤模式 A/B。
 *
 *   不移植（float 已有自己的、經驗證的機制，混用會打架）：
 *   - 鍵盤開合判定／body.ios-keyboard-open／touchmove 攔截／scrollTo(0,0)：
 *     float 用 Fix E（use-chat-viewport，模式 B 跟 visual viewport 走）＋
 *     模式 A 備案；SullyOS 的鍵盤避讓（app 高度跟隨可視區）與之衝突。
 *   - --app-visible-height／--visual-viewport-height／--keyboard-inset：
 *     float 沒有這些變數的消費者。
 *   - 狀態列三檔模式（standard／compact／hidden）與 .sully-statusbar-hidden：
 *     float 的假狀態列由 CSS 的 contained 區塊處理，不另設模式。
 *
 * 輸出（寫在 <html> 上）：
 *   --standalone-safe-area-top／--standalone-safe-area-bottom（探針值 px）
 *   --float-app-height（穩定視口高度 px；未量到前 CSS 用 100lvh 兜底）
 *
 * 閘門：只在 iOS standalone（display-mode: standalone 或 navigator.standalone）
 * 安裝；桌機／瀏覽器模式完全不動（變數不寫、CSS 也不用它們）。
 * 注意：本檔只量測、不改版面。版面是否跟著含入走，由 CSS 的
 * html[data-ios-status-bar-contained] 區塊決定（見 styles/phone-shell.css）。
 */

let hasInstalled = false;
let stableStandaloneHeight = 0;
// 目前基線是不是在含入模式下量到的（含入後只允許一次從全幅沉降的縮小）。
let stableBaselineContained = false;
// 安全區只在旋轉／窗口尺寸變化時才變，緩存探測結果，避免 visualViewport 滾動、
// 聚焦時反覆同步重排。上下各自獨立緩存：某邊讀到非 0 才鎖定。
let cachedTopInset: number | null = null;
let cachedBottomInset: number | null = null;

// 用一個隱藏探針同時讀取上下安全區：單次插入＋單次 getComputedStyle（一次 reflow）。
// env() 在本項目 iOS 全屏 PWA 下偶發返回 0，故需 JS 探測兜底。
export const readSafeAreaInsets = (): { top: number; bottom: number } => {
  if (typeof document === "undefined" || !document.body) {
    return { top: cachedTopInset ?? 0, bottom: cachedBottomInset ?? 0 };
  }
  const containedStatusBar = document.documentElement.hasAttribute("data-ios-status-bar-contained");
  // contain starts with cover's old nonzero env values until WebKit relayouts.
  // Only its settled 0/0 pair is cacheable; ordinary cover keeps the existing rule.
  if (
    cachedTopInset !== null &&
    cachedBottomInset !== null &&
    (!containedStatusBar || (cachedTopInset === 0 && cachedBottomInset === 0))
  ) {
    return { top: cachedTopInset, bottom: cachedBottomInset };
  }

  const probe = document.createElement("div");
  probe.style.position = "fixed";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style.opacity = "0";
  probe.style.paddingTop = "env(safe-area-inset-top)";
  probe.style.paddingBottom = "env(safe-area-inset-bottom)";
  document.body.appendChild(probe);

  const computed = window.getComputedStyle(probe);
  const top = Math.round(parseFloat(computed.paddingTop) || 0);
  const bottom = Math.round(parseFloat(computed.paddingBottom) || 0);

  document.body.removeChild(probe);

  // 各邊只在讀到非 0 時鎖定；仍為 0 的邊保持未緩存，下次事件繼續探測，讀到真值再鎖。
  if (containedStatusBar) {
    cachedTopInset = top;
    cachedBottomInset = bottom;
  } else {
    if (cachedTopInset === null && top > 0) cachedTopInset = top;
    if (cachedBottomInset === null && bottom > 0) cachedBottomInset = bottom;
  }

  return { top: cachedTopInset ?? top, bottom: cachedBottomInset ?? bottom };
};

export const isIOSDevice = (): boolean => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
};

export const isStandaloneDisplayMode = (): boolean => {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    !!(window.navigator as Navigator & { standalone?: boolean }).standalone
  );
};

export const isIOSStandaloneWebApp = (): boolean => isIOSDevice() && isStandaloneDisplayMode();

const setViewportVars = () => {
  if (typeof document === "undefined") return;
  const shouldMeasure = isIOSStandaloneWebApp();
  if (!shouldMeasure) return;
  const innerHeight = Math.round(window.innerHeight);
  const visualHeight = Math.round(window.visualViewport?.height || innerHeight);
  const containedStatusBar = document.documentElement.hasAttribute("data-ios-status-bar-contained");
  // visualViewport 與 innerHeight 任一在啟動瞬態偏小，都不能把高度拉矮；
  // 全幅（cover）時再把 screen.height（物理屏高，不受視口瞬態影響）也納入取最大。
  // 含入（contain）時不納入 screen.height，否則會把 812 的含入視口撐回 874。
  const heightCandidates = [visualHeight, innerHeight];
  if (!containedStatusBar) {
    const screenHeight = Math.round(window.screen?.height || 0);
    if (screenHeight > 0) heightCandidates.push(screenHeight);
  }
  const viewportHeight = Math.max(...heightCandidates);

  // iOS can settle viewport-fit with only a visualViewport resize, not window.resize.
  // Discard cover's cached 62/34px insets before measuring the contained viewport.
  if (
    containedStatusBar &&
    stableStandaloneHeight &&
    viewportHeight > 150 &&
    viewportHeight !== stableStandaloneHeight &&
    Math.abs(stableStandaloneHeight - viewportHeight) < 100
  ) {
    cachedTopInset = null;
    cachedBottomInset = null;
  }

  const safeInsets = readSafeAreaInsets();
  const topSafeInset = safeInsets.top;
  const bottomSafeInset = safeInsets.bottom;

  // 全屏 PWA 沒有地址欄，可視高度只在軟鍵盤彈出時變矮。基線取「見過的最大可視高度」。
  // Changing viewport-fit settles asynchronously on the phone (874 → 812).
  // A small non-keyboard shrink must replace the old cover baseline too.
  // 鍵盤開啟時視口變矮，基線是最大值所以不動——殼高不跟鍵盤走（#22）。
  // 底部白條修正：含入時只接受「從全幅基線沉降到含入」那一次縮小（舊基線是在
  // 全幅時量到的，或等於螢幕高）。冷啟動動畫中偶爾量到比含入更矮的瞬時值，
  // 以前也會被收成基線、之後沒有事件把它拉回，殼比畫面矮、底下露白。
  const screenHeightNow = Math.round(window.screen?.height || 0);
  const baselineIsCover =
    !stableBaselineContained || (screenHeightNow > 0 && stableStandaloneHeight >= screenHeightNow - 2);
  if (
    !stableStandaloneHeight ||
    viewportHeight > stableStandaloneHeight ||
    (containedStatusBar &&
      baselineIsCover &&
      viewportHeight > 150 &&
      stableStandaloneHeight - viewportHeight < 100)
  ) {
    stableStandaloneHeight = viewportHeight;
    stableBaselineContained = containedStatusBar;
  }

  const root = document.documentElement.style;
  root.setProperty("--float-app-height", `${stableStandaloneHeight}px`);
  root.setProperty("--standalone-safe-area-top", `${topSafeInset}px`);
  root.setProperty("--standalone-safe-area-bottom", `${bottomSafeInset}px`);
};

export const installIOSStandaloneViewport = (): (() => void) => {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  if (hasInstalled) return () => {};
  if (!isIOSStandaloneWebApp()) return () => {};

  hasInstalled = true;

  const handleViewportChange = () => {
    setViewportVars();
  };
  const handleSafeAreaChange = () => {
    cachedTopInset = null;
    cachedBottomInset = null;
    setViewportVars();
  };

  window.addEventListener("resize", handleSafeAreaChange);
  window.addEventListener("orientationchange", handleSafeAreaChange);
  window.visualViewport?.addEventListener("resize", handleViewportChange);
  window.visualViewport?.addEventListener("scroll", handleViewportChange);
  window.addEventListener("pageshow", handleViewportChange);
  // 從背景喚回時 pageshow 常常不觸發，回到可見時重量一次。
  const handleVisible = () => {
    if (document.visibilityState === "visible") setViewportVars();
  };
  document.addEventListener("visibilitychange", handleVisible);
  setViewportVars();

  // iOS standalone 冷啟動時 env()／JS probe 偶發都給 0；resize／orientationchange
  // 整場可能都不觸發，緩存就會被鎖在 0。這裡在啟動後階梯式重探幾次，
  // 遇到任一邊還沒鎖定就再試。
  const RETRY_DELAYS_MS = [120, 500, 1500, 3000];
  // 底部白條修正：狀態列含入自檢會在 1.5～8 秒間取樣、可能切換模式，WebKit 沉降
  // 也可能晚於 3 秒。冷啟動再補兩次較晚的重量（各一次，不輪詢），不管安全區是否
  // 已鎖定都量；setViewportVars 只取最大高度，打字時不會把殼拉矮。
  const LATE_REMEASURE_MS = [5000, 8000];
  const retryTimers: number[] = [];
  for (const delay of LATE_REMEASURE_MS) {
    retryTimers.push(window.setTimeout(() => setViewportVars(), delay));
  }
  for (const delay of RETRY_DELAYS_MS) {
    const timer = window.setTimeout(() => {
      const containedStatusBar = document.documentElement.hasAttribute("data-ios-status-bar-contained");
      if (
        cachedTopInset !== null &&
        cachedBottomInset !== null &&
        (!containedStatusBar || (cachedTopInset === 0 && cachedBottomInset === 0))
      )
        return;
      setViewportVars();
    }, delay);
    retryTimers.push(timer);
  }

  // 底部白底帶修正：viewport-fit 在 contain／cover 之間切換是異步生效的
  // （874→812 或反向），visualViewport resize 不一定在視口真正沉降後才觸發，
  // --float-app-height 會卡在舊模式的高度（例如含入的 812），App 殼比視口矮
  // 一截，底下露出白底。監聽 data-ios-status-bar-contained 的變化，切換後
  // 階梯式重量幾次，量到沉降後的高度為止。鍵盤行為不變：setViewportVars
  // 本來就取最大高度、只在含入時允許 <100px 的縮小。
  const containAttrTimers: number[] = [];
  const containObserver = new MutationObserver(() => {
    containAttrTimers.forEach((timer) => window.clearTimeout(timer));
    containAttrTimers.length = 0;
    for (const delay of [...RETRY_DELAYS_MS, ...LATE_REMEASURE_MS]) {
      const timer = window.setTimeout(() => {
        setViewportVars();
      }, delay);
      containAttrTimers.push(timer);
    }
  });
  containObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-ios-status-bar-contained"],
  });

  return () => {
    hasInstalled = false;
    retryTimers.forEach((timer) => window.clearTimeout(timer));
    containAttrTimers.forEach((timer) => window.clearTimeout(timer));
    containObserver.disconnect();
    window.removeEventListener("resize", handleSafeAreaChange);
    window.removeEventListener("orientationchange", handleSafeAreaChange);
    window.visualViewport?.removeEventListener("resize", handleViewportChange);
    window.visualViewport?.removeEventListener("scroll", handleViewportChange);
    window.removeEventListener("pageshow", handleViewportChange);
    document.removeEventListener("visibilitychange", handleVisible);
  };
};
