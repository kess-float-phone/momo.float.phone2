// lib/chat-bubble-split.ts — 線上聊天：同一段裡的單換行也拆成下一個氣泡。
// 提示詞要求多條訊息用空行分開，但模型常只給單換行，幾句話就黏在同一個氣泡裡。
// 只處理已經拿掉狀態列、內心、富媒體標記之後的純文字；本來就該放在一起的內容整段保留。
// 線下、劇情、閱讀不走這裡。最終結果與生成中的預覽共用同一份規則。

/** 行數太多多半是長文或清單，不拆成一大串氣泡 */
const MAX_LINES = 16;

const KEEP_WHOLE: readonly RegExp[] = [
    /\x00|```|~~~/, // HTML 佔位、程式碼區塊
    /<\/?[a-z][^>]*>|<!--/i, // HTML、自訂標籤
    /^\s*(?:[*+]\s+\S|[-•‧▪●○◆◇·・]\s*(?![-_~\w]{0,3}-)\S|\d{1,2}[.)、．]\s*(?!\d)\S|[（(]?[一二三四五六七八九十]{1,2}[、）)]|[①-⑳]|#{1,6}\s|>\s|\|)/m, // 清單、標題、引言、表格
    /[♪♫♬]/, // 歌詞
];

/** 沒收尾的括號或引號：下一行還是同一句 */
const PAIRS: ReadonlyArray<readonly [string, string]> = [["（", "）"], ["[", "]"], ["【", "】"], ["「", "」"], ["『", "』"], ["《", "》"], ["“", "”"]];
const count = (text: string, char: string) => text.split(char).length - 1;
/** 「：（」這種難過的表情不是括號 */
const isOpen = (raw: string) => {
    const text = raw.replace(/[：:][（(]+/g, "");
    return PAIRS.some(([open, close]) => count(text, open) > count(text, close)) || count(text, "**") % 2 === 1;
};

/** 每行差不多長、行尾沒有句點的四行以上：詩或歌詞 */
function looksLikeVerse(lines: readonly string[]): boolean {
    if (lines.length < 4) return false;
    const lengths = lines.map(line => Array.from(line.replace(/[，。、！？,.!?\s]/g, "")).length);
    return Math.min(...lengths) >= 5 && Math.max(...lengths) - Math.min(...lengths) <= 1;
}

/** 平均每行超過這麼多字，是番外或長文的段落，不是一句一句傳的訊息 */
const PROSE_AVERAGE = 45;

const isKeyValue = (line: string) => /^[^：:，。！？\s]{1,8}[：:]\s*\S/.test(line);

/** 這幾行要不要拆；typing 時最後一行還沒寫完，不拿它下結論。 */
function shouldSplit(lines: readonly string[], typing: boolean): boolean {
    if (lines.length > MAX_LINES) return false;
    const settled = typing ? lines.slice(0, -1) : lines;
    if (settled.reduce((sum, line) => sum + Array.from(line).length, 0) > settled.length * PROSE_AVERAGE) return false;
    // 雙語「原文|譯文」：每行各自成對才拆，原文和譯文各寫好幾行的要留在一起
    const paired = settled.filter(line => /[|｜]/.test(line)).length;
    if (paired > 0 && paired < settled.length) return false;
    if (/^[【[][^】\]]+[】\]]$/.test(lines[0])) return false; // 第一行是標題的區塊
    if (lines.every(isKeyValue)) return false; // 地址：…／電話：…
    return !looksLikeVerse(lines);
}

/** 用空行分段；程式碼區塊裡的空行不算，整塊留在一起。 */
export function splitParagraphs(text: string): string[] {
    const out: string[] = [];
    let block = "";
    for (const part of text.split(/\n\n+/)) {
        block = block ? `${block}\n\n${part}` : part;
        if (count(block, "```") % 2 === 1) continue;
        out.push(block);
        block = "";
    }
    if (block) out.push(block);
    return out.map(part => part.trim()).filter(Boolean);
}

export function splitChatLines(segment: string, typing = false): string[] {
    const text = segment.trim();
    if (!text) return [];
    if (!text.includes("\n") || KEEP_WHOLE.some(rule => rule.test(text))) return [text];
    // 括號、引號還沒關上的行接在一起
    const lines: string[] = [];
    let joined = "";
    for (const raw of text.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        joined = joined ? `${joined}\n${line}` : line;
        if (isOpen(joined)) continue;
        lines.push(joined);
        joined = "";
    }
    if (joined) lines.push(joined);
    return lines.length > 1 && shouldSplit(lines, typing) ? lines : [text];
}
