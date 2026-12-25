// lib/reading-line-wrap.ts — 閱讀分頁用的斷行（逐字量寬，不靠瀏覽器排版）

// 不能放行首：句讀、收尾引號括號；不能放行尾：開頭引號括號。
const NO_LINE_START = new Set("，。、；：！？,.;:!?…·」』）】》〉〕］｝)]}”’％%～");
const NO_LINE_END = new Set("「『（【《〈〔［｛([{“‘");

/** 標點不落在行首：把前一個字一起帶到下一行。連續標點最多往回帶 3 個字，免得一行變太短。 */
export function wrapTextToLines(text: string, maxWidth: number, measure: (text: string) => number, firstLineOffset = 0): string[] {
    if (!text) return [""];

    const lines: string[] = [];
    let current: string[] = [];

    for (const char of Array.from(text)) {
        const lineLimit = lines.length === 0 ? Math.max(1, maxWidth - firstLineOffset) : maxWidth;
        if (current.length > 0 && measure(current.join("") + char) > lineLimit) {
            let carry = 0;
            let head = char;
            while (carry < 3 && carry < current.length - 1
                && (NO_LINE_START.has(head) || NO_LINE_END.has(current[current.length - 1 - carry]))) {
                carry += 1;
                head = current[current.length - carry];
            }
            // 往回帶了還是找不到合適的斷點，就照原本的位置斷
            if (NO_LINE_START.has(head)) carry = 0;
            const moved = carry > 0 ? current.splice(-carry) : [];
            lines.push(current.join(""));
            current = [...moved, char];
        } else {
            current.push(char);
        }
    }

    if (current.length > 0) lines.push(current.join(""));
    return lines.length > 0 ? lines : [""];
}
