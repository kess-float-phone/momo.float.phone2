"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import type { MomentPost, MomentComment } from "@/lib/moments-types";
import { BilingualTextBlock, MediaImageWithPreview } from "@/components/chat/message-bubble";
import { MediaPreviewOverlay } from "@/components/chat/media-preview-overlay";
import {
    loadMomentComments,
    toggleMomentLike,
    loadMomentsConfig,
    updateMomentPost,
    updateMomentComment,
    deleteMomentCommentThread,
} from "@/lib/moments-storage";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { buildTwoLevelMomentThreads } from "@/lib/moments-comment-threading";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import { normalizeBilingualTextInput, splitBilingualText } from "@/lib/bilingual-text";
import { retryMomentGeneratedPhoto } from "@/lib/generated-image-retry";
import { hasCharacterReferenceImage } from "@/lib/image-generation-service";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { Trash2, MoreHorizontal, MapPin, Heart, MessageCircle, Pencil } from "lucide-react";
import { ConfirmDialog } from "@/components/ui";
import { CommentLineIcon, HeartLineIcon, MoreDotsIcon } from "./chat-art-icons";

/** 長文拆成一句一句，跨過地平線時每句各自換深淺字；短文、雙語照原本的方式 */
function longSentences(text: string): string[] | null {
    if (text.length < 70 || splitBilingualText(text)) return null;
    return normalizeBilingualTextInput(text).trim().match(/[^。！？!?\n]*[。！？!?\n]+[」』）”’]*|[^。！？!?\n]+/g);
}

type Props = {
    post: MomentPost;
    /** 黃昏天空版的排法：時間在名字下面、讚和留言顯示數字、留言點開才展開 */
    art?: boolean;
    /** 剛冒出來的貼文，浮現一次 */
    fresh?: boolean;
    /** 掛在 body 的彈窗要一起套用的樣式 */
    modalClassName?: string;
    onUpdate: () => void;
    onRequestDelete?: (postId: string) => void;
    onOpenCommentComposer?: (post: MomentPost) => void;
    onOpenReplyComposer?: (post: MomentPost, comment: MomentComment, replyName: string) => void;
};

const DEFAULT_MOMENT_AVATAR_SRC = "/images/default-moment-avatar.png";

function MomentDefaultAvatar({ alt = "" }: { alt?: string }) {
    return <img src={DEFAULT_MOMENT_AVATAR_SRC} alt={alt} className="feed-default-avatar w-full h-full object-cover" />;
}

export function MomentPostCard({ post, art = false, fresh = false, modalClassName = "", onUpdate, onRequestDelete, onOpenCommentComposer, onOpenReplyComposer }: Props) {
    const [comments, setComments] = useState<MomentComment[]>(() => loadMomentComments(post.id));
    const [showPhotoPromptEditor, setShowPhotoPromptEditor] = useState(false);
    const [photoPromptDraft, setPhotoPromptDraft] = useState("");
    const [photoRegenerating, setPhotoRegenerating] = useState(false);
    const characterId = post.authorType === "character" ? post.authorId : undefined;
    const [hasRef, setHasRef] = useState(() => hasCharacterReferenceImage(characterId));
    const [photoUseReferenceDraft, setPhotoUseReferenceDraft] = useState(post.photoUseReferenceImage === true);
    const [showFallbackPreview, setShowFallbackPreview] = useState(false);
    // photoRetryError 只用於提示詞彈窗內的即時校驗；生成失敗改用一次性彈窗，不再掛紅字
    const [photoRetryError, setPhotoRetryError] = useState("");
    const [photoFailureNotice, setPhotoFailureNotice] = useState("");
    const [showPostActions, setShowPostActions] = useState(false);
    const postActionsRef = useRef<HTMLDivElement>(null);
    const postActionsBtnRef = useRef<HTMLButtonElement>(null);
    const [editingPostOpen, setEditingPostOpen] = useState(false);
    const [postContentDraft, setPostContentDraft] = useState("");
    const [postPhotoDescDraft, setPostPhotoDescDraft] = useState("");
    const [postUseReferenceDraft, setPostUseReferenceDraft] = useState(false);
    const [postLocationDraft, setPostLocationDraft] = useState("");
    const [editingComment, setEditingComment] = useState<MomentComment | null>(null);
    const [commentDraft, setCommentDraft] = useState("");
    const [deleteCommentTarget, setDeleteCommentTarget] = useState<MomentComment | null>(null);

    // Resolve asset:// photo URLs from IndexedDB
    const [resolvedPhotoUrl, setResolvedPhotoUrl] = useState<string | null>(null);
    useEffect(() => {
        let cancelled = false;

        if (!post.photoUrl) {
            setResolvedPhotoUrl(null);
            return;
        }

        if (post.photoUrl.startsWith("asset://")) {
            const assetId = post.photoUrl.slice(8);
            getChatImageFromIndexedDB(assetId).then(url => {
                if (cancelled) return;
                setResolvedPhotoUrl(url || null);
            });
        } else {
            setResolvedPhotoUrl(post.photoUrl);
        }

        return () => {
            cancelled = true;
        };
    }, [post.photoUrl]);

    // 如果落庫狀態為 pending 但實際並沒有任何非同步任務在跑（比如被重新整理/大退殺掉了），
    // 且帖子本身已有正常 photoUrl，將殘留的 pending 復位，防止變成殭屍任務。
    useEffect(() => {
        if (post.photoUrl && post.photoGenerationStatus === "pending" && !photoRegenerating) {
            updateMomentPost(post.id, { photoGenerationStatus: "generated" });
        }
    }, [post.id, post.photoUrl, post.photoGenerationStatus, photoRegenerating]);

    const chars = loadCharacters();
    // 朋友圈中的使用者頭像與主頁、訊息列表共用同一份使用者資料頭像。
    const userIdentity = resolveUserIdentity();

    const getCharName = (charId: string): string => {
        return chars.find(c => c.id === charId)?.name ?? "未知";
    };

    const getCharAvatar = (charId: string): string | null => {
        return chars.find(c => c.id === charId)?.avatar ?? null;
    };

    const getAuthorName = (authorType: "user" | "character" | "npc", authorId: string, authorName?: string): string => {
        if (authorType === "npc") return authorName!;
        return authorType === "user" ? (userIdentity?.name ?? "我") : getCharName(authorId);
    };

    const getAuthorAvatar = (authorType: "user" | "character" | "npc", authorId: string): string | null => {
        if (authorType === "npc") return null;
        return authorType === "user" ? (userIdentity?.avatarUrl ?? null) : getCharAvatar(authorId);
    };

    const authorName = getAuthorName(post.authorType, post.authorId);
    const authorAvatar = getAuthorAvatar(post.authorType, post.authorId);

    // Time formatting
    const timeAgo = formatTimeAgo(post.createdAt);
    const sentences = art ? longSentences(post.content) : null;

    // Like handling
    const isLikedByUser = post.likes.some(l => l.authorType === "user");
    const momentsConfig = loadMomentsConfig();
    const defaultTranslationExpanded = momentsConfig.collapseBilingualTranslation === true ? false : true;

    // 只有這次親手按的才彈一下，重進頁面不重播
    const [justLiked, setJustLiked] = useState(false);
    const handleLike = () => {
        setJustLiked(!isLikedByUser);
        toggleMomentLike(post.id, "user", "user");
        onUpdate();
    };

    const handleToggleComment = () => {
        onOpenCommentComposer?.(post);
    };

    // 讚和留言平常只給數字，點數字或留言圖示才展開；自己剛留言的那則直接展開看得到
    const [showFeedback, setShowFeedback] = useState(false);
    const ownCommentCount = comments.filter(c => c.authorType === "user").length;
    const ownCommentCountRef = useRef(ownCommentCount);
    useEffect(() => {
        if (ownCommentCount > ownCommentCountRef.current) setShowFeedback(true);
        ownCommentCountRef.current = ownCommentCount;
    }, [ownCommentCount]);
    const handleArtComment = () => {
        if (comments.length > 0) setShowFeedback(open => !open);
        else handleToggleComment();
    };

    const handleReply = (comment: MomentComment) => {
        const name = getAuthorName(comment.authorType, comment.authorId, comment.authorName);
        onOpenReplyComposer?.(post, comment, name);
    };

    const handleCommentPress = (comment: MomentComment, event: React.MouseEvent<HTMLElement>) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest("button, a, input, textarea")) return;
        handleReply(comment);
    };

    const handleDelete = () => {
        if (onRequestDelete) {
            onRequestDelete(post.id);
        }
    };

    const dispatchMomentsUpdated = () => {
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("moments-updated"));
        }
    };

    const openPostEditor = () => {
        setPostContentDraft(post.content);
        setPostPhotoDescDraft(post.photoDescription || "");
        setPostUseReferenceDraft(post.photoUseReferenceImage === true);
        setPostLocationDraft(post.location || "");
        setShowPostActions(false);
        setEditingPostOpen(true);
    };

    const handlePostEditSave = () => {
        const content = postContentDraft.trim();
        if (!content) return;
        const photoDescription = postPhotoDescDraft.trim();
        updateMomentPost(post.id, {
            content,
            photoDescription: photoDescription || undefined,
            photoUseReferenceImage: photoDescription ? postUseReferenceDraft : false,
            location: postLocationDraft.trim() || undefined,
        });
        setEditingPostOpen(false);
        onUpdate();
        dispatchMomentsUpdated();
    };

    const openCommentEditor = (comment: MomentComment) => {
        setEditingComment(comment);
        setCommentDraft(comment.content);
    };

    const handleCommentEditSave = () => {
        if (!editingComment) return;
        const content = commentDraft.trim();
        if (!content) return;
        updateMomentComment(editingComment.id, { content });
        setEditingComment(null);
        setCommentDraft("");
        setComments(loadMomentComments(post.id));
        onUpdate();
        dispatchMomentsUpdated();
    };

    const getCommentDescendantCount = (commentId: string): number => {
        const deleteIds = new Set<string>([commentId]);
        let changed = true;
        while (changed) {
            changed = false;
            for (const comment of comments) {
                if (comment.replyToCommentId && deleteIds.has(comment.replyToCommentId) && !deleteIds.has(comment.id)) {
                    deleteIds.add(comment.id);
                    changed = true;
                }
            }
        }
        return Math.max(0, deleteIds.size - 1);
    };

    const handleConfirmCommentDelete = () => {
        if (!deleteCommentTarget) return;
        deleteMomentCommentThread(deleteCommentTarget.id);
        setDeleteCommentTarget(null);
        setComments(loadMomentComments(post.id));
        onUpdate();
        dispatchMomentsUpdated();
    };

    // 點選選單外部收起「更多操作」。這裡不能用 portal 到 body 的透明遮罩層：
    // 手機殼 .phone-shell 是 isolate 層疊上下文，選單被關在裡面，body 上的遮罩
    // 會蓋住選單，點選只會落在遮罩上（選單收起、按鈕不觸發）。
    useEffect(() => {
        if (!showPostActions) return;
        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (postActionsRef.current?.contains(target)) return;
            if (postActionsBtnRef.current?.contains(target)) return;
            setShowPostActions(false);
        };
        document.addEventListener("pointerdown", handlePointerDown, true);
        return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    }, [showPostActions]);

    // Refresh comments when moments update
    useEffect(() => {
        const handler = () => setComments(loadMomentComments(post.id));
        window.addEventListener("moments-updated", handler);
        return () => window.removeEventListener("moments-updated", handler);
    }, [post.id]);

    // Liked names list
    const likeNames = post.likes.map(l => getAuthorName(l.authorType, l.authorId, l.authorName));
    const commentThreads = useMemo(() => buildTwoLevelMomentThreads(comments), [comments]);
    const fallbackPhotoDescription = post.photoDescription && !post.photoUrl
        ? post.photoDescription
        : null;
    const canRetryPhoto = Boolean(fallbackPhotoDescription);
    const canRegeneratePhoto = Boolean(resolvedPhotoUrl)
        && Boolean(post.photoUrl)
        && Boolean(post.photoDescription?.trim());
    const openPhotoPromptEditor = useCallback(() => {
        const latestHasRef = hasCharacterReferenceImage(characterId);
        setHasRef(latestHasRef);
        setPhotoPromptDraft(post.photoDescription?.trim() || "");
        setPhotoUseReferenceDraft(latestHasRef && post.photoUseReferenceImage === true);
        setPhotoRetryError("");
        setShowPhotoPromptEditor(true);
    }, [characterId, post.photoDescription, post.photoUseReferenceImage]);
    const handleRegeneratePhotoWithPrompt = useCallback(() => {
        const nextDescription = photoPromptDraft.trim();
        if (!nextDescription) {
            setPhotoRetryError("提示詞不能為空");
            return;
        }
        const latestHasRef = hasCharacterReferenceImage(characterId);
        setShowPhotoPromptEditor(false);
        setPhotoRegenerating(true);
        setPhotoRetryError("");
        retryMomentGeneratedPhoto(post, nextDescription, latestHasRef ? photoUseReferenceDraft : undefined)
            .then(async (updated) => {
                if (updated?.photoUrl?.startsWith("asset://")) {
                    const assetId = updated.photoUrl.slice(8);
                    try {
                        const url = await getChatImageFromIndexedDB(assetId);
                        if (url) {
                            const img = new Image();
                            img.src = url;
                            if ("decode" in img) await img.decode().catch(() => {});
                        }
                    } catch {
                        // ignore predecode error
                    }
                }
                onUpdate();
            })
            .catch(error => {
                setPhotoFailureNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                setPhotoRegenerating(false);
            });
    }, [characterId, onUpdate, photoPromptDraft, photoUseReferenceDraft, post]);

    const postActionMenu = showPostActions && (
        <div ref={postActionsRef} className="feed-post-action-menu" onClick={event => event.stopPropagation()}>
            <button type="button" onClick={openPostEditor}>
                <Pencil size={14} strokeWidth={1.75} />
                <span>編輯貼文</span>
            </button>
            {onRequestDelete && (
                <button
                    type="button"
                    data-danger="true"
                    onClick={() => {
                        setShowPostActions(false);
                        handleDelete();
                    }}
                >
                    <Trash2 size={14} strokeWidth={1.75} />
                    <span>刪除貼文</span>
                </button>
            )}
        </div>
    );

    return (
        <div data-moment-post-id={post.id} data-expanded={art && showFeedback ? "" : undefined} className={art ? `feed-post moment-art-post${fresh ? " is-fresh" : ""}` : "feed-post relative border-b border-[var(--c-card-border)] pb-3 mb-0 w-full bg-transparent px-4 pt-3 shadow-none"}>
            {/* Header row: avatar + name */}
            <div className="feed-post-header flex items-center gap-3 mb-3">
                <div
                    className="feed-post-author-avatar w-[40px] h-[40px] rounded-full shrink-0 bg-[var(--c-input)] overflow-hidden flex items-center justify-center"
                >
                    {authorAvatar ? (
                        <img src={authorAvatar} alt="" className="feed-post-author-avatar-image w-full h-full object-cover" />
                    ) : (
                        <MomentDefaultAvatar />
                    )}
                </div>
                <div className="feed-post-author flex-1 flex items-center gap-1">
                    <span className="feed-post-author-name ts-15 font-bold text-[var(--c-text-title)]">{authorName}</span>
                    {art && <span className="feed-post-time">{timeAgo}</span>}
                </div>
                {!art && <>
                <button
                    ref={postActionsBtnRef}
                    className="feed-post-more-btn p-1 text-[var(--c-icon)] opacity-70"
                    type="button"
                    aria-label="更多操作"
                    title="更多操作"
                    onClick={(event) => {
                        event.stopPropagation();
                        setShowPostActions(prev => !prev);
                    }}
                >
                    <MoreHorizontal size={18} strokeWidth={1.75} />
                </button>
                {postActionMenu}
                </>}
            </div>

            {/* Text content */}
            <div className="feed-post-content ts-16 leading-[1.75] text-[var(--c-text-title)] whitespace-pre-wrap break-words mb-3 w-full">
                {sentences ? <div>{sentences.map((line, index) => <span key={index} className="moment-line">{line}</span>)}</div> : <BilingualTextBlock
                    text={post.content}
                    mode="plain"
                    defaultExpanded={defaultTranslationExpanded}
                />}
            </div>

            {/* Location */}
            {post.location && (
                <div className="feed-post-location mb-3 text-[var(--c-icon)] opacity-80 flex items-center ts-12">
                    <MapPin size={12} strokeWidth={1.75} className="mr-1" />
                    {post.location}
                </div>
            )}

            {/* Photo area —— 四塊內容全無時整個容器不渲染：空殼會照樣吃掉自己的下邊距
                （flex 容器不會自塌陷），無配圖的帖子正文和時間行之間就憑空多出一截，看著像空了一行。
                間距用 mb-3 與卡片其餘部分（頭像行/正文/位置）對齊，media 原本的 mb-5 是全卡唯一的孤例。 */}
            {(resolvedPhotoUrl || fallbackPhotoDescription) && (
            <div className="feed-post-media mb-3 w-full flex flex-col gap-2">
                {resolvedPhotoUrl && (
                    <MediaImageWithPreview
                        url={resolvedPhotoUrl}
                        title=""
                        filename={`moment-${post.id}.png`}
                        onError={() => {
                            setResolvedPhotoUrl(null);
                        }}
                        onRegenerate={canRegeneratePhoto ? openPhotoPromptEditor : undefined}
                        regenerating={photoRegenerating}
                        expand
                    />
                )}
                {resolvedPhotoUrl && photoRegenerating && (
                    <div className="ts-12 text-[var(--c-icon)] opacity-80">圖片重新生成中…</div>
                )}
                {fallbackPhotoDescription && (
                    <div className="feed-post-photo-retry-stack">
                        <div className="feed-post-photo-retry-row">
                            <div
                                className="feed-post-photo-description ts-13 leading-[1.8] opacity-80 text-[var(--c-text)] px-4 py-3 block w-full"
                                style={{ background: "color-mix(in srgb, var(--c-text) 10%, transparent)", borderRadius: 0, cursor: canRetryPhoto ? "pointer" : undefined }}
                                onClick={canRetryPhoto ? (e => { e.stopPropagation(); setShowFallbackPreview(true); }) : undefined}
                            >
                                <MomentInlineBilingualText text={fallbackPhotoDescription} defaultExpanded={defaultTranslationExpanded} />
                            </div>
                        </div>
                        {post.photoGenerationStatus === "pending" && (
                            <div className="ts-12 text-[var(--c-icon)] opacity-80">圖片生成中…</div>
                        )}
                    </div>
                )}
            </div>
            )}
            {showFallbackPreview && fallbackPhotoDescription && (
                <MediaPreviewOverlay
                    description={fallbackPhotoDescription}
                    origin={null}
                    onRegenerate={canRetryPhoto ? () => { setShowFallbackPreview(false); openPhotoPromptEditor(); } : undefined}
                    regenerating={photoRegenerating}
                    onClose={() => setShowFallbackPreview(false)}
                />
            )}
            {showPhotoPromptEditor && typeof document !== "undefined" && createPortal(
                <div className={`modal-overlay ${modalClassName}`} data-ui="modal" onClick={() => setShowPhotoPromptEditor(false)}>
                    <div className="modal-dialog feed-post-photo-prompt-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <h3 className="modal-title">重新生成圖片</h3>
                        </div>
                        <div className="modal-body feed-post-photo-prompt-body" data-ui="modal-body">
                            <textarea
                                className="ui-textarea feed-post-photo-prompt-textarea"
                                value={photoPromptDraft}
                                onChange={e => setPhotoPromptDraft(e.target.value)}
                                placeholder="輸入圖片提示詞"
                                disabled={photoRegenerating}
                            />
                            {hasRef ? (
                                <label className="chat-generated-image-prompt-check">
                                    <input
                                        type="checkbox"
                                        checked={photoUseReferenceDraft}
                                        disabled={photoRegenerating}
                                        onChange={e => setPhotoUseReferenceDraft(e.target.checked)}
                                    />
                                    <span>使用角色參考圖（角色出鏡）</span>
                                </label>
                            ) : (
                                <div className="chat-generated-image-prompt-empty-hint">這個角色還沒設定參考圖</div>
                            )}
                            {photoRetryError && <div className="feed-post-photo-retry-error">{photoRetryError}</div>}
                        </div>
                        <div className="modal-footer" data-ui="modal-footer">
                            <button className="ui-btn ui-btn-ghost" onClick={() => setShowPhotoPromptEditor(false)}>取消</button>
                            <button
                                className="ui-btn ui-btn-action"
                                disabled={photoRegenerating || !photoPromptDraft.trim()}
                                onClick={handleRegeneratePhotoWithPrompt}
                            >
                                生成
                            </button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {photoFailureNotice && (
                <GeneratedImageErrorDialog
                    message={photoFailureNotice}
                    className={modalClassName}
                    onClose={() => setPhotoFailureNotice("")}
                />
            )}

            {editingPostOpen && typeof document !== "undefined" && createPortal(
                <div className={`modal-overlay ${modalClassName}`} data-ui="modal" onClick={() => setEditingPostOpen(false)}>
                    <div className="modal-dialog feed-post-edit-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <h3 className="modal-title">編輯貼文</h3>
                        </div>
                        <div className="modal-body feed-post-edit-body" data-ui="modal-body">
                            <label className="feed-post-edit-field">
                                <span>正文</span>
                                <textarea
                                    className="ui-textarea feed-post-edit-textarea"
                                    value={postContentDraft}
                                    onChange={e => setPostContentDraft(e.target.value)}
                                    placeholder="輸入貼文內容"
                                />
                            </label>
                            <label className="feed-post-edit-field">
                                <span>圖片描述</span>
                                <textarea
                                    className="ui-textarea feed-post-edit-textarea feed-post-edit-textarea-small"
                                    value={postPhotoDescDraft}
                                    onChange={e => setPostPhotoDescDraft(e.target.value)}
                                    placeholder="不需要圖片描述時留空"
                                />
                            </label>
                            <label className="feed-post-edit-check">
                                <input
                                    type="checkbox"
                                    checked={postUseReferenceDraft}
                                    disabled={!postPhotoDescDraft.trim()}
                                    onChange={e => setPostUseReferenceDraft(e.target.checked)}
                                />
                                <span>圖片使用角色參考圖</span>
                            </label>
                            <label className="feed-post-edit-field">
                                <span>地點</span>
                                <input
                                    className="ui-input feed-post-edit-input"
                                    value={postLocationDraft}
                                    onChange={e => setPostLocationDraft(e.target.value)}
                                    placeholder="不顯示地點時留空"
                                />
                            </label>
                        </div>
                        <div className="modal-footer" data-ui="modal-footer">
                            <button className="ui-btn ui-btn-ghost" onClick={() => setEditingPostOpen(false)}>取消</button>
                            <button className="ui-btn ui-btn-action" disabled={!postContentDraft.trim()} onClick={handlePostEditSave}>儲存</button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {editingComment && typeof document !== "undefined" && createPortal(
                <div className={`modal-overlay ${modalClassName}`} data-ui="modal" onClick={() => setEditingComment(null)}>
                    <div className="modal-dialog feed-post-edit-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <h3 className="modal-title">編輯留言</h3>
                        </div>
                        <div className="modal-body feed-post-edit-body" data-ui="modal-body">
                            <label className="feed-post-edit-field">
                                <span>留言內容</span>
                                <textarea
                                    className="ui-textarea feed-post-edit-textarea feed-post-edit-textarea-small"
                                    value={commentDraft}
                                    onChange={e => setCommentDraft(e.target.value)}
                                    placeholder="輸入留言內容"
                                />
                            </label>
                        </div>
                        <div className="modal-footer" data-ui="modal-footer">
                            <button
                                className="ui-btn ui-btn-ghost"
                                onClick={() => {
                                    setEditingComment(null);
                                    setCommentDraft("");
                                }}
                            >
                                取消
                            </button>
                            <button className="ui-btn ui-btn-action" disabled={!commentDraft.trim()} onClick={handleCommentEditSave}>儲存</button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {deleteCommentTarget && (
                <ConfirmDialog
                    title="刪除這則留言？"
                    message={(() => {
                        const descendantCount = getCommentDescendantCount(deleteCommentTarget.id);
                        return descendantCount > 0
                            ? `這則留言下還有 ${descendantCount} 則回覆，會一起刪除。`
                            : "刪除後無法恢復。";
                    })()}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={handleConfirmCommentDelete}
                    onCancel={() => setDeleteCommentTarget(null)}
                />
            )}

            {/* Timestamp + action buttons */}
            {art ? (
                <div className="feed-post-action-row moment-art-actions">
                    <button type="button" onClick={handleLike} className="feed-post-like-btn" aria-label={isLikedByUser ? "收回讚" : "按讚"} aria-pressed={isLikedByUser}>
                        <HeartLineIcon filled={isLikedByUser} className={justLiked ? "just-liked" : undefined} />
                    </button>
                    {likeNames.length > 0 && (
                        <button type="button" className="moment-art-count" aria-label={`${likeNames.length} 個讚，看是誰`} aria-expanded={showFeedback} onClick={() => setShowFeedback(open => !open)}>{likeNames.length}</button>
                    )}
                    <button type="button" onClick={handleArtComment} className="feed-post-comment-btn" aria-label={comments.length > 0 ? `${comments.length} 則留言` : "留言"} aria-expanded={comments.length > 0 ? showFeedback : undefined}>
                        <CommentLineIcon />
                        {comments.length > 0 && <span className="moment-art-count">{comments.length}</span>}
                    </button>
                    <button
                        ref={postActionsBtnRef}
                        type="button"
                        className="feed-post-more-btn"
                        aria-label="更多操作"
                        aria-expanded={showPostActions}
                        onClick={(event) => { event.stopPropagation(); setShowPostActions(prev => !prev); }}
                    >
                        <MoreDotsIcon />
                    </button>
                    {postActionMenu}
                </div>
            ) : (
            <div className="feed-post-action-row flex items-center justify-between mt-4 mb-3">
                <span className="feed-post-time ts-13 text-[var(--c-icon)]">{timeAgo}</span>
                <div className="feed-post-actions flex gap-4">
                    <button
                        onClick={handleLike}
                        className="feed-post-like-btn border-none p-0 w-[19px] h-[19px] cursor-pointer flex items-center justify-center transition-transform hover:scale-105 active:scale-95 bg-none shrink-0"
                    >
                        {isLikedByUser ? (
                            <Heart size={17} strokeWidth={1.75} fill="currentColor" className={`text-[var(--c-danger)] ${justLiked ? "just-liked" : ""}`} />
                        ) : (
                            <Heart size={17} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                        )}
                    </button>
                    <button onClick={handleToggleComment} className="feed-post-comment-btn bg-none border-none p-0 cursor-pointer flex items-center transition-transform hover:scale-105 active:scale-95">
                        <MessageCircle size={16} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                    </button>
                    <button onClick={handleDelete} className="feed-post-delete-btn bg-none border-none p-0 cursor-pointer flex items-center transition-transform hover:scale-105 active:scale-95">
                        <Trash2 size={16} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                    </button>
                </div>
            </div>
            )}

            {/* Likes + Comments section */}
            {(likeNames.length > 0 || comments.length > 0) && (!art || showFeedback) && (
                <div className="feed-feedback-section w-full flex flex-col gap-2 mb-3 mt-1">
                    {/* Likes row */}
                    {likeNames.length > 0 && (
                        <div className="feed-like-summary flex items-start gap-1 ts-15 leading-[1.55] text-[var(--c-text-title)]">
                            <span className="feed-like-summary-icon shrink-0 mt-[4px] mr-1 text-[var(--c-icon)] opacity-80">
                                <Heart size={15} strokeWidth={1.75} />
                            </span>
                            <span className="feed-like-summary-text opacity-90">
                                {likeNames.join("、")}{likeNames.length > 0 ? " 讚了" : ""}
                            </span>
                        </div>
                    )}

                    {/* Comments list */}
                    {comments.length > 0 && (
                        <div className="feed-comments flex flex-col gap-1 w-full mt-1">
                            {commentThreads.map(({ root, replies }) => {
                                const rootName = getAuthorName(root.authorType, root.authorId, root.authorName);
                                const rootAvatar = getAuthorAvatar(root.authorType, root.authorId);
                                const rootReplyName = root.replyToAuthorId
                                    ? getAuthorName(root.replyToAuthorType || "character", root.replyToAuthorId, root.replyToAuthorName)
                                    : null;

                                return (
                                    <div key={root.id} className="feed-comment feed-comment-root w-full">
                                        <div
                                            className="feed-comment-row flex items-start gap-2 cursor-pointer"
                                            onClick={(event) => handleCommentPress(root, event)}
                                        >
                                            <div
                                                className="feed-comment-avatar feed-comment-avatar-root w-[32px] h-[32px] rounded-full shrink-0 bg-[var(--c-input)] overflow-hidden flex items-center justify-center"
                                            >
                                                {rootAvatar ? (
                                                    <img src={rootAvatar} alt="" className="feed-comment-avatar-image w-full h-full object-cover" />
                                                ) : (
                                                    <MomentDefaultAvatar />
                                                )}
                                            </div>
                                            <div className="feed-comment-content min-w-0 flex-1 ts-14 leading-[1.8] break-words">
                                                <div className="feed-comment-main flex flex-col gap-[1px]">
                                                    <div className="feed-comment-author text-[var(--c-text)] opacity-70">{rootName}</div>
                                                    <div className="feed-comment-body ts-15 leading-[1.55] text-[var(--c-text-title)]">
                                                        {rootReplyName && (
                                                            <>
                                                                <span className="feed-comment-reply-prefix">回覆 </span>
                                                                <span className="feed-comment-reply-target ts-14 font-normal text-[var(--c-text)] opacity-70">{rootReplyName}</span>
                                                                <span className="feed-comment-reply-colon">：</span>
                                                            </>
                                                        )}
                                                        <MomentInlineBilingualText
                                                            text={root.content}
                                                            defaultExpanded={defaultTranslationExpanded}
                                                            textColor="var(--c-text-title)"
                                                            translationColor="var(--c-text-title)"
                                                        />
                                                    </div>
                                                </div>
                                                <div className="feed-comment-meta flex items-center gap-0 mt-[2px] ts-13 text-[var(--c-icon)] w-full">
                                                    <span className="feed-comment-time whitespace-nowrap mr-4">{formatTimeAgo(root.createdAt)}</span>
                                                    <button
                                                        type="button"
                                                        title="回覆"
                                                        aria-label="回覆留言"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleReply(root);
                                                        }}
                                                        className="feed-comment-reply-btn"
                                                    >
                                                        回覆
                                                    </button>
                                                    <div className="ml-auto flex items-center gap-1 -mr-[6px]">
                                                        <button
                                                            type="button"
                                                            title="編輯"
                                                            aria-label="編輯留言"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                openCommentEditor(root);
                                                            }}
                                                            className="feed-comment-icon-button"
                                                        >
                                                            <Pencil size={13} strokeWidth={1.75} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            title="刪除"
                                                            aria-label="刪除留言"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setDeleteCommentTarget(root);
                                                            }}
                                                            className="feed-comment-icon-button"
                                                        >
                                                            <Trash2 size={13} strokeWidth={1.75} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        {replies.length > 0 && (
                                            <div className="feed-comment-replies flex flex-col gap-1 w-full mt-1 pl-[40px]">
                                                {replies.map((reply) => {
                                                    const replyName = getAuthorName(reply.authorType, reply.authorId, reply.authorName);
                                                    const replyAvatar = getAuthorAvatar(reply.authorType, reply.authorId);
                                                    const replyTargetName = reply.replyToAuthorId
                                                        ? getAuthorName(reply.replyToAuthorType || "character", reply.replyToAuthorId, reply.replyToAuthorName)
                                                        : null;
                                                    return (
                                                        <div
                                                            key={reply.id}
                                                            className="feed-comment feed-comment-child flex items-start gap-2 cursor-pointer"
                                                            onClick={(event) => handleCommentPress(reply, event)}
                                                        >
                                                            <div
                                                                className="feed-comment-avatar feed-comment-avatar-child w-[22px] h-[22px] rounded-full shrink-0 bg-[var(--c-input)] overflow-hidden flex items-center justify-center mt-[2px]"
                                                            >
                                                                {replyAvatar ? (
                                                                    <img src={replyAvatar} alt="" className="feed-comment-avatar-image w-full h-full object-cover" />
                                                                ) : (
                                                                    <MomentDefaultAvatar />
                                                                )}
                                                            </div>
                                                            <div className="feed-comment-content min-w-0 flex-1 ts-14 leading-[1.8] break-words">
                                                                <div className="feed-comment-main flex flex-col gap-[1px]">
                                                                    <div className="feed-comment-author text-[var(--c-text)] opacity-70">{replyName}</div>
                                                                    <div className="feed-comment-body ts-15 leading-[1.55] text-[var(--c-text-title)]">
                                                                        {replyTargetName && (
                                                                            <>
                                                                                <span className="feed-comment-reply-prefix">回覆 </span>
                                                                                <span className="feed-comment-reply-target ts-14 font-normal text-[var(--c-text)] opacity-70">{replyTargetName}</span>
                                                                                <span className="feed-comment-reply-colon">：</span>
                                                                            </>
                                                                        )}
                                                                        <MomentInlineBilingualText
                                                                            text={reply.content}
                                                                            defaultExpanded={defaultTranslationExpanded}
                                                                            textColor="var(--c-text-title)"
                                                                            translationColor="var(--c-text-title)"
                                                                        />
                                                                    </div>
                                                                </div>
                                                                <div className="feed-comment-meta flex items-center gap-0 mt-[2px] ts-13 text-[var(--c-icon)] w-full">
                                                                    <span className="feed-comment-time whitespace-nowrap mr-4">{formatTimeAgo(reply.createdAt)}</span>
                                                                    <button
                                                                        type="button"
                                                                        title="回覆"
                                                                        aria-label="回覆留言"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleReply(reply);
                                                                        }}
                                                                        className="feed-comment-reply-btn"
                                                                    >
                                                                        回覆
                                                                    </button>
                                                                    <div className="ml-auto flex items-center gap-1 -mr-[6px]">
                                                                        <button
                                                                            type="button"
                                                                            title="編輯"
                                                                            aria-label="編輯留言"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                openCommentEditor(reply);
                                                                            }}
                                                                            className="feed-comment-icon-button"
                                                                        >
                                                                            <Pencil size={13} strokeWidth={1.75} />
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            title="刪除"
                                                                            aria-label="刪除留言"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setDeleteCommentTarget(reply);
                                                                            }}
                                                                            className="feed-comment-icon-button"
                                                                        >
                                                                            <Trash2 size={13} strokeWidth={1.75} />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {art && <button type="button" className="moment-art-write" onClick={handleToggleComment}>寫留言…</button>}
                </div>
            )}

        </div>
    );
}

function MomentInlineBilingualText({
    text,
    defaultExpanded,
    textColor = "var(--c-text)",
    translationColor = "var(--c-icon)",
}: {
    text: string;
    defaultExpanded: boolean;
    textColor?: string;
    translationColor?: string;
}) {
    const bilingual = splitBilingualText(text);
    const [expanded, setExpanded] = useState(defaultExpanded);

    useEffect(() => {
        setExpanded(defaultExpanded);
    }, [text, defaultExpanded]);

    if (!bilingual) {
        return <span className="feed-inline-text whitespace-pre-wrap break-words" style={{ color: textColor }}>{text}</span>;
    }

    return (
        <span className="feed-inline-bilingual whitespace-pre-wrap break-words" style={{ color: textColor }}>
            <span className="feed-inline-original whitespace-pre-wrap break-words">{bilingual.original}</span>
            {" "}
            <button
                type="button"
                className="feed-inline-translation-toggle chat-bilingual-toggle text-[var(--c-icon-active,#246bfd)] opacity-80"
                onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(v => !v);
                }}
                aria-expanded={expanded}
            >
                {expanded ? "收起中文" : "中文"}
            </button>
            {expanded && (
                <span className="feed-inline-translation whitespace-pre-wrap break-words" style={{ color: translationColor }}>
                    {" / "}
                    {bilingual.translated}
                </span>
            )}
        </span>
    );
}

// ── Time formatting helper ──

function formatTimeAgo(isoStr: string): string {
    const now = Date.now();
    const then = new Date(isoStr).getTime();
    const diff = Math.floor((now - then) / 1000);

    if (diff < 60) return "剛剛";
    if (diff < 3600) return `${Math.floor(diff / 60)} 分鐘前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小時前`;
    if (diff < 172800) return "昨天";
    if (diff < 604800) return `${Math.floor(diff / 86400)} 天前`;

    const d = new Date(isoStr);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
}
