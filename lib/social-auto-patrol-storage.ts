/**
 * 自動社群海巡排程：每天不定時至少兩次。
 * 每天隨機抽兩個時段內的時刻（上午～中午、傍晚～晚上各一次），
 * 存 kv；App 沒開錯過的時段，開 App 後補巡（兩次至少間隔 90 分鐘）。
 * 實際觸發在 follow-up-service 的 poll 裡。
 */
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const SOCIAL_AUTO_PATROL_KEY = "float_social_auto_patrol_v1";
registerKvMigration(SOCIAL_AUTO_PATROL_KEY);

/** 兩次海巡最小間隔（補巡時避免連發） */
export const SOCIAL_AUTO_PATROL_MIN_GAP_MS = 90 * 60 * 1000;

export type SocialAutoPatrolState = {
    /** 排程所屬日期 YYYY-MM-DD（本地） */
    date: string;
    /** 當天兩次預定觸發時刻（epoch ms，不定時隨機） */
    slots: [number, number];
    done: [boolean, boolean];
    lastRunAt?: number;
    /** 失敗後最早重試時刻 */
    retryAfter?: number;
};

function dateKey(at: Date): string {
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

function randomSlot(date: Date, startMin: number, endMin: number): number {
    const minute = startMin + Math.floor(Math.random() * Math.max(1, endMin - startMin));
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(minute / 60), minute % 60).getTime();
}

function createState(now: Date): SocialAutoPatrolState {
    return {
        date: dateKey(now),
        // 不定時：09:30–13:30 一次、18:30–22:30 一次，每天時刻不同
        slots: [randomSlot(now, 9 * 60 + 30, 13 * 60 + 30), randomSlot(now, 18 * 60 + 30, 22 * 60 + 30)],
        done: [false, false],
    };
}

function loadState(): SocialAutoPatrolState | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = kvGet(SOCIAL_AUTO_PATROL_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<SocialAutoPatrolState>;
        if (typeof parsed.date !== "string"
            || !Array.isArray(parsed.slots) || parsed.slots.length !== 2
            || !Array.isArray(parsed.done) || parsed.done.length !== 2) return null;
        return parsed as SocialAutoPatrolState;
    } catch {
        return null;
    }
}

function saveState(state: SocialAutoPatrolState): void {
    if (typeof window === "undefined") return;
    kvSet(SOCIAL_AUTO_PATROL_KEY, JSON.stringify(state));
}

/**
 * 取得今天的排程；跨日時若昨天還有沒巡完的且還在隔天清晨 6 小時內，
 * 先保留昨天的把剩下的補完，之後才換新的一天。
 */
export function ensureSocialAutoPatrolState(nowMs: number): SocialAutoPatrolState {
    const now = new Date(nowMs);
    const existing = loadState();
    if (existing) {
        if (existing.date === dateKey(now)) return existing;
        const yesterdayIncomplete = !existing.done[0] || !existing.done[1];
        const slotDayEnd = new Date(existing.slots[1]);
        slotDayEnd.setHours(23, 59, 59, 999);
        if (yesterdayIncomplete && nowMs < slotDayEnd.getTime() + 6 * 60 * 60 * 1000) return existing;
    }
    const fresh = createState(now);
    // 沿用上次執行時刻，避免換日立刻連發
    if (existing?.lastRunAt) fresh.lastRunAt = existing.lastRunAt;
    saveState(fresh);
    return fresh;
}

/** 現在是否有到點（或錯過待補）且可執行的海巡；回傳 slot index，否則 null。 */
export function dueSocialAutoPatrolSlot(state: SocialAutoPatrolState, nowMs: number): 0 | 1 | null {
    if (state.retryAfter && nowMs < state.retryAfter) return null;
    if (state.lastRunAt && nowMs - state.lastRunAt < SOCIAL_AUTO_PATROL_MIN_GAP_MS) return null;
    for (const index of [0, 1] as const) {
        if (!state.done[index] && nowMs >= state.slots[index]) return index;
    }
    return null;
}

export function markSocialAutoPatrolDone(index: 0 | 1, nowMs: number): void {
    const state = loadState();
    if (!state) return;
    state.done[index] = true;
    state.lastRunAt = nowMs;
    delete state.retryAfter;
    saveState(state);
}

export function markSocialAutoPatrolFailed(nowMs: number): void {
    const state = loadState();
    if (!state) return;
    // 失敗 30 分鐘後再試，不連環重打
    state.retryAfter = nowMs + 30 * 60 * 1000;
    saveState(state);
}
