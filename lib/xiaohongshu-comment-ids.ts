// 小紅書評論編號：模型用「評論N」指本次新生成的第 N 條，存檔時換成不會撞號的真實 ID。

export const GENERATED_COMMENT_REF_PREFIX = "__generated_comment_";

/** 解析時先記成「本次第 N 條」，等真正寫入時再換成實際 ID。 */
export function toGeneratedCommentRef(localNumber: number | string): string {
    return `${GENERATED_COMMENT_REF_PREFIX}${Number(localNumber)}`;
}

function parseGeneratedCommentRef(value: string | undefined): number | null {
    if (!value || !value.startsWith(GENERATED_COMMENT_REF_PREFIX)) return null;
    const n = Number(value.slice(GENERATED_COMMENT_REF_PREFIX.length));
    return Number.isFinite(n) ? n : null;
}

export type CommentIdPlan = { id: string; replyToCommentId?: string };

/**
 * 為本次新評論配 ID，並把「回覆本次第 N 條」換成那條的實際 ID。
 * - 新 ID 接在這則筆記現有最大編號之後，且避開所有已存在的 ID（刪過評論也不會撞號）。
 * - 對不上的本次編號（被剪掉、內容空白或寫錯）改掛 fallback，沒有就當一般評論。
 * - 其他回覆 ID（從上下文複製的真實 ID）原樣保留。
 */
export function planXiaohongshuCommentIds(
    noteId: string,
    existingIds: readonly string[],
    comments: ReadonlyArray<{ localNumber?: number; replyToCommentId?: string }>,
    fallbackReplyToCommentId?: string,
): CommentIdPlan[] {
    const used = new Set(existingIds);
    const prefix = `${noteId}_comment_`;
    let next = 1;
    for (const id of existingIds) {
        if (!id.startsWith(prefix)) continue;
        const n = Number(id.slice(prefix.length));
        if (Number.isInteger(n) && n >= next) next = n + 1;
    }
    const ids = comments.map(() => {
        while (used.has(`${prefix}${next}`)) next += 1;
        const id = `${prefix}${next}`;
        used.add(id);
        next += 1;
        return id;
    });
    const byLocalNumber = new Map<number, string>();
    comments.forEach((comment, index) => {
        if (typeof comment.localNumber === "number" && !byLocalNumber.has(comment.localNumber)) {
            byLocalNumber.set(comment.localNumber, ids[index]);
        }
    });
    return comments.map((comment, index) => {
        const generated = parseGeneratedCommentRef(comment.replyToCommentId);
        if (generated === null) return { id: ids[index], replyToCommentId: comment.replyToCommentId };
        const target = byLocalNumber.get(generated);
        const replyToCommentId = target && target !== ids[index] ? target : fallbackReplyToCommentId;
        return { id: ids[index], replyToCommentId };
    });
}
