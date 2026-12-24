// lib/usage-log.ts
// 用量紀錄：每次模型請求完成後寫一筆（環形 50 筆，KV 鍵 float_usage_log_v1），
// 並暫存「最近一次回覆的實際模型與 token 用量」供聊天室落到訊息上。
// 刻意不登記進備份分類：與底層呼叫日誌一樣落在「快取與未分類資料」。

import { kvGet, kvSet, kvRemove } from "./kv-db";
import { explainProviderError, rawErrorMessage, settingsPageForMessage } from "./provider-error-text";

export type TokenUsage = { prompt?: number; completion?: number; total?: number };
export type ResponseMeta = { model?: string; usage?: TokenUsage };
export type UsageLogResult = "ok" | "empty" | "fail";

export type UsageLogEntry = {
    /** 完成時間（毫秒） */
    t: number;
    /** 角色名 */
    c?: string;
    /** 回應實際回傳的模型（缺少時為設定的模型） */
    m?: string;
    p?: number;
    o?: number;
    /** 送出的提示詞字元數 */
    l: number;
    r: UsageLogResult;
    /** 失敗／空白原因 */
    e?: string;
};

export const USAGE_LOG_KEY = "float_usage_log_v1";
export const USAGE_LOG_UPDATED_EVENT = "float-usage-log-updated";
const USAGE_LOG_MAX = 50;

let cache: UsageLogEntry[] | null = null;

function load(): UsageLogEntry[] {
    if (cache) return cache;
    try {
        const raw = typeof window !== "undefined" ? kvGet(USAGE_LOG_KEY) : null;
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        cache = Array.isArray(parsed) ? (parsed as UsageLogEntry[]).slice(-USAGE_LOG_MAX) : [];
    } catch {
        cache = [];
    }
    return cache;
}

export function getUsageLog(): UsageLogEntry[] {
    return load();
}

export function clearUsageLog(): void {
    cache = [];
    try { kvRemove(USAGE_LOG_KEY); } catch { /* 日誌失敗不影響主流程 */ }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(USAGE_LOG_UPDATED_EVENT));
}

export function pushUsageLog(entry: UsageLogEntry): void {
    try {
        const list = load();
        list.push(entry);
        if (list.length > USAGE_LOG_MAX) list.splice(0, list.length - USAGE_LOG_MAX);
        kvSet(USAGE_LOG_KEY, JSON.stringify(list));
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(USAGE_LOG_UPDATED_EVENT));
    } catch { /* 日誌失敗不影響主流程 */ }
}

// ── 最近一次送出的拆分（人設／記憶／聊天紀錄／世界書各約多少 token）──
// 在私聊組好提示詞時寫一份，只留最新一筆（KV 鍵 float_prompt_split_v1，快取，不進備份）。

export type PromptSplit = { t: number; c?: string; persona: number; memory: number; history: number; worldBook: number; other: number };
export const PROMPT_SPLIT_KEY = "float_prompt_split_v1";

export function savePromptSplit(split: PromptSplit): void {
    try {
        kvSet(PROMPT_SPLIT_KEY, JSON.stringify(split));
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(USAGE_LOG_UPDATED_EVENT));
    } catch { /* 日誌失敗不影響主流程 */ }
}

export function loadPromptSplit(): PromptSplit | null {
    try {
        const raw = typeof window !== "undefined" ? kvGet(PROMPT_SPLIT_KEY) : null;
        const parsed = raw ? JSON.parse(raw) as PromptSplit : null;
        return parsed && typeof parsed.t === "number" ? parsed : null;
    } catch {
        return null;
    }
}

// ── 回應資訊擷取 ──────────────────────────────────────────

function num(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function str(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function rec(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function usageFrom(raw: unknown): TokenUsage | undefined {
    const u = rec(raw);
    if (!u) return undefined;
    const prompt = num(u.prompt_tokens) ?? num(u.input_tokens) ?? num(u.promptTokenCount);
    const completion = num(u.completion_tokens) ?? num(u.output_tokens) ?? num(u.candidatesTokenCount);
    const total = num(u.total_tokens) ?? num(u.totalTokenCount);
    if (prompt === undefined && completion === undefined && total === undefined) return undefined;
    return { prompt, completion, total };
}

/** 從單次（非流式）回應主體讀實際模型與用量（OpenAI 相容／Anthropic／Gemini 皆適用）。 */
export function metaFromResponse(data: unknown): ResponseMeta {
    const d = rec(data);
    if (!d) return {};
    return {
        model: str(d.model) ?? str(d.modelVersion),
        usage: usageFrom(d.usage) ?? usageFrom(d.usageMetadata),
    };
}

/**
 * 流式擷取器：每個 SSE 資料塊餵一次，只讀已有欄位，不改請求參數。
 * OpenAI 相容：model 在各塊、usage 在最後一塊（供應商未回則沒有）；
 * Anthropic：message_start 帶 model 與 input_tokens，message_delta 帶 output_tokens；
 * Gemini：modelVersion 與 usageMetadata。
 */
export function createStreamMetaCollector(): { push: (chunk: unknown) => void; result: () => ResponseMeta } {
    let model: string | undefined;
    let usage: TokenUsage | undefined;
    return {
        push(chunk) {
            const d = rec(chunk);
            if (!d) return;
            const message = rec(d.message);
            model = str(d.model) ?? str(message?.model) ?? str(d.modelVersion) ?? model;
            const next = usageFrom(d.usage) ?? usageFrom(message?.usage) ?? usageFrom(d.usageMetadata);
            if (next) {
                usage = {
                    prompt: next.prompt ?? usage?.prompt,
                    completion: next.completion ?? usage?.completion,
                    total: next.total ?? usage?.total,
                };
            }
        },
        result: () => ({ model, usage }),
    };
}

/** 補齊缺漏的 total（Anthropic 只回輸入／輸出）。 */
function finalizeUsage(usage?: TokenUsage): TokenUsage | undefined {
    if (!usage) return undefined;
    if (usage.total === undefined && usage.prompt !== undefined && usage.completion !== undefined) {
        return { ...usage, total: usage.prompt + usage.completion };
    }
    return usage;
}

// ── 最近一次回覆資訊（依 sessionId 暫存，取用即清）──────────────

const lastMetaBySession = new Map<string, ResponseMeta & { at: number; tool?: boolean }>();
/** 上一輪是工具回合、還沒被取用、又在這段時間內：只呼叫工具沒有文字的回合，用量併進下一則回覆。 */
const META_MERGE_WINDOW_MS = 10 * 60 * 1000;

function addTokens(a?: number, b?: number): number | undefined {
    return a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
}

export function noteResponseMeta(sessionId: string | undefined, meta: ResponseMeta, tool = false): void {
    if (!sessionId) return;
    const now = Date.now();
    let usage = finalizeUsage(meta.usage);
    const pending = lastMetaBySession.get(sessionId);
    if (pending?.tool && pending.usage && now - pending.at < META_MERGE_WINDOW_MS) {
        usage = {
            prompt: addTokens(pending.usage.prompt, usage?.prompt),
            completion: addTokens(pending.usage.completion, usage?.completion),
            total: addTokens(pending.usage.total, usage?.total),
        };
    }
    lastMetaBySession.set(sessionId, { model: meta.model ?? pending?.model, usage, at: now, tool });
}

export function takeResponseMeta(sessionId: string): ResponseMeta | undefined {
    const meta = lastMetaBySession.get(sessionId);
    lastMetaBySession.delete(sessionId);
    if (!meta || Date.now() - meta.at >= META_MERGE_WINDOW_MS) return undefined;
    return { model: meta.model, usage: meta.usage };
}

// ── 請求完成時記帳 ──────────────────────────────────────

/** 送出內容的字元數（只數文字，不序列化圖片等多模態內容）。 */
export function countPromptChars(messages: { content: unknown }[]): number {
    let total = 0;
    for (const message of messages) {
        const content = message.content;
        if (typeof content === "string") {
            total += content.length;
        } else if (Array.isArray(content)) {
            for (const part of content) {
                const text = rec(part)?.text;
                if (typeof text === "string") total += text.length;
            }
        }
    }
    return total;
}

/** 失敗原因（短句）。kind 為 empty 時代表模型回傳空白。 */
export function describeRequestFailure(error: unknown): { kind: "empty" | "fail"; reason: string } {
    const name = error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";
    const message = rawErrorMessage(error);
    if (/blockReason:|finishReason: (content_filter|SAFETY|PROHIBITED|BLOCKLIST)/i.test(message)) {
        return { kind: "empty", reason: "內容被模型過濾" };
    }
    if (/empty content|沒有解析到文本/.test(message)) return { kind: "empty", reason: "模型回傳空白" };
    if (name === "AbortError" || /超時|timeout|timed out/i.test(message)) return { kind: "fail", reason: "連線逾時" };
    const status = message.match(/Error (\d{3})\b/)?.[1];
    if (status) {
        const code = Number(status);
        const hint = code === 401 || code === 403 ? "金鑰無效或沒有權限"
            : code === 404 ? "找不到模型或網址"
            : code === 402 ? "額度不足"
            : code === 429 ? "請求過多或額度不足"
            : code >= 500 ? "服務端錯誤"
            : "請求被拒絕";
        return { kind: "fail", reason: `${hint}（${status}）` };
    }
    if (/Network Error|Failed to fetch|Load failed|NetworkError|網路/i.test(message)) return { kind: "fail", reason: "網路連線失敗" };
    const firstLine = message.split("\n")[0].trim();
    return { kind: "fail", reason: firstLine ? firstLine.slice(0, 60) : "未知錯誤" };
}

/** 給使用者看的失敗說明：發生什麼＋怎麼解決；認不得的就用短句原因。 */
export function explainRequestFailure(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error ?? "");
    if (settingsPageForMessage(message)) return message;
    return explainProviderError(error) ?? describeRequestFailure(error).reason;
}

/** 給使用者看的單行說明（聊天室錯誤提示用）。 */
export function formatFailureLine(error: unknown): string {
    const { kind } = describeRequestFailure(error);
    const reason = explainRequestFailure(error);
    return kind === "empty" ? `沒有收到回覆：${reason}` : `回覆失敗：${reason}`;
}

/** 本體回覆下方的單行說明：模型名，開啟「顯示 token 數」時再接用量。沒有資料回傳 null。 */
export function formatMetaLine(meta: ResponseMeta | undefined, showTokens: boolean): string | null {
    if (!meta) return null;
    const parts: string[] = [];
    if (meta.model) parts.push(meta.model);
    const u = meta.usage;
    if (showTokens && u) {
        if (u.prompt !== undefined && u.completion !== undefined) parts.push(`輸入 ${u.prompt}・輸出 ${u.completion}`);
        else if (u.total !== undefined) parts.push(`共 ${u.total} tokens`);
    }
    return parts.length > 0 ? parts.join("　") : null;
}

export function recordUsageSuccess(input: {
    characterName?: string;
    configuredModel?: string;
    meta: ResponseMeta;
    promptChars: number;
    sessionId?: string;
    /** 工具回合（原生工具請求）：只呼叫工具沒文字時，用量併進下一則回覆 */
    tool?: boolean;
}): void {
    const usage = finalizeUsage(input.meta.usage);
    const model = input.meta.model ?? input.configuredModel;
    noteResponseMeta(input.sessionId, { model, usage }, input.tool);
    pushUsageLog({
        t: Date.now(),
        c: input.characterName,
        m: model,
        p: usage?.prompt,
        o: usage?.completion,
        l: input.promptChars,
        r: "ok",
    });
}

export function recordUsageFailure(input: {
    characterName?: string;
    configuredModel?: string;
    promptChars: number;
    error: unknown;
}): void {
    const { kind, reason } = describeRequestFailure(input.error);
    pushUsageLog({
        t: Date.now(),
        c: input.characterName,
        m: input.configuredModel,
        l: input.promptChars,
        r: kind === "empty" ? "empty" : "fail",
        e: reason,
    });
}
