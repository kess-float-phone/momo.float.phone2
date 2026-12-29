"use client";

// 獨家特調 · 酒材頁（線上材料）與配方頁（線上配方）：
// 雙列瀑布 / 寬卡列表 + 詳情彈層（入櫃·按讚·評論樓中樓）。官網專用，
// 未配後端（自部署）或表未建時按「還沒開張」處理，不打擾本地玩法。

import { CLOUD_NOT_SET_TEXT } from "@/lib/server-error-text";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CornerDownRight, Heart, Inbox, Loader2, Pencil, Trash2, Wine, X } from "lucide-react";
import { fetchCurrentAccount } from "@/lib/account-client";
import { MixCup } from "./mix-cup";
import {
    deleteHallComment,
    fetchHallComments,
    fetchHallMaterial,
    backfillHallThumb,
    fetchHallMaterials,
    fetchHallRecipe,
    fetchHallRecipes,
    markHallSaved,
    postHallComment,
    removeHallEntry,
    toggleHallLike,
    type MixHallComment,
    type MixHallMaterial,
    type MixHallRecipe,
    type MixHallRecipePart,
    type MixHallType,
} from "@/lib/mixology/hall-client";
import {
    clearMixPublishedByCloudId,
    findMixMaterialByPublishedId,
    findMixRecipeByPublishedId,
    getMixMaterial,
    listMixBuiltins,
    markMixMaterialSynced,
    markMixRecipeSynced,
    saveMixMaterial,
    saveMixRecipe,
} from "@/lib/mixology/storage";
import {
    MIX_KIND_LABELS,
    mixKindHasCover,
    type MixCharacterCard,
    type MixMaterial,
    type MixMaterialKind,
    type MixRecipe,
    mixCloudState,
    mixKindRunsActiveCode,
    type MixCondition,
    type MixSlotEntry,
} from "@/lib/mixology/types";
import { AuthorAvatar, MatCard, MaterialDetail, MixConfirm, MixTagList, SealedNote } from "./mixology-shared";

type HallMode = "menu" | "hall";

function statsLine(entry: { likeCount: number; saveCount: number; commentCount: number }): string {
    return `♥ ${entry.likeCount} · 入櫃 ${entry.saveCount} · 評論 ${entry.commentCount}`;
}

/**
 * 拍圖管線版本：拍法變了（比如摺疊區從攤開改為保持收起）就 +1。
 * 版本變化後，「我的釋出」會把自己名下已有封面的存量條目也重拍一輪，
 * 否則舊管線拍的封面永遠和酒櫃的即時縮樣對不上。哪些條目已按當前版本
 * 拍過記在 localStorage 裡，避免每次進「我的釋出」都重複拍。
 */
const THUMB_PIPELINE_VERSION = 4;
const THUMB_REDO_KEY = "mix-thumb-redone";

function loadThumbRedone(): Set<string> {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(THUMB_REDO_KEY) ?? "") as { v?: number; ids?: unknown };
        if (parsed?.v === THUMB_PIPELINE_VERSION && Array.isArray(parsed.ids)) return new Set(parsed.ids.map(String));
    } catch { /* 沒存過或格式不對：當作全部沒按目前版本拍過 */ }
    return new Set();
}

function saveThumbRedone(ids: Set<string>): void {
    try {
        window.localStorage.setItem(THUMB_REDO_KEY, JSON.stringify({ v: THUMB_PIPELINE_VERSION, ids: [...ids].slice(-500) }));
    } catch { /* 私隱模式等存不進就算了：重拍是冪等的，大不了下次再拍一遍 */ }
}


// ── 評論區（樓中樓） ──
// 酒材/配方詳情用，也匯出給酒櫃詳情用（本地材料帶 publishedId / 匯入件時能看同一條評論流）

export function CommentThread({
    type,
    targetId,
    myId,
    onToast,
    onCountChange,
    requestConfirm,
}: {
    type: MixHallType;
    targetId: string;
    myId: string;
    onToast: (message: string) => void;
    onCountChange: (delta: number) => void;
    requestConfirm: (payload: { title: string; body?: ReactNode; confirmText: string; tone?: "danger"; run: () => void }) => void;
}) {
    const [comments, setComments] = useState<MixHallComment[]>([]);
    const [loading, setLoading] = useState(true);
    const [input, setInput] = useState("");
    const [replyTo, setReplyTo] = useState<MixHallComment | null>(null);
    const [busy, setBusy] = useState(false);
    const [deletingIds, setDeletingIds] = useState<string[]>([]);
    const [loadError, setLoadError] = useState(false);
    const [retry, setRetry] = useState(0);
    const shownTargetRef = useRef(`${type}:${targetId}`);

    useEffect(() => {
        let cancelled = false;
        // 同一個元件換了一篇：上一篇的留言、草稿、回覆對象都不能帶過去
        const target = `${type}:${targetId}`;
        if (shownTargetRef.current !== target) {
            shownTargetRef.current = target;
            setComments([]);
            setInput("");
            setReplyTo(null);
        }
        setLoading(true);
        setLoadError(false);
        fetchHallComments(type, targetId)
            .then((list) => {
                if (cancelled) return;
                // 清單還在路上時送出的留言，不能被較早讀到的清單沖掉
                setComments((prev) => [...list, ...prev.filter((c) => !list.some((x) => x.id === c.id))]);
            })
            .catch(() => { if (!cancelled) setLoadError(true); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [type, targetId, retry]);

    const handlePost = async () => {
        const content = input.trim();
        if (!content || busy) return;
        setBusy(true);
        try {
            const sentReplyId = replyTo?.id;
            const comment = await postHallComment(type, targetId, content, sentReplyId);
            setComments((prev) => [...prev, comment]);
            setInput("");
            // 傳送途中又點了別則的回覆：留著新選的對象
            setReplyTo((prev) => (prev && prev.id !== sentReplyId ? prev : null));
            onCountChange(1);
        } catch (error) {
            onToast(error instanceof Error ? error.message : "評論失敗");
        } finally {
            setBusy(false);
        }
    };

    const handleDelete = async (comment: MixHallComment) => {
        setDeletingIds((prev) => [...prev, comment.id]);
        try {
            const deletedIds = await deleteHallComment(comment.id);
            setComments((prev) => prev.filter((c) => !deletedIds.includes(c.id)));
            setReplyTo((prev) => (prev && deletedIds.includes(prev.id) ? null : prev));
            onCountChange(-deletedIds.length);
        } catch (error) {
            onToast(error instanceof Error ? error.message : "刪除失敗");
        } finally {
            setDeletingIds((prev) => prev.filter((id) => id !== comment.id));
        }
    };

    const onConfirmDelete = (comment: MixHallComment) => {
        const hasReplies = comments.some((c) => c.parentId === comment.id);
        requestConfirm({
            title: "刪除這則評論？",
            body: hasReplies ? <>它下面的回覆會一起刪掉。</> : undefined,
            confirmText: "刪除",
            tone: "danger",
            run: () => void handleDelete(comment),
        });
    };

    // 太舊而沒帶回來的上層留言：它的回覆改排在第一層，不能跟著消失
    const shownIds = new Set(comments.map((c) => c.id));
    const topLevel = comments.filter((c) => !c.parentId || !shownIds.has(c.parentId));
    const childrenOf = (id: string) => comments.filter((c) => c.parentId === id);
    const nameOf = (id?: string) => comments.find((c) => c.id === id)?.authorName;

    const renderComment = (comment: MixHallComment, depth: number) => {
        const deleting = deletingIds.includes(comment.id);
        return (
            <div className="mix-comment" data-depth={depth > 0 ? "1" : undefined} data-deleting={deleting ? "true" : undefined} key={comment.id}>
                <div className="mix-comment-head">
                    <span className="mix-comment-author">{comment.authorName}</span>
                    {depth > 0 && comment.parentId && nameOf(comment.parentId) ? (
                        <span className="mix-comment-replyto">回覆 {nameOf(comment.parentId)}</span>
                    ) : null}
                    <span style={{ flex: 1 }} />
                    <button type="button" className="mix-comment-op" onClick={() => setReplyTo(comment)} disabled={deleting}>回覆</button>
                    {comment.authorId === myId ? (
                        <button type="button" className="mix-comment-op" onClick={() => onConfirmDelete(comment)} disabled={deleting}>
                            {deleting ? <><Loader2 size={11} className="mix-spin" />刪除中</> : "刪除"}
                        </button>
                    ) : null}
                </div>
                <div className="mix-comment-content">{comment.content}</div>
                {childrenOf(comment.id).map((child) => renderComment(child, depth + 1))}
            </div>
        );
    };

    return (
        <div className="mix-comments">
            <div className="mix-detail-label" style={{ marginTop: 16 }}>評論{comments.length ? ` · ${comments.length}` : ""}</div>
            {loadError ? (
                <div className="mix-comment-replying">
                    評論沒有載入成功
                    <button type="button" className="mix-comment-op" onClick={() => setRetry((n) => n + 1)}>重試</button>
                </div>
            ) : null}
            {loading ? (
                <div className="mix-comment-empty mix-loading-inline"><Loader2 size={14} className="mix-spin" />評論載入中…</div>
            ) : topLevel.length === 0 ? (
                loadError ? null : <div className="mix-comment-empty">還沒有人評論，坐下聊兩句？</div>
            ) : (
                topLevel.map((comment) => renderComment(comment, 0))
            )}
            {replyTo ? (
                <div className="mix-comment-replying">
                    正在回覆 {replyTo.authorName}
                    <button type="button" className="mix-comment-op" onClick={() => setReplyTo(null)}>取消</button>
                </div>
            ) : null}
            <div className="mix-comment-inputrow">
                <input
                    className="mix-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent?.isComposing) void handlePost(); }}
                    placeholder={replyTo ? `回覆 ${replyTo.authorName}…` : "說點什麼…"}
                    disabled={busy}
                />
                <button type="button" className="mix-pill-btn" onClick={() => void handlePost()} disabled={busy || !input.trim()}>
                    {busy ? <><Loader2 size={13} className="mix-spin" />傳送中</> : "傳送"}
                </button>
            </div>
        </div>
    );
}

// ── 主元件 ──

export function MixologyHall({
    mode,
    kind = "character",
    scope = "all",
    onToast,
    onImported,
    reloadToken = 0,
    onLoadingChange,
    onEditLocal,
}: {
    mode: HallMode;
    /** 酒材頁當前 TAG：由殼層的固定 TAG 行控制（menu 模式用） */
    kind?: MixMaterialKind;
    /** 大廳（全部）/ 我的釋出：由頭部的切換膠囊控制 */
    scope?: "all" | "mine";
    onToast: (message: string) => void;
    onImported: () => void;
    /** 父層的手動重新整理令牌：數值變化即重新拉取 */
    reloadToken?: number;
    /** 拉取狀態回報給父層（驅動頭部重新整理圖示旋轉） */
    onLoadingChange?: (loading: boolean) => void;
    /** 自己釋出的作品點「編輯」：已拉回本地，請殼層跳到酒櫃並開啟這件的編輯頁 */
    onEditLocal?: (materialId: string) => void;
}) {
    const [materials, setMaterials] = useState<MixHallMaterial[]>([]);
    const [recipes, setRecipes] = useState<MixHallRecipe[]>([]);
    const [loading, setLoading] = useState(true);
    const [notReady, setNotReady] = useState<string | null>(null);
    const [detailMaterial, setDetailMaterial] = useState<MixHallMaterial | null>(null);
    const [detailRecipe, setDetailRecipe] = useState<MixHallRecipe | null>(null);
    // 官方出廠件詳情（本地直讀，不走線上）
    const [officialDetail, setOfficialDetail] = useState<MixMaterial | null>(null);
    const [busy, setBusy] = useState(false);
    const [likePending, setLikePending] = useState<string[]>([]);
    const [myId, setMyId] = useState("");
    // 彈層宿主：.mix-body 是滾動容器（position:relative），彈層若留在其內部，
    // inset:0 錨的是滾動座標系——列表滾動後彈窗會"不貼底"。portal 到應用根層。
    const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
    useEffect(() => { setOverlayHost(document.querySelector<HTMLElement>(".mixology-app")); }, []);
    const inOverlay = (node: ReactNode) => (overlayHost ? createPortal(node, overlayHost) : null);
    const [confirm, setConfirm] = useState<{
        title: string;
        body?: ReactNode;
        confirmText: string;
        tone?: "danger";
        run: () => void;
    } | null>(null);
    const mountedRef = useRef(true);
    // 已拉取列表的會話內快取（key = mode:kind:scope）：切 TAG/範圍來回逛不重複回源，
    // 點頭部重新整理（reloadToken 變化）或下架後整體作廢
    const listCacheRef = useRef(new Map<string, { materials: MixHallMaterial[]; recipes: MixHallRecipe[]; notReady: string | null }>());
    const lastReloadRef = useRef(reloadToken);
    // 最新一次 load 的序號：快速切 TAG 時幾個請求同時在飛，晚到的過期響應
    // 不許上屏（否則小票頁會被後到的文風列表蓋掉），只寫進會話快取留著切回去用
    const loadSeqRef = useRef(0);
    // 每個快取鍵最後發出的序號：同一頁讀了兩次時，先發的晚到也不能蓋掉後發的快取
    const keySeqRef = useRef(new Map<string, number>());
    const detailSeqRef = useRef(0);
    // 詳情還在讀的時候被按讚/入櫃/評論改過的欄位
    const touchedRef = useRef(new Set<string>());
    const accountRef = useRef<ReturnType<typeof fetchCurrentAccount> | null>(null);

    useEffect(() => {
        mountedRef.current = true;
        accountRef.current = fetchCurrentAccount();
        void accountRef.current
            .then((res) => { if (mountedRef.current && res.account) setMyId(res.account.id); })
            .catch(() => { /* 未登入/自己架設：匿名瀏覽態 */ });
        return () => { mountedRef.current = false; };
    }, []);

    /**
     * 給自己釋出的存量條目補封面。
     * 縮圖是後來才有的東西，之前上架的條目雲端 cover 是空的，坐在大廳裡
     * 永遠等不到——而作者本地就有整份材料，進「我的釋出」時順手拍一張補上去。
     * 拍圖管線升過版本後（THUMB_PIPELINE_VERSION），已有封面的條目也重拍一輪：
     * 舊管線拍的圖（比如攤開摺疊區那版）不重拍就永遠和酒櫃的即時縮樣對不上。
     * 只補自己的、只補拍得出圖的（小票/尾調且留了示例資料）；一個個來不併發，
     * 單個失敗跳過，全程不打擾玩家。補完就地更新列表與會話快取，不重新回源。
     */
    const backfillThumbs = useCallback(async (entries: MixHallMaterial[], cacheKey: string) => {
        const redone = loadThumbRedone();
        const pending = entries.filter((e) => (e.kind === "ticket" || e.kind === "encore") && (!e.cover || !redone.has(e.id)));
        if (!pending.length) return;
        const done = new Map<string, string>();
        let redoneChanged = false;
        for (const entry of pending) {
            const local = findMixMaterialByPublishedId(entry.id);
            // 本機改過還沒更新上架的不拍：拍出來的圖會把沒公開的內容帶上大廳
            if (!local || mixCloudState(local) !== "synced") continue;
            try {
                const cover = await backfillHallThumb(entry.id, local);
                if (cover) {
                    done.set(entry.id, cover);
                    redone.add(entry.id);
                    redoneChanged = true;
                }
            } catch {
                // 補不上就算了：條目照舊顯示圖示，下次進來再試
            }
            if (!mountedRef.current) return;
        }
        if (redoneChanged) saveThumbRedone(redone);
        if (!done.size || !mountedRef.current) return;
        const patch = (list: MixHallMaterial[]) =>
            list.map((e) => (done.has(e.id) ? { ...e, cover: done.get(e.id) as string } : e));
        setMaterials(patch);
        const cached = listCacheRef.current.get(cacheKey);
        if (cached) listCacheRef.current.set(cacheKey, { ...cached, materials: patch(cached.materials) });
    }, []);

    const load = useCallback(async () => {
        if (lastReloadRef.current !== reloadToken) {
            listCacheRef.current.clear();
            lastReloadRef.current = reloadToken;
        }
        const cacheKey = `${mode}:${kind}:${scope}`;
        const seq = ++loadSeqRef.current;
        // 這次請求回來時還是不是當前畫面：解除安裝了不算，使用者已切走/重新整理過也不算
        const fresh = () => mountedRef.current && loadSeqRef.current === seq;
        const latestForKey = () => lastReloadRef.current === reloadToken && keySeqRef.current.get(cacheKey) === seq;
        const cached = listCacheRef.current.get(cacheKey);
        if (cached) {
            setMaterials(cached.materials);
            setRecipes(cached.recipes);
            setNotReady(cached.notReady);
            setLoading(false);
            return;
        }
        keySeqRef.current.set(cacheKey, seq);
        setLoading(true);
        setNotReady(null);
        try {
            if (mode === "menu") {
                const { entries, setupRequired } = await fetchHallMaterials(kind, scope === "mine");
                const notReadyText = setupRequired ? "酒材頁的後廚還沒開張（共享表未建立）。" : null;
                // 過期響應也進會話快取（切回那個 TAG 能秒開）；頭部重新整理清過快取的話不回填舊資料
                if (latestForKey()) {
                    listCacheRef.current.set(cacheKey, { materials: entries, recipes: [], notReady: notReadyText });
                    if (scope === "mine") void backfillThumbs(entries, cacheKey);
                }
                if (!fresh()) return;
                setMaterials(entries);
                if (notReadyText) setNotReady(notReadyText);
            } else {
                const { entries, setupRequired } = await fetchHallRecipes(scope === "mine");
                const notReadyText = setupRequired ? "配方頁還沒開張（共享表未建立）。" : null;
                if (latestForKey()) {
                    listCacheRef.current.set(cacheKey, { materials: [], recipes: entries, notReady: notReadyText });
                }
                if (!fresh()) return;
                setRecipes(entries);
                if (notReadyText) setNotReady(notReadyText);
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : "暫時連不上後廚。";
            const permanent = message === CLOUD_NOT_SET_TEXT;
            const text = permanent ? "酒材頁和配方頁只在官網營業——本機部署沒有聯網後端。" : message;
            // 未配後端是會話內永久狀態：快取住，自部署環境切 TAG 不反覆空打；
            // 瞬時網路錯誤不快取，下次切換自動重試
            if (permanent && latestForKey()) {
                listCacheRef.current.set(cacheKey, { materials: [], recipes: [], notReady: text });
            }
            if (!fresh()) return;
            setNotReady(text);
        } finally {
            if (fresh()) setLoading(false);
        }
    // reloadToken 只作觸發器，值本身不參與請求
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, kind, scope, reloadToken]);

    useEffect(() => { void load(); }, [load]);

    useEffect(() => { onLoadingChange?.(loading); }, [loading, onLoadingChange]);

    const patchEntry = (type: MixHallType, id: string, patch: Record<string, unknown>) => {
        for (const field of Object.keys(patch)) touchedRef.current.add(`${type}:${id}:${field}`);
        if (type === "material") {
            setMaterials((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
            setDetailMaterial((prev) => (prev?.id === id ? { ...prev, ...patch } as MixHallMaterial : prev));
        } else {
            setRecipes((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
            setDetailRecipe((prev) => (prev?.id === id ? { ...prev, ...patch } as MixHallRecipe : prev));
        }
        // 寫穿會話快取：按讚/入櫃/評論數的變化在切 TAG 回來後不回退
        for (const cached of listCacheRef.current.values()) {
            if (type === "material") cached.materials = cached.materials.map((e) => (e.id === id ? { ...e, ...patch } as MixHallMaterial : e));
            else cached.recipes = cached.recipes.map((e) => (e.id === id ? { ...e, ...patch } as MixHallRecipe : e));
        }
    };

    /** 評論數按「目前的數字」加減：兩則增減前後腳回來時，不能都從同一個舊數字算起 */
    const bumpComments = (type: MixHallType, id: string, delta: number) => {
        touchedRef.current.add(`${type}:${id}:commentCount`);
        const bump = <T extends { id: string; commentCount: number }>(e: T): T =>
            (e.id === id ? { ...e, commentCount: Math.max(0, e.commentCount + delta) } : e);
        if (type === "material") {
            setMaterials((prev) => prev.map(bump));
            setDetailMaterial((prev) => (prev ? bump(prev) : prev));
        } else {
            setRecipes((prev) => prev.map(bump));
            setDetailRecipe((prev) => (prev ? bump(prev) : prev));
        }
        for (const cached of listCacheRef.current.values()) {
            if (type === "material") cached.materials = cached.materials.map(bump);
            else cached.recipes = cached.recipes.map(bump);
        }
    };

    /** 詳情讀回來時，保留讀取途中已經改成功的欄位（讚、入櫃、評論數） */
    const keepTouched = <T extends object>(type: MixHallType, id: string, full: T, shown: T): T => {
        const merged = { ...full } as Record<string, unknown>;
        for (const field of ["likedByMe", "likeCount", "savedByMe", "saveCount", "commentCount"]) {
            if (touchedRef.current.has(`${type}:${id}:${field}`)) merged[field] = (shown as Record<string, unknown>)[field];
        }
        return merged as T;
    };

    const handleLike = async (type: MixHallType, id: string) => {
        const key = `${type}:${id}`;
        if (likePending.includes(key)) return;
        setLikePending((prev) => [...prev, key]);
        try {
            const { liked, likeCount } = await toggleHallLike(type, id);
            patchEntry(type, id, { likedByMe: liked, likeCount });
        } catch (error) {
            onToast(error instanceof Error ? error.message : "按讚失敗");
        } finally {
            setLikePending((prev) => prev.filter((k) => k !== key));
        }
    };

    const openMaterial = async (entry: MixHallMaterial) => {
        setDetailMaterial({ ...entry, payload: undefined });
        const seq = ++detailSeqRef.current;
        touchedRef.current.clear();
        try {
            const full = await fetchHallMaterial(entry.id);
            if (seq !== detailSeqRef.current) return;
            setDetailMaterial((prev) => (prev?.id === entry.id ? keepTouched("material", entry.id, full, prev) : prev));
        } catch (error) {
            // 已經改看別篇：舊的這次失敗不能把新開的關掉
            if (seq !== detailSeqRef.current) return;
            setDetailMaterial(null);
            onToast(error instanceof Error ? error.message : "詳情載入失敗");
        }
    };

    const openRecipe = async (entry: MixHallRecipe) => {
        setDetailRecipe({ ...entry, parts: undefined });
        const seq = ++detailSeqRef.current;
        touchedRef.current.clear();
        try {
            const full = await fetchHallRecipe(entry.id);
            if (seq !== detailSeqRef.current) return;
            setDetailRecipe((prev) => (prev?.id === entry.id ? keepTouched("recipe", entry.id, full, prev) : prev));
        } catch (error) {
            // 已經改看別篇：舊的這次失敗不能把新開的關掉
            if (seq !== detailSeqRef.current) return;
            setDetailRecipe(null);
            onToast(error instanceof Error ? error.message : "詳情載入失敗");
        }
    };

    /**
     * 入櫃前一定要知道自己是誰：帳號還沒讀回來就先入櫃的話，自己的作品會被封成別人的。
     * 讀不到就回空字串，呼叫端不入櫃。
     */
    const resolveMyId = async (): Promise<string> => {
        if (myId) return myId;
        let res = await accountRef.current?.catch(() => null);
        if (!res?.account) res = await fetchCurrentAccount().catch(() => null);
        const id = res?.account?.id ?? "";
        if (id) setMyId(id);
        else onToast("還沒確認你的帳號，請稍後再試一次。");
        return id;
    };

    /**
     * 把自己釋出的材料拉回本地。
     * 關鍵在於「拉回來的是自己的作品，不是別人的複製品」：不打 imported、
     * 重新接上 publishedId，於是編輯/匯出/更新上架這套按鈕全部照常可用，
     * 改完點更新會覆蓋回同一條雲端條目，而不是另發一條。
     * 返回本地件 id，供呼叫方接著開啟編輯器。
     */
    const pullBackMaterial = (entry: MixHallMaterial): string | null => {
        const payload = entry.payload as MixMaterial | null | undefined;
        if (!payload) return null;
        // 櫃裡已經有關聯著這條雲端條目的原件：用那一件，別拉出第二份同名材料
        const linked = findMixMaterialByPublishedId(entry.id);
        if (linked) return linked.id;
        // 否則按雲端條目 id 落地。用條目 id 而不是新的本地 id，是為了讓這一步可重複：
        // 早先被當成「別人的作品」入櫃的那份（imported，id 即條目 id）會被就地修正，
        // 引用了這個 id 的配方也不會因此斷鏈。
        const { publishedId: _p, publishedAt: _a, author: _au, authorAvatar: _av, imported: _i, ...rest } = payload;
        saveMixMaterial({ ...rest, id: entry.id } as MixMaterial);
        // saveMixMaterial 會重打 updatedAt，這裡再把 publishedAt 對齊，
        // 否則剛拉回來就顯示「有未上架修改」
        markMixMaterialSynced(entry.id, entry.id);
        return entry.id;
    };

    const importMaterial = async (entry: MixHallMaterial) => {
        if (!entry.payload || busy) return;
        setBusy(true);
        try {
            const me = await resolveMyId();
            if (!me) return;
            // 自己釋出的：走拉回，不走入櫃——入櫃會把它變成別人的作品，從此不能編輯
            if (entry.authorId === me) {
                const localId = pullBackMaterial(entry);
                if (!localId) return;
                onImported();
                onToast(`「${entry.name}」已回到酒櫃，可以直接編輯。`);
                return;
            }
            const { saveCount } = await markHallSaved("material", entry.id);
            const { publishedId: _p, publishedAt: _a, ...rest } = entry.payload as MixMaterial;
            const material = { ...rest, id: entry.id, author: entry.authorName, authorAvatar: entry.authorAvatar || undefined, imported: true } as MixMaterial;
            saveMixMaterial(material);
            patchEntry("material", entry.id, { savedByMe: true, saveCount });
            onImported();
            onToast(`「${entry.name}」已入櫃。`);
        } catch (error) {
            onToast(error instanceof Error ? error.message : "入櫃失敗");
        } finally {
            setBusy(false);
        }
    };

    /** 「編輯」：先把自己的作品拉回本地，再讓殼層跳到酒櫃的編輯頁 */
    const editOwnMaterial = async (entry: MixHallMaterial) => {
        if (busy) return;
        setBusy(true);
        try {
            // 列表項沒有 payload，詳情才有；點進來的是詳情，但補一道保險
            const full = entry.payload ? entry : await fetchHallMaterial(entry.id);
            const localId = pullBackMaterial(full);
            if (!localId) { onToast("這件材料的內容沒能取回來。"); return; }
            onImported();
            setDetailMaterial(null);
            onEditLocal?.(localId);
        } catch (error) {
            onToast(error instanceof Error ? error.message : "取回失敗");
        } finally {
            setBusy(false);
        }
    };

    /** 連料入櫃：雲端件按酒材條目 id 存櫃（與酒材頁入櫃同一身份），官方件直接用本地出廠版，下架件跳過 */
    const importRecipe = async (entry: MixHallRecipe) => {
        if (!entry.parts?.length || busy) return;
        const characterPart = entry.parts.find((p) => p.kind === "character");
        if (!characterPart || characterPart.gone || (!characterPart.builtin && !characterPart.material)) {
            onToast("角色卡已從酒材頁下架，這杯配方沒法入櫃。");
            return;
        }
        setBusy(true);
        try {
            const me = await resolveMyId();
            if (!me) return;
            // 自己釋出的配方拉回來，同樣要還原成「自己的作品」，否則刪了本地就再也改不了
            const mine = entry.authorId === me;
            const unsynced = mine ? findMixRecipeByPublishedId(entry.id) : null;
            if (unsynced && mixCloudState(unsynced) === "dirty") {
                onImported();
                onToast(`本機的「${unsynced.name}」還有沒上架的修改，先保留本機版本。`);
                return;
            }
            const { saveCount } = mine ? { saveCount: entry.saveCount } : await markHallSaved("recipe", entry.id);
            const slots: Partial<Record<MixMaterialKind, MixSlotEntry[]>> = {};
            // 一格可能疊了多件，按線上順序依次落格；作者設的生效條件跟著一起帶過來
            const pushSlot = (kind: MixMaterialKind, materialId: string, when?: MixCondition) => {
                const list = slots[kind] ?? [];
                list.push(when ? { materialId, when } : { materialId });
                slots[kind] = list;
            };
            let missing = 0;
            for (const part of entry.parts) {
                if (!part || !part.kind || !MIX_KIND_LABELS[part.kind]) continue;
                if (part.builtin) {
                    // 官方出廠件人人本地都有，直接指過去
                    pushSlot(part.kind, part.id, part.when);
                    continue;
                }
                if (part.gone || !part.material || typeof part.material !== "object") {
                    missing += 1;
                    continue;
                }
                // 這一味在櫃裡已經是「我自己的作品」（本人釋出後拉回來的，或本來就是我寫的）：
                // 保留原件，不要用一份 imported 的副本蓋掉——那等於把自己的材料變成別人的
                const localSame = findMixMaterialByPublishedId(part.id) ?? getMixMaterial(part.id);
                if (localSame && !localSame.imported) {
                    pushSlot(part.kind, localSame.id, part.when);
                    continue;
                }
                const { publishedId: _p, publishedAt: _a, ...clean } = part.material;
                // 配方裡自己上架的材料：拉回成自己的作品，不打 imported
                if (part.authorId === me) {
                    const { author: _au, authorAvatar: _av, imported: _i, ...own } = clean;
                    saveMixMaterial({ ...own, id: part.id, kind: part.kind } as MixMaterial);
                    markMixMaterialSynced(part.id, part.id);
                    pushSlot(part.kind, part.id, part.when);
                    continue;
                }
                saveMixMaterial({ ...clean, id: part.id, kind: part.kind, author: part.authorName || entry.authorName, authorAvatar: part.authorAvatar || undefined, imported: true } as MixMaterial);
                pushSlot(part.kind, part.id, part.when);
                // 給這味酒材也記一次入櫃（材料作者拿到資料）；失敗不打斷整杯匯入
                void markHallSaved("material", part.id).catch(() => { /* 盡力而為 */ });
            }
            // 櫃裡已經有關聯著這條雲端條目的原件時就覆蓋它，別拉出第二杯同名配方
            const linked = mine ? findMixRecipeByPublishedId(entry.id) : null;
            const recipe: MixRecipe = {
                id: linked?.id ?? entry.id,
                name: entry.name,
                slots,
                createdAt: linked?.createdAt ?? Date.now(),
                updatedAt: Date.now(),
                ...(mine ? {} : { author: entry.authorName, authorAvatar: entry.authorAvatar || undefined, imported: true }),
            };
            saveMixRecipe(recipe);
            // 自己的配方：接回雲端關聯，改完能直接更新同一條，而不是另發一條
            if (mine) markMixRecipeSynced(recipe.id, entry.id);
            patchEntry("recipe", entry.id, mine ? {} : { savedByMe: true, saveCount });
            onImported();
            onToast(missing > 0
                ? `「${entry.name}」已${mine ? "回到吧檯" : "入櫃"}，但 ${missing} 味材料已下架，這杯會缺味。`
                : mine
                    ? `「${entry.name}」已回到吧檯，可以直接改。`
                    : `「${entry.name}」已連料入櫃，去吧檯看看。`);
        } catch (error) {
            onToast(error instanceof Error ? error.message : "匯入失敗");
        } finally {
            setBusy(false);
        }
    };

    const handleRemove = async (type: MixHallType, id: string, name: string) => {
        if (busy) return;
        setBusy(true);
        onToast("正在下架…");
        try {
            await removeHallEntry(type, id);
            if (type === "material") {
                setMaterials((prev) => prev.filter((e) => e.id !== id));
                setDetailMaterial((prev) => (prev?.id === id ? null : prev));
            } else {
                setRecipes((prev) => prev.filter((e) => e.id !== id));
                setDetailRecipe((prev) => (prev?.id === id ? null : prev));
            }
            // 同步本地記賬：清掉對應本地件的釋出關聯，「已上架」徽章立刻消失
            clearMixPublishedByCloudId(type, id);
            // 下架改變了列表內容，會話快取整體作廢
            listCacheRef.current.clear();
            onImported();
            onToast(`「${name}」已下架。`);
        } catch (error) {
            onToast(error instanceof Error ? error.message : "下架失敗");
        } finally {
            setBusy(false);
        }
    };

    const likeButton = (type: MixHallType, entry: { id: string; likedByMe?: boolean; likeCount: number }) => (
        <button
            type="button"
            className="mix-like-btn"
            data-on={entry.likedByMe ? "true" : undefined}
            data-pending={likePending.includes(`${type}:${entry.id}`) ? "true" : undefined}
            onClick={() => void handleLike(type, entry.id)}
            disabled={likePending.includes(`${type}:${entry.id}`)}
            aria-label="按讚"
        >
            <Heart size={15} fill={entry.likedByMe ? "currentColor" : "none"} />
            {entry.likeCount}
        </button>
    );

    // ── 渲染 ──

    function renderBody() {
        if (loading) {
            return (
                <div className="mix-empty" style={{ paddingTop: 60 }}>
                    <Loader2 size={28} strokeWidth={1.6} className="mix-spin" />
                    調酒師正在開燈…
                </div>
            );
        }
        // 官方出廠件：置頂在酒材頁對應 TAG 下（本地直讀，未開張/自部署也能看）
        const official = mode === "menu" && scope === "all" ? listMixBuiltins(kind) : [];
        const officialCards = official.map((m) => (
            <MatCard
                kind={m.kind}
                name={m.name}
                hook={m.hook}
                tags={m.tags}
                cover={mixKindHasCover(m.kind) ? m.cover : undefined}
                badge="官方"
                onClick={() => setOfficialDetail(m)}
                key={m.id}
            />
        ));
        if (notReady) {
            return (
                <>
                    {official.length > 0 ? (
                        <div className={mixKindHasCover(kind) ? "mix-waterfall" : "mix-mat-list"}>{officialCards}</div>
                    ) : null}
                    <div className="mix-empty" style={{ paddingTop: official.length > 0 ? 24 : 60 }}>
                        <Wine size={36} strokeWidth={1.4} />
                        {notReady}
                        <br />
                        本機的吧檯和酒櫃不受影響，先自己調一杯。
                    </div>
                </>
            );
        }
        if (mode === "menu") {
            if (materials.length === 0 && official.length === 0) {
                return (
                    <div className="mix-empty">
                        <Inbox size={32} strokeWidth={1.4} />
                        {scope === "mine" ? `你還沒發布過${MIX_KIND_LABELS[kind]}——` : `還沒有人分享${MIX_KIND_LABELS[kind]}——`}
                        <br />
                        在酒櫃裡開啟自己的材料，點「分享到酒材頁」。
                    </div>
                );
            }
            return (
                <div className={mixKindHasCover(kind) ? "mix-waterfall" : "mix-mat-list"}>
                    {officialCards}
                    {materials.map((entry) => (
                        <MatCard
                            kind={entry.kind}
                            name={entry.name}
                            hook={entry.hook}
                            tags={entry.tags}
                            // 雲端老條目可能還存著換制前上傳的封面，非角色卡一律不認
                            cover={mixKindHasCover(entry.kind) ? entry.cover : undefined}
                            author={entry.authorName}
                            stats={statsLine(entry)}
                            onClick={() => void openMaterial(entry)}
                            key={entry.id}
                        />
                    ))}
                </div>
            );
        }
        if (recipes.length === 0) {
            return (
                <div className="mix-empty" style={{ paddingTop: 60 }}>
                    <Wine size={32} strokeWidth={1.4} />
                    {scope === "mine" ? "你還沒分享過配方——" : "還沒有人分享配方——"}
                    <br />
                    在吧檯給自己的特調點「分享」。
                </div>
            );
        }
        return (
            <div style={{ paddingTop: 14 }}>
                {recipes.map((entry) => (
                    <div className="mix-recipe-card" key={entry.id} onClick={() => void openRecipe(entry)}>
                        <div className="mix-thumb"><MixCup name={entry.name} /></div>
                        <div className="mix-recipe-main">
                            <div className="mix-recipe-name">{entry.name}</div>
                            <div className="mix-recipe-parts">
                                {entry.charName || "特調"}
                                {entry.partNames.length ? ` · ${entry.partNames.join(" · ")}` : ""}
                            </div>
                            <div className="mix-mat-stats">
                                @{entry.authorName} · {statsLine(entry)} · 瀏覽 {entry.viewCount}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    return (
        <>
            {renderBody()}

            {/* 官方出廠件詳情：本地內容，無按讚/評論/入櫃——吧檯槽位裡直接可選 */}
            {officialDetail ? inOverlay(
                <div className="mix-sheet-mask" onClick={() => setOfficialDetail(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">
                                {officialDetail.name}
                                <span className="mix-mat-badge" style={{ marginLeft: 6 }}>官方</span>
                            </div>
                            <button type="button" className="mix-icon-btn" onClick={() => setOfficialDetail(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-mat-stats" style={{ marginTop: 2 }}>
                                {MIX_KIND_LABELS[officialDetail.kind]} · 官方出廠件 · 吧檯槽位裡直接可選，無需入櫃
                            </div>
                            <div style={{ marginTop: 8 }}>
                                <MixTagList tags={officialDetail.tags} />
                                <MaterialDetail material={officialDetail} />
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 材料詳情 */}
            {detailMaterial ? inOverlay(
                <div className="mix-sheet-mask" onClick={() => setDetailMaterial(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        {detailMaterial.kind === "character" && detailMaterial.cover ? (
                            <div className="mix-sheet-backdrop" style={{ backgroundImage: `url(${detailMaterial.cover})` }} />
                        ) : null}
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{detailMaterial.name}</div>
                            {likeButton("material", detailMaterial)}
                            {/* 自己釋出的：隨時能改。本地那份刪了也不要緊，點這裡會先取回來再進編輯頁 */}
                            {detailMaterial.authorId === myId ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => { void editOwnMaterial(detailMaterial); }}
                                    disabled={busy}
                                    aria-label="編輯"
                                    title="取回本機並編輯"
                                >
                                    <Pencil size={16} />
                                </button>
                            ) : null}
                            {detailMaterial.authorId === myId ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => setConfirm({
                                        title: "從酒材頁下架？",
                                        body: <>「{detailMaterial.name}」將從酒材頁撤下，別人看不到也拿不到了。<br />已經入櫃的人手裡那份不受影響。</>,
                                        confirmText: "下架",
                                        tone: "danger",
                                        run: () => void handleRemove("material", detailMaterial.id, detailMaterial.name),
                                    })}
                                    aria-label="下架"
                                >
                                    <Trash2 size={16} />
                                </button>
                            ) : null}
                            <button type="button" className="mix-icon-btn" onClick={() => setDetailMaterial(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-author-row" style={{ marginTop: 4 }}>
                                <AuthorAvatar name={detailMaterial.authorName} avatar={detailMaterial.authorAvatar} />
                                <span className="mix-author-name">@{detailMaterial.authorName}</span>
                                <span className="mix-mat-stats">{MIX_KIND_LABELS[detailMaterial.kind]} · 瀏覽 {detailMaterial.viewCount} · 評論 {detailMaterial.commentCount}</span>
                            </div>
                            {detailMaterial.payload ? (
                                <>
                                    <div style={{ marginTop: 8 }}>
                                        <MixTagList tags={detailMaterial.tags} />
                                        {detailMaterial.kind === "character"
                                            ? <SealedNote
                                                hook={detailMaterial.hook}
                                                canvas={(detailMaterial.payload as MixCharacterCard).canvas}
                                                charName={(detailMaterial.payload as MixCharacterCard).charName}
                                            />
                                            : <MaterialDetail material={detailMaterial.payload} />}
                                    </div>
                                    <button
                                        type="button"
                                        className="mix-brew-btn"
                                        onClick={() => {
                                            // 自己寫的機括不用再警告自己一遍
                                            if (!mixKindRunsActiveCode(detailMaterial.kind) || detailMaterial.authorId === myId) {
                                                void importMaterial(detailMaterial);
                                                return;
                                            }
                                            // 機括會在你的對局裡按輪執行——入櫃前得讓人知道自己在裝什麼
                                            const trusted = detailMaterial.kind === "mechanism" && (detailMaterial.payload as { trusted?: boolean }).trusted === true;
                                            setConfirm({
                                                title: trusted ? "這件機括是信任模式，會直接在頁面裡執行" : "這件機括會執行程式碼",
                                                body: trusted ? (
                                                    <>「{detailMaterial.name}」的程式碼<b>不進沙盒，直接在你的對局頁面裡執行</b>：它能畫進正文、能自己聯網，也能讀寫這臺小手機上的資料。<br />這和安裝聊天外掛是同一級別的信任。只在你信任作者時入櫃。</>
                                                ) : (
                                                    <>「{detailMaterial.name}」帶的是<b>會在你的對局裡按輪執行的程式碼</b>：它能改寫你發出去的話、改寫你看到的正文、以你的身份發言。<br />程式碼跑在沒有網路、碰不到應用本體的沙盒裡，但對話內容它看得到。<br />只在你信任作者時入櫃。</>
                                                ),
                                                confirmText: "我知道，入櫃",
                                                run: () => void importMaterial(detailMaterial),
                                            });
                                        }}
                                        disabled={busy}
                                    >
                                        {busy ? <Loader2 size={16} className="mix-spin" /> : <CornerDownRight size={16} />}
                                        {busy
                                            ? "處理中…"
                                            : detailMaterial.authorId === myId
                                                ? "取回酒櫃"
                                                : detailMaterial.savedByMe ? "再次入櫃" : "加入酒櫃"}
                                    </button>
                                </>
                            ) : (
                                <div className="mix-comment-empty mix-loading-inline"><Loader2 size={14} className="mix-spin" />細節載入中…</div>
                            )}
                            <CommentThread
                                type="material"
                                targetId={detailMaterial.id}
                                myId={myId}
                                onToast={onToast}
                                onCountChange={(delta) => bumpComments("material", detailMaterial.id, delta)}
                                requestConfirm={setConfirm}
                            />
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 配方詳情 */}
            {detailRecipe ? inOverlay(
                <div className="mix-sheet-mask" onClick={() => setDetailRecipe(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{detailRecipe.name}</div>
                            {likeButton("recipe", detailRecipe)}
                            {detailRecipe.authorId === myId ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => setConfirm({
                                        title: "從配方頁下架？",
                                        body: <>「{detailRecipe.name}」將從配方頁撤下，別人看不到也導不了了。<br />已經匯入的人手裡那份不受影響。</>,
                                        confirmText: "下架",
                                        tone: "danger",
                                        run: () => void handleRemove("recipe", detailRecipe.id, detailRecipe.name),
                                    })}
                                    aria-label="下架"
                                >
                                    <Trash2 size={16} />
                                </button>
                            ) : null}
                            <button type="button" className="mix-icon-btn" onClick={() => setDetailRecipe(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-author-row" style={{ marginTop: 4 }}>
                                <AuthorAvatar name={detailRecipe.authorName} avatar={detailRecipe.authorAvatar} />
                                <span className="mix-author-name">@{detailRecipe.authorName}</span>
                                <span className="mix-mat-stats">瀏覽 {detailRecipe.viewCount} · 評論 {detailRecipe.commentCount}</span>
                            </div>
                            {detailRecipe.intro ? <div className="mix-detail-value" style={{ marginTop: 10 }}>{detailRecipe.intro}</div> : null}
                            {detailRecipe.parts ? (() => {
                                const parts = detailRecipe.parts.filter((p): p is MixHallRecipePart => Boolean(p) && Boolean(p.kind) && Boolean(MIX_KIND_LABELS[p.kind]));
                                const goneCount = parts.filter((p) => p.gone).length;
                                const characterPart = parts.find((p) => p.kind === "character");
                                const characterOk = Boolean(characterPart && !characterPart.gone && (characterPart.builtin || characterPart.material));
                                const importable = parts.length - goneCount;
                                // 配方里夾了幾件機括：入櫃確認要單獨說清楚
                                const mechanismCount = parts.filter((p) => !p.gone && mixKindRunsActiveCode(p.kind)).length;
                                // 其中信任模式的機括不進沙盒，得單獨點名
                                const trustedNames = parts
                                    .filter((p) => !p.gone && p.kind === "mechanism" && (p.material as { trusted?: boolean } | null | undefined)?.trusted === true)
                                    .map((p) => p.name);
                                return (
                                    <>
                                        <div className="mix-detail-label" style={{ marginTop: 12 }}>這杯裡有</div>
                                        <div className="mix-detail-value">
                                            {parts
                                                .map((p) => `${MIX_KIND_LABELS[p.kind]} · ${p.name}${p.builtin ? "（官方件）" : p.gone ? "（已下架）" : p.authorName ? `（@${p.authorName}）` : ""}`)
                                                .join("\n")}
                                        </div>
                                        <button
                                            type="button"
                                            className="mix-brew-btn"
                                            onClick={() => setConfirm({
                                                title: trustedNames.length > 0 ? "這杯裡有信任模式的機括" : "連料入櫃？",
                                                body: <>
                                                    會把「{detailRecipe.name}」以及裡面的 <b>{importable} 味材料</b>一併放進你的酒櫃（官方件直接用本機出廠版），之後在吧檯就能開局。
                                                    {goneCount > 0 ? <><br />{goneCount} 味材料已從酒材頁下架，這杯會缺味。</> : null}
                                                    {trustedNames.length > 0 ? (
                                                        <><br /><br />{trustedNames.map((n) => `「${n}」`).join("、")}是<b>信任模式的機括，不進沙盒，直接在你的對局頁面裡執行</b>：它能畫進正文、能自己聯網，也能讀寫這臺小手機上的資料。這和安裝聊天外掛是同一級別的信任。</>
                                                    ) : null}
                                                    {mechanismCount > trustedNames.length ? (
                                                        <><br /><br />{trustedNames.length > 0 ? "另有" : "其中"} <b>{mechanismCount - trustedNames.length} 件是機括</b>：會在你的對局裡按輪執行程式碼，能改寫你發出去的話、你看到的正文，也能以你的身份發言。程式碼跑在沒有網路、碰不到應用本體的沙盒裡。</>
                                                    ) : null}
                                                    {mechanismCount > 0 ? <><br />只在你信任作者時入櫃。</> : null}
                                                </>,
                                                confirmText: mechanismCount > 0 ? "我知道，入櫃" : "入櫃",
                                                run: () => void importRecipe(detailRecipe),
                                            })}
                                            disabled={busy || !characterOk}
                                        >
                                            {busy ? <Loader2 size={16} className="mix-spin" /> : <CornerDownRight size={16} />}
                                            {busy ? "處理中…" : !characterOk ? "角色卡已下架，無法入櫃" : detailRecipe.savedByMe ? "再次匯入" : "連料入櫃"}
                                        </button>
                                    </>
                                );
                            })() : (
                                <div className="mix-comment-empty mix-loading-inline"><Loader2 size={14} className="mix-spin" />細節載入中…</div>
                            )}
                            <CommentThread
                                type="recipe"
                                targetId={detailRecipe.id}
                                myId={myId}
                                onToast={onToast}
                                onCountChange={(delta) => bumpComments("recipe", detailRecipe.id, delta)}
                                requestConfirm={setConfirm}
                            />
                        </div>
                    </div>
                </div>
            ) : null}

            {confirm ? inOverlay(
                <MixConfirm
                    title={confirm.title}
                    body={confirm.body}
                    confirmText={confirm.confirmText}
                    tone={confirm.tone}
                    onConfirm={() => { const run = confirm.run; setConfirm(null); run(); }}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}
        </>
    );
}
