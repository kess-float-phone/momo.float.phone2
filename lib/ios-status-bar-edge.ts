/**
 * iOS 狀態列邊緣元素（float 移植版，Plan A #50 全介面去霧的核心）。
 *
 * 來源：SullyOS（糯米機）utils/iosStatusBarEdge.ts（kess-float-phone/SullyOS，
 * master 12f62af），經 Kess 05:07 實機對照確認：糯米機同為 black-translucent、
 * 同為淺色 UI、同為 PWA 存主畫面，卻全介面無霧——差別不在 meta，在這套處理碼。
 * float 完全沒有這套碼，所以霧在所有介面都有。
 *
 * 機制（兩件套，缺一不可）：
 *   (1) viewport-fit 由 cover 切成 contain（只在 standalone、執行期 JS 切，
 *       不改 layout.tsx 的 meta、不改 manifest，所以不用重加 PWA）：
 *       含入後版面視窗（ICB）從狀態列下方開始，網頁內容不再畫到狀態列底下，
 *       WebKit 的系統對比罩（compositor-level，round-3 實測：黑覆蓋 alpha 0.59、
 *       階梯 68px、sigma 17px）沒有東西可罩，霧就消失。SullyOS 註解：
 *       "Contain keeps web content below the native bar"。
 *   (2) 11px 固定邊緣元素（background-clip:text 的訣竅）：給 WebKit 一個
 *       狀態列顏色宣告，卻不真的畫出一條色帶（空文字裁剪，背景被裁到空文字上，
 *       什麼都畫不出來，但顏色宣告仍被 WebKit 拿去用）。顏色即時從畫面頂部
 *       實際表面取樣混合（readTopSurfaces＋blendStatusBarColors），桌面桌布、
 *       聊天室標頭、設定頁各有各的頂色，狀態列區跟著換色，看起來跟頁面連續。
 *       SullyOS 註解："With contain, WebKit extends the shell backing into
 *       the native bar."（對應 CSS：html[data-ios-status-bar-contained]
 *       .phone-shell { background: var(--ios-status-bar-color) }）。
 *
 * 移植差異（相對 SullyOS）：
 *   - 底色／fallback 由深色 #0f1115 改為 float 開場紙色 #F1F2F6（float 是淺色 UI）。
 *   - 拿掉 Capacitor 依賴：float 沒有原生殼；standalone 判定（display-mode:
 *     standalone 或 navigator.standalone）本身就排除 WKWebView 包殼。
 *   - 多一道 contain 自檢：切換後 1.5 秒內若視口高度沒有縮小約 40–80px
 *     （874→812），表示該裝置的 contain 沒生效，自動還原 viewport-fit=cover、
 *     拔掉 data-ios-status-bar-contained 與邊緣元素，避免 CSS 的 contained
 *     預留歸零在沒切成功的機器上把版面拉壞。
 *   - 安裝狀態寫在 <html data-ios-status-bar-edge="installed|skipped:<原因>">
 *     與 window.__floatIOSStatusBar，方便在她手機上確認到底裝了沒。
 *
 * 閘門（沿用 SullyOS 的實機證據門檻）：只在 iOS 27+（Safari Version/27+，
 * 優先讀 Version/，因 Safari 27 可能仍報 CPU iPhone OS 18_7）＋standalone
 * 安裝；舊系統不動，直到有該系統的實機證據。裝不上時本包等於沒動，
 * 霧會留在舊系統上，屆時走 Plan B（GPT：default＋12px 白條，需重加 PWA）。
 *
 * #51（桌面滿版＋各 App 頂部去白條）：Plan A 上線後霧清了，但桌面／天氣／信箱
 * 頂部出現白條——原因不是 contain，而是取樣沒讀到真正的頂色：(a) 桌面桌布的
 * backgroundImage 是多圖層（白色遮罩漸層＋url(桌布)），舊寫法只認整串等於一個
 * url()，桌布圖片從來沒被取樣，狀態列永遠純白；(b) 沙盒 App iframe 只有 CSS
 * 預設白底，宿主看不到 iframe 裡面，深色 App 也被取白。修法：update() 逐層
 * 解析 backgroundImage（splitBackgroundLayers），readTopSurfaces() 跳過未上報
 * 頂色的 iframe（等 App 透過 custom-app-runner 的 `app.top-color` 上報後再
 * 採用）。仍是 contain 模式、不回 cover，霧不回來；狀態列區是取自各介面頂部
 * 的實色，不是字面上的圖片像素。
 */

import { isStandaloneDisplayMode } from "./ios-standalone";
import { gradientTopColor, parseAnyColor } from "./top-color";

type Color = [number, number, number, number];
const EDGE_ID = "float-ios-status-bar-edge";
/** float 開場紙色 #F1F2F6（SullyOS 是深色 #0f1115＝[15,17,21,1]）。 */
const FALLBACK: Color = [241, 242, 246, 1];
const FALLBACK_CSS = "#F1F2F6";

/** contain 切換後視口應縮小的幅度（874→812 約 62px）；低於此值視為沒切成功。 */
const CONTAIN_SHRINK_MIN_PX = 40;
/** #55：自檢取樣點（安裝／重試後起算）。舊版只有 1.5s／3s 兩次，冷啟動慢的機器
 *  3 秒內還沒沉降就被誤判還原（08:02 診斷確認：重開後一開始沒霧，取樣後突然
 *  有霧，就是自檢還原）。改成四次，全部失敗才還原。 */
const CONTAIN_SETTLE_SAMPLES_MS = [1500, 3000, 5000, 8000];
/** #55：還原後重試上限（pageshow／visibilitychange 觸發）。超過就認命停在 cover。 */
const MAX_CONTAIN_RETRIES = 2;

export type IOSStatusBarEdgeState = {
  installed: boolean;
  reason: string;
  contained: boolean;
  edgeColor: string;
};

declare global {
  interface Window {
    __floatIOSStatusBar?: IOSStatusBarEdgeState;
  }
}

export const shouldInstallIOSStatusBarEdge = (ua: string, standalone: boolean): boolean => {
  if (!standalone || !/iPhone|iPad|iPod/.test(ua)) return false;
  // Safari 27 may still advertise CPU iPhone OS 18_7. Prefer Version/ when present.
  // Unknown/older systems are left alone until there is on-device evidence.
  const version = ua.match(/Version\/(\d+)/)?.[1] ?? ua.match(/OS (\d+)[_\.]/)?.[1];
  return Number(version) >= 27;
};

export const parseStatusBarColor = (value: string): Color | null => {
  if (value === "transparent") return [0, 0, 0, 0];
  const hex = value.match(/^#([\da-f]{3,8})$/i)?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length < 5 ? [...hex].map((char) => char + char).join("") : hex;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
      full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1,
    ];
  }
  const rgb = value.match(/^rgba?\(([^)]+)\)$/)?.[1].split(/[,\s/]+/).filter(Boolean);
  // color-mix 算完是 color(srgb …)、相對色是 oklch(…)：以前讀不懂就跳過，抓到底下那頁的顏色
  if (!rgb || rgb.length < 3) return parseAnyColor(value);
  const channels = rgb.slice(0, 3).map((part) => parseFloat(part) * (part.endsWith("%") ? 2.55 : 1));
  const alpha = rgb[3] ? parseFloat(rgb[3]) / (rgb[3].endsWith("%") ? 100 : 1) : 1;
  if (![...channels, alpha].every(Number.isFinite)) return null;
  return [channels[0], channels[1], channels[2], Math.min(1, Math.max(0, alpha))];
};

const luminance = (c: readonly number[]): number => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];

/** mix-blend-mode: color——只換色相，明暗照底下那層（W3C 的 SetLum） */
export const tintOver = (tint: Color, backing: Color): Color => {
  const shift = luminance(backing) - luminance(tint);
  let rgb = [tint[0] + shift, tint[1] + shift, tint[2] + shift];
  const light = luminance(rgb);
  const low = Math.min(...rgb);
  const high = Math.max(...rgb);
  if (low < 0) rgb = rgb.map((v) => light + ((v - light) * light) / (light - low));
  if (high > 255) rgb = rgb.map((v) => light + ((v - light) * (255 - light)) / (high - light));
  return [0, 1, 2].map((i) => rgb[i] * tint[3] + backing[i] * (1 - tint[3])).concat(1) as Color;
};

const flatten = (layers: Color[]): Color =>
  [...(blendStatusBarColors(layers).match(/\d+/g) ?? []).map(Number), 1] as Color;

/** Layers are ordered front to back; translucent headers retain their backing. */
export const blendStatusBarColors = (layers: Color[]): string => {
  let remaining = 1;
  const rgb = [0, 0, 0];
  for (const color of [...layers, FALLBACK]) {
    for (let channel = 0; channel < 3; channel++) rgb[channel] += color[channel] * color[3] * remaining;
    remaining *= 1 - color[3];
    if (remaining < 0.001) break;
  }
  return `rgb(${rgb.map(Math.round).join(", ")})`;
};

export const createIOSStatusBarEdge = (): HTMLDivElement => {
  const edge = document.createElement("div");
  edge.id = EDGE_ID;
  edge.setAttribute("aria-hidden", "true");
  // SullyOS 原註解（R1/C verified on the user's iPhone）：Empty text clipping
  // retains the color declaration used by WebKit without painting an 11px stripe
  // over content. float 移植：底色改為開場紙色 #F1F2F6。
  edge.style.cssText =
    "position:fixed;top:0;left:0;width:100%;height:11px;z-index:2147483647;pointer-events:none;background-color:#F1F2F6;-webkit-background-clip:text;background-clip:text";
  return edge;
};

/** 算完的 transform 往下移了多少（只有平移有用，讀不懂當沒移） */
export const translateYOf = (transform: string): number => {
  const parts = /^matrix(3d)?\(([^)]+)\)$/.exec(transform);
  const y = parts ? Number(parts[2].split(",")[parts[1] ? 13 : 5]) : 0;
  return Number.isFinite(y) ? y : 0;
};

type Surface = { color: Color; image: string; sizes: string[]; top: number; width: number; height: number; opacity: number; /** 只染色的濾鏡層 */ tintOnly?: boolean };

/** Representative top color, not a screenshot or a promise of image continuity. */
const readTopSurfaces = (edge: HTMLElement): Surface[] => {
  const hits = document.elementsFromPoint?.(Math.round(innerWidth / 2), 1) ?? [];
  // 裝飾用的光暈層不收點擊（pointer-events: none），點不到但看得到：排在它的外層前面
  // 彈窗開著時背後整頁設成 inert（日曆），一樣點不到但看得到：往裡面找，不然會抓到更底下的白底
  const inertStack = (element: Element): Element[] => {
    const bounds = element.getBoundingClientRect();
    if (bounds.top > 1 || bounds.bottom <= 1) return [];
    return [...[...element.children].reverse().flatMap(inertStack), element];
  };
  const elements = hits.flatMap((element) => [
    ...[...element.children].reverse().filter((child) => child.hasAttribute("inert") && !hits.includes(child)).flatMap(inertStack),
    ...[...element.children].filter((child) => {
      if (hits.includes(child) || child === edge || child.hasAttribute("inert")) return false;
      const style = getComputedStyle(child);
      const bounds = child.getBoundingClientRect();
      return style.pointerEvents === "none" && /absolute|fixed/.test(style.position) && bounds.height > 40 && bounds.bottom > 1;
    }).reverse(),
    element,
  ]);
  const surfaces: Surface[] = [];
  for (const element of [...new Set([...elements, document.body, document.documentElement])]) {
    if (element === edge) continue;
    // #51：未上報頂色的沙盒 App iframe 只有 CSS 預設白底
    //（.custom-app-runner-frame background #ffffff），不是 App 真正的頂色；
    // 宿主看不到 iframe 文件裡面（srcdoc 沙盒、opaque origin），白底會把深色
    // App（天氣、信箱）的狀態列拉白。跳過它：顏色維持上一頁的取樣（殼底色），
    // 等 App 自己上報頂色（custom-app-runner `app.top-color`，iframe 元素被寫
    // 上 background-color＋data-top-color-reported="true"）後再採用。
    if (element instanceof HTMLIFrameElement && element.getAttribute("data-top-color-reported") !== "true") continue;
    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") continue;
    const color = parseStatusBarColor(style.backgroundColor) ?? [0, 0, 0, 0];
    const image = style.backgroundImage === "none" ? "" : style.backgroundImage;
    const bounds = element.getBoundingClientRect();
    // 頂欄裡的小標籤、按鈕（點按範圍有外擴，1px 處也點得到）不能代表整條頂色
    const page = element === document.body || element === document.documentElement;
    if (!page && (bounds.top > 1 || bounds.width < innerWidth * 0.6)) continue;
    // 頁面頂端的光暈常畫在 ::before／::after：疊在這個元素的底色上面
    for (const pseudo of ["::after", "::before"]) {
      const glow = getComputedStyle(element, pseudo);
      if (glow.content === "none" || !/absolute|fixed/.test(glow.position) || glow.display === "none") continue;
      const tint = parseStatusBarColor(glow.backgroundColor) ?? [0, 0, 0, 0];
      const width = parseFloat(glow.width);
      const height = parseFloat(glow.height);
      // 開場的幕是用 transform 拉走的：移出畫面後就不算
      const top = bounds.top + (parseFloat(glow.top) || 0) + translateYOf(glow.transform);
      if ((tint[3] === 0 && glow.backgroundImage === "none") || !(width >= innerWidth * 0.6) || !(top <= 1 && top + height > 1)) continue;
      surfaces.push({
        color: tint,
        image: glow.backgroundImage === "none" ? "" : glow.backgroundImage,
        sizes: glow.backgroundSize.split(","),
        top,
        width,
        height,
        opacity: Number(glow.opacity || 1),
        tintOnly: glow.mixBlendMode === "color",
      });
    }
    if (color[3] === 0 && !image) continue;
    surfaces.push({
      color,
      image,
      sizes: style.backgroundSize.split(","),
      top: bounds.top,
      width: bounds.width || innerWidth,
      height: bounds.height || innerHeight,
      opacity: Number(style.opacity || 1),
    });
    if (color[3] === 1 && Number(style.opacity || 1) === 1) break;
    if (surfaces.length >= 12) break;
  }
  return surfaces;
};

// Only one small decoded image per distinct visible source/size. Cross-origin
// images without CORS fail closed to the CSS backing; no proxy or upload.
const sampleImageTop = (url: string, width: number, height: number): Promise<Color | null> =>
  new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (color: Color | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      image.onload = image.onerror = null;
      resolve(color);
    };
    const timeout = window.setTimeout(() => finish(null), 2500);
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 8;
        canvas.height = 1;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context || !image.naturalWidth || !image.naturalHeight) return finish(null);
        // Wallpapers use background-size:cover, background-position:center.
        const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
        const cropWidth = width / scale;
        const cropTop = (image.naturalHeight - height / scale) / 2;
        context.drawImage(
          image,
          (image.naturalWidth - cropWidth) / 2,
          cropTop,
          cropWidth,
          Math.max(1, 2 / scale),
          0,
          0,
          8,
          1,
        );
        const pixels = context.getImageData(0, 0, 8, 1).data;
        const sum = [0, 0, 0, 0];
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = pixels[i + 3] / 255;
          for (let channel = 0; channel < 3; channel++) sum[channel] += pixels[i + channel] * alpha;
          sum[3] += alpha;
        }
        finish(sum[3] ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], sum[3] / 8] : null);
      } catch {
        finish(null);
      }
    };
    image.onerror = () => finish(null);
    image.src = url;
  });

/** #51：把 backgroundImage 按頂層逗號拆成圖層（逗號在括號裡的不算，例如 rgba() 裡的逗號）。CSS 背景圖層第一個在最上面。 */
export const splitBackgroundLayers = (value: string): string[] => {
  const layers: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      if (current.trim()) layers.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) layers.push(current.trim());
  return layers;
};

export const installIOSStatusBarEdge = (): (() => void) => {
  const noop = () => {};
  if (typeof document === "undefined" || !document.body) return noop;
  const root = document.documentElement;

  const report = (installed: boolean, reason: string, contained: boolean, edgeColor: string) => {
    root.setAttribute("data-ios-status-bar-edge", installed ? "installed" : `skipped:${reason}`);
    try {
      window.__floatIOSStatusBar = { installed, reason, contained, edgeColor };
    } catch {
      /* 診斷寫入失敗不影響安裝本身 */
    }
  };

  if (!shouldInstallIOSStatusBarEdge(navigator.userAgent, isStandaloneDisplayMode())) {
    report(false, "gate", false, FALLBACK_CSS);
    return noop;
  }
  if (document.getElementById(EDGE_ID)) return noop;

  // Manifest standalone has a larger layout viewport than the R1 web-clip lab.
  // Its native background extension ignores the clipped strip and blurs content.
  // Contain keeps web content below the native bar; install before measuring safe areas.
  // （SullyOS 原註解，float 移植時保留：viewport-fit 切換必須在量安全區之前。）
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  const previousViewport = viewport?.content;
  const contained = !!viewport && !!window.matchMedia?.("(display-mode: standalone)").matches;
  // #55：let——重試時要重打基準；checkContainSettled 會用 max 往上修正，防啟動
  // 動畫中量到的瞬時小視口（還沒展開的高度）被當成切換前基準。
  let heightBefore = Math.round(window.visualViewport?.height ?? window.innerHeight);
  if (contained) {
    viewport.content = /viewport-fit\s*=\s*[^,]+/.test(viewport.content)
      ? viewport.content.replace(/viewport-fit\s*=\s*[^,]+/, "viewport-fit=contain")
      : `${viewport.content}, viewport-fit=contain`;
    root.setAttribute("data-ios-status-bar-contained", "");
  }

  const edge = createIOSStatusBarEdge();
  document.body.appendChild(edge);
  const imageColors = new Map<string, Promise<Color | null>>();
  let timer: number | undefined;
  let revision = 0;
  let disposed = false;
  let reverted = false;
  let settleSettled = false; // #55：contain 已確認生效（四次取樣中任一次通過）
  let containRetryCount = 0; // #55：還原後重試次數（上限 MAX_CONTAIN_RETRIES）

  const revert = (reason: string) => {
    if (reverted || disposed) return;
    reverted = true;
    edge.remove();
    if (contained) {
      if (viewport && previousViewport) viewport.content = previousViewport;
      root.removeAttribute("data-ios-status-bar-contained");
      root.style.removeProperty("--ios-status-bar-color");
    }
    report(false, reason, false, FALLBACK_CSS);
    if (typeof console !== "undefined") {
      console.warn(`[float ios-status-bar-edge] reverted: ${reason}`);
    }
  };

  // contain 自檢（float 新增，SullyOS 沒有）：切換是異步生效的（874→812）。
  // #55：舊版兩次取樣（1.5 秒、3 秒）都沒縮小就還原——冷啟動慢的機器 3 秒內
  // 還沒沉降完就會被誤判（08:02 診斷確認：重開後一開始沒霧，取樣後突然有霧，
  // 就是自檢還原）。改成四次取樣（1.5s／3s／5s／8s），全部失敗才還原；meta 已
  // 是 contain、只是高度還沒縮時繼續等；還原後 pageshow／visibilitychange 可
  // 重試（不再鎖死整場 session）。鍵盤開啟時視口本來就小，此時不檢查（啟動時
  // 鍵盤是關的；若量到鍵盤開著，跳過自檢）。
  const isContainMeta = () => !!viewport && /viewport-fit\s*=\s*contain/.test(viewport.content);
  const checkContainSettled = () => {
    if (disposed || reverted || !contained) return false;
    const editing =
      document.activeElement instanceof HTMLElement &&
      /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (editing) return true; // 鍵盤開著：視口本來就小，無法判定，視為通過
    const heightNow = Math.round(window.visualViewport?.height ?? window.innerHeight);
    // #55(4)：防瞬時小視口基準——啟動動畫中量到的偏小 heightBefore 會讓「沒縮小」
    // 誤判。真正的切換前高度是最大的那個，只往上修正，不往下。
    if (heightNow > heightBefore) heightBefore = heightNow;
    // 第二訊號：screen.height 是物理螢幕高度（不受視口瞬態影響），contain 生效時
    // 視口會比螢幕矮一個狀態列。任一訊號達標都算生效；screen 不可用時退回基準訊號。
    // screen.height 在 iOS 就是 cover 模式的視口高度（iPhone 16 Pro 為 874），
    // 所以它只會在 contain 真的生效時達標，不會把失敗誤判成成功。
    const screenHeight = Math.round(window.screen?.height ?? 0);
    const shrinkFromScreen = screenHeight > 0 ? screenHeight - heightNow : 0;
    const shrink = Math.max(heightBefore - heightNow, shrinkFromScreen);
    return shrink >= CONTAIN_SHRINK_MIN_PX;
  };
  const settleTimers: number[] = [];
  const clearSettleTimers = () => {
    settleTimers.forEach((t) => window.clearTimeout(t));
    settleTimers.length = 0;
  };
  const startSettleChecks = () => {
    clearSettleTimers();
    settleSettled = false;
    CONTAIN_SETTLE_SAMPLES_MS.forEach((delay, index) => {
      const isLast = index === CONTAIN_SETTLE_SAMPLES_MS.length - 1;
      const timerId = window.setTimeout(() => {
        if (disposed || reverted || settleSettled) return;
        if (checkContainSettled()) {
          settleSettled = true;
          clearSettleTimers();
          return;
        }
        // #55(2)：meta 已是 contain、只是高度還沒縮——WebKit 還在沉降，繼續等，
        // 不要還原。還沒到最後一次取樣就還原，只發生在 meta 已經不是 contain
        // （切換本身沒貼住，等下去也沒用）。
        if (isContainMeta() && !isLast) return;
        if (isLast) revert(`contain-no-shrink:${heightBefore}`);
        else revert(`contain-meta-lost:${heightBefore}`);
      }, delay);
      settleTimers.push(timerId);
    });
  };
  startSettleChecks();

  const update = async (currentRevision: number) => {
    let layers: Color[] = [];
    // 濾鏡層前面的先收著，等底下的顏色算完再染
    const above: { front: Color[]; tint: Color }[] = [];
    outer: for (const surface of readTopSurfaces(edge)) {
      // #51：背景可以是多圖層（桌面桌布就是
      // `linear-gradient(白色遮罩), url(桌布)`）。舊寫法只認整串剛好等於一個
      // url()，多圖層時正則失敗、只取漸層首色標（白色遮罩），再被不透明的白底
      // backgroundColor 擋住——桌布圖片從來沒被取樣，桌面狀態列永遠是純白。
      // 現在按圖層順序（第一層在最上面）逐層解析：url() 取樣圖片、漸層取首色
      // 標；不透明圖層出現就停止（底下的圖層看不見），最後再補 backgroundColor。
      for (const [index, layer] of splitBackgroundLayers(surface.image).entries()) {
        const url = layer.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
        if (url) {
          const key = `${url}|${surface.width}|${surface.height}`;
          if (!imageColors.has(key)) {
            if (imageColors.size >= 12) imageColors.delete(imageColors.keys().next().value!);
            imageColors.set(key, sampleImageTop(url, surface.width, surface.height));
          }
          const imageColor = await imageColors.get(key)!;
          if (imageColor) {
            const alpha = imageColor[3] * surface.opacity;
            layers.push([imageColor[0], imageColor[1], imageColor[2], alpha]);
            if (alpha >= 1) break outer;
          }
          continue;
        }
        if (layer.includes("gradient(")) {
          // 實色的狀態列重現不了整個漸層，取它在最上緣正中的顏色才接得起來。
          const stopColor = gradientTopColor(layer, surface.width, surface.height, 1 - surface.top, surface.sizes[index % surface.sizes.length]);
          if (stopColor && surface.tintOnly) {
            above.push({ front: layers, tint: [stopColor[0], stopColor[1], stopColor[2], stopColor[3] * surface.opacity] });
            layers = [];
            continue;
          }
          if (stopColor) {
            const alpha = stopColor[3] * surface.opacity;
            layers.push([stopColor[0], stopColor[1], stopColor[2], alpha]);
            if (alpha >= 1) break outer;
          }
        }
      }
      layers.push([surface.color[0], surface.color[1], surface.color[2], surface.color[3] * surface.opacity]);
      if (layers.some((color) => color[3] === 1)) break;
    }
    // A wallpaper load finishing after navigation must not repaint a chat header.
    if (disposed || reverted || revision !== currentRevision) return;
    for (const { front, tint } of above.reverse()) layers = [...front, tintOver(tint, flatten(layers))];
    const color = blendStatusBarColors(layers);
    if (edge.style.backgroundColor !== color) edge.style.backgroundColor = color;
    if (contained && document.documentElement.style.getPropertyValue("--ios-status-bar-color") !== color) {
      document.documentElement.style.setProperty("--ios-status-bar-color", color);
    }
    report(true, "ok", contained, color);
  };
  const schedule = () => {
    revision++;
    // Coalesce without indefinitely postponing updates during an animation.
    if (timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      void update(revision);
    }, 80);
  };

  // #55(3)：還原後重試——舊版 reverted=true 是終局，當次 session 再也不嘗試
  // contain，一次誤判就鎖死整場（霧留到下次重開）。改成還原後在 pageshow／
  // visibilitychange 回到可見時再試一次（上限 2 次，超過就認命停在 cover，
  // 避免真的不支援的機器無限重試）。重試會重打基準、重貼 edge、重跑四次取樣。
  const reapplyContain = () => {
    if (disposed || !reverted || containRetryCount >= MAX_CONTAIN_RETRIES) return;
    if (!contained) return;
    containRetryCount++;
    heightBefore = Math.round(window.visualViewport?.height ?? window.innerHeight);
    if (viewport) {
      viewport.content = /viewport-fit\s*=\s*[^,]+/.test(viewport.content)
        ? viewport.content.replace(/viewport-fit\s*=\s*[^,]+/, "viewport-fit=contain")
        : `${viewport.content}, viewport-fit=contain`;
    }
    root.setAttribute("data-ios-status-bar-contained", "");
    if (!edge.isConnected && document.body) document.body.appendChild(edge);
    reverted = false;
    report(true, "ok", true, FALLBACK_CSS);
    if (typeof console !== "undefined") {
      console.warn(`[float ios-status-bar-edge] retry contain (attempt ${containRetryCount})`);
    }
    startSettleChecks();
    schedule();
  };

  const touchesTop = (node: Node) => {
    if (!(node instanceof Element) || node === edge) return false;
    if (node === document.documentElement || node === document.body || document.head.contains(node)) return true;
    const bounds = node.getBoundingClientRect();
    return bounds.top <= 1 && bounds.bottom >= 1;
  };
  const observer = new MutationObserver((records) => {
    // Streaming message text does not affect the top. Do not wake for every token.
    if (
      records.some(
        (record) =>
          touchesTop(record.target) &&
          (record.type === "attributes" ||
            record.target instanceof HTMLStyleElement ||
            [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element)),
      )
    )
      schedule();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
  });
  const events = ["pageshow", "resize", "orientationchange", "focusout"];
  for (const event of events) window.addEventListener(event, schedule);
  window.addEventListener("pageshow", reapplyContain); // #55(3)：還原後重進頁面時重試 contain
  const visible = () => {
    if (document.visibilityState !== "visible") return;
    reapplyContain(); // #55(3)：還原後回到可見時重試 contain
    schedule();
  };
  document.addEventListener("visibilitychange", visible);
  document.addEventListener("transitionend", schedule, true);
  document.addEventListener("animationend", schedule, true);
  document.addEventListener("load", schedule, true);
  // #55(4)：load 後再量一次基準（啟動動畫中量到的瞬時小值在這裡被往上修正）。
  const refreshBaselineOnLoad = () => {
    if (settleSettled || disposed || reverted || !contained) return;
    const h = Math.round(window.visualViewport?.height ?? window.innerHeight);
    if (h > heightBefore) heightBefore = h;
  };
  document.addEventListener("load", refreshBaselineOnLoad, true);
  window.visualViewport?.addEventListener("resize", schedule);
  schedule();
  report(true, "ok", contained, FALLBACK_CSS);

  return () => {
    disposed = true;
    revision++;
    settleTimers.forEach((timer) => window.clearTimeout(timer));
    if (timer !== undefined) clearTimeout(timer);
    observer.disconnect();
    for (const event of events) window.removeEventListener(event, schedule);
    window.removeEventListener("pageshow", reapplyContain);
    document.removeEventListener("visibilitychange", visible);
    document.removeEventListener("transitionend", schedule, true);
    document.removeEventListener("animationend", schedule, true);
    document.removeEventListener("load", schedule, true);
    document.removeEventListener("load", refreshBaselineOnLoad, true);
    window.visualViewport?.removeEventListener("resize", schedule);
    imageColors.clear();
    edge.remove();
    if (contained) {
      if (viewport && previousViewport) viewport.content = previousViewport;
      root.removeAttribute("data-ios-status-bar-contained");
      root.style.removeProperty("--ios-status-bar-color");
    }
    report(false, "disposed", false, FALLBACK_CSS);
  };
};
