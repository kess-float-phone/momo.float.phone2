// lib/moments-autopost.ts
// 朋友圈「自動發帖」的純邏輯：誰能自動發、多久發一次、舊設定怎麼對應、手動刷新挑誰。
// 不碰儲存與模型，方便測試；moments-storage / moments-engine / 設定頁都從這裡取規則。

export type MomentsPostFrequency = "low" | "medium" | "high";

export const MOMENTS_POST_FREQUENCIES: MomentsPostFrequency[] = ["low", "medium", "high"];

export const MOMENTS_POST_FREQUENCY_LABEL: Record<MomentsPostFrequency, string> = {
    low: "低",
    medium: "中",
    high: "高",
};

/** 頻率對應到既有的「發帖間隔」設定：中＝原間隔，高＝間隔減半，低＝間隔加倍。 */
export const MOMENTS_POST_FREQUENCY_FACTOR: Record<MomentsPostFrequency, number> = {
    low: 2,
    medium: 1,
    high: 0.5,
};

export const DEFAULT_MOMENTS_POST_FREQUENCY: MomentsPostFrequency = "medium";

/** 生成配角（npc-generator）建立的角色都帶這個標籤；舊版會自動把它們放進停用名單。 */
export const GENERATED_NPC_TAG = "配角";

/** 手動刷新時，最近這段時間內發過帖的角色不再被挑中。 */
export const MOMENTS_REFRESH_MIN_GAP_MS = 60 * 60 * 1000;
/** 每次手動刷新最多替幾位角色生成新動態。 */
export const MOMENTS_REFRESH_MAX_POSTS = 1;

const LEGACY_DEFAULT_INTERVAL_MIN_HOURS = 24;
const LEGACY_DEFAULT_INTERVAL_MAX_HOURS = 48;

export type MomentsAutoPostSettings = {
    /** true＝舊版行為：除了停用名單，所有好友都自動發帖。只有舊設定遷移會得到 true。 */
    autoPostDefaultOn: boolean;
    /** 新版：使用者勾選要自動發帖的角色 */
    autoPostEnabledCharacterIds: string[];
    /** 舊版停用名單（仍保留、仍生效於 autoPostDefaultOn 模式） */
    autoPostDisabledCharacterIds: string[];
    autoPostFrequency: Record<string, MomentsPostFrequency>;
    postIntervalMinHours: number;
    postIntervalMaxHours: number;
};

const isFrequency = (v: unknown): v is MomentsPostFrequency =>
    v === "low" || v === "medium" || v === "high";

/**
 * 讀取時判定舊設定是否「使用者管理過自動發帖」。
 * - 已存過新欄位 autoPostDefaultOn：照存的值，不再推斷。
 * - 舊設定的停用名單裡有使用者自己關掉的角色，或改過發帖間隔：視為管理過，保留「沒停用的都自動發」。
 *   舊版「生成配角」會自動把新配角放進停用名單（不是使用者操作），isGeneratedNpc 認得的 id 不算數；
 *   認不得的 id（例如角色已刪除、或角色資料還沒載入）照算，寧可保留舊行為。
 * - 其他（沒存過設定、或只改過與發帖無關的項目）：新預設，全部不自動發。
 */
export function resolveAutoPostDefaultOn(
    raw: Record<string, unknown> | null | undefined,
    isGeneratedNpc: (characterId: string) => boolean = () => false,
): boolean {
    if (!raw || typeof raw !== "object") return false;
    if (typeof raw.autoPostDefaultOn === "boolean") return raw.autoPostDefaultOn;
    if (Array.isArray(raw.autoPostDisabledCharacterIds)
        && raw.autoPostDisabledCharacterIds.some(id => typeof id !== "string" || !isGeneratedNpc(id))) return true;
    const min = raw.postIntervalMinHours;
    const max = raw.postIntervalMaxHours;
    if (typeof min === "number" && min !== LEGACY_DEFAULT_INTERVAL_MIN_HOURS) return true;
    if (typeof max === "number" && max !== LEGACY_DEFAULT_INTERVAL_MAX_HOURS) return true;
    return false;
}

/** 把存檔裡可能缺漏或格式不對的自動發帖欄位補齊（不改動其他欄位）。 */
export function normalizeAutoPostFields<T extends Record<string, unknown>>(
    merged: T,
    raw: Record<string, unknown> | null,
    isGeneratedNpc?: (characterId: string) => boolean,
): T & Pick<MomentsAutoPostSettings, "autoPostDefaultOn" | "autoPostEnabledCharacterIds" | "autoPostDisabledCharacterIds" | "autoPostFrequency"> {
    const out = merged as T & MomentsAutoPostSettings;
    out.autoPostDefaultOn = resolveAutoPostDefaultOn(raw, isGeneratedNpc);
    if (!Array.isArray(out.autoPostEnabledCharacterIds)) out.autoPostEnabledCharacterIds = [];
    if (!Array.isArray(out.autoPostDisabledCharacterIds)) out.autoPostDisabledCharacterIds = [];
    const freq: Record<string, MomentsPostFrequency> = {};
    if (out.autoPostFrequency && typeof out.autoPostFrequency === "object") {
        for (const [id, v] of Object.entries(out.autoPostFrequency)) if (isFrequency(v)) freq[id] = v;
    }
    out.autoPostFrequency = freq;
    return out;
}

export function isAutoPostEnabled(cfg: Pick<MomentsAutoPostSettings, "autoPostDefaultOn" | "autoPostEnabledCharacterIds" | "autoPostDisabledCharacterIds">, characterId: string): boolean {
    if (cfg.autoPostDefaultOn) return !cfg.autoPostDisabledCharacterIds.includes(characterId);
    return cfg.autoPostEnabledCharacterIds.includes(characterId);
}

/** 背景輪詢的便宜檢查：一個角色都沒開就不用往下讀好友與排程。 */
export function hasAnyAutoPost(cfg: Pick<MomentsAutoPostSettings, "autoPostDefaultOn" | "autoPostEnabledCharacterIds">): boolean {
    return cfg.autoPostDefaultOn || cfg.autoPostEnabledCharacterIds.length > 0;
}

/** 從好友名單篩出會自動發帖的角色，保留原順序。 */
export function filterAutoPostCharacters(cfg: Parameters<typeof isAutoPostEnabled>[0], characterIds: string[]): string[] {
    if (!hasAnyAutoPost(cfg)) return [];
    return characterIds.filter(id => isAutoPostEnabled(cfg, id));
}

/** 切換單一角色；兩份名單同步維持一致，任一模式下結果都正確。 */
export function setAutoPostEnabledPatch(
    cfg: Pick<MomentsAutoPostSettings, "autoPostEnabledCharacterIds" | "autoPostDisabledCharacterIds">,
    characterId: string,
    enabled: boolean,
): Pick<MomentsAutoPostSettings, "autoPostEnabledCharacterIds" | "autoPostDisabledCharacterIds"> {
    const on = new Set(cfg.autoPostEnabledCharacterIds);
    const off = new Set(cfg.autoPostDisabledCharacterIds);
    if (enabled) { on.add(characterId); off.delete(characterId); }
    else { on.delete(characterId); off.add(characterId); }
    return { autoPostEnabledCharacterIds: [...on], autoPostDisabledCharacterIds: [...off] };
}

export function getAutoPostFrequency(cfg: Pick<MomentsAutoPostSettings, "autoPostFrequency">, characterId: string): MomentsPostFrequency {
    const v = cfg.autoPostFrequency?.[characterId];
    return isFrequency(v) ? v : DEFAULT_MOMENTS_POST_FREQUENCY;
}

/** 某頻率實際的發帖間隔（小時）。 */
export function frequencyIntervalHours(
    cfg: Pick<MomentsAutoPostSettings, "postIntervalMinHours" | "postIntervalMaxHours">,
    frequency: MomentsPostFrequency,
): { min: number; max: number } {
    const f = MOMENTS_POST_FREQUENCY_FACTOR[frequency];
    const min = Math.max(0, cfg.postIntervalMinHours) * f;
    const max = Math.max(cfg.postIntervalMinHours, cfg.postIntervalMaxHours) * f;
    return { min, max };
}

/** 介面用的短說明，例如「約 1–2 天一則」或「約 12–24 小時一則」。 */
export function describeFrequencyInterval(range: { min: number; max: number }): string {
    const fmt = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
    if (range.min >= 24 && range.min % 24 === 0 && range.max % 24 === 0) {
        const a = range.min / 24, b = range.max / 24;
        return a === b ? `約 ${a} 天一則` : `約 ${a}–${b} 天一則`;
    }
    return range.min === range.max ? `約 ${fmt(range.min)} 小時一則` : `約 ${fmt(range.min)}–${fmt(range.max)} 小時一則`;
}

/**
 * 手動刷新挑誰生成：只從「沒開自動發帖」的好友裡挑，
 * 排除最近 minGapMs 內發過帖的，按上次發帖時間由舊到新（沒發過的最優先），同時間照好友順序。
 */
export function pickRefreshPostCandidates(
    contactIds: string[],
    cfg: Parameters<typeof isAutoPostEnabled>[0],
    lastPostTimeById: Map<string, number>,
    now: number,
    limit: number = MOMENTS_REFRESH_MAX_POSTS,
    minGapMs: number = MOMENTS_REFRESH_MIN_GAP_MS,
): string[] {
    if (limit <= 0) return [];
    return contactIds
        .map((id, index) => ({ id, index, last: lastPostTimeById.get(id) ?? 0 }))
        .filter(c => !isAutoPostEnabled(cfg, c.id) && now - c.last >= minGapMs)
        .sort((a, b) => a.last - b.last || a.index - b.index)
        .slice(0, limit)
        .map(c => c.id);
}

/** 依貼文算出每位角色最後一次發帖時間。 */
export function lastPostTimesFromPosts(posts: { authorType: string; authorId: string; createdAt: string }[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const p of posts) {
        if (p.authorType !== "character") continue;
        const t = Date.parse(p.createdAt);
        if (!Number.isFinite(t)) continue;
        if (t > (map.get(p.authorId) ?? 0)) map.set(p.authorId, t);
    }
    return map;
}
