"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { trackSkySides } from "@/lib/home-glass-sides";
import { skyLine } from "./use-chat-sky";

/** 聊天室裡的彈窗外層：字和按鈕照天空的位置換深淺（樣式在 styles/chat-sheets-art.css）。
 *  本身不佔版面；聊天室沒有套天空（使用者自己設了背景、顏色、自訂 CSS）或深色時什麼都不標。
 *  會捲的清單標 data-sheet-scroll，自己算自己的位置。 */
export function RoomSheet({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const root = ref.current;
        const overlay = root?.querySelector<HTMLElement>(".modal-overlay");
        const sky = root?.closest(".chat-room-wrapper[data-room-art]")?.querySelector<HTMLElement>(":scope > .chat-wallpaper");
        if (!overlay || !sky || document.documentElement.dataset.floatTheme === "dark") return;
        // 彈窗正在滑進來，不能直接量，用版面上的位置算
        const topOf = (part: HTMLElement) => {
            let top = 0;
            for (let node: HTMLElement | null = part; node; node = node.offsetParent as HTMLElement | null) {
                top += node.offsetTop;
                if (node === overlay) return top + (overlay.offsetParent?.getBoundingClientRect().top ?? 0);
            }
            return top;
        };
        const parts = [overlay, ...overlay.querySelectorAll<HTMLElement>("[data-sheet-scroll]")];
        const stops = parts.map(part => trackSkySides(part, {
            horizon: () => sky.clientHeight ? sky.getBoundingClientRect().top + skyLine(sky) - topOf(part) : null,
        }));
        return () => stops.forEach(stop => stop());
    }, []);
    return <div ref={ref} className="room-sheet contents">{children}</div>;
}
