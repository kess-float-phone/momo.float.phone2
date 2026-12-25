"use client";

import { useEffect, useRef, type RefObject } from "react";
import { prefersStill } from "./reading-book-flight";
import shelfStyles from "./reading-shelf.module.css";

const PANELS = ".modal-overlay, .reading-nav-drawer, .reading-nav-backdrop, .reading-footnote-overlay";
const EXIT_MS = 190;

/** 面板關掉時的離場：畫面已經照常關閉、能按了，這裡只把剛被拿掉的那塊借來淡出再丟掉，
 *  不改各面板自己的開關邏輯。 */
export function PanelExit({ root }: { root: RefObject<HTMLElement | null> }) {
    const hostRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const page = root.current, host = hostRef.current;
        if (!page || !host) return;
        const leave = (node: HTMLElement, fromShelf: boolean) => {
            const holder = document.createElement("div");
            if (fromShelf) holder.className = shelfStyles.shelf;
            holder.append(node);
            host.append(holder);
            const timing: KeyframeAnimationOptions = { duration: EXIT_MS, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" };
            const drop = () => holder.remove();
            window.setTimeout(drop, EXIT_MS + 60);
            if (node.matches(".reading-nav-drawer")) { node.animate([{ transform: "none" }, { transform: "translateX(100%)" }], timing); return; }
            node.style.animation = "none";
            node.animate([{ opacity: 1 }, { opacity: 0 }], timing);
            node.querySelector(".modal-sheet")?.animate([{ transform: "none" }, { transform: "translateY(100%)" }], timing);
            node.querySelector(".modal-dialog, .reading-footnote-popover")?.animate([{ transform: "none" }, { transform: "translateY(8px) scale(.985)" }], timing);
        };
        const observer = new MutationObserver(records => {
            for (const record of records) {
                const target = record.target as HTMLElement;
                if (host.contains(target)) continue;
                for (const node of record.removedNodes) {
                    if (!(node instanceof HTMLElement) || node.isConnected || !node.matches(PANELS) || prefersStill(page)) continue;
                    leave(node, Boolean(target.closest(`.${shelfStyles.shelf}`)));
                }
            }
        });
        observer.observe(page, { childList: true, subtree: true });
        return () => { observer.disconnect(); host.replaceChildren(); };
    }, [root]);
    return <div ref={hostRef} aria-hidden="true" inert style={{ position: "absolute", inset: 0, zIndex: 160, pointerEvents: "none" }} />;
}
