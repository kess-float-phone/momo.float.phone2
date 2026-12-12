"use client";

// 資源集市所見即所得編輯器：編輯時直接看到顏色/字號/加粗/貼紙的實際效果，
// 使用者永遠看不到 [紅]...[/紅] 這類原始標記——標記只是對外儲存格式，
// 提交時由 DOM 序列化產生（詳情頁仍用 RichText 安全渲染回來）。
//
// 實現要點：
// - contentEditable 完全非受控：React 只在開啟時寫一次 innerHTML，之後不再碰內容，
//   否則中文輸入法組詞會被打斷、游標會亂跳（移動端尤其明顯）。
// - 加粗/顏色/字號走 execCommand：瀏覽器自己處理選區拆分與"再點一次取消"，
//   比手寫 Range 手術在 iOS 上穩得多；產出的樣式在序列化時統一歸一化。
// - 貼上強制純文本，外部 HTML 進不來；序列化只認識我們自己的幾種標記，
//   所以存進倉庫的內容天然是乾淨的。

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { RICH_COLORS } from "./rich-text";
import { STICKERS, stickerDataUrl } from "./pixel-stickers";

/** 字號標記 ↔ CSS。編輯器統一用 em，與詳情頁的顯示效果一致；
 *  execCommand 產出的是 x-large/small 關鍵字，插入後會被歸一化成 em。 */
const CSS_BY_SIZE_TAG: Record<string, string> = { 大: "1.3em", 小: "0.85em" };
const SIZE_TAG_BY_CSS: Record<string, string> = {
    "1.3em": "大", "0.85em": "小",
    "x-large": "大", small: "小",
};
/** execCommand fontSize 的檔位（1-7） */
const EXEC_SIZE_LEVEL: Record<string, string> = { 大: "5", 小: "2" };

export type RichEditorHandle = {
    /** 取當前內容的標記文本（提交/校驗用） */
    getMarkup: () => string;
    /** 覆蓋內容（開啟對話方塊、清空時用） */
    setMarkup: (markup: string) => void;
    /** 對選中文字套用標記；沒選中返回 false */
    applyTag: (tag: string) => boolean;
    /** 清掉選中文字的顏色/字號/加粗，回到預設；沒選中返回 false */
    clearFormat: () => boolean;
    /** 在游標處插入貼紙 */
    insertSticker: (name: string) => void;
    focus: () => void;
};

// ── 標記 → HTML（編輯器初始內容） ──

function escapeHtml(text: string): string {
    return text.replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));
}

function openTagHtml(tag: string): string | null {
    if (RICH_COLORS[tag]) return `<span style="color: ${RICH_COLORS[tag]};">`;
    if (tag === "粗") return `<span style="font-weight: bold;">`;
    if (CSS_BY_SIZE_TAG[tag]) return `<span style="font-size: ${CSS_BY_SIZE_TAG[tag]};">`;
    return null;
}

const TOKEN_RE = /\[(\/?)([^[\]/\s]{1,6})\]/g;

export function markupToHtml(markup: string): string {
    let html = "";
    const stack: string[] = [];
    let cursor = 0;
    let match: RegExpExecArray | null;
    TOKEN_RE.lastIndex = 0;
    while ((match = TOKEN_RE.exec(markup)) !== null) {
        const [raw, slash, tag] = match;
        html += escapeHtml(markup.slice(cursor, match.index)).replace(/\n/g, "<br>");
        cursor = match.index + raw.length;
        if (!slash && STICKERS[tag]) {
            html += `<img data-sticker="${escapeHtml(tag)}" src="${stickerDataUrl(tag)}" alt="${escapeHtml(tag)}" style="display:inline;height:1.25em;vertical-align:-0.22em;">`;
            continue;
        }
        const open = openTagHtml(tag);
        if (!open) { html += escapeHtml(raw); continue; }   // 未註冊標記原樣顯示
        if (!slash) { stack.push(tag); html += open; }
        else if (stack[stack.length - 1] === tag) { stack.pop(); html += "</span>"; }
        else html += escapeHtml(raw);
    }
    html += escapeHtml(markup.slice(cursor)).replace(/\n/g, "<br>");
    while (stack.length) { stack.pop(); html += "</span>"; }
    return html;
}

// ── HTML → 標記（提交時序列化） ──

function normalizeColor(value: string): string {
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(value);
    if (rgb) {
        return "#" + [rgb[1], rgb[2], rgb[3]]
            .map(n => Number(n).toString(16).padStart(2, "0")).join("");
    }
    const hex = value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
    if (/^#[0-9a-f]{3}$/.test(hex)) return "#" + hex.slice(1).split("").map(c => c + c).join("");
    return "";
}

const COLOR_TAG_BY_HEX: Record<string, string> = Object.fromEntries(
    Object.entries(RICH_COLORS).map(([tag, hex]) => [hex.toLowerCase(), tag]));

/** 元素上生效的標記（同時認識 execCommand 的產物與我們自己寫的樣式） */
function tagsForElement(el: HTMLElement): string[] {
    const tags: string[] = [];
    const weight = el.style.fontWeight;
    if (el.tagName === "B" || el.tagName === "STRONG"
        || weight === "bold" || (weight !== "" && Number(weight) >= 600)) {
        tags.push("粗");
    }
    const colorTag = COLOR_TAG_BY_HEX[normalizeColor(el.style.color || el.getAttribute("color") || "")];
    if (colorTag) tags.push(colorTag);
    const sizeTag = SIZE_TAG_BY_CSS[el.style.fontSize];
    if (sizeTag) tags.push(sizeTag);
    return tags;
}

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "TR"]);

function serialize(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return (node.nodeValue ?? "").replace(/ /g, " ");
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    if (el.tagName === "BR") return "\n";
    const sticker = el.dataset.sticker;
    if (sticker) return STICKERS[sticker] ? `[${sticker}]` : "";
    let inner = Array.from(el.childNodes).map(serialize).join("");
    for (const tag of tagsForElement(el).reverse()) inner = `[${tag}]${inner}[/${tag}]`;
    // 瀏覽器在回車時會造 <div> 塊，等價於換行
    return BLOCK_TAGS.has(el.tagName) ? `\n${inner}` : inner;
}

export function htmlToMarkup(root: HTMLElement): string {
    const text = Array.from(root.childNodes).map(serialize).join("");
    return text.replace(/^\n/, "");
}

// ── 選區操作 ──

/** 把 execCommand 產出的 x-large/small 換成 em，編輯器所見與詳情頁一致 */
function normalizeSizes(root: HTMLElement): void {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("[style*='font-size']"))) {
        const tag = SIZE_TAG_BY_CSS[el.style.fontSize];
        if (tag) el.style.fontSize = CSS_BY_SIZE_TAG[tag];
    }
}

/** DOM 位置 → 純文本偏移（貼紙 <img> 不計長度，與 clearMarkupRange 口徑一致） */
function textOffsetOf(root: HTMLElement, container: Node, offset: number): number {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let total = 0;
    let node: Node | null;
    while ((node = walker.nextNode())) {
        if (node === container) return total + offset;
        total += (node.nodeValue ?? "").length;
    }
    // 選區端點落在元素上（比如貼紙前後）：數它前面的文本
    const range = document.createRange();
    range.selectNodeContents(root);
    range.setEnd(container, offset);
    return range.toString().length;
}

/** 純文本偏移 → 選中這一段 */
function selectTextRange(root: HTMLElement, from: number, to: number): void {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let startNode: Node | null = null, startOffset = 0, endNode: Node | null = null, endOffset = 0;
    let node: Node | null;
    while ((node = walker.nextNode())) {
        const len = (node.nodeValue ?? "").length;
        if (!startNode && seen + len >= from) { startNode = node; startOffset = from - seen; }
        if (!endNode && seen + len >= to) { endNode = node; endOffset = to - seen; }
        seen += len;
    }
    if (!startNode || !endNode) return;
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    const selection = typeof window === "undefined" ? null : window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

function selectionInside(root: HTMLElement): Range | null {
    const selection = typeof window === "undefined" ? null : window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    return root.contains(range.commonAncestorContainer) ? range : null;
}

/** 一個"字元單位"：普通字元，或一枚貼紙（貼紙是原子，不可再拆） */
type MarkupUnit = { text: string; tags: string[] };

/** 標記串 → 逐單位展開（每個單位記著它身上蓋著哪些標記） */
function explodeMarkup(markup: string): MarkupUnit[] {
    const units: MarkupUnit[] = [];
    const stack: string[] = [];
    let cursor = 0;
    let match: RegExpExecArray | null;
    TOKEN_RE.lastIndex = 0;
    const pushText = (text: string) => {
        for (const ch of text) units.push({ text: ch, tags: [...stack] });
    };
    while ((match = TOKEN_RE.exec(markup)) !== null) {
        const [raw, slash, tag] = match;
        pushText(markup.slice(cursor, match.index));
        cursor = match.index + raw.length;
        if (STICKERS[tag] && !slash) {
            units.push({ text: raw, tags: [...stack] });   // 貼紙整體算一個單位
        } else if (slash) {
            const at = stack.lastIndexOf(tag);
            if (at !== -1) stack.splice(at, 1);
        } else if (openTagHtml(tag)) {
            stack.push(tag);
        } else {
            pushText(raw);   // 不認識的標記按普通文書處理，與渲染側一致
        }
    }
    pushText(markup.slice(cursor));
    return units;
}

/** 逐單位 → 標記串（相鄰同標記的合併成一段） */
function assembleMarkup(units: MarkupUnit[]): string {
    let out = "";
    let open: string[] = [];
    for (const unit of units) {
        // 先關掉不再需要的（從最內層往外關）
        let keep = 0;
        while (keep < open.length && keep < unit.tags.length && open[keep] === unit.tags[keep]) keep++;
        for (let i = open.length - 1; i >= keep; i--) out += `[/${open[i]}]`;
        for (let i = keep; i < unit.tags.length; i++) out += `[${unit.tags[i]}]`;
        open = [...unit.tags];
        out += unit.text;
    }
    for (let i = open.length - 1; i >= 0; i--) out += `[/${open[i]}]`;
    return out;
}

/** 單位序列裡，一枚貼紙只佔 1 個"字元位"——與 DOM 裡的文本偏移對不上，所以單獨算 */
function unitTextLength(unit: MarkupUnit): number {
    return STICKERS[unit.text.replace(/[[\]]/g, "")] ? 0 : unit.text.length;
}

/**
 * 把標記串裡 [from, to) 這段純文本上的格式（顏色/字號/加粗）清掉，兩側不動。
 * from/to 是"純文本偏移"，貼紙不計入長度（與 DOM 裡的文本節點偏移口徑一致）。
 *
 * 為什麼不在 DOM 上做：
 *  · document.execCommand("removeFormat") 實測（Chromium）在被清的那段含內聯貼紙
 *    <img> 時會清錯位置——選中"甲"卻把後面的"乙"清了；各瀏覽器實現本就不一致，
 *    iOS Safari 只會更不可控。
 *  · 自己用 Range 抽取再放回也不行：抽完插入點仍然留在原來的顏色 span 內部，
 *    放回去等於沒清，要正確就得手寫"在選區邊界劈開各層祖先"，同樣容易踩瀏覽器差異。
 *  · 也不能靠"再套一個黑色/正常字號的標記"還原：那只是在外層 [紅] 裡再套一層，
 *    序列化時內層認不出被丟掉，文字仍在 [紅] 裡。
 * 在標記串上做，結果只由這幾十行程式碼決定，瀏覽器怎麼想都一樣。
 */
export function clearMarkupRange(markup: string, from: number, to: number): string {
    if (to <= from) return markup;
    const units = explodeMarkup(markup);
    let offset = 0;
    for (const unit of units) {
        const len = unitTextLength(unit);
        // 貼紙不佔文本長度，判定要嚴格"夾在選區內部"：端點上的貼紙（比如選中
        // 貼紙右邊那個字）不該被牽連——字號標記是會改變貼紙大小的，清錯看得見。
        // 代價是"只選中一枚貼紙"清不掉它的格式：那種選區算出來 from === to，
        // 上游會直接判定為空選區。貼紙本來也只有字號看得出差別，可以接受。
        const inside = len === 0
            ? offset > from && offset < to
            : offset >= from && offset < to;
        if (inside) unit.tags = [];
        offset += len;
    }
    return assembleMarkup(units);
}

export const RichEditor = forwardRef<RichEditorHandle, {
    className?: string;
    placeholder?: string;
    singleLine?: boolean;
    ariaLabel?: string;
    /** 內容變化時回傳標記（供外部做校驗/提交，不回寫 DOM） */
    onChange?: (markup: string) => void;
}>(function RichEditor({ className, placeholder, singleLine, ariaLabel, onChange }, ref) {
    const rootRef = useRef<HTMLDivElement | null>(null);
    const composingRef = useRef(false);

    const emit = useCallback(() => {
        const root = rootRef.current;
        if (!root || composingRef.current) return;
        const markup = htmlToMarkup(root);
        // 空態標記給 CSS 用：瀏覽器會在"空"的編輯區留一個 <br>，:empty 靠不住
        root.toggleAttribute("data-empty", markup.trim() === "");
        onChange?.(markup);
    }, [onChange]);

    // 掛載時同步一次，保證外部狀態與（空的）編輯器一致
    useEffect(() => { emit(); }, [emit]);

    useImperativeHandle(ref, () => ({
        getMarkup: () => (rootRef.current ? htmlToMarkup(rootRef.current) : ""),
        setMarkup: (markup: string) => {
            if (rootRef.current) rootRef.current.innerHTML = markupToHtml(markup);
            emit();
        },
        focus: () => rootRef.current?.focus(),
        applyTag: (tag: string) => {
            const root = rootRef.current;
            if (!root) return false;
            const range = selectionInside(root);
            if (!range || range.collapsed) return false;
            root.focus();
            try { document.execCommand("styleWithCSS", false, "true"); } catch { /* 老瀏覽器忽略 */ }
            if (tag === "粗") {
                document.execCommand("bold");
            } else if (RICH_COLORS[tag]) {
                document.execCommand("foreColor", false, RICH_COLORS[tag]);
            } else if (EXEC_SIZE_LEVEL[tag]) {
                document.execCommand("fontSize", false, EXEC_SIZE_LEVEL[tag]);
                normalizeSizes(root);
            } else {
                return false;
            }
            emit();
            return true;
        },
        // 恢復預設沒法靠"再套一個標記"實現：給選區套黑色或正常字號只會在原來的
        // 顏色 span 裡再套一層，序列化時內層認不出標記被丟掉，文字仍留在外層
        // [紅] 裡。
        //
        // 也不能用 document.execCommand("removeFormat")：實測（Chromium）當被清的
        // 那段裡含有內聯貼紙 <img> 時，它會清錯位置——選中"甲"卻把後面的"乙"清了。
        // execCommand 的實現本來各家就不一致，iOS Safari 只會更不可控。
        //
        // 所以自己做：把選區抽出來，遞迴剝掉格式元素（保留文字、貼紙、換行），
        // 再放回原處。Range 抽取時會自動把跨邊界的 span 切開，正是我們要的。
        clearFormat: () => {
            const root = rootRef.current;
            if (!root) return false;
            const range = selectionInside(root);
            if (!range || range.collapsed) return false;
            const from = textOffsetOf(root, range.startContainer, range.startOffset);
            const to = textOffsetOf(root, range.endContainer, range.endOffset);
            if (to <= from) return false;
            root.innerHTML = markupToHtml(clearMarkupRange(htmlToMarkup(root), from, to));
            root.focus();
            selectTextRange(root, from, to);   // 選區留在原處，方便接著改
            emit();
            return true;
        },
        insertSticker: (name: string) => {
            const root = rootRef.current;
            if (!root || !STICKERS[name]) return;
            const img = document.createElement("img");
            img.dataset.sticker = name;
            img.src = stickerDataUrl(name);
            img.alt = name;
            // 全域性樣式裡 img 是 block，貼紙必須顯式改回 inline 才能跟文字同行
            img.style.display = "inline";
            img.style.height = "1.25em";
            img.style.verticalAlign = "-0.22em";

            root.focus();
            const range = selectionInside(root);
            if (range) {
                range.deleteContents();
                range.insertNode(img);
                range.setStartAfter(img);
                range.collapse(true);
                const selection = window.getSelection();
                selection?.removeAllRanges();
                selection?.addRange(range);
            } else {
                root.appendChild(img);
            }
            emit();
        },
    }), [emit, onChange]);

    return (
        <div
            ref={rootRef}
            className={className}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-label={ariaLabel}
            data-placeholder={placeholder}
            onInput={emit}
            onCompositionStart={() => { composingRef.current = true; }}
            onCompositionEnd={() => { composingRef.current = false; emit(); }}
            onBlur={emit}
            onKeyDown={e => { if (singleLine && e.key === "Enter") e.preventDefault(); }}
            onPaste={e => {
                // 只收純文本，外部富文本/HTML 一律不進編輯器
                e.preventDefault();
                const text = e.clipboardData.getData("text/plain");
                document.execCommand("insertText", false, singleLine ? text.replace(/\s*\n\s*/g, " ") : text);
            }}
        />
    );
});
