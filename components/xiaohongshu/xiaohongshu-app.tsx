"use client";

import { firstChar } from "@/lib/first-char";
import { halfWidthDigits } from "@/lib/number-draft";
import { clipText } from "@/lib/clip-text";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ChangeEvent, type TouchEvent, type UIEvent, type WheelEvent } from "react";
import { noticeSaveError } from "@/lib/storage-health";
import { ShareFat } from "@phosphor-icons/react";
import {
  AtSign,
  Bell,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  Heart,
  Home,
  ImagePlus,
  Loader2,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Play,
  Plus,
  RotateCw,
  Send,
  Smile,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";

import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { CHARACTERS_UPDATED_EVENT, charactersCleared, loadCharacters } from "@/lib/character-storage";
import { hiddenIdsIn, isHiddenIn, orderByCharacter } from "@/lib/character-view";
import { useCharacterView, useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import type { Character } from "@/lib/character-types";
import { incrementEventCounter } from "@/lib/memory-storage";
import { maybeRunSummarization } from "@/lib/memory-summarizer";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { Toggle } from "@/components/ui/form";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { normalizeBilingualTextInput, splitBilingualText } from "@/lib/bilingual-text";
import { DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT } from "@/lib/bilingual-prompt-defaults";
import {
  applyCharacterActivityComment,
  applyCharacterCommentReply,
  applyCharacterMentionReply,
  applyCharacterReaction,
  applyNpcCommentReply,
  applyNpcMoreComments,
  applyNpcReaction,
  generateXiaohongshuCharacterActivity,
  generateXiaohongshuCharacterMentionReply,
  generateXiaohongshuCharacterReplyToUserComment,
  generateXiaohongshuCharacterReactionToUserPost,
  generateXiaohongshuNpcFeed,
  generateXiaohongshuNpcDmReply,
  generateXiaohongshuNpcMoreComments,
  generateXiaohongshuNpcReplyToUserComment,
  generateXiaohongshuNpcReactionForUserPost,
  XiaohongshuGenerationError,
} from "@/lib/xiaohongshu-engine";
import {
  createUserXiaohongshuNote,
  loadXiaohongshuState,
  makeXiaohongshuNpcId,
  makeXiaohongshuComment,
  makeXiaohongshuNotification,
  readXiaohongshuDraftLimits,
  saveXiaohongshuState,
  splitXiaohongshuTags,
} from "@/lib/xiaohongshu-storage";
import {
  deleteXiaohongshuProjectionEventForComment,
  deleteXiaohongshuProjectionEventsForNote,
  recordXiaohongshuCommentEvent,
  recordXiaohongshuFollowUserEvent,
  recordXiaohongshuPostEvent,
  recordXiaohongshuReplyEvent,
} from "@/lib/xiaohongshu-memory";
import { resolveCharacterXiaohongshuDisplayName } from "@/lib/xiaohongshu-character-profile";
import { mergeXiaohongshuGenerated } from "@/lib/xiaohongshu-merge";
import { planXiaohongshuCommentIds } from "@/lib/xiaohongshu-comment-ids";
import type { ChatSharePayload } from "@/lib/chat-share";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import {
  DEFAULT_XIAOHONGSHU_SETTINGS,
  type ParsedXiaohongshuCharacterActivity,
  type XiaohongshuAccount,
  type XiaohongshuAuthorType,
  type XiaohongshuComment,
  type XiaohongshuNote,
  type XiaohongshuNotification,
  type XiaohongshuState,
  type XiaohongshuTabId,
  type XiaohongshuUserPostInput,
  type XiaohongshuDraftImage,
} from "@/lib/xiaohongshu-types";

type XiaohongshuAppProps = {
  onClose: (isBusy?: boolean) => void;
  onNotice?: (message: string) => void;
  visible?: boolean;
  onIdle?: () => void;
  onBusyChange?: (isBusy: boolean) => void;
};

type BusyState = "idle" | "npc-feed" | "character-activity" | "publish" | "npc-reaction" | "character-reaction" | "comment-reply" | "mention-reply" | "more-comments" | "dm-reply";
type XiaohongshuProfileTab = "notes" | "comments" | "saved" | "liked";
type XiaohongshuMessagePanel = "engagement" | "follow" | "comment";
type XiaohongshuHomeFeedTab = "follow" | "discover" | "video";
const XHS_NOTES_STEP = 12;

type XiaohongshuNoteCardVariant = "compact" | "regular" | "tall";
type XiaohongshuDmThread = {
  id: string;
  actorName: string;
  notifications: XiaohongshuNotification[];
  latest: XiaohongshuNotification;
  unreadCount: number;
};
type PendingDeleteTarget =
  | { type: "note"; noteId: string; title: string }
  | { type: "comment"; comment: XiaohongshuComment; noteTitle: string };
type PendingFeedAction = "refresh" | "clear";

const TABS: Array<{ id: XiaohongshuTabId; label: string; icon: typeof Home }> = [
  { id: "home", label: "首頁", icon: Home },
  { id: "video", label: "附近", icon: MapPin },
  { id: "publish", label: "發布", icon: Plus },
  { id: "messages", label: "訊息", icon: Bell },
  { id: "profile", label: "我的", icon: UserRound },
];

/** 評論鈕：捲到評論區；評論區已經在畫面上方時改成直接開始寫留言，不會按了沒反應 */
function jumpToComments(button: HTMLElement) {
  const root = button.closest(".cp-xhs-body");
  const section = root?.querySelector<HTMLElement>(".xhs-detail-comment-section");
  if (section && section.getBoundingClientRect().top > window.innerHeight * 0.4) section.scrollIntoView({ block: "start", behavior: "smooth" });
  else root?.querySelector<HTMLTextAreaElement>(".xhs-detail-input-box textarea")?.focus();
}

const PROFILE_TABS: Array<{ id: XiaohongshuProfileTab; label: string }> = [
  { id: "notes", label: "筆記" },
  { id: "comments", label: "評論" },
  { id: "saved", label: "收藏" },
  { id: "liked", label: "按過讚" },
];

const HOME_FEED_TABS: Array<{ id: XiaohongshuHomeFeedTab; label: string }> = [
  { id: "follow", label: "關注" },
  { id: "discover", label: "發現" },
  { id: "video", label: "影片" },
];

const DEFAULT_XHS_AVATARS = [
  "/xiaohongshu/avatars/default-01.png",
  "/xiaohongshu/avatars/default-02.png",
  "/xiaohongshu/avatars/default-03.png",
  "/xiaohongshu/avatars/default-04.png",
  "/xiaohongshu/avatars/default-05.png",
  "/xiaohongshu/avatars/default-06.png",
];

const XHS_DM_EMOJIS = ["😊", "😂", "🥺", "😭", "😳", "👍", "❤️", "✨", "🌸", "🍵", "🥰", "🤔", "😎", "🙌", "💌", "🫶"];

const XHS_MAX_IMAGE_HEIGHT_RATIO = 4 / 3;
const XHS_TEXT_IMAGE_HEIGHT_RATIO = 1.18;
const XHS_VIDEO_IMAGE_HEIGHT_RATIO = XHS_TEXT_IMAGE_HEIGHT_RATIO;
const DEFAULT_XHS_IMAGE_FRAME_STYLE: CSSProperties = { aspectRatio: `1 / ${XHS_MAX_IMAGE_HEIGHT_RATIO}` };
const VIDEO_XHS_IMAGE_FRAME_STYLE: CSSProperties = { aspectRatio: `1 / ${XHS_VIDEO_IMAGE_HEIGHT_RATIO}` };
const PAPER_COVERS = ["note", "page", "linen", "watercolor", "wall", "ticket"] as const;

// 同一篇筆記在動態、個人頁與內頁沿用相同的紙張，不把封面寫進使用者資料。
function paperCover(id: string) {
  let index = 0;
  for (const char of id) index = (index * 31 + char.charCodeAt(0)) >>> 0;
  return "/art/xiaohongshu/" + PAPER_COVERS[index % PAPER_COVERS.length] + ".webp";
}

function formatCount(value: number): string {
  if (value >= 10000) return `${(value / 10000).toFixed(value >= 100000 ? 0 : 1)}萬`;
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k`;
  return String(Math.max(0, Math.round(value)));
}

function formatBadgeCount(value: number): string {
  if (value > 99) return "99+";
  return String(Math.max(0, Math.round(value)));
}

function parseCompactCountLabel(value: string): number {
  const normalized = value.trim().replace(/[,，\s]/g, "");
  const match = /^(\d+(?:\.\d+)?)([kKwW萬千])?$/.exec(normalized);
  if (!match) return 1;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return 1;
  const unit = match[2];
  if (unit === "w" || unit === "W" || unit === "萬") return Math.max(1, Math.round(amount * 10000));
  if (unit === "k" || unit === "K" || unit === "千") return Math.max(1, Math.round(amount * 1000));
  return Math.max(1, Math.round(amount));
}

function parseNotificationCountFromText(text: string): number {
  const match = halfWidthDigits(text).match(/等\s*([0-9][\d.,，]*(?:\.\d+)?\s*(?:[kKwW萬千])?)\s*人/);
  return match ? parseCompactCountLabel(match[1]) : 1;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diffMinutes = Math.max(1, Math.round((Date.now() - date.getTime()) / 60000));
  if (diffMinutes < 60) return `${diffMinutes}分鐘前`;
  if (diffMinutes < 1440) return `${Math.round(diffMinutes / 60)}小時前`;
  return `${Math.round(diffMinutes / 1440)}天前`;
}

/** 照實際時間新到舊；字串比較會被不同時區寫法弄亂 */
function newestFirst(a: { createdAt: string }, b: { createdAt: string }): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

function splitColumns<T>(items: T[]): [T[], T[]] {
  const left: T[] = [];
  const right: T[] = [];
  items.forEach((item, index) => {
    if (index % 2 === 0) left.push(item);
    else right.push(item);
  });
  return [left, right];
}

function addId(list: string[], id: string): string[] {
  return list.includes(id) ? list : [id, ...list];
}

function removeId(list: string[], id: string): string[] {
  return list.filter(item => item !== id);
}

function accountKey(account: Pick<XiaohongshuAccount, "type" | "id">): string {
  return `${account.type}:${account.id}`;
}

function noteAuthorKey(note: XiaohongshuNote): string {
  if (note.source === "user") return "";
  const id = note.authorId || (note.source === "npc" ? makeXiaohongshuNpcId(note.authorName) : note.source);
  return accountKey({ type: note.source, id });
}

function dedupeAccounts(accounts: XiaohongshuAccount[]): XiaohongshuAccount[] {
  const seen = new Set<string>();
  return accounts.filter((account) => {
    const key = accountKey(account);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function makeNpcAccount(name: string): XiaohongshuAccount {
  return {
    type: "npc",
    id: makeXiaohongshuNpcId(name),
    name,
    followedAt: new Date().toISOString(),
  };
}

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function pickDefaultAvatar(seed: string): string {
  return DEFAULT_XHS_AVATARS[hashString(seed || "npc") % DEFAULT_XHS_AVATARS.length];
}

function XhsAvatar({ className, src, name }: { className: string; src?: string | null; name: string }) {
  const isDefaultAvatar = Boolean(src?.startsWith("/xiaohongshu/avatars/"));
  return (
    <div className={`${className}${isDefaultAvatar ? " xhs-default-avatar" : ""}`}>
      {src ? <img src={src} alt="" /> : <span>{firstChar(name || "?")}</span>}
    </div>
  );
}

function XhsDislikeIcon() {
  return (
    <svg className="xhs-comment-dislike-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9.2" />
      <path d="M8.3 9.7h1.9" />
      <path d="M13.8 9.7h1.9" />
      <path d="M8.9 15.5c1.7-.85 4.5-.85 6.2 0" />
    </svg>
  );
}

function getImageFrameStyle(width?: number, height?: number): CSSProperties {
  if (!width || !height || width <= 0 || height <= 0) return DEFAULT_XHS_IMAGE_FRAME_STYLE;
  const heightRatio = Math.min(height / width, XHS_MAX_IMAGE_HEIGHT_RATIO);
  return { aspectRatio: `1 / ${heightRatio.toFixed(4)}` };
}

function getXhsPlainText(text: string): string {
  const normalized = normalizeBilingualTextInput(text);
  return splitBilingualText(normalized)?.original ?? normalized;
}

function getNoteCardVariant(note: Pick<XiaohongshuNote, "body" | "title">): XiaohongshuNoteCardVariant {
  const textLength = getXhsPlainText(note.body).length + getXhsPlainText(note.title).length;
  if (textLength > 95) return "tall";
  if (textLength > 54) return "regular";
  return "compact";
}

function noteHasUserComment(note: XiaohongshuNote): boolean {
  return note.comments.some(comment => comment.authorType === "user");
}

function findAddedCharacterComment(before: XiaohongshuNote, after: XiaohongshuNote, character: Character): XiaohongshuComment | null {
  const beforeIds = new Set(before.comments.map(comment => comment.id));
  return after.comments.find(comment =>
    !beforeIds.has(comment.id)
    && comment.authorType === "character"
    && comment.authorId === character.id
  ) ?? null;
}

function XiaohongshuOverviewGlyph({ type }: { type: "heart" | "user" | "chat" | "bookmark" }) {
  if (type === "heart") {
    return (
      <svg className="cp-xhs-overview-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 21.2c-.35 0-.7-.13-.98-.39C4.88 15.28 2 12.67 2 8.72 2 5.58 4.47 3.1 7.58 3.1c1.75 0 3.43.82 4.42 2.11.99-1.29 2.67-2.11 4.42-2.11C19.53 3.1 22 5.58 22 8.72c0 3.95-2.88 6.56-9.02 12.09-.28.26-.63.39-.98.39Z" />
      </svg>
    );
  }
  if (type === "bookmark") {
    return (
      <svg className="cp-xhs-overview-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6.35 4.55c0-1.1.9-2 2-2h7.3c1.1 0 2 .9 2 2v16.1c0 .7-.8 1.1-1.36.68L12 18.1l-4.29 3.23a.82.82 0 0 1-1.36-.68V4.55Z" />
      </svg>
    );
  }
  if (type === "user") {
    return (
      <svg className="cp-xhs-overview-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 11.2a4.55 4.55 0 1 0 0-9.1 4.55 4.55 0 0 0 0 9.1ZM4.15 21.06c0-4.13 3.52-7.48 7.85-7.48s7.85 3.35 7.85 7.48c0 .54-.39.99-.92 1.07-2.12.31-4.43.47-6.93.47s-4.81-.16-6.93-.47a1.08 1.08 0 0 1-.92-1.07Z" />
      </svg>
    );
  }
  return (
    <svg className="cp-xhs-overview-glyph" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.15c5.54 0 10 3.82 10 8.55s-4.46 8.55-10 8.55c-1.11 0-2.18-.15-3.18-.44l-3.54 1.56a.75.75 0 0 1-1.02-.88l.9-3.3C3.22 15.69 2 13.56 2 11.7c0-4.73 4.46-8.55 10-8.55Z" />
      <circle cx="8.8" cy="11.45" r="1.18" fill="white" />
      <circle cx="15.2" cy="11.45" r="1.18" fill="white" />
    </svg>
  );
}

function getGenderClassName(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return "xhs-profile-gender xhs-profile-gender--female";
  if (normalized.includes("女") || normalized.includes("♀") || normalized.includes("female")) {
    return "xhs-profile-gender xhs-profile-gender--female";
  }
  if (normalized.includes("男") || normalized.includes("♂") || /\bmale/.test(normalized)) {
    return "xhs-profile-gender xhs-profile-gender--male";
  }
  return "xhs-profile-gender";
}

function isCharacterXiaohongshuAuthor(authorName: string, character: Character, displayName: string): boolean {
  const normalized = authorName.trim();
  if (!normalized) return false;
  return [displayName.trim(), character.name.trim()].filter(Boolean).includes(normalized);
}

function createCharacterPost(character: Character, activity: ParsedXiaohongshuCharacterActivity): XiaohongshuNote | null {
  if (!activity.post) return null;
  const now = new Date().toISOString();
  const displayName = resolveCharacterXiaohongshuDisplayName(character);
  const noteId = `xhs_char_note_${character.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const freshComments = activity.post.comments.filter(comment => comment.text);
  const commentPlan = planXiaohongshuCommentIds(noteId, [], freshComments);
  const comments = freshComments
    .map((comment, index) => {
      const isCharacterAuthor = isCharacterXiaohongshuAuthor(comment.authorName, character, displayName);
      return {
        ...makeXiaohongshuComment({
          noteId,
          authorType: isCharacterAuthor ? "character" : "npc",
          authorId: isCharacterAuthor ? character.id : makeXiaohongshuNpcId(comment.authorName),
          authorName: isCharacterAuthor ? displayName : comment.authorName,
          text: comment.text,
          replyTo: comment.replyTo,
          replyToCommentId: commentPlan[index].replyToCommentId,
        }),
        id: commentPlan[index].id,
      };
    });
  return {
    id: noteId,
    type: activity.post.type,
    source: "character",
    authorId: character.id,
    authorName: displayName,
    title: activity.post.title || clipText(activity.post.body, 24) || "新的筆記",
    body: activity.post.body,
    videoDescription: activity.post.videoDescription,
    coverIcon: activity.post.coverIcon || (activity.post.type === "video" ? "▶" : "✦"),
    tone: "blush",
    tags: activity.post.tags,
    likeCount: activity.post.likeCount,
    saveCount: activity.post.saveCount,
    commentCount: activity.post.commentCount,
    liked: false,
    saved: false,
    recentLikeNames: activity.post.recentLikeNames,
    recentSaveNames: activity.post.recentSaveNames,
    comments,
    imageDescription: activity.post.type === "post" ? activity.post.imageDescription : undefined,
    createdAt: now,
    updatedAt: now,
  };
}

function NoteDetailSlider({
  note,
  imageIds,
  imageMap,
}: {
  note: XiaohongshuNote;
  imageIds: string[];
  imageMap: Record<string, string>;
}) {
  const [activeSlide, setActiveSlide] = useState(0);
  return (
    <div className="xhs-note-slider-container" style={getImageFrameStyle(note.imageWidth, note.imageHeight)}>
      <div
        className="xhs-note-slider-track"
        onScroll={(e) => {
          const el = e.currentTarget;
          const index = Math.round(el.scrollLeft / (el.clientWidth || 1));
          setActiveSlide(index);
        }}
      >
        {imageIds.map((id, idx) => (
          <div key={id || idx} className="xhs-note-slider-item">
            {imageMap[id] ? (
              <img src={imageMap[id]} alt={`第 ${idx + 1} 張`} className="xhs-note-real-image" />
            ) : (
              <div className="cp-xhs-cover cp-xhs-cover--ivory" style={{ width: "100%", height: "100%" }} />
            )}
          </div>
        ))}
      </div>
      <div className="xhs-note-slider-indicator">
        {activeSlide + 1} / {imageIds.length}
      </div>
      <div className="xhs-note-slider-dots">
        {imageIds.map((_, idx) => (
          <span key={idx} className={`xhs-slider-dot ${idx === activeSlide ? "is-active" : ""}`} />
        ))}
      </div>
    </div>
  );
}

function PhotoSketch() {
  return (
    <svg className="xhs-photo-sketch" viewBox="0 0 112 84" fill="none" aria-hidden="true">
      <g transform="rotate(-12 52 42)">
        <rect x="12" y="12" width="72" height="58" rx="8" fill="var(--ui-iris)" opacity=".36" />
        <path d="M18 50 37 30l14 14 8-7 17 16" stroke="var(--c-panel)" strokeWidth="3" />
      </g>
      <g transform="rotate(8 64 44)">
        <rect x="28" y="16" width="72" height="58" rx="8" fill="var(--c-panel)" stroke="var(--ui-hairline)" />
        <rect x="34" y="22" width="60" height="40" rx="4" fill="var(--ui-sky)" opacity=".22" />
        <circle cx="77" cy="34" r="7" fill="var(--ui-apricot)" />
        <path d="M34 48Q49 35 65 46T94 42V58Q94 62 90 62H38Q34 62 34 58Z" fill="var(--ui-iris)" opacity=".65" />
        <path d="M34 54Q52 59 68 50T94 52V58Q94 62 90 62H38Q34 62 34 58Z" fill="var(--ui-sky)" />
      </g>
    </svg>
  );
}

function NoteImage({
  note,
  imageMap,
  hideTextImageDescription = false,
  collapseBilingualTranslation,
  isDetail,
}: {
  note: XiaohongshuNote;
  imageMap: Record<string, string>;
  hideTextImageDescription?: boolean;
  collapseBilingualTranslation: boolean;
  isDetail?: boolean;
}) {
  const imageIds = (note.imageAssetIds && note.imageAssetIds.length > 0)
    ? note.imageAssetIds
    : (note.imageAssetId ? [note.imageAssetId] : []);
  if (note.type === "video") {
    return (
      <div className={`cp-xhs-cover cp-xhs-cover--video cp-xhs-cover--${note.tone}`} style={VIDEO_XHS_IMAGE_FRAME_STYLE}>
        {note.imageAssetId && imageMap[note.imageAssetId] ? (
          <img src={imageMap[note.imageAssetId]} alt="" className="xhs-video-real-image" />
        ) : (
          <span>
            {note.videoDescription || note.imageDescription ? (
              <CheckPhoneBilingualText
                text={note.videoDescription || note.imageDescription || ""}
                tone="light"
                collapseBilingualTranslation={collapseBilingualTranslation}
              />
            ) : note.coverIcon}
          </span>
        )}
      </div>
    );
  }
  if (imageIds.length > 0 && imageIds.some(id => Boolean(imageMap[id]))) {
    if (isDetail && imageIds.length > 1) {
      return <NoteDetailSlider note={note} imageIds={imageIds} imageMap={imageMap} />;
    }
    const firstImgId = imageIds.find(id => Boolean(imageMap[id])) || imageIds[0];
    return (
      <div className="xhs-note-real-image-frame" style={getImageFrameStyle(note.imageWidth, note.imageHeight)}>
        <img src={imageMap[firstImgId]} alt="" className="xhs-note-real-image" />
        {!isDetail && imageIds.length > 1 ? (
          <div className="xhs-waterfall-multi-badge" aria-label={`${imageIds.length} 張圖片`}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <rect x="3" y="3" width="14" height="14" rx="2" />
              <path d="M7 21h12a2 2 0 0 0 2-2V7" />
            </svg>
            {imageIds.length}
          </div>
        ) : null}
      </div>
    );
  }
  const heading = getXhsPlainText(note.title).trim() || getXhsPlainText(note.body);
  const caption = isDetail && !hideTextImageDescription && note.imageDescription?.trim();
  return (
    <div
      className="xhs-paper-cover"
      data-detail={isDetail || undefined}
      data-long={heading.length > 12 || undefined}
      style={{ backgroundImage: `url("${paperCover(note.id)}")` }}
    >
      {caption ? (
        <CheckPhoneBilingualText text={caption} tone="xiaohongshu" collapseBilingualTranslation={collapseBilingualTranslation} />
      ) : <span>{heading}</span>}
    </div>
  );
}

function NoteCard({
  note,
  imageMap,
  avatarSrc,
  onOpen,
  hideTextImageDescription,
  collapseBilingualTranslation,
}: {
  note: XiaohongshuNote;
  imageMap: Record<string, string>;
  avatarSrc: string;
  onOpen: () => void;
  hideTextImageDescription?: boolean;
  collapseBilingualTranslation: boolean;
}) {
  const variant = getNoteCardVariant(note);
  return (
    <button type="button" className={`cp-xhs-note-card cp-xhs-note-card--${variant}`} onClick={onOpen}>
      <div className="xhs-card-media">
        <NoteImage
          note={note}
          imageMap={imageMap}
          hideTextImageDescription={hideTextImageDescription}
          collapseBilingualTranslation={collapseBilingualTranslation}
        />
        {note.type === "video" ? <span className="xhs-play" aria-label="影片"><Play size={14} fill="currentColor" /></span> : null}
        {note.saved ? <span className="xhs-saved" aria-label="已收藏"><Bookmark size={14} strokeWidth={1.65} /></span> : null}
      </div>
      <div className="cp-xhs-note-body">
        <strong>
          <CheckPhoneBilingualText
            text={note.title}
            tone="xiaohongshu"
            collapseBilingualTranslation={collapseBilingualTranslation}
          />
        </strong>
        <div className="cp-xhs-note-foot">
          <div className="cp-xhs-note-author">
            <XhsAvatar className="cp-xhs-note-author-avatar" src={avatarSrc} name={note.authorName} />
            <span>{note.authorName}</span>
          </div>
          <em className={note.liked ? "is-liked" : ""}>
            <Heart size={14} strokeWidth={1.45} fill={note.liked ? "currentColor" : "none"} />
            {formatCount(note.likeCount)}
          </em>
        </div>
      </div>
    </button>
  );
}

function orderCommentsForDisplay(comments: XiaohongshuComment[]): XiaohongshuComment[] {
  const byId = new Map(comments.map(comment => [comment.id, comment]));
  const indexById = new Map(comments.map((comment, index) => [comment.id, index]));
  const childrenByParent = new Map<string, XiaohongshuComment[]>();
  const childIds = new Set<string>();

  function wouldCreateCycle(commentId: string, parentId: string) {
    const seen = new Set<string>([commentId]);
    let currentId = parentId;
    while (currentId) {
      if (seen.has(currentId)) return true;
      seen.add(currentId);
      currentId = byId.get(currentId)?.replyToCommentId || "";
    }
    return false;
  }

  comments.forEach((comment) => {
    const parentId = comment.replyToCommentId;
    if (!parentId || !byId.has(parentId) || wouldCreateCycle(comment.id, parentId)) return;
    childIds.add(comment.id);
    const children = childrenByParent.get(parentId) ?? [];
    children.push(comment);
    childrenByParent.set(parentId, children);
  });

  // 小紅書式二級平鋪：每條頂級評論下，把它的全部後代（回覆、回覆的回覆…）
  // 平鋪成一層，統一按新增順序排——避免執行緒式 DFS 裡"回覆的回覆"插隊到
  // 更早的同級回覆前面。
  const ordered: XiaohongshuComment[] = [];
  const visited = new Set<string>();

  function collectDescendants(id: string, acc: XiaohongshuComment[]) {
    for (const child of childrenByParent.get(id) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      acc.push(child);
      collectDescendants(child.id, acc);
    }
  }

  for (const comment of comments) {
    if (childIds.has(comment.id) || visited.has(comment.id)) continue;
    visited.add(comment.id);
    ordered.push(comment);
    const descendants: XiaohongshuComment[] = [];
    collectDescendants(comment.id, descendants);
    descendants.sort((a, b) => (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0));
    ordered.push(...descendants);
  }

  // 兜底：迴圈引用等漏網的評論追加在末尾
  for (const comment of comments) {
    if (!visited.has(comment.id)) {
      visited.add(comment.id);
      ordered.push(comment);
    }
  }
  return ordered;
}

function collectCommentThreadIds(comments: XiaohongshuComment[], rootId: string): Set<string> {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    comments.forEach((comment) => {
      if (comment.replyToCommentId && ids.has(comment.replyToCommentId) && !ids.has(comment.id)) {
        ids.add(comment.id);
        changed = true;
      }
    });
  }
  return ids;
}

function CommentList({
  comments,
  getAvatar,
  onReply,
  onDeleteComment,
  onVoteComment,
  collapseBilingualTranslation,
}: {
  comments: XiaohongshuComment[];
  getAvatar: (comment: XiaohongshuComment) => string;
  onReply: (comment: XiaohongshuComment) => void;
  onDeleteComment: (comment: XiaohongshuComment) => void;
  onVoteComment: (comment: XiaohongshuComment, vote: "like" | "dislike") => void;
  collapseBilingualTranslation: boolean;
}) {
  if (comments.length === 0) return <div className="cp-xhs-mini-empty">還沒有評論</div>;
  const orderedComments = orderCommentsForDisplay(comments);
  return (
    <>
      {orderedComments.map((comment) => {
        const parentComment = comment.replyToCommentId
          ? comments.find(item => item.id === comment.replyToCommentId)
          : null;
        const targetName = parentComment?.authorName ?? (!comment.replyToCommentId ? comment.replyTo : undefined);
        const depth = parentComment || (!comment.replyToCommentId && comment.replyTo) ? 1 : 0;
        return (
          <div key={comment.id} className={`cp-xhs-comment-card cp-xhs-comment-card--depth-${depth}`}>
            <XhsAvatar className="cp-xhs-comment-avatar" src={getAvatar(comment)} name={comment.authorName} />
            <div className="cp-xhs-comment-content">
              <strong>
                {comment.authorName}
                {targetName ? <><span className="cp-xhs-comment-reply-label">回覆</span>{targetName}</> : null}
              </strong>
              <p>
                <CheckPhoneBilingualText
                  text={comment.text}
                  tone="xiaohongshu"
                  variant="inline"
                  collapseBilingualTranslation={collapseBilingualTranslation}
                />
              </p>
              <div className="xhs-comment-actions">
                <div className="xhs-comment-text-actions">
                  <time className="xhs-comment-time" dateTime={comment.createdAt}>{formatTime(comment.createdAt)}</time>
                  <button type="button" onClick={() => onReply(comment)}>回覆</button>
                  <button type="button" onClick={() => onDeleteComment(comment)}>刪除</button>
                </div>
                <div className="xhs-comment-vote-actions">
                  <button
                    type="button"
                    className={`xhs-comment-vote-btn ${comment.liked ? "is-active" : ""}`}
                    onClick={() => onVoteComment(comment, "like")}
                    aria-label="按讚評論"
                  >
                    <Heart size={20} strokeWidth={2.15} fill={comment.liked ? "currentColor" : "none"} />
                    {comment.likeCount > 0 ? <span>{formatCount(comment.likeCount)}</span> : null}
                  </button>
                  <button
                    type="button"
                    className={`xhs-comment-vote-btn ${comment.disliked ? "is-active is-disliked" : ""}`}
                    onClick={() => onVoteComment(comment, "dislike")}
                    aria-label="點踩評論"
                  >
                    <XhsDislikeIcon />
                    {comment.dislikeCount > 0 ? <span>{formatCount(comment.dislikeCount)}</span> : null}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

/** 沒生成出來時要再要一次的是哪一件；已經做好的部分記著，不重做 */
type XhsRetryPlan =
  | { kind: "home"; feedDone: boolean }
  | { kind: "publish"; noteId: string; npcDone: boolean; left: string[] }
  | { kind: "comment"; noteId: string; commentId: string; mentionId?: string; characterDone: boolean; npcDone: boolean }
  | { kind: "dm"; threadId: string }
  | { kind: "more"; noteId: string };

export function XiaohongshuApp({ onClose, onNotice, visible = true, onIdle, onBusyChange }: XiaohongshuAppProps) {
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const [state, setState] = useState<XiaohongshuState>(() => loadXiaohongshuState());
  const [characters, setCharacters] = useState<Character[]>([]);
  const [selectedTab, setSelectedTab] = useState<XiaohongshuTabId>("home");
  const [homeFeedTab, setHomeFeedTab] = useState<XiaohongshuHomeFeedTab>("discover");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyState>("idle");
  const [error, setError] = useState("");
  const [debugErrorTitle, setDebugErrorTitle] = useState("暫時無法完成小紅書操作。");
  const [retryPlan, setRetryPlan] = useState<XhsRetryPlan | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState("");
  const [debugParseError, setDebugParseError] = useState("");
  const [imageMap, setImageMap] = useState<Record<string, string>>({});
  const [profileTopbarVisible, setProfileTopbarVisible] = useState(false);
  const [profileTab, setProfileTab] = useState<XiaohongshuProfileTab>("notes");
  const [commentDraft, setCommentDraft] = useState("");
  const [replyTarget, setReplyTarget] = useState<XiaohongshuComment | null>(null);
  const [commentComposerFocused, setCommentComposerFocused] = useState(false);
  const [videoCommentsOpen, setVideoCommentsOpen] = useState(false);
  const videoSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const videoLastWheelAtRef = useRef(0);
  const videoSettleTimerRef = useRef<number | null>(null);
  const [videoDragOffset, setVideoDragOffset] = useState(0);
  const [videoDragSettling, setVideoDragSettling] = useState(false);
  const [videoDragDirection, setVideoDragDirection] = useState<"previous" | "next" | null>(null);
  const [videoCaptionExpanded, setVideoCaptionExpanded] = useState(false);
  const [videoCaptionCanExpand, setVideoCaptionCanExpand] = useState(false);
  const [collapsedVideoCaption, setCollapsedVideoCaption] = useState("");
  const videoCaptionMeasureRef = useRef<HTMLDivElement | null>(null);
  const [messagePanel, setMessagePanel] = useState<XiaohongshuMessagePanel | null>(null);
  const [selectedDmThreadId, setSelectedDmThreadId] = useState<string | null>(null);
  const [dmDraft, setDmDraft] = useState("");
  const [dmEmojiOpen, setDmEmojiOpen] = useState(false);
  const [commentEmojiOpen, setCommentEmojiOpen] = useState(false);
  const [commentMentionOpen, setCommentMentionOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PendingDeleteTarget | null>(null);
  const [pendingFeedAction, setPendingFeedAction] = useState<PendingFeedAction | null>(null);
  const [profileDraft, setProfileDraft] = useState(state.profile);
  const [settingsDraft, setSettingsDraft] = useState(state.settings);
  const [expandedPrompts, setExpandedPrompts] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<XiaohongshuUserPostInput>({
    title: "",
    body: "",
    tags: [],
    image: {},
  });
  const [tagInput, setTagInput] = useState("");
  const draftLimits = readXiaohongshuDraftLimits(draft.title, tagInput);
  const cannotPublish = busy !== "idle" || (!draft.title.trim() && !draft.body.trim()) || draftLimits.over;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const profileCoverFileRef = useRef<HTMLInputElement | null>(null);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  // 生成要等很久：回來時看的是「現在」開著哪個對話
  const openDmThreadRef = useRef<string | null>(null);
  openDmThreadRef.current = selectedDmThreadId;
  // 連按兩下時 busy 還沒換上去
  const sendingCommentRef = useRef(false);
  const publishingRef = useRef(false);
  const pickedMentionRef = useRef("");
  // 各分頁共用同一個捲動容器：每一頁記自己捲到哪，換頁不會停在上一頁的位置
  const mainScrollTopsRef = useRef<Record<string, number>>({});
  const dmMessagesRef = useRef<HTMLDivElement | null>(null);
  // 筆記多時先畫看得到的，快捲到底再接著畫（每欄幾張）
  const [notesPerColumn, setNotesPerColumn] = useState(XHS_NOTES_STEP);

  // 隱藏的角色：選單、貼文、通知都先不列（資料照留）；按生成時也不叫他
  const characterView = useCharacterView();
  const pickable = useVisibleCharacters("xiaohongshu", characters);
  const shownNotes = useMemo(() => {
    const hidden = new Set(hiddenIdsIn("xiaohongshu"));
    return hidden.size ? state.notes.filter(note => note.source !== "character" || !hidden.has(note.authorId)) : state.notes;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.notes, characterView]);
  // 刪掉的角色：貼文只從首頁略過，資料和別的頁照舊。清單讀不到（不是真的空）就先照列
  const homeNotes = useMemo(() => {
    const roster = loadCharacters();
    if (!roster.length && !charactersCleared()) return shownNotes;
    const ids = new Set(roster.map(character => character.id));
    return shownNotes.filter(note => note.source !== "character" || ids.has(note.authorId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownNotes, characters]);
  const hiddenNames = new Set(characters.filter(item => isHiddenIn("xiaohongshu", item.id)).flatMap(item => [item.name, resolveCharacterXiaohongshuDisplayName(item)]));
  const shownNotifications = hiddenNames.size ? state.notifications.filter(item => item.type === "dm" || !hiddenNames.has(item.threadName?.trim() || item.actorName)) : state.notifications;
  const joining = (ids: string[]) => ids.filter(id => !isHiddenIn("xiaohongshu", id));

  const selectedNote = selectedNoteId ? shownNotes.find(note => note.id === selectedNoteId) ?? null : null;
  const requestClose = () => onClose(busy !== "idle");
  const commentComposerExpanded = commentComposerFocused || Boolean(commentDraft.trim()) || Boolean(replyTarget) || commentEmojiOpen || commentMentionOpen;
  const unreadCount = shownNotifications.reduce((total, item) => total + notificationUnreadWeight(item), 0);
  const engagementUnreadCount = shownNotifications.reduce((total, item) => {
    if (item.type !== "like" && item.type !== "save") return total;
    return total + notificationUnreadWeight(item);
  }, 0);
  const followUnreadCount = shownNotifications.filter(item => item.unread && item.type === "follow").length;
  const commentUnreadCount = shownNotifications.filter(item => item.unread && item.type === "comment").length;
  const dmNotifications = shownNotifications.filter(item => item.type === "dm");
  const dmThreads = useMemo<XiaohongshuDmThread[]>(() => {
    const groups = new Map<string, XiaohongshuNotification[]>();
    dmNotifications.forEach((notice) => {
      const threadName = notice.threadName?.trim() || notice.actorName.trim() || "小紅書使用者";
      const threadId = notice.threadId?.trim() || `dm:${threadName}`;
      groups.set(threadId, [...(groups.get(threadId) ?? []), notice]);
    });
    return Array.from(groups.entries())
      .flatMap(([threadId, notifications]) => {
        // 存檔是新的在前面：先倒過來，同一時間的才照先後
        const sorted = [...notifications].reverse().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
        const latest = sorted[sorted.length - 1];
        if (!latest) return [];
        const actorName = latest.threadName || sorted.find(item => item.direction !== "outgoing")?.actorName || latest.actorName || "小紅書使用者";
        return [{
          id: threadId,
          actorName,
          notifications: sorted,
          latest,
          unreadCount: sorted.reduce((total, item) => total + notificationUnreadWeight(item), 0),
        }];
      })
      .sort((a, b) => Date.parse(b.latest.createdAt) - Date.parse(a.latest.createdAt));
  }, [dmNotifications]);
  const mainViewKey = selectedTab === "home" ? `home:${homeFeedTab}` : selectedTab === "messages" ? `messages:${messagePanel ?? ""}` : selectedTab;
  const selectedDmThread = selectedDmThreadId ? dmThreads.find(thread => thread.id === selectedDmThreadId) ?? null : null;
  const selectedMessageNotifications = messagePanel
    ? shownNotifications.filter(item => messagePanel === "engagement" ? item.type === "like" || item.type === "save" : item.type === messagePanel)
    : [];
  const selectedMessagePanelLabel = messagePanel === "engagement" ? "按讚和收藏" : messagePanel === "follow" ? "新增關注" : messagePanel === "comment" ? "評論" : "";
  const selectedMessagePanelTitle = messagePanel === "engagement" ? "收到的贊和收藏" : selectedMessagePanelLabel;
  const isMessageSubpage = selectedTab === "messages" && (Boolean(messagePanel) || Boolean(selectedDmThread));
  const selectedAuthorAccount = selectedNote ? makeAccountFromNote(selectedNote) : null;
  const selectedAuthorFollowing = isFollowingAccount(selectedAuthorAccount);

  useEffect(() => {
    const isBusy = busy !== "idle";
    onBusyChange?.(isBusy);
    if (!visible && !isBusy) {
      onIdle?.();
    }
  }, [busy, visible, onBusyChange, onIdle]);

  const hiddenFeedNoteIds = useMemo(() => new Set(state.feedHiddenNoteIds), [state.feedHiddenNoteIds]);
  const followedAccountKeys = useMemo(() => new Set(state.socialGraph.following.map(accountKey)), [state.socialGraph.following]);
  const discoverNotes = useMemo(() => homeNotes.filter(note => note.type === "post" && note.feedScope !== "nearby" && !hiddenFeedNoteIds.has(note.id)).sort(newestFirst), [hiddenFeedNoteIds, homeNotes]);
  const nearbyNotes = useMemo(() => shownNotes.filter(note => note.type === "post" && note.feedScope === "nearby" && !hiddenFeedNoteIds.has(note.id)).sort(newestFirst), [hiddenFeedNoteIds, shownNotes]);
  const followedNotes = useMemo(() => homeNotes.filter(note => note.source !== "user" && !hiddenFeedNoteIds.has(note.id) && followedAccountKeys.has(noteAuthorKey(note))).sort(newestFirst), [followedAccountKeys, hiddenFeedNoteIds, homeNotes]);
  const videoNotes = useMemo(() => homeNotes.filter(note => note.type === "video" && !hiddenFeedNoteIds.has(note.id)).sort(newestFirst), [hiddenFeedNoteIds, homeNotes]);
  const activeHomeNotes = homeFeedTab === "follow" ? followedNotes : homeFeedTab === "video" ? videoNotes : discoverNotes;
  // 從收藏點開刪掉的角色的影片，也要能滑到上下一支
  const swipeVideos = useMemo(() => selectedNote?.type === "video" && !hiddenFeedNoteIds.has(selectedNote.id) && !videoNotes.includes(selectedNote) ? [...videoNotes, selectedNote].sort(newestFirst) : videoNotes, [hiddenFeedNoteIds, selectedNote, videoNotes]);
  const activeVideoNoteIndex = useMemo(() => swipeVideos.findIndex(note => note.id === selectedNoteId), [selectedNoteId, swipeVideos]);
  const activeVideoCaption = selectedNote?.type === "video" ? selectedNote.body : "";
  const myNotes = useMemo(() => state.notes.filter(note => note.source === "user").sort(newestFirst), [state.notes]);
  const profileNotes = useMemo(() => {
    if (profileTab === "notes") return myNotes;
    const ids = profileTab === "comments"
      ? [
          ...state.userInteractions.commentedNoteIds,
          ...state.notes.filter(note => note.comments.some(comment => comment.authorType === "user")).map(note => note.id),
        ]
      : profileTab === "saved"
        ? [
            ...state.userInteractions.savedNoteIds,
            ...state.notes.filter(note => note.saved).map(note => note.id),
          ]
        : profileTab === "liked"
          ? [
              ...state.userInteractions.likedNoteIds,
              ...state.notes.filter(note => note.liked).map(note => note.id),
            ]
          : [];
    const idSet = new Set(ids);
    return shownNotes
      .filter(note => idSet.has(note.id))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [myNotes, profileTab, shownNotes, state.notes, state.userInteractions]);
  const homeColumns = useMemo(() => splitColumns(activeHomeNotes), [activeHomeNotes]);
  const nearbyColumns = useMemo(() => splitColumns(nearbyNotes), [nearbyNotes]);
  const profileColumns = useMemo(() => splitColumns(profileNotes), [profileNotes]);
  const videoMovableStyle: CSSProperties = {
    transform: `translate3d(0, ${videoDragOffset}px, 0)`,
    transition: videoDragSettling ? "transform 190ms cubic-bezier(0.2, 0.82, 0.2, 1)" : "none",
    willChange: "transform",
  };
  const videoPreviewNote = videoDragDirection ? getSiblingVideo(videoDragDirection) : undefined;
  const videoPreviewStyle: CSSProperties | null = videoDragDirection
    ? {
        transform:
          videoDragDirection === "next"
            ? `translate3d(0, calc(${videoDragOffset}px + 100vh), 0)`
            : `translate3d(0, calc(${videoDragOffset}px - 100vh), 0)`,
        transition: videoDragSettling ? "transform 190ms cubic-bezier(0.2, 0.82, 0.2, 1)" : "none",
        willChange: "transform",
        pointerEvents: "none",
      }
    : null;
  const userIdentity = useMemo(() => resolveUserIdentity(undefined, "xiaohongshu") ?? resolveUserIdentity(), []);
  const userAvatar = userIdentity?.avatarUrl || pickDefaultAvatar(`user:${userIdentity?.id || state.profile.nickname}`);
  const profileCoverImage = state.profile.coverImageAssetId ? imageMap[state.profile.coverImageAssetId] : "";
  const profileCoverStyle: CSSProperties | undefined = profileCoverImage
    ? { backgroundImage: `linear-gradient(180deg, rgba(0,0,0,0.34), rgba(0,0,0,0.54)), url(${profileCoverImage})` }
    : undefined;
  const profileStats = useMemo(() => ({
    followingCount: state.socialGraph.following.length,
    followerCount: state.socialGraph.followers.length,
    likedAndSavedCount: state.notes
      .filter(note => note.source === "user")
      .reduce((total, note) => total + note.likeCount + note.saveCount, 0),
  }), [state.notes, state.socialGraph.followers.length, state.socialGraph.following.length]);
  const characterAvatarMap = useMemo(() => {
    const map = new Map<string, string>();
    characters.forEach((character) => {
      if (character.avatar) map.set(character.id, character.avatar);
    });
    return map;
  }, [characters]);
  const followedMentionCharacters = useMemo(() => {
    const characterById = new Map(pickable.map(character => [character.id, character]));
    return orderByCharacter(state.socialGraph.following, account => account.id)
      .filter(account => account.type === "character")
      .map(account => {
        const character = characterById.get(account.id);
        if (!character) return null;
        return {
          account,
          character,
          displayName: account.name || resolveCharacterXiaohongshuDisplayName(character),
          avatar: account.avatar || character.avatar || "",
        };
      })
      .filter((item): item is { account: XiaohongshuAccount; character: Character; displayName: string; avatar: string } => Boolean(item));
  }, [pickable, state.socialGraph.following]);

  function findMentionCharacterInText(text: string): Character | undefined {
    const picked = (id: string) => Number(id === pickedMentionRef.current);
    return [...followedMentionCharacters]
      .sort((left, right) => right.displayName.length - left.displayName.length || picked(right.character.id) - picked(left.character.id))
      // 前面緊接英數字的是電子郵件，不是在叫人
      .find(item => text.split(`@${item.displayName}`).slice(0, -1).some(before => !/^[A-Za-z0-9]/.test(item.displayName) || !/[A-Za-z0-9._-]$/.test(before)))
      ?.character;
  }

  function clearErrorState() {
    setError("");
    setRetryPlan(null);
    setDebugErrorTitle("暫時無法完成小紅書操作。");
    setDebugRawOutput("");
    setDebugParseError("");
  }

  function handleGenerationError(err: unknown, title = "暫時無法完成小紅書操作。", plan: XhsRetryPlan | null = null) {
    const message = err instanceof Error ? err.message : String(err);
    setRetryPlan(plan);
    setDebugErrorTitle(title);
    setError(message);
    if (err instanceof XiaohongshuGenerationError) {
      setDebugRawOutput(err.rawOutput || "");
      setDebugParseError(err.parseError || "");
    } else {
      setDebugRawOutput("");
      setDebugParseError(message);
    }
    // 畫面開著就看中央那張，不再疊一條；放到背景生成的才跳提示
    if (!visibleRef.current) onNotice?.(message);
  }

  function resolveAuthorAvatar(source: XiaohongshuAuthorType, authorId: string, authorName: string, seed: string): string {
    if (source === "user") return userAvatar;
    if (source === "character") return characterAvatarMap.get(authorId) || pickDefaultAvatar(`character:${authorId || authorName}`);
    return pickDefaultAvatar(`npc:${authorName || authorId || seed}`);
  }

  function getNoteAvatar(note: XiaohongshuNote): string {
    return resolveAuthorAvatar(note.source, note.authorId, note.authorName, note.id);
  }

  function getCommentAvatar(comment: XiaohongshuComment): string {
    return resolveAuthorAvatar(comment.authorType, comment.authorId, comment.authorName, comment.id);
  }

  function getNotificationAvatar(actorName: string, seed: string): string {
    const character = characters.find(item =>
      item.name === actorName || resolveCharacterXiaohongshuDisplayName(item) === actorName
    );
    if (character?.avatar) return character.avatar;
    if (actorName === state.profile.nickname || actorName === userIdentity?.name) return userAvatar;
    return pickDefaultAvatar(`notice:${actorName || seed}`);
  }

  function getNotificationNote(notice: XiaohongshuNotification): XiaohongshuNote | null {
    if (!notice.noteId) return null;
    return state.notes.find(note => note.id === notice.noteId) ?? null;
  }

  function renderNotificationThumbnail(notice: XiaohongshuNotification) {
    const note = getNotificationNote(notice);
    if (note?.imageAssetId && imageMap[note.imageAssetId]) {
      return <img src={imageMap[note.imageAssetId]} alt="" />;
    }
    return <span>{getXhsPlainText(notice.thumbnailText || note?.title || "筆記")}</span>;
  }

  function notificationEngagementCount(notice: XiaohongshuNotification): number {
    if (notice.type !== "like" && notice.type !== "save") return 1;
    return Math.max(1, Math.round(notice.count ?? parseNotificationCountFromText(notice.text)));
  }

  function notificationUnreadWeight(notice: XiaohongshuNotification): number {
    if (!notice.unread) return 0;
    return notificationEngagementCount(notice);
  }

  function notificationActorLabel(notice: XiaohongshuNotification) {
    if (notice.type === "like" || notice.type === "save") {
      const match = notice.text.match(/^(.+?)等\s*[0-9０-９][\d０-９.．,，]*\s*(?:[kKwW萬千]\s*(?:[\d０-９]+[千百]?)?)?\s*人/);
      return match?.[1]?.trim() || notice.actorName;
    }
    return notice.actorName;
  }

  function formatNotificationAction(notice: XiaohongshuNotification) {
    if (notice.type === "like") {
      const count = notificationEngagementCount(notice);
      return count > 1 ? `等${formatCount(count)}人讚了你的筆記` : "讚了你的筆記";
    }
    if (notice.type === "save") {
      const count = notificationEngagementCount(notice);
      return count > 1 ? `等${formatCount(count)}人收藏了你的筆記` : "收藏了你的筆記";
    }
    if (notice.type === "follow") return "關注了你";
    if (notice.type === "comment") return "評論了你的筆記";
    return notice.text;
  }

  function formatNotificationPreview(notice: XiaohongshuNotification) {
    if (notice.type !== "comment") return "";
    // 名字可能帶括號之類的符號，不能直接拼進比對式
    const rest = notice.text.startsWith(notice.actorName) ? notice.text.slice(notice.actorName.length) : "";
    const lead = /^\s*(評論了你的筆記|回覆了你)[:：]?\s*/.exec(rest)?.[0];
    return (lead ? rest.slice(lead.length) : notice.text).trim();
  }

  function notificationMatchesMessagePanel(notice: XiaohongshuNotification, panel: XiaohongshuMessagePanel): boolean {
    if (panel === "engagement") return notice.type === "like" || notice.type === "save";
    return notice.type === panel;
  }

  function handleOpenMessagePanel(panel: XiaohongshuMessagePanel) {
    mainScrollTopsRef.current[`messages:${panel}`] = 0;
    setSelectedDmThreadId(null);
    setMessagePanel(panel);
    const shownIds = new Set(shownNotifications.map(notice => notice.id));
    setState((current) => {
      let hasUnread = false;
      const notifications = current.notifications.map((notice) => {
        if (!notice.unread || !shownIds.has(notice.id) || !notificationMatchesMessagePanel(notice, panel)) return notice;
        hasUnread = true;
        return { ...notice, unread: false };
      });
      if (!hasUnread) return current;
      return saveXiaohongshuState({
        ...current,
        notifications,
      });
    });
  }

  function handleOpenDmThread(thread: XiaohongshuDmThread) {
    setMessagePanel(null);
    setSelectedDmThreadId(thread.id);
    const noticeIds = new Set(thread.notifications.map(notice => notice.id));
    setState((current) => {
      let hasUnread = false;
      const notifications = current.notifications.map((notice) => {
        if (!notice.unread || !noticeIds.has(notice.id)) return notice;
        hasUnread = true;
        return { ...notice, unread: false };
      });
      if (!hasUnread) return current;
      return saveXiaohongshuState({
        ...current,
        notifications,
      });
    });
  }

  function createOutgoingDmMessage(thread: XiaohongshuDmThread, text: string, createdAt = new Date().toISOString()): XiaohongshuNotification {
    const userName = state.profile.nickname || userIdentity?.name || "我";
    return {
      ...makeXiaohongshuNotification({
        type: "dm",
        actorName: userName,
        text,
        thumbnailText: "私信",
        direction: "outgoing",
        threadId: thread.id,
        threadName: thread.actorName,
        unread: false,
      }),
      createdAt,
    };
  }

  function handleSendDmMessage(thread: XiaohongshuDmThread) {
    const text = dmDraft.trim();
    if (!text || busy !== "idle") return;
    setDmDraft("");
    setDmEmojiOpen(false);
    clearErrorState();
    const userMessage = createOutgoingDmMessage(thread, text);
    const current = saveXiaohongshuState({
      ...state,
      notifications: [userMessage, ...state.notifications],
    });
    setState(current);
  }

  /** 視窗裡的「重新生成」：她的留言、筆記、私信都已經在了，只再要一次還沒拿到的 */
  function runAgain(plan: XhsRetryPlan) {
    if (busy !== "idle") return;
    if (plan.kind === "home") { void handleGenerateHomeContent(plan.feedDone); return; }
    if (plan.kind === "dm") {
      const thread = dmThreads.find(item => item.id === plan.threadId);
      if (thread) void handleGenerateDmReply(thread, true);
      return;
    }
    const note = state.notes.find(item => item.id === plan.noteId);
    if (!note) { onNotice?.("這篇筆記已經刪掉了"); return; }
    if (plan.kind === "more") { void handleLoadMoreComments(note); return; }
    clearErrorState();
    if (plan.kind === "publish") {
      void reactToUserNote(state, note, { ...plan }).finally(() => setBusy("idle"));
      return;
    }
    const comment = note.comments.find(item => item.id === plan.commentId);
    if (!comment) { onNotice?.("這則留言已經刪掉了"); return; }
    void replyToUserComment(state, comment, { ...plan });
  }

  /** again：上次沒回成，照已經發出去的再要一次；輸入框裡新打的字不動 */
  async function handleGenerateDmReply(thread: XiaohongshuDmThread, again = false) {
    if (busy !== "idle") return;
    setBusy("dm-reply");
    clearErrorState();
    setDmEmojiOpen(false);
    const pendingText = again ? "" : dmDraft.trim();
    const pendingMessage = pendingText ? createOutgoingDmMessage(thread, pendingText, new Date().toISOString()) : null;
    if (pendingMessage) setDmDraft("");
    const current = pendingMessage
      ? saveXiaohongshuState({
          ...state,
          notifications: [pendingMessage, ...state.notifications],
        })
      : state;
    if (pendingMessage) setState(current);
    const threadId = thread.id;
    const threadName = thread.actorName;
    const userName = state.profile.nickname || userIdentity?.name || "我";
    const baseMessages = pendingMessage ? [...thread.notifications, pendingMessage] : thread.notifications;
    const latestUserText = pendingMessage?.text ?? [...baseMessages].reverse().find(message => message.direction === "outgoing")?.text ?? "";
    if (!latestUserText) {
      setBusy("idle");
      onNotice?.("請先發送一條私信");
      return;
    }
    try {
      const reply = await generateXiaohongshuNpcDmReply({
        threadName,
        userName,
        messages: baseMessages,
        latestUserText,
        settings: current.settings,
      });
      const replies = reply.messages
        .filter(Boolean)
        .map((message, index) => ({
          ...makeXiaohongshuNotification({
            type: "dm" as const,
            actorName: threadName,
            text: message,
            thumbnailText: "私信",
            direction: "incoming" as const,
            threadId,
            threadName,
            unread: !visibleRef.current || openDmThreadRef.current !== threadId,
          }),
          createdAt: new Date(Date.now() + index + 1).toISOString(),
        }));
      if (replies.length > 0) {
        commitGenerated(current, {
          ...current,
          notifications: [...replies, ...current.notifications],
        });
      } else {
        onNotice?.("這次沒有回覆內容，想要的話再按一次（會再算一次）");
      }
    } catch (err) {
      handleGenerationError(err, "暫時無法生成私信回覆。", { kind: "dm", threadId });
    } finally {
      setBusy("idle");
    }
  }

  function touchCharacterMemory(character: Character) {
    incrementEventCounter(character.id);
    maybeRunSummarization(character.id, character.name)
      .catch(err => console.warn("[Xiaohongshu] Summarization check failed:", err));
  }

  function recordCharacterThreadCommentEvents(
    character: Character,
    sourceNote: XiaohongshuNote,
    appliedNote: XiaohongshuNote,
    threadComments: XiaohongshuComment[],
  ) {
    threadComments
      .filter(comment =>
        comment.authorType === "character"
        && comment.authorId === character.id
        && comment.text.trim()
        && (comment.replyToCommentId || comment.replyTo)
      )
      .forEach((comment) => {
        const targetComment = comment.replyToCommentId
          ? appliedNote.comments.find(item => item.id === comment.replyToCommentId)
          : undefined;
        recordXiaohongshuReplyEvent({
          characterId: character.id,
          characterName: character.name,
          note: sourceNote,
          comment,
          targetComment,
        });
      });
  }

  function makeCharacterAccount(character: Character): XiaohongshuAccount {
    return {
      type: "character",
      id: character.id,
      name: resolveCharacterXiaohongshuDisplayName(character),
      avatar: character.avatar || undefined,
      followedAt: new Date().toISOString(),
    };
  }

  function makeAccountFromNote(note: XiaohongshuNote): XiaohongshuAccount | null {
    if (note.source === "user") return null;
    return {
      type: note.source,
      id: note.authorId || (note.source === "npc" ? makeXiaohongshuNpcId(note.authorName) : note.source),
      name: note.authorName,
      followedAt: new Date().toISOString(),
    };
  }

  function isFollowingAccount(account: Pick<XiaohongshuAccount, "type" | "id"> | null): boolean {
    if (!account) return false;
    const key = accountKey(account);
    return state.socialGraph.following.some(item => accountKey(item) === key);
  }

  function addFollowersToState(current: XiaohongshuState, accounts: XiaohongshuAccount[], note?: XiaohongshuNote): { next: XiaohongshuState; added: XiaohongshuAccount[] } {
    const existing = new Set(current.socialGraph.followers.map(accountKey));
    const added = dedupeAccounts(accounts.filter(account => account.name.trim()))
      .filter(account => !existing.has(accountKey(account)))
      .map(account => ({ ...account, followedAt: account.followedAt || new Date().toISOString() }));
    if (added.length === 0) return { next: current, added };
    const notifications = added.map(account => makeXiaohongshuNotification({
      type: "follow" as const,
      noteId: note?.id,
      actorName: account.name,
      text: `${account.name} 關注了你`,
      thumbnailText: note?.title,
      unread: true,
    }));
    return {
      added,
      next: {
        ...current,
        profile: {
          ...current.profile,
          followerCount: current.socialGraph.followers.length + added.length,
        },
        socialGraph: {
          ...current.socialGraph,
          followers: [...added, ...current.socialGraph.followers],
        },
        notifications: [...notifications, ...current.notifications],
      },
    };
  }

  useEffect(() => {
    const refresh = () => setCharacters(loadCharacters());
    refresh();
    window.addEventListener(CHARACTERS_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(CHARACTERS_UPDATED_EVENT, refresh);
  }, []);

  useEffect(() => {
    const handleExternalUpdate = () => {
      setState(loadXiaohongshuState());
      setImageMap({});
    };
    window.addEventListener("xiaohongshu-updated", handleExternalUpdate);
    return () => window.removeEventListener("xiaohongshu-updated", handleExternalUpdate);
  }, []);

  useEffect(() => {
    setProfileTopbarVisible(false);
    if (selectedTab !== "messages") {
      setMessagePanel(null);
      setSelectedDmThreadId(null);
      setDmEmojiOpen(false);
    }
  }, [selectedTab]);

  // 打到一半的私信和評論：離開再回來還在（各自記在那個對話、那篇筆記底下）
  const dmDraftsRef = useRef<Record<string, string>>({});
  const commentDraftsRef = useRef<Record<string, { text: string; reply: XiaohongshuComment | null }>>({});

  useEffect(() => {
    setDmDraft((selectedDmThreadId && dmDraftsRef.current[selectedDmThreadId]) || "");
    setDmEmojiOpen(false);
  }, [selectedDmThreadId]);

  // 只在內容變動時記；換對話、換筆記的那一次畫面還是舊字，不能記到新的底下
  useEffect(() => {
    if (selectedDmThreadId) dmDraftsRef.current[selectedDmThreadId] = dmDraft;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dmDraft]);

  useEffect(() => {
    if (selectedNoteId) commentDraftsRef.current[selectedNoteId] = { text: commentDraft, reply: replyTarget };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commentDraft, replyTarget]);

  useEffect(() => {
    // 滑到一半就按返回：不能讓排好的換片又把影片打開
    if (!selectedNoteId && videoSettleTimerRef.current !== null) {
      window.clearTimeout(videoSettleTimerRef.current);
      videoSettleTimerRef.current = null;
    }
    const kept = selectedNoteId ? commentDraftsRef.current[selectedNoteId] : undefined;
    setCommentDraft(kept?.text ?? "");
    setReplyTarget(kept?.text ? kept.reply : null);
    setCommentComposerFocused(false);
    setVideoCommentsOpen(false);
    setVideoDragOffset(0);
    setVideoDragSettling(false);
    setVideoDragDirection(null);
    setVideoCaptionExpanded(false);
    setVideoCaptionCanExpand(false);
    setCollapsedVideoCaption("");
  }, [selectedNoteId]);

  useLayoutEffect(() => {
    if (selectedNoteId) {
      detailScrollRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
      return;
    }
    mainScrollRef.current?.scrollTo({ top: mainScrollTopsRef.current[mainViewKey] ?? 0, left: 0, behavior: "auto" });
  }, [selectedNoteId, selectedDmThreadId, mainViewKey]);

  // 私信打開和有新訊息時停在最新那一則
  const dmMessageCount = selectedDmThread?.notifications.length ?? 0;
  useLayoutEffect(() => {
    const pane = dmMessagesRef.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [selectedDmThreadId, dmMessageCount]);

  useEffect(() => {
    return () => {
      if (videoSettleTimerRef.current !== null) {
        window.clearTimeout(videoSettleTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeVideoCaption) {
      setVideoCaptionCanExpand(false);
      setCollapsedVideoCaption("");
      return;
    }
    if (videoCaptionExpanded) return;

    const frame = window.requestAnimationFrame(() => {
      const measureNode = videoCaptionMeasureRef.current;
      if (!measureNode) return;

      const computedStyle = window.getComputedStyle(measureNode);
      const lineHeight = Number.parseFloat(computedStyle.lineHeight) || 19.6;
      const maxHeight = lineHeight * 3 + 1;

      measureNode.textContent = activeVideoCaption;
      if (measureNode.scrollHeight <= maxHeight) {
        setVideoCaptionCanExpand(false);
        setCollapsedVideoCaption(activeVideoCaption);
        return;
      }

      let left = 0;
      let right = activeVideoCaption.length;
      let best = "";
      while (left <= right) {
        const middle = Math.floor((left + right) / 2);
        const candidate = activeVideoCaption.slice(0, middle).trimEnd();
        measureNode.textContent = `${candidate}...  展開`;
        if (measureNode.scrollHeight <= maxHeight) {
          best = candidate;
          left = middle + 1;
        } else {
          right = middle - 1;
        }
      }

      setVideoCaptionCanExpand(true);
      setCollapsedVideoCaption(best.slice(0, Math.max(0, best.length - 1)).trimEnd());
    });

    return () => window.cancelAnimationFrame(frame);
  }, [selectedNote?.id, activeVideoCaption, videoCaptionExpanded]);

  useEffect(() => {
    const assetIds = Array.from(new Set([
      ...state.notes.flatMap(note => (note.imageAssetIds && note.imageAssetIds.length > 0 ? note.imageAssetIds : [note.imageAssetId])),
      state.profile.coverImageAssetId,
    ].filter(Boolean))) as string[];
    assetIds.forEach((assetId) => {
      if (imageMap[assetId]) return;
      getChatImageFromIndexedDB(assetId)
        .then((dataUrl) => {
          if (dataUrl) setImageMap(prev => ({ ...prev, [assetId]: dataUrl }));
        })
        .catch(() => undefined);
    });
  }, [state.notes, state.profile.coverImageAssetId, imageMap]);

  function persist(next: XiaohongshuState) {
    const saved = saveXiaohongshuState(next);
    setState(saved);
    return saved;
  }

  /** 生成完存回去：只把新增的加到現在的狀態上，等的時候按的讚、刪的筆記、改的設定都算數 */
  function commitGenerated(base: XiaohongshuState, next: XiaohongshuState): XiaohongshuState {
    return persist(mergeXiaohongshuGenerated(base, next, loadXiaohongshuState()));
  }

  async function generateNpcFeedState(baseState: XiaohongshuState, activeSettings: XiaohongshuState["settings"]): Promise<{ state: XiaohongshuState; generated: XiaohongshuNote[] }> {
    const generated = await generateXiaohongshuNpcFeed(
      activeSettings,
      baseState.socialGraph.following.filter(account => account.type === "npc"),
      baseState.profile.ipLocation,
      baseState.profile.nickname,
    );
    if (generated.length === 0) throw new Error("沒有解析到小紅書筆記。");
    return {
      generated,
      state: commitGenerated(baseState, { ...baseState, notes: [...generated, ...baseState.notes] }),
    };
  }

  async function generateCharacterActivityState(baseState: XiaohongshuState, activeSettings: XiaohongshuState["settings"]): Promise<XiaohongshuState> {
    const ids = joining(activeSettings.participantCharacterIds);
    let current = baseState;
    if (ids.length === 0) return current;

    const participants = ids
      .map(characterId => characters.find(item => item.id === characterId))
      .filter((character): character is Character => Boolean(character));
    let successCount = 0;
    let firstError: unknown = null;

    for (const character of participants) {
      let activity: ParsedXiaohongshuCharacterActivity | null = null;
      try {
        // 隱藏角色的、清空掉的不拿給角色看
        const cleared = new Set(loadXiaohongshuState().feedHiddenNoteIds);
        const readable = current.notes.filter(note => !cleared.has(note.id) && !(note.source === "character" && isHiddenIn("xiaohongshu", note.authorId)));
        activity = await generateXiaohongshuCharacterActivity(character.id, readable.slice(0, 30), activeSettings);
      } catch (err) {
        firstError ??= err;
        console.warn("[Xiaohongshu] Character activity failed:", character.name, err);
        continue;
      }
      if (!activity) continue;
      successCount += 1;

      const collectedNotifications: XiaohongshuState["notifications"] = [];
      const now = loadXiaohongshuState();
      const stillThere = new Set(now.notes.map(note => note.id).filter(id => !now.feedHiddenNoteIds.includes(id)));
      const updatedNotes = current.notes.map((note) => {
        const related = stillThere.has(note.id) ? activity.comments.filter(comment => comment.noteId === note.id) : [];
        if (related.length === 0) return note;
        let nextNote = note;
        for (const parsed of related) {
          if (!parsed.text.trim()) continue;
          const result = applyCharacterActivityComment({
            note: nextNote,
            character,
            text: parsed.text,
            liked: parsed.liked,
            saved: parsed.saved,
            thread: parsed.thread,
          });
          nextNote = result.note;
          collectedNotifications.push(...result.notifications);
          recordXiaohongshuCommentEvent({
            characterId: character.id,
            characterName: character.name,
            note,
            comment: result.mainComment,
            liked: parsed.liked,
            saved: parsed.saved,
          });
          recordCharacterThreadCommentEvents(character, note, result.note, result.threadComments);
          touchCharacterMemory(character);
        }
        return nextNote;
      });
      const characterPost = createCharacterPost(character, activity);
      if (characterPost) {
        recordXiaohongshuPostEvent({
          characterId: character.id,
          characterName: character.name,
          note: characterPost,
        });
        recordCharacterThreadCommentEvents(character, characterPost, characterPost, characterPost.comments);
        touchCharacterMemory(character);
      }
      current = commitGenerated(current, {
        ...current,
        notes: characterPost ? [characterPost, ...updatedNotes] : updatedNotes,
        notifications: collectedNotifications.length > 0
          ? [...collectedNotifications, ...current.notifications]
          : current.notifications,
      });
    }

    if (successCount === 0 && firstError) {
      throw firstError instanceof Error ? firstError : new Error(String(firstError));
    }
    return current;
  }

  /** feedDone：上次筆記已經生好、只差角色那段，就不再要一批筆記 */
  async function handleGenerateHomeContent(feedDone = false) {
    if (busy !== "idle") return;
    clearErrorState();
    try {
      const activeSettings = state.settings;
      let withNpc = state;
      if (!feedDone) {
        setBusy("npc-feed");
        withNpc = (await generateNpcFeedState(state, activeSettings)).state;
        feedDone = true;
      }

      if (joining(activeSettings.participantCharacterIds).length > 0) {
        setBusy("character-activity");
        await generateCharacterActivityState(withNpc, activeSettings);
      }
      onNotice?.("小紅書內容已生成");
    } catch (err) {
      handleGenerationError(err, "暫時無法重新整理小紅書內容。", { kind: "home", feedDone });
    } finally {
      setBusy("idle");
    }
  }

  function handleSaveProfile() {
    persist({
      ...state,
      profile: {
        ...profileDraft,
        followingCount: profileStats.followingCount,
        followerCount: profileStats.followerCount,
        likedAndSavedCount: profileStats.likedAndSavedCount,
      },
    });
    setProfileOpen(false);
  }

  function handleSaveSettings() {
    persist({
      ...state,
      settings: {
        ...settingsDraft,
        bilingualTranslationPrompt: settingsDraft.bilingualTranslationPrompt.trim() || DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT,
        sendToCharacterProbability: Math.max(0, Math.min(100, Number(settingsDraft.sendToCharacterProbability) || 0)),
      },
    });
    setSettingsOpen(false);
  }

  function handleResetSettingsDraft() {
    setSettingsDraft(DEFAULT_XIAOHONGSHU_SETTINGS);
  }

  async function processImageFile(file: File): Promise<XiaohongshuDraftImage | null> {
    return new Promise((resolve) => {
      const image = new Image();
      const objectUrl = URL.createObjectURL(file);
      image.onload = () => {
        const canvas = document.createElement("canvas");
        const maxSize = 960;
        const sourceWidth = image.width;
        let sourceHeight = image.height;
        const sourceX = 0;
        let sourceY = 0;
        if (sourceHeight / sourceWidth > XHS_MAX_IMAGE_HEIGHT_RATIO) {
          sourceHeight = Math.round(sourceWidth * XHS_MAX_IMAGE_HEIGHT_RATIO);
          sourceY = Math.round((image.height - sourceHeight) / 2);
        }
        let width = sourceWidth;
        let height = sourceHeight;
        if (width > maxSize || height > maxSize) {
          if (width > height) {
            height = Math.round(height / width * maxSize);
            width = maxSize;
          } else {
            width = Math.round(width / height * maxSize);
            height = maxSize;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) {
          URL.revokeObjectURL(objectUrl);
          resolve(null);
          return;
        }
        context.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, width, height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(objectUrl);
          if (!blob) {
            resolve(null);
            return;
          }
          saveChatImageToIndexedDB(blob).then((assetId) => {
            const preview = URL.createObjectURL(blob);
            setImageMap(prev => ({ ...prev, [assetId]: preview }));
            resolve({ assetId, dataUrl: preview, width: canvas.width, height: canvas.height });
          }).catch((err) => {
            noticeSaveError(err, "圖片");
            resolve(null);
          });
        }, "image/jpeg", 0.82);
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      };
      image.src = objectUrl;
    });
  }

  async function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (files.length === 0) return;
    const results = (await Promise.all(files.map(processImageFile))).filter((img): img is XiaohongshuDraftImage => Boolean(img));
    if (results.length === 0) return;
    setDraft((prev) => {
      const existing = prev.images || (prev.image?.dataUrl ? [prev.image] : []);
      const nextImages = [...existing, ...results];
      return {
        ...prev,
        image: nextImages[0] || {},
        images: nextImages,
      };
    });
  }

  async function handleProfileCoverChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const maxWidth = 1440;
      let width = image.width;
      let height = image.height;
      if (width > maxWidth) {
        height = Math.round(height / width * maxWidth);
        width = maxWidth;
      }
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      context.drawImage(image, 0, 0, width, height);
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(objectUrl);
        if (!blob) return;
        saveChatImageToIndexedDB(blob).then((assetId) => {
          const preview = URL.createObjectURL(blob);
          setImageMap(prev => ({ ...prev, [assetId]: preview }));
          setState((current) => saveXiaohongshuState({
            ...current,
            profile: {
              ...current.profile,
              coverImageAssetId: assetId,
            },
          }));
        }).catch((err) => noticeSaveError(err, "封面"));
      }, "image/jpeg", 0.84);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
    };
    image.src = objectUrl;
  }

  async function handlePublish() {
    if (cannotPublish || publishingRef.current) return;
    publishingRef.current = true;
    setBusy("publish");
    clearErrorState();
    let published = false;
    try {
      const userNote = createUserXiaohongshuNote({ ...draft, tags: splitXiaohongshuTags(tagInput) }, state.profile);
      const current = saveXiaohongshuState({
        ...state,
        notes: [userNote, ...state.notes],
      });
      setState(current);
      published = true;
      setComposeOpen(false);
      setDraft({ title: "", body: "", tags: [], image: {} });
      setTagInput("");
      await reactToUserNote(current, userNote, {
        kind: "publish", noteId: userNote.id, npcDone: false,
        left: joining(current.settings.participantCharacterIds).filter(() => Math.random() * 100 < current.settings.sendToCharacterProbability),
      });
    } catch (err) {
      handleGenerationError(err, published ? "筆記已經發布，只是留言沒生成出來。" : "暫時無法發布小紅書筆記。");
    } finally {
      publishingRef.current = false;
      setBusy("idle");
    }
  }

  /** 她的筆記發出去之後的留言：plan 記著哪些已經拿到，重新生成只補還沒的 */
  async function reactToUserNote(current: XiaohongshuState, userNote: XiaohongshuNote, plan: Extract<XhsRetryPlan, { kind: "publish" }>) {
    // 等的時候筆記刪掉了：後面的都不做、不記
    const deleted = () => !loadXiaohongshuState().notes.some(note => note.id === userNote.id);
    try {
      if (!plan.npcDone) {
        setBusy("npc-reaction");
        const npcReaction = await generateXiaohongshuNpcReactionForUserPost(userNote, current.settings);
        if (deleted()) return;
        const npcApplied = applyNpcReaction(userNote, npcReaction);
        const npcFollowerAccounts = npcReaction.followerNames.map(makeNpcAccount);
        let nextAfterNpc: XiaohongshuState = {
          ...current,
          notes: current.notes.map(note => note.id === userNote.id ? npcApplied.note : note),
          notifications: [...npcApplied.notifications, ...current.notifications],
        };
        nextAfterNpc = addFollowersToState(nextAfterNpc, npcFollowerAccounts, userNote).next;
        current = commitGenerated(current, nextAfterNpc);
        plan.npcDone = true;
      }

      setBusy("character-reaction");
      for (const characterId of joining(plan.left)) {
        const character = characters.find(item => item.id === characterId);
        if (!character) continue;
        if (deleted()) return;
        const latestNote = current.notes.find(note => note.id === userNote.id) ?? userNote;
        const reaction = await generateXiaohongshuCharacterReactionToUserPost(characterId, latestNote, current.settings);
        plan.left = plan.left.filter(id => id !== characterId);
        if (deleted()) return;
        if (!reaction || !(reaction.comment.trim() || reaction.liked || reaction.saved || reaction.followedAuthor)) continue;
        const applied = applyCharacterReaction(latestNote, character, reaction);
        const addedComment = findAddedCharacterComment(latestNote, applied.note, character);
        let nextAfterCharacter: XiaohongshuState = {
          ...current,
          notes: current.notes.map(note => note.id === latestNote.id ? applied.note : note),
          notifications: [...applied.notifications, ...current.notifications],
        };
        if (addedComment) {
          recordXiaohongshuCommentEvent({
            characterId: character.id,
            characterName: character.name,
            note: latestNote,
            comment: addedComment,
            liked: reaction.liked,
            saved: reaction.saved,
          });
          recordCharacterThreadCommentEvents(character, latestNote, applied.note, applied.threadComments);
          touchCharacterMemory(character);
        }
        if (reaction.followedAuthor) {
          const followerResult = addFollowersToState(nextAfterCharacter, [makeCharacterAccount(character)], latestNote);
          nextAfterCharacter = followerResult.next;
          if (followerResult.added.length > 0) {
            recordXiaohongshuFollowUserEvent({
              characterId: character.id,
              characterName: character.name,
              userDisplayName: latestNote.authorName,
            });
            touchCharacterMemory(character);
          }
        }
        current = commitGenerated(current, nextAfterCharacter);
      }
      onNotice?.("小紅書筆記已發布");
    } catch (err) {
      handleGenerationError(err, "筆記已經發布，只是留言沒生成出來。", { ...plan });
    }
  }

  function handleToggleLike(note: XiaohongshuNote) {
    setState((current) => {
      let nextLiked = false;
      const notes = current.notes.map((item) => {
        if (item.id !== note.id) return item;
        nextLiked = !item.liked;
        return {
          ...item,
          liked: nextLiked,
          likeCount: Math.max(0, item.likeCount + (item.liked ? -1 : 1)),
          updatedAt: new Date().toISOString(),
        };
      });
      return saveXiaohongshuState({
        ...current,
        notes,
        userInteractions: {
          ...current.userInteractions,
          likedNoteIds: nextLiked ? addId(current.userInteractions.likedNoteIds, note.id) : removeId(current.userInteractions.likedNoteIds, note.id),
        },
      });
    });
  }

  function handleToggleSave(note: XiaohongshuNote) {
    setState((current) => {
      let nextSaved = false;
      const notes = current.notes.map((item) => {
        if (item.id !== note.id) return item;
        nextSaved = !item.saved;
        return {
          ...item,
          saved: nextSaved,
          saveCount: Math.max(0, item.saveCount + (item.saved ? -1 : 1)),
          updatedAt: new Date().toISOString(),
        };
      });
      return saveXiaohongshuState({
        ...current,
        notes,
        userInteractions: {
          ...current.userInteractions,
          savedNoteIds: nextSaved ? addId(current.userInteractions.savedNoteIds, note.id) : removeId(current.userInteractions.savedNoteIds, note.id),
        },
      });
    });
  }

  function handleToggleFollowAuthor(note: XiaohongshuNote) {
    const account = makeAccountFromNote(note);
    if (!account) return;
    setState((current) => {
      const key = accountKey(account);
      const following = current.socialGraph.following;
      const exists = following.some(item => accountKey(item) === key);
      const nextFollowing = exists
        ? following.filter(item => accountKey(item) !== key)
        : [{ ...account, followedAt: new Date().toISOString() }, ...following];
      return saveXiaohongshuState({
        ...current,
        profile: {
          ...current.profile,
          followingCount: nextFollowing.length,
        },
        socialGraph: {
          ...current.socialGraph,
          following: nextFollowing,
        },
      });
    });
  }

  function handleVoteComment(comment: XiaohongshuComment, vote: "like" | "dislike") {
    setState((current) => saveXiaohongshuState({
      ...current,
      notes: current.notes.map((note) => {
        if (note.id !== comment.noteId) return note;
        return {
          ...note,
          comments: note.comments.map((item) => {
            if (item.id !== comment.id) return item;
            if (vote === "like") {
              const liked = !item.liked;
              return {
                ...item,
                liked,
                disliked: liked ? false : item.disliked,
                likeCount: Math.max(0, item.likeCount + (liked ? 1 : -1)),
                dislikeCount: liked && item.disliked ? Math.max(0, item.dislikeCount - 1) : item.dislikeCount,
              };
            }
            const disliked = !item.disliked;
            return {
              ...item,
              disliked,
              liked: disliked ? false : item.liked,
              dislikeCount: Math.max(0, item.dislikeCount + (disliked ? 1 : -1)),
              likeCount: disliked && item.liked ? Math.max(0, item.likeCount - 1) : item.likeCount,
            };
          }),
          updatedAt: new Date().toISOString(),
        };
      }),
    }));
  }

  async function submitUserComment(options: { mentionCharacter?: Character; textOverride?: string } = {}) {
    const text = (options.textOverride ?? commentDraft).trim();
    if (busy !== "idle" || sendingCommentRef.current || !selectedNote || !text) return;
    const target = replyTarget && selectedNote.comments.some(comment => comment.id === replyTarget.id)
      ? replyTarget
      : undefined;
    const mentionCharacter = options.mentionCharacter ?? findMentionCharacterInText(text);
    const userComment = makeXiaohongshuComment({
      noteId: selectedNote.id,
      authorType: "user",
      authorId: "user",
      authorName: state.profile.nickname || "我",
      text,
      replyTo: target?.authorName,
      replyToCommentId: target?.id,
    });
    const current = saveXiaohongshuState({
      ...state,
      notes: state.notes.map(note => note.id === selectedNote.id
        ? {
            ...note,
            comments: [...note.comments, userComment],
            commentCount: note.commentCount + 1,
            updatedAt: new Date().toISOString(),
          }
        : note),
      userInteractions: {
        ...state.userInteractions,
        commentedNoteIds: addId(state.userInteractions.commentedNoteIds, selectedNote.id),
      },
    });
    setState(current);
    setCommentDraft("");
    setCommentComposerFocused(false);
    setCommentEmojiOpen(false);
    setCommentMentionOpen(false);
    setReplyTarget(null);
    clearErrorState();
    sendingCommentRef.current = true;
    try {
      await replyToUserComment(current, userComment, { kind: "comment", noteId: selectedNote.id, commentId: userComment.id, mentionId: mentionCharacter?.id, characterDone: false, npcDone: false });
    } finally {
      sendingCommentRef.current = false;
    }
  }

  /** 她那則留言的回覆：plan 記著哪些已經拿到，重新生成只補還沒的，不會多一則她的留言 */
  async function replyToUserComment(current: XiaohongshuState, userComment: XiaohongshuComment, plan: Extract<XhsRetryPlan, { kind: "comment" }>) {
    const mentionCharacter = plan.mentionId ? characters.find(item => item.id === plan.mentionId) : undefined;
    if (plan.mentionId && !mentionCharacter) { onNotice?.("找不到這個角色，可能已經刪掉了"); return; }
    setBusy(mentionCharacter ? "mention-reply" : "comment-reply");
    // 等的時候那則留言（或整篇）刪掉了：回覆不寫、不記，也不再交給別人
    const deleted = () => !loadXiaohongshuState().notes.some(note => note.id === plan.noteId && note.comments.some(comment => comment.id === userComment.id));
    try {
      let latestNote = current.notes.find(note => note.id === plan.noteId);
      const target = latestNote?.comments.find(comment => comment.id === userComment.replyToCommentId);
      if (!latestNote) return;
      if (mentionCharacter) {
        const reaction = await generateXiaohongshuCharacterMentionReply(mentionCharacter.id, latestNote, userComment, target, current.settings);
        if (deleted()) return;
        if (!reaction) {
          onNotice?.("該角色暫時沒有可用的小紅書回覆設定");
          return;
        }
        if (reaction.comment.trim()) {
          const applied = applyCharacterMentionReply(latestNote, mentionCharacter, reaction, userComment.id);
          const addedComment = findAddedCharacterComment(latestNote, applied.note, mentionCharacter);
          if (addedComment) {
            recordXiaohongshuReplyEvent({
              characterId: mentionCharacter.id,
              characterName: mentionCharacter.name,
              note: latestNote,
              comment: addedComment,
              targetComment: userComment,
            });
            recordCharacterThreadCommentEvents(mentionCharacter, latestNote, applied.note, applied.threadComments);
            touchCharacterMemory(mentionCharacter);
          }
          current = commitGenerated(current, {
            ...current,
            notes: current.notes.map(note => note.id === latestNote?.id ? applied.note : note),
            notifications: [...applied.notifications, ...current.notifications],
          });
        } else {
          handleGenerationError(new Error("這次沒有回覆內容。"), "暫時無法生成@回覆。", plan);
        }
        return;
      }
      const roleCharacterId = target?.authorType === "character"
        ? target.authorId
        : latestNote.source === "character"
          ? latestNote.authorId
          : "";
      const character = roleCharacterId && !isHiddenIn("xiaohongshu", roleCharacterId) ? characters.find(item => item.id === roleCharacterId) : undefined;
      let characterError: unknown = null;
      if (character && !plan.characterDone) {
        try {
          const reaction = await generateXiaohongshuCharacterReplyToUserComment(character.id, latestNote, userComment, target, current.settings);
          plan.characterDone = true;
          if (deleted()) return;
          if (reaction?.comment.trim()) {
            const applied = applyCharacterCommentReply(latestNote, character, reaction, userComment.id);
            const addedComment = findAddedCharacterComment(latestNote, applied.note, character);
            if (addedComment) {
              recordXiaohongshuReplyEvent({
                characterId: character.id,
                characterName: character.name,
                note: latestNote,
                comment: addedComment,
                targetComment: userComment,
              });
              recordCharacterThreadCommentEvents(character, latestNote, applied.note, applied.threadComments);
              touchCharacterMemory(character);
            }
            current = commitGenerated(current, {
              ...current,
              notes: current.notes.map(note => note.id === latestNote?.id ? applied.note : note),
              notifications: [...applied.notifications, ...current.notifications],
            });
            latestNote = current.notes.find(note => note.id === applied.note.id) ?? applied.note;
          }
        } catch (err) {
          characterError = err;
          handleGenerationError(err, "暫時無法生成評論回覆。", plan);
        }
      }
      if (plan.npcDone) return;
      const npcReply = await generateXiaohongshuNpcReplyToUserComment(latestNote, userComment, current.settings, target);
      if (deleted()) return;
      const npcApplied = applyNpcCommentReply(latestNote, npcReply, userComment.id);
      if (!npcReply.comments.length && !character) handleGenerationError(new Error("這次沒有人回你。"), "暫時無法生成評論回覆。", plan);
      plan = { ...plan, npcDone: true };
      if (characterError) setRetryPlan(plan);
      commitGenerated(current, {
        ...current,
        notes: current.notes.map(note => note.id === latestNote?.id ? npcApplied.note : note),
        notifications: [...npcApplied.notifications, ...current.notifications],
      });
    } catch (err) {
      handleGenerationError(err, mentionCharacter ? "暫時無法生成@回覆。" : "暫時無法生成評論回覆。", plan);
    } finally {
      setBusy("idle");
    }
  }

  function handleSubmitUserComment() {
    void submitUserComment();
    (document.activeElement as HTMLElement | null)?.blur();
  }

  async function handleLoadMoreComments(note: XiaohongshuNote) {
    if (busy !== "idle") return;
    const latestNote = state.notes.find(item => item.id === note.id) ?? note;
    setBusy("more-comments");
    clearErrorState();
    try {
      const reaction = await generateXiaohongshuNpcMoreComments(latestNote, state.settings);
      const addedCount = reaction.comments.filter(comment => comment.text).length;
      if (addedCount === 0) throw new Error("沒有解析到新的小紅書評論。");
      const updatedNote = applyNpcMoreComments(latestNote, reaction);
      commitGenerated(state, {
        ...state,
        notes: state.notes.map(item => item.id === latestNote.id ? updatedNote : item),
      });
      onNotice?.(`已載入 ${addedCount} 則新留言`);
    } catch (err) {
      handleGenerationError(err, "暫時無法載入更多評論。", { kind: "more", noteId: note.id });
    } finally {
      setBusy("idle");
    }
  }

  function requestDeleteNote(note: XiaohongshuNote) {
    setDeleteTarget({
      type: "note",
      noteId: note.id,
      title: note.title.trim() || note.body.trim().slice(0, 24) || "這篇筆記",
    });
  }

  function requestDeleteComment(comment: XiaohongshuComment) {
    const note = state.notes.find(item => item.id === comment.noteId);
    setDeleteTarget({
      type: "comment",
      comment,
      noteTitle: note?.title.trim() || note?.body.trim().slice(0, 24) || "這篇筆記",
    });
  }

  function handleDeleteComment(comment: XiaohongshuComment) {
    const sourceNote = state.notes.find(note => note.id === comment.noteId);
    const deletedCommentIdsForEvents = sourceNote ? collectCommentThreadIds(sourceNote.comments, comment.id) : new Set([comment.id]);
    deletedCommentIdsForEvents.forEach(id => deleteXiaohongshuProjectionEventForComment(id));
    setState((current) => {
      let deletedCommentIds = new Set([comment.id]);
      const notes = current.notes.map((note) => {
        if (note.id !== comment.noteId) return note;
        deletedCommentIds = collectCommentThreadIds(note.comments, comment.id);
        const comments = note.comments.filter(item => !deletedCommentIds.has(item.id));
        return {
          ...note,
          comments,
          commentCount: Math.max(0, note.commentCount - deletedCommentIds.size),
          updatedAt: new Date().toISOString(),
        };
      });
      const targetNote = notes.find(note => note.id === comment.noteId);
      return saveXiaohongshuState({
        ...current,
        notes,
        // 舊通知沒有留言編號，不猜，留著
        notifications: current.notifications.filter(notice => notice.type !== "comment" || notice.noteId !== comment.noteId
          || !notice.commentId || !deletedCommentIds.has(notice.commentId)),
        userInteractions: {
          ...current.userInteractions,
          commentedNoteIds: targetNote && noteHasUserComment(targetNote)
            ? current.userInteractions.commentedNoteIds
            : removeId(current.userInteractions.commentedNoteIds, comment.noteId),
        },
      });
    });
    if (replyTarget && deletedCommentIdsForEvents.has(replyTarget.id)) setReplyTarget(null);
  }

  function handleDeleteNote(noteId: string) {
    deleteXiaohongshuProjectionEventsForNote(noteId);
    setState((current) => saveXiaohongshuState({
      ...current,
      notes: current.notes.filter(note => note.id !== noteId),
      feedHiddenNoteIds: removeId(current.feedHiddenNoteIds, noteId),
      // 私信是一段對話，只刪一半會看不懂，整段留著
      notifications: current.notifications.filter(notice => notice.type === "dm" || notice.noteId !== noteId),
      userInteractions: {
        likedNoteIds: removeId(current.userInteractions.likedNoteIds, noteId),
        savedNoteIds: removeId(current.userInteractions.savedNoteIds, noteId),
        commentedNoteIds: removeId(current.userInteractions.commentedNoteIds, noteId),
      },
    }));
    setSelectedNoteId(null);
    setVideoCommentsOpen(false);
    setReplyTarget(null);
    setCommentDraft("");
    setCommentEmojiOpen(false);
    setCommentMentionOpen(false);
  }

  function requestFeedAction(action: PendingFeedAction) {
    if (busy !== "idle") return;
    setPendingFeedAction(action);
  }

  function handleClearAllContent() {
    const visibleFeedIds = new Set(shownNotes.filter(note => !hiddenFeedNoteIds.has(note.id)).map(note => note.id));
    visibleFeedIds.forEach(noteId => deleteXiaohongshuProjectionEventsForNote(noteId));
    setState((current) => saveXiaohongshuState({
      ...current,
      feedHiddenNoteIds: Array.from(new Set([...current.feedHiddenNoteIds, ...visibleFeedIds])),
    }));
    if (selectedNoteId && visibleFeedIds.has(selectedNoteId)) {
      setSelectedNoteId(null);
      setVideoCommentsOpen(false);
    }
    setMessagePanel(null);
    setSelectedDmThreadId(null);
    setReplyTarget(null);
    setCommentDraft("");
    setCommentEmojiOpen(false);
    setCommentMentionOpen(false);
    onNotice?.("首頁推薦、附近和影片內容已清空");
  }

  function handleConfirmDelete() {
    if (!deleteTarget) return;
    if (deleteTarget.type === "note") {
      handleDeleteNote(deleteTarget.noteId);
    } else {
      handleDeleteComment(deleteTarget.comment);
    }
    setDeleteTarget(null);
  }

  async function handleConfirmFeedAction() {
    if (!pendingFeedAction) return;
    const action = pendingFeedAction;
    setPendingFeedAction(null);
    if (action === "refresh") {
      await handleGenerateHomeContent();
    } else {
      handleClearAllContent();
    }
  }

  function handlePickCommentEmoji(emoji: string) {
    setCommentDraft(prev => `${prev}${emoji}`);
    setCommentComposerFocused(true);
  }

  function handleMentionCharacter(displayName: string, characterId = "") {
    pickedMentionRef.current = characterId;
    const mention = `@${displayName}`;
    setCommentDraft((current) => {
      const base = current.replace(/\s+$/g, "");
      if (base.includes(mention)) return `${base} `;
      return base ? `${base} ${mention} ` : `${mention} `;
    });
    setCommentMentionOpen(false);
    setCommentEmojiOpen(false);
    setCommentComposerFocused(true);
  }

  const commentToolbar = (
    <>
      {commentMentionOpen ? (
        <div className="xhs-comment-mention-panel">
          {followedMentionCharacters.length > 0 ? (
            followedMentionCharacters.map(({ account, displayName, avatar }) => (
              <button
                key={`${account.type}:${account.id}`}
                type="button"
                onMouseDown={event => event.preventDefault()}
                onClick={() => handleMentionCharacter(displayName, account.id)}
                disabled={busy !== "idle"}
              >
                <span>{avatar ? <img src={avatar} alt="" /> : firstChar(displayName)}</span>
                <em>{displayName}</em>
              </button>
            ))
          ) : (
            <span className="xhs-comment-panel-empty">還沒有已關注角色</span>
          )}
        </div>
      ) : null}
      {commentEmojiOpen ? (
        <div className="xhs-comment-emoji-panel">
          {XHS_DM_EMOJIS.map(emoji => (
            <button
              key={emoji}
              type="button"
              onMouseDown={event => event.preventDefault()}
              onClick={() => handlePickCommentEmoji(emoji)}
            >
              {emoji}
            </button>
          ))}
        </div>
      ) : null}
      <div className="xhs-comment-toolbar">
        <div className="xhs-comment-toolbar-icons">
          <button
            type="button"
            className={commentMentionOpen ? "is-active" : ""}
            aria-label="@已關注角色"
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              setCommentMentionOpen(prev => !prev);
              setCommentEmojiOpen(false);
            }}
            disabled={busy !== "idle"}
          >
            <AtSign size={22} strokeWidth={2.05} />
          </button>
          <button
            type="button"
            className={commentEmojiOpen ? "is-active" : ""}
            aria-label="選擇表情"
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              setCommentEmojiOpen(prev => !prev);
              setCommentMentionOpen(false);
            }}
            disabled={busy !== "idle"}
          >
            <Smile size={22} strokeWidth={2.05} />
          </button>
        </div>
        <button
          type="button"
          className="xhs-comment-toolbar-send"
          // 按下時先不讓輸入框失焦：失焦會讓整列往上移，這一下就點空了
          onMouseDown={event => event.preventDefault()}
          onClick={handleSubmitUserComment}
          disabled={busy !== "idle" || !commentDraft.trim()}
        >
          {busy === "comment-reply" || busy === "mention-reply" ? <Loader2 className="cp-spin" size={15} /> : "傳送"}
        </button>
      </div>
    </>
  );

  function handleMainScroll(event: UIEvent<HTMLDivElement>) {
    const pane = event.currentTarget;
    mainScrollTopsRef.current[mainViewKey] = pane.scrollTop;
    if (pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2400) {
      setNotesPerColumn(current => current < state.notes.length ? current + XHS_NOTES_STEP : current);
    }
    if (selectedTab !== "profile") {
      setProfileTopbarVisible(false);
      return;
    }
    const nextVisible = event.currentTarget.scrollTop >= 58;
    setProfileTopbarVisible(current => current === nextVisible ? current : nextVisible);
  }

  function openNote(noteId: string) {
    if (mainScrollRef.current) mainScrollTopsRef.current[mainViewKey] = mainScrollRef.current.scrollTop;
    setSelectedNoteId(noteId);
    setCommentEmojiOpen(false);
    setCommentMentionOpen(false);
  }

  function handleShareNote(note: XiaohongshuNote) {
    const description = (note.type === "video"
      ? note.videoDescription || note.imageDescription
      : note.imageDescription) || "";
    const share = {
      type: "xiaohongshu_note",
      authorName: note.authorName,
      title: getXhsPlainText(note.title),
      body: getXhsPlainText(note.body),
      description: getXhsPlainText(description),
      noteType: note.type,
      tags: note.tags,
      imageAssetId: note.imageAssetId,
      coverIcon: note.coverIcon,
      tone: note.tone,
    } satisfies ChatSharePayload;
    window.dispatchEvent(new CustomEvent("open-mini-chat", { detail: { share } }));
    onNotice?.("選擇聊天對象後傳送小紅書筆記");
  }

  function getSiblingVideo(direction: "previous" | "next") {
    if (activeVideoNoteIndex < 0) return undefined;
    const nextIndex = direction === "previous" ? activeVideoNoteIndex - 1 : activeVideoNoteIndex + 1;
    return swipeVideos[nextIndex];
  }

  function settleVideoDrag(nextNoteId?: string) {
    if (videoSettleTimerRef.current !== null) {
      window.clearTimeout(videoSettleTimerRef.current);
    }
    videoSettleTimerRef.current = window.setTimeout(() => {
      if (nextNoteId) setSelectedNoteId(nextNoteId);
      setVideoDragSettling(false);
      setVideoDragOffset(0);
      setVideoDragDirection(null);
      videoSettleTimerRef.current = null;
    }, 190);
  }

  function animateSiblingVideo(direction: "previous" | "next"): boolean {
    if (selectedNote?.type !== "video" || videoCommentsOpen) return false;
    const nextVideo = getSiblingVideo(direction);
    if (!nextVideo) return false;
    setVideoDragSettling(true);
    setVideoDragDirection(direction);
    setVideoDragOffset(direction === "next" ? -window.innerHeight : window.innerHeight);
    settleVideoDrag(nextVideo.id);
    return true;
  }

  function handleVideoWheel(event: WheelEvent<HTMLDivElement>) {
    if (videoCommentsOpen) return;
    const absY = Math.abs(event.deltaY);
    if (absY < 42 || absY < Math.abs(event.deltaX)) return;
    event.preventDefault();
    const now = Date.now();
    if (now - videoLastWheelAtRef.current < 520) return;
    videoLastWheelAtRef.current = now;
    animateSiblingVideo(event.deltaY > 0 ? "next" : "previous");
  }

  function handleVideoTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (videoCommentsOpen) return;
    if (videoSettleTimerRef.current !== null) {
      window.clearTimeout(videoSettleTimerRef.current);
      videoSettleTimerRef.current = null;
    }
    setVideoDragSettling(false);
    setVideoDragOffset(0);
    setVideoDragDirection(null);
    const touch = event.touches[0];
    videoSwipeStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  }

  function handleVideoTouchMove(event: TouchEvent<HTMLDivElement>) {
    if (videoCommentsOpen) return;
    const start = videoSwipeStartRef.current;
    const touch = event.touches[0];
    if (!start || !touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    const absY = Math.abs(deltaY);
    if (absY < 2 || absY < Math.abs(deltaX) * 1.12) return;
    const direction = deltaY < 0 ? "next" : "previous";
    const nextVideo = getSiblingVideo(direction);
    if (!nextVideo) {
      setVideoDragOffset(0);
      setVideoDragDirection(null);
      return;
    }
    event.preventDefault();
    setVideoDragSettling(false);
    setVideoDragDirection(direction);
    setVideoDragOffset(deltaY);
  }

  /** 系統把手勢收走（來電、下拉通知）：彈回原位，不換片 */
  function handleVideoTouchCancel() {
    if (videoCommentsOpen) return;
    videoSwipeStartRef.current = null;
    setVideoDragSettling(true);
    setVideoDragOffset(0);
    settleVideoDrag();
  }

  function handleVideoTouchEnd(event: TouchEvent<HTMLDivElement>) {
    if (videoCommentsOpen) return;
    const start = videoSwipeStartRef.current;
    videoSwipeStartRef.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    const absY = Math.abs(deltaY);
    if (absY < 56 || absY < Math.abs(deltaX) * 1.15) {
      setVideoDragSettling(true);
      setVideoDragOffset(0);
      settleVideoDrag();
      return;
    }
    const direction = deltaY < 0 ? "next" : "previous";
    const nextVideo = getSiblingVideo(direction);
    if (!nextVideo) {
      setVideoDragSettling(true);
      setVideoDragOffset(0);
      settleVideoDrag();
      return;
    }
    setVideoDragSettling(true);
    setVideoDragDirection(direction);
    setVideoDragOffset(direction === "next" ? -window.innerHeight : window.innerHeight);
    settleVideoDrag(nextVideo.id);
  }

  function renderVideoMovingLayer(note: XiaohongshuNote, style: CSSProperties, preview = false) {
    const account = makeAccountFromNote(note);
    const following = isFollowingAccount(account);
    const showCaptionControls = !preview && note.id === selectedNote?.id;
    return (
      <div className={`cp-xhs-video-moving-layer${preview ? " cp-xhs-video-moving-layer--preview" : ""}`} style={style}>
        <main className="cp-xhs-video-stage">
          <div className={`cp-xhs-video-frame cp-xhs-cover--${note.tone}`}>
            {note.imageAssetId && imageMap[note.imageAssetId] ? (
              <img className="xhs-video-real-image" src={imageMap[note.imageAssetId]} alt="" />
            ) : note.videoDescription?.trim() || note.imageDescription?.trim() ? (
              <div className="cp-xhs-video-frame-text">
                <CheckPhoneBilingualText
                  text={note.videoDescription || note.imageDescription || ""}
                  tone="light"
                  collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                />
              </div>
            ) : null}
          </div>

          <section className="cp-xhs-video-meta">
            <div className="cp-xhs-video-author-row">
              <XhsAvatar className="cp-xhs-video-author-avatar" src={getNoteAvatar(note)} name={note.authorName} />
              <strong>{note.authorName}</strong>
              {account ? (
                <button
                  type="button"
                  className={following ? "is-following" : ""}
                  onClick={() => handleToggleFollowAuthor(note)}
                >
                  {following ? "已關注" : "關注"}
                </button>
              ) : null}
              <time>{formatTime(note.createdAt)}</time>
              <button
                type="button"
                className="xhs-delete-note-btn xhs-video-delete-note-btn"
                onClick={() => requestDeleteNote(note)}
                aria-label="刪除筆記"
              >
                <Trash2 size={14} strokeWidth={2.1} />
                刪除
              </button>
            </div>
            <h3>
              <CheckPhoneBilingualText
                text={note.title}
                tone="light"
                collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
              />
            </h3>
            <div className="cp-xhs-video-caption-wrap">
              {showCaptionControls ? (
                <div
                  ref={videoCaptionMeasureRef}
                  aria-hidden="true"
                  className="cp-xhs-video-caption-measure"
                />
              ) : null}
              <p className={!videoCaptionExpanded || preview ? "is-collapsed" : ""}>
                <CheckPhoneBilingualText
                  text={showCaptionControls && videoCaptionCanExpand && !videoCaptionExpanded
                    ? `${collapsedVideoCaption}...`
                    : note.body}
                  tone="light"
                  collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                />
                {showCaptionControls && videoCaptionCanExpand ? (
                  <>
                    {"  "}
                    <button
                      type="button"
                      className="cp-xhs-video-caption-toggle"
                      onClick={(event) => {
                        event.stopPropagation();
                        setVideoCaptionExpanded((current) => !current);
                      }}
                      onTouchStart={(event) => event.stopPropagation()}
                      onTouchEnd={(event) => event.stopPropagation()}
                    >
                      {videoCaptionExpanded ? "收起" : "展開"}
                    </button>
                  </>
                ) : null}
              </p>
            </div>
            {note.tags.length > 0 ? (
              <div className="cp-xhs-video-tags">
                {note.tags.map(tag => <em key={tag}>#{tag}</em>)}
              </div>
            ) : null}
            <div className="cp-xhs-video-progress" aria-hidden="true" />
          </section>
        </main>
      </div>
    );
  }

  function renderWaterfall(columns: [XiaohongshuNote[], XiaohongshuNote[]], options: { showGenerateButton?: boolean; hideCharacterTextImages?: boolean } = {}) {
    if (columns[0].length + columns[1].length === 0) {
      return (
        <div className="cp-xhs-status cp-empty-copy">
          <PhotoSketch />
          <p>還沒有小紅書內容</p>
          <span>生成首頁、附近、影片和角色互動</span>
          {options.showGenerateButton ? (
            <button
              type="button"
              className="xhs-empty-generate-btn"
              onClick={() => void handleGenerateHomeContent()}
              disabled={busy !== "idle"}
            >
              {busy === "npc-feed" || busy === "character-activity" ? "正在生成" : "生成小紅書內容"}
            </button>
          ) : null}
        </div>
      );
    }
    const renderCard = (note: XiaohongshuNote) => (
      <NoteCard
        key={note.id}
        note={note}
        imageMap={imageMap}
        avatarSrc={getNoteAvatar(note)}
        hideTextImageDescription={options.hideCharacterTextImages && note.source === "character" && note.type === "post"}
        collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
        onOpen={() => openNote(note.id)}
      />
    );
    return (
      <div className="cp-xhs-waterfall-grid">
        {columns.map((column, index) => (
          <div key={index} className="cp-xhs-waterfall-column">
            {column.slice(0, notesPerColumn).map(renderCard)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <section className="xhs-app cp-xhs-module">
      {selectedTab !== "profile" && !selectedNote && !selectedDmThread ? (
        <header className="cp-xhs-appbar xhs-appbar">
          <button
            type="button"
            className="cp-float-back"
            onClick={isMessageSubpage ? () => {
              setMessagePanel(null);
              setSelectedDmThreadId(null);
            } : requestClose}
            aria-label={isMessageSubpage ? "返回訊息" : "返回桌面"}
          >
            <ChevronLeft size={24} strokeWidth={2} />
          </button>
          <div className="cp-xhs-header-stack">
            {isMessageSubpage ? (
              <div className="cp-xhs-header-title is-active">{selectedMessagePanelTitle}</div>
            ) : selectedTab === "home" ? (
              <>
                {HOME_FEED_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`cp-xhs-header-title ${homeFeedTab === tab.id ? "is-active" : ""}`}
                    onClick={() => setHomeFeedTab(tab.id)}
                    aria-current={homeFeedTab === tab.id ? "page" : undefined}
                  >
                    {tab.label}
                  </button>
                ))}
              </>
            ) : (
              <div className="cp-xhs-header-title is-active">
                {selectedTab === "video" ? "附近" : selectedTab === "messages" ? "訊息" : "發布"}
              </div>
            )}
          </div>
          {!isMessageSubpage ? <div className="cp-appbar-actions">
            <button
              type="button"
              className="cp-float-refresh xhs-icon-action xhs-icon-action--refresh"
              onClick={() => requestFeedAction("refresh")}
              disabled={busy !== "idle"}
              aria-label="重新整理小紅書內容"
            >
              <RotateCw size={18} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="cp-float-refresh xhs-icon-action xhs-icon-action--clear"
              onClick={() => requestFeedAction("clear")}
              disabled={busy !== "idle" || state.notes.length === 0}
              aria-label="清空小紅書內容"
            >
              <Trash2 size={17} strokeWidth={1.8} />
            </button>
          </div> : <div className="cp-appbar-actions" />}
        </header>
      ) : null}

      {busy !== "idle" ? (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">
            {busy === "npc-feed" ? "正在生成筆記內容" : busy === "character-activity" ? "正在生成角色互動內容" : busy === "publish" ? "正在發布筆記" : busy === "comment-reply" || busy === "mention-reply" ? "正在生成回覆內容" : busy === "dm-reply" ? "正在生成私信回覆" : "正在生成互動內容"}
          </span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i><i></i><i></i>
          </span>
        </div>
      ) : null}

      {error ? (
        <CheckPhoneDebugErrorCard
          title={debugErrorTitle}
          error={error}
          debugParseError={debugParseError}
          debugRawOutput={debugRawOutput}
          onRetry={retryPlan ? () => runAgain(retryPlan) : undefined}
        />
      ) : null}

      <main className="cp-xhs-body">
        {selectedDmThread ? (
          <div className="cp-xhs-thread-screen xhs-dm-thread-screen">
            <header className="cp-xhs-thread-appbar">
              <button type="button" className="cp-xhs-thread-nav-button" onClick={() => setSelectedDmThreadId(null)} aria-label="返回訊息">
                <ChevronLeft size={26} strokeWidth={2.4} />
              </button>
              <div className="cp-xhs-thread-title-block">
                <XhsAvatar
                  className="cp-xhs-thread-avatar cp-xhs-thread-avatar--header"
                  src={getNotificationAvatar(selectedDmThread.actorName, selectedDmThread.id)}
                  name={selectedDmThread.actorName}
                />
                <strong>{selectedDmThread.actorName}</strong>
              </div>
              {/* 占位：讓標題保持置中 */}
              <span className="cp-xhs-thread-nav-button" aria-hidden="true" />
            </header>

            <div ref={dmMessagesRef} className="cp-xhs-thread-messages">
              <div className="cp-xhs-chat-stack">
                {selectedDmThread.notifications.map((notice, index) => {
                  const previous = selectedDmThread.notifications[index - 1];
                  const showTime = !previous || formatTime(previous.createdAt) !== formatTime(notice.createdAt);
                  const outgoing = notice.direction === "outgoing";
                  return (
                    <div key={notice.id} className="cp-xhs-chat-message-block">
                      {showTime ? <time className="cp-xhs-chat-time">{formatTime(notice.createdAt)}</time> : null}
                      <div className={`cp-xhs-chat-row ${outgoing ? "is-outgoing" : "is-incoming"}`}>
                        {!outgoing ? (
                          <XhsAvatar
                            className="cp-xhs-chat-avatar"
                            src={getNotificationAvatar(notice.actorName, notice.id)}
                            name={notice.actorName}
                          />
                        ) : null}
                        <div className="cp-xhs-chat-content">
                          <p>
                            <CheckPhoneBilingualText
                              text={notice.text}
                              tone="xiaohongshu"
                              variant="inline"
                              collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                            />
                          </p>
                        </div>
                        {outgoing ? (
                          <XhsAvatar
                            className="cp-xhs-chat-avatar cp-xhs-chat-avatar--me"
                            src={userAvatar}
                            name={state.profile.nickname}
                          />
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="cp-xhs-thread-composer">
              {dmEmojiOpen ? (
                <div className="xhs-dm-emoji-panel">
                  {XHS_DM_EMOJIS.map(emoji => (
                    <button key={emoji} type="button" onClick={() => setDmDraft(prev => `${prev}${emoji}`)}>{emoji}</button>
                  ))}
                </div>
              ) : null}
              <div className="cp-xhs-thread-inputbar">
                <button type="button" aria-label="表情" className={dmEmojiOpen ? "is-active" : ""} onMouseDown={event => event.preventDefault()} onClick={() => setDmEmojiOpen(prev => !prev)}>
                  <Smile size={24} strokeWidth={1.8} />
                </button>
                <input
                  className="cp-xhs-thread-input-field"
                  value={dmDraft}
                  onChange={event => setDmDraft(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      handleSendDmMessage(selectedDmThread);
                    }
                  }}
                  placeholder="發訊息..."
                />
                <button type="button" className="xhs-dm-generate-btn" aria-label="生成回覆" disabled={busy !== "idle"} onMouseDown={event => event.preventDefault()} onClick={() => handleGenerateDmReply(selectedDmThread)}>
                  {busy === "dm-reply" ? <Loader2 className="cp-spin" size={21} /> : <Sparkles size={22} strokeWidth={1.8} />}
                </button>
                <button type="button" aria-label="傳送" disabled={busy !== "idle" || !dmDraft.trim()} onMouseDown={event => event.preventDefault()} onClick={() => handleSendDmMessage(selectedDmThread)}>
                  <Send size={22} strokeWidth={1.8} />
                </button>
              </div>
            </div>
          </div>
        ) : selectedNote ? selectedNote.type === "video" ? (
          <div
            className={`cp-xhs-video-detail-screen xhs-video-detail-screen${videoCommentsOpen ? " is-comments-open" : ""}`}
            onWheel={handleVideoWheel}
            onTouchStart={handleVideoTouchStart}
            onTouchMove={handleVideoTouchMove}
            onTouchEnd={handleVideoTouchEnd}
            onTouchCancel={handleVideoTouchCancel}
          >
            <header className="cp-xhs-video-detail-topbar">
              <button type="button" onClick={() => setSelectedNoteId(null)} aria-label="返回">
                <ChevronLeft size={26} strokeWidth={2} />
              </button>
              <button type="button" aria-label="更多影片" onClick={() => { setSelectedNoteId(null); setSelectedTab("home"); setHomeFeedTab("video"); }}>
                <span className="cp-xhs-video-stack-icon" aria-hidden="true" />
              </button>
              <div className="cp-xhs-video-topbar-spacer" />
              <button type="button" aria-label="分享" onClick={() => handleShareNote(selectedNote)}>
                <ShareFat size={23} weight="regular" />
              </button>
            </header>

            {videoPreviewNote && videoPreviewStyle ? renderVideoMovingLayer(videoPreviewNote, videoPreviewStyle, true) : null}
            {renderVideoMovingLayer(selectedNote, videoMovableStyle)}

            <footer className="cp-xhs-video-actions xhs-video-actions">
              <button type="button" className="cp-xhs-video-input xhs-video-input-button" onClick={() => setVideoCommentsOpen(true)}>
                說點什麼...
              </button>
              <button type="button" className={`cp-xhs-video-action ${selectedNote.liked ? "is-active" : ""}`} onClick={() => handleToggleLike(selectedNote)} aria-label="按讚">
                <Heart size={24} strokeWidth={2.1} fill={selectedNote.liked ? "currentColor" : "none"} />
                <span>{formatCount(selectedNote.likeCount)}</span>
              </button>
              <button type="button" className={`cp-xhs-video-action ${selectedNote.saved ? "is-active" : ""}`} onClick={() => handleToggleSave(selectedNote)} aria-label="收藏">
                <Bookmark size={24} strokeWidth={2.1} fill={selectedNote.saved ? "currentColor" : "none"} />
                <span>{formatCount(selectedNote.saveCount)}</span>
              </button>
              <button type="button" className="cp-xhs-video-action" onClick={() => setVideoCommentsOpen(true)} aria-label="評論">
                <MessageCircle size={24} strokeWidth={2.1} />
                <span>{formatCount(selectedNote.commentCount)}</span>
              </button>
            </footer>

            {videoCommentsOpen ? (
              <div className="cp-xhs-video-comments-backdrop" onClick={() => setVideoCommentsOpen(false)}>
                <section className="cp-xhs-video-comments-sheet xhs-video-comments-sheet" onClick={event => event.stopPropagation()}>
                  <div className="cp-xhs-video-comments-handle" aria-hidden="true" />
                  <header>
                    <strong>評論 {formatCount(selectedNote.commentCount)}</strong>
                    <button type="button" onClick={() => setVideoCommentsOpen(false)} aria-label="關閉評論">×</button>
                  </header>
                  <div className="cp-xhs-comment-list xhs-video-comment-list">
                    <CommentList
                      comments={selectedNote.comments}
                      getAvatar={getCommentAvatar}
                      onReply={comment => setReplyTarget(comment)}
                      onDeleteComment={requestDeleteComment}
                      onVoteComment={handleVoteComment}
                      collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                    />
                    <button
                      type="button"
                      className="xhs-load-comments-btn"
                      onClick={() => void handleLoadMoreComments(selectedNote)}
                      disabled={busy !== "idle"}
                    >
                      {busy === "more-comments" ? <Loader2 className="cp-spin" size={15} /> : null}
                      {busy === "more-comments" ? "載入中" : "載入更多評論"}
                    </button>
                  </div>
                  <div className={`xhs-video-comment-composer ${commentComposerExpanded ? "is-expanded" : ""}`}>
                    {replyTarget && replyTarget.noteId === selectedNote.id ? (
                      <div className="xhs-reply-target">
                        <span>回覆 {replyTarget.authorName}</span>
                        <button type="button" onClick={() => setReplyTarget(null)}>取消</button>
                      </div>
                    ) : null}
                    <div className="xhs-comment-input-row">
                      <textarea
                        value={commentDraft}
                        onChange={event => setCommentDraft(event.target.value)}
                        onFocus={() => setCommentComposerFocused(true)}
                        onBlur={() => window.setTimeout(() => setCommentComposerFocused(false), 120)}
                        placeholder={replyTarget ? "寫回覆" : "寫評論"}
                        rows={commentComposerExpanded ? 3 : 1}
                      />
                      {!commentComposerExpanded ? (
                        <button type="button" onClick={handleSubmitUserComment} disabled={busy !== "idle" || !commentDraft.trim()}>
                          {busy === "comment-reply" || busy === "mention-reply" ? <Loader2 className="cp-spin" size={15} /> : null}
                          傳送
                        </button>
                      ) : null}
                    </div>
                    {commentComposerExpanded ? commentToolbar : null}
                  </div>
                </section>
              </div>
            ) : null}
          </div>
        ) : (
          <div ref={detailScrollRef} className="cp-xhs-scroll cp-xhs-scroll--detail xhs-detail-page">
            <div className="cp-xhs-note-detail-header">
              <button type="button" className="cp-xhs-detail-back" onClick={() => setSelectedNoteId(null)} aria-label="返回">
                <ChevronLeft size={24} strokeWidth={2.1} />
              </button>
              <div className="cp-xhs-detail-author-info">
                <XhsAvatar className="cp-xhs-detail-avatar" src={getNoteAvatar(selectedNote)} name={selectedNote.authorName} />
                <span className="cp-xhs-detail-name">{selectedNote.authorName}</span>
              </div>
              {selectedAuthorAccount ? (
                <button
                  type="button"
                  className={`cp-xhs-detail-follow ${selectedAuthorFollowing ? "is-following" : ""}`}
                  onClick={() => handleToggleFollowAuthor(selectedNote)}
                >
                  {selectedAuthorFollowing ? "已關注" : "關注"}
                </button>
              ) : null}
              <button type="button" className="cp-xhs-detail-share" aria-label="分享" onClick={() => handleShareNote(selectedNote)}>
                <ShareFat size={25} weight="regular" />
              </button>
            </div>
            <article className="cp-xhs-note-detail xhs-note-detail-page">
              <div className="xhs-note-detail-media">
                <NoteImage
                  note={selectedNote}
                  imageMap={imageMap}
                  collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                  isDetail={true}
                />
              </div>
              <div className="cp-xhs-note-detail-card">
                <h3>
                  <CheckPhoneBilingualText
                    text={selectedNote.title}
                    tone="xiaohongshu"
                    collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                  />
                </h3>
                <p className="cp-xhs-note-detail-body">
                  <CheckPhoneBilingualText
                    text={selectedNote.body}
                    tone="xiaohongshu"
                    collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                  />
                </p>
                {selectedNote.tags.length ? (
                  <div className="cp-xhs-note-detail-tags">
                    {selectedNote.tags.map(tag => <em key={tag}>#{tag}</em>)}
                  </div>
                ) : null}
                <div className="xhs-note-detail-meta-row">
                  <div className="cp-xhs-note-detail-time">{formatTime(selectedNote.createdAt)}</div>
                  <button
                    type="button"
                    className="xhs-delete-note-btn"
                    onClick={() => requestDeleteNote(selectedNote)}
                    aria-label="刪除筆記"
                  >
                    <Trash2 size={14} strokeWidth={2.1} />
                    刪除
                  </button>
                </div>
              </div>
              <div className="cp-xhs-comment-section xhs-detail-comment-section">
                <div className="cp-xhs-comment-count">共 {formatCount(selectedNote.commentCount)} 則留言</div>
                <div className="cp-xhs-comment-list">
                  <CommentList
                    comments={selectedNote.comments}
                    getAvatar={getCommentAvatar}
                    onReply={comment => setReplyTarget(comment)}
                    onDeleteComment={requestDeleteComment}
                    onVoteComment={handleVoteComment}
                    collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                  />
                  <button
                    type="button"
                    className="xhs-load-comments-btn"
                    onClick={() => void handleLoadMoreComments(selectedNote)}
                    disabled={busy !== "idle"}
                  >
                    {busy === "more-comments" ? <Loader2 className="cp-spin" size={15} /> : null}
                    {busy === "more-comments" ? "載入中" : "載入更多評論"}
                  </button>
                </div>
              </div>
            </article>
            <div className={`cp-xhs-detail-bottom-bar xhs-detail-bottom-bar ${commentComposerExpanded ? "is-expanded" : ""}`}>
              <div className="xhs-detail-comment-stack">
                {replyTarget && replyTarget.noteId === selectedNote.id ? (
                  <div className="xhs-reply-target xhs-detail-reply-target">
                    <span>回覆 {replyTarget.authorName}</span>
                    <button type="button" onClick={() => setReplyTarget(null)}>取消</button>
                  </div>
                ) : null}
                <div className="cp-xhs-input-box xhs-detail-input-box">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path></svg>
                  <textarea
                    value={commentDraft}
                    onChange={event => setCommentDraft(event.target.value)}
                    onFocus={() => setCommentComposerFocused(true)}
                    onBlur={() => window.setTimeout(() => setCommentComposerFocused(false), 120)}
                    placeholder={replyTarget ? "寫回覆" : "說點什麼..."}
                    rows={commentComposerExpanded ? 3 : 1}
                  />
                </div>
                {commentComposerExpanded ? commentToolbar : null}
              </div>
              {!commentComposerExpanded && commentDraft.trim() ? (
                <button type="button" className="xhs-detail-send-btn" onClick={handleSubmitUserComment} disabled={busy !== "idle"}>
                  {busy === "comment-reply" || busy === "mention-reply" ? <Loader2 className="cp-spin" size={15} /> : "傳送"}
                </button>
              ) : null}
              {!commentComposerExpanded ? <div className="cp-xhs-action-icons">
                <button type="button" className={`cp-xhs-action-btn ${selectedNote.liked ? "is-liked" : ""}`} onClick={() => handleToggleLike(selectedNote)} aria-label="按讚">
                  <Heart size={24} strokeWidth={1.72} fill={selectedNote.liked ? "currentColor" : "none"} />
                  <span>{formatCount(selectedNote.likeCount)}</span>
                </button>
                <button type="button" className={`cp-xhs-action-btn ${selectedNote.saved ? "is-saved" : ""}`} onClick={() => handleToggleSave(selectedNote)} aria-label="收藏">
                  <Bookmark size={24} strokeWidth={1.72} fill={selectedNote.saved ? "currentColor" : "none"} />
                  <span>{formatCount(selectedNote.saveCount)}</span>
                </button>
                <button type="button" className="cp-xhs-action-btn" aria-label="評論" onClick={event => jumpToComments(event.currentTarget)}>
                  <MessageCircle size={24} strokeWidth={1.72} />
                  <span>{formatCount(selectedNote.commentCount)}</span>
                </button>
              </div> : null}
            </div>
          </div>
        ) : (
        <div ref={mainScrollRef} className={`cp-xhs-scroll ${selectedTab === "profile" ? "cp-xhs-scroll--profile" : ""}`} onScroll={handleMainScroll}>
          {selectedTab === "home" ? (
            <section className="cp-xhs-home">{renderWaterfall(homeColumns, { showGenerateButton: true, hideCharacterTextImages: true })}</section>
          ) : null}

          {selectedTab === "video" ? (
            <section className="cp-xhs-home">{renderWaterfall(nearbyColumns, { showGenerateButton: true })}</section>
          ) : null}

          {selectedTab === "messages" ? (
            messagePanel ? (
            <section className="cp-xhs-panel cp-xhs-message-page xhs-message-detail-page">
              <div className="xhs-message-detail-list">
                {selectedMessageNotifications.length === 0 ? (
                  <div className="cp-xhs-mini-empty">還沒有{selectedMessagePanelLabel}通知</div>
                ) : selectedMessageNotifications.map((notice, index) => (
                  <button
                    key={notice.id}
                    type="button"
                    className="xhs-message-detail-card"
                    onClick={() => notice.noteId && openNote(notice.noteId)}
                  >
                    <XhsAvatar
                      className={`xhs-message-detail-avatar cp-xhs-thread-avatar--tone-${(index % 6) + 1}`}
                      src={getNotificationAvatar(notice.actorName, notice.id)}
                      name={notice.actorName}
                    />
                    <div className="xhs-message-detail-copy">
                      <div>
                        <strong>{notificationActorLabel(notice)}</strong>
                        {notice.type === "follow" ? <em>你的粉絲</em> : null}
                      </div>
                      <span>{formatNotificationAction(notice)} <time>{formatTime(notice.createdAt)}</time></span>
                      {notice.type === "comment" ? (
                        <p>
                          <CheckPhoneBilingualText
                            text={formatNotificationPreview(notice)}
                            tone="xiaohongshu"
                            variant="inline"
                            collapseBilingualTranslation={state.settings.collapseBilingualTranslation}
                          />
                        </p>
                      ) : null}
                    </div>
                    <div className="xhs-message-detail-thumb">
                      {renderNotificationThumbnail(notice)}
                    </div>
                  </button>
                ))}
              </div>
            </section>
            ) : (
            <section className="cp-xhs-panel cp-xhs-message-page xhs-message-page">
              <div className="xhs-inbox-heading">
                <strong>互動通知</strong>
                <span>{engagementUnreadCount + followUnreadCount + commentUnreadCount} 則未讀</span>
              </div>
              <div className="cp-xhs-message-overview">
                {([
                  { id: "engagement", label: "按讚和收藏", count: engagementUnreadCount, icon: "heart", tone: "heart" },
                  { id: "follow", label: "新增關注", count: followUnreadCount, icon: "user", tone: "follow" },
                  { id: "comment", label: "評論", count: commentUnreadCount, icon: "chat", tone: "chat" },
                ] as const).map(panel => (
                  <button
                    key={panel.id}
                    type="button"
                    className="cp-xhs-overview-card"
                    onClick={() => handleOpenMessagePanel(panel.id)}
                  >
                    <div className="cp-xhs-overview-icon-wrapper">
                      <div className={`cp-xhs-overview-icon cp-xhs-overview-icon--${panel.tone}`}>
                        <XiaohongshuOverviewGlyph type={panel.icon} />
                      </div>
                      {panel.count > 0 ? <span className="cp-xhs-overview-badge">{formatBadgeCount(panel.count)}</span> : null}
                    </div>
                    <span>{panel.label}</span>
                  </button>
                ))}
              </div>
              <div className="xhs-message-section-title">
                <strong>私信</strong>
                {dmThreads.length > 0 ? <span>{dmThreads.length} 個對話</span> : null}
              </div>
              <div className="cp-xhs-thread-list">
                {dmThreads.length === 0 ? <div className="cp-xhs-mini-empty">還沒有私信</div> : null}
                {dmThreads.map((thread, index) => (
                  <button key={thread.id} type="button" className="cp-xhs-thread-card" onClick={() => handleOpenDmThread(thread)}>
                    <XhsAvatar
                      className={`cp-xhs-thread-avatar cp-xhs-thread-avatar--tone-${(index % 6) + 1}`}
                      src={getNotificationAvatar(thread.actorName, thread.id)}
                      name={thread.actorName}
                    />
                    <div className="cp-xhs-thread-meta">
                      <div className="cp-xhs-thread-text">
                        <span className="cp-xhs-thread-name">{thread.actorName}</span>
                        <span className="cp-xhs-thread-preview">{getXhsPlainText(thread.latest.text)}</span>
                      </div>
                      <div className="cp-xhs-thread-status">
                        <time className="cp-xhs-thread-time">{formatTime(thread.latest.createdAt)}</time>
                        {thread.unreadCount > 0 ? <span className="cp-xhs-thread-unread-badge">{formatBadgeCount(thread.unreadCount)}</span> : <span className="cp-xhs-thread-spacer" />}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
            )
          ) : null}

          {selectedTab === "profile" ? (
            <section className="cp-xhs-profile xhs-profile">
              <div className={`cp-xhs-profile-topbar ${profileTopbarVisible ? "is-visible" : ""}`}>
                <button type="button" onClick={requestClose} aria-label="返回桌面">
                  <ChevronLeft size={24} strokeWidth={2.4} />
                </button>
                <div>
                  <button type="button" onClick={() => setSettingsOpen(true)} aria-label="設定">
                    <MoreHorizontal size={22} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
              <div className="cp-xhs-profile-hero" data-custom-cover={profileCoverImage ? "" : undefined}>
                <button
                  type="button"
                  className="cp-xhs-profile-cover"
                  style={profileCoverStyle}
                  aria-label="更換主頁背景圖"
                  onClick={() => profileCoverFileRef.current?.click()}
                />
                <input
                  ref={profileCoverFileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={handleProfileCoverChange}
                />
                <div className="cp-xhs-profile-main">
                  <div className="cp-xhs-profile-avatar-wrap">
                    <XhsAvatar className="cp-xhs-profile-avatar" src={userAvatar} name={state.profile.nickname} />
                  </div>
                  <div className="cp-xhs-profile-meta">
                    <h3>{state.profile.nickname}<ChevronDown size={16} strokeWidth={2.3} /></h3>
                    <span>小紅書號：{state.profile.handle}</span>
                    <span>IP 屬地：{state.profile.ipLocation}</span>
                  </div>
                </div>
                <div className="cp-xhs-profile-bio">
                  <p>{state.profile.signature}</p>
                  <em className={getGenderClassName(state.profile.gender)}>{state.profile.gender || "♀"}</em>
                </div>
                <div className="cp-xhs-profile-actions">
                  <div className="cp-xhs-profile-stats">
                    <div><strong>{formatCount(profileStats.followingCount)}</strong><span>關注</span></div>
                    <div><strong>{formatCount(profileStats.followerCount)}</strong><span>粉絲</span></div>
                    <div><strong>{formatCount(profileStats.likedAndSavedCount)}</strong><span>獲讚與收藏</span></div>
                  </div>
                  <button type="button" className="cp-xhs-profile-edit" onClick={() => { setProfileDraft(state.profile); setProfileOpen(true); }}>編輯資料</button>
                  <button type="button" className="cp-xhs-profile-settings" aria-label="個人設定" onClick={() => setSettingsOpen(true)}>
                    <MoreHorizontal size={22} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
              <div className="cp-xhs-profile-content">
                <div className="cp-xhs-profile-tabs">
                  {PROFILE_TABS.map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      className={profileTab === tab.id ? "is-active" : ""}
                      aria-current={profileTab === tab.id ? "page" : undefined}
                      onClick={() => setProfileTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {renderWaterfall(profileColumns)}
              </div>
            </section>
          ) : null}
        </div>
        )}
      </main>

      {!selectedNote && !isMessageSubpage ? <nav className="cp-xhs-tabbar xhs-tabbar" aria-label="小紅書導航">
        {TABS.map((tab) => {
          if (tab.id === "publish") {
            return (
              <button key={tab.id} type="button" className="cp-xhs-tab-publish" onClick={() => setComposeOpen(true)} aria-label="發布">
                <div className="cp-xhs-tab-publish-inner"><Plus size={20} strokeWidth={1.55} /></div>
              </button>
            );
          }
          const active = selectedTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`cp-xhs-tab ${active ? "is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => setSelectedTab(tab.id)}
            >
              <div className="cp-xhs-tab-inner">
                <span>{tab.label}</span>
                {tab.id === "messages" && unreadCount > 0 ? (
                  <span className="cp-xhs-tab-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
                ) : null}
              </div>
            </button>
          );
        })}
      </nav> : null}

      {composeOpen ? (
        <div className="xhs-modal-backdrop" onClick={() => setComposeOpen(false)}>
          <section className="xhs-publish-sheet" onClick={event => event.stopPropagation()}>
            <header>
              <strong>發布新筆記</strong>
              <button type="button" className="xhs-sheet-close-btn" onClick={() => setComposeOpen(false)} aria-label="關閉">×</button>
            </header>
            <div className="xhs-publish-content">
              <div className="xhs-publish-left">
                {((draft.images && draft.images.length > 0) || draft.image?.dataUrl) ? (
                  <div className="xhs-publish-multi-images">
                    <div className="xhs-publish-images-grid">
                      {(draft.images || [draft.image!]).map((img, idx) => (
                        <div key={img.assetId || idx} className="xhs-publish-grid-item">
                          <img src={img.dataUrl} alt={`預覽圖 ${idx + 1}`} />
                          <button
                            type="button"
                            className="xhs-publish-img-remove"
                            onClick={() => {
                              setDraft((prev) => {
                                const list = (prev.images || [prev.image!]).filter((_, i) => i !== idx);
                                return {
                                  ...prev,
                                  image: list[0] || {},
                                  images: list.length > 0 ? list : undefined,
                                };
                              });
                            }}
                            aria-label="刪除圖片"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        className="xhs-publish-grid-add"
                        onClick={() => fileRef.current?.click()}
                        aria-label="繼續新增圖片"
                      >
                        <Plus size={24} />
                        <span>新增</span>
                      </button>
                    </div>
                    <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={handleImageChange} />
                    <button
                      type="button"
                      className="xhs-upload-change-btn"
                      onClick={() => setDraft(prev => ({ ...prev, image: {}, images: undefined }))}
                    >
                      清空所有圖片
                    </button>
                  </div>
                ) : draft.image?.description === undefined ? (
                  <div className="xhs-image-upload-area">
                    <div className="xhs-publish-placeholder">
                      <ImagePlus size={42} strokeWidth={1.5} color="#bbb" />
                      <div className="xhs-placeholder-actions">
                        <button type="button" onClick={() => fileRef.current?.click()}>上傳圖片 (支援多張)</button>
                        <button type="button" onClick={() => setDraft(prev => ({ ...prev, image: { ...prev.image, description: "" } }))}>描述圖片</button>
                      </div>
                    </div>
                    <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={handleImageChange} />
                  </div>
                ) : (
                  <>
                    <div className="xhs-image-upload-area is-text-mode">
                      <div className="xhs-text-image-preview">
                        {draft.image.description?.trim() || "在此區域下方輸入描述\n即可生成文字圖片"}
                      </div>
                    </div>
                    <div className="xhs-publish-field">
                      <label>文字圖片內容</label>
                      <textarea
                        placeholder="輸入文字描述..."
                        value={draft.image.description || ""}
                        onChange={event => setDraft(prev => ({ ...prev, image: { ...prev.image, description: event.target.value } }))}
                        autoFocus
                      />
                    </div>
                    <button type="button" className="xhs-upload-change-btn" onClick={() => setDraft(prev => ({ ...prev, image: {} }))}>
                      取消並重新選擇
                    </button>
                  </>
                )}
              </div>
              <div className="xhs-publish-right">
                <input
                  className="xhs-publish-title-input"
                  placeholder="填寫標題會有更多讚哦~"
                  value={draft.title}
                  onChange={event => setDraft(prev => ({ ...prev, title: event.target.value }))}
                />
                {draftLimits.title ? <p className="menu-desc" role="status">{draftLimits.title}</p> : null}
                <textarea
                  className="xhs-publish-body-input"
                  placeholder="新增正文，和大家分享你的見聞..."
                  value={draft.body}
                  onChange={event => setDraft(prev => ({ ...prev, body: event.target.value }))}
                />
                <div className="xhs-publish-tag-input">
                  <span>#</span>
                  <input
                    value={tagInput}
                    onChange={event => setTagInput(event.target.value)}
                    placeholder="新增標籤，用空格或逗號分隔"
                  />
                </div>
                {draftLimits.tags ? <p className="menu-desc" role="status">{draftLimits.tags}</p> : null}
                <div className="xhs-publish-actions">
                  <button type="button" className="xhs-publish-submit-btn" onClick={handlePublish} disabled={cannotPublish}>
                    {busy === "publish" ? <Loader2 className="cp-spin" size={18} /> : <Send size={18} />}
                    發布筆記
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {settingsOpen ? (
        <div className="xhs-modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <section
            className="xhs-profile-edit-sheet xhs-settings-edit-sheet"
            onClick={event => event.stopPropagation()}
          >
            <header className="xhs-profile-edit-header">
              <strong>小紅書設定</strong>
              <button type="button" className="xhs-sheet-close-btn" onClick={() => setSettingsOpen(false)} aria-label="關閉">×</button>
            </header>

            <div className="xhs-profile-edit-body">
              <div className="xhs-profile-edit-field">
                <span className="xhs-profile-edit-section-title">INTERACTION <em>角色互動機率（0～100）</em></span>
                <input
                  className="xhs-profile-edit-pill num-field"
                  type="number"
                  min={0}
                  max={100}
                  value={settingsDraft.sendToCharacterProbability}
                  placeholder="發給角色的機率 (0–100)"
                  onChange={event => setSettingsDraft(prev => ({ ...prev, sendToCharacterProbability: Number(event.target.value) }))}
                />
              </div>

              <div className="xhs-profile-edit-field">
                <span className="xhs-profile-edit-section-title">TRANSLATION <em>雙語翻譯</em></span>
                <div className="xhs-settings-toggle-list">
                  <div className="xhs-settings-toggle-row">
                    <div>
                      <strong>雙語翻譯</strong>
                      <span>角色內容</span>
                    </div>
                    <Toggle
                      checked={settingsDraft.bilingualTranslationEnabled}
                      onChange={checked => setSettingsDraft(prev => ({ ...prev, bilingualTranslationEnabled: checked }))}
                    />
                  </div>
                  <div className="xhs-settings-toggle-row">
                    <div>
                      <strong>摺疊翻譯</strong>
                      <span>預設收起</span>
                    </div>
                    <Toggle
                      checked={settingsDraft.collapseBilingualTranslation}
                      onChange={checked => setSettingsDraft(prev => ({ ...prev, collapseBilingualTranslation: checked }))}
                    />
                  </div>
                </div>
              </div>

              <div className="xhs-profile-edit-field">
                <span className="xhs-profile-edit-section-title">PARTICIPANTS <em>參與角色</em></span>
                <div className="xhs-settings-edit-participants">
                  {pickable.length === 0 ? (
                    <span className="xhs-settings-edit-participants-empty"><span><NoOneHere hidden={characters.length > 0}>還沒有角色</NoOneHere></span></span>
                  ) : (
                    pickable.map((character) => {
                      const selected = settingsDraft.participantCharacterIds.includes(character.id);
                      return (
                        <button
                          key={character.id}
                          type="button"
                          className={selected ? "is-selected" : ""}
                          onClick={() => setSettingsDraft(prev => ({
                            ...prev,
                            participantCharacterIds: selected
                              ? prev.participantCharacterIds.filter(id => id !== character.id)
                              : [...prev.participantCharacterIds, character.id],
                          }))}
                        >
                          <span>{character.avatar ? <img src={character.avatar} alt="" /> : firstChar(character.name)}</span>
                          <em>{character.name}</em>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="xhs-profile-edit-field">
                <span className="xhs-profile-edit-section-title">PROMPTS <em>提示詞</em></span>
                {[
                  { key: "npcIdentityGuardPrompt", label: "NPC身份保護", value: settingsDraft.npcIdentityGuardPrompt ?? DEFAULT_XIAOHONGSHU_SETTINGS.npcIdentityGuardPrompt, onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, npcIdentityGuardPrompt: v })) },
                  { key: "npcFeedPrompt", label: "筆記生成", value: settingsDraft.npcFeedPrompt, onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, npcFeedPrompt: v })) },
                  { key: "npcUserPostReactionPrompt", label: "評論使用者筆記", value: settingsDraft.npcUserPostReactionPrompt, onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, npcUserPostReactionPrompt: v })) },
                  { key: "npcCommentReplyPrompt", label: "回覆使用者評論", value: settingsDraft.npcCommentReplyPrompt, onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, npcCommentReplyPrompt: v })) },
                  { key: "npcMoreCommentsPrompt", label: "載入更多評論", value: settingsDraft.npcMoreCommentsPrompt ?? "", onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, npcMoreCommentsPrompt: v })) },
                  { key: "npcDmReplyPrompt", label: "回覆私信", value: settingsDraft.npcDmReplyPrompt ?? "", onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, npcDmReplyPrompt: v })) },
                  { key: "bilingualTranslationPrompt", label: "雙語翻譯", value: settingsDraft.bilingualTranslationPrompt || DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT, onChange: (v: string) => setSettingsDraft(prev => ({ ...prev, bilingualTranslationPrompt: v })) },
                ].map(({ key, label, value, onChange }) => {
                  const isOpen = expandedPrompts.has(key);
                  return (
                    <div
                      key={key}
                      className={`xhs-settings-edit-prompt${isOpen ? " is-open" : ""}`}
                    >
                      <button
                        type="button"
                        className="xhs-settings-edit-prompt-head"
                        onClick={() => setExpandedPrompts(prev => {
                          const next = new Set(prev);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })}
                      >
                        <span>{label}</span>
                        <ChevronDown size={15} strokeWidth={2} />
                      </button>
                      {isOpen ? (
                        <textarea
                          className="xhs-profile-edit-pill xhs-settings-edit-prompt-textarea"
                          value={value}
                          onChange={event => onChange(event.target.value)}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <footer className="xhs-profile-edit-footer">
              <button
                type="button"
                className="xhs-profile-edit-footer-cancel"
                onClick={handleResetSettingsDraft}
              >
                恢復預設
              </button>
              <button
                type="button"
                className="xhs-profile-edit-footer-save"
                onClick={handleSaveSettings}
              >
                儲存設定
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      {profileOpen ? (
        <div className="xhs-modal-backdrop" onClick={() => setProfileOpen(false)}>
          <section className="xhs-profile-edit-sheet" onClick={event => event.stopPropagation()}>
            <header className="xhs-profile-edit-header">
              <strong>編輯資料</strong>
              <button type="button" className="xhs-sheet-close-btn" onClick={() => setProfileOpen(false)} aria-label="關閉">×</button>
            </header>

            <div className="xhs-profile-edit-body">
              <div className="xhs-profile-edit-row-2">
                <div className="xhs-profile-edit-field">
                  <span className="xhs-profile-edit-section-title">NICKNAME <em>暱稱</em></span>
                  <input
                    className="xhs-profile-edit-pill"
                    value={profileDraft.nickname}
                    placeholder="給自己起個名字"
                    onChange={event => setProfileDraft(prev => ({ ...prev, nickname: event.target.value }))}
                  />
                </div>
                <div className="xhs-profile-edit-field">
                  <span className="xhs-profile-edit-section-title">ID <em>小紅書號</em></span>
                  <input
                    className="xhs-profile-edit-pill"
                    value={profileDraft.handle}
                    placeholder="未設定"
                    onChange={event => setProfileDraft(prev => ({ ...prev, handle: event.target.value }))}
                  />
                </div>
              </div>

              <div className="xhs-profile-edit-row-2">
                <div className="xhs-profile-edit-field">
                  <span className="xhs-profile-edit-section-title">GENDER <em>性別</em></span>
                  <div className="xhs-profile-edit-gender">
                    <button
                      type="button"
                      className={/女|♀|female/i.test(profileDraft.gender ?? "") ? "is-active" : ""}
                      onClick={() => setProfileDraft(prev => ({ ...prev, gender: "♀" }))}
                      aria-label="女"
                    >
                      ♀
                    </button>
                    <button
                      type="button"
                      className={/男|♂|\bmale/i.test(profileDraft.gender ?? "") ? "is-active" : ""}
                      onClick={() => setProfileDraft(prev => ({ ...prev, gender: "♂" }))}
                      aria-label="男"
                    >
                      ♂
                    </button>
                  </div>
                </div>
                <div className="xhs-profile-edit-field">
                  <span className="xhs-profile-edit-section-title">IP LOCATION <em>屬地</em></span>
                  <input
                    className="xhs-profile-edit-pill"
                    value={profileDraft.ipLocation}
                    placeholder="例：台灣"
                    onChange={event => setProfileDraft(prev => ({ ...prev, ipLocation: event.target.value }))}
                  />
                </div>
              </div>

              <div className="xhs-profile-edit-field">
                <span className="xhs-profile-edit-section-title">SIGNATURE <em>簽名</em></span>
                <textarea
                  className="xhs-profile-edit-pill xhs-profile-edit-bio"
                  value={profileDraft.signature}
                  placeholder="說點什麼..."
                  onChange={event => setProfileDraft(prev => ({ ...prev, signature: event.target.value }))}
                />
              </div>

            </div>
            <footer className="xhs-profile-edit-footer">
              <button
                type="button"
                className="xhs-profile-edit-footer-cancel"
                onClick={() => setProfileOpen(false)}
              >
                關閉
              </button>
              <button
                type="button"
                className="xhs-profile-edit-footer-save"
                onClick={handleSaveProfile}
              >
                儲存
              </button>
            </footer>
          </section>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="xhs-modal-backdrop" onClick={() => setDeleteTarget(null)}>
          <section className="xhs-confirm-sheet" onClick={event => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="確認刪除">
            <header>
              <strong>{deleteTarget.type === "note" ? "刪除這篇筆記？" : "刪除這則評論？"}</strong>
              <button type="button" className="xhs-sheet-close-btn" onClick={() => setDeleteTarget(null)} aria-label="關閉">×</button>
            </header>
            <p>
              {deleteTarget.type === "note"
                ? `將刪除《${deleteTarget.title}》，相關評論、訊息和短期記憶事件也會一併清理。`
                : `將刪除 ${deleteTarget.comment.authorName} 在《${deleteTarget.noteTitle}》下的評論，相關短期記憶事件也會一併清理。`}
            </p>
            {deleteTarget.type === "comment" ? (
              <blockquote>{deleteTarget.comment.text}</blockquote>
            ) : null}
            <div className="xhs-confirm-actions">
              <button type="button" onClick={() => setDeleteTarget(null)}>取消</button>
              <button type="button" className="xhs-confirm-delete-btn" onClick={handleConfirmDelete}>確認刪除</button>
            </div>
          </section>
        </div>
      ) : null}

      {pendingFeedAction ? (
        <div className="xhs-modal-backdrop" onClick={() => setPendingFeedAction(null)}>
          <section className="xhs-confirm-sheet" onClick={event => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={pendingFeedAction === "refresh" ? "確認重新整理" : "確認清空內容流"}>
            <header>
              <strong>{pendingFeedAction === "refresh" ? "新增一批小紅書內容？" : "清空首頁、附近和影片內容？"}</strong>
              <button type="button" className="xhs-sheet-close-btn" onClick={() => setPendingFeedAction(null)} aria-label="關閉">×</button>
            </header>
            <p>
              {pendingFeedAction === "refresh"
                ? "會新增一批首頁和影片內容，原本的都會留著。"
                : "將清空首頁推薦、附近和影片頁目前可見內容；訊息、私信、使用者主頁和互動記錄會保留。"}
            </p>
            <div className="xhs-confirm-actions">
              <button type="button" onClick={() => setPendingFeedAction(null)}>取消</button>
              <button
                type="button"
                className={pendingFeedAction === "clear" ? "xhs-confirm-delete-btn" : "xhs-confirm-primary-btn"}
                onClick={() => void handleConfirmFeedAction()}
              >
                {pendingFeedAction === "refresh" ? "確認新增" : "確認清空"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
