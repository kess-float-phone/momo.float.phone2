// 短期上下文範圍：自動調整（跟著記憶整理走）或自訂（最近幾則）。
//
// 自動調整：已整理進長期記憶的原文不再整段送，只留最近幾則接話（summarizedRawTail），
// 較早的內容靠記憶找回；另有安全上限，整理一直沒跑時累積的大量原文也不會把請求撐爆。
// 自訂範圍：最近 N 則（含已整理過的），預設 500，可調 10–5000。
// 兩種模式都還受短期記憶 token 預算這道硬上限管。

import type { MemoryConfig } from "./memory-types";

export const DEFAULT_CONTEXT_MESSAGE_LIMIT = 500;
export const MIN_CONTEXT_MESSAGE_LIMIT = 10;
export const MAX_CONTEXT_MESSAGE_LIMIT = 5000;
/** 自動調整模式的安全上限：整理正常時水位之後通常只有一兩百則 */
export const ADAPTIVE_CONTEXT_SAFETY_CAP = 500;

/** 改版前的短期預算預設；還是這個數（或沒設定）才換成新預設 */
export const LEGACY_SHORT_TERM_TOKEN_BUDGET = 100000;
export const DEFAULT_SHORT_TERM_TOKEN_BUDGET = 24000;

export type ContextRangeMode = "adaptive" | "manual";

export function clampContextMessageLimit(value: unknown): number {
    const parsed = typeof value === "number" && Number.isFinite(value)
        ? Math.round(value)
        : DEFAULT_CONTEXT_MESSAGE_LIMIT;
    return Math.max(MIN_CONTEXT_MESSAGE_LIMIT, Math.min(MAX_CONTEXT_MESSAGE_LIMIT, parsed));
}

/** 「整理過的聊天不再整段送」開著＝自動調整；關掉＝自訂範圍。沿用同一個設定，不另起一份。 */
export function resolveContextRangeMode(config: Pick<MemoryConfig, "skipSummarizedRaw">): ContextRangeMode {
    return config.skipSummarizedRaw === false ? "manual" : "adaptive";
}

/** 這次最多讀幾則對話：自訂範圍用使用者設的數，自動調整用安全上限。 */
export function resolveContextHistoryLimit(config: Pick<MemoryConfig, "skipSummarizedRaw" | "contextMessageLimit">): number {
    return resolveContextRangeMode(config) === "manual"
        ? clampContextMessageLimit(config.contextMessageLimit)
        : ADAPTIVE_CONTEXT_SAFETY_CAP;
}

/**
 * 依時間排好的短期素材（live 是還留著的索引，舊到新）裡，只留最近 limit 則對話；
 * 比第 limit 則更早的素材（含跨 App 動態）一併不送，範圍從那則對話開始。
 */
export function limitLiveByHistoryCount<T extends { kind: string }>(
    pool: T[],
    live: number[],
    limit: number,
): number[] {
    if (!(limit > 0)) return live;
    let seen = 0;
    for (let i = live.length - 1; i >= 0; i -= 1) {
        if (pool[live[i]].kind !== "history") continue;
        seen += 1;
        if (seen === limit) return live.slice(i);
    }
    return live;
}

/**
 * 一次性遷移（讀取時套用，做過就記旗標）：
 * - 短期預算沒設定或還是舊預設 100,000 → 換成新預設；改過的數字原樣保留。
 *   之前選「整理過的也全部送」的人不動預算（他們要的就是送得多）。
 * - 之前關掉「整理過的聊天不再整段送」的人（要全部原文）→ 自訂範圍給最大值，維持原本的量；
 *   已經有自訂則數的不動。
 * 回傳 null 表示不用改。
 */
export function migrateContextRange(stored: Partial<MemoryConfig>): Partial<MemoryConfig> | null {
    if (stored.contextRangeMigrated === true) return null;
    const patch: Partial<MemoryConfig> = { contextRangeMigrated: true };
    const sendsAllRaw = stored.skipSummarizedRaw === false;
    if (!sendsAllRaw && (stored.shortTermTokenBudget === undefined || stored.shortTermTokenBudget === LEGACY_SHORT_TERM_TOKEN_BUDGET)) {
        patch.shortTermTokenBudget = DEFAULT_SHORT_TERM_TOKEN_BUDGET;
    }
    // 沒存過預算的話合併時會拿到新預設 24k，這裡寫回舊預設，維持原本的量
    if (sendsAllRaw && stored.shortTermTokenBudget === undefined) patch.shortTermTokenBudget = LEGACY_SHORT_TERM_TOKEN_BUDGET;
    if (sendsAllRaw && stored.contextMessageLimit === undefined) {
        patch.contextMessageLimit = MAX_CONTEXT_MESSAGE_LIMIT;
    }
    return patch;
}
