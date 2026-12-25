"use client";
import { useEffect, useRef, type CSSProperties } from "react";

/** 捲這麼多就暗到底 */
const DIM_DISTANCE = 180;

/** 整頁底圖：只當背景，字和按鈕都疊在上面用真的元件。打開那個 App 才會下載。
 *  用 CSS 背景而不是 <img>，狀態列取色（lib/ios-status-bar-edge.ts）才讀得到頂端顏色；
 *  取色假設 center / cover，要換位置請改用裁好的圖。
 *  兩張網址都寫在變數裡，瀏覽器只會下載目前深淺色用到的那張。 */
export function ArtBackdrop({ src, darkSrc, tone, className = "", dimOnScroll }: {
    src: string;
    /** 夜晚版的圖；沒給就把白天的圖壓暗 */
    darkSrc?: string;
    /** 圖還沒載入時的底色，取圖的主色 */
    tone?: string;
    className?: string;
    /** 捲動區的選擇器（同一個外層裡）。停在最上面是原圖；往下捲底圖慢慢變暗，
     *  透明卡片上的字捲過亮處才讀得到。暗過一半時外層會有 data-art-dim，標題列據此換淺色字 */
    dimOnScroll?: string;
}) {
    const dimRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const dim = dimRef.current;
        const page = dim?.parentElement;
        if (!dimOnScroll || !dim || !page) return;
        let frame = 0;
        const apply = (scroller: Element) => {
            frame = 0;
            const ratio = Math.min(1, Math.max(0, scroller.scrollTop / DIM_DISTANCE));
            dim.style.opacity = String(Math.round(ratio * 50) / 50);
            page.toggleAttribute("data-art-dim", ratio > 0.5);
        };
        // scroll 不會冒泡，用 capture 收；換頁時捲動區會重建，所以掛在外層
        const onScroll = (event: Event) => {
            const target = event.target;
            if (!(target instanceof Element) || !target.matches(dimOnScroll) || frame) return;
            frame = requestAnimationFrame(() => apply(target));
        };
        // 換到另一個內頁：新的捲動區在最上面，底圖要跟著亮回來
        const sync = () => {
            const scroller = page.querySelector(dimOnScroll);
            if (scroller && !frame) frame = requestAnimationFrame(() => apply(scroller));
        };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(page, { childList: true });
        page.addEventListener("scroll", onScroll, { capture: true, passive: true });
        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            page.removeEventListener("scroll", onScroll, { capture: true });
            page.removeAttribute("data-art-dim");
        };
    }, [dimOnScroll]);

    return <>
        <div aria-hidden="true" className={`art-backdrop ${className}`} data-night={darkSrc ? "" : undefined}
            style={{
                "--art-image": `url("${src}")`,
                ...(darkSrc ? { "--art-image-dark": `url("${darkSrc}")` } : {}),
                ...(tone ? { "--art-tone": tone } : {}),
            } as CSSProperties} />
        {dimOnScroll && <div ref={dimRef} aria-hidden="true" className="art-dim" />}
    </>;
}
