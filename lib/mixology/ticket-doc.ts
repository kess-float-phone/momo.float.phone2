// lib/mixology/ticket-doc.ts
// 小票 / 小劇場渲染文件的裝配：renderHtml + 這一輪的殼內原文 → 一份完整 HTML。
// 對局裡的即時渲染（ticket-frame）與釋出前的縮圖抓拍（mat-thumb）共用同一份，
// 免得兩邊各拼各的，出來的東西對不上。

import type { MixState } from "./types";

function escapeHtmlText(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** 小票墊在深底上：作者沒寫底色時預設淺色字（跟正文裡的卡片一樣）；自己鋪了底色的照作者的，不動 */
const LIGHT_TEXT = "<style>body{color:#f2f0f7}</style>";

/**
 * raw 經 {{RAW}} 模板直插（已轉義）與 window.TICKET_RAW（JS 取用）兩條路注入；
 * MIX_STATE 是這一局記住的值，渲染程式碼可以據此畫血條、換配色。
 */
export function buildMixTicketDoc(html: string, raw: string, state?: MixState): string {
    const withRaw = html.split("{{RAW}}").join(escapeHtmlText(raw));
    const base = /<html[\s>]/i.test(withRaw)
        ? withRaw
        : `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>${/background/i.test(html) ? "" : LIGHT_TEXT}</head><body>${withRaw}</body></html>`;
    const inject = `<script>window.TICKET_RAW=${JSON.stringify(raw)};window.ENCORE_RAW=window.TICKET_RAW;window.MIX_STATE=${JSON.stringify(state ?? {})};</` + `script>`;
    return /<head[\s>]/i.test(base)
        ? base.replace(/<head([^>]*)>/i, (_, attrs: string) => `<head${attrs}>${inject}`)
        : inject + base;
}
