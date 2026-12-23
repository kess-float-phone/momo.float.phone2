/**
 * Word（.docx）世界書匯入：在前端解開 docx、依標題拆成條目、猜關鍵字。
 * 只產生「草稿」，使用者在預覽裡改過、按確認後才轉成一般世界書存檔。
 * 不動既有 JSON 匯入流程。
 */
import type { WorldBookEntry } from "@/lib/settings-types";

export type DocxParagraph = {
    text: string;
    /** 0＝文件標題（Title），1～6＝標題 1～6；沒有就是一般段落 */
    headingLevel?: number;
    /** 整段都是粗體 */
    bold?: boolean;
};

export type DocxEntryDraft = {
    id: string;
    title: string;
    keys: string;
    content: string;
    constant: boolean;
};

export type DocxWorldBookDraft = {
    name: string;
    entries: DocxEntryDraft[];
};

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function isDocxFile(file: { name: string; type?: string }): boolean {
    return /\.docx$/i.test(file.name) || file.type === DOCX_MIME;
}

export function isLegacyDocFile(file: { name: string }): boolean {
    return /\.doc$/i.test(file.name);
}

const PSEUDO_LEVEL = 7;
const MAX_TITLE = 40;

function decodeXml(s: string): string {
    return s
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&amp;/g, "&");
}

function attr(tag: string, name: string): string | undefined {
    const m = tag.match(new RegExp(`${name}="([^"]*)"`));
    return m ? m[1] : undefined;
}

function isOn(tagMatch: string | undefined): boolean {
    if (!tagMatch) return false;
    const v = attr(tagMatch, "w:val");
    return v === undefined || !/^(0|false|off|none)$/i.test(v);
}

type StyleInfo = { level?: number; bold?: boolean };

/** styles.xml：樣式編號 → 標題層級／是否粗體（中文 Word 的標題樣式編號常是 "1"、"2"）。 */
export function parseDocxStyles(xml: string): Map<string, StyleInfo> {
    const map = new Map<string, StyleInfo>();
    const styleRe = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g;
    let m: RegExpExecArray | null;
    while ((m = styleRe.exec(xml))) {
        const id = attr(m[1], "w:styleId");
        if (!id) continue;
        const body = m[2];
        const name = (body.match(/<w:name\b[^>]*w:val="([^"]*)"/)?.[1] || "").toLowerCase();
        const info: StyleInfo = {};
        const outline = body.match(/<w:outlineLvl\b[^>]*w:val="(\d+)"/);
        const named = name.match(/^(?:heading|標題|标题)\s*(\d)$/);
        if (name === "title" || name === "標題" || name === "标题") info.level = 0;
        else if (named) info.level = Math.min(6, Number(named[1]));
        else if (outline && Number(outline[1]) < 9) info.level = Number(outline[1]) + 1;
        const rpr = body.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] || "";
        if (isOn(rpr.match(/<w:b\b[^>]*\/?>/)?.[0])) info.bold = true;
        map.set(id, info);
    }
    return map;
}

/** document.xml → 段落（純字串處理，測試環境也能跑）。 */
export function parseDocxDocument(xml: string, styles: Map<string, StyleInfo> = new Map()): DocxParagraph[] {
    const body = xml.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/)?.[1] ?? xml;
    const out: DocxParagraph[] = [];
    const pRe = /<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g;
    let m: RegExpExecArray | null;
    while ((m = pRe.exec(body))) {
        const inner = m[1] || "";
        const ppr = inner.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/)?.[1] || "";
        const styleId = ppr.match(/<w:pStyle\b[^>]*w:val="([^"]*)"/)?.[1];
        const style = styleId ? styles.get(styleId) : undefined;
        const outline = ppr.match(/<w:outlineLvl\b[^>]*w:val="(\d+)"/);
        let level = style?.level;
        if (outline && Number(outline[1]) < 9) level = Number(outline[1]) + 1;

        let text = "";
        let visible = 0;
        let boldVisible = 0;
        const runRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
        let r: RegExpExecArray | null;
        while ((r = runRe.exec(inner))) {
            const run = r[1];
            const rpr = run.match(/<w:rPr>([\s\S]*?)<\/w:rPr>/)?.[1] || "";
            const bTag = rpr.match(/<w:b\b[^>]*\/?>/)?.[0];
            const bold = bTag ? isOn(bTag) : !!style?.bold;
            const partRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>|<w:cr\b[^>]*\/>/g;
            let p: RegExpExecArray | null;
            while ((p = partRe.exec(run))) {
                if (p[1] !== undefined) {
                    const t = decodeXml(p[1]);
                    text += t;
                    const n = t.replace(/\s/g, "").length;
                    visible += n;
                    if (bold) boldVisible += n;
                } else if (p[0].startsWith("<w:tab")) text += "\t";
                else text += "\n";
            }
        }
        text = text.replace(/\u00a0/g, " ").replace(/[ \t]+$/gm, "").trim();
        out.push({
            text,
            ...(level !== undefined ? { headingLevel: level } : {}),
            ...(visible > 0 && boldVisible === visible ? { bold: true } : {}),
        });
    }
    return out;
}

export async function readDocxParagraphs(data: ArrayBuffer | Uint8Array): Promise<DocxParagraph[]> {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(data);
    const doc = zip.file("word/document.xml");
    if (!doc) throw new Error("not-docx");
    const stylesFile = zip.file("word/styles.xml");
    const styles = stylesFile ? parseDocxStyles(await stylesFile.async("string")) : new Map();
    return parseDocxDocument(await doc.async("string"), styles);
}

const SEPARATOR_RE = /^[-—–=＝*＊~～_·•＿◆◇■□★☆✦✧❀✿]{3,}$/;

/** 沒套標題樣式時，靠寫法認出「像標題」的短行。 */
function pseudoHeading(p: DocxParagraph): boolean {
    const t = p.text;
    if (!t || t.length > MAX_TITLE || t.includes("\n")) return false;
    if (/^#{1,6}\s*\S/.test(t)) return true;
    if (/^[【\[［〖「『].{1,30}[】\]］〗」』]$/.test(t)) return true;
    if (/[。！？!?；;，,]$/.test(t)) return false;
    if (/^(第[一二三四五六七八九十百零\d]+[章節节部篇卷回])/.test(t)) return true;
    if (/^[一二三四五六七八九十]+[、.．]\S/.test(t) && t.length <= 24) return true;
    if (p.bold && !/[：:]\s*\S/.test(t)) return true;
    return false;
}

export function cleanTitle(t: string): string {
    return t
        .replace(/^#{1,6}\s*/, "")
        .replace(/^第[一二三四五六七八九十百零\d]+[章節节部篇卷回][\s:：、.．]*/, "")
        .replace(/^[一二三四五六七八九十\d]+[、.．)）]\s*/, "")
        .replace(/^[（(]\s*[一二三四五六七八九十\d]+\s*[）)]\s*/, "")
        .replace(/^[【\[［〖「『]\s*/, "")
        .replace(/\s*[】\]］〗」』]$/, "")
        .replace(/[：:]$/, "")
        .trim();
}

const GENERIC_TITLES = new Set([
    "前言", "開頭", "开头", "簡介", "简介", "說明", "说明", "備註", "备注", "目錄", "目录", "序", "序章", "其他", "其它", "補充", "补充",
]);

/** 從標題與內文猜關鍵字：標題詞、括號裡的別名、「姓名／別名：」欄位。最多 6 個。 */
export function guessDocxKeys(title: string, content: string): string[] {
    const keys: string[] = [];
    const add = (raw: string) => {
        const k = raw.replace(/^[\s"'“”‘’《》<>「」『』]+|[\s"'“”‘’《》<>「」『』]+$/g, "").trim();
        if (!k || k.length > 20 || GENERIC_TITLES.has(k)) return;
        if (/^[\d\s\p{P}]+$/u.test(k)) return;
        if (!keys.includes(k)) keys.push(k);
    };
    const base = cleanTitle(title);
    const paren = [...base.matchAll(/[（(]([^）)]{1,30})[）)]/g)].map(m => m[1]);
    const main = base.replace(/[（(][^）)]*[）)]/g, " ");
    main.split(/[、,，/／|｜·&＆]+|\s{1,}|\s*[-—–]\s*/).forEach(add);
    paren.forEach(p => p.split(/[、,，/／|｜]+/).forEach(add));
    const fieldRe = /(?:^|\n)\s*(?:姓名|名字|名稱|名称|全名|本名|別名|别名|外號|外号|暱稱|昵称|稱號|称号|代號|代号|又名|稱呼|称呼)\s*[：:]\s*([^\n]{1,60})/g;
    let m: RegExpExecArray | null;
    while ((m = fieldRe.exec(content))) {
        m[1].split(/[、,，/／|｜;；]+|\s+/).forEach(add);
    }
    return keys.slice(0, 6);
}

let draftSeq = 0;
function draftId(): string {
    draftSeq += 1;
    return `docx-${Date.now().toString(36)}-${draftSeq}`;
}

function makeDraft(title: string, lines: string[]): DocxEntryDraft {
    const content = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    const clean = cleanTitle(title) || content.split("\n")[0].slice(0, 20) || "未命名條目";
    return { id: draftId(), title: clean, keys: guessDocxKeys(title || clean, content).join(", "), content, constant: false };
}

/** 段落 → 世界書草稿。依「出現兩次以上的最淺標題層級」切條目；更深的標題留在內文裡。 */
export function splitDocxIntoEntries(paragraphs: DocxParagraph[], fallbackName: string): DocxWorldBookDraft {
    const levelOf = (p: DocxParagraph): number | undefined => {
        if (!p.text) return undefined;
        if (p.headingLevel !== undefined && p.text.length <= 80) return p.headingLevel;
        return pseudoHeading(p) ? PSEUDO_LEVEL : undefined;
    };
    const counts = new Map<number, number>();
    paragraphs.forEach(p => {
        const l = levelOf(p);
        if (l !== undefined && l > 0) counts.set(l, (counts.get(l) || 0) + 1);
    });
    const levels = [...counts.keys()].sort((a, b) => a - b);
    const splitLevel = levels.find(l => (counts.get(l) || 0) >= 2) ?? levels[0];
    const hasSeparators = paragraphs.some(p => SEPARATOR_RE.test(p.text));

    let name = "";
    const entries: DocxEntryDraft[] = [];
    let title = "";
    let lines: string[] = [];
    let started = false;
    const flush = () => {
        const hasBody = lines.some(l => l.trim());
        if (hasBody) entries.push(makeDraft(title, lines));
        else if (title && !started && !name) name = cleanTitle(title);
        if (hasBody || title) started = started || hasBody;
        title = "";
        lines = [];
    };

    for (const p of paragraphs) {
        const l = levelOf(p);
        if (l === 0) {
            if (!name && entries.length === 0 && !lines.some(x => x.trim())) { name = cleanTitle(p.text); continue; }
        }
        if (SEPARATOR_RE.test(p.text)) { flush(); continue; }
        if (splitLevel !== undefined && l !== undefined && l > 0 && l <= splitLevel) {
            flush();
            title = p.text;
            continue;
        }
        lines.push(p.text);
    }
    flush();

    // 完全沒有標題也沒有分隔線：照空行分段太碎，整份當一條，讓使用者在預覽裡自己拆。
    if (entries.length === 0 && !hasSeparators && splitLevel === undefined) {
        const all = paragraphs.map(p => p.text);
        if (all.some(t => t.trim())) entries.push(makeDraft("", all));
    }

    return { name: name || fallbackName || "匯入的世界書", entries };
}

export async function parseDocxWorldBook(data: ArrayBuffer | Uint8Array, fileName: string): Promise<DocxWorldBookDraft> {
    const paragraphs = await readDocxParagraphs(data);
    return splitDocxIntoEntries(paragraphs, fileName.replace(/\.docx$/i, "").trim());
}

/** 把下一條併進這一條（標題留前一條，內文加上被併那條的標題）。 */
export function mergeDraftWithPrevious(entries: DocxEntryDraft[], index: number): DocxEntryDraft[] {
    if (index <= 0 || index >= entries.length) return entries;
    const prev = entries[index - 1];
    const cur = entries[index];
    const keys = [...new Set([...splitDraftKeys(prev.keys), ...splitDraftKeys(cur.keys)])];
    const merged: DocxEntryDraft = {
        ...prev,
        keys: keys.join(", "),
        content: [prev.content, cur.title ? `${cur.title}\n${cur.content}` : cur.content].filter(Boolean).join("\n\n"),
        constant: prev.constant || cur.constant,
    };
    return [...entries.slice(0, index - 1), merged, ...entries.slice(index + 1)];
}

export function splitDraftKeys(keys: string): string[] {
    return keys.split(/[,，、]/).map(k => k.trim()).filter(Boolean);
}

/** 草稿 → 正式條目；欄位預設與手動新增條目一致。 */
export function draftsToWorldBookEntries(drafts: DocxEntryDraft[]): WorldBookEntry[] {
    const stamp = Date.now();
    return drafts
        .filter(d => d.content.trim() || d.title.trim())
        .map((d, i) => ({
            uid: `wb-entry-${stamp}-${i}`,
            key: splitDraftKeys(d.keys).join(","),
            content: d.content.trim(),
            comment: d.title.trim(),
            use_regex: false,
            disable: false,
            constant: d.constant,
            position: 4,
            depth: 4,
            probability: 100,
            useProbability: false,
            role: 0,
            insertion_order: 50,
        }));
}

let toTW: ((s: string) => string) | null = null;
/** 簡體 → 台灣繁體（OpenCC cn → twp，含台灣用詞）。 */
export async function convertDraftToTraditional(draft: DocxWorldBookDraft): Promise<{ draft: DocxWorldBookDraft; changed: boolean }> {
    if (!toTW) {
        const OpenCC = (await import("opencc-js/cn2t")).default;
        toTW = OpenCC.Converter({ from: "cn", to: "twp" });
    }
    const c = toTW;
    let changed = false;
    const conv = (s: string) => {
        const r = c(s);
        if (r !== s) changed = true;
        return r;
    };
    const next: DocxWorldBookDraft = {
        name: conv(draft.name),
        entries: draft.entries.map(e => ({ ...e, title: conv(e.title), keys: conv(e.keys), content: conv(e.content) })),
    };
    return { draft: next, changed };
}
