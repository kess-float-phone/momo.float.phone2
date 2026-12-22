// 雲端主動訊息（App 關著時由自己的 Supabase 的 push-generate 產生）每天最多呼叫模型幾次。
// 上限跟著每張離線任務的快照一起送上去，由 push-generate 在呼叫模型前照它擋；
// 失敗的呼叫也算次數，所以 API 壞掉時不會無限重試。到上限當天就停，隔天計數歸零；
// 冷場連發停下後，要等 App 再打開重掛才會接上。只算 push-generate，現實橋、螢幕聊天、微信助手另計。
// 不用新增資料表或欄位：次數記在 push_outbox 已消費的帳目列，舊版函式不認得這欄就照舊。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const DEFAULT_CLOUD_DAILY_CAP = 200;
export const MIN_CLOUD_DAILY_CAP = 10;
export const MAX_CLOUD_DAILY_CAP = 2000;

const CAP_KEY = "ai_phone_push_cloud_daily_cap_v1";
const REACHED_KEY = "ai_phone_push_cloud_cap_reached_v1";
registerKvMigration(CAP_KEY);
registerKvMigration(REACHED_KEY);

export function clampCloudDailyCap(value: unknown): number {
    const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : DEFAULT_CLOUD_DAILY_CAP;
    return Math.max(MIN_CLOUD_DAILY_CAP, Math.min(MAX_CLOUD_DAILY_CAP, n));
}

/** 沒設定過就是預設 200。 */
export function loadCloudDailyCap(): number {
    const raw = kvGet(CAP_KEY);
    return raw === null ? DEFAULT_CLOUD_DAILY_CAP : clampCloudDailyCap(Number(raw));
}

export function saveCloudDailyCap(value: number): number {
    const next = clampCloudDailyCap(value);
    kvSet(CAP_KEY, String(next));
    return next;
}

/** 跟快照一起送上去的限制。tzOffsetMin 讓「一天」照使用者的當地日期切。 */
export function cloudGenerationLimits(now = new Date()): { dailyModelCalls: number; tzOffsetMin: number } {
    return { dailyModelCalls: loadCloudDailyCap(), tzOffsetMin: -now.getTimezoneOffset() };
}

/** 本地日期鍵（YYYY-MM-DD），跟 push-generate 用同一個切法。 */
export function localDayKey(nowMs: number, tzOffsetMin: number): string {
    return new Date(nowMs + tzOffsetMin * 60_000).toISOString().slice(0, 10);
}

/** 當地這一天 0 點對應的 UTC 時間（ISO）。push-generate 內嵌同一段算法。 */
export function localDayStartIso(nowMs: number, tzOffsetMin: number): string {
    const offsetMs = tzOffsetMin * 60_000;
    const dayMs = 86_400_000;
    return new Date(Math.floor((nowMs + offsetMs) / dayMs) * dayMs - offsetMs).toISOString();
}

/** 記下雲端「今天到上限了」的提示。 */
export function recordCloudCapReached(day: string, cap: number): void {
    kvSet(REACHED_KEY, JSON.stringify({ day, cap }));
}

/** 今天是否已到上限；到了就回傳當時的上限數。 */
export function loadCloudCapReachedToday(now = new Date()): number | null {
    try {
        const raw = kvGet(REACHED_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { day?: string; cap?: number };
        return parsed.day === localDayKey(now.getTime(), -now.getTimezoneOffset()) ? Number(parsed.cap) || null : null;
    } catch {
        return null;
    }
}

/**
 * 向自己的 Supabase 閘道問最近一次「到上限」提示（status 動作附帶 cloudCap）。
 * 提示列在雲端建立時就標成已消費，不經 outbox；舊閘道沒有這欄就當沒到。
 */
export async function refreshCloudCapReached(): Promise<number | null> {
    try {
        const { isPersonalPushCloudActive, personalPushFetch } = await import("./personal-push-cloud");
        if (!isPersonalPushCloudActive()) return loadCloudCapReachedToday();
        const response = await personalPushFetch("status");
        if (response.ok) {
            const data = await response.json().catch(() => ({})) as { cloudCap?: { day?: unknown; cap?: unknown } | null };
            if (data.cloudCap && typeof data.cloudCap.day === "string") recordCloudCapReached(data.cloudCap.day, Number(data.cloudCap.cap) || 0);
        }
    } catch { /* 查不到就照本機記錄 */ }
    return loadCloudCapReachedToday();
}
