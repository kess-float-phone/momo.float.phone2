// 擋住自訂 App 的無限回覆迴圈：App 在 chat.message.created 裡呼叫 chat.requestReply，
// 角色回覆又觸發 chat.message.created……這裡把「App 要求的回覆」標記起來，
// 那段回覆不再通知背景 App，直到使用者自己再傳訊息。

export const APP_REPLY_CHAIN_TTL_MS = 10 * 60_000;

type ChainMessage = { role?: string; origin?: string; sessionId?: string };

export type AppReplyChainGuard = {
    /** 有 App 對這個對話要求了回覆 */
    markAppRequested: (sessionId: string, now?: number) => void;
    /** 這則新訊息要不要通知背景 App */
    shouldDispatch: (message: ChainMessage, now?: number) => boolean;
};

export function createAppReplyChainGuard(ttlMs: number = APP_REPLY_CHAIN_TTL_MS): AppReplyChainGuard {
    const marked = new Map<string, number>();
    return {
        markAppRequested(sessionId, now = Date.now()) {
            if (sessionId) marked.set(sessionId, now);
        },
        shouldDispatch(message, now = Date.now()) {
            const sessionId = message.sessionId;
            if (!sessionId) return false;
            // App 自己寫進來的訊息不再回頭通知 App。
            if (message.origin === "custom_app_background" || message.origin === "custom_app") return false;
            if (message.role === "user") {
                // 使用者親自傳的訊息：解除標記，正常通知。
                marked.delete(sessionId);
                return true;
            }
            const markedAt = marked.get(sessionId);
            if (markedAt !== undefined && now - markedAt < ttlMs) return false;
            if (markedAt !== undefined) marked.delete(sessionId);
            return true;
        },
    };
}
