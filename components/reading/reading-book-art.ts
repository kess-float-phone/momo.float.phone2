/** 書的圖全部集中在這裡；換圖只改這個檔。spine-01 和 cover-01 是同一本。
 *  圖四周有透明邊（留給影子），所以記下實體在畫布上的位置：畫布寬、高、左、上、實體寬、高。 */
export type Piece = { src: string; shadow: string; ratio: number; tall: number; frame: { left: string; top: string; width: string; height: string } };
const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
const piece = (name: string, cw: number, ch: number, x: number, y: number, w: number, h: number): Piece => ({
    src: `/art/reading/${name}.webp`,
    shadow: `/art/reading/${name}-shadow.webp`,
    ratio: w / h,
    /** 原圖高度，最高的 spine-01 是 1 */
    tall: h / 1080,
    frame: { left: pct(-x / w), top: pct(-y / h), width: pct(cw / w), height: pct(ch / h) },
});

/** tone：圖還沒下載好時的底色。書脊的高矮厚薄照原圖比例，不拉變形；
 *  bright：原圖偏暗、深色書名讀不清楚的提亮一點 */
export type BookArt = { tone: string; ink: string; bright?: number; spine: Piece; cover: Piece };
export const BOOK_ART: BookArt[] = [
    { tone: "#3b5247", ink: "#e8cc93", spine: piece("spines/spine-01", 268, 1220, 14, 6, 195, 1080), cover: piece("books/cover-01", 940, 1220, 33, 6, 762, 1080) },
    { tone: "#4f6370", ink: "#ecd29c", spine: piece("spines/spine-02", 191, 1054, 10, 6, 139, 932), cover: piece("books/cover-02", 775, 1054, 27, 6, 628, 932) },
    { tone: "#a9bdc5", ink: "#1b2a32", bright: 1.1, spine: piece("spines/spine-03", 94, 915, 5, 6, 68, 808), cover: piece("books/cover-03", 642, 915, 22, 6, 521, 808) },
    { tone: "#273a48", ink: "#e6c98e", spine: piece("spines/spine-04", 281, 1155, 15, 6, 204, 1022), cover: piece("books/cover-04", 907, 1155, 31, 6, 736, 1022) },
    { tone: "#a39c8b", ink: "#26221a", bright: 1.1, spine: piece("spines/spine-05", 163, 843, 9, 6, 118, 744), cover: piece("books/cover-05", 657, 843, 23, 6, 532, 744) },
    { tone: "#d6cebc", ink: "#3b3527", spine: piece("spines/spine-06", 101, 1104, 6, 6, 73, 976), cover: piece("books/cover-06", 802, 1104, 28, 6, 650, 976) },
    { tone: "#c08f86", ink: "#2c1613", bright: 1.2, spine: piece("spines/spine-07", 179, 987, 10, 6, 130, 872), cover: piece("books/cover-07", 757, 987, 26, 6, 614, 872) },
    { tone: "#4a413b", ink: "#e8cd97", spine: piece("spines/spine-08", 219, 894, 12, 6, 159, 790), cover: piece("books/cover-08", 707, 894, 25, 6, 573, 790) },
];
export const BOOKEND_ART = piece("spines/bookend", 503, 488, 18, 6, 407, 428);
/** 窗光落在書上的明暗，跟牆面底圖 shelf.webp 同一個構圖、同一種 cover 對位 */
export const WINDOW_LIGHT_ART = "/art/reading/window-light.webp";
export const WALL_SIZE = { width: 1290, height: 2795 };
/** 翻開的書：左半是封面內側，右半是紙頁 */
export const OPEN_BOOK_ART = "/art/reading/spines/open-book.webp";

/** 半形字約佔半格 */
const charWidth = (char: string) => char.charCodeAt(0) < 256 ? 0.56 : 1;
const titleLength = (title: string) => [...title.trim()].reduce((sum, char) => sum + charWidth(char), 0);

// 有的書名放不進細書脊：長的只從放得下的裡面挑
const THIN = 0.1;
const FITS = {
    short: BOOK_ART,
    medium: BOOK_ART.filter(art => art.spine.ratio > THIN),
    long: BOOK_ART.filter(art => art.spine.ratio > 0.17),
};

/** 用書名固定算出顏色、高度、厚度，同一本書每次都一樣。 */
export function bookBuild(title: string) {
    let hash = 25087387; // 起始值挑過：設計圖上那八本會對到圖上的顏色
    for (const char of title.trim()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) >>> 0;
    hash = (hash ^ (hash >>> 13)) >>> 0;
    const length = titleLength(title);
    const choices = length > 15 ? FITS.long : length > 9 ? FITS.medium : FITS.short;
    const art = choices[hash % choices.length];
    const thin = art.spine.ratio < THIN;
    // 高矮照原圖，同一款再差一點點，兩本才不會一樣高；厚度跟著等比
    const tall = art.spine.tall * (0.94 + ((hash >>> 6) % 7) * 0.01);
    return { art, thin, tall, ratio: art.spine.ratio * (0.97 + ((hash >>> 12) % 4) * 0.03) };
}

/** 架上最高的那本多高：照寬度，螢幕矮就跟著矮（room 是板子到搜尋列的距離）。 */
export const tallestBook = (width: number, room: number) => Math.min(width * 0.72, room - 14);

/** 照原本的順序放，只在同色或兩本細書剛好相鄰時，把後面的一本往前挪。 */
export function arrangeBooks<T extends { title: string }>(books: T[]): T[] {
    const rest = books.map(book => ({ book, build: bookBuild(book.title) }));
    const placed: typeof rest = [];
    while (rest.length) {
        const last = placed[placed.length - 1]?.build;
        const clash = (build: typeof rest[number]["build"]) => last ? (build.art === last.art ? 2 : 0) + (build.thin && last.thin ? 1 : 0) : 0;
        let pick = 0;
        for (let i = 1; i < rest.length && clash(rest[pick].build); i++) if (clash(rest[i].build) < clash(rest[pick].build)) pick = i;
        placed.push(...rest.splice(pick, 1));
    }
    return placed.map(item => item.book);
}

/** 直排書名放得下幾個字；短的字距放開，長的收緊排兩行 */
export function spineTitle(title: string) {
    let length = 0;
    let text = "";
    for (const char of title.trim()) {
        if (length + charWidth(char) > 25) { text += "…"; length += 1; break; }
        text += char;
        length += charWidth(char);
    }
    const lines = length > 15 && /[\s⺀-鿿]/.test(text) ? 2 : 1; // 一整個英文長字不折行，直接縮小
    const airy = length <= 7;
    // 兩行時英文字不能從中間斷，多留一點
    return { text, lines, airy, slots: lines === 2 ? length / 2 + 2 : airy ? length * 1.28 : length + 0.4 };
}
