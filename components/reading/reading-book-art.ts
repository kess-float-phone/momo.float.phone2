/** 書的圖全部集中在這裡；換圖只改這個檔。spine-01 和 cover-01 是同一本。
 *  圖四周有透明邊（留給影子），所以記下實體在畫布上的位置：畫布寬、高、左、上、實體寬、高。 */
export type Piece = { src: string; shadow: string; ratio: number; frame: { left: string; top: string; width: string; height: string } };
const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
const piece = (name: string, cw: number, ch: number, x: number, y: number, w: number, h: number): Piece => ({
    src: `/art/reading/${name}.webp`,
    shadow: `/art/reading/${name}-shadow.webp`,
    ratio: w / h,
    frame: { left: pct(-x / w), top: pct(-y / h), width: pct(cw / w), height: pct(ch / h) },
});

/** tone：圖還沒下載好時的底色；thick：書脊寬度 px，至少 44 才好點 */
export type BookArt = { tone: string; ink: string; thick: number; spine: Piece; cover: Piece };
export const BOOK_ART: BookArt[] = [
    { tone: "#3b5247", ink: "#f2e2bd", thick: 50, spine: piece("spines/spine-01", 268, 1220, 14, 6, 195, 1080), cover: piece("books/cover-01", 940, 1220, 33, 6, 762, 1080) },
    { tone: "#4f6370", ink: "#f6e9cb", thick: 47, spine: piece("spines/spine-02", 191, 1054, 10, 6, 139, 932), cover: piece("books/cover-02", 775, 1054, 27, 6, 628, 932) },
    { tone: "#a9bdc5", ink: "#33434b", thick: 44, spine: piece("spines/spine-03", 94, 915, 5, 6, 68, 808), cover: piece("books/cover-03", 642, 915, 22, 6, 521, 808) },
    { tone: "#273a48", ink: "#efdcb2", thick: 56, spine: piece("spines/spine-04", 281, 1155, 15, 6, 204, 1022), cover: piece("books/cover-04", 907, 1155, 31, 6, 736, 1022) },
    { tone: "#979080", ink: "#2d2920", thick: 50, spine: piece("spines/spine-05", 163, 843, 9, 6, 118, 744), cover: piece("books/cover-05", 657, 843, 23, 6, 532, 744) },
    { tone: "#d6cebc", ink: "#4c4536", thick: 44, spine: piece("spines/spine-06", 101, 1104, 6, 6, 73, 976), cover: piece("books/cover-06", 802, 1104, 28, 6, 650, 976) },
    { tone: "#ad8078", ink: "#2b1a17", thick: 47, spine: piece("spines/spine-07", 179, 987, 10, 6, 130, 872), cover: piece("books/cover-07", 757, 987, 26, 6, 614, 872) },
    { tone: "#4a413b", ink: "#efdfc0", thick: 53, spine: piece("spines/spine-08", 219, 894, 12, 6, 159, 790), cover: piece("books/cover-08", 707, 894, 25, 6, 573, 790) },
];
export const BOOKEND_ART = piece("spines/bookend", 503, 488, 18, 6, 407, 428);
/** 翻開的書：左半是封面內側，右半是紙頁 */
export const OPEN_BOOK_ART = "/art/reading/spines/open-book.webp";

/** 用書的 id 固定算出顏色、高度、厚度，重開不會變。 */
export function bookBuild(id: string) {
    let hash = 2166136261;
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) >>> 0;
    hash = (hash ^ (hash >>> 13)) >>> 0;
    const art = BOOK_ART[hash % BOOK_ART.length];
    return {
        art,
        /** 佔最高那本的比例 */
        tall: 0.76 + ((hash >>> 5) % 9) * 0.03,
        thick: art.thick + ((hash >>> 11) % 3) * 2,
    };
}

/** 直排書名放得下幾個字；半形字約佔半格 */
export function spineTitle(title: string) {
    const width = (char: string) => char.charCodeAt(0) < 256 ? 0.56 : 1;
    let length = 0;
    let text = "";
    for (const char of title.trim()) {
        if (length + width(char) > 23) { text += "…"; length += 1; break; }
        text += char;
        length += width(char);
    }
    const lines = length > 12 && /[\s⺀-鿿]/.test(text) ? 2 : 1; // 一整個英文長字不折行，直接縮小
    // 兩行時中文以外的字不能從中間斷，多留一點
    return { text, lines, slots: Math.max(5, lines === 2 ? length / 2 + 2 : length + 0.5) };
}
