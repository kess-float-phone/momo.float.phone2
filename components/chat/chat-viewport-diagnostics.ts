/**
 * Fix D（deploy #30）：鍵盤診斷快照。
 *
 * 測試者開不了 devtools，所以 build 識別改用 UI 可見的 build 標籤
 * （chat-viewport-build-label.tsx），這裡的快照是點標籤後複製的 JSON，
 * 鍵盤開關前後各取一次，貼回來就能比對。
 *
 * 兩個誤差值（GPT 第 8 節）：
 *   headerError   ＝ headerRect.top − vv.offsetTop
 *     ≈ 0：標題列在可視區頂部。＞0：被往下推；iOS 強制捲到輸入框時
 *     整頁被推出去會是負值。
 *   composerError ＝ composerRect.bottom − (vv.offsetTop ＋ vv.height)
 *     ≈ 0：輸入列底緣貼住 visual viewport 底緣，也就是原生附屬列
 *     （^ v ✓ 藥丸列）上緣。＞0：輸入列被鍵盤／附屬列遮住；＜0：浮在上方有空隙。
 * composerRect.bottom 是 getBoundingClientRect 的值；若 WebKit 回的是
 * layout 座標而非 visual 座標，這個誤差會多出約 offsetTop，診斷快照裡
 * 同時有 vv.offsetTop 與 fixedOriginTop，可以直接判斷。
 */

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
    root: ViewportRectSnapshot;
    header: ViewportRectSnapshot;
    composer: ViewportRectSnapshot;
    messages: ViewportRectSnapshot;
    activeElement: string | null;
    serviceWorker: string | null;
    headerError: number | null;
    composerError: number | null;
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
    const probe = document.querySelector("[data-chat-viewport-probe]");
    const probeRect = probe ? probe.getBoundingClientRect() : null;
    const targetBottom = vv ? vv.offsetTop + vv.height : null;
    const headerRect = rectOf(header);
    const composerRect = rectOf(composer);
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
        root: rectOf(root),
        header: headerRect,
        composer: composerRect,
        messages: rectOf(messages),
        activeElement: describeActiveElement(),
        serviceWorker:
            typeof navigator !== "undefined" && navigator.serviceWorker
                ? (navigator.serviceWorker.controller?.scriptURL ?? null)
                : null,
        headerError:
            headerRect && vv ? headerRect.top - vv.offsetTop : null,
        composerError:
            composerRect && targetBottom !== null ? composerRect.bottom - targetBottom : null,
        targetBottom,
    };
}
