// 聊天氣泡絕大多數是一般句子，不必每則都走完整的 Markdown 解析（一則就要好幾毫秒，進房一次 50 則）。
// 只收「解析完一定還是原字」的字元；有任何可能是語法、網址、HTML、實體的字就照原本的走。
const PLAIN_LINE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}A-Za-z0-9\p{Extended_Pictographic}\u200d\ufe0f，。！？、；：（）《》〈〉【】『』…—～·‘’ ,?!']+$/u;

/** 是一般文字就回傳逐行內容（一行對一個換行），否則 null。 */
export function plainBubbleLines(text: string): string[] | null {
    const lines = text.split("\n");
    for (const line of lines) {
        if (!PLAIN_LINE.test(line) || line.startsWith(" ") || line.endsWith(" ")) return null;
    }
    return lines;
}
