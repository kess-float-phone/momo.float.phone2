"use client";

// 資源集市富文本：安全的輕量標記 → React 元素（絕無 HTML 注入面）。
// 語法（方括號標記，未註冊的原樣顯示，老資源純文本完全不受影響）：
//   貼紙        [花] [愛心] ...（見 pixel-stickers，標題和正文都能用）
//   顏色（正文）[紅]文字[/紅]，共 紅橙黃綠藍紫粉灰 八色
//   字號（正文）[大]文字[/大]、[小]文字[/小]
//   加粗（正文）[粗]文字[/粗]
// 三種渲染模式：
//   full    詳情正文：全部生效
//   inline  列表摘要：貼紙/顏色/加粗生效，字號忽略（保持行高整齊）
//   sticker 標題：只認貼紙，其它標記原樣顯示

import type { CSSProperties, ReactNode } from "react";
import { StickerInline, isStickerName } from "./pixel-stickers";

// 顏色都取偏深的檔位，保證白底可讀
export const RICH_COLORS: Record<string, string> = {
    紅: "#c02020",
    橙: "#c05e10",
    黃: "#9a7d00",
    綠: "#0f7020",
    藍: "#1040b0",
    紫: "#7020a0",
    粉: "#c8407e",
    灰: "#707070",
    // 簡體別名（舊訊息/模型偶爾輸出簡體標籤）
    红: "#c02020", 黄: "#9a7d00", 绿: "#0f7020", 蓝: "#1040b0",
};

const RICH_SIZES: Record<string, string> = { 大: "1.3em", 小: "0.85em" };

export type RichTextMode = "full" | "inline" | "sticker";

function styleForTag(tag: string, mode: RichTextMode): CSSProperties | null {
    if (mode === "sticker") return null;
    if (RICH_COLORS[tag]) return { color: RICH_COLORS[tag] };
    if (tag === "粗") return { fontWeight: 700 };
    if (RICH_SIZES[tag]) {
        // inline 模式認識字號標記（不至於原樣顯示出來），但不改變字號
        return mode === "full" ? { fontSize: RICH_SIZES[tag] } : {};
    }
    return null;
}

const TOKEN_RE = /\[(\/?)([^\[\]/\s]{1,6})\]/g;

export function renderRichText(text: string, mode: RichTextMode): ReactNode[] {
    type Frame = { tag: string; style: CSSProperties; nodes: ReactNode[] };
    const root: Frame = { tag: "", style: {}, nodes: [] };
    const stack: Frame[] = [root];
    let key = 0;
    const top = () => stack[stack.length - 1];
    const pushText = (s: string) => { if (s) top().nodes.push(s); };
    const closeFrame = () => {
        const frame = stack.pop()!;
        top().nodes.push(<span key={key++} style={frame.style}>{frame.nodes}</span>);
    };

    TOKEN_RE.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = TOKEN_RE.exec(text)) !== null) {
        const [raw, slash, tag] = match;
        pushText(text.slice(cursor, match.index));
        cursor = match.index + raw.length;
        if (!slash && isStickerName(tag)) {
            top().nodes.push(<StickerInline key={key++} name={tag} />);
            continue;
        }
        const style = styleForTag(tag, mode);
        if (style === null) { pushText(raw); continue; } // 未註冊標記原樣顯示
        if (!slash) {
            stack.push({ tag, style, nodes: [] });
        } else if (top().tag === tag) {
            closeFrame();
        } else {
            pushText(raw); // 閉合標記對不上，原樣顯示
        }
    }
    pushText(text.slice(cursor));
    while (stack.length > 1) closeFrame(); // 忘寫閉合標記：樣式作用到結尾（截斷摘要也能優雅降級）
    return root.nodes;
}

export function RichText({ text, mode = "full" }: { text: string; mode?: RichTextMode }) {
    return <>{renderRichText(text, mode)}</>;
}
