// lib/memory-rooms.ts
// 記憶分房間：每條長期記憶住在一個房間，房間決定它淡得多快、檢索時看重什麼。
// - 近況：剛發生的日常，淡得最快；夠重要、放過一天或常被想起，就搬進「心裡」。
// - 心裡／關於你／學的事：慢慢淡。
// - 我自己、放不下、盼著：不會淡。放不下和盼著由認知消化推動狀態（見 memory-digest）。
// 房間存在 metadata.room；舊記憶沒有房間，依分類推一個（只在讀取時推，不改寫）。
// 純函式，不碰瀏覽器或儲存。

import type { MemoryEntry } from "./memory-types";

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

/** 每小時剩下多少（1＝不會淡）。近況一個月剩一成多，心裡一年剩一成多。 */
const ROOM_DECAY_PER_HOUR: Record<MemoryRoom, number> = {
    recent: 0.9972,
    bond: 0.99975,
    about_you: 0.99975,
    craft: 0.99975,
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

export function roomOf(entry: MemoryEntry): MemoryRoom {
    const stored = entry.metadata?.room;
    if (isMemoryRoom(stored)) return stored;
    if (entry.metadata?.origin === "digest") return "bond";
    return CATEGORY_ROOM[entry.category ?? ""] ?? "recent";
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * 房間衰減係數（0～1）：從建立或最後一次被想起（取較晚的）算起，經過幾小時就乘幾次。
 * 不會淡的房間永遠是 1；最低留 0.02，久遠的記憶仍能靠相似度被想起。
 */
export function roomDecay(entry: MemoryEntry, lastRecall: number | undefined, now: number): number {
    const rate = ROOM_DECAY_PER_HOUR[roomOf(entry)];
    if (rate >= 1) return 1;
    const created = Date.parse(entry.createdAt);
    const from = Math.max(Number.isFinite(created) ? created : now, lastRecall ?? 0);
    const hours = Math.max(0, (now - from) / HOUR_MS);
    return Math.max(0.02, Math.pow(rate, hours));
}

/** 沉下去的記憶（近況放不下時最淡的那些）：不刪，只是很少被想起。 */
export function isDormant(entry: MemoryEntry): boolean {
    return entry.metadata?.dormant === true;
}

/** 近況最多留這麼多條，超過的最淡的沉下去。 */
export const RECENT_ROOM_CAP = 200;

export type RoomMove = { id: string; from: MemoryRoom; to: MemoryRoom; reason: "important" | "matured" | "recalled" };

/**
 * 整理房間（短期 → 長期）：
 * - 近況裡重要度 4 以上 → 立刻搬進心裡
 * - 近況裡重要度 3 以上、放超過一天 → 搬進心裡
 * - 近況裡在 3 個不同的日子被想起 → 搬進心裡
 * 另外回傳近況超過上限時要沉下去的記憶 id（依衰減後重要度由低到高）。
 */
export function planRoomConsolidation(
    entries: MemoryEntry[],
    recallDays: (id: string) => number,
    lastRecall: (id: string) => number | undefined,
    now: number,
): { moves: RoomMove[]; dormant: string[] } {
    const moves: RoomMove[] = [];
    const stayRecent: MemoryEntry[] = [];
    for (const entry of entries) {
        if (entry.type !== "long_term" || roomOf(entry) !== "recent") continue;
        const age = now - Date.parse(entry.createdAt);
        let reason: RoomMove["reason"] | null = null;
        if (entry.importance >= 0.75) reason = "important";
        else if (entry.importance >= 0.5 && age > DAY_MS) reason = "matured";
        else if (recallDays(entry.id) >= 3) reason = "recalled";
        if (reason) moves.push({ id: entry.id, from: "recent", to: "bond", reason });
        else if (!isDormant(entry)) stayRecent.push(entry);
    }
    let dormant: string[] = [];
    if (stayRecent.length > RECENT_ROOM_CAP) {
        dormant = stayRecent
            .map(entry => ({ id: entry.id, value: entry.importance * roomDecay(entry, lastRecall(entry.id), now) }))
            .sort((a, b) => a.value - b.value)
            .slice(0, stayRecent.length - RECENT_ROOM_CAP)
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

/** 心情的正負：用在情緒啟動（角色現在心情好，就比較容易想起開心的事）。 */
export function moodValence(mood: MemoryMood | undefined): "positive" | "negative" | undefined {
    if (!mood) return undefined;
    return POSITIVE_MOODS.has(mood) ? "positive" : "negative";
}

// ── 放不下／盼著的狀態 ───────────────────────────────────

export type UnresolvedState = "open" | "resolved" | "faded";
export type HopeState = "active" | "anchor" | "fulfilled" | "disappointed";

export function unresolvedStateOf(entry: MemoryEntry): UnresolvedState {
    const state = entry.metadata?.unresolvedState;
    return state === "resolved" || state === "faded" ? state : "open";
}

export function hopeStateOf(entry: MemoryEntry): HopeState {
    const state = entry.metadata?.hopeState;
    return state === "anchor" || state === "fulfilled" || state === "disappointed" ? state : "active";
}

export const UNRESOLVED_STATE_LABEL: Record<UnresolvedState, string> = { open: "還放不下", resolved: "已放下", faded: "淡了" };
export const HOPE_STATE_LABEL: Record<HopeState, string> = { active: "盼著", anchor: "一直惦記", fulfilled: "實現了", disappointed: "落空了" };

/** 盼著超過 7 天還沒結果，成為心裡一直惦記的事。 */
export const HOPE_ANCHOR_DAYS = 7;

/**
 * 反芻：沒在聊相關的事時，偶爾也會想起一件還放不下的事。
 * rng() < 機率才會發生；從還放不下（不含淡了）、這次沒被選上的裡面挑重要度前三之一。
 */
export function pickRumination(
    entries: MemoryEntry[],
    pickedIds: ReadonlySet<string>,
    rng: () => number,
    chance = 0.15,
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
