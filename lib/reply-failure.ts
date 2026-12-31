// lib/reply-failure.ts — 聊天裡沒回成的那一行（畫面是「沒收到回覆 · 重新生成」）：同一時間只留最新的一行。
import { isReplyFailure, isReplyFailureLine } from "./chat-line-notes";
import { deleteChatMessagesByIds, loadChatMessages, pushChatMessage, type ChatMessage } from "./chat-storage";
import { withoutSecrets } from "./plain-error";
import { rawErrorMessage } from "./provider-error-text";
import { loadApiConfigs } from "./settings-storage";

export { isReplyFailure, isReplyFailureLine };

/** 他上一次說話之後留下的失敗說明 */
export function openReplyFailures(sessionId: string): string[] {
    const all = loadChatMessages(sessionId);
    const since = all.map(item => item.role).lastIndexOf("assistant");
    return all.slice(since + 1).filter(isReplyFailure).map(item => item.id);
}

/** 要留下來給她看的原始錯誤：她填過的金鑰和常見的金鑰樣式都遮掉 */
export function failureDetail(error: unknown): string | undefined {
    if (error === undefined) return undefined;
    const masked = loadApiConfigs().reduce((text, config) => withoutSecrets(text, config.apiKey), rawErrorMessage(error));
    return masked.slice(0, 2000) || undefined;
}

/** 記一行失敗；前面還留著的那行換掉，不累積。dropped 是換掉的那幾行 */
export function pushReplyFailure(sessionId: string, content: string, mediaType?: "tool_notice", error?: unknown): { message: ChatMessage; dropped: string[] } {
    const dropped = openReplyFailures(sessionId);
    if (dropped.length) deleteChatMessagesByIds(sessionId, dropped);
    const noticeDetail = failureDetail(error);
    return { message: pushChatMessage({ sessionId, role: "system", content, ...(mediaType ? { mediaType } : {}), ...(noticeDetail ? { noticeDetail } : {}) }), dropped };
}

/** 失敗那行現在按得到「重新生成」嗎：它後面沒有人再說話才算 */
export function failureToRetry<T extends Pick<ChatMessage, "id" | "role" | "content" | "mediaType" | "toolExecutionId">>(messages: readonly T[]): T | null {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (isReplyFailure(messages[i])) return messages[i];
        if (messages[i].role !== "system") return null;
    }
    return null;
}
