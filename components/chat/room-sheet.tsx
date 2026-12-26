"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { trackSkySides } from "@/lib/home-glass-sides";
import { skyLine } from "./use-chat-sky";

/** 聊天室裡的彈窗外層：字和按鈕照天空的位置換深淺（樣式在 styles/chat-sheets-art.css）。
 *  本身不佔版面；聊天室不是天空（使用者自己設了背景、顏色、自訂 CSS）或深色時什麼都不標。
 *  會捲的清單標 data-sheet-scroll，自己算自己的位置。 */
export function RoomSheet({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const root = ref.current;
        const overlay = root?.querySelector<HTMLElement>(".modal-overlay, .chat-html-overlay");
        const sky = root?.closest('.chat-room-wrapper[data-room-art=""]')?.querySelector<HTMLElement>(":scope > .chat-wallpaper");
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

/** 從訊息泡泡或別的檔案打開的彈窗：人在有天空的聊天室裡就掛進聊天室，其他地方照舊掛在 body。 */
export function RoomSheetPortal({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLSpanElement>(null);
    const [target, setTarget] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => { setTarget(ref.current?.closest<HTMLElement>(".chat-room-wrapper[data-room-art]") ?? document.body); }, []);
    return <><span ref={ref} hidden />{target && createPortal(<RoomSheet>{children}</RoomSheet>, target)}</>;
}
