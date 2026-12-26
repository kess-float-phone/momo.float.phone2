"use client";

import { useLayoutEffect, useMemo, useSyncExternalStore, type RefObject } from "react";
import { hasOwnColor, inkOnColor, ownInk, settled, toneOf, type Ink } from "@/lib/own-ink";
import { SessionCustomCSS } from "./session-custom-css";

/* 新版畫面照使用者自己的設定走：
   const own = useOwnCSS();                      主題色和全域 CSS 的文字，沒設就是空的
   const plugins = usePluginCSS();              聊天外掛的樣式，只有聊天的畫面要
   <OwnCSS own={own} plugins={plugins} scope=".xx-page" css={…}/>  加權放進這個範圍；css 是這一頁自己的自訂 CSS，沒有就不給
   useOwnInk(ref, own.theme + own.global + css, 區塊)  只鋪底沒改字色時選好字色
   使用者設過的主題變數在範圍裡叫 --own-*，樣式寫 var(--own-card, 原本的顏色)。 */

export type OwnStyles = { theme: string; global: string };

const THEME = "ai-phone-theme-overrides";
const GLOBAL = "ai-phone-global-custom-css";
const NONE: OwnStyles = { theme: "", global: "" };
let current = NONE;

/** 主題那份一定有字型，只留使用者改過的顏色 */
function read(): OwnStyles {
    if (typeof document === "undefined") return NONE;
    const colors = (document.getElementById(THEME)?.textContent ?? "").match(/--c-[\w-]+\s*:[^;}]+/g);
    const theme = colors ? `:root{${colors.join(";")}}` : "";
    const global = (document.getElementById(GLOBAL)?.textContent ?? "").trim();
    if (current.theme !== theme || current.global !== global) current = theme || global ? { theme, global } : NONE;
    return current;
}

function subscribe(onChange: () => void) {
    read();
    // 兩段都是桌面放在 head 的 <style>，內容改了才會動
    const observer = new MutationObserver(onChange);
    for (const id of [THEME, GLOBAL]) {
        const node = document.getElementById(id);
        if (node) observer.observe(node, { childList: true, characterData: true, subtree: true });
    }
    return () => observer.disconnect();
}

export function useOwnCSS(): OwnStyles {
    return useSyncExternalStore(subscribe, read, () => NONE);
}

/** 外掛的樣式都直接放在 head，載入、關掉時整個 <style> 進出；只在那時候讀一次 */
const PLUGIN = "style[data-chat-plugin]";
let plugins = "";
const readPlugins = () => { plugins = [...document.head.querySelectorAll(PLUGIN)].map((node) => node.textContent ?? "").join("\n").trim(); };
function watchPlugins(onChange: () => void) {
    readPlugins();
    const observer = new MutationObserver((changes) => {
        const mine = (node: Node) => node instanceof Element && node.matches(PLUGIN);
        if (!changes.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some(mine))) return;
        readPlugins();
        onChange();
    });
    observer.observe(document.head, { childList: true });
    return () => observer.disconnect();
}
export const usePluginCSS = () => useSyncExternalStore(watchPlugins, () => plugins, () => "");

/** 順序：主題色、全域 CSS、聊天外掛、這一頁的自訂 CSS，後面的贏 */
export function OwnCSS({ own, scope, plugins, css }: { own: OwnStyles; scope: string; plugins?: string; css?: string }) {
    return <>
        {own.theme && <SessionCustomCSS css={own.theme} scope={scope} boost within />}
        {own.global && <SessionCustomCSS css={own.global} scope={scope} boost within />}
        {plugins && <SessionCustomCSS css={plugins} scope={scope} boost within />}
        {css && <SessionCustomCSS css={css} scope={scope} boost />}
    </>;
}

/** 一塊要看底色的地方。ready 換值會重看一次，換分頁時用。at：選擇器，有鋪底的第一個算數；paint：也可能由主題變數鋪底；
 *  words：只看使用者有沒有寫字色，不看底 */
export type InkSpot = { at: string[]; paint?: string; words?: boolean };

/** 結果寫在外層：data-own 是記號，用 ~= 比對。每塊有鋪底就有自己的名字，附
 *  --own-ink-名字（字）、--own-soft-名字（次要字）、--own-paint-名字（使用者的底）；words 那種是「名字-color」和「名字-dark／-light」（那個字色是深是淺）。
 *  主題變數有設的記成 var-text-title、var-card…；只設字色、沒設卡片底時另有 veil-light／veil-dark：卡片要墊亮或墊暗。
 *  css 是空的（沒有任何自訂）就什麼都不做。spots 請寫在元件外面；ready 是假值就先不看，換值會重看一次（換分頁時用）。 */
export function useOwnInk(rootRef: RefObject<HTMLElement | null>, css: string, spots: Record<string, InkSpot>, ready: unknown = true) {
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root || !css || !ready) return;
        const page = document.documentElement;
        const vars = new Set<string>();
        let waiting: [string, InkSpot][] = [];
        let frame = 0;

        const mark = (token: string) => { root.dataset.own = [...new Set([...(root.dataset.own ?? "").split(" ").filter(Boolean), token])].join(" "); };
        const put = (name: string, value: string) => { vars.add(name); root.style.setProperty(name, value); };
        const save = (name: string, ink: Ink, soft: string) => {
            put(`--own-ink-${name}`, ink.color);
            put(`--own-soft-${name}`, soft || `color-mix(in srgb, ${ink.color} 90%, transparent)`);
            put(`--own-paint-${name}`, ink.paint);
            mark(name);
            mark(`${name}-${ink.tone}`);
        };
        const clear = () => {
            cancelAnimationFrame(frame);
            delete root.dataset.own;
            for (const name of vars) root.style.removeProperty(name);
            vars.clear();
        };

        const look = () => {
            frame = 0;
            if (!waiting.length) return;
            const sheets = [...root.querySelectorAll<HTMLStyleElement>("style[data-own-css]")].flatMap(({ sheet }) => sheet ? [sheet] : []);
            const night = page.dataset.floatTheme === "dark";
            const style = getComputedStyle(root);
            const own = (name: string) => style.getPropertyValue(`--own-${name}`).trim();
            const title = own("text-title");
            waiting = waiting.filter(([name, spot]) => {
                const found = spot.at.map((selector) => root.querySelector(selector)).filter((element) => element !== null);
                if (spot.words) {
                    const colored = found.find((element) => hasOwnColor(element, sheets));
                    if (colored) { mark(`${name}-color`); mark(`${name}-${settled(colored, (style) => toneOf(style.color))}`); }
                } else {
                    const themed = spot.paint ? own(spot.paint) : "";
                    let ink: Ink | null = null;
                    for (const element of found) ink ??= ownInk(element, sheets, night, title);
                    ink ??= themed ? inkOnColor(themed, night, title) : null;
                    // 使用者替這塊寫的字色比主題的次要色優先
                    if (ink) save(name, ink, ink.color === title ? own("text") : "");
                    if (ink) return false;
                }
                return found.length < spot.at.length;
            });
        };
        const start = () => {
            clear();
            waiting = Object.entries(spots);
            const style = getComputedStyle(root);
            const names = new Set([...css.matchAll(/--c-([\w-]+)\s*:/g)].map((match) => match[1]));
            for (const name of names) if (style.getPropertyValue(`--own-${name}`).trim()) mark(`var-${name}`);
            const title = style.getPropertyValue("--own-text-title").trim();
            if (title && !style.getPropertyValue("--own-card").trim()) {
                mark(toneOf(title) === "dark" ? "veil-light" : "veil-dark");
            }
            look();
        };
        start();
        // 還沒畫出來的（別的分頁、還在讀的清單）等它出現再看一次，看過就不再看
        const observer = new MutationObserver(() => { if (waiting.length && !frame) frame = requestAnimationFrame(look); });
        observer.observe(root, { childList: true, subtree: true });
        const themed = new MutationObserver(start);
        themed.observe(page, { attributes: true, attributeFilter: ["data-float-theme"] });
        return () => { observer.disconnect(); themed.disconnect(); clear(); };
    }, [rootRef, css, spots, ready]);
}

/** 給 useOwnInk 的文字：內容沒變就是同一個字串 */
export const useOwnText = (own: OwnStyles, css = "", plugins = "") => useMemo(() => [own.theme, own.global, plugins, css].filter(Boolean).join("\n"), [own, css, plugins]);
