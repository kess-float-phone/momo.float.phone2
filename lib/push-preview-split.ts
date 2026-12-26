// 離線推送的彈窗預覽分條：復刻 rich-message-parser.parseAIResponse 的
// 狀態值剝離 → [狀態列]/[內心] 剝離 → 雙空行分條 三步（純文本層面）。
// 只用於推送橫幅文案；聊天記錄的正式落賬仍由客戶端走完整 parseAIResponse。
// 保持零瀏覽器依賴：Netlify Function 與客戶端共享 import。

import { parseStateValues } from "./state-value-parser";

function stripBracketBlock(text: string, tag: string): string {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return text.replace(new RegExp(`\\[${escaped}\\]([\\s\\S]*?)\\[\\/${escaped}\\]`, "g"), "");
}

/** 常見富媒體標記 → 彈窗友好文案；與 parseAndSaveResponse 的橫幅口徑對齊。 */
function humanizeSegment(segment: string): string {
    const marker = segment.match(/^\[([^\][：:]{1,12})[：:]([\s\S]*?)\]$/);
    if (!marker) return segment;
    const kind = marker[1];
    if (/表情包/.test(kind)) return "[表情包]";
    if (/圖片|照片|圖片描述/.test(kind)) return `發了一張照片: ${marker[2].slice(0, 40)}`;
    if (/語音/.test(kind)) return "[語音]";
    if (/紅包/.test(kind)) return "[紅包]";
    if (/轉賬|轉帳/.test(kind)) return "[轉賬]";
    if (/位置/.test(kind)) return "[位置]";
    if (/拍一拍|拍了拍/.test(kind)) return "拍了拍你";
    if (/語音通話/.test(kind)) return "發起了語音通話";
    if (/視訊通話/.test(kind)) return "發起了視訊通話";
    return segment;
}

/** 拆出推送彈窗用的每條文案（已剝狀態列/內心/狀態值，雙空行分條）。 */
export function splitResponseForPushPreview(rawText: string): string[] {
    let text = parseStateValues(rawText).cleanText;
    text = stripBracketBlock(text, "狀態列");
    text = stripBracketBlock(text, "內心");
    text = text.replace(/\n{3,}/g, "\n\n").trim();
    return text
        .split(/\n\n+/)
        .map(segment => humanizeSegment(segment.trim()))
        .map(segment => segment.replace(/\s+/g, " ").trim())
        .filter(Boolean);
}
