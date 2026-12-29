// lib/mixology/prose.ts
// 獨家特調 · 正文語義協議：App 自有解析器，創作者零正則。
//
// 五種標記（由官方杯型引導 AI 書寫，裝飾 CSS 只管上色）：
//   「對白」   → dialogue    *心聲*   → thought（整句斜體）
//   【場景】   → scene（獨佔一行，渲染成 — 場景 — 的過場行）
//   ~強調~    → accent      其餘     → narration（普通敘述）
// 狀態列塊 [狀態列]...[/狀態列] 在解析正文前剝離，交給沙盒 iframe 渲染。
// 另外兩種"塊"：獨立成段、從 < 開頭的 HTML 片段，以及 ``` 圍起來的程式碼塊——
// HTML（含 ```html）交給沙盒框就地渲染，其他程式碼按等寬塊顯示；塊內不做標記解析。

import { dropEmptyFences, unwrapModelFence } from "../model-wrap";
import type { MixFilterRule } from "./types";

export type MixProseSegmentType = "dialogue" | "thought" | "accent" | "narration";

/**
 * 按濾網規則清洗正文。只在拆完狀態列/小劇場塊之後呼叫（規則碰不到塊資料）：
 * - mode="context"：回覆入庫前清洗一次（引擎呼叫）
 * - mode="display"：渲染前清洗（介面呼叫，不改儲存）
 * 單條正則編譯失敗就跳過那條，絕不因為規則寫錯攔住整輪。
 */
export function applyMixFilterRules(
    text: string,
    rules: MixFilterRule[] | undefined,
    mode: MixFilterRule["mode"],
): string {
    if (!text || !rules?.length) return text;
    let out = text;
    for (const rule of rules) {
        if (rule.mode !== mode || !rule.find) continue;
        try {
            out = out.replace(new RegExp(rule.find, "g"), rule.replace ?? "");
        } catch {
            // 正則寫錯：這條作廢，其餘照跑
        }
    }
    return out;
}

/** 對白/心聲內部的強調子段：~強調~ 可以嵌在「」與 *…* 裡面 */
export type MixProseInner = {
    type: "plain" | "accent";
    text: string;
};

export type MixProseSegment = {
    type: MixProseSegmentType;
    /** 原文（對白含「」引號本體），無巢狀時直接整段渲染 */
    text: string;
    /** 對白/心聲裡嵌了 ~強調~ 時的子段序列（不含對白引號）；沒巢狀則預設 */
    inner?: MixProseInner[];
};

export type MixProseParagraph =
    | { type: "scene"; text: string }
    | { type: "text"; segments: MixProseSegment[] }
    /** HTML 片段（模型直接寫的標籤，或 ```html 程式碼塊）：沙盒框就地渲染 */
    | { type: "html"; html: string }
    /** 其他程式碼塊：等寬顯示，lang 是 ``` 後面寫的語言名（可空） */
    | { type: "code"; lang: string; code: string };

export type MixProseParseOptions = {
    /** 流式過程中：沒閉合的 HTML/程式碼塊先按原文顯示，閉合了再渲染，免得半截 HTML 閃來閃去 */
    streaming?: boolean;
};

// 相容舊標籤（[小票]/[尾調]）、全形括號與標籤內空格——模型輸出沒那麼規矩。
// 開標籤可帶塊名（[狀態列:心情卡]，冒號認全半形與間隔號）——一輪多塊時靠名字對號入座。
type TagFamily = { open: RegExp; close: RegExp; openLine: RegExp };

const TAG_NAME = "(?:[:：·・]\\s*([^\\]】]*?))?";

function makeFamily(names: string): TagFamily {
    return {
        open: new RegExp(`[\\[【]\\s*(?:${names})\\s*${TAG_NAME}\\s*[\\]】]`, "g"),
        close: new RegExp(`[\\[【]\\s*\\/\\s*(?:${names})\\s*[\\]】]`, "g"),
        // 截斷兜底只認"行首"的開標籤，避免誤傷正文裡順嘴提到的標籤字樣
        openLine: new RegExp(`(?:^|\\n)\\s*[\\[【]\\s*(?:${names})\\s*${TAG_NAME}\\s*[\\]】]`, "g"),
    };
}

const TICKET_TAGS = makeFamily("狀態列|狀態欄|状态栏|状态列|小票");
const ENCORE_TAGS = makeFamily("小劇場|小剧场|尾調|尾调");

function lastMatch(re: RegExp, text: string): RegExpExecArray | null {
    re.lastIndex = 0;
    let last: RegExpExecArray | null = null;
    for (let m = re.exec(text); m; m = re.exec(text)) last = m;
    return last;
}

/** 剝出來的一塊：name 來自開標籤裡的塊名（[狀態列:心情卡]），舊格式沒有 */
export type MixExtractedBlock = {
    name?: string;
    raw: string;
};

/** 配對策略「最後閉合 + 它前面最近的開標籤」，正文提及標籤字樣不會吞正文；塊按原文順序返回 */
function pullFamily(text: string, tags: TagFamily): { text: string; blocks: MixExtractedBlock[] } {
    const blocks: MixExtractedBlock[] = [];
    for (;;) {
        const close = lastMatch(tags.close, text);
        if (!close) break;
        const open = lastMatch(tags.open, text.slice(0, close.index));
        if (!open) break;
        const inner = text.slice(open.index + open[0].length, close.index).trim();
        if (inner) {
            const name = open[1]?.trim();
            // 從後往前剝，往隊首塞才是原文順序
            blocks.unshift(name ? { name, raw: inner } : { raw: inner });
        }
        text = (text.slice(0, open.index) + text.slice(close.index + close[0].length)).trim();
    }
    return { text, blocks };
}

/**
 * 流式過程中顯示的內容：原文一字不扣，照流。
 * 狀態列/小劇場塊、機括的標記行（〔選項〕〔記〕這類）全都原樣流出來——
 * 模型寫到哪使用者看到哪，任何扣留都會讓畫面在那幾秒定格、看起來像卡死
 * （機括標記行通常是回覆最後一行，扣末尾行等於把整段收尾都藏了）。
 * 落庫那一刻塊換成正式殼渲染、標記行被鉤子摘走變成面板內容，
 * 短暫的"變身"就是流式與成品之間該有的交接，不必藏。
 */
export function mixStreamText(partial: string): string {
    return String(partial ?? "");
}

/** 沒收尾的狀態列在哪裡結束（正文從哪裡開始）；看不出來回 -1，照舊整段收 */
function ticketBodyEnd(rest: string): number {
    let end = -1;
    let at = 0;
    for (const part of rest.split(/(\n[ \t]*\n+)/)) {
        const lines = part.split("\n").filter((line) => line.trim());
        // <state> 這種只有標籤的行不算數，不然包了標籤的狀態列會把正文一起收走
        const fields = lines.filter((line) => !/^\s*<[^>]*>\s*$/.test(line));
        const isFields = fields.length > 0 && fields.filter((line) => /^\s*(?:[-•·#]|\*(?=\s)|[^\s：:=，。！？「」]{1,12}\s*[：:=|｜])/.test(line)).length * 2 >= fields.length;
        if (isFields) end = at + part.length;
        at += part.length;
    }
    return end >= 0 && rest.slice(end).trim() ? end : -1;
}

/** 整份回覆多包一層 ``` 就拆掉；裡面是 HTML 的照舊當卡片渲染 */
function unwrapMixReply(raw: string): string {
    const inner = unwrapModelFence(raw);
    return inner !== raw && /^\s*</.test(inner) ? raw : inner;
}

export function extractMixBlocks(rawInput: string): {
    text: string;
    /** 第一塊（多數對局仍是單塊，也是舊呼叫方要的那份） */
    ticketRaw?: string;
    encoreRaw?: string;
    /** 全部塊，按原文順序；一輪多個狀態列/小劇場時靠它對號入座 */
    tickets: MixExtractedBlock[];
    encores: MixExtractedBlock[];
} {
    const afterEncore = pullFamily(unwrapMixReply(rawInput), ENCORE_TAGS);
    const afterTicket = pullFamily(afterEncore.text, TICKET_TAGS);
    let text = afterTicket.text;
    const tickets = afterTicket.blocks;
    const encores = afterEncore.blocks;
    {
        // 漏寫閉合（生成截斷/流式半途）的兜底：還殘留在正文裡的行首開標籤，
        // 其後的一切算進這一塊。多塊並行時前面幾塊已閉合剝走，這裡兜的是最後那半塊。
        const tOpen = lastMatch(TICKET_TAGS.openLine, text);
        const eOpen = lastMatch(ENCORE_TAGS.openLine, text);
        const pick = tOpen && eOpen ? (tOpen.index > eOpen.index ? "t" : "e") : tOpen ? "t" : eOpen ? "e" : null;
        if (pick) {
            const m = (pick === "t" ? tOpen : eOpen) as RegExpExecArray;
            const before = text.slice(0, m.index).trim();
            // 狀態列規定寫在最開頭：漏了收尾又整段收走的話，正文會一個字都不剩。
            // 這時只收到最後一行「欄位：內容」後面的空行為止，其餘是正文
            const cutAt = pick === "t" && !before ? ticketBodyEnd(text.slice(m.index + m[0].length)) : -1;
            const bodyStart = cutAt < 0 ? text.length : m.index + m[0].length + cutAt;
            const inner = text.slice(m.index + m[0].length, bodyStart).trim();
            if (inner) {
                const name = m[1]?.trim();
                const block = name ? { name, raw: inner } : { raw: inner };
                if (pick === "t") tickets.push(block);
                else encores.push(block);
                text = [before, text.slice(bodyStart).trim()].filter(Boolean).join("\n\n");
            }
        }
    }
    // 每塊各包一層 ``` 的，塊取走後剩空圍欄
    if (tickets.length || encores.length) text = dropEmptyFences(text);
    return { text, ticketRaw: tickets[0]?.raw, encoreRaw: encores[0]?.raw, tickets, encores };
}

/** 相容舊呼叫：只關心狀態列 */
export function extractMixTicket(raw: string): { text: string; ticketRaw?: string } {
    const result = extractMixBlocks(raw);
    return { text: result.text, ticketRaw: result.ticketRaw };
}

// 強調認全半形波浪號（模型兩種都寫）；對白同理相容雙引號——模型在長篇裡經常
// 滑回 “” / ""，認下來照樣當對白渲染。只認這一層：儲存一個字不改，正文永遠是
// 模型寫的原樣，回傳給模型的歷史也照舊。只吃單行、非空、不過長的一段，
// 免得把跨段落的引號併成一大坨。
// 對白/心聲先整段匹配，強調再進去巢狀解析
const INLINE_RE = /「([^」]*)」|[“"]([^”"\n]{1,200})[”"]|\*([^*\n]+)\*|[~～]([^~～\n]+)[~～]/g;
const ACCENT_RE = /[~～]([^~～\n]+)[~～]/g;

/** 把一段文字按 ~強調~ 拆成子段；沒有強調返回 undefined（走整段渲染的舊路） */
function parseAccentRuns(text: string): MixProseInner[] | undefined {
    ACCENT_RE.lastIndex = 0;
    if (!ACCENT_RE.test(text)) return undefined;
    const runs: MixProseInner[] = [];
    let cursor = 0;
    ACCENT_RE.lastIndex = 0;
    for (let match = ACCENT_RE.exec(text); match; match = ACCENT_RE.exec(text)) {
        if (match.index > cursor) runs.push({ type: "plain", text: text.slice(cursor, match.index) });
        runs.push({ type: "accent", text: match[1] });
        cursor = match.index + match[0].length;
    }
    if (cursor < text.length) runs.push({ type: "plain", text: text.slice(cursor) });
    return runs;
}

function parseInline(line: string): MixProseSegment[] {
    const segments: MixProseSegment[] = [];
    let cursor = 0;
    INLINE_RE.lastIndex = 0;
    for (let match = INLINE_RE.exec(line); match; match = INLINE_RE.exec(line)) {
        if (match.index > cursor) {
            segments.push({ type: "narration", text: line.slice(cursor, match.index) });
        }
        // 「」與雙引號都是對白，一律按「」渲染，看不出模型當時掉沒掉格式
        const said = match[1] ?? match[2];
        if (said !== undefined) segments.push({ type: "dialogue", text: `「${said}」`, inner: parseAccentRuns(said) });
        else if (match[3] !== undefined) segments.push({ type: "thought", text: match[3], inner: parseAccentRuns(match[3]) });
        else segments.push({ type: "accent", text: match[4] });
        cursor = match.index + match[0].length;
    }
    if (cursor < line.length) {
        segments.push({ type: "narration", text: line.slice(cursor) });
    }
    return segments;
}

// ── HTML / 程式碼塊 ─────────────────────────────────────
// 只認"行首就是標籤"的行作為 HTML 塊的開頭：敘述裡偶爾夾一個 <b> 不算。
// 用開/閉標籤配平來找塊尾（自閉合與 void 元素不計深度），配平到 0 的那一行結束。
const HTML_BLOCK_START_RE = /^<([a-zA-Z][\w-]*)(?:\s[^<>]*)?\/?>/;
const HTML_TAG_RE = /<(\/?)([a-zA-Z][\w-]*)[^<>]*?(\/?)>/g;
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const HTML_LANGS = new Set(["html", "htm", "xml", "svg"]);

/** 這一行讓標籤深度變化了多少 */
function tagDepthDelta(line: string): number {
    let delta = 0;
    HTML_TAG_RE.lastIndex = 0;
    for (let m = HTML_TAG_RE.exec(line); m; m = HTML_TAG_RE.exec(line)) {
        const name = m[2].toLowerCase();
        if (VOID_TAGS.has(name) || m[3] === "/") continue;
        delta += m[1] === "/" ? -1 : 1;
    }
    return delta;
}

type OpenBlock =
    | { kind: "code"; lang: string; lines: string[] }
    | { kind: "html"; lines: string[]; depth: number };

function pushTextLine(paragraphs: MixProseParagraph[], rawLine: string): void {
    const line = rawLine.trim();
    if (!line) return;
    const scene = line.match(/^【(.+)】$/);
    if (scene) {
        paragraphs.push({ type: "scene", text: scene[1].trim() });
        return;
    }
    // 模型常把強調寫成 **粗體**：當成強調，不留星號；包住整句對白的只去掉星號
    const segments = parseInline(line.replace(/\*\*([^*\n]+)\*\*/g, (_, inner: string) => (/[「“"~～]/.test(inner) ? inner : `~${inner}~`)));
    if (segments.length) paragraphs.push({ type: "text", segments });
}

function closeBlock(paragraphs: MixProseParagraph[], block: OpenBlock): void {
    const body = block.lines.join("\n").trim();
    if (!body) return;
    if (block.kind === "html" || HTML_LANGS.has(block.lang)) paragraphs.push({ type: "html", html: body });
    else paragraphs.push({ type: "code", lang: block.lang, code: body });
}

/**
 * 把 AI 正文解析成段落序列。
 * 段落按行切分；整行被【】包裹的行視為場景過場，行首是標籤的 HTML 片段與 ``` 程式碼塊
 * 整塊成段（塊內不做標記解析），其餘走內聯解析。
 */
export function parseMixProse(text: string, options: MixProseParseOptions = {}): MixProseParagraph[] {
    const paragraphs: MixProseParagraph[] = [];
    let block: OpenBlock | null = null;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (block?.kind === "code") {
            if (/^```/.test(line)) { closeBlock(paragraphs, block); block = null; }
            else block.lines.push(rawLine);
            continue;
        }
        if (block?.kind === "html") {
            block.lines.push(rawLine);
            block.depth += tagDepthDelta(rawLine);
            if (block.depth <= 0) { closeBlock(paragraphs, block); block = null; }
            continue;
        }
        if (!line) continue;
        const fence = line.match(/^```\s*([\w+-]*)\s*$/);
        if (fence) {
            block = { kind: "code", lang: fence[1].toLowerCase(), lines: [] };
            continue;
        }
        if (HTML_BLOCK_START_RE.test(line)) {
            const depth = tagDepthDelta(rawLine);
            if (depth <= 0) paragraphs.push({ type: "html", html: line });
            else block = { kind: "html", lines: [rawLine], depth };
            continue;
        }
        pushTextLine(paragraphs, rawLine);
    }
    if (block) {
        // 沒閉合：流式中先按原文一行行顯示；成品裡模型忘了閉合也照渲染，瀏覽器兜得住
        if (options.streaming) for (const l of block.lines) pushTextLine(paragraphs, l);
        else closeBlock(paragraphs, block);
    }
    return paragraphs;
}
