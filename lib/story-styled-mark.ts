/**
 * 幫有寫 style 的標籤補上 data-styled，樣式表改認這個記號。
 *
 * 樣式表裡只要有「[style] > 任意子元素」這種寫法，Chrome 就會在任何元素的行內樣式一變時，
 * 把它底下整棵重算一次（桌面滑頁每一格都重算四百多個元素），所以不能直接寫 [style]。
 */
export function markStyledTags(html: string): string {
    return html.replace(/<[a-z](?:"[^"]*"|'[^']*'|[^"'<>])*>/gi, tag =>
        tag.replace(/"[^"]*"|'[^']*'|\sstyle\s*=/gi, part => (/^["']/.test(part) ? part : ` data-styled${part}`)));
}
