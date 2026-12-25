"use client";

import { useEffect, type RefObject } from "react";
import { SKY_LINE_BELOW, trackSkySides } from "@/lib/home-glass-sides";

/** 清單頁自己指定哪些算一列，不走整棵樹：只看已經畫出來的字 */
const LIST_ROWS = ".chat-list-tab, .chat-inbox-copy > *, .chat-contacts-new, .contact-letter-header, .contact-alpha-letter, .chat-search-bar, .ui-empty > *, .chat-list-empty > *, .chat-inbox-results > .rounded-2xl > *";

/** 天空底圖 1290×2795、置中鋪滿；地平線在圖高 41.6% 的地方 */
export function skyLine(page: HTMLElement): number {
    const { clientWidth: width, clientHeight: height } = page;
    const image = Math.max(height, width * 2795 / 1290);
    return height / 2 - image * 0.084 + SKY_LINE_BELOW;
}

/** 天空固定、內容捲動時，字照位置換深淺（顏色在 styles/chat-list.css）。
 *  換到內頁、打開新增好友都是外層直接多一塊，所以只看外層的直接子項。 */
export function useChatSky(pageRef: RefObject<HTMLElement | null>) {
    useEffect(() => {
        const page = pageRef.current;
        if (!page) return;
        const tracked = new Map<HTMLElement, () => void>();
        const sync = () => {
            const bodies = new Set(page.querySelectorAll<HTMLElement>(".page-shell > .page-body"));
            for (const [body, stop] of tracked) if (!bodies.has(body)) { stop(); tracked.delete(body); }
            for (const body of bodies) {
                if (tracked.has(body)) continue;
                const list = body.parentElement?.classList.contains("chat-inbox");
                tracked.set(body, trackSkySides(body, {
                    horizon: () => page.clientHeight ? skyLine(page) - (page.clientHeight - body.offsetHeight) : null,
                    ...(list ? { rows: (scroller: HTMLElement) => scroller.querySelectorAll(LIST_ROWS) } : {}),
                }));
            }
        };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(page, { childList: true });
        return () => {
            observer.disconnect();
            tracked.forEach(stop => stop());
        };
    }, [pageRef]);
}

/** 朋友圈的字；照片不換色 */
const MOMENT_ROWS = ".feed-post-author-name, .feed-post-time, .feed-post-content:not(:has(.moment-line)), .moment-line, .feed-post-location, .feed-post-photo-description, .moment-art-actions, .feed-like-summary, .feed-comment-author, .feed-comment-body, .feed-comment-meta, .moment-art-write, .feed-empty-state, .chat-load-more-button";

export function useMomentsSky(bodyRef: RefObject<HTMLElement | null>, enabled: boolean) {
    useEffect(() => {
        const body = bodyRef.current;
        const page = body?.parentElement;
        if (!body || !page || !enabled) return;
        return trackSkySides(body, {
            horizon: () => page.clientHeight ? skyLine(page) - (page.clientHeight - body.offsetHeight) : null,
            rows: scroller => scroller.querySelectorAll(MOMENT_ROWS),
        });
    }, [bodyRef, enabled]);
}

const MODALS = ".modal-overlay, .feed-comment-modal-layer";
/** 彈窗裡自己會捲的一段，分開看 */
const MODAL_SCROLLERS = ".compose-modal-body, .moments-notif-list, .freq-list, .modal-body, .chat-contact-list";
const CONTROLS = "button, input, textarea, svg";

/** 彈窗裡的字、輸入框、按鈕：最外面那一層算一塊；會捲的一段交給它自己 */
function modalRows(modal: HTMLElement): Element[] {
    const found = new Set<Element>();
    for (const element of modal.querySelectorAll("*")) {
        const scroller = element.closest(MODAL_SCROLLERS);
        if (scroller && modal.contains(scroller)) continue;
        const text = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        if (!text && !element.matches(CONTROLS)) continue;
        let parent = element.parentElement;
        while (parent && parent !== modal && !found.has(parent)) parent = parent.parentElement;
        if (!parent || parent === modal) found.add(element);
    }
    return [...found];
}

/** 版面上的位置，不受開啟動畫的縮放影響 */
function layoutTop(element: HTMLElement, root: HTMLElement): number {
    let top = 0;
    let node: HTMLElement | null = element;
    while (node && node !== root) { top += node.offsetTop; node = node.offsetParent as HTMLElement | null; }
    return top;
}

/** 彈窗跟頁面卡片同一種淡玻璃，字也照位置換深淺。深色整張都是白字，不用換 */
export function useModalSky(rootRef: RefObject<HTMLElement | null>, ready: boolean) {
    useEffect(() => {
        const root = rootRef.current;
        if (!root || !ready) return;
        const tracked = new Map<HTMLElement, () => void>();
        const sync = () => {
            const { floatTheme, floatDark } = document.documentElement.dataset;
            const parts = new Set<HTMLElement>();
            // 朋友圈換過封面時，彈窗後面不一定是天空，照舊全部白字
            if (root.clientHeight && !(floatTheme === "dark" && floatDark === "app") && !root.querySelector(".moments-art.has-cover")) {
                const modals = [...root.querySelectorAll<HTMLElement>(MODALS), ...document.querySelectorAll<HTMLElement>("body > .moments-modal")];
                for (const modal of modals) {
                    parts.add(modal);
                    for (const part of modal.querySelectorAll<HTMLElement>(MODAL_SCROLLERS)) if (!part.parentElement?.closest(MODAL_SCROLLERS)) parts.add(part);
                }
            }
            for (const [part, stop] of tracked) if (!parts.has(part)) { stop(); tracked.delete(part); }
            for (const part of parts) {
                if (tracked.has(part)) continue;
                const modal = part.closest<HTMLElement>(MODALS) ?? part;
                tracked.set(part, trackSkySides(part, {
                    horizon: () => {
                        // 外層比頁面矮一截（懸浮分頁那段），天空是照頁面鋪的
                        const page = root.querySelector<HTMLElement>(".chat-list-page, .moments-feed-page");
                        if (!page?.clientHeight) return null;
                        // 彈窗正在浮現（有縮放），不能直接量它，改用版面位置
                        const modalTop = (modal.offsetParent?.getBoundingClientRect().top ?? 0) + modal.offsetTop;
                        return page.getBoundingClientRect().top - modalTop + skyLine(page) - (part === modal ? 0 : layoutTop(part, modal));
                    },
                    ...(part === modal ? { rows: modalRows } : {}),
                }));
            }
        };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(root, { childList: true, subtree: true });
        observer.observe(document.body, { childList: true });
        return () => {
            observer.disconnect();
            tracked.forEach(stop => stop());
        };
    }, [rootRef, ready]);
}
