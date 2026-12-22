// lib/anthropic-sampling.ts
// Anthropic 原生端點的取樣參數（temperature / top_p / top_k）相容處理：
// - 新模型（Opus 4.7 以後、Sonnet 5 以後、Haiku 5.5、Fable、Mythos）送這些參數會回 400，
//   所以只對名單裡的舊模型送；不認得的模型一律不送。
// - 舊的 4.x 模型 temperature 和 top_p 一起送也會被拒，只送其中一個。
// - 真的被 400 擋下、錯誤訊息提到這些參數時，拿掉重送一次。

export const ANTHROPIC_SAMPLING_KEYS = ["temperature", "top_p", "top_k"] as const;

/** 4.x 裡仍接受取樣參數的版本（家族 → 小版本；opus-4 / sonnet-4 沒寫小版本算 0） */
const SAMPLING_4X: Record<string, ReadonlySet<string>> = {
    opus: new Set(["0", "1", "5", "6"]),
    sonnet: new Set(["0", "5", "6"]),
    haiku: new Set(["5"]),
};

/** 這個模型還接受 temperature / top_p / top_k 嗎（只認名單裡的舊模型，其他一律當不接受） */
export function anthropicAcceptsSampling(modelId: string | undefined | null): boolean {
    const id = (modelId ?? "").trim().toLowerCase();
    if (!id) return false;
    // Claude 2 / Instant / 3 / 3.5 / 3.7（claude-3-5-sonnet、claude-3-haiku…）
    if (/claude-(?:instant|2|3)(?![\d])/.test(id)) return true;
    if (/claude-(?:opus|sonnet|haiku)-3(?![\d])/.test(id)) return true;
    // 小版本可以寫成 4-5 或 4.5（claude-sonnet-4.5、claude-opus-4.1）
    const match = /claude-(opus|sonnet|haiku)-4(?:[-.](\d)(?!\d))?(?![\d.])/.exec(id);
    if (!match) return false;
    return SAMPLING_4X[match[1]]?.has(match[2] ?? "0") ?? false;
}

/**
 * 依模型整理 Anthropic 請求的取樣參數（直接改 body）：
 * 不接受的模型全部拿掉；接受的只留 temperature 或 top_p 其中一個（有 temperature 就用它），top_k 照留。
 */
export function applyAnthropicSampling(body: Record<string, unknown>, modelId: string | undefined | null): void {
    if (!anthropicAcceptsSampling(modelId)) {
        for (const key of ANTHROPIC_SAMPLING_KEYS) delete body[key];
        return;
    }
    if (body.temperature !== undefined && body.top_p !== undefined) delete body.top_p;
}

const SAMPLING_PARAM = String.raw`(?:temperature|top_p|top_k|sampling param\w*)`;
const SAMPLING_PROBLEM = String.raw`(?:not supported|unsupported|cannot|can't|only one|deprecated|invalid|not allowed|not permitted|may only|must be|not compatible|incompatible|or unset)`;
/** 參數名和「不支援／不能／只能一個／只能是某值／不相容／已棄用／無效」在 80 字內一起出現，才算在抱怨取樣參數 */
const SAMPLING_ERROR_RE = new RegExp(
    `${SAMPLING_PARAM}[\\s\\S]{0,80}?${SAMPLING_PROBLEM}|${SAMPLING_PROBLEM}[\\s\\S]{0,80}?${SAMPLING_PARAM}`,
    "i",
);

/** 400 的錯誤訊息是不是在抱怨取樣參數 */
export function isAnthropicSamplingError(status: number, errorText: string): boolean {
    return status === 400 && SAMPLING_ERROR_RE.test(errorText);
}

/** 拿掉取樣參數後的新 body；本來就沒有這些參數時回傳 null（不必重送） */
export function stripAnthropicSampling(body: Record<string, unknown>): Record<string, unknown> | null {
    if (!ANTHROPIC_SAMPLING_KEYS.some(key => key in body)) return null;
    const next = { ...body };
    for (const key of ANTHROPIC_SAMPLING_KEYS) delete next[key];
    return next;
}

/**
 * 送出 Anthropic 請求；被 400 擋下且錯誤訊息提到取樣參數時，拿掉這些參數重送一次。
 * send 接收 body 並回傳 Response（方便測試注入）；重送後的結果照原樣回傳，不再重試。
 */
export async function sendWithAnthropicSamplingRetry(
    body: Record<string, unknown>,
    send: (body: Record<string, unknown>) => Promise<Response>,
): Promise<Response> {
    const res = await send(body);
    if (res.status !== 400) return res;
    const stripped = stripAnthropicSampling(body);
    if (!stripped) return res;
    const errorText = await res.clone().text().catch(() => "");
    if (!isAnthropicSamplingError(res.status, errorText)) return res;
    console.warn("[anthropic] 取樣參數被拒，拿掉 temperature/top_p/top_k 重送一次");
    return send(stripped);
}
