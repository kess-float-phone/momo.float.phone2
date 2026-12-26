"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";
import { inkColor, inkOn, readColor } from "@/lib/own-ink";
import { useOwnCSS, useOwnInk, useOwnText, type InkSpot, type OwnStyles } from "./own-css";

/** 用 PageShell 的整頁 App 接使用者的主題色和全域 CSS。inner 是頁面裡任何一個元素，page 是那一頁的選擇器；
 *  回傳的 own 交給 <OwnCSS own={own} scope={page} />。
 *  除了 useOwnInk 的記號，使用者設了強調色時多給 --own-on-accent：強調色按鈕上看得清楚的字色。沒自訂時什麼都不做。 */
export function useOwnPage(inner: RefObject<HTMLElement | null>, page: string, spots: Record<string, InkSpot>): OwnStyles {
    const own = useOwnCSS();
    const text = useOwnText(own);
    const root = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => { root.current = inner.current?.closest<HTMLElement>(page) ?? null; }, [inner, page]);
    useOwnInk(root, text, spots);
    useLayoutEffect(() => {
        const element = root.current;
        const accent = element && text ? getComputedStyle(element).getPropertyValue("--own-icon-active").trim() : "";
        if (!element || !accent) return;
        const [r, g, b] = readColor(accent);
        element.style.setProperty("--own-on-accent", inkColor(inkOn([r, g, b])));
        return () => { element.style.removeProperty("--own-on-accent"); };
    }, [text]);
    return own;
}
