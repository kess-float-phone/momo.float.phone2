"use client";

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { LanguageIcon } from "@heroicons/react/24/solid";
import { marked } from "marked";
import { translateReasoningText } from "@/lib/reasoning-translate";
import { markStyledTags } from "@/lib/story-styled-mark";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { isBlankStoryTail } from "@/lib/story-tail";

export type StoryVoiceSegment = {
    id: string;
    text: string;
    speaker?: string;
};

/** Standard HTML tags — anything not in this set gets stripped (content kept) */
const STANDARD_TAGS = new Set([
    "a","abbr","address","area","article","aside","audio","b","base","bdi","bdo",
    "blockquote","body","br","button","canvas","caption","cite","code","col",
    "colgroup","data","datalist","dd","del","details","dfn","dialog","div","dl",
    "dt","em","embed","fieldset","figcaption","figure","footer","form","h1","h2",
    "h3","h4","h5","h6","head","header","hgroup","hr","html","i","iframe","img",
    "input","ins","kbd","label","legend","li","link","main","map","mark","menu",
    "meta","meter","nav","noscript","object","ol","optgroup","option","output","p",
    "picture","pre","progress","q","rp","rt","ruby","s","samp","script","search",
    "section","select","slot","small","source","span","strong","style","sub",
    "summary","sup","table","tbody","td","template","textarea","tfoot","th",
    "thead","time","title","tr","track","u","ul","var","video","wbr",
    "svg","path","circle","rect","line","polyline","polygon","text","g","defs",
    "use","clippath","mask","filter","lineargradient","radialgradient","stop",
    "center","font","marquee","strike","tt","big",
]);

// 允許以 story_ 開頭的自定義標籤
function isSafeTag(tag: string) {
    const lower = tag.toLowerCase();
    return STANDARD_TAGS.has(lower) || lower.startsWith("story_");
}

// ── Content splitting: separate ```html blocks from regular content ──

type Segment =
    | { type: "markdown"; content: string }
    | { type: "html-page"; content: string }
    | { type: "fold"; label: string; content: string };

/** 摺疊塊：think/thinking（思維鏈）帶「翻譯」按鈕與 中文/原文/對照 切換；其餘摺疊標籤（summary、自定義等）不帶 */
function StoryFoldBlock({ label, content, scopeClass, children }: {
    label: string;
    content: string;
    scopeClass: string;
    children: ReactNode;
}) {
    const canTranslate = /^(think|thinking)$/i.test(label.trim());
    // 記得是哪一段的翻譯：內容換掉就不算數
    const [translated, setTranslated] = useState<{ of: string; text: string } | null>(null);
    const translation = translated?.of === content ? translated.text : null;
    const [translating, setTranslating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [viewMode, setViewMode] = useState<"both" | "zh" | "orig">("both");
    // 摺疊內容懶掛載：收起狀態下 iframe 寬度為 0，高度橋會測出垃圾值並觸發
    // vh 反饋環高度鎖（表現為展開後一大段空白）。展開後才渲染內容即可避免。
    const [hasOpened, setHasOpened] = useState(false);
    const handleTranslate = async (e: { preventDefault(): void; stopPropagation(): void }) => {
        e.preventDefault();
        e.stopPropagation();
        if (translating) return;
        setTranslating(true);
        setError(null);
        try {
            const result = await translateReasoningText(content);
            if (result.content) { setTranslated({ of: content, text: result.content }); setViewMode("both"); }
            else setError(result.error || "翻譯失敗，請重試");
        } catch {
            setError("翻譯失敗，請重試");
        } finally {
            setTranslating(false);
        }
    };
    const pickMode = (mode: "both" | "zh" | "orig") => (e: { preventDefault(): void; stopPropagation(): void }) => {
        e.preventDefault();
        e.stopPropagation();
        setViewMode(mode);
    };
    return (
        <details
            className="story-fold-block"
            data-fold-tag={label}
            onToggle={(e) => { if (e.currentTarget.open) setHasOpened(true); }}
        >
            <summary>
                {canTranslate ? "思考過程" : label}
                {canTranslate && !translation && (
                    <button
                        type="button"
                        className="story-fold-translate-btn story-fold-translate-icon"
                        onClick={handleTranslate}
                        aria-label={translating ? "翻譯中" : "翻譯"}
                        title={translating ? "翻譯中" : "翻譯"}
                    >
                        {translating
                            ? <Loader2 size={13} className="story-fold-icon-spin" aria-hidden="true" />
                            : <LanguageIcon width={13} height={13} aria-hidden="true" />}
                    </button>
                )}
                {canTranslate && translation && (
                    <span className="story-fold-view-switch">
                        {([["zh", "中文"], ["orig", "原文"], ["both", "對照"]] as const).map(([mode, text]) => (
                            <button
                                key={mode}
                                type="button"
                                className="story-fold-translate-btn"
                                {...(viewMode === mode ? { "data-active": "" } : {})}
                                onClick={pickMode(mode)}
                            >{text}</button>
                        ))}
                    </span>
                )}
            </summary>
            <div className="story-fold-block__content">
                {error && <div className="story-fold-translate-error">{error}</div>}
                {translation && viewMode !== "orig" && (
                    <div className={viewMode === "both" ? "story-fold-translation" : undefined}>
                        <MarkdownSegment content={translation} scopeClass={scopeClass} />
                    </div>
                )}
                {(viewMode !== "zh" || !translation) && hasOpened ? children : null}
            </div>
        </details>
    );
}

/** 截壞的半個表情會讓編碼整段出錯：先拿掉 */
const encodeSpoken = (text: string): string => encodeURIComponent(text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, ""));

function splitContent(text: string): Segment[] {
    if (!text) return [];
    const segments: Segment[] = [];
    const foldRx = /<!--RHR-FOLD:([^>]+)-->\s*([\s\S]*?)\s*<!--\/RHR-FOLD-->/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = foldRx.exec(text)) !== null) {
        segments.push(...splitNonFoldContent(text.slice(lastIndex, match.index)));
        const content = match[2].trim();
        const label = match[1] || "fold";
        const lower = label.toLowerCase();
        // 舊快取：摘要不顯示在正文，空的狀態列／小劇場不顯示
        const hidden = lower === "summary" || ((lower === "story_status" || lower === "story_theater") && isBlankStoryTail(content));
        if (content && !hidden) segments.push({ type: "fold", label, content });
        lastIndex = match.index + match[0].length;
    }
    segments.push(...splitNonFoldContent(text.slice(lastIndex)));
    return segments;
}

function splitNonFoldContent(text: string): Segment[] {
    const whole = text.trim();
    // 帶指令碼的生成頁必須放進可執行指令碼的隔離 iframe；Markdown 路徑會為安全
    // 刪除 script，正是劇情頁 HTML 看起來“不能互動”的原因。
    if (whole && /<script\b/i.test(whole)) {
        return [{ type: "html-page", content: whole }];
    }
    const segments: Segment[] = [];
    const rx = /```html\s*\n([\s\S]*?)```/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = rx.exec(text)) !== null) {
        const before = text.slice(lastIndex, match.index).trim();
        if (before) segments.push({ type: "markdown", content: before });
        const html = match[1].trim();
        if (html) segments.push({ type: "html-page", content: html });
        lastIndex = match.index + match[0].length;
    }
    const remaining = text.slice(lastIndex).trim();
    if (remaining) segments.push({ type: "markdown", content: remaining });
    return segments;
}

// ── Markdown segment: marked + scoped HTML rendering ──

/** Scope CSS selectors inside <style> blocks to prevent leaking */
function scopeStyles(html: string, scopeClass: string): string {
    return html.replace(/<style>([\s\S]*?)<\/style>/gi, (_match, css: string) => {
        // Prefix each CSS rule selector with the scope class
        const scoped = css.replace(
            /([^{}@/][^{}]*)\{/g,
            (ruleMatch: string, selector: string) => {
                const trimmed = selector.trim();
                if (!trimmed || trimmed.startsWith("@") || trimmed.startsWith("from") ||
                    trimmed.startsWith("to") || /^\d+%/.test(trimmed)) {
                    return ruleMatch;
                }
                const prefixed = trimmed.split(",").map(s => {
                    const st = s.trim();
                    if (!st) return st;
                    if (st === ":root") return `.${scopeClass}`;
                    return `.${scopeClass} ${st}`;
                }).join(", ");
                return `${prefixed} {`;
            }
        );
        return `<style>${scoped}</style>`;
    });
}

// Configure marked for chat-style line breaks.
marked.setOptions({
    breaks: true,      // line breaks → <br>
    gfm: true,         // GitHub Flavored Markdown (tables, strikethrough)
});

function escapeHtmlAttribute(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function parseLegacyStoryVoiceMarker(inner: string): { text: string; speaker?: string } {
    const normalized = inner.trim();
    const separator = normalized.match(/^([^：:\n]{1,32})[：:]\s*([\s\S]+)$/);
    if (!separator) return { text: normalized };
    return { speaker: separator[1].trim(), text: separator[2].trim() };
}

function MarkdownSegment({
    content,
    scopeClass,
    voiceIdPrefix,
    playingVoiceSegmentId,
}: {
    content: string;
    scopeClass: string;
    voiceIdPrefix?: string;
    playingVoiceSegmentId?: string | null;
}) {
    const html = useMemo(() => {
        const voicePlaceholders: Array<{ token: string; html: string; raw: string }> = [];
        /** 場景名、標籤屬性裡的引號：照原字，不做成對白 */
        const unquoted = (text: string) => text.replace(/STORYVOICEPLACEHOLDER(\d+)END/g, (_whole, index: string) => voicePlaceholders[Number(index)]?.raw ?? "");
        const semanticPlaceholders: Array<{ token: string; html: string }> = [];
        let voiceIndex = 0;
        const customTagPlaceholders: Array<{ token: string; html: string }> = [];
        // 故事裡傳來的訊息、看到的動態：夾在書裡的紙條。第一行是誰、什麼時候，其餘是內容；只放純文字，不朗讀
        const source = content.includes("<story_slip") ? content.replace(/<story_slip\b[^>]*>([\s\S]*?)<\/story_slip>/gi, (_whole, inner: string) => {
            const lines = inner.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").split("\n").map((line) => line.trim()).filter(Boolean);
            if (!lines.length) return "";
            const [head, ...rest] = lines.length > 1 ? lines : ["", lines[0]];
            const token = `STORYCUSTOMTAGPLACEHOLDER${customTagPlaceholders.length}END`;
            customTagPlaceholders.push({ token, html: `<aside class="story-slip">${head ? `<small>${escapeHtmlAttribute(head)}</small>` : ""}${rest.map((line) => `<p>${escapeHtmlAttribute(line)}</p>`).join("")}</aside>` });
            return `\n\n${token}\n\n`;
        }) : content;
        const voicePrepared = voiceIdPrefix
            ? source.replace(/「([^」\n]+)」|⌈([^⌈⌋]+)⌋/g, (_whole, standardInner: string | undefined, legacyInner: string | undefined) => {
                // “”按劇情格式約定是環境聲（非人聲），不算對白、不配朗讀按鈕
                const parsed = legacyInner == null
                    ? { text: (standardInner ?? "").trim(), speaker: undefined }
                    : parseLegacyStoryVoiceMarker(legacyInner);
                if (!parsed.text) return _whole;
                const id = `${voiceIdPrefix}:${voiceIndex++}`;
                const token = `STORYVOICEPLACEHOLDER${voicePlaceholders.length}END`;
                const speakerAttr = parsed.speaker
                    ? ` data-story-voice-speaker="${escapeHtmlAttribute(encodeSpoken(parsed.speaker))}"`
                    : "";
                // 播放態不參與 HTML 生成（高亮與按鈕狀態由下方 DOM effect 切換）：
                // 朗讀逐句切換時不再重跑整條 markdown/regex 管線，萬字正文也不會卡死
                voicePlaceholders.push({
                    token,
                    raw: _whole,
                    html: `<span class="story-voice-segment story-dialogue" data-story-voice-segment="${escapeHtmlAttribute(id)}" data-story-voice-text="${escapeHtmlAttribute(encodeSpoken(parsed.text))}"${speakerAttr}>「${escapeHtmlAttribute(parsed.text)}」<button type="button" class="story-voice-play" data-story-voice-play="${escapeHtmlAttribute(id)}" aria-label="朗讀這句對白" title="播放"><span aria-hidden="true">▶</span></button></span>`,
                });
                return token;
            })
            // 沒開語音也標出對白：旁白用灰字、對白用正文色（見 story.css .story-dialogue）
            // 裡面帶 Markdown 或 HTML 的不包，照原本的管線處理
            : source.replace(/「([^」\n*_~<>`]+)」/g, (_whole, inner: string) => {
                const token = `STORYVOICEPLACEHOLDER${voicePlaceholders.length}END`;
                voicePlaceholders.push({ token, raw: _whole, html: `<span class="story-dialogue">「${escapeHtmlAttribute(inner)}」</span>` });
                return token;
            });

        const scenePrepared = voicePrepared.replace(/^\s*【([^】\n]{1,80})】\s*$/gm, (_whole, label: string) => {
            const token = `STORYSCENEPLACEHOLDER${semanticPlaceholders.length}END`;
            semanticPlaceholders.push({
                token,
                html: `<div class="story-scene"><span aria-hidden="true">— </span>${escapeHtmlAttribute(unquoted(label).trim())}<span aria-hidden="true"> —</span></div>`,
            });
            return token;
        });

        // 允許直接渲染使用者定義的任意 <story_xxxx> 標籤並支援其內部的 HTML
        // 此處不再強制轉義替換，而是讓它們作為合法的 HTML 標籤保留下來。
        // 為了防止它們在後續被 sanitize 掉，我們需要把它們暫時替換為特殊佔位符，
        // 等 sanitize 完畢後再還原。
        let customTagsPrepared = scenePrepared;
        customTagsPrepared = customTagsPrepared.replace(/<(story_[a-zA-Z0-9_-]+)([^>]*)>([\s\S]*?)<\/\1>/g, (wholeMatch, tagName, attrs, innerHTML) => {
            const token = `STORYCUSTOMTAGPLACEHOLDER${customTagPlaceholders.length}END`;
            // 不轉義 innerHTML，允許使用者在方案裡直接寫 <div class="..."> 等 HTML
            customTagPlaceholders.push({
                token,
                html: `<${tagName}${attrs}>${innerHTML}</${tagName}>`.replace(/<[^<>]*>/g, unquoted),
            });
            return token;
        });

        const semanticPrepared = customTagsPrepared.replace(/(^|[^~])~([^~\n<>{};]{1,60})~(?!~)/g, (_whole, prefix: string, emphasized: string) => {
            const token = `STORYACCENTPLACEHOLDER${semanticPlaceholders.length}END`;
            semanticPlaceholders.push({
                token,
                html: `<span class="story-accent">${escapeHtmlAttribute(emphasized)}</span>`,
            });
            return `${prefix}${token}`;
        });

        // 0. Pre-process:
        const preprocessed = semanticPrepared
            .replace(/<\/?([a-zA-Z][a-zA-Z0-9_-]*)[^>]*>/g, (match, tag) =>  // strip all non-standard HTML tags (keep content)
                isSafeTag(tag) ? match : "")
            .replace(/^[ \t]+/gm, "")                     // strip leading whitespace (prevents marked treating indented HTML as code blocks)
            .replace(/\n{3,}/g, "\n\n")                    // max 2 consecutive newlines
            .replace(/(>)\s*\n\n\s*(<)/g, "$1\n$2");       // remove blank lines between HTML tags

        // 1. Markdown → HTML
        const rawHtml = marked.parse(preprocessed, { async: false }) as string;

        // 2. Strip only <script> tags (security), keep everything else as-is
        //    No DOMPurify — regex-processed HTML is user-configured and trusted
        let clean = rawHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

        // 2.5 單換行(<br>)後的行也做首行縮排：CSS text-indent 只作用於段落首行，
        //     標準的 each-line 關鍵字瀏覽器均未實現，這裡在每個 <br> 後插入
        //     2em 佔位符模擬；摺疊塊/系統訊息內由 CSS 把佔位符寬度歸零
        clean = clean.replace(/<br\s*\/?>/gi, '<br><span class="story-br-indent"></span>');

        // 2.6 對白開頭的段落：上引號往左讓半格，字才跟旁白對齊
        clean = clean.replace(/<p>(?=STORYVOICEPLACEHOLDER)/g, '<p class="story-quote-start">');

        // 3. Scope <style> blocks to prevent CSS leaking
        const scoped = scopeStyles(clean, scopeClass);

        // 4. Clean up whitespace artifacts
        let trimmed = scoped
            .replace(/(<\/div>|<\/details>|<\/table>|<\/p>)\s*(<br\s*\/?>)\s*/gi, "$1")
            .replace(/(<br\s*\/?>){3,}/gi, "<br>")
            .replace(/(<(?:p|div|section|blockquote|li)\b[^>]*>)\s*(?:<br\s*\/?>(?:<span class="story-br-indent"><\/span>)?\s*)+/gi, "$1") // 段首多出來的換行
            .replace(/<p>\s*<\/p>/gi, "")
            .replace(/<p>\s*(<br\s*\/?>)\s*<\/p>/gi, "");

        // 外面的先放回來，包在裡面的對白、強調才換得到；用函式換，字裡的 $ 才不會被改掉
        trimmed = trimmed.replace(/<p>\s*(STORYCUSTOMTAGPLACEHOLDER\d+END)\s*<\/p>/g, "$1");
        for (const placeholder of [...customTagPlaceholders].reverse().concat(semanticPlaceholders, voicePlaceholders)) {
            trimmed = trimmed.replace(placeholder.token, () => placeholder.html);
        }
        trimmed = trimmed.replace(/<em>/g, '<em class="story-thought">');

        return markStyledTags(trimmed);
    }, [content, scopeClass, voiceIdPrefix]);

    // 朗讀高亮：直接改 DOM，播放狀態變化不再重建整段 innerHTML；
    // 長正文連續朗讀時避免反覆重排導致頁面卡死
    const rootRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        root.querySelectorAll<HTMLElement>(".story-voice-segment.is-playing").forEach((element) => {
            element.classList.remove("is-playing");
            const button = element.querySelector<HTMLElement>(".story-voice-play");
            if (button) {
                button.setAttribute("aria-label", "朗讀這句對白");
                button.setAttribute("title", "播放");
                const label = button.querySelector("span");
                if (label) label.textContent = "▶";
            }
        });
        if (!playingVoiceSegmentId) return;
        const selectorId = playingVoiceSegmentId.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const active = root.querySelector<HTMLElement>(`.story-voice-segment[data-story-voice-segment="${selectorId}"]`);
        if (!active) return;
        active.classList.add("is-playing");
        const button = active.querySelector<HTMLElement>(".story-voice-play");
        if (button) {
            button.setAttribute("aria-label", "停止朗讀");
            button.setAttribute("title", "停止");
            const label = button.querySelector("span");
            if (label) label.textContent = "■";
        }
    }, [playingVoiceSegmentId, html]);

    return <div ref={rootRef} className={scopeClass} data-styled="" style={{ whiteSpace: "normal" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

// ── Inline action click delegate ──
// Catches clicks on elements with data-action attribute inside MarkdownSegments
function useActionDelegate(containerRef: React.RefObject<HTMLDivElement | null>, onAction?: (text: string) => void) {
    useEffect(() => {
        if (!onAction) return;
        const el = containerRef.current;
        if (!el) return;
        const handler = (e: MouseEvent) => {
            const target = (e.target as HTMLElement).closest("[data-action]");
            if (target) {
                e.preventDefault();
                e.stopPropagation();
                const action = target.getAttribute("data-action");
                if (action) onAction(action);
            }
        };
        el.addEventListener("click", handler, true);
        return () => el.removeEventListener("click", handler, true);
    }, [containerRef, onAction]);
}

function useStoryVoiceDelegate(
    containerRef: React.RefObject<HTMLDivElement | null>,
    onVoicePlay?: (segment: StoryVoiceSegment) => void,
) {
    useEffect(() => {
        if (!onVoicePlay) return;
        const el = containerRef.current;
        if (!el) return;
        const handler = (event: MouseEvent) => {
            const button = (event.target as HTMLElement).closest<HTMLElement>("[data-story-voice-play]");
            if (!button) return;
            const segment = button.closest<HTMLElement>("[data-story-voice-segment]");
            const id = button.dataset.storyVoicePlay;
            const encodedText = segment?.dataset.storyVoiceText;
            if (!id || !encodedText) return;
            event.preventDefault();
            event.stopPropagation();
            onVoicePlay({
                id,
                text: decodeURIComponent(encodedText),
                speaker: segment?.dataset.storyVoiceSpeaker
                    ? decodeURIComponent(segment.dataset.storyVoiceSpeaker)
                    : undefined,
            });
        };
        el.addEventListener("click", handler, true);
        return () => el.removeEventListener("click", handler, true);
    }, [containerRef, onVoicePlay]);
}

// ── HTML page segment: srcDoc iframe ──

interface HtmlPageProps {
    html: string;
    onOptionSelect?: (text: string) => void;
    htmlPageMode: "auto" | "contained";
    serifIframeFallback?: boolean;
}

function HtmlPageSegment({ html, onOptionSelect, htmlPageMode, serifIframeFallback }: HtmlPageProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(0);
    const contained = htmlPageMode === "contained";
    // 高度反饋環檢測：生成頁裡的 100vh/calc(100vh±x) 元素會隨 iframe 高度一起
    // 變高（vh 以 iframe 視口為基準），測量→加高→再測量會無限增長，頁面被
    // 每幀重排（拉到底時貼底邏輯還會跟著每幀強制滾動）。連續多次等步幅遞增
    // 視為反饋環，鎖住當前高度；內容真正變矮時解鎖。
    const recentHeightsRef = useRef<{ h: number; t: number }[]>([]);
    const feedbackLockRef = useRef<number | null>(null);

    const srcDoc = useMemo(() => {
        // 高度橋接：照搬黑市劇場那套"按構造穩定"的做法——getBoundingClientRect 測真實
        // 內容、能縮回去；MutationObserver + 一堆事件捕捉任何變化(自定義按鈕也行)；
        // body 高=內容高，父層改 iframe 高不反饋到內容 → 測出不變 → 天然不迴圈。
        // iframe 內部永遠不滾（iOS 對 iframe 內部文件滾動的手勢支援不可靠，生成頁裡的
        // fixed/100vh 元素會讓整頁劃不動）；contained 模式改由外層同文檔 div 滾動。
        // height:auto 把生成頁常見的 height:100vh 壓回內容高，保證測量與手勢鏈正確。
        const bridge = `<style>html,body{overflow:hidden!important;height:auto!important;min-height:0!important}</style><script>(function(){function measure(){var b=document.body;if(!b)return 0;if(window.innerWidth<50)return 0;var br=b.getBoundingClientRect();var h=Math.max(br.height,b.scrollHeight||0);for(var i=0;i<b.children.length;i++){var c=b.children[i];var r=c.getBoundingClientRect();if(r.width||r.height)h=Math.max(h,r.bottom-br.top,c.scrollHeight||0)}return Math.ceil(h)}var animCount=0,animUntil=0;function isAnim(){return animCount>0&&Date.now()<animUntil}function animStart(){animCount++;animUntil=Date.now()+2000;schedule()}function animStop(){if(animCount>0)animCount--;schedule()}function send(){var h=measure();if(!h)return;window.parent.postMessage({type:"_rhr",h:h,anim:isAnim()},"*")}function schedule(){requestAnimationFrame(function(){send();requestAnimationFrame(send)})}window.addEventListener("load",schedule);window.addEventListener("resize",schedule);document.addEventListener("click",function(e){var t=e.target&&e.target.closest&&e.target.closest("[data-action]");if(t){var a=t.getAttribute("data-action");if(a){e.preventDefault();e.stopPropagation();window.parent.postMessage({type:"_rhr_opt",text:a},"*")}}window.parent.postMessage({type:"_rhr_act"},"*");schedule()},true);document.addEventListener("toggle",function(){window.parent.postMessage({type:"_rhr_act"},"*");schedule()},true);document.addEventListener("transitionrun",animStart,true);document.addEventListener("transitionend",animStop,true);document.addEventListener("transitioncancel",animStop,true);document.addEventListener("animationstart",animStart,true);document.addEventListener("animationend",animStop,true);document.addEventListener("animationcancel",animStop,true);if(window.MutationObserver)new MutationObserver(schedule).observe(document.documentElement,{attributes:true,childList:true,subtree:true,characterData:true});if(window.ResizeObserver){var ro=new ResizeObserver(schedule);ro.observe(document.documentElement);if(document.body)ro.observe(document.body)}setTimeout(send,80);setTimeout(send,500);setTimeout(send,1600)})();<\/script>`;
        // 預設字型兜底：iframe 是獨立文件，繼承不到劇情頁的宋體（--story-font），
        // UA 預設是無襯線（iOS 蘋方）。把宋體預設值注入到文件最前面——生成頁
        // 自己宣告的 font-family 在後面，仍會覆蓋這裡，只兜底不強制。
        const fontFallback = `<style>@font-face{font-family:"Noto Serif SC";src:url("/fonts/interview/noto-serif-sc.woff2") format("woff2");font-weight:300 900;font-display:swap}body{font-family:"Noto Serif SC","Source Han Serif SC","Songti SC","STSong",Georgia,serif}</style>`;
        let h = html;
        // Convert basic markdown inside hidden data divs
        h = h.replace(
            /(<div[^>]*style="[^"]*display:\s*none[^"]*"[^>]*>)([\s\S]*?)(<\/div>)/gi,
            (_m, open, content, close) => open + content
                .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
                .replace(/\*(.+?)\*/g, "<em>$1</em>")
            + close
        );
        // Patch template JS: .textContent → .innerHTML so <strong>/<em> tags are preserved
        h = h.replace(/\.textContent\.trim\(\)/g, ".innerHTML.trim()");
        // 字型兜底放到文件最前，保證生成頁自己的樣式能覆蓋它（僅劇情模式啟用）
        if (serifIframeFallback) h = fontFallback + h;
        if (h.includes("</body>")) h = h.replace("</body>", bridge + "</body>");
        else h = h + bridge;
        return h;
    }, [html, contained, serifIframeFallback]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            // 使用者在生成頁裡點了一下：手風琴展開、摺疊這類高度暴漲是人主動觸發的，
            // 不可能是 vh 自激（那個跟互動無關）。清掉鎖與取樣視窗，讓隨後的增高照常生效。
            if (e.data.type === "_rhr_act") {
                feedbackLockRef.current = null;
                recentHeightsRef.current = [];
                return;
            }
            if (e.data.type === "_rhr" && typeof e.data.h === "number") {
                const next = Math.max(e.data.h, 50);
                const lock = feedbackLockRef.current;
                if (lock !== null) {
                    if (next <= lock - 8) {
                        feedbackLockRef.current = null;
                        recentHeightsRef.current = [];
                    } else {
                        return; // 鎖定期間忽略繼續增高的測量
                    }
                }
                // CSS 過渡/動畫進行中：內容每幀變高，形狀和 vh 自激一模一樣（連續小步遞增），
                // 但它會隨緩動曲線收斂。拿這些幀去做 runaway 判定必然誤傷——一個 0.55s 的
                // max-height 過渡剛跑 6 幀（約 100ms）就會被判失控並鎖死高度。
                // 直接跟隨測量值，並清空視窗，免得過渡前後的樣本被拼成一次假陽性。
                if (e.data.anim === true) {
                    recentHeightsRef.current = [];
                    setHeight(next);
                    return;
                }
                const recent = recentHeightsRef.current;
                // 橋每次變化會連發多條相同高度的訊息，去重後再進視窗
                if (recent.length === 0 || recent[recent.length - 1].h !== next) {
                    recent.push({ h: next, t: Date.now() });
                    if (recent.length > 6) recent.shift();
                }
                // 1.2s 內連續 6 次小步幅遞增 → 判定為 vh 反饋環（圖片逐張載入等
                // 正常增高沒有這麼高的頻率）
                const isRunaway = recent.length === 6
                    && recent[5].t - recent[0].t < 1200
                    && recent.every((v, i) => {
                        if (i === 0) return true;
                        const step = v.h - recent[i - 1].h;
                        return step > 0 && step < 400;
                    });
                if (isRunaway) {
                    // vh 內容想佔滿視口，鎖一個接近整屏的穩定高度而不是初始小值。
                    // .story-stage 只有劇情模式有；棲所等場景退到外層滾動容器，
                    // 再退到整屏——拿整屏當視口會鎖出一個比容器還高的值。
                    const viewport = iframeRef.current?.closest(".story-stage")?.clientHeight
                        || iframeRef.current?.parentElement?.clientHeight
                        || (typeof window !== "undefined" ? window.innerHeight : 600);
                    const locked = Math.max(recent[0].h, Math.round(viewport * 0.68));
                    feedbackLockRef.current = locked;
                    setHeight(locked);
                    return;
                }
                setHeight(next);
            }
            if (e.data.type === "_rhr_opt" && typeof e.data.text === "string") {
                onOptionSelect?.(e.data.text);
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, [onOptionSelect]);

    const frame = (
        <iframe
            ref={iframeRef}
            srcDoc={srcDoc}
            title="HTML 內容"
            sandbox="allow-scripts"
            style={{
                width: "100%",
                height,
                border: "none",
                display: "block",
                borderRadius: 12,
            }}
        />
    );

    if (!contained) return frame;

    // contained：iframe 按內容全高撐開，滾動交給這個同文檔的外層容器
    // （iOS 上 iframe 內部滾動手勢不可靠，同文檔滾動器則始終可靠）
    return (
        <div style={{
            maxHeight: "min(68dvh, 560px)",
            overflowY: "auto",
            WebkitOverflowScrolling: "touch",
            overscrollBehavior: "contain",
            borderRadius: 12,
        }}>
            {frame}
        </div>
    );
}

// ── Main component ──

export interface StoryHtmlRendererProps {
    content: string;
    messageId: string;
    onOptionSelect?: (text: string) => void;
    htmlPageMode?: "auto" | "contained";
    /** 劇情模式：給 iframe 生成頁注入宋體預設字型兜底 */
    serifIframeFallback?: boolean;
    onVoicePlay?: (segment: StoryVoiceSegment) => void;
    playingVoiceSegmentId?: string | null;
    statusRenderHtml?: string;
    theaterRenderHtml?: string;
}

function StoryHtmlRendererInner({ content, messageId, onOptionSelect, htmlPageMode = "auto", serifIframeFallback = false, onVoicePlay, playingVoiceSegmentId, statusRenderHtml, theaterRenderHtml }: StoryHtmlRendererProps) {
    const segments = useMemo(() => splitContent(content), [content]);
    const scopeClass = `smsg-${messageId.slice(-8)}`;
    const containerRef = useRef<HTMLDivElement>(null);
    useActionDelegate(containerRef, onOptionSelect);
    useStoryVoiceDelegate(containerRef, onVoicePlay);
    const voicePrefix = (suffix: string) => onVoicePlay ? `${messageId}:${suffix}` : undefined;

    return (
        <div className="story-richtext" ref={containerRef}>
            {segments.map((seg, i) => {
                if (seg.type === "html-page") {
                    return <HtmlPageSegment key={`hp-${i}`} html={seg.content} onOptionSelect={onOptionSelect} htmlPageMode={htmlPageMode} serifIframeFallback={serifIframeFallback} />;
                }
                if (seg.type === "fold") {
                    const tailKind = seg.label.toLowerCase() === "story_status"
                        ? "status"
                        : seg.label.toLowerCase() === "story_theater"
                            ? "theater"
                            : null;
                    const tailRenderHtml = tailKind === "status" ? statusRenderHtml : tailKind === "theater" ? theaterRenderHtml : "";
                    return (
                        <StoryFoldBlock key={`fold-${i}`} label={tailKind === "status" ? "狀態列" : tailKind === "theater" ? "小劇場" : seg.label} content={seg.content} scopeClass={scopeClass}>
                            {tailKind && tailRenderHtml ? (
                                <CustomStatusFrame
                                    html={tailRenderHtml}
                                    raw={seg.content}
                                    kind={tailKind}
                                    title={tailKind === "status" ? "劇情狀態列" : "劇情小劇場"}
                                />
                            ) : splitContent(seg.content).map((innerSeg, innerIndex) => {
                                if (innerSeg.type === "html-page") {
                                    return <HtmlPageSegment key={`fold-hp-${i}-${innerIndex}`} html={innerSeg.content} onOptionSelect={onOptionSelect} htmlPageMode={htmlPageMode} serifIframeFallback={serifIframeFallback} />;
                                }
                                if (innerSeg.type === "fold") {
                                    return (
                                        <StoryFoldBlock key={`fold-inner-${i}-${innerIndex}`} label={innerSeg.label} content={innerSeg.content} scopeClass={scopeClass}>
                                            <MarkdownSegment content={innerSeg.content} scopeClass={scopeClass} voiceIdPrefix={voicePrefix(`fold:${i}:${innerIndex}`)} playingVoiceSegmentId={playingVoiceSegmentId} />
                                        </StoryFoldBlock>
                                    );
                                }
                                return <MarkdownSegment key={`fold-md-${i}-${innerIndex}`} content={innerSeg.content} scopeClass={scopeClass} voiceIdPrefix={voicePrefix(`fold:${i}:${innerIndex}`)} playingVoiceSegmentId={playingVoiceSegmentId} />;
                            })}
                        </StoryFoldBlock>
                    );
                }
                return <MarkdownSegment key={`md-${i}`} content={seg.content} scopeClass={scopeClass} voiceIdPrefix={voicePrefix(`md:${i}`)} playingVoiceSegmentId={playingVoiceSegmentId} />;
            })}
        </div>
    );
}

export const StoryHtmlRenderer = memo(StoryHtmlRendererInner);
