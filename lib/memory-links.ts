// lib/memory-links.ts
// 記憶之間的連結：哪兩條記憶有關、怎麼有關、多強。檢索時順著連結把相關的記憶一起想起來。
// - 時間：同一天前後（24 小時內）記下的，強度 0.3～0.5，越近越強
// - 心情：兩條記憶的心情在情緒平面上夠近（距離 < 0.35，兩邊都不能太平淡），強度 0.25～0.55，越近越強
// - 人事：有同一個少見的標籤（人名、地名、物品），強度 0.6
// - 因果：認知消化時看出前因後果的，強度 0.7
// - 一起被想起：同一次回覆一起用到的兩條，已有的連結 +0.05（最多 1）
// 「意象相近」不存成連結：檢索時用向量現算（見 memory-scoring 的 spreadLinkedMemories）。
// 每個角色一份存在 kv（float_memory_links_v1_<角色>），跟著備份走；記憶本身一個字都不改。
// 純函式在前面，讀寫在後面。

import type { MemoryEntry } from "./memory-types";
import { memoryEventTime } from "./memory-event-time";
import { emotionDistance, moodOf, moodPoint } from "./memory-rooms";
import { normalizeForDedup } from "./memory-scoring";
import { kvGet, kvKeysWithPrefix, kvRemove, kvSet, kvSetAsync, registerKvMigration } from "./kv-db";

export type LinkType = "time" | "mood" | "person" | "cause";
/** d：最後一次因為一起被想起而加強的那天（YYYY-MM-DD） */
export type MemoryLink = { t: LinkType; s: number; d?: string };
/** 「idA|idB」（字典序小的在前）→ 連結 */
export type LinkMap = Record<string, MemoryLink>;

/** 舊版：所有角色的連結擠在同一個 key（只讀，讀到就搬到各角色自己的 key） */
export const MEMORY_LINKS_KEY = "float_memory_links_v1";
/** 新版：每個角色一個 key，後面接角色 id */
export const MEMORY_LINKS_PREFIX = "float_memory_links_v1_";
export const MEMORY_STYLE_KEY = "float_memory_style_v1";
registerKvMigration(MEMORY_LINKS_KEY);
registerKvMigration(MEMORY_STYLE_KEY);

const MAX_LINKS_PER_CHARACTER = 6000;
const TIME_WINDOW_MS = 24 * 3_600_000;
/** 一條新記憶最多跟幾條舊記憶建時間／心情連結 */
const MAX_AUTO_LINKS_PER_ENTRY = 8;
/** 心情連結：情緒平面上的距離要小於這個值 */
export const MOOD_LINK_DISTANCE = 0.35;
/** 心情連結：兩邊的心情離正中間都至少這麼遠（太平淡的不互連） */
export const MOOD_LINK_MIN_INTENSITY = 0.2;

export function linkKey(a: string, b: string): string {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function round5(value: number): number {
    return Math.round(Math.max(0, Math.min(1, value)) * 100000) / 100000;
}

/** 放進一條連結：已有的取較強的（類型跟著較強的走）。 */
function put(map: LinkMap, a: string, b: string, link: MemoryLink): void {
    if (a === b) return;
    const key = linkKey(a, b);
    const prev = map[key];
    if (!prev || link.s > prev.s) map[key] = { t: link.t, s: round5(link.s) };
}

/** 兩條記憶的心情連結強度：夠近才有（0.25～0.55），否則 0。 */
export function moodLinkStrength(a: MemoryEntry, b: MemoryEntry): number {
    const pa = moodPoint(moodOf(a));
    const pb = moodPoint(moodOf(b));
    if (!pa || !pb) return 0;
    if (Math.hypot(pa.v, pa.a) < MOOD_LINK_MIN_INTENSITY || Math.hypot(pb.v, pb.a) < MOOD_LINK_MIN_INTENSITY) return 0;
    const distance = emotionDistance(pa, pb);
    if (distance >= MOOD_LINK_DISTANCE) return 0;
    return 0.25 + 0.3 * (1 - distance / MOOD_LINK_DISTANCE);
}

function linkable(entry: MemoryEntry): boolean {
    return entry.type === "long_term" && Boolean(entry.content.trim());
}

function timeOf(entry: MemoryEntry): number {
    // 事情發生的時間（同一批跨好幾天的記憶不會被當成同一時間）
    return memoryEventTime(entry);
}

function tagKeys(entry: MemoryEntry): string[] {
    return Array.from(new Set((entry.tags ?? []).map(normalizeForDedup).filter(Boolean)));
}

/** 少見標籤的門檻：最多 15 條記憶有（記憶很少時至少 3 條、或 5%，取小的） */
export const PERSON_TAG_MAX_DF = 15;
/** 一條記憶最多跟幾條記憶建人事連結（時間最近的） */
export const MAX_PERSON_LINKS_PER_ENTRY = 8;

/** 建連結用的索引：照時間排好的記憶、位置、少見標籤 → 記憶。整批算一次，可以給好幾批新記憶共用。 */
export type LinkIndex = {
    pool: MemoryEntry[];
    position: Map<string, number>;
    byTag: Map<string, MemoryEntry[]>;
};

export function prepareLinkIndex(entries: readonly MemoryEntry[]): LinkIndex {
    const seen = new Set<string>();
    const all: MemoryEntry[] = [];
    for (const entry of entries) {
        if (seen.has(entry.id)) continue;
        seen.add(entry.id);
        all.push(entry);
    }
    const tagDf = new Map<string, number>();
    for (const entry of all) for (const tag of tagKeys(entry)) tagDf.set(tag, (tagDf.get(tag) ?? 0) + 1);
    const maxDf = Math.min(PERSON_TAG_MAX_DF, Math.max(3, Math.floor(all.length * 0.05)));
    // 還沒整合、沒有內容的事件盒不占名額
    const pool = all.filter(linkable).sort((a, b) => timeOf(a) - timeOf(b));
    const position = new Map(pool.map((entry, i) => [entry.id, i]));
    const byTag = new Map<string, MemoryEntry[]>();
    for (const entry of pool) {
        for (const tag of tagKeys(entry)) {
            if ((tagDf.get(tag) ?? 0) > maxDf) continue;
            const list = byTag.get(tag);
            if (list) list.push(entry); else byTag.set(tag, [entry]);
        }
    }
    return { pool, position, byTag };
}

/** 用建好的索引替這些記憶建連結（時間、心情、人事）。 */
export function linksFor(newEntries: readonly MemoryEntry[], index: LinkIndex): LinkMap {
    const out: LinkMap = {};
    const { pool, position, byTag } = index;
    for (const entry of newEntries) {
        const time = timeOf(entry);
        // 人事：同一個少見標籤的，取時間最近的 8 條
        const sharing = new Map<string, MemoryEntry>();
        for (const tag of tagKeys(entry)) {
            for (const other of byTag.get(tag) ?? []) if (other.id !== entry.id) sharing.set(other.id, other);
        }
        [...sharing.values()]
            .sort((a, b) => Math.abs(timeOf(a) - time) - Math.abs(timeOf(b) - time))
            .slice(0, MAX_PERSON_LINKS_PER_ENTRY)
            .forEach(other => put(out, entry.id, other.id, { t: "person", s: 0.6 }));
        // 時間與心情：由近到遠看，每條最多 8 個
        let left: number;
        let right: number;
        const at = position.get(entry.id);
        if (at !== undefined) {
            left = at - 1;
            right = at + 1;
        } else {
            // 新記憶不在池裡（例如沒有內容）：照時間找插入點
            let lo = 0, hi = pool.length;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (timeOf(pool[mid]) < time) lo = mid + 1; else hi = mid;
            }
            left = lo - 1;
            right = lo;
        }
        let auto = 0;
        while (auto < MAX_AUTO_LINKS_PER_ENTRY && (left >= 0 || right < pool.length)) {
            const gapLeft = left >= 0 ? time - timeOf(pool[left]) : Infinity;
            const gapRight = right < pool.length ? timeOf(pool[right]) - time : Infinity;
            const other = gapLeft <= gapRight ? pool[left--] : pool[right++];
            if (other.id === entry.id) continue;
            const gap = Math.abs(timeOf(other) - time);
            if (gap <= TIME_WINDOW_MS) {
                put(out, entry.id, other.id, { t: "time", s: 0.5 - 0.2 * (gap / TIME_WINDOW_MS) });
                auto++;
                continue;
            }
            const mood = moodLinkStrength(entry, other);
            if (mood > 0) {
                put(out, entry.id, other.id, { t: "mood", s: mood });
                auto++;
            }
        }
    }
    return out;
}

/**
 * 新記憶進來時自動建的連結（不用模型）：時間、心情、人事。
 * existing 是同角色既有的長期記憶。回傳要加進去的連結。
 * 先照時間排一次、少見標籤建索引，每條新記憶從自己的時間點往前後找最近的，不用每條都把全部記憶重排。
 */
export function buildAutoLinks(newEntries: MemoryEntry[], existing: MemoryEntry[]): LinkMap {
    return linksFor(newEntries, prepareLinkIndex([...existing, ...newEntries]));
}

/** 超過總上限時每一類最多留幾條（合計 6000），免得某一類把別類擠光；有空位再照強度補。 */
export const LINK_TYPE_QUOTA: Record<LinkType, number> = { time: 2200, mood: 1400, person: 1600, cause: 800 };

/** 合併新連結；超過上限時每類先留配額內最強的，剩下的名額給其餘最強的。 */
export function mergeLinks(current: LinkMap, added: LinkMap): LinkMap {
    const next: LinkMap = { ...current };
    for (const [key, link] of Object.entries(added)) {
        const prev = next[key];
        if (!prev || link.s > prev.s) next[key] = link;
    }
    const keys = Object.keys(next);
    if (keys.length <= MAX_LINKS_PER_CHARACTER) return next;
    const byStrength = keys.sort((a, b) => next[b].s - next[a].s);
    const used: Partial<Record<string, number>> = {};
    const kept = new Set<string>();
    const rest: string[] = [];
    for (const key of byStrength) {
        const type = next[key].t;
        const quota = LINK_TYPE_QUOTA[type] ?? 0;
        if ((used[type] ?? 0) < quota) {
            used[type] = (used[type] ?? 0) + 1;
            kept.add(key);
        } else {
            rest.push(key);
        }
    }
    for (const key of rest) {
        if (kept.size >= MAX_LINKS_PER_CHARACTER) break;
        kept.add(key);
    }
    const out: LinkMap = {};
    for (const key of kept) out[key] = next[key];
    return out;
}

/** 一起被想起：這些記憶兩兩之間已有的連結 +0.05（最多 1）。回傳有沒有變。 */
export function strengthenCoRecalled(map: LinkMap, ids: string[], options: { day?: string; /** 這批今天都各自記過了：只加今天還沒一起算過的 */ onlyNew?: boolean } = {}): boolean {
    let changed = false;
    const unique = Array.from(new Set(ids));
    for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
            const link = map[linkKey(unique[i], unique[j])];
            if (!link || link.s >= 1 || (options.onlyNew && link.d === options.day)) continue;
            if (options.day) link.d = options.day;
            link.s = round5(link.s + 0.05);
            changed = true;
        }
    }
    return changed;
}

/** 刪掉跟已不存在的記憶有關的連結。 */
export function pruneLinks(map: LinkMap, aliveIds: ReadonlySet<string>): LinkMap {
    const next: LinkMap = {};
    for (const [key, link] of Object.entries(map)) {
        const [a, b] = key.split("|");
        if (aliveIds.has(a) && aliveIds.has(b)) next[key] = link;
    }
    return next;
}

// ── 聯想方式（角色個性） ─────────────────────────────────

export const ASSOCIATION_STYLES = [
    { id: "story", label: "敘事型", hint: "順著時間和人想起前後的事" },
    { id: "feeling", label: "感性型", hint: "順著心情想起類似感受的事" },
    { id: "image", label: "意象型", hint: "順著相似的畫面和意思聯想" },
    { id: "logic", label: "分析型", hint: "順著前因後果想" },
] as const;
export type AssociationStyle = (typeof ASSOCIATION_STYLES)[number]["id"];

/** 每種聯想方式對各類連結的倍率；「相似」是向量很像（沒有存成連結，檢索時現算）。 */
export const STYLE_MULTIPLIER: Record<AssociationStyle, Record<LinkType | "similar", number>> = {
    story: { time: 1, person: 0.8, mood: 0.4, cause: 0.6, similar: 0.5 },
    feeling: { mood: 1, person: 0.6, time: 0.4, cause: 0.4, similar: 0.5 },
    image: { similar: 1, mood: 0.5, person: 0.4, time: 0.3, cause: 0.4 },
    logic: { cause: 1, time: 0.4, person: 0.6, mood: 0.2, similar: 0.5 },
};

export function isAssociationStyle(value: unknown): value is AssociationStyle {
    return ASSOCIATION_STYLES.some(style => style.id === value);
}

// ── 讀寫 ───────────────────────────────────────────────

/** 補建舊記憶連結的進度：照（建立時間, id）排，已經看到哪一條 */
export type LinkBackfillCursor = { ver: number; after: string };
type LinkStore = { v: 2; links: LinkMap; backfill?: LinkBackfillCursor };

// 每個角色讀一次就記住；kv 裡的字串變了（例如還原備份）才重新解析
const linkCache = new Map<string, { raw: string | null; legacyRaw: string | null; store: LinkStore }>();

// 舊版共用的那份：同一個字串只解析一次；這次開 App 已經搬過的角色不再合併
let legacyState: { raw: string | null; parsed: Record<string, unknown>; migrated: Set<string> } = { raw: null, parsed: {}, migrated: new Set() };

// 還原備份或搬記憶後加一：正在跑的補建看到變了就放棄
let generation = 0;

export function linkGeneration(): number {
    return generation;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function legacy(): typeof legacyState {
    const raw = kvGet(MEMORY_LINKS_KEY);
    if (raw !== legacyState.raw) {
        let parsed: Record<string, unknown> = {};
        try {
            const value = raw ? JSON.parse(raw) : {};
            if (isPlainObject(value)) parsed = value;
        } catch { /* 讀不懂就當沒有 */ }
        legacyState = { raw, parsed, migrated: new Set() };
    }
    return legacyState;
}

function legacyLinksOf(characterId: string): LinkMap | undefined {
    const state = legacy();
    if (state.migrated.has(characterId)) return undefined;
    const map = state.parsed[characterId];
    return isPlainObject(map) && Object.keys(map).length > 0 ? (map as LinkMap) : undefined;
}

function readStore(characterId: string): LinkStore {
    const raw = kvGet(MEMORY_LINKS_PREFIX + characterId);
    const legacyRaw = kvGet(MEMORY_LINKS_KEY);
    const cached = linkCache.get(characterId);
    if (cached && cached.raw === raw && cached.legacyRaw === legacyRaw) return cached.store;
    let store: LinkStore = { v: 2, links: {} };
    if (raw) {
        try {
            const parsed = JSON.parse(raw);
            if (isPlainObject(parsed) && isPlainObject(parsed.links)) {
                const backfill = parsed.backfill as LinkBackfillCursor | undefined;
                store = {
                    v: 2,
                    links: parsed.links as LinkMap,
                    ...(isPlainObject(backfill) && typeof backfill.after === "string" && typeof backfill.ver === "number" ? { backfill } : {}),
                };
            }
        } catch { /* 壞掉的當成沒有，補建會重新建 */ }
    }
    // 舊版共用的那份還有這個角色（例如還原了舊備份）：合併進來，取較強的；下次寫入時搬走
    const old = legacyLinksOf(characterId);
    if (old) store = { ...store, links: mergeLinks(old, store.links) };
    linkCache.set(characterId, { raw, legacyRaw, store });
    return store;
}

/** 從舊版共用的 key 拿掉這個角色（已經確定寫進自己的 key 了）；拿完沒東西就整個刪掉。 */
function dropLegacyEntry(characterId: string): void {
    const state = legacy();
    if (!(characterId in state.parsed)) return;
    const rest = { ...state.parsed };
    delete rest[characterId];
    const migrated = new Set(state.migrated);
    migrated.add(characterId);
    if (Object.keys(rest).length === 0) {
        kvRemove(MEMORY_LINKS_KEY);
        legacyState = { raw: null, parsed: {}, migrated };
    } else {
        const raw = JSON.stringify(rest);
        kvSet(MEMORY_LINKS_KEY, raw);
        legacyState = { raw: kvGet(MEMORY_LINKS_KEY), parsed: rest, migrated };
    }
}

function writeStore(characterId: string, store: LinkStore): void {
    const key = MEMORY_LINKS_PREFIX + characterId;
    const value = JSON.stringify(store);
    const needsMigration = Boolean(legacyLinksOf(characterId));
    if (needsMigration) {
        // 先確定新的那份寫進資料庫，才從舊的拿掉；寫失敗就留著舊的，下次再合併
        legacy().migrated.add(characterId);
        kvSetAsync(key, value).then(() => dropLegacyEntry(characterId)).catch(() => {
            legacy().migrated.delete(characterId);
        });
    } else {
        kvSet(key, value);
    }
    linkCache.set(characterId, { raw: kvGet(key), legacyRaw: kvGet(MEMORY_LINKS_KEY), store });
}

export function loadLinks(characterId: string): LinkMap {
    if (typeof window === "undefined") return {};
    try {
        return readStore(characterId).links;
    } catch {
        return {};
    }
}

/** 補建進度；沒有（從來沒補建過、或還原了沒有進度的舊備份）回傳 undefined。 */
export function loadLinkBackfillCursor(characterId: string): LinkBackfillCursor | undefined {
    if (typeof window === "undefined") return undefined;
    try {
        return readStore(characterId).backfill;
    } catch {
        return undefined;
    }
}

/** 加連結（可順便記下補建進度）；失敗不影響記憶本身。 */
export function addLinks(characterId: string, added: LinkMap, aliveIds?: ReadonlySet<string>, backfill?: LinkBackfillCursor): void {
    if (typeof window === "undefined" || (Object.keys(added).length === 0 && !backfill)) return;
    try {
        const store = readStore(characterId);
        let merged = mergeLinks(store.links, added);
        if (aliveIds) merged = pruneLinks(merged, aliveIds);
        const cursor = backfill ?? store.backfill;
        writeStore(characterId, { v: 2, links: merged, ...(cursor ? { backfill: cursor } : {}) });
    } catch {
        // 連結寫不進去就算了
    }
}

/** 復原消化：那次看出的前因後果退回原本的連結（null＝原本沒有）；不是因果的不動。 */
/** 寫不進去回 false */
export function restoreCauseLinks(characterId: string, before: Record<string, LinkMap[string] | null>): boolean {
    if (typeof window === "undefined") return true;
    try {
        const store = readStore(characterId);
        const links = { ...store.links };
        let changed = false;
        for (const [key, was] of Object.entries(before)) {
            if (links[key]?.t !== "cause" || was?.t === "cause") continue;
            if (was) links[key] = was; else delete links[key];
            changed = true;
        }
        if (changed) writeStore(characterId, { ...store, links });
        return true;
    } catch { return false; }
}

/** 刪掉連到已不存在記憶的連結（刪記憶後用）；失敗不影響記憶本身。 */
export function pruneCharacterLinks(characterId: string, aliveIds: ReadonlySet<string>): void {
    if (typeof window === "undefined") return;
    try {
        const store = readStore(characterId);
        const next = pruneLinks(store.links, aliveIds);
        if (Object.keys(next).length !== Object.keys(store.links).length) writeStore(characterId, { ...store, links: next });
    } catch {
        // 連結寫不進去就算了
    }
}

/** 重新補建：清掉補建進度（已有的連結留著，補建時取較強的合併），下次閒下來從頭補。 */
export function resetLinkBackfill(characterId: string): void {
    if (typeof window === "undefined") return;
    try {
        writeStore(characterId, { v: 2, links: readStore(characterId).links });
    } catch { /* 下次再說 */ }
}

/**
 * 還原備份、搬記憶之後：所有角色的補建進度清掉、從頭補，正在跑的補建放棄。
 * 連結本身留著（連到不存在記憶的，補建時會用當下的記憶清掉）。
 */
export function resetAllLinkBackfill(): void {
    generation++;
    if (typeof window === "undefined") return;
    linkCache.clear();
    legacyState = { raw: null, parsed: {}, migrated: new Set() };
    const ids = new Set<string>(kvKeysWithPrefix(MEMORY_LINKS_PREFIX).map(key => key.slice(MEMORY_LINKS_PREFIX.length)));
    for (const id of Object.keys(legacy().parsed)) ids.add(id);
    for (const id of ids) {
        try {
            const store = readStore(id);
            if (store.backfill || legacyLinksOf(id)) writeStore(id, { v: 2, links: store.links });
        } catch { /* 下一個 */ }
    }
}

/** 同一次回覆一起用到的記憶，連結變強。 */
export function recordCoRecall(characterId: string, ids: string[], options: { day?: string; onlyNew?: boolean } = {}): void {
    if (typeof window === "undefined" || ids.length < 2) return;
    try {
        const store = readStore(characterId);
        const map = { ...store.links };
        // 複製會被改的連結，避免改到快取裡的舊物件
        const unique = Array.from(new Set(ids));
        unique.forEach((a, i) => { for (const b of unique.slice(i + 1)) { const key = linkKey(a, b); if (map[key]) map[key] = { ...map[key] }; } });
        if (strengthenCoRecalled(map, ids, options)) writeStore(characterId, { ...store, links: map });
    } catch {
        // 不影響聊天
    }
}

// 聯想方式與反芻傾向：認知消化時由模型照人設推斷（存在 MEMORY_TEMPERAMENT_KEY），
// 使用者在記憶庫手動選的優先（聯想方式存在 MEMORY_STYLE_KEY，反芻傾向存在 temperament 的 manualRumination）。

export const MEMORY_TEMPERAMENT_KEY = "float_memory_temperament_v1";
registerKvMigration(MEMORY_TEMPERAMENT_KEY);

export type Temperament = {
    /** 消化時推斷的聯想方式 */
    style?: AssociationStyle;
    /** 消化時推斷的反芻傾向（0～1） */
    rumination?: number;
    /** 照人設哪一段判斷的（舊資料沒有） */
    reason?: string;
    /** 推斷的時間（ISO） */
    inferredAt?: string;
    /** 最後一次在消化時問過的時間（ISO），模型沒給也記 */
    attemptedAt?: string;
    /** 使用者手動設定的反芻傾向（0～1），優先於推斷 */
    manualRumination?: number;
};

function readJson(key: string): Record<string, unknown> {
    try {
        const raw = kvGet(key);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function clampTendency(value: unknown): number | undefined {
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(Math.max(0, Math.min(1, num)) * 10) / 10 : undefined;
}

export function loadTemperament(characterId: string): Temperament {
    if (typeof window === "undefined") return {};
    const value = readJson(MEMORY_TEMPERAMENT_KEY)[characterId];
    if (!value || typeof value !== "object") return {};
    const record = value as Record<string, unknown>;
    return {
        ...(isAssociationStyle(record.style) ? { style: record.style } : {}),
        ...(clampTendency(record.rumination) !== undefined ? { rumination: clampTendency(record.rumination) } : {}),
        ...(typeof record.reason === "string" && record.reason ? { reason: record.reason } : {}),
        ...(typeof record.inferredAt === "string" ? { inferredAt: record.inferredAt } : {}),
        ...(typeof record.attemptedAt === "string" ? { attemptedAt: record.attemptedAt } : {}),
        ...(clampTendency(record.manualRumination) !== undefined ? { manualRumination: clampTendency(record.manualRumination) } : {}),
    };
}

function saveTemperament(characterId: string, next: Temperament): void {
    kvSet(MEMORY_TEMPERAMENT_KEY, JSON.stringify({ ...readJson(MEMORY_TEMPERAMENT_KEY), [characterId]: next }));
}

/** 消化推斷出來的個性（手動設定的不動）。 */
export function saveInferredTemperament(characterId: string, inferred: { style?: AssociationStyle; rumination?: number; reason?: string }, at = Date.now()): void {
    const current = loadTemperament(characterId);
    const rumination = clampTendency(inferred.rumination);
    saveTemperament(characterId, {
        ...current,
        ...(inferred.style ? { style: inferred.style } : {}),
        ...(rumination !== undefined ? { rumination } : {}),
        // 重新判斷沒附說明時，不留著上次的
        reason: inferred.reason,
        inferredAt: new Date(at).toISOString(),
    });
}

/** 記下這次消化問過個性（不論模型有沒有給）。 */
export function saveTemperamentAttempt(characterId: string, at = Date.now()): void {
    saveTemperament(characterId, { ...loadTemperament(characterId), attemptedAt: new Date(at).toISOString() });
}

/** 手動設定的聯想方式；沒設回傳 undefined。 */
export function loadManualAssociationStyle(characterId: string): AssociationStyle | undefined {
    if (typeof window === "undefined") return undefined;
    const value = readJson(MEMORY_STYLE_KEY)[characterId];
    return isAssociationStyle(value) ? value : undefined;
}

/** 實際用的聯想方式：手動 → 推斷 → 敘事型。 */
export function loadAssociationStyle(characterId: string): AssociationStyle {
    if (typeof window === "undefined") return "story";
    return loadManualAssociationStyle(characterId) ?? loadTemperament(characterId).style ?? "story";
}

/** style 為 null：取消手動，改回照個性推斷。 */
export function saveAssociationStyle(characterId: string, style: AssociationStyle | null): void {
    const all = readJson(MEMORY_STYLE_KEY);
    if (style) all[characterId] = style;
    else delete all[characterId];
    kvSet(MEMORY_STYLE_KEY, JSON.stringify(all));
}

/** 實際用的反芻傾向：手動 → 推斷 → undefined（用預設）。 */
export function loadRuminationTendency(characterId: string): number | undefined {
    const temperament = loadTemperament(characterId);
    return temperament.manualRumination ?? temperament.rumination;
}

/** value 為 null：取消手動。 */
export function saveManualRumination(characterId: string, value: number | null): void {
    const current = loadTemperament(characterId);
    const next: Temperament = { ...current };
    const tendency = value === null ? undefined : clampTendency(value);
    if (tendency === undefined) delete next.manualRumination;
    else next.manualRumination = tendency;
    saveTemperament(characterId, next);
}
