"use client";

// Instagram 頁和 Reels 頁共用：數字、時間、頭像字，和留言視窗。
import { firstChar } from "@/lib/first-char";
import type { ReactNode } from "react";
import { Heart, Send } from "lucide-react";
import { parseLooseDate } from "@/lib/chat-time";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";

export function formatInstagramRelativeTime(iso: string): string {
  const value = parseLooseDate(iso);
  if (Number.isNaN(value.getTime())) return iso;
  const now = new Date();
  const diffMs = Math.max(0, now.getTime() - value.getTime());
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小時`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天`;
  const weeks = Math.floor(days / 7);
  if (weeks < 8) return `${weeks} 週`;
  return value.toLocaleDateString("zh-TW", {
    month: "short",
    day: "numeric",
  });
}

export function formatCount(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(value >= 10000000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1).replace(/\.0$/, "")}K`;
  return String(Math.max(0, Math.round(value)));
}

export function getInstagramInitial(name: string): string {
  const cleaned = name.trim().replace(/^@+/, "");
  return firstChar(cleaned).toUpperCase() || "I";
}

export type InstagramSheetComment = {
  id: string;
  authorName: string;
  text: string;
  createdAt: string;
  /** 回覆哪一位；有寫才往內縮 */
  replyName?: string;
};

export function InstagramCommentSheet({ topic, ownerName, comments, note, onClose }: {
  topic: string;
  ownerName: string;
  comments: InstagramSheetComment[];
  /** 列表最後的一句說明 */
  note?: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="cp-instagram-sheet-backdrop" onClick={onClose}>
      <section className="cp-instagram-comments-sheet" onClick={(event) => event.stopPropagation()} aria-label="留言">
        <div className="cp-instagram-sheet-handle" />
        <div className="cp-instagram-sheet-head">
          <span />
          <strong>留言</strong>
          <Send size={19} strokeWidth={2.2} />
        </div>
        <div className="cp-instagram-comment-search">搜尋 · {topic}</div>
        <div className="cp-instagram-comment-list">
          {comments.map((comment) => (
            <div key={comment.id} className="cp-instagram-comment" {...(comment.replyName ? { "data-reply": "" } : {})}>
              <div className="cp-instagram-comment-avatar">{getInstagramInitial(comment.authorName)}</div>
              <div className="cp-instagram-comment-main">
                <div className="cp-instagram-comment-heading">
                  <strong>{comment.authorName}</strong>
                  <span className="cp-instagram-comment-time">{formatInstagramRelativeTime(comment.createdAt)}</span>
                </div>
                <p>
                  {comment.replyName ? <span className="cp-douyin-reply-name">@{comment.replyName} </span> : null}
                  <CheckPhoneBilingualText text={comment.text} tone="instagram" variant="inline" />
                </p>
                <div className="cp-instagram-comment-meta">
                  <span>回覆</span>
                  <span>分享</span>
                </div>
              </div>
              <Heart size={17} strokeWidth={2.1} />
            </div>
          ))}
          {note}
        </div>
        <div className="cp-instagram-reaction-row" aria-hidden="true">
          <span>❤️</span><span>🙌</span><span>🔥</span><span>👏</span><span>🥹</span><span>😍</span><span>😂</span>
        </div>
        <div className="cp-instagram-comment-input">
          <div className="cp-instagram-comment-input-avatar">{getInstagramInitial(ownerName)}</div>
          <span>留言給{ownerName}</span>
          <b>GIF</b>
        </div>
      </section>
    </div>
  );
}
