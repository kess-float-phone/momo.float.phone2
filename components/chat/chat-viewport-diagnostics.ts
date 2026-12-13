/**
 * Fix E（deploy #31）：鍵盤診斷快照。
 *
 * 測試者開不了 devtools，所以 build 識別改用 UI 可見的 build 標籤
 * （chat-viewport-build-label.tsx），這裡的快照是點標籤後複製的 JSON，
 * 鍵盤開關前後各取一次，貼回來就能比對。
 *
 * Fix E：三個誤差值改用 probe 座標系自校準（與 use-chat-viewport.ts 的
 * detectRectCoordSystem 同一判定），否則 visual 座標下誤差會多出約 offsetTop：
 *   layout 座標：headerError ＝ headerRect.top − offsetTop；
 *     composerError ＝ composerRect.bottom − (offsetTop ＋ vv.height)；
 *     wallpaperError ＝ wallpaperRect.top − offsetTop。
 *   visual 座標：headerError ＝ headerRect.top；
 *     composerError ＝ composerRect.bottom − vv.height；
 *     wallpaperError ＝ wallpaperRect.top。
 *   headerError ≈ 0：標題列在可視區頂部。＞0：被往下推；負值表示整頁被
 *     iOS 強制捲到輸入框、推出可視區。
 *   composerError ≈ 0：輸入列底緣貼住 visual viewport 底緣，也就是原生附屬列
 *     （^ v ✓ 藥丸列）上緣。＞0：輸入列被鍵盤／附屬列遮住；＜0：浮在上方有空隙。
 *   wallpaperError ≈ 0：桌布頂部貼住螢幕頂部（開／關不動）。＜0：桌布被往上推。
 * 快照裡同時有 coordSystem、vv.offsetTop 與 fixedOriginTop，可以直接判斷
 * 座標系判定是否正確。
 * 模式 B 修好標題列後，build 標籤在鍵盤開啟時也能點到，診斷在開啟狀態也拿得到。
 */

import {
    detectRectCoordSystem,
    type RectCoordSystem,
} from "./use-chat-viewport";

export function getBuildId(): string {
    const raw =
        typeof process !== "undefined"
            ? (process.env.NEXT_PUBLIC_BUILD_ID as string | undefined)
            : undefined;
    return raw && raw.length > 0 ? raw : "dev";
}

export type ViewportRectSnapshot = {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
} | null;

export type ViewportDiagnostics = {
    build: string;
    timestamp: string;
    standalone: boolean;
    screenHeight: number;
    screenWidth: number;
    dpr: number;
    innerHeight: number;
    innerWidth: number;
    documentHeight: number;
    scrollY: number;
    visualViewport: {
        height: number;
        width: number;
        offsetTop: number;
        offsetLeft: number;
        pageTop: number;
        scale: number;
        bottom: number;
    } | null;
    fixedOriginTop: number | null;
    fixedOriginLeft: number | null;
    /** probe 座標系判定結果（Fix E；probe 不存在時為 "ambiguous"）。 */
    coordSystem: RectCoordSystem;
    root: ViewportRectSnapshot;
    header: ViewportRectSnapshot;
    composer: ViewportRectSnapshot;
    messages: ViewportRectSnapshot;
    /** 桌布（.chat-wallpaper）rect：驗桌布開／關位置不動。 */
    wallpaper: ViewportRectSnapshot;
    activeElement: string | null;
    serviceWorker: string | null;
    headerError: number | null;
    composerError: number | null;
    wallpaperError: number | null;
    targetBottom: number | null;
};

function describeActiveElement(): string | null {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const tag = el.tagName.toLowerCase();
    const id = (el as HTMLElement).id ? `#${(el as HTMLElement).id}` : "";
    const cls = (el as HTMLElement).className
        ? `.${String((el as HTMLElement).className).split(/\s+/).join(".")}`
        : "";
    return `${tag}${id}${cls}`;
}

function rectOf(el: Element | null): ViewportRectSnapshot {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
    };
}

export function collectViewportDiagnostics(root: HTMLElement | null): ViewportDiagnostics {
    const vv = window.visualViewport;
    const header = root ? root.querySelector(".page-header") : null;
    const composer = root ? root.querySelector(".chat-input-bar") : null;
    const messages = root ? root.querySelector(".page-body") : null;
    const wallpaper = root ? root.querySelector(".chat-wallpaper") : null;
    const probe = document.querySelector("[data-chat-viewport-probe]");
    const probeRect = probe ? probe.getBoundingClientRect() : null;
    const targetBottom = vv ? vv.offsetTop + vv.height : null;
    const headerRect = rectOf(header);
    const composerRect = rectOf(composer);
    const wallpaperRect = rectOf(wallpaper);
    // Fix E：誤差值按 probe 座標系校準。visual 座標下 rect 已經是相對於
    // 可視區頂的數值，不再減 offsetTop；probe 不存在時沿用 layout 公式。
    const coordSystem: RectCoordSystem =
        probeRect && vv
            ? detectRectCoordSystem(probeRect.top, vv.offsetTop, probeRect.left, vv.offsetLeft)
            : "ambiguous";
    const isVisual = coordSystem === "visual";
    return {
        build: getBuildId(),
        timestamp: new Date().toISOString(),
        standalone:
            window.matchMedia("(display-mode: standalone)").matches ||
            (navigator as Navigator & { standalone?: boolean }).standalone === true,
        screenHeight: window.screen.height,
        screenWidth: window.screen.width,
        dpr: window.devicePixelRatio,
        innerHeight: window.innerHeight,
        innerWidth: window.innerWidth,
        documentHeight: document.documentElement.scrollHeight,
        scrollY: window.scrollY,
        visualViewport: vv
            ? {
                  height: vv.height,
                  width: vv.width,
                  offsetTop: vv.offsetTop,
                  offsetLeft: vv.offsetLeft,
                  pageTop: vv.pageTop,
                  scale: vv.scale,
                  bottom: vv.offsetTop + vv.height,
              }
            : null,
        fixedOriginTop: probeRect ? probeRect.top : null,
        fixedOriginLeft: probeRect ? probeRect.left : null,
        coordSystem,
        root: rectOf(root),
        header: headerRect,
        composer: composerRect,
        messages: rectOf(messages),
        wallpaper: wallpaperRect,
        activeElement: describeActiveElement(),
        serviceWorker:
            typeof navigator !== "undefined" && navigator.serviceWorker
                ? (navigator.serviceWorker.controller?.scriptURL ?? null)
                : null,
        headerError:
            headerRect && vv ? headerRect.top - (isVisual ? 0 : vv.offsetTop) : null,
        composerError:
            composerRect && vv
                ? composerRect.bottom - (isVisual ? vv.height : vv.offsetTop + vv.height)
                : null,
        wallpaperError:
            wallpaperRect && vv ? wallpaperRect.top - (isVisual ? 0 : vv.offsetTop) : null,
        targetBottom,
    };
}
