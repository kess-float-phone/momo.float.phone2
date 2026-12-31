// components/music/music-comments.tsx — Song comment page (Netease comments)
// Hot / latest sorting, floor replies, pagination, posting (requires login).
"use client";

import { firstChar } from "@/lib/first-char";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    getSongCommentPage, getFloorComments, postSongComment,
    type NeteaseComment, type NeteaseCommentResType,
} from "@/lib/music-service";

const PAGE_SIZE = 20;

type Props = {
    songId: number;
    title: string;
    artist: string;
    coverUrl?: string;
    /** 0 = song comments (default), 2 = playlist comments */
    resType?: NeteaseCommentResType;
    onClose: () => void;
};

type SortMode = "hot" | "new";

function formatLikes(value: number): string {
    if (!Number.isFinite(value) || value <= 0) return "";
    if (value >= 10000) return `${Math.round(value / 1000) / 10}萬`;
    return String(value);
}

function formatCommentTime(ts: number): string {
    if (!ts) return "";
    const date = new Date(ts);
    const now = new Date();
    const diff = now.getTime() - ts;
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return "剛剛";
    if (minutes < 60) return `${minutes}分鐘前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}小時前`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}天前`;
    const sameYear = date.getFullYear() === now.getFullYear();
    const md = `${date.getMonth() + 1}月${date.getDate()}日`;
    return sameYear ? md : `${date.getFullYear()}年${md}`;
}

export default function MusicCommentsPage({ songId, title, artist, coverUrl, resType = 0, onClose }: Props) {
    const [sort, setSort] = useState<SortMode>("hot");
    const [hotComments, setHotComments] = useState<NeteaseComment[]>([]);
    const [comments, setComments] = useState<NeteaseComment[]>([]);
    const [total, setTotal] = useState(0);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [draft, setDraft] = useState("");
    const [sending, setSending] = useState(false);
    const [toast, setToast] = useState<{ text: string; failed: boolean } | null>(null);
    const offsetRef = useRef(0);
    /** 這次送出成功、畫面先補上的那幾則 */
    const ownRef = useRef<NeteaseComment[]>([]);
    const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = useCallback((text: string, failed = false) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast({ text, failed });
        toastTimerRef.current = setTimeout(() => setToast(null), 2200);
    }, []);

    useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        offsetRef.current = 0;
        ownRef.current = [];
        getSongCommentPage(songId, 0, PAGE_SIZE, resType).then(page => {
            if (cancelled) return;
            // 還在載入時送出的：回來的這份沒有就接在前面
            const own = ownRef.current.filter(mine => !page.comments.some(c => c.content === mine.content));
            setHotComments(page.hotComments);
            setComments([...own, ...page.comments]);
            setTotal(page.total + own.length);
            setHasMore(page.hasMore);
            offsetRef.current = page.comments.length;
            setLoading(false);
        });
        return () => { cancelled = true; };
    }, [songId, resType]);

    const loadMore = useCallback(async () => {
        if (loadingMore || !hasMore) return;
        setLoadingMore(true);
        const page = await getSongCommentPage(songId, offsetRef.current, PAGE_SIZE, resType);
        if (page.failed) {
            setLoadingMore(false);
            showToast("沒載入成功，再按一次");
            return;
        }
        setComments(prev => {
            const seen = new Set(prev.map(c => c.id));
            return [...prev, ...page.comments.filter(c => !seen.has(c.id))];
        });
        offsetRef.current += page.comments.length;
        setHasMore(page.hasMore);
        setLoadingMore(false);
    }, [songId, loadingMore, hasMore, resType, showToast]);

    const handleSend = useCallback(async () => {
        const content = draft.trim();
        if (!content || sending) return;
        setSending(true);
        const result = await postSongComment(songId, content, resType);
        setSending(false);
        showToast(result.message, !result.ok);
        if (result.ok) {
            // 等的時候接著打的下一則留著
            setDraft(current => current.startsWith(draft) ? current.slice(draft.length).trimStart() : current);
            // Optimistic prepend to the latest list
            const mine: NeteaseComment = {
                id: -Date.now(),
                userName: "我",
                content,
                likedCount: 0,
                time: Date.now(),
                ipLocation: "",
                replyCount: 0,
            };
            ownRef.current = [mine, ...ownRef.current];
            setComments(prev => [mine, ...prev]);
            setTotal(prev => prev + 1);
        }
    }, [draft, sending, songId, resType, showToast]);

    const list = sort === "hot" && hotComments.length > 0 ? hotComments : comments;

    return (
        <div className="mcmt-page">
            {/* Header */}
            <div className="mcmt-nav">
                <button className="music-player-close" onClick={onClose}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                        <path d="M15 19 8 12l7-7" />
                    </svg>
                </button>
                <b>評論</b>
                {total > 0 && <span className="mcmt-total">({total.toLocaleString()})</span>}
            </div>

            {/* Song card */}
            <div className="mcmt-song">
                <div className="mcmt-song-cover">
                    {coverUrl ? <img src={coverUrl} alt="" /> : (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                    )}
                </div>
                <div className="mcmt-song-info">
                    <b>{title}</b>
                    <span>{artist}</span>
                </div>
            </div>

            {/* Sort pills */}
            <div className="mcmt-sorts">
                <button className="mcmt-sort" {...(sort === "hot" ? { "data-on": "" } : {})} onClick={() => setSort("hot")}>最熱</button>
                <button className="mcmt-sort" {...(sort === "new" ? { "data-on": "" } : {})} onClick={() => setSort("new")}>最新</button>
            </div>

            {/* Comment list */}
            <div className="mcmt-list">
                {loading ? (
                    <div className="mcmt-hint">載入評論中...</div>
                ) : list.length === 0 ? (
                    <div className="mcmt-hint">還沒有評論，來搶沙發</div>
                ) : (
                    <>
                        {list.map(c => <CommentItem key={c.id} comment={c} songId={songId} resType={resType} />)}
                        {sort === "new" && hasMore && (
                            <button className="mcmt-more" onClick={loadMore} disabled={loadingMore}>
                                {loadingMore ? "載入中..." : "載入更多評論"}
                            </button>
                        )}
                        {sort === "hot" && hotComments.length > 0 && (
                            <button className="mcmt-more" onClick={() => setSort("new")}>
                                檢視全部 {total.toLocaleString()} 則留言
                            </button>
                        )}
                    </>
                )}
            </div>

            {/* Input bar */}
            <div className="mcmt-input-bar">
                <input
                    className="mcmt-input"
                    placeholder="說點什麼…"
                    value={draft}
                    maxLength={140}
                    onChange={e => setDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void handleSend(); }}
                />
                <button className="mcmt-send" onClick={handleSend} disabled={sending || !draft.trim()}>
                    {sending ? "…" : "傳送"}
                </button>
            </div>

            {toast && <div className={`music-toast ${toast.failed ? "music-toast-err" : "music-toast-ok"} mcmt-toast`}>{toast.text}</div>}
        </div>
    );
}

function CommentItem({ comment, songId, resType = 0 }: { comment: NeteaseComment; songId: number; resType?: NeteaseCommentResType }) {
    const [replies, setReplies] = useState<NeteaseComment[] | null>(null);
    const [loadingReplies, setLoadingReplies] = useState(false);
    const [expanded, setExpanded] = useState(false);

    const toggleReplies = useCallback(async () => {
        if (expanded) { setExpanded(false); return; }
        setExpanded(true);
        if (replies === null && !loadingReplies) {
            setLoadingReplies(true);
            const list = await getFloorComments(songId, comment.id, 20, resType);
            setReplies(list);
            setLoadingReplies(false);
        }
    }, [expanded, replies, loadingReplies, songId, comment.id, resType]);

    const likeText = formatLikes(comment.likedCount);
    const meta = [formatCommentTime(comment.time), comment.ipLocation].filter(Boolean).join(" · ");

    return (
        <div className="mcmt-item">
            <div className="mcmt-ava">
                {comment.avatarUrl ? <img src={comment.avatarUrl} alt="" /> : <span>{firstChar(comment.userName)}</span>}
            </div>
            <div className="mcmt-body">
                <div className="mcmt-name">{comment.userName}</div>
                <div className="mcmt-text">{comment.content}</div>
                <div className="mcmt-foot">
                    {meta && <span className="mcmt-meta">{meta}</span>}
                    <span className="mcmt-likes" {...(comment.likedCount >= 10000 ? { "data-hot": "" } : {})}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill={comment.likedCount >= 10000 ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6">
                            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                        </svg>
                        {likeText}
                    </span>
                </div>
                {(comment.replyCount ?? 0) > 0 && (
                    <button className="mcmt-replies-toggle" onClick={toggleReplies}>
                        {expanded ? "收起回覆" : `檢視 ${comment.replyCount} 則回覆`}
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={expanded ? { transform: "rotate(180deg)" } : undefined}><path d="m6 9 6 6 6-6" /></svg>
                    </button>
                )}
                {expanded && (
                    <div className="mcmt-replies">
                        {loadingReplies ? (
                            <div className="mcmt-hint mcmt-hint-small">載入回覆...</div>
                        ) : (replies || []).length === 0 ? (
                            <div className="mcmt-hint mcmt-hint-small">還沒有回覆</div>
                        ) : (replies || []).map(r => (
                            <div key={r.id} className="mcmt-reply">
                                <b>{r.userName}：</b>{r.content}
                                <span className="mcmt-reply-meta">{[formatCommentTime(r.time), r.ipLocation].filter(Boolean).join(" · ")}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
