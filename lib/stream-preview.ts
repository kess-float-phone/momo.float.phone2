// lib/stream-preview.ts
// 流式生成預覽的文本淨化：AI 回覆裡混著富媒體指令（[狀態列]/[內心]/[照片]）、
// 工具標籤（[執行動作]/[獲取指令]）等不直接給使用者看的協議內容。流式增量是碎片，
// 標籤可能未閉合，所以這裡做的是「冪等淨化」——對完整累積文本反覆應用也安全：
// 已經剝掉的不會再剝，未閉合的標籤殘留會在下一批增量到來時隨全文重算被清掉。

import { stripTextToolDirectives } from "./text-tool-protocol";
import { splitChatLines, splitParagraphs } from "./chat-bubble-split";

const TOOL_DIRECTIVE_START_RE = /\[[^\]\r\n]*?(?:執行動作|獲取指令|獲取工具|工具呼叫)\s*[:：]/;
const MEDIA_DIRECTIVE_RE = /\[(?:代付請求|音樂分享|語音條|表情包|照片|紅包|轉賬|轉帳|位置|名片|音樂|禮物)\s*[:：][^\]\r\n]*\]/g;
const INCOMPLETE_MEDIA_DIRECTIVE_RE = /\[(?:代付請求|音樂分享|語音條|表情包|照片|紅包|轉賬|轉帳|位置|名片|音樂|禮物)\s*[:：][^\]\r\n]*$/g;

/** 按標籤名剝掉 <tag>…</tag> 整塊（含未閉合的 <tag>…直到結尾），供思維鏈/摘要類
 *  配置型標籤在預覽階段隱藏。冪等：已剝淨的文本重複呼叫無變化。 */
export function stripXmlTagBlocks(text: string, tags: readonly string[]): string {
    let result = text;
    for (const tag of tags) {
        const trimmed = tag.trim();
        if (!trimmed) continue;
        const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        result = result.replace(new RegExp(`<${escaped}>[\\s\\S]*?</${escaped}>`, "gi"), "");
        // 流式碎片階段標籤未閉合：從開標籤起全部隱藏，等閉合後隨全文重算恢復正文
        result = result.replace(new RegExp(`<${escaped}>[\\s\\S]*$`, "gi"), "");
    }
    return result;
}

/** 按字面量刪除文本片段（預設 strip_texts）。與引擎 stripPresetTexts 同語義：
 *  純 split/join，不走正則。預覽側供「先清洗原文再解析」使用，保證與最終清洗順序一致。 */
export function stripLiteralTexts(text: string, literals: readonly string[]): string {
    let result = text;
    for (const literal of literals) {
        if (literal) result = result.split(literal).join("");
    }
    return result;
}

/** 按空行把淨化後的預覽文本切成「一段一條」，與最終解析（parseAIResponse 的
 *  \n\n+ 分段規則）同源：已經出現空行的段落在生成過程中即可定型為獨立氣泡，
 *  只有最後一段仍在打字。段內單換行跟最終結果用同一份規則（splitChatLines）。cleanStreamText 已把 3+ 連續換行壓成空行，這裡直接切。 */
export function splitStreamPreviewSegments(text: string): string[] {
    const segments = splitParagraphs(text);
    return segments.flatMap((seg, i) => splitChatLines(seg, i === segments.length - 1));
}

/** 剝掉不在氣泡正文裡展示的協議標籤，保留對話正文（含群聊 [角色名]: 字首）。
 *  stripXmlTags：額外剝掉的配置型 XML 標籤塊（如預設的線上思維鏈標籤）；
 *  stripLiterals：按字面量直接刪除的文本片段（預設 strip_texts，與引擎最終清洗對齊）。
 *  兩者都由呼叫方按當前會話生效的預設傳入——淨化器本身不猜協議標籤名。 */
export function cleanStreamText(raw: string, options?: { stripXmlTags?: readonly string[]; stripLiterals?: readonly string[] }): string {
    if (!raw) return "";
    let text = raw;
    if (options?.stripXmlTags?.length) text = stripXmlTagBlocks(text, options.stripXmlTags);
    if (options?.stripLiterals?.length) text = stripLiteralTexts(text, options.stripLiterals);
    // 成對富媒體塊整塊剝掉
    text = text.replace(/\[狀態列\][\s\S]*?\[\/狀態列\]/gi, "");
    text = text.replace(/\[內心\][\s\S]*?\[\/內心\]/gi, "");
    // 單邊開標籤（還沒閉合）也剝掉，避免預覽裡露出協議殘片
    text = text.replace(/\[狀態列\][\s\S]*?$/gi, "");
    text = text.replace(/\[內心\][\s\S]*?$/gi, "");
    // 工具指令引數允許巢狀陣列、括號及字串裡的 ]，複用專案統一解析器，不能用 [^]] 截斷。
    text = stripTextToolDirectives(text);
    const incompleteTool = text.match(TOOL_DIRECTIVE_START_RE);
    if (incompleteTool?.index !== undefined) text = text.slice(0, incompleteTool.index);
    // 富媒體完整標籤顯示為附件佔位；尚未閉合時也隱藏協議正文。
    text = text.replace(MEDIA_DIRECTIVE_RE, "📎 ");
    text = text.replace(INCOMPLETE_MEDIA_DIRECTIVE_RE, "📎 ");
    // 引用殼只隱藏標籤，保留後面的實際回覆。
    text = text.replace(/\[引用\s*[:：][^\]\r\n]*\]/g, "");
    text = text.replace(/\[引用\s*[:：][^\]\r\n]*$/g, "");
    // 動作標籤（朋友圈/發帖/靜默等）與拍一拍通知不進入正文預覽。
    text = text.replace(/\[(?:發朋友圈|發微博|發帖|靜默|骰子|領取紅包|拒收紅包|接受轉賬|領取轉賬|拒收轉賬|接受轉帳|領取轉帳|拒收轉帳|接受代付|拒絕代付)[^\]\r\n]*\]/g, "");
    text = text.replace(/\[[^\]\r\n]{0,32}拍了拍[^\]\r\n]*\]/g, "");
    // 行內狀態值支援中文欄位名，同時保留群聊的 [角色名]: 字首。
    text = text.replace(/\[[^\]\r\n：:]{1,24}\s*[:：]\s*-?\d+(?:\.\d+)?\s*\]/g, "");
    // 壓縮多餘空行
    text = text.replace(/\n{3,}/g, "\n\n").trim();
    return text;
}
