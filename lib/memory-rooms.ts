// lib/memory-rooms.ts
// 記憶分房間：每條長期記憶住在一個房間，房間決定它淡得多快、檢索時看重什麼。
// - 近況：剛發生的日常，淡得最快；重要的才搬進「心裡」，平常的小事留著。
// - 心裡／關於你／學的事：慢慢淡。
// - 我自己、放不下、盼著：不會淡。放不下和盼著由認知消化推動狀態（見 memory-digest）。
// 房間存在 metadata.room；舊記憶沒有房間，依分類推一個（只在讀取時推，不改寫）。
// 純函式，不碰瀏覽器或儲存。

import type { MemoryEntry } from "./memory-types";
import { memoryEventTime } from "./memory-event-time";

export const MEMORY_ROOMS = [
    { id: "recent", label: "近況", hint: "最近的日常、閒聊、剛發生的小事" },
    { id: "bond", label: "心裡", hint: "我們之間的感情、親密的時刻、重要的經歷" },
    { id: "about_you", label: "關於你", hint: "對方本人的資訊、習慣、喜好、家人朋友" },
    { id: "self", label: "我自己", hint: "我對自己的認識、我的改變" },
    { id: "craft", label: "學的事", hint: "工作、學業、技能、在研究的東西" },
    { id: "unresolved", label: "放不下", hint: "還沒想通的困惑、心結、受傷的事" },
    { id: "hopes", label: "盼著", hint: "期待、想一起做的事、願望、目標" },
] as const;

export type MemoryRoom = (typeof MEMORY_ROOMS)[number]["id"];

export function isMemoryRoom(value: unknown): value is MemoryRoom {
    return MEMORY_ROOMS.some(room => room.id === value);
}

export function memoryRoomLabel(room: unknown): string {
    return MEMORY_ROOMS.find(item => item.id === room)?.label ?? "";
}

/** 每小時剩下多少（1＝不會淡）。實際淡到多少有下限，見 ROOM_DECAY_FLOOR。 */
const ROOM_DECAY_PER_HOUR: Record<MemoryRoom, number> = {
    recent: 0.9972,
    bond: 0.9995,
    about_you: 0.9995,
    craft: 0.9995,
    self: 1,
    unresolved: 1,
    hopes: 1,
};

/**
 * 淡的下限（原本重要度的幾成）：再久也不會淡成瑣事。
 * 近況留八成，讓舊的閒聊真的沉下去；心裡、關於你、學的事是搬進來的重要事，留九成。
 */
export const ROOM_DECAY_FLOOR: Record<MemoryRoom, number> = {
    recent: 0.8,
    bond: 0.9,
    about_you: 0.9,
    craft: 0.9,
    self: 1,
    unresolved: 1,
    hopes: 1,
};

/** 檢索權重（相似度、時近性、重要度），三者合計 1。 */
export const ROOM_WEIGHTS: Record<MemoryRoom, { similarity: number; recency: number; importance: number }> = {
    recent: { similarity: 0.5, recency: 0.3, importance: 0.2 },
    bond: { similarity: 0.6, recency: 0.1, importance: 0.3 },
    unresolved: { similarity: 0.7, recency: 0, importance: 0.3 },
    about_you: { similarity: 0.55, recency: 0.15, importance: 0.3 },
    self: { similarity: 0.55, recency: 0.15, importance: 0.3 },
    craft: { similarity: 0.55, recency: 0.15, importance: 0.3 },
    hopes: { similarity: 0.55, recency: 0.15, importance: 0.3 },
};

/** 舊記憶（沒有房間）依分類推的房間。 */
const CATEGORY_ROOM: Record<string, MemoryRoom> = {
    relationship: "bond",
    emotion: "bond",
    preference: "about_you",
    promise: "hopes",
    experience: "recent",
    daily: "recent",
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** 舊的「約定」記憶（沒有房間）只有這幾天內的算盼著；更久的當作已經過去的事，放在心裡。 */
export const LEGACY_PROMISE_HOPE_DAYS = 30;

/** 房間是不是讀取時推出來的（舊記憶沒存房間）。 */
export function isInferredRoom(entry: MemoryEntry): boolean {
    return !isMemoryRoom(entry.metadata?.room);
}

/**
 * 舊版整理把很久以前的「約定」記憶一律設成「一直惦記」（room: hopes、hopeState: anchor 寫進了資料）。
 * 符合這些條件的：分類是約定、不是消化產生的、沒被搬過（沒有 roomFrom）、被設成惦記時已經放了超過 30 天。
 * 只在讀取時當成「心裡」、沒有盼著的狀態（顯示、想起、淡化、整理都照這樣算），存的資料不改。
 * 只看這一版以前設的（hopeAnchoredAt 早於 LEGACY_ANCHOR_CUTOFF、沒有 anchorV）；之後新設的惦記都是真的盼著，不受影響。
 */
export const LEGACY_ANCHOR_CUTOFF = Date.parse("2026-12-23T00:00:00+08:00");
/** 新版設成惦記時寫的版本標記：有這個的一定是真的盼著 */
export const ANCHOR_VERSION = 2;

export function isMisanchoredLegacyPromise(entry: MemoryEntry): boolean {
    const meta = entry.metadata ?? {};
    if (entry.category !== "promise" || meta.origin === "digest" || meta.roomFrom || meta.anchorV !== undefined) return false;
    if (meta.room !== "hopes" || meta.hopeState !== "anchor") return false;
    const anchoredAt = Date.parse(String(meta.hopeAnchoredAt ?? ""));
    const created = Date.parse(entry.createdAt);
    return Number.isFinite(anchoredAt) && Number.isFinite(created) && anchoredAt < LEGACY_ANCHOR_CUTOFF
        && anchoredAt - created > LEGACY_PROMISE_HOPE_DAYS * DAY_MS;
}

/** 重要度夠搬進心裡嗎（不看放了多久）：4 以上都搬；3 的只有平常的小事（日常）不搬 */
const touchedByUser = (entry: MemoryEntry): boolean => ["user_manual", "user_edited"].includes(String(entry.metadata?.origin ?? "")) || entry.id.includes("_manual_") || entry.metadata?.editedByUser === true;
const belongsInBond = (entry: MemoryEntry): boolean => entry.importance >= 0.75 || (entry.importance >= 0.5 && entry.category !== "daily");

/**
 * 以前的規則把平常的小事也搬進「心裡」（被想起三天、重要度 3 放過一天）。
 * 從近況自動搬來、照現在的規則不會搬的，只在讀取時當成近況，存的資料不改。
 * 使用者改過的分不出房間是不是她選的，一律當她選的；消化寫的、事件盒和盒裡的都不動。
 */
export function isOvermovedDaily(entry: MemoryEntry): boolean {
    const meta = entry.metadata ?? {};
    return meta.room === "bond" && meta.roomFrom === "recent" && meta.roomMovedAt !== undefined && meta.origin !== "digest"
        && !belongsInBond(entry) && !touchedByUser(entry) && !inBox(entry);
}

export function roomOf(entry: MemoryEntry, now: number = Date.now()): MemoryRoom {
    const stored = entry.metadata?.room;
    if (isMemoryRoom(stored)) return stored === "hopes" && isMisanchoredLegacyPromise(entry) ? "bond" : isOvermovedDaily(entry) ? "recent" : stored;
    if (entry.metadata?.origin === "digest") return "bond";
    const room = CATEGORY_ROOM[entry.category ?? ""] ?? "recent";
    if (room === "hopes") {
        const created = Date.parse(entry.createdAt);
        if (!(Number.isFinite(created) && now - created <= LEGACY_PROMISE_HOPE_DAYS * DAY_MS)) return "bond";
    }
    return room;
}

/**
 * 房間衰減係數（0～1）：從建立或最後一次被想起（取較晚的）算起，經過幾小時就乘幾次。
 * 不會淡的房間永遠是 1；有下限（近況八成，心裡、關於你、學的事九成）。
 */
export function scoringRoom(entry: MemoryEntry, now: number): MemoryRoom {
    const room = roomOf(entry, now);
    return room === "recent" && !inBox(entry) && (isOvermovedDaily(entry) || (entry.importance >= 0.5 && now - memoryEventTime(entry) > DAY_MS)) ? "bond" : room;
}
export function roomDecay(entry: MemoryEntry, lastRecall: number | undefined, now: number): number {
    const room = scoringRoom(entry, now);
    const rate = ROOM_DECAY_PER_HOUR[room];
    if (rate >= 1) return 1;
    const created = memoryEventTime(entry);
    const from = Math.max(Number.isFinite(created) ? created : now, lastRecall ?? 0);
    const hours = Math.max(0, (now - from) / HOUR_MS);
    return Math.max(ROOM_DECAY_FLOOR[room], Math.pow(rate, hours));
}

/** 沉下去的記憶（近況放不下時最淡的那些）：不刪，只是很少被想起。 */
export function isDormant(entry: MemoryEntry): boolean {
    return entry.metadata?.dormant === true;
}

/**
 * 近況最多留這麼多條（只算近況；其他房間不設上限），超過的最淡的沉下去，不刪。
 * 事件盒和盒裡的記憶不算，也不會被沉下去。
 */
export const RECENT_ROOM_CAP = 200;

/** 事件盒本身或已經收進事件盒的記憶。 */
function inBox(entry: MemoryEntry): boolean {
    return entry.metadata?.origin === "box" || (Array.isArray(entry.metadata?.memberIds) && entry.metadata?.integratedCount !== undefined) || Boolean(entry.metadata?.boxId);
}

export type RoomMove = { id: string; from: MemoryRoom; to: MemoryRoom; reason: "important" | "matured" };

/**
 * 整理房間（短期 → 長期）：
 * - 近況裡重要度 4 以上 → 立刻搬進心裡
 * - 近況裡重要度 3 以上、放超過一天 → 搬進心裡；平常的小事（日常）留在近況
 * 另外回傳近況超過上限時要沉下去的記憶 id（依衰減後重要度由低到高）。
 */
export function planRoomConsolidation(
    entries: MemoryEntry[],
    lastRecall: (id: string) => number | undefined,
    now: number,
    cap: number = RECENT_ROOM_CAP,
): { moves: RoomMove[]; dormant: string[] } {
    const moves: RoomMove[] = [];
    const stayRecent: MemoryEntry[] = [];
    for (const entry of entries) {
        if (entry.type !== "long_term" || roomOf(entry, now) !== "recent") continue;
        const age = now - memoryEventTime(entry);
        let reason: RoomMove["reason"] | null = null;
        if (entry.importance >= 0.75) reason = "important";
        else if (belongsInBond(entry) && age > DAY_MS) reason = "matured";
        if (reason) moves.push({ id: entry.id, from: "recent", to: "bond", reason });
        else if (!isDormant(entry) && !inBox(entry)) stayRecent.push(entry);
    }
    let dormant: string[] = [];
    const limit = Math.max(1, Math.floor(cap));
    if (stayRecent.length > limit) {
        dormant = stayRecent
            .map(entry => ({ id: entry.id, created: entry.createdAt, value: entry.importance * roomDecay(entry, lastRecall(entry.id), now) }))
            // 一樣淡時，舊的先沉
            .sort((a, b) => a.value - b.value || a.created.localeCompare(b.created))
            .slice(0, stayRecent.length - limit)
            .map(item => item.id);
    }
    return { moves, dormant };
}

/** 套用搬房間：記下從哪搬來、什麼時候搬的（內容不動）。 */
export function applyRoomMove(entry: MemoryEntry, to: MemoryRoom, now: number): MemoryEntry {
    const from = roomOf(entry);
    return {
        ...entry,
        metadata: { ...(entry.metadata ?? {}), room: to, roomFrom: from, roomMovedAt: new Date(now).toISOString() },
    };
}

// ── 心情 ───────────────────────────────────────────────

export const MEMORY_MOODS = ["happy", "tender", "calm", "excited", "sad", "angry", "anxious", "hurt", "lonely", "guilty", "confused", "nostalgic"] as const;
export type MemoryMood = (typeof MEMORY_MOODS)[number];

export function isMemoryMood(value: unknown): value is MemoryMood {
    return MEMORY_MOODS.some(mood => mood === value);
}

const POSITIVE_MOODS: ReadonlySet<string> = new Set(["happy", "tender", "calm", "excited", "nostalgic"]);

export function moodOf(entry: MemoryEntry): MemoryMood | undefined {
    const mood = entry.metadata?.mood;
    return isMemoryMood(mood) ? mood : undefined;
}

/** 心情的正負。 */
export function moodValence(mood: MemoryMood | undefined): "positive" | "negative" | undefined {
    if (!mood) return undefined;
    return POSITIVE_MOODS.has(mood) ? "positive" : "negative";
}

// ── 情緒座標（情緒啟動用） ─────────────────────────────────

/** 情緒放在一個平面上：v＝愉快程度（-1～1），a＝激動程度（-1 平靜～1 激動）。 */
export type EmotionPoint = { v: number; a: number; /** 只有愉快程度可比（心情基調） */ valenceOnly?: boolean };

const MOOD_POINT: Record<MemoryMood, EmotionPoint> = {
    happy: { v: 0.7, a: 0.4 },
    tender: { v: 0.6, a: -0.2 },
    calm: { v: 0.4, a: -0.6 },
    excited: { v: 0.8, a: 0.8 },
    sad: { v: -0.7, a: -0.4 },
    angry: { v: -0.7, a: 0.8 },
    anxious: { v: -0.6, a: 0.6 },
    hurt: { v: -0.7, a: 0.3 },
    lonely: { v: -0.6, a: -0.3 },
    guilty: { v: -0.5, a: 0.2 },
    confused: { v: -0.2, a: 0.2 },
    nostalgic: { v: 0.2, a: -0.3 },
};

export function moodPoint(mood: MemoryMood | undefined): EmotionPoint | undefined {
    return mood ? MOOD_POINT[mood] : undefined;
}

export function emotionDistance(a: EmotionPoint, b: EmotionPoint): number {
    return Math.hypot(a.v - b.v, a.a - b.a);
}

/** 情緒啟動：距離 0 時 ×1.3，越遠加越少，距離到 0.5 就不加。 */
export const PRIMING_MAX_BOOST = 1.3;
export const PRIMING_RADIUS = 0.5;

/**
 * 記憶的心情跟角色現在的情緒越接近，分數乘越多（線性）；沒心情或角色情緒在正中間就不加。
 * 情緒只有愉快程度（心情評估的基調，valenceOnly）時，只比愉快程度。
 */
export function primingMultiplier(entry: MemoryEntry, current: EmotionPoint | undefined): number {
    if (!current || (current.v === 0 && current.a === 0)) return 1;
    const point = moodPoint(moodOf(entry));
    if (!point) return 1;
    const distance = current.valenceOnly ? Math.abs(point.v - current.v) : emotionDistance(point, current);
    if (distance >= PRIMING_RADIUS) return 1;
    return 1 + (PRIMING_MAX_BOOST - 1) * (1 - distance / PRIMING_RADIUS);
}

/** 心情評估的基調（-3～3）換成情緒座標：只有愉快程度（±3 對到 ±0.75，跟記憶心情同一個範圍），只比愉快程度。 */
export function baselinePoint(baseline: number): EmotionPoint {
    return { v: Math.max(-0.75, Math.min(0.75, baseline * 0.25)), a: 0, valenceOnly: true };
}

/** 沒開心情評估時的基本情緒：最近 3 天記下的事（最多 6 條，越新越重）的心情平均。 */
export const RECENT_EMOTION_DAYS = 3;
const RECENT_EMOTION_MAX = 6;

export function recentEmotion(entries: MemoryEntry[], now: number): EmotionPoint | undefined {
    const since = now - RECENT_EMOTION_DAYS * DAY_MS;
    const recent = entries
        .filter(entry => entry.type === "long_term" && moodOf(entry) && Date.parse(entry.createdAt) >= since && Date.parse(entry.createdAt) <= now)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, RECENT_EMOTION_MAX);
    if (recent.length === 0) return undefined;
    let v = 0, a = 0, total = 0;
    recent.forEach((entry, i) => {
        const point = moodPoint(moodOf(entry))!;
        const weight = 1 / (i + 1);
        v += point.v * weight;
        a += point.a * weight;
        total += weight;
    });
    return { v: v / total, a: a / total };
}

// ── 反芻傾向 ───────────────────────────────────────────────

/** 沒推斷、也沒手動設定時的反芻傾向。 */
export const DEFAULT_RUMINATION_TENDENCY = 0.3;

/** 反芻機率＝傾向 × 0.2（傾向 0.3 時約 6%）。 */
export function ruminationChance(tendency: number | undefined): number {
    const value = typeof tendency === "number" && Number.isFinite(tendency) ? tendency : DEFAULT_RUMINATION_TENDENCY;
    return Math.max(0, Math.min(1, value)) * 0.2;
}

// ── 放不下／盼著的狀態 ───────────────────────────────────

export type UnresolvedState = "open" | "resolved" | "faded";
export type HopeState = "active" | "anchor" | "fulfilled" | "disappointed";

export function unresolvedStateOf(entry: MemoryEntry): UnresolvedState {
    const state = entry.metadata?.unresolvedState;
    return state === "resolved" || state === "faded" ? state : "open";
}

export function hopeStateOf(entry: MemoryEntry): HopeState {
    // 舊版誤設的惦記在讀取時沒有盼著的狀態（房間也當成心裡，見 isMisanchoredLegacyPromise）
    if (isMisanchoredLegacyPromise(entry)) return "active";
    const state = entry.metadata?.hopeState;
    return state === "anchor" || state === "fulfilled" || state === "disappointed" ? state : "active";
}

export const UNRESOLVED_STATE_LABEL: Record<UnresolvedState, string> = { open: "還放不下", resolved: "已放下", faded: "淡了" };
export const HOPE_STATE_LABEL: Record<HopeState, string> = { active: "盼著", anchor: "一直惦記", fulfilled: "實現了", disappointed: "落空了" };

/** 盼著超過 7 天還沒結果，成為心裡一直惦記的事。 */
export const HOPE_ANCHOR_DAYS = 7;

/**
 * 反芻：沒在聊相關的事時，偶爾也會想起一件還放不下的事。
 * rng() < 機率才會發生（機率見 ruminationChance）；從還放不下（不含淡了）、這次沒被選上的裡面挑重要度前三之一。
 */
export function pickRumination(
    entries: MemoryEntry[],
    pickedIds: ReadonlySet<string>,
    rng: () => number,
    chance = ruminationChance(DEFAULT_RUMINATION_TENDENCY),
): MemoryEntry | null {
    if (rng() >= chance) return null;
    const pool = entries
        .filter(entry => entry.type === "long_term" && roomOf(entry) === "unresolved"
            && unresolvedStateOf(entry) === "open" && !pickedIds.has(entry.id) && !isDormant(entry))
        .sort((a, b) => b.importance - a.importance)
        .slice(0, 3);
    if (pool.length === 0) return null;
    return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
}

// ── 便利貼 ───────────────────────────────────────────────

/** 便利貼：近期要記得的事，到期（或消化時判斷已結束）就不再置頂。 */
export function isPinned(entry: MemoryEntry, now: number): boolean {
    if (entry.metadata?.pinDone) return false;
    const until = Date.parse(String(entry.metadata?.pinnedUntil ?? ""));
    return Number.isFinite(until) && until > now;
}

export function pinnedUntilOf(entry: MemoryEntry): number | null {
    const until = Date.parse(String(entry.metadata?.pinnedUntil ?? ""));
    return Number.isFinite(until) ? until : null;
}
