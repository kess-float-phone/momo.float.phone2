/** 桌面那張天空上半亮、下半是暗的雲海。清單捲過去時，一列一列換深字或淺字，桌布就不用壓暗。
 *  標記：data-hg-side="sky"｜"clouds"（中心過了交界才換）；data-hg-near＝正壓在交界上，字底下墊一點霧。
 *  只看「列」（一行設定、一個欄位、一段說明），不看列裡面的小元件；捲動時不量，跨過交界那一刻才動一次。
 *  顏色在 styles/home-glass.css。 */

/** 內建天空的地平線在圖高 37%，深字和白字一樣清楚的位置再低一點 */
const HORIZON = 0.4;
const SKY_RATIO = 852 / 1846;
const NEAR = 40;
/** 比這矮的整塊當一列；比這高就往裡面找 */
const ROW = 84;
const SKIP = ".modal-overlay, .viewport-log-overlay, .multi-select-float-bar, .wb-select-bar, .mem-undo-bar, .fixed, [hidden], script, style";
const WHOLE = "p, textarea, input, select, img, svg, video, table, pre";

function rowsOf(root: Element): Element[] {
    const found: Element[] = [];
    const walk = (element: Element) => {
        if (element.matches(SKIP)) return;
        const { height } = element.getBoundingClientRect();
        if (!height && !element.childElementCount) return;
        const text = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        if (height && (height <= ROW || !element.childElementCount || text || element.matches(WHOLE))) found.push(element);
        else for (const child of element.children) walk(child);
    };
    for (const child of root.children) walk(child);
    return found;
}

export function trackSkySides(body: HTMLElement, wallpaper: HTMLElement): () => void {
    if (typeof IntersectionObserver === "undefined") return () => {};
    let side: IntersectionObserver | null = null;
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
        const next = new Set(rowsOf(body));
        for (const row of rows) if (!next.has(row)) { side?.unobserve(row); near?.unobserve(row); clear(row); }
        const line = body.getBoundingClientRect().top + horizon;
        const added = [...next].filter(row => !rows.has(row));
        const boxes = added.map(row => row.getBoundingClientRect());
        added.forEach((row, index) => {
            const { top, bottom } = boxes[index];
            // 先標好再交給 observer，不會先用錯的顏色畫一格
            row.setAttribute("data-hg-side", (top + bottom) / 2 > line ? "clouds" : "sky");
            row.toggleAttribute("data-hg-near", top < line + NEAR && bottom > line - NEAR);
            side?.observe(row);
            near?.observe(row);
        });
        rows = next;
    };
    const rebuild = () => {
        const { clientWidth: width, clientHeight: height } = wallpaper;
        const view = body.clientHeight;
        if (!width || !height || !view || key === `${width}/${height}/${view}`) return;
        key = `${width}/${height}/${view}`;
        const drawn = Math.max(height, width / SKY_RATIO);
        horizon = Math.round((height - drawn) / 2 + drawn * HORIZON);
        side?.disconnect();
        near?.disconnect();
        rows.forEach(clear);
        rows = new Set();
        // 上面留很長：捲過去的一律算天空，往回捲不會先閃錯色
        side = new IntersectionObserver(entries => {
            for (const entry of entries) entry.target.setAttribute("data-hg-side", entry.intersectionRatio < 0.5 ? "clouds" : "sky");
        }, { root: body, rootMargin: `1000000px 0px ${horizon - view}px 0px`, threshold: 0.5 });
        near = new IntersectionObserver(entries => {
            for (const entry of entries) entry.target.toggleAttribute("data-hg-near", entry.isIntersecting);
        }, { root: body, rootMargin: `${NEAR - horizon}px 0px ${horizon + NEAR - view}px 0px` });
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
        side?.disconnect();
        near?.disconnect();
        rows.forEach(clear);
    };
}
