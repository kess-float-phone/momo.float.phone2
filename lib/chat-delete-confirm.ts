// 聊天裡「刪除」「刪除以下」「重試以下」按下去之前的確認文字：說清楚會刪幾則、能不能復原。
// 只負責文字，刪哪些由呼叫端決定。

export type ChatDeleteKind = "one" | "below" | "retry" | "call" | "offline-one" | "offline-below" | "offline-retry";

export type ChatDeletePrompt = { title: string; message: string; confirmLabel: string };

/** total：實際會刪的筆數；hidden：其中畫面上看不到的紀錄（工具紀錄等） */
export function describeChatDelete(kind: ChatDeleteKind, total: number, hidden = 0): ChatDeletePrompt {
    const extra = hidden > 0 ? `（含 ${hidden} 則畫面上看不到的紀錄）` : "";
    switch (kind) {
        case "one":
            return {
                title: "刪除這則訊息？",
                message: total > 1 ? `會刪除 ${total} 則${extra}，刪除後無法復原。` : "刪除後無法復原。",
                confirmLabel: "刪除",
            };
        case "below":
            return {
                title: total > 1 ? "刪除這則和後面全部？" : "刪除這則訊息？",
                message: `會刪除 ${total} 則訊息${extra}，刪除後無法復原。`,
                confirmLabel: "刪除",
            };
        case "retry":
            return {
                title: "從這則重新產生？",
                message: `這則和後面共 ${total} 則訊息${extra}會先刪除，再重新產生。刪除後無法復原。`,
                confirmLabel: "刪除並重試",
            };
        case "call":
            return {
                title: "刪除這通通話紀錄？",
                message: `會刪除通話裡的 ${total} 則紀錄，刪除後無法復原。`,
                confirmLabel: "刪除",
            };
        case "offline-one":
            return {
                title: "刪除這一段？",
                message: "你寫的和對方的回覆會一起刪除，刪除後無法復原。",
                confirmLabel: "刪除",
            };
        case "offline-below":
            return {
                title: total > 1 ? "刪除這段和後面全部？" : "刪除這一段？",
                message: `會刪除 ${total} 段，你寫的和對方的回覆都包含在內，刪除後無法復原。`,
                confirmLabel: "刪除",
            };
        case "offline-retry":
            return {
                title: "從這段重新產生？",
                message: `這段和後面共 ${total} 段會換成重新產生的一段，成功後原本的無法復原。`,
                confirmLabel: "重試",
            };
    }
}

/** 「重試以下」只重寫最後一次回覆時不用問；後面還有使用者自己說的話才問 */
export function retryNeedsConfirm(messages: { id: string; role: string }[], targetId: string): boolean {
    const index = messages.findIndex(message => message.id === targetId);
    return index >= 0 && messages.slice(index + 1).some(message => message.role === "user");
}
