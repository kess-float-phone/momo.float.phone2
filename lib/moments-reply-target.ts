// lib/moments-reply-target.ts
// 朋友圈回覆時，把 [回覆 "評論片段"]內容[/回覆] 對到「這一條」朋友圈的評論。
// 以前這種寫法交給通用動作處理，會在他看得到的所有朋友圈裡找最新一則含這幾個字的評論，
// 片段短（「哈哈」「好」）時常常回到別條朋友圈、甚至回到自己的留言下面。

import { compareTime } from "./time-order";

export type ScopedComment = { id: string; content: string; createdAt: string };

const QUOTES = /[\u201C\u201D\u2018\u2019\u300C\u300D\u300E\u300F'＂＇]/g;
const normalize = (s: string) => s.replace(QUOTES, "\"").replace(/\s+/g, " ").trim();
const unwrap = (s: string) => {
    const t = normalize(s);
    return t.length >= 2 && t.startsWith("\"") && t.endsWith("\"") ? t.slice(1, -1).trim() : t;
};

/** 快照裡的編號：照時間排序的 c1、c2…（和 buildMomentUiSnapshot 一樣） */
export function commentLabels(comments: ScopedComment[]): Map<string, string> {
    const map = new Map<string, string>();
    [...comments].sort((a, b) => compareTime(a.createdAt, b.createdAt)).forEach((c, i) => map.set(`c${i + 1}`, c.id));
    return map;
}

/** 片段或編號（c3）對到哪一則評論；先找這次的新互動，再找其他，各自從新到舊。 */
export function resolveScopedComment<T extends ScopedComment>(target: string, comments: T[], preferIds: string[] = []): T | null {
    const key = unwrap(target);
    if (!key) return null;
    const label = /^\[?(c\d+)\]?$/i.exec(key);
    if (label) {
        const id = commentLabels(comments).get(label[1].toLowerCase());
        return comments.find(c => c.id === id) ?? null;
    }
    const prefer = new Set(preferIds);
    const newestFirst = [...comments].sort((a, b) => compareTime(b.createdAt, a.createdAt));
    const ordered = [...newestFirst.filter(c => prefer.has(c.id)), ...newestFirst.filter(c => !prefer.has(c.id))];
    // 一模一樣的那則優先：「好」不該接到「不好」
    return ordered.find(c => unwrap(c.content) === key) ?? ordered.find(c => normalize(c.content).includes(key)) ?? null;
}

/**
 * 從回覆文字裡取出所有 [回覆 "片段"]內容[/回覆]（片段要有引號，或是 c3 這種編號），
 * 回傳對到的評論與內容，以及拿掉這些區塊後的文字（不再交給通用動作到處找）。
 * 對不到的也拿掉：這次是回覆這條朋友圈，不該回到別條去。
 */
export function extractScopedReplies<T extends ScopedComment>(
    text: string,
    comments: T[],
    preferIds: string[] = [],
): { rest: string; replies: Array<{ comment: T; content: string }>; dropped: number } {
    const replies: Array<{ comment: T; content: string }> = [];
    let dropped = 0;
    const pattern = /\[(?:回覆|回复)\s*((?:["“”‘’'「」『』＂＇][^\]\n]*["“”‘’'「」『』＂＇])|\[?c\d+\]?)\s*\]([\s\S]*?)\[\/(?:回覆|回复)\]/gi;
    const rest = text.replace(pattern, (_all, target: string, body: string) => {
        const content = body.trim();
        const comment = content ? resolveScopedComment(target, comments, preferIds) : null;
        if (comment) replies.push({ comment, content });
        else dropped += 1;
        return "";
    });
    return { rest: rest.replace(/\n{3,}/g, "\n\n").trim(), replies, dropped };
}
