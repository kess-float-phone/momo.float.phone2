// lib/group-topic-share.ts
// 群聊公共話題也收進每位成員自己的長期記憶（第三人稱，帶群名），之後私聊或別處也能自然想起。
// - 每盒每人只收一次（記 metadata.topicId，也記在話題盒的 sharedTo）
// - 跟這個人已經記得的重複就不收：文字一樣、向量很像，或大部分字詞已經在同時期的某條記憶裡
// - 放在「近況」，重要度偏低，會跟一般閒事一樣慢慢沉下去；刪群不會刪成員記得的事

import type { MemoryEntry } from "./memory-types";
import type { TopicBox } from "./group-topic-boxes";
import { findDuplicate } from "./memory-scoring";
import { coverage } from "./memory-cognition";
import { detailsClash } from "./memory-same-thing";

export const TOPIC_MEMORY_ORIGIN = "group_topic";
export const TOPIC_MEMORY_IMPORTANCE = 0.25;
/** 大部分字詞已經在同時期的某條記憶裡，就算記得了 */
const TOPIC_DUP_COVERAGE = 0.6;
/** 收話題時：只跟話題那段時間前一天到後一週內記下的比對（成員自己整理群聊通常晚一點才記下），不會越比越慢 */
const TOPIC_DUP_BEFORE_MS = 86_400_000;
const TOPIC_DUP_AFTER_MS = 7 * 86_400_000;
/** 整理時：話題本身發生的時間要落在這批素材的前後一天內，才可能是同一段群聊 */
const TOPIC_OVERLAP_SLACK_MS = 86_400_000;
/** 新記憶併進話題前：新記憶的字詞要幾乎都在話題裡（不然併進去會丟掉新的內容） */
const TOPIC_MERGE_NEW_COVERAGE = 0.85;

/** 這批整理素材的時間範圍，以及這批裡出現的群聊（群聊或群聊線下的會話 id）；沒有群聊就不可能是同一段群聊。 */
export type TopicOverlapBatch = { earliest: string; latest: string; groupSessionIds: string[] };

/** 話題記憶涵蓋的時間：metadata.timeSpan「from ~ to」，沒有就用 createdAt。 */
function topicTimeRange(entry: MemoryEntry): [number, number] {
    const span = typeof entry.metadata?.timeSpan === "string"
        ? entry.metadata.timeSpan.split("~").map(part => Date.parse(part.trim()))
        : [];
    const from = Number.isFinite(span[0]) ? span[0] : Date.parse(entry.createdAt);
    const to = Number.isFinite(span[1]) ? span[1] : from;
    return [Math.min(from, to), Math.max(from, to)];
}

/**
 * 比對時去掉「在群「X」裡聊過標題：」這段固定前綴，只比內容本身。標題裡也可能有「：」，
 * 所以每個「：」之後都當一個候選，比對時取最接近的那個。
 */
function topicBodies(content: string): string[] {
    const head = /^在群「[^」]*」裡聊過/.exec(content);
    if (!head) return [content];
    const bodies: string[] = [];
    for (let i = content.indexOf("：", head[0].length); i >= 0; i = content.indexOf("：", i + 1)) {
        const body = content.slice(i + 1);
        if (body.trim()) bodies.push(body);
    }
    return bodies.length ? bodies : [content];
}

/**
 * 成員自己之後整理同一段群聊時，新記憶跟已經收進來的群聊話題是不是同一件事（回傳那條話題記憶的位置，沒有回傳 -1）：
 * - 這批素材裡要真的有群聊，而且話題記的群（metadata.groupId）就是這批裡的群
 * - 話題發生的時間要跟這批的 [最早 − 1 天, 最晚 + 1 天] 重疊
 * - 兩個方向的字詞覆蓋率都要夠，只是一邊包含另一邊不算；
 *   併進話題只會留下話題原文，所以新記憶的字詞要幾乎都在話題裡，有新內容就照常另存
 */
export function findTopicOverlap(content: string, existing: MemoryEntry[], batch: TopicOverlapBatch): number {
    const groups = new Set(batch.groupSessionIds.filter(Boolean));
    if (groups.size === 0) return -1;
    const windowFrom = Date.parse(batch.earliest) - TOPIC_OVERLAP_SLACK_MS;
    const windowTo = Date.parse(batch.latest) + TOPIC_OVERLAP_SLACK_MS;
    if (!Number.isFinite(windowFrom) || !Number.isFinite(windowTo)) return -1;
    return existing.findIndex(entry => {
        if (entry.metadata?.origin !== TOPIC_MEMORY_ORIGIN) return false;
        const groupId = entry.metadata?.groupId;
        if (typeof groupId !== "string" || !groups.has(groupId)) return false;
        const [from, to] = topicTimeRange(entry);
        if (!Number.isFinite(from) || !Number.isFinite(to) || to < windowFrom || from > windowTo) return false;
        return topicBodies(entry.content).some(body =>
            coverage(content, body) >= TOPIC_MERGE_NEW_COVERAGE && coverage(body, content) >= TOPIC_DUP_COVERAGE
            && !detailsClash(content, body, { strict: true }));
    });
}

export function topicMemoryContent(box: TopicBox, groupName: string): string {
    return `在群「${groupName}」裡聊過${box.title}：${box.summary}`;
}

/** 這盒要不要收進這個人的記憶（純函式）；要就回傳新記憶，重複或收過回傳 null。 */
export function topicToMemberMemory(
    box: TopicBox,
    member: { id: string },
    group: { id: string; name: string },
    existing: MemoryEntry[],
    context: { now: number; embedding?: number[]; makeId: () => string },
): MemoryEntry | null {
    if (box.sharedTo?.includes(member.id)) return null;
    if (existing.some(entry => entry.metadata?.topicId === box.id)) return null;
    const content = topicMemoryContent(box, group.name);
    const from = Date.parse(box.from) - TOPIC_DUP_BEFORE_MS;
    const to = Date.parse(box.to) + TOPIC_DUP_AFTER_MS;
    const longTerm = existing.filter(entry => entry.type === "long_term");
    const nearby = longTerm.filter(entry => {
        const at = Date.parse(entry.createdAt);
        return Number.isFinite(from) && Number.isFinite(to) && at >= from && at <= to;
    });
    if (findDuplicate({ content, embedding: context.embedding }, longTerm) >= 0) return null;
    if (nearby.some(entry => coverage(box.summary, entry.content) >= TOPIC_DUP_COVERAGE && !detailsClash(box.summary, entry.content))) return null;
    const iso = new Date(context.now).toISOString();
    return {
        id: context.makeId(),
        characterId: member.id,
        sourceApp: "group_chat",
        type: "long_term",
        content,
        ...(context.embedding?.length ? { embedding: context.embedding } : {}),
        importance: TOPIC_MEMORY_IMPORTANCE,
        tags: box.tags.slice(0, 5),
        createdAt: box.to || iso,
        updatedAt: iso,
        metadata: {
            origin: TOPIC_MEMORY_ORIGIN,
            topicId: box.id,
            groupId: group.id,
            groupName: group.name,
            room: "recent",
            timeSpan: `${box.from} ~ ${box.to}`,
        },
    };
}
