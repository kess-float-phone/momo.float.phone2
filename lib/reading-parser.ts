// lib/reading-parser.ts — File parsing for TXT, EPUB, PDF.

// ── PDF.js CDN loader ──
const PDFJS_VERSION = "3.11.174"; // stable version available on cdnjs
const PDFJS_CDN = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}`;
let _pdfjsPromise: Promise<any> | null = null;

function loadPdfjs(): Promise<any> {
    if (_pdfjsPromise) return _pdfjsPromise;
    _pdfjsPromise = new Promise((resolve, reject) => {
        if ((window as any).pdfjsLib) { resolve((window as any).pdfjsLib); return; }
        const script = document.createElement("script");
        script.src = `${PDFJS_CDN}/pdf.min.mjs`;
        script.type = "module";
        // pdf.min.mjs is ESM, use a different approach — load the UMD build
        script.src = `${PDFJS_CDN}/pdf.min.js`;
        script.type = "text/javascript";
        script.onload = () => {
            const lib = (window as any).pdfjsLib;
            if (lib) {
                lib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/pdf.worker.min.js`;
                resolve(lib);
            } else {
                reject(new Error("pdfjsLib not found after script load"));
            }
        };
        script.onerror = () => reject(new Error("Failed to load PDF.js from CDN"));
        document.head.appendChild(script);
    });
    return _pdfjsPromise;
}

type PdfSource = ArrayBuffer | Blob;

export type ParsedFootnote = {
    paragraphIndex: number;
    offset: number;
    label: string;
    text: string;
};

export type ParsedChapter = {
    title: string;
    paragraphs: string[];
    footnotes?: ParsedFootnote[];
};

export type ParsedBook = {
    title: string;
    author?: string;
    chapters: ParsedChapter[];
};

export type TxtDecodeResult = {
    text: string;
    encoding: string;
};

const TXT_DECODER_CANDIDATES = ["utf-8", "gb18030", "gbk", "big5", "utf-16le", "utf-16be"];

function decodeWithEncoding(buffer: ArrayBuffer, encoding: string): string | null {
    try {
        return new TextDecoder(encoding, { fatal: false }).decode(buffer).replace(/^\uFEFF/, "");
    } catch {
        return null;
    }
}

function scoreDecodedTxt(text: string): number {
    const sample = text.slice(0, 24000);
    if (!sample.trim()) return -100000;

    const replacementCount = (sample.match(/\uFFFD/g) || []).length;
    const nulCount = (sample.match(/\u0000/g) || []).length;
    const controlCount = (sample.match(/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g) || []).length;
    const cjkCount = (sample.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g) || []).length;
    const punctuationCount = (sample.match(/[，。！？；：“”‘’、（）《》…]/g) || []).length;
    const readableCount = (sample.match(/[A-Za-z0-9\s]/g) || []).length;

    return cjkCount * 3
        + punctuationCount * 2
        + readableCount * 0.15
        - replacementCount * 80
        - nulCount * 100
        - controlCount * 20;
}

/**
 * 解碼 TXT 位元組流為文本。
 * @param preferredEncoding 使用者手動指定的編碼（auto 或 undefined = 自動探測）。
 *   指定時優先用該編碼解碼（BOM 仍優先，因為 BOM 是權威的）；用於使用者遇到自動探測
 *   誤判導致的亂碼時，手動指定 TXT 的真實編碼重新匯入。
 */
export function decodeTxtArrayBuffer(buffer: ArrayBuffer, preferredEncoding?: string): TxtDecodeResult {
    const bytes = new Uint8Array(buffer);
    const bomCandidates: Array<[string, boolean]> = [];

    if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
        bomCandidates.push(["utf-8", true]);
    } else if (bytes[0] === 0xFF && bytes[1] === 0xFE) {
        bomCandidates.push(["utf-16le", true]);
    } else if (bytes[0] === 0xFE && bytes[1] === 0xFF) {
        bomCandidates.push(["utf-16be", true]);
    }

    // BOM 優先：有 BOM 就以 BOM 宣告的編碼為準（BOM 比手選更權威）
    for (const [encoding] of bomCandidates) {
        const text = decodeWithEncoding(buffer, encoding);
        if (text !== null) return { text, encoding };
    }

    // 使用者手動指定了編碼：直接用指定編碼解碼，不再自動探測
    if (preferredEncoding && preferredEncoding !== "auto") {
        const text = decodeWithEncoding(buffer, preferredEncoding);
        if (text !== null) return { text, encoding: preferredEncoding };
        return { text: "", encoding: preferredEncoding };
    }

    let best: TxtDecodeResult | null = null;
    let bestScore = -Infinity;

    for (const encoding of TXT_DECODER_CANDIDATES) {
        const text = decodeWithEncoding(buffer, encoding);
        if (text === null) continue;
        const score = scoreDecodedTxt(text);
        if (score > bestScore) {
            bestScore = score;
            best = { text, encoding };
        }
    }

    return best ?? { text: decodeWithEncoding(buffer, "utf-8") ?? "", encoding: "utf-8" };
}

// ── Chapter heading patterns ──
const CHAPTER_PATTERNS = [
    /^第[零一二三四五六七八九十百千\d]+[章節回捲集篇]/,       // 第X章, 第X節, 第X回...
    /^Chapter\s+\d+/i,                                        // Chapter 1
    /^CHAPTER\s+[IVXLCDM\d]+/,                                // CHAPTER IV
    /^卷[零一二三四五六七八九十百千\d]+/,                       // 卷一
    /^={3,}/,                                                  // ===
    /^-{3,}/,                                                  // ---
    /^#{1,3}\s+/,                                              // Markdown # heading
];

function isChapterHeading(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 60) return false;
    return CHAPTER_PATTERNS.some(p => p.test(trimmed));
}

/** 剝離開頭/結尾的空行：下載 TXT 常在章節標題前後插入分隔空行，
 *  它們不是作者段落空行，混入會汙染 splitParagraphs 的空行佔比檢測。 */
function trimBlankEdges(arr: string[]): string[] {
    let s = 0;
    let e = arr.length;
    while (s < e && arr[s].trim() === "") s += 1;
    while (e > s && arr[e - 1].trim() === "") e -= 1;
    return arr.slice(s, e);
}

/**
 * Parse TXT content into chapters and paragraphs.
 * Splits by chapter headings, then by blank lines for paragraphs.
 * @param mode 段落劃分方式：auto 自動探測 / blank 空行 / indent 段首縮排 / line 每行一段
 */
export function parseTxtContent(text: string, fileName?: string, mode: TxtParagraphMode = "auto"): ParsedBook {
    const lines = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

    // auto 模式：對整本書探測一次段落格式，所有章節共用同一結論，
    // 避免短章節裡夾雜的空白行讓個別章節誤判成別的格式。
    const resolvedMode = mode === "auto" ? detectParagraphMode(lines) : mode;

    // First pass: find chapter boundaries
    const chapterStarts: { lineIdx: number; title: string }[] = [];
    for (let i = 0; i < lines.length; i++) {
        if (isChapterHeading(lines[i])) {
            chapterStarts.push({ lineIdx: i, title: lines[i].trim().replace(/^#{1,3}\s+/, "") });
        }
    }

    // Extract title from first non-empty line (if before first chapter)
    let bookTitle = fileName?.replace(/\.[^.]+$/, "") || "未命名";
    if (chapterStarts.length > 0 && chapterStarts[0].lineIdx > 0) {
        for (let i = 0; i < chapterStarts[0].lineIdx; i++) {
            if (lines[i].trim()) { bookTitle = lines[i].trim(); break; }
        }
    }

    // No chapters found → entire text is one chapter
    if (chapterStarts.length === 0) {
        return {
            title: bookTitle,
            chapters: [{
                title: "全文",
                paragraphs: splitParagraphs(trimBlankEdges(lines), resolvedMode),
            }],
        };
    }

    // Build chapters
    const chapters: ParsedChapter[] = [];
    for (let i = 0; i < chapterStarts.length; i++) {
        const start = chapterStarts[i].lineIdx + 1; // skip heading line
        const end = i + 1 < chapterStarts.length ? chapterStarts[i + 1].lineIdx : lines.length;
        const chapterLines = trimBlankEdges(lines.slice(start, end));
        const paragraphs = splitParagraphs(chapterLines, resolvedMode);
        if (paragraphs.length > 0) {
            chapters.push({ title: chapterStarts[i].title, paragraphs });
        }
    }

    // If there's content before the first chapter, add it as a prologue
    if (chapterStarts[0].lineIdx > 1) {
        const prologueLines = trimBlankEdges(lines.slice(0, chapterStarts[0].lineIdx));
        const paragraphs = splitParagraphs(prologueLines, resolvedMode);
        if (paragraphs.length > 0) {
            chapters.unshift({ title: "序", paragraphs });
        }
    }

    return { title: bookTitle, chapters };
}

/** 判斷一行是否以縮排開頭（全形空格 / 2+ 半形空格 / Tab）→ 視為新段落起點。
 *  很多中文網文 TXT 段落之間沒有空行，僅靠段首縮排區分段落；
 *  若只按空行分割會把整章合併成一段（批註/討論時整章一起發給模型）。
 */
function isIndentedParagraphStart(line: string): boolean {
    return /^\u3000/.test(line)   // 全形空格縮排（中文網文最常見）
        || /^ {2,}/.test(line)    // 2+ 半形空格縮排
        || /^\t/.test(line);      // Tab 縮排
}

/** 鬆散標題行檢測：比 isChapterHeading 更寬泛，僅用於識別「章節分隔空行」。
 *  下載 TXT 常在章節標題前後插入分隔空行，這些不是作者段落空行，
 *  若混進空行佔比會汙染 splitParagraphs 的格式探測（章節很多但每章很短的小說
 *  空行佔比輕鬆超過 2%，被誤判成空行分段 → 整章變成一段）。 */
const LENIENT_TITLE_PATTERNS = [
    /^第[零一二三四五六七八九十百千\d]+[章節回捲集部篇]/,   // 第X章/節/回/卷/部/篇
    /^[序楔]/,                                            // 序章 / 楔子
    /^(?:終章|後記|前言|番外|尾聲|外傳|引子)/,            // 常見非數字標題
    /^[Cc]hapter\s+\d+/,
    /^[Pp]art\s+[IVXLCDM\d]+/,
    /^[零一二三四五六七八九十百千\d]+[、.．:：]/,           // 一、 / 1、 / 1.
    /^[（(][零一二三四五六七八九十百千\d]+[)）]/,           // （一）/（1）
    /^《.+》$/,                                            // 《書名》式短行
    /^[=#*\-]{3,}$/,                                      // 分隔線
];

function isTitleLikeLine(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 40) return false;
    return LENIENT_TITLE_PATTERNS.some((p) => p.test(trimmed));
}

/** 統計「作者段落空行」數量：連續空行塊緊鄰標題行（前或後）的視為章節分隔空行，不計數 */
function countAuthorBlankLines(lines: string[]): number {
    const titleLike = new Set<number>();
    lines.forEach((line, i) => {
        if (isTitleLikeLine(line)) titleLike.add(i);
    });

    const isBlank = (i: number) => i >= 0 && i < lines.length && lines[i].trim() === "";
    let count = 0;
    let i = 0;
    while (i < lines.length) {
        if (!isBlank(i)) { i += 1; continue; }
        const runStart = i;
        while (i < lines.length && isBlank(i)) i += 1;
        const runEnd = i - 1;
        const beforeTitle = runStart > 0 && titleLike.has(runStart - 1);
        const afterTitle = runEnd + 1 < lines.length && titleLike.has(runEnd + 1);
        if (!beforeTitle && !afterTitle) count += runEnd - runStart + 1;
    }
    return count;
}

/** 按空行分段（標準網文匯出格式；段內多行保持在同一段） */
function splitByBlankLines(lines: string[]): string[] {
    const paragraphs: string[] = [];
    let current: string[] = [];

    for (const line of lines) {
        if (line.trim() === "") {
            if (current.length > 0) {
                paragraphs.push(current.join("\n").trim());
                current = [];
            }
        } else {
            current.push(line);
        }
    }
    if (current.length > 0) {
        paragraphs.push(current.join("\n").trim());
    }

    return paragraphs.filter(p => p.length > 0);
}

/** 按段首縮排分段（無空行的中文網文 TXT） */
function splitByIndent(lines: string[]): string[] {
    const paragraphs: string[] = [];
    let current: string[] = [];

    const flush = () => {
        if (current.length > 0) {
            paragraphs.push(current.join("\n").trim());
            current = [];
        }
    };

    for (const line of lines) {
        if (line.trim() === "") {
            flush();
        } else if (isIndentedParagraphStart(line)) {
            flush();
            current.push(line);
        } else {
            current.push(line);
        }
    }
    flush();

    return paragraphs.filter(p => p.length > 0);
}

/** 智慧分段：先探測本書格式再選策略——
 *  1) 空行佔比 ≥ 15%：空行分段（標準匯出格式，段內多行保留）
 *  2) 縮排行佔比 ≥ 20%：段首縮排分段（晉江/起點手排 TXT，無空行）
 *  3) 空行佔比 ≥ 2%：空行分段（段內多行較長、空行稀疏的情況）
 *  4) 否則：純換行格式，一行一段（很多網文連開頭縮排都省了，純靠回車換行分段落）
 *  空行佔比統計時已剔除「章節分隔空行」（緊鄰標題行的空行塊），
 *  避免下載 TXT 在章節間插入的空行汙染探測。
 *  mode 引數可強制指定劃分方式（auto=自動探測）。 */
export type TxtParagraphMode = "auto" | "blank" | "indent" | "line";

/** 全域性探測一本書的段落格式（對整本書的 lines 呼叫一次，保證各章節結論一致） */
export function detectParagraphMode(lines: string[]): TxtParagraphMode {
    const nonEmpty = lines.filter((l) => l.trim() !== "");
    if (nonEmpty.length === 0) return "line";

    const blankRatio = countAuthorBlankLines(lines) / Math.max(1, lines.length);
    const indentedRatio = nonEmpty.filter(isIndentedParagraphStart).length / nonEmpty.length;

    if (blankRatio >= 0.15) return "blank";
    if (indentedRatio >= 0.2) return "indent";
    if (blankRatio >= 0.02) return "blank";
    return "line";
}

function splitParagraphs(lines: string[], mode: TxtParagraphMode = "auto"): string[] {
    const nonEmpty = lines.filter(l => l.trim() !== "");
    if (nonEmpty.length === 0) return [];

    if (mode === "blank") return splitByBlankLines(lines);
    if (mode === "indent") return splitByIndent(lines);
    if (mode === "line") return nonEmpty.map(l => l.trim()).filter(p => p.length > 0);

    const detected = detectParagraphMode(lines);
    if (detected === "blank") return splitByBlankLines(lines);
    if (detected === "indent") return splitByIndent(lines);
    return nonEmpty.map(l => l.trim()).filter(p => p.length > 0);
}

// ── EPUB Parsing ──

/** Read an XML/HTML attribute regardless of quote style or attribute order. */
function getXmlAttr(tag: string, name: string): string | undefined {
    const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
    const match = tag.match(pattern);
    const value = match?.[1] ?? match?.[2];
    return value === undefined ? undefined : decodeXmlEntities(value.trim());
}

function decodeXmlEntities(text: string): string {
    return text
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&nbsp;/gi, " ")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&apos;/gi, "'")
        .replace(/&ldquo;/gi, "\u201C").replace(/&rdquo;/gi, "\u201D")
        .replace(/&lsquo;/gi, "\u2018").replace(/&rsquo;/gi, "\u2019")
        .replace(/&mdash;/gi, "\u2014").replace(/&ndash;/gi, "\u2013")
        .replace(/&hellip;/gi, "\u2026").replace(/&middot;/gi, "\u00B7")
        .replace(/&amp;/gi, "&");
}

/** Normalize a path inside the EPUB zip (forward slashes, no ./ or ../). */
function normalizeZipPath(path: string): string {
    const parts: string[] = [];
    for (const part of path.replace(/\\/g, "/").split("/")) {
        if (!part || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
    }
    return parts.join("/");
}

/** Resolve an OPF/manifest href against the OPF directory. */
function resolveZipHref(rootDir: string, href: string): string {
    const withoutFragment = href.split("#")[0].split("?")[0];
    let decoded = withoutFragment;
    try {
        decoded = decodeURIComponent(withoutFragment);
    } catch {
        // Keep the raw href; the lookup below also tries encoded forms.
    }
    if (decoded.startsWith("/")) return normalizeZipPath(decoded);
    return normalizeZipPath(rootDir + decoded);
}

/** Decode EPUB text bytes honoring BOM / XML declaration, else best-effort. */
function decodeEpubText(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return decodeWithEncoding(buffer, "utf-16le") ?? "";
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return decodeWithEncoding(buffer, "utf-16be") ?? "";
    // Sniff the XML declaration (ASCII-safe prefix) for a declared encoding.
    const head = new TextDecoder("ascii").decode(bytes.slice(0, 256));
    const declared = head.match(/encoding\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (declared && declared !== "utf-8" && declared !== "utf8") {
        const decoded = decodeWithEncoding(buffer, declared);
        if (decoded !== null && !decoded.includes("\uFFFD")) return decoded;
    }
    const utf8 = decodeWithEncoding(buffer, "utf-8") ?? "";
    // Some (mostly older CJK) EPUBs ship GB/Big5 bytes without declaring it.
    if ((utf8.match(/\uFFFD/g) || []).length > 8) {
        return decodeTxtArrayBuffer(buffer).text || utf8;
    }
    return utf8;
}

/**
 * Parse EPUB file into chapters and paragraphs.
 * EPUB is a ZIP: META-INF/container.xml → OPF → manifest + spine → XHTML.
 * Tolerates attribute order/quote variations, hrefs with fragments or ../,
 * case-mismatched zip entries, non-UTF-8 encodings, and falls back to
 * scanning every HTML/XHTML file in the zip when spine resolution fails.
 */
export async function parseEpubFile(arrayBuffer: ArrayBuffer, fileName?: string): Promise<ParsedBook> {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(arrayBuffer);

    // Case-insensitive zip lookup: some producers write entries whose case
    // differs from the paths referenced in container.xml / the OPF.
    const entriesByLowerPath = new Map<string, string>();
    for (const path of Object.keys(zip.files)) {
        if (!zip.files[path].dir) entriesByLowerPath.set(normalizeZipPath(path).toLowerCase(), path);
    }
    const findEntry = (path: string) => {
        const normalized = normalizeZipPath(path);
        return zip.file(normalized)
            ?? zip.file(path)
            ?? zip.file(entriesByLowerPath.get(normalized.toLowerCase()) ?? "");
    };
    const readEntryText = async (path: string): Promise<string | null> => {
        const entry = findEntry(path);
        if (!entry) return null;
        return decodeEpubText(await entry.async("arraybuffer"));
    };

    // 1. container.xml → rootfile (OPF) path; fall back to any .opf in zip.
    let rootfilePath: string | undefined;
    const containerXml = await readEntryText("META-INF/container.xml");
    if (containerXml) {
        for (const tag of containerXml.match(/<rootfile\b[^>]*>/gi) ?? []) {
            const fullPath = getXmlAttr(tag, "full-path");
            if (fullPath) { rootfilePath = fullPath; break; }
        }
    }
    if (!rootfilePath) {
        rootfilePath = Object.keys(zip.files).find((p) => /\.opf$/i.test(p));
    }
    if (!rootfilePath) throw new Error("Invalid EPUB: missing container.xml / OPF");
    const rootDir = rootfilePath.includes("/")
        ? rootfilePath.substring(0, rootfilePath.lastIndexOf("/") + 1)
        : "";

    // 2. Parse OPF (package document)
    const opfXml = await readEntryText(rootfilePath);
    if (!opfXml) throw new Error("Invalid EPUB: missing OPF");

    const metadataText = (localName: string): string | undefined => {
        const match = opfXml.match(new RegExp(`<(?:[\\w-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${localName}>`, "i"));
        const value = match ? decodeXmlEntities(stripHtmlTags(match[1])).trim() : "";
        return value || undefined;
    };
    const bookTitle = metadataText("title") || fileName?.replace(/\.[^.]+$/, "") || "未命名";
    const author = metadataText("creator");

    // 3. Manifest: id → href + media-type (attribute order varies by producer)
    const idToItem = new Map<string, { href: string; mediaType: string }>();
    for (const tag of opfXml.match(/<item\b[^>]*>/gi) ?? []) {
        const id = getXmlAttr(tag, "id");
        const href = getXmlAttr(tag, "href");
        if (id && href) {
            idToItem.set(id, { href, mediaType: (getXmlAttr(tag, "media-type") ?? "").toLowerCase() });
        }
    }

    // 4. Spine order (reading order)
    const spineIds: string[] = [];
    const spineMatch = opfXml.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i);
    if (spineMatch) {
        for (const tag of spineMatch[1].match(/<itemref\b[^>]*>/gi) ?? []) {
            const idref = getXmlAttr(tag, "idref");
            if (idref) spineIds.push(idref);
        }
    }

    // 5. Collect spine documents first so footnote definitions (often in a
    //    separate notes file, or at the end of a chapter) can be resolved
    //    before extracting body text.
    const docs: Array<{ path: string; html: string }> = [];
    const seenPaths = new Set<string>();
    for (const itemId of spineIds) {
        const item = idToItem.get(itemId);
        if (!item) continue;
        // Skip non-document spine entries (some books list NCX/images there).
        if (item.mediaType && !/(x?html|xml)/.test(item.mediaType)) continue;
        const filePath = resolveZipHref(rootDir, item.href);
        if (seenPaths.has(filePath.toLowerCase())) continue;
        seenPaths.add(filePath.toLowerCase());
        const html = await readEntryText(filePath);
        if (html) docs.push({ path: filePath, html });
    }

    // Fallback: spine/manifest resolution produced nothing (broken OPF,
    // unusual producer, …) — scan every HTML/XHTML entry in the zip in
    // natural filename order and extract whatever text exists.
    if (docs.length === 0) {
        const htmlPaths = Object.keys(zip.files)
            .filter((p) => !zip.files[p].dir && /\.x?html?$/i.test(p))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
        for (const path of htmlPaths) {
            const html = await readEntryText(path);
            if (html) docs.push({ path, html });
        }
    }

    // Footnote definitions keyed by "path#id" and bare id; marked definition
    // blocks are stripped from the body so notes don't duplicate at chapter end.
    const footnoteDefs = new Map<string, string>();
    const cleanedDocs = docs.map((doc) => {
        const { definitions, cleanedHtml } = extractFootnoteDefinitions(doc.html);
        for (const [id, text] of definitions) {
            footnoteDefs.set(`${doc.path.toLowerCase()}#${id}`, text);
            if (!footnoteDefs.has(id)) footnoteDefs.set(id, text);
        }
        return { ...doc, html: cleanedHtml, rawHtml: doc.html };
    });
    const resolveFootnote = (fromPath: string, href: string): string | null => {
        const hashIndex = href.indexOf("#");
        if (hashIndex < 0) return null;
        let fragment = href.slice(hashIndex + 1);
        try { fragment = decodeURIComponent(fragment); } catch { /* keep raw */ }
        if (!fragment) return null;
        const targetPart = href.slice(0, hashIndex);
        const fromDir = fromPath.includes("/") ? fromPath.substring(0, fromPath.lastIndexOf("/") + 1) : "";
        const targetPath = targetPart ? resolveZipHref(fromDir, targetPart) : fromPath;
        const byPath = footnoteDefs.get(`${targetPath.toLowerCase()}#${fragment}`);
        if (byPath) return byPath;
        // Unmarked definition: any element with that id in the target doc.
        const targetDoc = cleanedDocs.find((d) => d.path.toLowerCase() === targetPath.toLowerCase());
        if (targetDoc) {
            const text = extractElementTextById(targetDoc.rawHtml, fragment);
            if (text) return text;
        }
        return footnoteDefs.get(fragment) ?? null;
    };

    const chapters: ParsedChapter[] = [];
    for (const doc of cleanedDocs) {
        const { title, paragraphs, footnotes } = extractTextFromHtml(doc.html, (href) => resolveFootnote(doc.path, href));
        if (paragraphs.length === 0) continue;
        chapters.push({
            title: title || `第${chapters.length + 1}章`,
            paragraphs,
            ...(footnotes.length > 0 ? { footnotes } : {}),
        });
    }

    if (chapters.length === 0) {
        return { title: bookTitle, author, chapters: [{ title: "全文", paragraphs: ["（EPUB 解析失敗，未找到文本內容）"] }] };
    }

    return { title: bookTitle, author, chapters };
}

const FOOTNOTE_MARKER_RE = /\uE000FN(\d+)\uE001/g;

/** Inner HTML of the element whose opening tag starts at `start`, counting nesting. */
function readElementInner(html: string, start: number, tagName: string): { inner: string; end: number } | null {
    const tagRe = new RegExp(`<(/?)${tagName}\\b[^>]*?(/?)>`, "gi");
    tagRe.lastIndex = start;
    let depth = 0;
    let innerStart = -1;
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(html)) !== null) {
        const isClose = match[1] === "/";
        const isSelfClose = match[2] === "/";
        if (depth === 0) {
            if (isClose) return null;
            if (isSelfClose) return { inner: "", end: tagRe.lastIndex };
            innerStart = tagRe.lastIndex;
            depth = 1;
        } else if (isClose) {
            depth -= 1;
            if (depth === 0) return { inner: html.slice(innerStart, match.index), end: tagRe.lastIndex };
        } else if (!isSelfClose) {
            depth += 1;
        }
    }
    return null;
}

function isFootnoteDefinitionTag(tag: string): boolean {
    const epubType = getXmlAttr(tag, "epub:type") ?? "";
    const role = getXmlAttr(tag, "role") ?? "";
    const className = getXmlAttr(tag, "class") ?? "";
    return /\b(footnote|endnote|rearnote)\b/i.test(epubType)
        || /\bdoc-(footnote|endnote)\b/i.test(role)
        || /(^|[\s_-])(footnote|endnote|rearnote)([\s_-]|$)/i.test(className);
}

function cleanFootnoteText(innerHtml: string): string {
    return stripHtmlTags(
        innerHtml.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, (anchor) => {
            // Drop back-links (↩ / 返回) inside the note definition.
            const label = stripHtmlTags(anchor).trim();
            return /^(↩|↪|↑|返回|back)$/i.test(label) ? "" : anchor;
        }),
    ).replace(/\s+/g, " ").trim();
}

/**
 * Collect marked footnote/endnote definition blocks (epub:type, role, or
 * class) keyed by element id, and strip them from the body HTML.
 */
function extractFootnoteDefinitions(html: string): { definitions: Map<string, string>; cleanedHtml: string } {
    const definitions = new Map<string, string>();
    let cleaned = "";
    let cursor = 0;
    const openRe = /<(aside|section|div|li|p|span)\b[^>]*>/gi;
    let match: RegExpExecArray | null;
    while ((match = openRe.exec(html)) !== null) {
        if (match.index < cursor) continue;
        const tag = match[0];
        const id = getXmlAttr(tag, "id");
        if (!id || !isFootnoteDefinitionTag(tag)) continue;
        const element = readElementInner(html, match.index, match[1].toLowerCase());
        if (!element) continue;
        const text = cleanFootnoteText(element.inner);
        if (text && !definitions.has(id)) definitions.set(id, text);
        cleaned += html.slice(cursor, match.index);
        cursor = element.end;
        openRe.lastIndex = element.end;
    }
    cleaned += html.slice(cursor);
    return { definitions, cleanedHtml: cleaned };
}

/** Text of any element with the given id (unmarked footnote definitions). */
function extractElementTextById(html: string, id: string): string | null {
    const openRe = /<([a-z][\w-]*)\b[^>]*>/gi;
    let match: RegExpExecArray | null;
    while ((match = openRe.exec(html)) !== null) {
        if (getXmlAttr(match[0], "id") !== id) continue;
        if (/\/>$/.test(match[0])) return null;
        const element = readElementInner(html, match.index, match[1].toLowerCase());
        if (!element) return null;
        const text = cleanFootnoteText(element.inner);
        return text || null;
    }
    return null;
}

function isFootnoteRefAnchor(tag: string, label: string): boolean {
    const epubType = getXmlAttr(tag, "epub:type") ?? "";
    const role = getXmlAttr(tag, "role") ?? "";
    const className = getXmlAttr(tag, "class") ?? "";
    if (/\bnoteref\b/i.test(epubType) || /\bdoc-noteref\b/i.test(role)) return true;
    if (/(footnote|endnote|noteref)/i.test(className)) return true;
    // Unmarked: short numeric/bracketed label linking to a fragment.
    const trimmed = label.trim();
    return trimmed.length <= 8 && /^[\[【(（]?\s*(\d+|[a-zA-Z]|[*†‡§])\s*[\]】)）.]?$/.test(trimmed);
}

/**
 * Extract readable text from HTML/XHTML content. Footnote reference anchors
 * resolved via `resolveFootnote` become markers recorded in `footnotes`
 * (paragraph index + char offset + label + note text); unresolved anchors
 * keep their label as plain text.
 */
function extractTextFromHtml(
    html: string,
    resolveFootnote?: (href: string) => string | null,
): { title: string; paragraphs: string[]; footnotes: ParsedFootnote[] } {
    let body = html
        .replace(/<script\b[\s\S]*?<\/script>/gi, "")
        .replace(/<style\b[\s\S]*?<\/style>/gi, "")
        .replace(/<!--[\s\S]*?-->/g, "");

    const pendingNotes: Array<{ label: string; text: string }> = [];
    if (resolveFootnote) {
        body = body.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (anchor, inner: string) => {
            const openTag = anchor.slice(0, anchor.indexOf(">") + 1);
            const href = getXmlAttr(openTag, "href");
            if (!href || !href.includes("#")) return anchor;
            const label = stripHtmlTags(inner).trim();
            if (!isFootnoteRefAnchor(openTag, label)) return anchor;
            const text = resolveFootnote(href);
            if (!text) return anchor;
            const index = pendingNotes.length;
            pendingNotes.push({ label: label || String(index + 1), text });
            return `\uE000FN${index}\uE001`;
        });
    }

    const titleMatch = body.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i)
        || body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripHtmlTags(titleMatch[1]).replace(FOOTNOTE_MARKER_RE, "").trim() : "";

    // Turn block-level boundaries into paragraph breaks, then strip tags.
    // (Regex-matching <p>/<div> pairs breaks on nested divs, which are
    // common in publisher EPUBs, and misses text in section/span/etc.)
    const withBreaks = body
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(?:p|div|li|h[1-6]|section|article|blockquote|tr|figcaption|pre)>/gi, "\n\n")
        .replace(/<(?:p|div|li|h[1-6]|section|article|blockquote|hr)\b[^>]*>/gi, "\n\n");
    const plainText = decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, ""));
    const rawParagraphs = plainText
        .split(/\n{2,}/)
        .map((p) => p.replace(/[ \t\u00A0]+/g, " ").replace(/\n+/g, "\n").trim())
        .filter((p) => p.length > 0 && p.replace(FOOTNOTE_MARKER_RE, "").trim() !== title);

    const paragraphs: string[] = [];
    const footnotes: ParsedFootnote[] = [];
    for (const raw of rawParagraphs) {
        const paragraphIndex = paragraphs.length;
        let removedLength = 0;
        const cleaned = raw.replace(FOOTNOTE_MARKER_RE, (marker, indexText: string, offsetInRaw: number) => {
            const note = pendingNotes[Number(indexText)];
            if (note) {
                footnotes.push({
                    paragraphIndex,
                    offset: Math.max(0, offsetInRaw - removedLength),
                    label: note.label,
                    text: note.text,
                });
            }
            removedLength += marker.length;
            return "";
        }).trim();
        // A paragraph that was only footnote markers attaches its notes to
        // the previous paragraph instead of leaving an empty paragraph.
        if (!cleaned && paragraphs.length > 0) {
            for (const note of footnotes) {
                if (note.paragraphIndex === paragraphIndex) {
                    note.paragraphIndex = paragraphs.length - 1;
                    note.offset = paragraphs[paragraphs.length - 1].length;
                }
            }
            continue;
        }
        paragraphs.push(cleaned);
    }

    return { title, paragraphs, footnotes };
}

function stripHtmlTags(html: string): string {
    return decodeXmlEntities(
        html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""),
    ).replace(/\s+/g, " ");
}

// ── PDF Parsing ──

/**
 * Parse PDF file into chapters (pages) and paragraphs.
 * Each page becomes a "chapter" since PDFs don't have semantic chapters.
 */
export type PdfParagraphMeta = {
    text: string;
    pageNum: number;       // 1-based page number
    yRatio: number;        // 0-1 vertical position within the page (0=top, 1=bottom)
};
export const PDF_PAGES_PER_CHAPTER = 5;

export type ParsedPdfChunk = ParsedChapter & {
    startPage: number;
    endPage: number;
    pdfMeta: PdfParagraphMeta[];
};

function buildPdfChunkTitle(startPage: number, endPage: number): string {
    return `第${startPage}-${endPage}頁`;
}

async function openPdfDocument(source: PdfSource): Promise<{ pdf: any; dispose: () => Promise<void> }> {
    const pdfjsLib = await loadPdfjs();
    if (source instanceof Blob) {
        const url = URL.createObjectURL(source);
        const pdf = await pdfjsLib.getDocument({ url }).promise;
        return {
            pdf,
            dispose: async () => {
                URL.revokeObjectURL(url);
            },
        };
    }

    const pdf = await pdfjsLib.getDocument(new Uint8Array(source)).promise;
    return {
        pdf,
        dispose: async () => {},
    };
}

async function readPdfBaseMeta(pdf: any, fileName?: string) {
    const bookTitle = fileName?.replace(/\.[^.]+$/, "") || "未命名";
    const metadata = await pdf.getMetadata().catch(() => null);
    const info = metadata?.info as Record<string, unknown> | undefined;
    return {
        title: (info?.Title as string | undefined) || bookTitle,
        author: (info?.Author as string | undefined)?.trim() || undefined,
        totalPages: pdf.numPages,
    };
}

export async function inspectPdfFile(source: PdfSource, fileName?: string): Promise<ParsedBook & { totalPages: number }> {
    const { pdf, dispose } = await openPdfDocument(source);
    try {
        const base = await readPdfBaseMeta(pdf, fileName);
        const chapters: ParsedChapter[] = [];
        for (let startPage = 1; startPage <= base.totalPages; startPage += PDF_PAGES_PER_CHAPTER) {
            const endPage = Math.min(startPage + PDF_PAGES_PER_CHAPTER - 1, base.totalPages);
            chapters.push({
                title: buildPdfChunkTitle(startPage, endPage),
                paragraphs: [],
            });
        }
        return { title: base.title, author: base.author, totalPages: base.totalPages, chapters };
    } finally {
        try {
            await pdf.destroy?.();
        } catch {
            // Ignore cleanup failures from PDF.js.
        }
        await dispose();
    }
}

export async function parsePdfPageRange(
    source: PdfSource,
    options: { startPage: number; endPage: number; fileName?: string },
): Promise<{ title: string; author?: string; totalPages: number; chunks: ParsedPdfChunk[] }> {
    const { pdf, dispose } = await openPdfDocument(source);
    const base = await readPdfBaseMeta(pdf, options.fileName);
    const startPage = Math.max(1, Math.min(base.totalPages, options.startPage));
    const endPage = Math.max(startPage, Math.min(base.totalPages, options.endPage));
    const chunkMap = new Map<number, ParsedPdfChunk>();

    const ensureChunk = (pageNum: number) => {
        const chunkStart = Math.floor((pageNum - 1) / PDF_PAGES_PER_CHAPTER) * PDF_PAGES_PER_CHAPTER + 1;
        let chunk = chunkMap.get(chunkStart);
        if (!chunk) {
            const chunkEnd = Math.min(chunkStart + PDF_PAGES_PER_CHAPTER - 1, base.totalPages);
            chunk = {
                title: buildPdfChunkTitle(chunkStart, chunkEnd),
                startPage: chunkStart,
                endPage: chunkEnd,
                paragraphs: [],
                pdfMeta: [],
            };
            chunkMap.set(chunkStart, chunk);
        }
        return chunk;
    };

    for (let i = startPage; i <= endPage; i += 1) {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const viewport = page.getViewport({ scale: 1 });
        const pageHeight = viewport.height;
        const chunk = ensureChunk(i);

        const items = textContent.items as { str?: string; transform?: number[] }[];
        const lines: { text: string; y: number }[] = [];
        let currentLine = "";
        let currentY = -1;

        for (const item of items) {
            const str = item.str || "";
            if (!str.trim()) continue;
            const y = item.transform ? item.transform[5] : 0;

            if (currentY < 0 || Math.abs(y - currentY) < 3) {
                currentLine += str;
                if (currentY < 0) currentY = y;
            } else {
                if (currentLine.trim()) lines.push({ text: currentLine.trim(), y: currentY });
                currentLine = str;
                currentY = y;
            }
        }
        if (currentLine.trim()) lines.push({ text: currentLine.trim(), y: currentY });

        let paraText = "";
        let paraY = 0;
        for (let j = 0; j < lines.length; j += 1) {
            if (paraText === "") {
                paraText = lines[j].text;
                paraY = lines[j].y;
            } else {
                const gap = Math.abs(lines[j].y - lines[j - 1].y);
                if (gap > 20) {
                    if (paraText.length > 5) {
                        const meta = { text: paraText, pageNum: i, yRatio: Math.max(0, Math.min(1, 1 - paraY / pageHeight)) };
                        chunk.pdfMeta.push(meta);
                        chunk.paragraphs.push(meta.text);
                    }
                    paraText = lines[j].text;
                    paraY = lines[j].y;
                } else {
                    paraText += " " + lines[j].text;
                }
            }
        }
        if (paraText.length > 5) {
            const meta = { text: paraText, pageNum: i, yRatio: Math.max(0, Math.min(1, 1 - paraY / pageHeight)) };
            chunk.pdfMeta.push(meta);
            chunk.paragraphs.push(meta.text);
        }

        page.cleanup?.();
        if (i % 12 === 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
    }

    try {
        await pdf.destroy?.();
    } catch {
        // Ignore cleanup failures from PDF.js.
    }
    await dispose();

    return {
        title: base.title,
        author: base.author,
        totalPages: base.totalPages,
        chunks: [...chunkMap.values()].sort((a, b) => a.startPage - b.startPage),
    };
}
