"use client";

import { clipText } from "@/lib/clip-text";
import { noticeSaveError } from "@/lib/storage-health";
import { useState, useEffect, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { getAllPosts, deleteMomentPost, getUnreadMomentsNotifications, loadMomentComments, saveMomentsLastSeen, addMomentComment } from "@/lib/moments-storage";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatContacts } from "@/lib/chat-storage";
import { resolveUserIdentity, USER_IDENTITIES_UPDATED_EVENT } from "@/lib/settings-storage";
import { saveChatImageToIndexedDB, getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import type { MomentComment, MomentPost } from "@/lib/moments-types";
import { MomentPostCard } from "./moment-post-card";
import { MomentsCompose } from "./moments-compose";
import { ConfirmDialog } from "@/components/ui/modal";
import { useChatEntrance } from "./use-chat-entrance";
import { useCoverTone } from "./use-cover-tone";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { PageShell } from "@/components/ui/page-shell";
import { AlertCircle, Image as ImageIcon, PenLine, RefreshCw } from "lucide-react";
import { ComposeLineIcon } from "./chat-art-icons";
import { NameInitial } from "./name-initial";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { onUserComment, MOMENT_PHOTO_GENERATION_FAILED_EVENT, isMomentsPostGenerating, triggerRefreshPost } from "@/lib/moments-engine";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";

const COVER_ASSET_KEY = "moments_cover_asset_id";
registerKvMigration(COVER_ASSET_KEY);
registerKvMigration("moments_signature");

const MOMENTS_INITIAL_POST_COUNT = 10;
const MOMENTS_LOAD_MORE_COUNT = 10;

type MomentScrollAnchorSnapshot = {
    postId: string;
    offsetDelta: number;
};

type ActiveMomentComposer = {
    postId: string;
    replyTo?: {
        commentId: string;
        authorId: string;
        authorType: "user" | "character" | "npc";
        name: string;
    };
};

type MomentNotif = ReturnType<typeof getUnreadMomentsNotifications>[number] & { avatar?: string };

/** 新訊息清單要的頭像。只在打開清單時找一次 */
function describeNotifs(notifs: ReturnType<typeof getUnreadMomentsNotifications>): MomentNotif[] {
    const chars = new Map(loadCharacters().map(c => [c.id, c]));
    // 照誰寫的認，同名的兩位不會共用頭像
    const key = (authorId: string | undefined, createdAt: string, content: string) => `${authorId}|${createdAt}|${content}`;
    const wanted = new Set(notifs.map(n => key(n.authorId, n.createdAt, n.content)));
    const found = new Map<string, string>();
    for (const post of getAllPosts()) {
        for (const x of [...post.likes.map(l => ({ ...l, content: "" })), ...loadMomentComments(post.id)]) {
            const char = x.authorType === "character" ? chars.get(x.authorId) : undefined;
            const k = char?.avatar ? key(x.authorId, x.createdAt, x.content) : "";
            if (char?.avatar && wanted.has(k)) found.set(k, char.avatar);
        }
    }
    return notifs.map(n => ({ ...n, avatar: found.get(key(n.authorId, n.createdAt, n.content)) }));
}

type MomentsFeedProps = {
    onCloseApp: () => void;
};

/** 朋友圈一律用新版：美化包的樣式都認 <html data-float-dark~="moments">，開著時先把這個字拿掉，離開放回去（跟聊天室同一個做法） */
function muteMomentsPack(): () => void {
    const root = document.documentElement;
    let muted = false;
    const mute = () => {
        const parts = (root.getAttribute("data-float-dark") ?? "").split(/\s+/);
        if (!parts.includes("moments")) return;
        muted = true;
        root.setAttribute("data-float-dark", parts.filter(part => part && part !== "moments").join(" "));
    };
    mute();
    const observer = new MutationObserver(mute);
    observer.observe(root, { attributes: true, attributeFilter: ["data-float-dark"] });
    return () => {
        observer.disconnect();
        const now = root.getAttribute("data-float-dark");
        if (muted && now !== null && now !== "app") root.setAttribute("data-float-dark", `${now} moments`.trim());
    };
}

export function MomentsFeed({ onCloseApp }: MomentsFeedProps) {
    useLayoutEffect(muteMomentsPack, []);
    const [posts, setPosts] = useState<MomentPost[]>([]);
    const [showCompose, setShowCompose] = useState(false);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    // 後臺生圖失敗：彈一次彈窗提示，關掉即消失（同時多條失敗只提示第一條）
    const [photoFailureNotice, setPhotoFailureNotice] = useState<string | null>(null);
    const [coverUrl, setCoverUrl] = useState<string | null>(null);
    const coverInputRef = useRef<HTMLInputElement>(null);
    /** 第幾次選封面：只認最後選的那張 */
    const coverPickRef = useRef(0);
    const scrollRef = useRef<HTMLDivElement>(null);
    const enter = useChatEntrance("feeds", scrollRef);
    useCoverTone(scrollRef, coverUrl);
    const [userIdentity, setUserIdentity] = useState(() => resolveUserIdentity());
    const [signature, setSignature] = useState(() => {
        if (typeof window !== "undefined") {
            return kvGet("moments_signature") || "make every day count (●ˇ∀ˇ●)";
        }
        return "make every day count (●ˇ∀ˇ●)";
    });

    useEffect(() => {
        const syncIdentity = () => setUserIdentity(resolveUserIdentity());
        window.addEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
        return () => window.removeEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
    }, []);
    const [editingSignature, setEditingSignature] = useState(false);
    const sigInputRef = useRef<HTMLInputElement>(null);
    const handleSignatureSubmit = (val: string) => {
        const trimmed = val.trim() || "make every day count (●ˇ∀ˇ●)";
        setSignature(trimmed);
        kvSet("moments_signature", trimmed);
        setEditingSignature(false);
    };

    const [unreadNotifs, setUnreadNotifs] = useState<ReturnType<typeof getUnreadMomentsNotifications>>([]);
    const [showNotifModal, setShowNotifModal] = useState(false);
    const notifItems = useMemo(() => showNotifModal ? describeNotifs(unreadNotifs) : [], [showNotifModal, unreadNotifs]);
    const [headerScrolled, setHeaderScrolled] = useState(false);
    const [visiblePostCount, setVisiblePostCount] = useState(MOMENTS_INITIAL_POST_COUNT);
    const [activeComposer, setActiveComposer] = useState<ActiveMomentComposer | null>(null);
    const [composerText, setComposerText] = useState("");
    const composerInputRef = useRef<HTMLTextAreaElement>(null);
    const loadMoreRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const loadMoreAnchorRef = useRef<MomentScrollAnchorSnapshot | null>(null);
    const loadMoreResizeObserverRef = useRef<ResizeObserver | null>(null);
    const loadMoreAnchorTimerRef = useRef<number | null>(null);

    const getScrollElement = useCallback(() => {
        if (scrollRef.current) return scrollRef.current;
        if (typeof document === "undefined") return null;
        const el = document.querySelector<HTMLDivElement>(".moments-feed-page .page-body");
        if (el) scrollRef.current = el;
        return el;
    }, []);

    const stopLoadMoreAnchorTracking = useCallback(() => {
        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }
        loadMoreAnchorRef.current = null;
    }, []);

    useEffect(() => stopLoadMoreAnchorTracking, [stopLoadMoreAnchorTracking]);

    // 停在這一頁時冒出來的新貼文（自己發的、剛生成的）才浮現一次；重進頁面不重播
    const topPostRef = useRef<string | null | undefined>(undefined);
    const [freshPostId, setFreshPostId] = useState<string | null>(null);
    const refreshPosts = useCallback(() => {
        const contactIds = new Set(loadChatContacts().map(c => c.characterId));
        const nextPosts = getAllPosts().filter(p => p.authorType === "user" || contactIds.has(p.authorId));
        const top = nextPosts[0];
        const isNewTop = top && top.id !== topPostRef.current && Date.now() - new Date(top.createdAt).getTime() < 60_000;
        if (topPostRef.current !== undefined && isNewTop) setFreshPostId(top.id);
        topPostRef.current = top?.id ?? null;
        setPosts(nextPosts);
        setUnreadNotifs(getUnreadMomentsNotifications());
    }, []);

    const captureScrollAnchor = useCallback((): MomentScrollAnchorSnapshot | null => {
        const el = getScrollElement();
        if (!el) return null;
        const containerRect = el.getBoundingClientRect();
        const candidates = Array.from(el.querySelectorAll<HTMLElement>("[data-moment-post-id]"));
        for (const candidate of candidates) {
            const rect = candidate.getBoundingClientRect();
            if (rect.bottom <= containerRect.top) continue;
            if (rect.top >= containerRect.bottom) continue;
            const postId = candidate.dataset.momentPostId;
            if (!postId) continue;
            return {
                postId,
                offsetDelta: candidate.offsetTop - el.scrollTop,
            };
        }
        return null;
    }, [getScrollElement]);

    const restoreScrollAnchor = useCallback((anchor: MomentScrollAnchorSnapshot | null): boolean => {
        const el = getScrollElement();
        if (!el || !anchor) return false;
        const target = Array.from(el.querySelectorAll<HTMLElement>("[data-moment-post-id]"))
            .find(candidate => candidate.dataset.momentPostId === anchor.postId);
        if (!target) return false;
        el.scrollTop = target.offsetTop - anchor.offsetDelta;
        return true;
    }, [getScrollElement]);

    const watchLoadMoreAnchorImages = useCallback((anchor: MomentScrollAnchorSnapshot | null) => {
        const el = getScrollElement();
        if (!el || !anchor) {
            stopLoadMoreAnchorTracking();
            return;
        }
        const target = Array.from(el.querySelectorAll<HTMLElement>("[data-moment-post-id]"))
            .find(candidate => candidate.dataset.momentPostId === anchor.postId);
        if (!target) {
            stopLoadMoreAnchorTracking();
            return;
        }

        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }

        const targetTop = target.getBoundingClientRect().top;
        const imagesAboveAnchor = Array.from(el.querySelectorAll("img"))
            .filter(img => img.getBoundingClientRect().top < targetTop);

        if (imagesAboveAnchor.length === 0) {
            stopLoadMoreAnchorTracking();
            return;
        }

        const restoreAfterImageResize = () => {
            if (loadMoreAnchorRef.current !== anchor) return;
            restoreScrollAnchor(anchor);
            requestAnimationFrame(() => restoreScrollAnchor(anchor));
        };

        if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver(restoreAfterImageResize);
            imagesAboveAnchor.forEach(img => observer.observe(img));
            loadMoreResizeObserverRef.current = observer;
        }

        imagesAboveAnchor.forEach(img => {
            img.addEventListener("load", restoreAfterImageResize, { once: true });
            img.addEventListener("error", restoreAfterImageResize, { once: true });
            img.decode?.().then(restoreAfterImageResize).catch(() => {});
        });

        loadMoreAnchorTimerRef.current = window.setTimeout(() => {
            if (loadMoreAnchorRef.current === anchor) {
                stopLoadMoreAnchorTracking();
            }
        }, 3000);
    }, [getScrollElement, restoreScrollAnchor, stopLoadMoreAnchorTracking]);

    const visiblePosts = posts.slice(0, visiblePostCount);
    const hasMorePosts = visiblePostCount < posts.length;

    const handleLoadMorePosts = useCallback(() => {
        if (!hasMorePosts) return;
        stopLoadMoreAnchorTracking();
        const el = getScrollElement();
        if (el) {
            loadMoreAnchorRef.current = captureScrollAnchor();
            loadMoreRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        setVisiblePostCount(current => Math.min(current + MOMENTS_LOAD_MORE_COUNT, posts.length));
    }, [captureScrollAnchor, getScrollElement, hasMorePosts, posts.length, stopLoadMoreAnchorTracking]);

    const closeNotifs = () => { setShowNotifModal(false); saveMomentsLastSeen(); setUnreadNotifs([]); };

    const closeComposer = useCallback(() => {
        setActiveComposer(null);
        setComposerText("");
        composerInputRef.current?.blur();
    }, []);

    const openCommentComposer = useCallback((post: MomentPost) => {
        setComposerText("");
        setActiveComposer({ postId: post.id });
    }, []);

    const openReplyComposer = useCallback((post: MomentPost, comment: MomentComment, replyName: string) => {
        setComposerText("");
        setActiveComposer({
            postId: post.id,
            replyTo: {
                commentId: comment.id,
                authorId: comment.authorId,
                authorType: comment.authorType,
                name: replyName,
            },
        });
    }, []);

    const submitComposer = useCallback(() => {
        const text = composerText.trim();
        const target = activeComposer;
        if (!text || !target) return;
        // 寫的時候那則留言被刪了：不寫成接不上的回覆，字先留著
        if (target.replyTo && !loadMomentComments(target.postId).some(comment => comment.id === target.replyTo!.commentId)) {
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "這則留言已經刪掉了，回覆沒有送出" }));
            return;
        }

        const added = addMomentComment({
            postId: target.postId,
            authorType: "user",
            authorId: "user",
            content: text,
            replyToCommentId: target.replyTo?.commentId,
            replyToAuthorId: target.replyTo?.authorId,
            replyToAuthorType: target.replyTo?.authorType,
            // 路人沒有編號可以查名字，跟著記下來
            ...(target.replyTo?.authorType === "npc" ? { replyToAuthorName: target.replyTo.name } : {}),
        });

        closeComposer();
        refreshPosts();
        window.dispatchEvent(new CustomEvent("moments-updated"));
        onUserComment(target.postId, added.id);
    }, [activeComposer, closeComposer, composerText, refreshPosts]);

    useEffect(() => {
        if (!activeComposer) return;
        const timer = window.setTimeout(() => {
            composerInputRef.current?.focus({ preventScroll: true });
        }, 40);
        return () => window.clearTimeout(timer);
    }, [activeComposer]);

    useEffect(() => {
        if (!activeComposer) return;
        const exists = posts.some(post => post.id === activeComposer.postId);
        if (!exists) closeComposer();
    }, [activeComposer, closeComposer, posts]);

    useLayoutEffect(() => {
        const restore = loadMoreRestoreRef.current;
        if (!restore) return;
        const el = getScrollElement();
        const anchor = loadMoreAnchorRef.current;
        if (el && !restoreScrollAnchor(anchor)) {
            el.scrollTop = restore.scrollTop;
        }
        loadMoreRestoreRef.current = null;
        watchLoadMoreAnchorImages(anchor);
    }, [getScrollElement, restoreScrollAnchor, visiblePostCount, watchLoadMoreAnchorImages]);

    useEffect(() => {
        const bodyEl = getScrollElement();
        if (!bodyEl) return;
        
        const handleScroll = () => {
            setHeaderScrolled(bodyEl.scrollTop > 160);
        };
        bodyEl.addEventListener('scroll', handleScroll, { passive: true });
        return () => bodyEl.removeEventListener('scroll', handleScroll);
    }, [getScrollElement]);

    // Load posts + start background service + load cover
    useEffect(() => {
        refreshPosts();

        const handler = () => refreshPosts();
        window.addEventListener("moments-updated", handler);

        const photoFailureHandler = (event: Event) => {
            const reason = (event as CustomEvent<{ message?: string }>).detail?.message;
            setPhotoFailureNotice(prev => prev ?? (reason || "生圖設定還沒啟用，或生成失敗"));
        };
        window.addEventListener(MOMENT_PHOTO_GENERATION_FAILED_EVENT, photoFailureHandler);

        // Load saved cover image
        const savedId = kvGet(COVER_ASSET_KEY), pick = coverPickRef.current;
        if (savedId) {
            getChatImageFromIndexedDB(savedId).then(url => {
                if (url && pick === coverPickRef.current) setCoverUrl(url); // 讀的時候已經換新的就不蓋回去
            });
        }

        return () => {
            window.removeEventListener("moments-updated", handler);
            window.removeEventListener(MOMENT_PHOTO_GENERATION_FAILED_EVENT, photoFailureHandler);
        };
    }, [refreshPosts]);

    // Hide tab bar only when the full compose page is open.
    useEffect(() => {
        window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: showCompose }));
        return () => {
            window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false }));
        };
    }, [showCompose]);


    const handleDeleteConfirm = () => {
        if (confirmDeleteId) {
            deleteMomentPost(confirmDeleteId);
            setConfirmDeleteId(null);
            refreshPosts();
            window.dispatchEvent(new CustomEvent("moments-updated"));
        }
    };

    // 手動刷新：沒開自動發帖的角色只在這裡生成，每次最多一則（挑最久沒發的）
    const [refreshing, setRefreshing] = useState(false);
    useEffect(() => {
        const done = () => setRefreshing(false);
        window.addEventListener("moments-immediate-post-done", done);
        return () => window.removeEventListener("moments-immediate-post-done", done);
    }, []);
    const handleRefresh = () => {
        refreshPosts();
        if (isMomentsPostGenerating()) {
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "還在生成，請稍候" }));
            return;
        }
        const picked = triggerRefreshPost();
        if (picked.length > 0) {
            setRefreshing(true);
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "正在產生新貼文" }));
        } else {
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "暫時沒有新貼文" }));
        }
    };

    const handlePublished = () => {
        setShowCompose(false);
        refreshPosts();
        getScrollElement()?.scrollTo({ top: 0 });
        window.dispatchEvent(new CustomEvent("moments-updated"));
    };

    // 右上角選單：發文、產生新貼文、換封面，和原本封面上的個人資料、簽名
    const [showMenu, setShowMenu] = useState(false);
    const menuRef = useRef<HTMLSpanElement>(null);
    /** 剛剛點外面收選單的那一下；那一下落在封面上時不要順便跳出選照片 */
    const menuDismissedAtRef = useRef(-Infinity);
    // 選單一收，簽名的輸入框就沒了，等不到失焦：先讓它失焦把字存起來
    const closeMenu = () => { sigInputRef.current?.blur(); setShowMenu(false); };
    useEffect(() => {
        if (!showMenu) return;
        const close = (event: PointerEvent) => {
            if (menuRef.current?.contains(event.target as Node)) return;
            menuDismissedAtRef.current = event.timeStamp;
            closeMenu();
        };
        document.addEventListener("pointerdown", close);
        return () => document.removeEventListener("pointerdown", close);
    }, [showMenu]);
    const pickFromMenu = (action: () => void) => () => { closeMenu(); action(); };

    const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const pick = ++coverPickRef.current;
        const stale = () => pick !== coverPickRef.current;

        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = () => {
            const maxSize = 800;
            let w = img.width, h = img.height;
            if (w > maxSize || h > maxSize) {
                if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
                else { w = Math.round(w * maxSize / h); h = maxSize; }
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob(blob => {
                URL.revokeObjectURL(objectUrl);
                if (stale()) return;
                if (!blob) { window.dispatchEvent(new CustomEvent("global-notice", { detail: "這張圖片讀不出來，請換一張" })); return; }
                saveChatImageToIndexedDB(blob).then(assetId => {
                    if (stale()) return;
                    kvSet(COVER_ASSET_KEY, assetId);
                    getChatImageFromIndexedDB(assetId).then(url => {
                        if (url && !stale()) setCoverUrl(url);
                    });
                }).catch(err => noticeSaveError(err, "封面"));
            }, "image/jpeg", 0.8);
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "這張圖片讀不出來，請換一張" }));
        };
        img.src = objectUrl;
        // Reset so same file can be re-selected
        e.target.value = "";
    };

    const notifBanner = unreadNotifs.length > 0 && (
        <button
            className="feed-notif-banner"
            onClick={() => setShowNotifModal(true)}
        >
            {unreadNotifs.length} 則新的留言、回覆或讚
        </button>
    );

    return (
        <>
        {photoFailureNotice && (
            <GeneratedImageErrorDialog
                message={photoFailureNotice}
                className="moments-modal"
                onClose={() => setPhotoFailureNotice(null)}
            />
        )}
        <ArtBackdrop src="/art/chat/sky-moments.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="moments-sky" />
        <PageShell
            title="朋友圈"
            onBack={onCloseApp}
            rightAction={(
                <span className="chat-list-actions" ref={menuRef}>
                    <button
                        type="button"
                        className="page-back-btn"
                        aria-label="發文與更多"
                        aria-expanded={showMenu}
                        aria-busy={refreshing}
                        onClick={() => showMenu ? closeMenu() : setShowMenu(true)}
                    >
                        <ComposeLineIcon />
                    </button>
                    {showMenu && (
                        <div className="g-dropdown chat-list-menu moments-menu">
                            <div className="moments-menu-me">
                                <span className="chat-list-me-avatar">
                                    {userIdentity?.avatarUrl ? <img src={userIdentity.avatarUrl} alt="" /> : <NameInitial name={userIdentity?.name || "我"} />}
                                </span>
                                <span className="moments-menu-name">{userIdentity?.name ?? "我"}</span>
                                <span className="moments-menu-stats"><b>128</b>&nbsp;追蹤中　<b>12.4K</b>&nbsp;追蹤者　<b>8.2M</b>&nbsp;獲讚與收藏</span>
                                {editingSignature ? (
                                    <input
                                        ref={sigInputRef}
                                        defaultValue={signature}
                                        autoFocus
                                        aria-label="簽名"
                                        className="moments-menu-signature"
                                        onBlur={(e) => handleSignatureSubmit(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleSignatureSubmit((e.target as HTMLInputElement).value); }}
                                    />
                                ) : (
                                    <button type="button" className="moments-menu-signature" aria-label="編輯簽名" onClick={() => setEditingSignature(true)}>
                                        {signature || "寫一句自我介紹…"}
                                    </button>
                                )}
                            </div>
                            <button type="button" className="moments-menu-item" onClick={pickFromMenu(() => setShowCompose(true))}>
                                <PenLine size={19} strokeWidth={1.3} /><span>發朋友圈</span>
                            </button>
                            <button type="button" className="moments-menu-item" disabled={refreshing} onClick={pickFromMenu(handleRefresh)}>
                                <RefreshCw size={19} strokeWidth={1.3} className={refreshing ? "animate-spin" : undefined} /><span>{refreshing ? "正在產生新貼文…" : "重新整理"}</span>
                            </button>
                            <button type="button" className="moments-menu-item" onClick={pickFromMenu(() => coverInputRef.current?.click())}>
                                <ImageIcon size={19} strokeWidth={1.3} /><span>更換封面</span>
                            </button>
                        </div>
                    )}
                </span>
            )}
            className={`moments-feed-page moments-art ${enter} ${coverUrl ? "has-cover" : ""} ${headerScrolled ? "is-scrolled" : ""} ${activeComposer ? "has-comment-modal" : ""}`}
            bodyRef={scrollRef}
            footer={showCompose ? (
                <MomentsCompose
                    onClose={() => setShowCompose(false)}
                    onPublished={handlePublished}
                />
            ) : activeComposer ? (
                <div className="feed-comment-modal-layer" data-ui="modal">
                    <button
                        type="button"
                        className="feed-comment-modal-backdrop"
                        aria-label="關閉留言輸入"
                        onClick={() => { if (!composerText.trim()) closeComposer(); }} // 寫了字就不因為點到外面而不見
                    />
                    <div
                        className="feed-comment-modal-dialog"
                        data-ui="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-label={activeComposer.replyTo ? `回覆 ${activeComposer.replyTo.name}` : "發表留言"}
                    >
                        <div className="feed-comment-modal-title">
                            {activeComposer.replyTo ? `回覆 ${activeComposer.replyTo.name}` : "發表留言"}
                        </div>
                        <textarea
                            ref={composerInputRef}
                            value={composerText}
                            onChange={e => setComposerText(e.target.value)}
                            onKeyDown={e => {
                                if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                                    e.preventDefault();
                                    submitComposer();
                                } else if (e.key === "Escape") {
                                    closeComposer();
                                }
                            }}
                            placeholder={activeComposer.replyTo ? `回覆 ${activeComposer.replyTo.name}` : "說點什麼吧"}
                            className="feed-comment-modal-input"
                        />
                        <div className="feed-comment-modal-actions">
                            <button
                                type="button"
                                className="feed-comment-modal-cancel"
                                onClick={closeComposer}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className="feed-comment-modal-send"
                                disabled={!composerText.trim()}
                                onClick={submitComposer}
                            >
                                傳送
                            </button>
                        </div>
                    </div>
                </div>
            ) : undefined}
        >
                <div className="moments-horizon">
                    <div className="feed-cover-bg" role="button" aria-label="更換封面" onClick={event => { if (event.timeStamp - menuDismissedAtRef.current > 700) coverInputRef.current?.click(); }}>
                        {coverUrl && <img src={coverUrl} alt="" className="feed-cover-image" />}
                    </div>
                    <input ref={coverInputRef} type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
                    {notifBanner}
                </div>

                {/* Posts list */}
                {posts.length === 0 ? (
                    <div className="feed-empty-state py-10 text-center text-[var(--c-icon)] ts-14">
                        還沒有貼文，發一則吧
                        <button type="button" className="system-primary" onClick={() => setShowCompose(true)}>發布朋友圈</button>
                    </div>
                ) : (
                    <div className="moments-card">
                    {visiblePosts.map(post => (
                        <MomentPostCard
                            key={post.id}
                            post={post}
                            fresh={post.id === freshPostId}
                            modalClassName="moments-modal"
                            onUpdate={refreshPosts}
                            onRequestDelete={setConfirmDeleteId}
                            onOpenCommentComposer={openCommentComposer}
                            onOpenReplyComposer={openReplyComposer}
                        />
                    ))}
                    </div>
                )}
                {hasMorePosts && (
                    <div className="feed-load-more-row flex justify-center px-4 pt-3 pb-8">
                        <button
                            type="button"
                            className="chat-sys-msg chat-load-more-button"
                            onClick={handleLoadMorePosts}
                        >
                            <span>檢視更多貼文</span>
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="6 9 12 15 18 9" />
                            </svg>
                        </button>
                    </div>
                )}


            {/* Delete confirm dialog */}
            {confirmDeleteId && (
                <ConfirmDialog
                    title="確定刪除這則貼文嗎？"
                    message="刪除後無法復原，留言也會一起刪除。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={handleDeleteConfirm}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}

            {/* Notification detail modal */}
            {showNotifModal && (
                <div className="modal-overlay" onClick={closeNotifs}>
                    <div className="modal-dialog moments-notif" role="dialog" aria-modal="true" aria-label="新訊息" onClick={e => e.stopPropagation()} style={{ maxHeight: "60vh" }}>
                        <div className="modal-title ts-16 text-center text-[var(--c-text)] mb-3">新訊息</div>
                        {notifItems.length === 0 ? (
                            <div className="ts-14 text-[var(--c-icon)] text-center py-4">還沒有新訊息</div>
                        ) : (
                            <div role="list" className="moments-notif-list flex flex-col w-full min-w-0 min-h-0 overflow-y-auto">
                                {notifItems.map((n, i) => (
                                    <div key={i} role="listitem" className={`moments-notif-item flex ${n.content ? "items-start" : "items-center"} gap-3 w-full px-1 py-2`}>
                                        <span className="moments-notif-avatar shrink-0 w-10 h-10 rounded-full overflow-hidden">
                                            {n.avatar ? <img src={n.avatar} alt="" className="w-full h-full object-cover" /> : <NameInitial name={n.authorName} />}
                                        </span>
                                        <span className="moments-notif-copy flex flex-col gap-1 min-w-0 flex-1">
                                            <span className="flex ts-13 text-[var(--c-text)] min-w-0">
                                                <span className="moments-notif-name truncate min-w-0">{n.authorName}</span>
                                                <span className="shrink-0 whitespace-pre">{n.type === "comment" ? " 留言給你：" : n.type === "reply" ? " 回覆了你：" : " 按了你的貼文讚"}</span>
                                            </span>
                                            {n.content && <span className="ts-13 text-[var(--c-icon)] leading-relaxed [overflow-wrap:anywhere]">{clipText(n.content, 100)}{n.content.length > 100 ? "…" : ""}</span>}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <button className="ui-btn ui-btn-ghost ui-btn-bordered-ghost w-full mt-3 shrink-0" onClick={closeNotifs}>知道了</button>
                    </div>
                </div>
            )}

        </PageShell>
        </>
    );
}
