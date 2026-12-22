// lib/real-world/chat-hint.ts — 私聊的「### 現實世界」系統訊息：組字與放置。純函式，不碰儲存。
// 這段以前夾在 {{customAppRichMediaDirectives}} 巨集裡，只有放了巨集的預設條目才看得到；
// 現在由聊天引擎在組裝後獨立放一則，所有非群聊模式都有。

export const REAL_WORLD_HEADING = "### 現實世界";
const NOW_HEADINGS = ["### 此刻", "### 現實\n"];

type SystemLikeMessage = { role: string; content: unknown };

/** 組出一則現實世界訊息：先列設定行，再接各段（語氣範本、一起聽、一起看、用語、語言）。全空回空字串。 */
export function composeRealWorldMessage(lines: string[], blocks: string[]): string {
    const cleanLines = lines.map(line => line.trim()).filter(Boolean);
    const cleanBlocks = blocks.map(block => block.trim()).filter(Boolean);
    if (!cleanLines.length && !cleanBlocks.length) return "";
    const parts = [REAL_WORLD_HEADING];
    if (cleanLines.length) parts.push(cleanLines.map(line => `- ${line}`).join("\n"));
    const head = parts.join("\n");
    return cleanBlocks.length ? `${head}\n\n${cleanBlocks.join("\n\n")}` : head;
}

function isNowBlock(message: SystemLikeMessage): boolean {
    return message.role === "system"
        && typeof message.content === "string"
        && NOW_HEADINGS.some(heading => (message.content as string).startsWith(heading));
}

/** 已經有一則系統訊息帶著現實世界標題（例如預設裡還留著舊內容）就不再放。 */
export function hasRealWorldMessage(messages: SystemLikeMessage[]): boolean {
    return messages.some(message => message.role === "system"
        && typeof message.content === "string"
        && message.content.includes(REAL_WORLD_HEADING));
}

/**
 * 把現實世界訊息放進訊息列：有「此刻」段就放在它前面，沒有就接在最後。
 * 已經有了就不重複放。回傳是否有放進去。
 */
export function insertRealWorldMessage<T extends SystemLikeMessage>(messages: T[], content: string, make: (content: string) => T): boolean {
    if (!content.trim() || hasRealWorldMessage(messages)) return false;
    const nowIndex = messages.findIndex(isNowBlock);
    const message = make(content);
    if (nowIndex >= 0) messages.splice(nowIndex, 0, message);
    else messages.push(message);
    return true;
}
