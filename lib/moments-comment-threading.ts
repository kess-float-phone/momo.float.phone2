import { compareTime } from "./time-order";

type ThreadableComment = {
  id: string;
  createdAt: string;
  replyToCommentId?: string;
};

export type TwoLevelMomentThread<T extends ThreadableComment> = {
  root: T;
  replies: T[];
};

function findThreadRootId<T extends ThreadableComment>(
  comment: T,
  commentMap: Map<string, T>,
): string {
  if (!comment.replyToCommentId) return comment.id;

  let current = comment;
  const seen = new Set<string>([comment.id]);

  while (current.replyToCommentId) {
    const parent = commentMap.get(current.replyToCommentId);
    if (!parent || seen.has(parent.id)) return comment.id;
    if (!parent.replyToCommentId) return parent.id;
    seen.add(parent.id);
    current = parent;
  }

  return current.id;
}

/** 從最上面那則算下來是第幾層；接不上或繞圈就停在那裡 */
function depthOf<T extends ThreadableComment>(comment: T, commentMap: Map<string, T>): number {
  const seen = new Set<string>([comment.id]);
  let current = comment;
  while (current.replyToCommentId) {
    const parent = commentMap.get(current.replyToCommentId);
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    current = parent;
  }
  return seen.size;
}

export function buildTwoLevelMomentThreads<T extends ThreadableComment>(
  comments: T[],
): TwoLevelMomentThread<T>[] {
  const commentMap = new Map(comments.map((comment) => [comment.id, comment]));
  const originalIndex = new Map(comments.map((comment, index) => [comment.id, index]));
  const depth = new Map(comments.map((comment) => [comment.id, depthOf(comment, commentMap)]));
  // 同一刻的：被回覆的先，再照原本的順序
  const sorted = [...comments].sort((a, b) => compareTime(a.createdAt, b.createdAt)
    || depth.get(a.id)! - depth.get(b.id)!
    || originalIndex.get(a.id)! - originalIndex.get(b.id)!);
  const roots: T[] = [];
  const repliesByRoot = new Map<string, T[]>();

  for (const comment of sorted) {
    const rootId = findThreadRootId(comment, commentMap);
    if (rootId === comment.id) {
      roots.push(comment);
      continue;
    }
    const replies = repliesByRoot.get(rootId);
    if (replies) {
      replies.push(comment);
    } else {
      repliesByRoot.set(rootId, [comment]);
    }
  }

  return roots.map((root) => ({
    root,
    replies: repliesByRoot.get(root.id) ?? [],
  }));
}
