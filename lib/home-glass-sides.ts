/** 背景固定、內容捲動時，一列一列照位置換深字或淺字，背景就不用壓暗。
 *  標記：data-hg-side="sky"｜"clouds"（中心過了交界再多走 slack 才換，停在交界不會來回閃）；data-hg-near＝在交界附近。
 *  捲動時不量，跨過交界那一刻才動一次。這裡只標記，顏色由各 App 自己的樣式決定（設定、現實世界在 styles/home-glass.css）。 */

/** 交界放在地平線下面幾 px：一過地平線就換白字。設定、現實世界、聊天、角色、記帳都用這個 */
export const SKY_LINE_BELOW = 6;

export type SkySidesOptions = {
    /** 換色的位置：離捲動區上緣幾 px；還量不到就回 null。只在開頁和尺寸改變時問 */
    horizon: () => number | null;
    /** 哪些算一列；沒給就從捲動區往裡找，矮的整塊算一列 */
    rows?: (scroller: HTMLElement) => Iterable<Element>;
    /** 交界上下多少 px 算「附近」 */
    near?: number;
    /** 要多走幾 px 才換 */
    slack?: number;
};

/** 比這矮的整塊當一列；比這高就往裡面找 */
const ROW = 84;
const SKIP = ".modal-overlay, .viewport-log-overlay, .multi-select-float-bar, .wb-select-bar, .mem-undo-bar, .fixed, [hidden], script, style";
/** 標了這個的不管多矮都往裡面一行一行找（同一塊裡字很小、又會跨過交界的清單） */
const SPLIT = "[data-hg-split]";
const WHOLE = ".rw-now, .compose-photo-block, p, textarea, input, select, img, svg, video, table, pre";

function rowsOf(root: HTMLElement): Element[] {
    const found: Element[] = [];
    const walk = (element: Element) => {
        if (element.matches(SKIP)) return;
        const { height } = element.getBoundingClientRect();
        if (!height && !element.childElementCount) return;
        const text = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        if (height && !element.matches(SPLIT) && (height <= ROW || !element.childElementCount || text || element.matches(WHOLE))) found.push(element);
        else for (const child of element.children) walk(child);
    };
    for (const child of root.children) walk(child);
    return found;
}

export function trackSkySides(body: HTMLElement, { horizon: horizonOf, rows: findRows = rowsOf, near: reach = 100, slack = 5 }: SkySidesOptions): () => void {
    if (typeof IntersectionObserver === "undefined") return () => {};
    let toSky: IntersectionObserver | null = null;
    let toClouds: IntersectionObserver | null = null;
    let near: IntersectionObserver | null = null;
    let rows = new Set<Element>();
    let horizon = 0;
    let key = "";
    let frame = 0;

    const clear = (row: Element) => {
        row.removeAttribute("data-hg-side");
        row.removeAttribute("data-hg-near");
    };
    const mark = () => {
        frame = 0;
        const next = new Set(findRows(body));
        for (const row of rows) if (!next.has(row)) { toSky?.unobserve(row); toClouds?.unobserve(row); near?.unobserve(row); clear(row); }
        const line = body.getBoundingClientRect().top + horizon;
        const added = [...next].filter(row => !rows.has(row));
        const boxes = added.map(row => row.getBoundingClientRect());
        added.forEach((row, index) => {
            const { top, bottom } = boxes[index];
            // 先標好再交給 observer，不會先用錯的顏色畫一格
            row.setAttribute("data-hg-side", (top + bottom) / 2 > line ? "clouds" : "sky");
            row.toggleAttribute("data-hg-near", top < line + reach && bottom > line - reach);
            toSky?.observe(row);
            toClouds?.observe(row);
            near?.observe(row);
        });
        rows = next;
    };
    const rebuild = () => {
        const view = body.clientHeight;
        const at = horizonOf();
        if (at === null || !view || key === `${at}/${view}`) return;
        key = `${at}/${view}`;
        horizon = Math.round(at);
        toSky?.disconnect();
        toClouds?.disconnect();
        near?.disconnect();
        rows.forEach(clear);
        rows = new Set();
        // 上面留很長：捲過去的一律算天空，往回捲不會先閃錯色
        const watch = (line: number, side: "sky" | "clouds") => new IntersectionObserver(entries => {
            for (const entry of entries) {
                const now = entry.intersectionRatio < 0.5 ? "clouds" : "sky";
                if (now === side && entry.target.getAttribute("data-hg-side") !== now) entry.target.setAttribute("data-hg-side", now);
            }
        }, { root: body, rootMargin: `1000000px 0px ${line - view}px 0px`, threshold: 0.5 });
        toSky = watch(horizon - slack, "sky");
        toClouds = watch(horizon + slack, "clouds");
        near = new IntersectionObserver(entries => {
            for (const entry of entries) entry.target.toggleAttribute("data-hg-near", entry.isIntersecting);
        }, { root: body, rootMargin: `${reach - horizon}px 0px ${horizon + reach - view}px 0px` });
        mark();
    };
    const schedule = () => { frame ||= requestAnimationFrame(mark); };

    const resized = new ResizeObserver(rebuild);
    resized.observe(body);
    // 展開、收合、換頁、載入完：重新找一次有哪些列
    const changed = new MutationObserver(schedule);
    changed.observe(body, { childList: true, subtree: true });
    rebuild();
    return () => {
        cancelAnimationFrame(frame);
        resized.disconnect();
        changed.disconnect();
        toSky?.disconnect();
        toClouds?.disconnect();
        near?.disconnect();
        rows.forEach(clear);
    };
}
