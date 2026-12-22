// lib/cross-app-timeline.ts — 跨 App 共同時間軸：把脆、音樂、棲所、熱點日報最近發生的事餵給短期上下文。
// 只讀既有儲存（kv 記憶體快取／棲所記憶體快取），每次回覆只做小量讀取：
// 每個來源最多 MAX_ITEMS_PER_SOURCE 筆、只看最近 WINDOW_MS，摘要一行 ≤ 80 字。
// 熱點日報：使用者點開哪則新聞就記一筆（標題＋來源，最多 20 筆），角色才知道你看了什麼新聞。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { readDwellingLayoutCache } from "./dwelling-storage";

export type CrossAppSource = "threads" | "music" | "dwelling" | "hotnews";

export type CrossAppItem = {
    id: string;
    source: CrossAppSource;
    /** 提示詞用的來源標籤：脆／音樂／棲所 */
    label: string;
    /** ISO 時間 */
    timestamp: string;
    /** 一行摘要（≤ 80 字，不含標籤與時間） */
    summary: string;
};

export const CROSS_APP_LABELS: Record<CrossAppSource, string> = {
    threads: "脆",
    music: "音樂",
    dwelling: "棲所",
    hotnews: "熱點日報",
};

const MAX_ITEMS_PER_SOURCE = 5;
const WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const SUMMARY_MAX = 80;

// 與 threads-client.ts 相同的 kv 鍵（只讀；鍵名改動時兩處同步）。
const THREADS_POSTS_KEY = "float_threads_posts_v1";
const THREADS_REPLIES_KEY = "float_threads_replies_v1";
const MUSIC_RECENT_KEY = "float_music_recent_v1";
const MUSIC_RECENT_MAX = 10;

registerKvMigration(MUSIC_RECENT_KEY);

// 一起聽紀錄：私聊（含 LINE，同一條生成鏈路）回覆時正在一起聽就記一筆，進角色時間線與長期記憶總結。
const LISTEN_TOGETHER_KEY = "float_listen_together_v1";
const LISTEN_TOGETHER_MAX = 300;
const LISTEN_TOGETHER_DEDUPE_MS = 30 * 60 * 1000;
registerKvMigration(LISTEN_TOGETHER_KEY);

export type ListenTogetherRecord = { characterId: string; title: string; artist?: string; at: string };

/** 同一角色同一首歌 30 分鐘內只記一次。讀取端見 short-term-assembler 的 loadNativeTimeline。 */
export function recordListenTogether(characterId: string, track: { title: string; artist?: string }, at = new Date().toISOString()): void {
    if (!characterId || !track.title) return;
    try {
        const list = readKvArray<ListenTogetherRecord>(LISTEN_TOGETHER_KEY);
        const ms = Date.parse(at);
        if (list.some(r => r.characterId === characterId && r.title === track.title && ms - Date.parse(r.at) < LISTEN_TOGETHER_DEDUPE_MS)) return;
        const next = [{ characterId, title: track.title, artist: track.artist || undefined, at }, ...list].slice(0, LISTEN_TOGETHER_MAX);
        kvSet(LISTEN_TOGETHER_KEY, JSON.stringify(next));
    } catch { /* 記錄失敗不影響回覆 */ }
}

export function loadListenTogetherRecords(characterId: string, afterTimestamp?: string): ListenTogetherRecord[] {
    const after = afterTimestamp ? Date.parse(afterTimestamp) : NaN;
    return readKvArray<ListenTogetherRecord>(LISTEN_TOGETHER_KEY)
        .filter(r => r && r.characterId === characterId && r.title && Number.isFinite(Date.parse(r.at)) && !(Number.isFinite(after) && Date.parse(r.at) <= after));
}

function clip(value: string, max = SUMMARY_MAX): string {
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 以 kv 原始字串為鍵的解析快取：內容沒變就不重新 JSON.parse。 */
const parseCache = new Map<string, { raw: string; value: unknown }>();
function readKvArray<T>(key: string): T[] {
    const raw = kvGet(key);
    if (!raw) return [];
    const hit = parseCache.get(key);
    if (hit && hit.raw === raw) return hit.value as T[];
    try {
        const parsed = JSON.parse(raw);
        const value = Array.isArray(parsed) ? (parsed as T[]) : [];
        parseCache.set(key, { raw, value });
        return value;
    } catch {
        return [];
    }
}

/** Threads 的 timestamp 形如 2024-01-01T00:00:00+0000，補冒號後 Safari 也能解析。 */
function parseThreadsTime(value: string | undefined): number {
    if (!value) return NaN;
    return Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

type RawPost = { id?: string; text?: string; timestamp?: string; media_type?: string };
type RawReply = { id?: string; postId?: string; characterId?: string; characterName?: string; text?: string; createdAt?: number };

function loadThreadsItems(characterId: string, userName: string, cutoffMs: number): CrossAppItem[] {
    const items: CrossAppItem[] = [];
    // 貼文最多 25 篇（API limit），回覆已有每篇上限；只取尾端再過濾。
    const posts = readKvArray<RawPost>(THREADS_POSTS_KEY).slice(0, 25);
    for (const post of posts) {
        const ms = parseThreadsTime(post?.timestamp);
        if (!post?.id || !Number.isFinite(ms) || ms < cutoffMs) continue;
        const text = typeof post.text === "string" ? post.text : "";
        items.push({
            id: `threads_post_${post.id}`,
            source: "threads",
            label: CROSS_APP_LABELS.threads,
            timestamp: new Date(ms).toISOString(),
            summary: clip(`${userName}在脆發文：「${text || "（圖片或無文字貼文）"}」`),
        });
    }
    const replies = readKvArray<RawReply>(THREADS_REPLIES_KEY);
    for (let i = replies.length - 1; i >= 0 && items.length < 60; i--) {
        const r = replies[i];
        if (!r || r.characterId !== characterId || typeof r.createdAt !== "number" || r.createdAt < cutoffMs) continue;
        items.push({
            id: `threads_reply_${r.id ?? r.createdAt}`,
            source: "threads",
            label: CROSS_APP_LABELS.threads,
            timestamp: new Date(r.createdAt).toISOString(),
            summary: clip(`你在脆回覆了${userName}的貼文：「${r.text ?? ""}」`),
        });
    }
    return items;
}

type RecentPlay = { id: string; title: string; artist?: string; at: string };

/** 在既有「開始播放」處呼叫：記下最近播放（最多 10 筆，kv 單鍵）。 */
export function recordMusicPlay(track: { id: string; title: string; artist?: string }, playedAt = new Date().toISOString()): void {
    try {
        const list = readKvArray<RecentPlay>(MUSIC_RECENT_KEY);
        if (list[0]?.id === track.id && Date.parse(list[0].at) > Date.parse(playedAt) - 60_000) return;
        const next = [{ id: track.id, title: track.title, artist: track.artist, at: playedAt }, ...list].slice(0, MUSIC_RECENT_MAX);
        kvSet(MUSIC_RECENT_KEY, JSON.stringify(next));
    } catch { /* 記錄失敗不影響播放 */ }
}

function loadMusicItems(userName: string, cutoffMs: number): CrossAppItem[] {
    return readKvArray<RecentPlay>(MUSIC_RECENT_KEY)
        .filter(p => p && p.id && p.title && Date.parse(p.at) >= cutoffMs)
        .map(p => ({
            id: `music_${p.id}_${p.at}`,
            source: "music" as const,
            label: CROSS_APP_LABELS.music,
            timestamp: new Date(p.at).toISOString(),
            summary: clip(`${userName}播放了《${p.title}》${p.artist ? `－${p.artist}` : ""}`),
        }));
}

// 熱點日報：點開的新聞（kv 單鍵，最多 20 筆；同一則 1 小時內只記一次）
const HOT_NEWS_READS_KEY = "float_hotnews_reads_v1";
const HOT_NEWS_READS_MAX = 20;
registerKvMigration(HOT_NEWS_READS_KEY);

type HotNewsRead = { link: string; title: string; sourceName?: string; at: string };

/** 在熱點日報點開新聞時呼叫。 */
export function recordHotNewsRead(item: { link: string; title: string; sourceName?: string }, readAt = new Date().toISOString()): void {
    if (!item.link || !item.title) return;
    try {
        const list = readKvArray<HotNewsRead>(HOT_NEWS_READS_KEY);
        const ms = Date.parse(readAt);
        if (list.some(r => r.link === item.link && ms - Date.parse(r.at) < 60 * 60 * 1000)) return;
        const next = [{ link: item.link, title: item.title, sourceName: item.sourceName || undefined, at: readAt }, ...list].slice(0, HOT_NEWS_READS_MAX);
        kvSet(HOT_NEWS_READS_KEY, JSON.stringify(next));
    } catch { /* 記錄失敗不影響開新聞 */ }
}

function loadHotNewsItems(userName: string, cutoffMs: number): CrossAppItem[] {
    return readKvArray<HotNewsRead>(HOT_NEWS_READS_KEY)
        .filter(r => r && r.link && r.title && Date.parse(r.at) >= cutoffMs)
        .map(r => ({
            id: `hotnews_${r.at}`,
            source: "hotnews" as const,
            label: CROSS_APP_LABELS.hotnews,
            timestamp: new Date(r.at).toISOString(),
            summary: clip(`${userName}看了新聞：「${r.title}」${r.sourceName ? `（${r.sourceName}）` : ""}`),
        }));
}

function loadDwellingItems(characterId: string, cutoffMs: number): CrossAppItem[] {
    const cached = readDwellingLayoutCache(characterId);
    if (!cached) return [];
    const ms = Date.parse(cached.updatedAt);
    if (!Number.isFinite(ms) || ms < cutoffMs) return [];
    const names = (cached.layout?.rooms ?? []).map(r => r.name).filter(Boolean).slice(0, 4).join("、");
    return [{
        id: `dwelling_${characterId}_${cached.updatedAt}`,
        source: "dwelling",
        label: CROSS_APP_LABELS.dwelling,
        timestamp: new Date(ms).toISOString(),
        summary: clip(`你的棲所有了更新${names ? `（${names}）` : ""}`),
    }];
}

/**
 * 讀取已啟用來源最近的事件。回傳依時間遞增，每個來源各自最多 MAX_ITEMS_PER_SOURCE 筆。
 */
export function loadCrossAppItems(
    characterId: string,
    options: { userName: string; enabled: Partial<Record<CrossAppSource, boolean>>; afterTimestamp?: string; nowMs?: number },
): CrossAppItem[] {
    const now = options.nowMs ?? Date.now();
    let cutoffMs = now - WINDOW_MS;
    if (options.afterTimestamp) {
        const after = Date.parse(options.afterTimestamp);
        if (Number.isFinite(after) && after > cutoffMs) cutoffMs = after;
    }
    const out: CrossAppItem[] = [];
    const push = (items: CrossAppItem[]) => {
        items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        out.push(...items.slice(0, MAX_ITEMS_PER_SOURCE));
    };
    try {
        if (options.enabled.threads) push(loadThreadsItems(characterId, options.userName, cutoffMs));
        if (options.enabled.music) push(loadMusicItems(options.userName, cutoffMs));
        if (options.enabled.dwelling) push(loadDwellingItems(characterId, cutoffMs));
        if (options.enabled.hotnews) push(loadHotNewsItems(options.userName, cutoffMs));
    } catch { /* 跨 App 事件讀取失敗不得影響回覆 */ }
    return out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
