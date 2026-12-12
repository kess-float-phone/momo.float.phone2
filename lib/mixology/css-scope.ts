// lib/mixology/css-scope.ts
// 獨家特調 · 裝飾 CSS 的作用域封裝。
//
// 裝飾是可以互相分享的材料，但它的內容是 CSS，注入進頁面就是全域性生效的——
// 一句 body { display: none } 就能把整個應用弄白。小票和尾調跑在沙盒 iframe 裡
// 沒這個問題，裝飾是唯一一類直接進主文件的可分享程式碼，必須先關進籠子。
//
// 做法：把每條規則的選擇器前面掛上對局畫面的作用域選擇器，讓裝飾最多隻能改到
// 對局畫面裡的東西。creator 常寫的 body / html / :root 會被改寫成作用域根本身，
// 因為他們的本意就是"這一整屏"。
//
// 這裡是手寫的掃描器而不是正則：CSS 裡有註釋、字串、巢狀花括號和成組的
// at-rule，正則處理不乾淨，而處理不乾淨的後果是別人的裝飾被改壞或越獄。

/** 對局畫面根節點上的作用域類名 */
export const MIX_GARNISH_SCOPE = ".mix-garnish-scope";

/** 整份 CSS 的體積上限：超出的部分直接截掉，避免超大裝飾拖垮渲染 */
const MAX_CSS_LENGTH = 200_000;

/** 會被整條丟掉的 at-rule：拉取外部樣式表，既有隱私問題也有可用性問題 */
const DROPPED_AT_RULES = new Set(["import", "charset", "namespace"]);

/** 內部不含選擇器的 at-rule：整塊原樣保留，不要去改裡面的 0% / from / to */
const OPAQUE_AT_RULES = new Set(["keyframes", "font-face", "counter-style", "property", "page", "font-feature-values"]);

/** 內部還是普通規則的成組 at-rule：保留 prelude，遞迴處理內部 */
const NESTED_AT_RULES = new Set(["media", "supports", "layer", "container", "scope", "document"]);

/** 寫這些就是想說「這一整屏」，改寫成作用域根本身 */
const ROOT_SELECTORS = new Set([":root", "html", "body", "*", ":scope", "html body"]);

type Cursor = { text: string; pos: number };

function skipWhitespaceAndComments(cur: Cursor): void {
    for (;;) {
        while (cur.pos < cur.text.length && /\s/.test(cur.text[cur.pos])) cur.pos += 1;
        if (cur.text.startsWith("/*", cur.pos)) {
            const end = cur.text.indexOf("*/", cur.pos + 2);
            cur.pos = end < 0 ? cur.text.length : end + 2;
            continue;
        }
        return;
    }
}

/** 從當前位置讀到本層的 { 或 ; 為止（跳過字串與註釋），返回讀到的文本與終止符 */
function readPrelude(cur: Cursor): { text: string; terminator: "{" | ";" | "" } {
    const start = cur.pos;
    let depth = 0;
    while (cur.pos < cur.text.length) {
        const ch = cur.text[cur.pos];
        if (ch === "/" && cur.text.startsWith("/*", cur.pos)) {
            const end = cur.text.indexOf("*/", cur.pos + 2);
            cur.pos = end < 0 ? cur.text.length : end + 2;
            continue;
        }
        if (ch === '"' || ch === "'") {
            cur.pos = skipString(cur.text, cur.pos);
            continue;
        }
        if (ch === "(" || ch === "[") depth += 1;
        else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
        else if (depth === 0 && (ch === "{" || ch === ";")) {
            const text = cur.text.slice(start, cur.pos);
            cur.pos += 1;
            return { text, terminator: ch };
        }
        cur.pos += 1;
    }
    return { text: cur.text.slice(start, cur.pos), terminator: "" };
}

function skipString(text: string, pos: number): number {
    const quote = text[pos];
    let i = pos + 1;
    while (i < text.length) {
        if (text[i] === "\\") { i += 2; continue; }
        if (text[i] === quote) return i + 1;
        i += 1;
    }
    return text.length;
}

/** 從 { 之後讀到配對的 } 為止，返回塊內文本（不含兩端花括號） */
function readBlock(cur: Cursor): string {
    const start = cur.pos;
    let depth = 1;
    while (cur.pos < cur.text.length) {
        const ch = cur.text[cur.pos];
        if (ch === "/" && cur.text.startsWith("/*", cur.pos)) {
            const end = cur.text.indexOf("*/", cur.pos + 2);
            cur.pos = end < 0 ? cur.text.length : end + 2;
            continue;
        }
        if (ch === '"' || ch === "'") {
            cur.pos = skipString(cur.text, cur.pos);
            continue;
        }
        if (ch === "{") depth += 1;
        else if (ch === "}") {
            depth -= 1;
            if (depth === 0) {
                const text = cur.text.slice(start, cur.pos);
                cur.pos += 1;
                return text;
            }
        }
        cur.pos += 1;
    }
    return cur.text.slice(start, cur.pos);
}

/** 按頂層逗號切開選擇器列表（括號、方括號、字串裡的逗號不算） */
function splitSelectorList(selector: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selector.length; i += 1) {
        const ch = selector[i];
        if (ch === '"' || ch === "'") { i = skipString(selector, i) - 1; continue; }
        if (ch === "(" || ch === "[") depth += 1;
        else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
        else if (ch === "," && depth === 0) {
            parts.push(selector.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(selector.slice(start));
    return parts.map((part) => part.trim()).filter(Boolean);
}

/** 給一條選擇器掛上作用域 */
function scopeOne(selector: string, scope: string): string[] {
    const trimmed = selector.trim();
    if (!trimmed) return [];
    // 原生巢狀裡的 & 交給瀏覽器按父規則解析，外層已經限定住了
    if (trimmed.startsWith("&")) return [trimmed];
    const normalized = trimmed.replace(/\s+/g, " ");
    if (ROOT_SELECTORS.has(normalized)) return [scope];
    // html xxx / body xxx / :root xxx：字首那一截換成作用域根
    const rootPrefix = /^(?::root|html|body)\s+(.*)$/.exec(normalized);
    if (rootPrefix) return [`${scope} ${rootPrefix[1]}`];
    // 既可能是作用域根的後代，也可能就是根自己（創作者直接寫 .mix-game 之類）。
    // 後一種只在選擇器以類/id/屬性/偽類開頭時才拼得出合法寫法。
    const results = [`${scope} ${trimmed}`];
    if (/^[.#[:]/.test(trimmed)) results.push(`${scope}${trimmed}`);
    return results;
}

function scopeSelectorList(selector: string, scope: string): string {
    const scoped = splitSelectorList(selector).flatMap((part) => scopeOne(part, scope));
    return scoped.join(", ");
}

function transform(css: string, scope: string, depth: number): string {
    // 成組 at-rule 嵌太深多半是構造出來的，不再往下走
    if (depth > 8) return "";
    const cur: Cursor = { text: css, pos: 0 };
    const out: string[] = [];
    for (;;) {
        skipWhitespaceAndComments(cur);
        if (cur.pos >= cur.text.length) break;
        // 多餘的右花括號：跳過，別讓它把後面的內容頂飛
        if (cur.text[cur.pos] === "}") { cur.pos += 1; continue; }
        const { text: prelude, terminator } = readPrelude(cur);
        const head = prelude.trim();
        if (head.startsWith("@")) {
            const name = (/^@([\w-]+)/.exec(head)?.[1] ?? "").toLowerCase();
            if (terminator === "{") {
                const block = readBlock(cur);
                if (DROPPED_AT_RULES.has(name)) continue;
                if (OPAQUE_AT_RULES.has(name)) { out.push(`${head}{${block}}`); continue; }
                if (NESTED_AT_RULES.has(name)) { out.push(`${head}{${transform(block, scope, depth + 1)}}`); continue; }
                // 不認識的成組 at-rule：內部按普通規則處理，不放行未知語義
                out.push(`${head}{${transform(block, scope, depth + 1)}}`);
                continue;
            }
            // 單行 at-rule（@import 之類）：該丟的丟，其餘原樣
            if (!DROPPED_AT_RULES.has(name) && head) out.push(`${head};`);
            continue;
        }
        if (terminator !== "{") continue; // 沒有塊的裸文本，丟掉
        const block = readBlock(cur);
        const scoped = scopeSelectorList(head, scope);
        if (!scoped) continue;
        out.push(`${scoped}{${block}}`);
    }
    return out.join("\n");
}

/**
 * 根節點保命規則：裝飾寫 body { display: none } 時會被收口成作用域根，
 * 結果是把對局畫面連同返回按鈕一起隱藏掉，玩家看到一片空白也退不出去。
 * 這幾條屬性在收口之後再釘回去——比裝飾的選擇器多一層特異性，同為 !important
 * 時也壓得住；其餘屬性（配色、字型、間距）一概不管，創作者照常發揮。
 */
function rootGuard(scope: string): string {
    const props = [
        "display: flex !important",
        "visibility: visible !important",
        "opacity: 1 !important",
        "pointer-events: auto !important",
    ];
    // 標題欄同樣釘住可見性：藏掉它就藏掉了返回按鈕，玩家會被困在對局裡。
    // 只釘"看得見點得到"，配色圓角尺寸隨便改。
    const headerProps = [
        "display: flex !important",
        "visibility: visible !important",
        "opacity: 1 !important",
        "pointer-events: auto !important",
    ];
    return `${scope}${scope}{${props.join(";")}}\n${scope}${scope} .mix-game-header{${headerProps.join(";")}}`;
}

/**
 * 把裝飾 CSS 限制在對局畫面內。
 * 返回可以直接塞進 <style> 的文本；輸入為空或全是被丟棄的規則時返回空串。
 */
export function scopeMixCss(css: string, scope: string = MIX_GARNISH_SCOPE): string {
    const source = (css ?? "").slice(0, MAX_CSS_LENGTH);
    if (!source.trim()) return "";
    let scoped: string;
    try {
        scoped = transform(source, scope, 0);
    } catch {
        // 解析不了就整份丟掉——寧可這件裝飾不生效，也不把沒處理乾淨的 CSS 放進頁面
        return "";
    }
    if (!scoped.trim()) return "";
    return `${scoped}\n${rootGuard(scope)}`;
}
