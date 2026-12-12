// 冷場重連：使用者超過 X 時間沒有發訊息時，角色主動發一次訊息。
// 計時錨定"使用者最後一條訊息"；角色的重連訊息不重置計時，用連發計數控制；
// 使用者回覆後計數清零，週期重新開始。每個角色一條規則。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const IDLE_RECONNECT_RULES_KEY = "ai_phone_idle_reconnect_rules_v1";
registerKvMigration(IDLE_RECONNECT_RULES_KEY);

/** 連發上限：使用者不回覆時最多主動發這麼多次，回覆後清零 */
export const IDLE_RECONNECT_MAX_CONSECUTIVE = 3;

export type IdleReconnectRule = {
    id: string;
    characterId: string;
    sessionId: string;
    /** 沉默閾值（分鐘），1 分鐘 ~ 72 小時 */
    intervalMinutes: number;
    /** 使用者附加意圖（可空） */
    intent: string;
    /** 自上次使用者訊息以來已連發次數 */
    consecutiveCount: number;
    /** 上次觸發時刻（毫秒） */
    lastFiredAt?: number;
    /** 當前這次主動生成被使用者停止後，短時間內不再重試 */
    suppressedUntil?: number;
    createdAt: number;
};

function isRule(value: unknown): value is IdleReconnectRule {
    if (!value || typeof value !== "object") return false;
    const item = value as Partial<IdleReconnectRule>;
    return typeof item.id === "string"
        && typeof item.characterId === "string"
        && typeof item.sessionId === "string"
        && typeof item.intervalMinutes === "number"
        && typeof item.intent === "string"
        && typeof item.consecutiveCount === "number"
        && typeof item.createdAt === "number";
}

export function loadIdleReconnectRules(): IdleReconnectRule[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(IDLE_RECONNECT_RULES_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter(isRule) : [];
    } catch {
        return [];
    }
}

function saveRules(rules: IdleReconnectRule[]): void {
    if (typeof window === "undefined") return;
    kvSet(IDLE_RECONNECT_RULES_KEY, JSON.stringify(rules.slice(0, 100)));
}

/** 每角色一條：同角色再建即替換。 */
export function upsertIdleReconnectRule(rule: IdleReconnectRule): void {
    const rest = loadIdleReconnectRules().filter(item => item.characterId !== rule.characterId);
    saveRules([...rest, rule]);
}

export function removeIdleReconnectRule(id: string): void {
    saveRules(loadIdleReconnectRules().filter(item => item.id !== id));
}

/** 記一次觸發（本地觸發或服務端觸發回端合併時都呼叫）。 */
export function markIdleReconnectFired(id: string, firedAtMs: number): void {
    const rules = loadIdleReconnectRules();
    const rule = rules.find(item => item.id === id);
    if (!rule) return;
    if (!rule.lastFiredAt || firedAtMs > rule.lastFiredAt) {
        rule.lastFiredAt = firedAtMs;
        rule.consecutiveCount = Math.min(IDLE_RECONNECT_MAX_CONSECUTIVE, rule.consecutiveCount + 1);
        saveRules(rules);
    }
}

/** 使用者停止了當前這次冷場生成：不計入連發，只推遲下一次嘗試。 */
export function suppressIdleReconnectUntil(id: string, untilMs: number): IdleReconnectRule | null {
    const rules = loadIdleReconnectRules();
    const rule = rules.find(item => item.id === id);
    if (!rule) return null;
    rule.suppressedUntil = Math.max(rule.suppressedUntil ?? 0, untilMs);
    saveRules(rules);
    return rule;
}

/** 使用者在該會話發了訊息：連發計數清零。返回被重置的規則（用於重掛預約）。 */
export function resetIdleReconnectForSession(sessionId: string): IdleReconnectRule | null {
    const rules = loadIdleReconnectRules();
    const rule = rules.find(item => item.sessionId === sessionId);
    if (!rule) return null;
    if (rule.consecutiveCount !== 0) {
        rule.consecutiveCount = 0;
    }
    rule.suppressedUntil = undefined;
    saveRules(rules);
    return rule;
}
