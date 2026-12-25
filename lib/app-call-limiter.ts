// 第三方程式碼（遊戲、自訂 App、插件）呼叫模型的上限：同時幾個、一段時間內幾次。
// 只管次數，不管內容；超過就直接拒絕，讓對方的程式自己處理錯誤，不會悄悄排隊越積越多。

export type CallLimitRule = {
    /** 同一個來源同時進行中的呼叫上限 */
    maxConcurrent: number;
    /** 一個時間窗內的呼叫上限 */
    maxPerWindow: number;
    windowMs: number;
};

export type CallLimitResult =
    | { ok: true; release: () => void }
    | { ok: false; reason: "busy" | "rate" };

export type CallLimiter = {
    tryAcquire: (key: string) => CallLimitResult;
};

export function createCallLimiter(rule: CallLimitRule, now: () => number = () => Date.now()): CallLimiter {
    const running = new Map<string, number>();
    const history = new Map<string, number[]>();
    return {
        tryAcquire(key: string): CallLimitResult {
            const t = now();
            const recent = (history.get(key) ?? []).filter(stamp => t - stamp < rule.windowMs);
            history.set(key, recent);
            if ((running.get(key) ?? 0) >= rule.maxConcurrent) return { ok: false, reason: "busy" };
            if (recent.length >= rule.maxPerWindow) return { ok: false, reason: "rate" };
            recent.push(t);
            running.set(key, (running.get(key) ?? 0) + 1);
            let released = false;
            return {
                ok: true,
                release: () => {
                    if (released) return;
                    released = true;
                    const left = (running.get(key) ?? 1) - 1;
                    if (left > 0) running.set(key, left);
                    else running.delete(key);
                },
            };
        },
    };
}

export function describeCallLimit(reason: "busy" | "rate", rule: CallLimitRule): string {
    if (reason === "busy") return `上一個模型請求還沒結束（同時最多 ${rule.maxConcurrent} 個）。`;
    const minutes = Math.max(1, Math.round(rule.windowMs / 60000));
    return `模型請求太頻繁：每 ${minutes} 分鐘最多 ${rule.maxPerWindow} 次，請稍後再試。`;
}

/** 包一層：拿到名額才執行，結束（成功或失敗）都歸還。 */
export async function runWithCallLimit<T>(
    limiter: CallLimiter,
    rule: CallLimitRule,
    key: string,
    task: () => Promise<T>,
): Promise<T> {
    const slot = limiter.tryAcquire(key);
    if (!slot.ok) throw new Error(describeCallLimit(slot.reason, rule));
    try {
        return await task();
    } finally {
        slot.release();
    }
}

/**
 * 遊戲等宿主回應多久。模型要等的時間跟引擎一樣長（500 秒逾時）：以前一律 45 秒，
 * 模型寫比較久時遊戲先當成失敗，可是那次照樣算錢、寫好的內容也丟掉。
 */
export function gameBridgeTimeoutMs(action: string): number {
    return action === "callLLM" || action === "callGlobalLLM" ? 510_000 : 45_000;
}

export const GAME_LLM_LIMIT: CallLimitRule = { maxConcurrent: 2, maxPerWindow: 40, windowMs: 10 * 60_000 };
export const CUSTOM_APP_AI_LIMIT: CallLimitRule = { maxConcurrent: 2, maxPerWindow: 30, windowMs: 10 * 60_000 };
export const PLUGIN_AI_LIMIT: CallLimitRule = { maxConcurrent: 1, maxPerWindow: 20, windowMs: 10 * 60_000 };
/** 自訂 App 單次請求的輸出上限（tokens） */
export const CUSTOM_APP_MAX_TOKENS_CAP = 4096;

export const gameLlmLimiter = createCallLimiter(GAME_LLM_LIMIT);
export const customAppAiLimiter = createCallLimiter(CUSTOM_APP_AI_LIMIT);
export const pluginAiLimiter = createCallLimiter(PLUGIN_AI_LIMIT);

/** 遊戲寫進角色記憶的事件：每局每 10 分鐘最多 20 筆，摘要最長 1500 字。 */
export const GAME_EVENT_LIMIT: CallLimitRule = { maxConcurrent: 1_000, maxPerWindow: 20, windowMs: 10 * 60_000 };
export const GAME_EVENT_SUMMARY_MAX = 1500;
export const gameEventLimiter = createCallLimiter(GAME_EVENT_LIMIT);
