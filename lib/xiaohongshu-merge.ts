// lib/xiaohongshu-merge.ts — 小紅書生成要等很久，等的時候她照樣會按讚、刪筆記、改設定。
// 生成的結果不能拿「開始那一刻」的整份狀態存回去，只能把這次新增的東西加到最新的狀態上。
import type { XiaohongshuNote, XiaohongshuState } from "./xiaohongshu-types";

function addMissing(existing: string[], base: string[], next: string[]): string[] {
  const added = next.filter(name => !base.includes(name) && !existing.includes(name));
  return added.length > 0 ? [...existing, ...added] : existing;
}

function mergeNote(base: XiaohongshuNote, next: XiaohongshuNote, latest: XiaohongshuNote): XiaohongshuNote {
  if (base === next) return latest;
  const known = new Set([...base.comments, ...latest.comments].map(comment => comment.id));
  return {
    ...latest,
    likeCount: Math.max(0, latest.likeCount + next.likeCount - base.likeCount),
    saveCount: Math.max(0, latest.saveCount + next.saveCount - base.saveCount),
    commentCount: Math.max(0, latest.commentCount + next.commentCount - base.commentCount),
    recentLikeNames: addMissing(latest.recentLikeNames, base.recentLikeNames, next.recentLikeNames),
    recentSaveNames: addMissing(latest.recentSaveNames, base.recentSaveNames, next.recentSaveNames),
    comments: [...latest.comments, ...next.comments.filter(comment => !known.has(comment.id))],
    updatedAt: next.updatedAt,
  };
}

/** base＝這次生成開始前的狀態，next＝加上生成結果，latest＝現在存著的 */
export function mergeXiaohongshuGenerated(base: XiaohongshuState, next: XiaohongshuState, latest: XiaohongshuState): XiaohongshuState {
  const baseNotes = new Map(base.notes.map(note => [note.id, note]));
  const nextNotes = new Map(next.notes.map(note => [note.id, note]));
  const latestIds = new Set(latest.notes.map(note => note.id));
  const deleted = new Set(base.notes.filter(note => !latestIds.has(note.id)).map(note => note.id));
  const baseNotices = new Set([...base.notifications, ...latest.notifications].map(notice => notice.id));
  const accountKey = (account: { type: string; id: string }) => `${account.type}:${account.id}`;
  const followers = new Set([...base.socialGraph.followers, ...latest.socialGraph.followers].map(accountKey));
  const newFollowers = next.socialGraph.followers.filter(account => !followers.has(accountKey(account)));
  return {
    ...latest,
    notes: [
      ...next.notes.filter(note => !baseNotes.has(note.id) && !latestIds.has(note.id)),
      ...latest.notes.map(note => {
        const before = baseNotes.get(note.id);
        const after = nextNotes.get(note.id);
        return before && after ? mergeNote(before, after, note) : note;
      }),
    ],
    notifications: [
      ...next.notifications.filter(notice => !baseNotices.has(notice.id) && !(notice.noteId && deleted.has(notice.noteId))),
      ...latest.notifications,
    ],
    ...(newFollowers.length > 0 ? {
      profile: { ...latest.profile, followerCount: latest.socialGraph.followers.length + newFollowers.length },
      socialGraph: { ...latest.socialGraph, followers: [...newFollowers, ...latest.socialGraph.followers] },
    } : {}),
  };
}
