"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { OwnCSS, useOwnCSS, usePluginCSS, type InkSpot, type OwnStyles } from "@/components/ui/own-css";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { kvGet } from "@/lib/kv-db";
import { ownInk } from "@/lib/own-ink";

/* 聊天室、聊天資訊、AI 助手照使用者自己的設定走。順序（後面的贏）：
   主題色 → 全域 CSS → 外掛樣式 → 外觀 CSS → 全域聊天 CSS → 這一間的 CSS。
   只在內容改變時處理；選字色的結果寫在外層的 data-own，樣式在 styles/chat-own-art.css。 */

/** 使用者鋪了底、沒改字色時要自己選深字或淺字的地方。
 *  泡泡要等第一則訊息畫出來才讀得到使用者寫的字色：useOwnInk 的 ready 帶「有沒有訊息」 */
export const ROOM_SPOTS: Record<string, InkSpot> = {
    // 卡片和面板排前面：使用者的字色寫成 var(--c-text-title) 時，泡泡要等它們標好才讀得對
    card: { at: [], paint: "card" },
    panel: { at: [], paint: "panel" },
    self: { at: [".chat-bubble-role-user:not(.chat-bubble-media)"], paint: "bubble-self" },
    other: { at: [".chat-bubble-role-assistant:not(.chat-bubble-media)"], paint: "bubble-other" },
    head: { at: [":scope > .page-header"], paint: "header-bg" },
    dock: { at: [":scope > .chat-input-bar"] },
    field: { at: [".chat-input-textarea"], paint: "input" },
};
export const INFO_SPOTS: Record<string, InkSpot> = {
    head: { at: [".page-header"], paint: "header-bg" },
    card: { at: [".chat-info-menu .menu-group", ".chat-info-menu"], paint: "card" },
    panel: { at: [], paint: "panel" },
    field: { at: [], paint: "input" },
};

/** 外觀 CSS 掛在 .chat-app；手機上聊天室搬到 body 底下，包不到，所以這裡再給一份 */
const readHome = () => typeof window === "undefined" ? "" : (kvGet("chat-app-custom-css") || "").replace(/\.chat-app(?![\w-])/g, ":root");

export type RoomStyles = { plugins: string; own: OwnStyles; home: string; chat: string[]; text: string };

/** @param chat 聊天室自己的 CSS，全域聊天的在前、單間的在後；聊天資訊沒有
 *  @param look 變了就重讀一次外觀 CSS（例如切回這個聊天室） */
export function useRoomStyles(chat: string[], look?: unknown): RoomStyles {
    const own = useOwnCSS();
    const plugins = usePluginCSS();
    const [home, setHome] = useState(readHome);
    useEffect(() => {
        const update = () => setHome(readHome());
        update();
        window.addEventListener("chat-app-css-updated", update);
        return () => window.removeEventListener("chat-app-css-updated", update);
    }, [look]);
    const mine = chat.join("\u0000");
    return useMemo(() => {
        const rooms = mine.split("\u0000");
        return { plugins, own, home, chat: rooms, text: [own.theme, own.global, plugins, home, ...rooms].filter((css) => css.trim()).join("\n") };
    }, [own, plugins, home, mine]);
}

/** memo：每則訊息都會重畫聊天室，樣式沒變就不要讓瀏覽器把整份 CSS 重讀一次 */
export const RoomStyleTags = memo(function RoomStyleTags({ styles, scope }: { styles: RoomStyles; scope: string }) {
    return <>
        <OwnCSS own={styles.own} plugins={styles.plugins} scope={scope} />
        {styles.home.trim() && <SessionCustomCSS css={styles.home} scope={scope} boost within />}
        {styles.chat.map((css, i) => css.trim() ? <SessionCustomCSS key={i} css={css} scope={scope} boost /> : null)}
    </>;
});

/** 使用者用 CSS 換掉整間聊天室的底：
 *  是圖片就回傳網址，跟「聊天背景」放的圖走同一套；是顏色就在外層標 data-room-back（字是深的還是淺的），把天空收起來。
 *  @param photo 已經放了聊天背景，不用看 */
export function useRoomBack(rootRef: RefObject<HTMLElement | null>, css: string, photo: boolean, ready: unknown): string | null {
    const [image, setImage] = useState<string | null>(null);
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root || !css || photo) { setImage(null); return; }
        const page = document.documentElement;
        const clear = () => {
            delete root.dataset.roomBack;
            root.style.removeProperty("--back-ink");
        };
        const look = () => {
            clear();
            const parts = [root.querySelector(":scope > .page-body"), root].filter((part) => part !== null);
            const url = parts.map((part) => /url\((["']?)(.*?)\1\)/.exec(getComputedStyle(part).backgroundImage)?.[2]).find(Boolean) ?? null;
            setImage(url);
            if (url) return;
            const sheets = [...root.querySelectorAll<HTMLStyleElement>("style[data-own-css]")].flatMap(({ sheet }) => sheet ? [sheet] : []);
            for (const part of parts) {
                const ink = ownInk(part, sheets, page.dataset.floatTheme === "dark");
                if (!ink) continue;
                root.dataset.roomBack = ink.tone;
                root.style.setProperty("--back-ink", ink.color);
                return;
            }
        };
        look();
        const themed = new MutationObserver(look);
        themed.observe(page, { attributes: true, attributeFilter: ["data-float-theme"] });
        return () => { themed.disconnect(); clear(); };
    }, [rootRef, css, photo, ready]);
    return image;
}
