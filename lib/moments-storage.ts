// lib/moments-storage.ts
// KV-DB persistence for Moments (朋友圈) feature.

import type { MomentPost, MomentComment, AIMomentSchedule, PendingReaction } from "./moments-types";
import { loadCharacters } from "./character-storage";
import { compareTime } from "./time-order";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { DEFAULT_MOMENTS_BILINGUAL_PROMPT } from "./bilingual-prompt-defaults";
import {
    GENERATED_NPC_TAG,
    getAutoPostDays,
    isAutoPostEnabled,
    normalizeAutoPostFields,
    pickNextPostAt,
    setAutoPostDaysPatch,
    setAutoPostEnabledPatch,
    type MomentsPostDays,
    type MomentsPostFrequency,
} from "./moments-autopost";
import { canCharacterSeeMomentPost, getVisibleMomentCommentsForCharacter } from "./character-world-storage";
import {
    initMomentsDb,
    dbPutPost,
    dbDeletePost,
    dbReplacePosts,
    dbPutComment,
    dbDeleteComment,
    dbDeleteCommentsByPost,
} from "./moments-db";

const AI_SCHEDULE_KEY = "ai_phone_moments_ai_schedule_v1";
const PENDING_REACTIONS_KEY = "ai_phone_moments_pending_reactions_v1";

registerKvMigration(AI_SCHEDULE_KEY);
registerKvMigration(PENDING_REACTIONS_KEY);

// ── In-memory cache (source of truth for sync reads; mirrored to AiPhoneMomentsDB) ──
// Posts & comments live in IndexedDB as individual rows (no more monolithic kv
// JSON blob). The caches are hydrated once at startup via hydrateMomentsStorage();
// reads before hydration return empty (services/UI start after hydration).
let _postsCache: MomentPost[] | null = null;
let _commentsCache: MomentComment[] | null = null;
let _hydrated = false;
let _hydratePromise: Promise<void> | null = null;

export function isMomentsHydrated(): boolean {
    return _hydrated;
}

export function hydrateMomentsStorage(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return Promise.resolve();
    if (_hydratePromise) return _hydratePromise;
    _hydratePromise = initMomentsDb().then(data => {
        _postsCache = data.posts;
        _commentsCache = data.comments;
        _hydrated = true;
    }).catch(err => {
        console.warn("[MomentsStorage] hydration failed, will retry on next call:", err);
        _hydratePromise = null;
    });
    return _hydratePromise;
}

// ── Helpers ──

function isBrowser(): boolean {
    return typeof window !== "undefined";
}

function generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// ── Posts CRUD ──

export function loadMomentPosts(): MomentPost[] {
    return _postsCache ?? [];
}

export function saveMomentPosts(posts: MomentPost[]): void {
    if (!isBrowser()) return;
    _postsCache = posts;
    if (!_hydrated) {
        // 還沒讀好就整批替換會把沒讀到的清掉，只新增
        posts.forEach(dbPutPost);
        return;
    }
    dbReplacePosts(posts);
}

// ── 朋友圈內容去重 ──
// 同一條 AI 回覆裡的 [朋友圈] 塊可能被多條路徑重複派發（工具多輪迴圈復讀、
// 評論/回覆/NPC 反應生成時回顯原帖、離線推送後重放等），這裡按
// "作者 + 歸一化文本 + 圖片描述" 在時間視窗內判重，兜住所有入庫來源。
// 使用者手動發帖（authorType === "user"）不做去重。
const DUPLICATE_POST_WINDOW_MS = 24 * 60 * 60 * 1000;

function normalizeMomentText(value: string | undefined): string {
    return (value ?? "").replace(/\s+/g, "");
}

export function findRecentDuplicateMomentPost(
    candidate: Pick<MomentPost, "authorType" | "authorId" | "content"> & { photoDescription?: string },
): MomentPost | null {
    if (candidate.authorType !== "character") return null;
    const content = normalizeMomentText(candidate.content);
    const photoDescription = normalizeMomentText(candidate.photoDescription);
    if (!content && !photoDescription) return null;
    const now = Date.now();
    for (const existing of loadMomentPosts()) {
        const createdAt = Date.parse(existing.createdAt);
        // 只比過去 24 小時的；手機時間調過、日期在未來的那則不擋今天發文
        if (Number.isFinite(createdAt) && (createdAt < now - DUPLICATE_POST_WINDOW_MS || createdAt > now + 60_000)) continue;
        if (existing.authorType !== "character" || existing.authorId !== candidate.authorId) continue;
        if (normalizeMomentText(existing.content) === content
            && normalizeMomentText(existing.photoDescription) === photoDescription) {
            return existing;
        }
    }
    return null;
}

/** 新增一條朋友圈；角色帖命中內容去重時丟棄並返回 null。 */
export function addMomentPost(post: Omit<MomentPost, "id" | "likes" | "createdAt">): MomentPost | null {
    const duplicate = findRecentDuplicateMomentPost(post);
    if (duplicate) {
        console.warn(`[MomentsStorage] SKIP duplicate moment post from ${post.authorId} (existing ${duplicate.id})`);
        return null;
    }
    const newPost: MomentPost = {
        ...post,
        id: generateId("moment"),
        likes: [],
        createdAt: new Date().toISOString(),
    };
    _postsCache = [newPost, ...loadMomentPosts()]; // newest first
    dbPutPost(newPost);
    return newPost;
}

export function updateMomentPost(postId: string, patch: Partial<MomentPost>): MomentPost | null {
    const posts = loadMomentPosts();
    const idx = posts.findIndex(p => p.id === postId);
    if (idx === -1) return null;

    const updated: MomentPost = { ...posts[idx], ...patch, id: posts[idx].id };
    _postsCache = [...posts];
    _postsCache[idx] = updated;
    dbPutPost(updated);
    return updated;
}

export function deleteMomentPost(postId: string): void {
    _postsCache = loadMomentPosts().filter(p => p.id !== postId);
    dbDeletePost(postId);
    // Also delete all comments for this post
    _commentsCache = loadAllMomentComments().filter(c => c.postId !== postId);
    dbDeleteCommentsByPost(postId);
}

// ── Comments CRUD ──

export function loadAllMomentComments(): MomentComment[] {
    return _commentsCache ?? [];
}

export function loadMomentComments(postId: string): MomentComment[] {
    return loadAllMomentComments()
        .filter(c => c.postId === postId)
        .sort((a, b) => compareTime(a.createdAt, b.createdAt));
}

export function addMomentComment(comment: Omit<MomentComment, "id" | "createdAt"> & { createdAt?: string }): MomentComment {
    const newComment: MomentComment = {
        ...comment,
        id: generateId("mc"),
        createdAt: comment.createdAt ?? new Date().toISOString(),
    };
    _commentsCache = [...loadAllMomentComments(), newComment];
    dbPutComment(newComment);
    return newComment;
}

export function updateMomentComment(commentId: string, patch: Partial<MomentComment>): MomentComment | null {
    const comments = loadAllMomentComments();
    const idx = comments.findIndex(c => c.id === commentId);
    if (idx === -1) return null;

    const original = comments[idx];
    const updated: MomentComment = {
        ...original,
        ...patch,
        id: original.id,
        postId: original.postId,
        createdAt: original.createdAt,
    };
    _commentsCache = [...comments];
    _commentsCache[idx] = updated;
    dbPutComment(updated);
    return updated;
}

export function deleteMomentComment(commentId: string): void {
    _commentsCache = loadAllMomentComments().filter(c => c.id !== commentId);
    dbDeleteComment(commentId);
}

export function deleteMomentCommentThread(commentId: string): string[] {
    const all = loadAllMomentComments(), postId = all.find(c => c.id === commentId)?.postId;
    // 只在同一則貼文裡找，別篇的留言不跟著刪
    const comments = all.filter(c => c.postId === postId);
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

    _commentsCache = all.filter(c => !deleteIds.has(c.id));
    deleteIds.forEach(id => dbDeleteComment(id));
    return Array.from(deleteIds);
}

// ── Likes ──

export function toggleMomentLike(
    postId: string,
    authorType: "user" | "character",
    authorId: string,
): boolean {
    const posts = loadMomentPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return false;

    const existingIdx = post.likes.findIndex(
        l => l.authorType === authorType && l.authorId === authorId
    );

    if (existingIdx >= 0) {
        post.likes.splice(existingIdx, 1);
        dbPutPost(post); // post is a live ref into the cache; persist just this row
        return false; // unliked
    } else {
        post.likes.push({
            authorType,
            authorId,
            createdAt: new Date().toISOString(),
        });
        dbPutPost(post);
        return true; // liked
    }
}

// ── Visibility Queries ──

/** Get posts visible to a specific character. */
export function getVisiblePosts(characterId: string): MomentPost[] {
    return loadMomentPosts().filter(post => canCharacterSeeMomentPost(post, characterId));
}

/** Get all posts (user sees everything). */
export function getAllPosts(): MomentPost[] {
    return loadMomentPosts();
}

/**
 * Get comments visible to a specific character for a given post.
 * A comment is visible if:
 * - The viewer is the post author, OR
 * - The viewer is the comment author, OR
 * - Both the commenter and viewer are in the post's visibility list (or one is the post author)
 */
export function getVisibleComments(postId: string, viewerCharId: string): MomentComment[] {
    const posts = loadMomentPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return [];

    return getVisibleMomentCommentsForCharacter(post, viewerCharId, loadMomentComments(postId));
}

// ── AI Schedule ──

export function loadAIMomentSchedule(): AIMomentSchedule[] {
    if (!isBrowser()) return [];
    try {
        const raw = kvGet(AI_SCHEDULE_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

export function saveAIMomentSchedule(schedules: AIMomentSchedule[]): void {
    if (!isBrowser()) return;
    kvSet(AI_SCHEDULE_KEY, JSON.stringify(schedules));
}

export function getOrCreateSchedule(characterId: string): AIMomentSchedule {
    const schedules = loadAIMomentSchedule();
    let entry = schedules.find(s => s.characterId === characterId);
    if (!entry) {
        // 第一則也照她設的天數排
        const cfg = loadMomentsConfig();
        entry = {
            characterId,
            lastPostTime: 0,
            nextPostAfter: pickNextPostAt(getAutoPostDays(cfg, characterId), 0, Date.now()),
        };
        schedules.push(entry);
        saveAIMomentSchedule(schedules);
    }
    return entry;
}

/** 真的發出去了才記發文時間 */
export function noteScheduledPostDone(characterId: string): void {
    const schedules = loadAIMomentSchedule();
    const entry = schedules.find(s => s.characterId === characterId);
    if (!entry) return;
    entry.lastPostTime = Date.now();
    saveAIMomentSchedule(schedules);
}

/** 開始發文前先把下一次往後排，失敗也不會一直重試；發文時間等成功才記 */
export function updateScheduleAfterPost(characterId: string): void {
    const schedules = loadAIMomentSchedule();
    const entry = schedules.find(s => s.characterId === characterId);
    if (entry) {
        const cfg = loadMomentsConfig();
        entry.nextPostAfter = pickNextPostAt(getAutoPostDays(cfg, characterId), Date.now(), Date.now());
        saveAIMomentSchedule(schedules);
    }
}

/**
 * 使用者剛開啟某角色的自動發帖、或改了天數時呼叫：從上次發文的時間照新範圍重排。
 * 原本排好的還落在新範圍裡就不動；照新範圍已經過期的，排在接下來幾小時內（不在開關當下立刻打模型）。
 */
export function rescheduleForAutoPostChange(characterId: string): void {
    const schedules = loadAIMomentSchedule();
    const entry = schedules.find(s => s.characterId === characterId);
    if (!entry) return; // 沒有排程時，下次輪詢的 getOrCreateSchedule 會給首發延遲
    const cfg = loadMomentsConfig();
    const now = Date.now();
    const days = getAutoPostDays(cfg, characterId);
    const since = entry.lastPostTime > 0 ? entry.lastPostTime : now;
    const DAY = 86_400_000;
    if (entry.nextPostAfter > now && entry.nextPostAfter >= since + days.min * DAY && entry.nextPostAfter <= since + days.max * DAY) return;
    entry.nextPostAfter = pickNextPostAt(days, entry.lastPostTime, now);
    saveAIMomentSchedule(schedules);
}

// ── Pending Reactions ──

export function loadPendingReactions(): PendingReaction[] {
    if (!isBrowser()) return [];
    try {
        const raw = kvGet(PENDING_REACTIONS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

export function savePendingReactions(tasks: PendingReaction[]): void {
    if (!isBrowser()) return;
    kvSet(PENDING_REACTIONS_KEY, JSON.stringify(tasks));
}

export function addPendingReaction(task: Omit<PendingReaction, "id">): void {
    const tasks = loadPendingReactions();
    tasks.push({ ...task, id: generateId("pr") });
    savePendingReactions(tasks);
}

/** 他自己按的讚：已經按過就不動，不會按第二次變成收回 */
export function addMomentLike(postId: string, characterId: string): boolean {
    const post = loadMomentPosts().find(p => p.id === postId);
    if (!post || post.likes.some(like => like.authorType === "character" && like.authorId === characterId)) return false;
    return toggleMomentLike(postId, "character", characterId);
}

export function removePendingReaction(taskId: string): void {
    const tasks = loadPendingReactions().filter(t => t.id !== taskId);
    savePendingReactions(tasks);
}

// ── Moments Interaction Config ──────────

const MOMENTS_CONFIG_KEY = "ai_phone_moments_config_v1";
registerKvMigration(MOMENTS_CONFIG_KEY);

export type MomentsInteractionConfig = {
    postIntervalMinHours: number;   // 發帖間隔最小（小時）
    postIntervalMaxHours: number;   // 發帖間隔最大（小時）
    firstCommentDelaySec: number;   // 首條評論延遲（秒）
    commentGapSec: number;          // 後續評論間隔（秒）
    npcReactionDelayMin: number;    // NPC互動延遲（分鐘）
    replyDelaySec: number;          // 回覆評論延遲（秒）
    commentProb: number;            // 評論機率 0-1
    likeProb: number;               // 點贊機率 0-1
    bilingualTranslationEnabled: boolean;   // 朋友圈外語正文自動附簡中譯文
    collapseBilingualTranslation: boolean;  // 預設摺疊中文譯文
    bilingualTranslationPrompt: string;
    // 禁止自動發帖的角色（只關排程發帖；評論/點贊/手動立即發帖不受影響）
    autoPostDisabledCharacterIds: string[];
    // 自動發帖預設關閉，只有勾選的角色會排程發帖。
    // autoPostDefaultOn 只在舊設定遷移時為 true（保留「沒停用的都自動發」），規則見 moments-autopost.ts
    autoPostDefaultOn: boolean;
    autoPostEnabledCharacterIds: string[];
    autoPostFrequency: Record<string, MomentsPostFrequency>;
    autoPostDays?: Record<string, MomentsPostDays>;
};

/** 改幾位角色的發文天數並重排；範圍不合就不存、回 false。朋友圈設定和「主動功能」頁共用 */
export function saveAutoPostDays(characterIds: readonly string[], days: MomentsPostDays): boolean {
    const config = loadMomentsConfig();
    const patch = setAutoPostDaysPatch(config, characterIds, days);
    if (!patch) return false;
    saveMomentsConfig({ ...config, ...patch });
    for (const id of characterIds) if (isAutoPostEnabled(config, id)) rescheduleForAutoPostChange(id);
    return true;
}

export function saveAutoPostEnabled(characterId: string, enabled: boolean): void {
    const config = loadMomentsConfig();
    saveMomentsConfig({ ...config, ...setAutoPostEnabledPatch(config, characterId, enabled) });
    if (enabled) rescheduleForAutoPostChange(characterId);
}

export const DEFAULT_MOMENTS_CONFIG: MomentsInteractionConfig = {
    postIntervalMinHours: 24,
    postIntervalMaxHours: 48,
    firstCommentDelaySec: 120,
    commentGapSec: 60,
    npcReactionDelayMin: 20,
    replyDelaySec: 3,
    commentProb: 0.5,
    likeProb: 0.75,
    bilingualTranslationEnabled: true,
    collapseBilingualTranslation: true,
    bilingualTranslationPrompt: DEFAULT_MOMENTS_BILINGUAL_PROMPT,
    autoPostDisabledCharacterIds: [],
    autoPostDefaultOn: false,
    autoPostEnabledCharacterIds: [],
    autoPostFrequency: {},
    autoPostDays: {},
};

/** 舊版生成配角自動放進停用名單的角色（帶「配角」標籤），遷移判斷時不算使用者的操作。 */
function isGeneratedNpcCharacter(characterId: string): boolean {
    const c = loadCharacters().find(ch => ch.id === characterId);
    return !!c?.tags?.includes(GENERATED_NPC_TAG);
}

export function loadMomentsConfig(): MomentsInteractionConfig {
    if (typeof window === "undefined") return DEFAULT_MOMENTS_CONFIG;
    try {
        const raw = kvGet(MOMENTS_CONFIG_KEY);
        if (!raw) return DEFAULT_MOMENTS_CONFIG;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        // 讀取時遷移：舊設定沒有 autoPostDefaultOn 時依存檔推斷，不改寫存檔、不刪資料
        return normalizeAutoPostFields({ ...DEFAULT_MOMENTS_CONFIG, ...parsed } as MomentsInteractionConfig, parsed, isGeneratedNpcCharacter);
    } catch { return DEFAULT_MOMENTS_CONFIG; }
}

export function saveMomentsConfig(config: MomentsInteractionConfig): void {
    if (typeof window === "undefined") return;
    kvSet(MOMENTS_CONFIG_KEY, JSON.stringify(config));
}

// ── Moments Notification (unread comments/replies) ──────────

const MOMENTS_LAST_SEEN_KEY = "ai_phone_moments_last_seen_v1";
registerKvMigration(MOMENTS_LAST_SEEN_KEY);

export function loadMomentsLastSeen(): number {
    if (typeof window === "undefined") return Date.now();
    return Number(kvGet(MOMENTS_LAST_SEEN_KEY)) || 0;
}

export function saveMomentsLastSeen(): void {
    if (typeof window === "undefined") return;
    kvSet(MOMENTS_LAST_SEEN_KEY, String(Date.now()));
}

/** Get all comments/replies targeting the user that are newer than lastSeen. */
export type MomentsNotification = { authorName: string; authorId?: string; content: string; type: "comment" | "reply" | "like"; createdAt: string };
export function getUnreadMomentsNotifications(): MomentsNotification[] {
    const lastSeen = loadMomentsLastSeen(), now = Date.now();
    // 時間在未來或讀不出來的先不通知，不然看過也一直算新的
    const isNew = (createdAt: string) => { const ts = Date.parse(createdAt); return ts > lastSeen && ts <= now; };
    const posts = loadMomentPosts();
    const userPostIds = new Set(posts.filter(p => p.authorType === "user").map(p => p.id));
    const results: MomentsNotification[] = [];

    const chars = loadCharacters();
    const resolveAuthorName = (c: { authorType: string; authorId: string; authorName?: string }) => {
        if (c.authorName) return c.authorName;
        if (c.authorType === "character") return chars.find(ch => ch.id === c.authorId)?.name || c.authorId;
        return c.authorId;
    };

    for (const post of posts) {
        // Likes on user's posts
        if (userPostIds.has(post.id)) {
            for (const like of post.likes) {
                if (like.authorType === "user") continue;
                if (!isNew(like.createdAt)) continue;
                results.push({ authorName: resolveAuthorName(like), authorId: like.authorId, content: "", type: "like", createdAt: like.createdAt });
            }
        }

        // Comments and replies
        const comments = loadMomentComments(post.id);
        for (const c of comments) {
            if (c.authorType === "user") continue;
            if (!isNew(c.createdAt)) continue;

            const name = resolveAuthorName(c);

            // Comment on user's post
            if (userPostIds.has(post.id) && !c.replyToAuthorId) {
                results.push({ authorName: name, authorId: c.authorId, content: c.content, type: "comment", createdAt: c.createdAt });
            }
            // Reply to user's comment
            if (c.replyToAuthorType === "user") {
                results.push({ authorName: name, authorId: c.authorId, content: c.content, type: "reply", createdAt: c.createdAt });
            }
        }
    }

    return results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}
