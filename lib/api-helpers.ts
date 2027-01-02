// lib/api-helpers.ts
// Unified API helpers — single source of truth for provider URL resolution,
// request headers, and response parsing. All LLM-calling modules should use these.

import { savingBlocked } from "./save-gate";
import { geminiBlockedMessage, geminiSafetySettings, isGeminiSafetyReason } from "./gemini-safety";
import type { ApiConfig } from "./settings-types";
import { pushApiLog } from "./api-log-store";
import { withoutSecrets } from "./plain-error";
import { noteLlmRequest } from "./llm-activity";
import { withThinkingLevel, withThinkingRoom } from "./thinking-level";
import { LlmStreamBrokenError, canStream, notePlainResult, noteStreamRejected, readLlmJson, streamKey } from "./llm-stream-collect";
import type { LlmProviderKind } from "./llm-provider-adapter";
import { applyAnthropicSampling, sendWithAnthropicSamplingRetry } from "./anthropic-sampling";
import { MISSING_API_KEY_MESSAGE, MISSING_API_URL_MESSAGE, explainProviderError } from "./provider-error-text";

const SIMPLE_ANTHROPIC_AUTO_MAX_TOKENS = 8192;

/**
 * Resolve the base URL for an API config.
 * Priority: user-configured baseUrl > provider default.
 * Supports all 11 UI providers + Custom (relies on baseUrl field).
 */
export function determineBaseUrl(config: { provider: string; baseUrl?: string }): string {
    if (config.baseUrl) return config.baseUrl;
    switch (config.provider) {
        case "OpenAI":      return "https://api.openai.com/v1";
        case "Anthropic":   return "https://api.anthropic.com/v1";
        case "Google":      return "https://generativelanguage.googleapis.com/v1beta";
        case "DeepSeek":    return "https://api.deepseek.com/v1";
        case "Groq":        return "https://api.groq.com/openai/v1";
        case "OpenRouter":  return "https://openrouter.ai/api/v1";
        case "Moonshot":    return "https://api.moonshot.cn/v1";
        case "Zhipu":       return "https://open.bigmodel.cn/api/paas/v4";
        case "SiliconFlow": return "https://api.siliconflow.cn/v1";
        case "TogetherAI":  return "https://api.together.xyz/v1";
        case "Custom":      return ""; // must be set via baseUrl
        default:            return "";
    }
}

/**
 * Build the chat completions fetch URL for a given base URL.
 * Most providers use the OpenAI-compatible `/chat/completions` endpoint.
 * Google Gemini uses a different path, handled separately by callers.
 */
export function buildChatCompletionsUrl(baseUrl: string): string {
    if (baseUrl.endsWith("/chat/completions")) return baseUrl;
    return `${baseUrl.replace(/\/$/, "")}/chat/completions`;
}

/**
 * Build request headers for an API config.
 * Handles provider-specific headers (OpenRouter, Anthropic, etc.)
 * and custom proxy/relay sites that use standard Bearer auth.
 */
export function buildRequestHeaders(config: ApiConfig, baseUrl: string): Record<string, string> {
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    };

    if (isNativeAnthropicApi(config)) {
        // Native Anthropic API uses x-api-key
        headers["x-api-key"] = config.apiKey;
        headers["anthropic-version"] = "2023-06-01";
        // 瀏覽器直連要帶這個，官方才回 CORS 放行標頭；中轉站禁止帶（它的 CORS 多半不收沒見過的標頭）
        headers["anthropic-dangerous-direct-browser-access"] = "true";
    } else {
        // All others (including Anthropic via proxy/relay) use Bearer token
        headers["Authorization"] = `Bearer ${config.apiKey}`;
    }

    // OpenRouter requires referer headers
    if (baseUrl.includes("openrouter.ai")) {
        headers["HTTP-Referer"] = "https://aivirtualphone.local";
        headers["X-Title"] = "AI Virtual Phone";
    }

    return headers;
}

/**
 * Check if this provider uses the native Anthropic Messages API format
 * (not OpenAI-compatible chat/completions).
 * Only true for direct Anthropic API — proxies/relays that wrap Anthropic
 * behind OpenAI-compatible endpoints should use Custom provider + baseUrl.
 */
export function isNativeAnthropicApi(config: ApiConfig): boolean {
    return config.provider === "Anthropic" && !config.baseUrl;
}

/**
 * Check if this provider uses the native Google Gemini API format.
 * Only true for direct Google API — proxies that wrap Gemini behind
 * OpenAI-compatible endpoints should use Custom provider + baseUrl.
 */
export function isNativeGoogleApi(config: ApiConfig): boolean {
    // 之前要求 baseUrl 必須為空才認為是原生 Gemini，這導致中轉站（如 dzzi.ai 暴露的 /v1beta 端點）
    // 沒法被識別成原生 Gemini，只能走 OpenAI 相容路徑，進而 thoughtSignature 丟失、多輪工具呼叫失敗。
    // 現在只要 provider=Google 就走原生 Gemini 協議；使用者填的 baseUrl 由 determineBaseUrl 處理。
    return config.provider === "Google";
}

/** simpleLLMCall 沒給中止訊號時最多等多久 */
const SIMPLE_CALL_HANG_TIMEOUT_MS = 10 * 60_000;

/**
 * Send a simple LLM request (single user message) and return the text response.
 * Used by summarizer, moments-engine, and other non-chat LLM calls.
 * Handles all provider formats automatically.
 */
export async function simpleLLMCall(
    config: ApiConfig,
    messages: { role: string; content: string }[],
    options?: { temperature?: number; max_tokens?: number; signal?: AbortSignal; label?: string },
    /** status：對方回的 HTTP 狀態（連不上就沒有） */
    /** notSent：設定不齊或被省錢模式擋下，根本沒送出去 */
): Promise<{ content: string | null; error?: string; finishReason?: string; wasTruncated?: boolean; status?: number; rawError?: string; notSent?: true }> {
    const baseUrl = determineBaseUrl(config);
    if (!baseUrl || !config.apiKey) {
        return { content: null, error: baseUrl ? MISSING_API_KEY_MESSAGE : MISSING_API_URL_MESSAGE, notSent: true };
    }
    const blocked = savingBlocked();
    if (blocked) return { content: null, error: blocked, notSent: true };

    const headers = buildRequestHeaders(config, baseUrl);
    const temperature = options?.temperature ?? 0.7;
    const max_tokens = withThinkingRoom(options?.max_tokens, config);
    // 沒給中止訊號的（背景整理）：對方一直不回也不能永遠佔著，10 分鐘就算失敗
    const hang = options?.signal ? null : new AbortController();
    const hangTimer = hang ? setTimeout(() => hang.abort(new Error("等太久沒有回應")), SIMPLE_CALL_HANG_TIMEOUT_MS) : null;
    const signal = options?.signal ?? hang?.signal;

    try {
        let fetchUrl: string;
        let body: string;
        // 邊收邊等：iPhone 太久收不到資料會切斷（見 llm-stream-collect.ts）
        let kind: LlmProviderKind;
        let key: string;
        let stream: boolean;
        // Anthropic 原生端點：取樣參數依模型整理，被 400 擋下時拿掉重送一次
        let anthropicBody: Record<string, unknown> | null = null;

        if (isNativeAnthropicApi(config)) {
            // Anthropic Messages API
            fetchUrl = `${baseUrl.replace(/\/$/, "")}/messages`;
            const anthropicMessages = messages
                .filter(m => m.role !== "system")
                .map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
            const systemText = messages.filter(m => m.role === "system" && m.content).map(m => m.content).join("\n\n");
            anthropicBody = {
                model: config.defaultModel,
                messages: anthropicMessages,
                ...(systemText ? { system: systemText } : {}),
                temperature,
                // Anthropic requires max_tokens. Keep this helper aligned with
                // the main chat engine instead of silently capping output low.
                max_tokens: max_tokens ?? SIMPLE_ANTHROPIC_AUTO_MAX_TOKENS,
            };
            applyAnthropicSampling(anthropicBody, config.defaultModel);
            anthropicBody = withThinkingLevel(anthropicBody, "anthropic", config);
            kind = "anthropic";
            key = streamKey(fetchUrl, config.defaultModel);
            stream = canStream(key);
            if (stream) anthropicBody.stream = true;
            body = JSON.stringify(anthropicBody);
        } else if (isNativeGoogleApi(config)) {
            // Google Gemini API
            const modelUrl = `${baseUrl.replace(/\/$/, "")}/models/${config.defaultModel}`;
            kind = "gemini";
            key = streamKey(modelUrl, config.defaultModel);
            stream = canStream(key);
            fetchUrl = stream ? `${modelUrl}:streamGenerateContent?alt=sse&key=${config.apiKey}` : `${modelUrl}:generateContent?key=${config.apiKey}`;
            // Remove Authorization header for Gemini (uses URL key)
            delete headers["Authorization"];
            const parts = messages.map(m => ({
                role: m.role === "assistant" ? "model" : "user",
                parts: [{ text: m.content }],
            }));
            // 原本不送 safetySettings（交給官方預設）；API 設定選了門檻才送
            const safetySettings = geminiSafetySettings(config, undefined);
            body = JSON.stringify(withThinkingLevel({
                contents: parts,
                generationConfig: {
                    temperature,
                    ...(max_tokens ? { maxOutputTokens: max_tokens } : {}),
                },
                ...(safetySettings ? { safetySettings } : {}),
            }, "gemini", config));
        } else {
            // OpenAI-compatible (all others including proxies/relays/custom)
            fetchUrl = buildChatCompletionsUrl(baseUrl);
            kind = "openai-compatible";
            key = streamKey(fetchUrl, config.defaultModel);
            stream = canStream(key);
            body = JSON.stringify(withThinkingLevel({
                model: config.defaultModel,
                messages,
                temperature,
                ...(max_tokens ? { max_tokens } : {}),
                ...(stream ? { stream: true } : {}),
            }, "openai-compatible", config));
        }

        const bodySize = body.length;
        const bodyTokenEstimate = Math.ceil(bodySize / 3);
        console.log("[simpleLLMCall] Request:", { url: fetchUrl.slice(0, 80), bodySize, bodyTokenEstimate, model: config.defaultModel });

        noteLlmRequest();
        const res = anthropicBody
            ? await sendWithAnthropicSamplingRetry(anthropicBody, next => fetch(fetchUrl, { method: "POST", headers, body: JSON.stringify(next), signal }))
            : await fetch(fetchUrl, { method: "POST", headers, body, signal });

        if (!res.ok) {
            const errRaw = await res.text().catch(() => "");
            if (stream) noteStreamRejected(key, res.status, errRaw);
            else notePlainResult(key, false);
            // 有的服務會把收到的金鑰寫在錯誤裡：進記錄和畫面前先遮掉
            const errText = withoutSecrets(errRaw, config.apiKey);
            console.warn("[simpleLLMCall] API error:", res.status, errText.slice(0, 300));
            pushApiLog({
                characterName: options?.label,
                source: "background",
                model: config.defaultModel,
                messages: messages.map(m => ({ role: m.role, content: m.content })),
                rawResponse: `[API 錯誤 ${res.status}] ${errText.slice(0, 2000)}`,
            });
            const rawError = `API 錯誤 ${res.status}: ${errText.slice(0, 2000)}`;
            return { content: null, error: explainProviderError(rawError) ?? rawError.slice(0, 220), status: res.status, rawError };
        }

        const data = stream ? await readLlmJson(res, kind, key, signal) : await res.json();
        if (!stream) notePlainResult(key, true);

        // Extract content — try multiple response formats for maximum compatibility
        const content = extractLLMContent(data, config.provider);
        const finishReason = extractFinishReason(data);
        const wasTruncated = isTruncationFinishReason(finishReason);
        pushApiLog({
            characterName: options?.label,
            source: "background",
            model: config.defaultModel,
            messages: messages.map(m => ({ role: m.role, content: m.content })),
            rawResponse: content ?? describeEmptyLLMResponse(data, finishReason, wasTruncated, config),
            usage: extractUsage(data),
        });
        if (!content) {
            console.warn("[simpleLLMCall] Empty response. Keys:", JSON.stringify(Object.keys(data || {})),
                "Full:", JSON.stringify(data).slice(0, 500));
            return { content: null, error: friendlyEmptyReason(data, finishReason, describeEmptyLLMResponse(data, finishReason, wasTruncated, config)), finishReason, wasTruncated, status: res.status };
        }

        return { content, finishReason, wasTruncated };
    } catch (err) {
        const failText = withoutSecrets(err instanceof Error ? err.message : String(err), config.apiKey);
        console.warn("[simpleLLMCall] fetch error:", failText);
        pushApiLog({
            characterName: options?.label,
            source: "background",
            model: config.defaultModel,
            messages: messages.map(m => ({ role: m.role, content: m.content })),
            rawResponse: `[請求失敗] ${failText}`,
        });
        if (err instanceof LlmStreamBrokenError) return { content: null, error: err.message };
        return { content: null, error: explainProviderError(err) ?? `請求失敗: ${failText}` };
    } finally {
        if (hangTimer) clearTimeout(hangTimer);
    }
}

export function extractUsage(data: Record<string, unknown>): { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined {
    if (!data) return undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    const usage = d?.usage ?? d?.output?.usage ?? d?.usageMetadata ?? d?.candidates?.[0]?.usageMetadata;
    if (!usage) return undefined;
    return {
        prompt_tokens: usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount,
        completion_tokens: usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount,
        total_tokens: usage.total_tokens ?? usage.totalTokenCount,
    };
}

export function extractFinishReason(data: Record<string, unknown>): string | undefined {
    if (!data) return undefined;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;

    return d?.choices?.[0]?.finish_reason
        ?? d?.stop_reason
        ?? d?.candidates?.[0]?.finishReason
        ?? d?.output?.finish_reason
        ?? d?.finish_reason
        ?? undefined;
}

export function isTruncationFinishReason(reason?: string): boolean {
    if (!reason) return false;
    const normalized = String(reason).trim().toLowerCase();
    return normalized === "length"
        || normalized === "max_tokens"
        || normalized === "max_output_tokens"
        || normalized === "max_completion_tokens";
}

export function isSafetyFinishReason(reason?: string): boolean {
    if (!reason) return false;
    const normalized = String(reason).trim().toLowerCase();
    return normalized.includes("content_filter")
        || normalized.includes("safety")
        || normalized.includes("blocked")
        || normalized.includes("block")
        || normalized.includes("prohibited")
        || normalized.includes("policy");
}

function shortDebugText(value: unknown, limit = 120): string {
    let text = "";
    if (typeof value === "string") text = value;
    else if (value !== undefined && value !== null) {
        try { text = JSON.stringify(value); } catch { text = String(value); }
    }
    text = text.replace(/\s+/g, " ").trim();
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

/** 回空白時給使用者看的一句話；完整診斷留在 API 日誌。 */
function friendlyEmptyReason(data: Record<string, unknown>, finishReason: string | undefined, raw: string): string {
    const block = (data as { promptFeedback?: { blockReason?: string } })?.promptFeedback?.blockReason;
    const gemini = [finishReason, block].find(reason => isGeminiSafetyReason(reason));
    if (gemini) return geminiBlockedMessage(gemini);
    if (isSafetyFinishReason(finishReason)) return "內容被服務商的安全過濾擋下，換個說法再試";
    return explainProviderError(raw) ?? raw;
}

function describeEmptyLLMResponse(
    data: Record<string, unknown>,
    finishReason?: string,
    wasTruncated = false,
    config?: Pick<ApiConfig, "provider" | "defaultModel">
): string {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    const geminiBlock = isGeminiSafetyReason(finishReason) ? finishReason
        : isGeminiSafetyReason(d?.promptFeedback?.blockReason) ? d.promptFeedback.blockReason : undefined;
    const parts = [
        ...(geminiBlock ? [geminiBlockedMessage(String(geminiBlock))] : []),
        "LLM 返回了空內容",
        config?.provider ? `provider=${config.provider}` : "",
        config?.defaultModel ? `model=${config.defaultModel}` : "",
        finishReason ? `finishReason=${finishReason}` : "finishReason=未返回",
    ].filter(Boolean);

    if (wasTruncated) parts.push("原因判斷=輸出被長度上限截斷，模型可能把輸出額度耗盡後沒有留下正文");
    if (isSafetyFinishReason(finishReason)) parts.push("原因判斷=供應商安全過濾或策略攔截導致正文為空");

    const choice = d?.choices?.[0];
    if (choice) {
        const message = choice.message ?? {};
        const messageKeys = message && typeof message === "object" ? Object.keys(message) : [];
        if (messageKeys.length) parts.push(`message欄位=${messageKeys.join(",")}`);
        if (typeof message?.content === "string") parts.push(`content長度=${message.content.length}`);
        if (typeof message?.reasoning_content === "string") parts.push(`reasoning長度=${message.reasoning_content.length}`);
        if (typeof message?.reasoning === "string") parts.push(`reasoning長度=${message.reasoning.length}`);
        if (message?.refusal) parts.push(`refusal=${shortDebugText(message.refusal)}`);
        if (choice.finish_reason && !finishReason) parts.push(`choice.finish_reason=${choice.finish_reason}`);
    }

    const candidate = d?.candidates?.[0];
    if (candidate) {
        if (candidate.finishReason && !finishReason) parts.push(`candidate.finishReason=${candidate.finishReason}`);
        const partsValue = candidate.content?.parts;
        if (Array.isArray(partsValue)) {
            const visibleCount = partsValue.filter((part: unknown) => {
                const item = part && typeof part === "object" ? part as Record<string, unknown> : {};
                return item.thought !== true && item.type !== "thinking" && item.type !== "thought" && typeof item.text === "string" && item.text.trim();
            }).length;
            const thoughtCount = partsValue.length - visibleCount;
            parts.push(`geminiParts=visible:${visibleCount},thought:${thoughtCount}`);
        }
    }

    const promptFeedback = d?.promptFeedback ?? d?.prompt_feedback;
    if (promptFeedback) parts.push(`promptFeedback=${shortDebugText(promptFeedback)}`);
    if (d?.error) parts.push(`providerError=${shortDebugText(d.error)}`);
    parts.push(`返回頂層欄位=${JSON.stringify(Object.keys(data || {}))}`);
    return parts.join("；");
}

/**
 * Extract text content from various API response formats.
 * Supports: OpenAI, Anthropic, Google Gemini, DashScope, simple proxies.
 */
/**
 * Strip AI-hallucinated timestamps. Single source of truth — llm-provider-adapter
 * re-exports this one, and the WeChat assistant runtime keeps a byte-identical copy
 * (tools/weixin-local-assistant/assistant-core.mjs · cleanReplyText).
 *
 * 括號內以完整日期時間開頭的一律剝掉：相容帶秒、時區（Europe/Madrid、UTC+2）、
 * 星期等尾巴與全形括號——prompt 給歷史訊息標註的時間帶時區時，AI 會照格式模仿。
 */
export function stripHallucinatedTimestamps(text: string): string {
    return text
        .replace(/[（(]\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?(?:\s+[^)）]*)?[)）]\s*/g, "")
        .replace(/\(system\s*time\s*[:：][^)]*\)\s*/gi, "");
}

function stripReasoningMarkup(text: string): string {
    return text
        .replace(/<(?:think|thinking)>[\s\S]*?<\/(?:think|thinking)>/gi, "")
        .trim();
}

// Gemini may return thought parts before the visible answer. Only expose non-thought text here.
function extractGeminiVisibleText(parts: unknown): string | null {
    if (!Array.isArray(parts)) return null;
    const visible = parts
        .filter((part) => !isThoughtPart(part))
        .map((part) => {
            const item = part && typeof part === "object" ? part as Record<string, unknown> : {};
            return typeof item.text === "string" ? item.text.trim() : "";
        })
        .filter(Boolean)
        .join("\n");
    return visible || null;
}

/** 分段回傳裡「他在想」的那一段：各家標法不同（thought、thinking、reasoning），每條讀回覆的路都用這個判斷 */
export function isThoughtPart(part: unknown): boolean {
    const item = part && typeof part === "object" ? part as Record<string, unknown> : {};
    return item.thought === true || /thinking|thought|reasoning/.test(String(item.type ?? ""));
}

/** 分段回傳的正文：照順序接起來，想的內容不算 */
export function visibleTextOf(content: unknown): string {
    if (typeof content === "string") return content.trim();
    if (!Array.isArray(content)) return "";
    return content.map(part => {
        if (typeof part === "string") return part;
        const item = part && typeof part === "object" ? part as Record<string, unknown> : {};
        return isThoughtPart(part) || typeof item.text !== "string" ? "" : item.text;
    }).join("").trim();
}

export function extractLLMContent(data: Record<string, unknown>, provider?: string): string | null {
    if (!data) return null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;

    let raw: string | null = null;

    // OpenAI-compatible (most providers, proxies, relays)
    raw = visibleTextOf(d?.choices?.[0]?.message?.content) || null;

    // Anthropic Messages API
    if (!raw) raw = visibleTextOf(d?.content) || null;

    // Google Gemini
    if (!raw) raw = extractGeminiVisibleText(d?.candidates?.[0]?.content?.parts);

    // Alibaba DashScope
    if (!raw) { const dashscope = d?.output?.text; if (dashscope) raw = String(dashscope).trim(); }

    // Simple proxy format
    if (!raw) { const simple = d?.response; if (typeof simple === "string" && simple.trim()) raw = simple.trim(); }

    // Fallback: try choices[0].text (older completions API)
    if (!raw) { const legacy = d?.choices?.[0]?.text; if (legacy) raw = String(legacy).trim(); }

    // Last resort: reasoning models (DeepSeek-R1 / v4-pro) put their output in
    // reasoning_content and leave content empty even though they finished normally.
    // 想到一半就到長度上限的不算：那是他在想的事，不是他說的話
    if (!raw && !isTruncationFinishReason(extractFinishReason(data))) { const reasoning = d?.choices?.[0]?.message?.reasoning_content; if (reasoning) raw = String(reasoning).trim(); }

    if (!raw) return null;

    // Strip non-user-facing model metadata before any downstream processing
    return stripHallucinatedTimestamps(stripReasoningMarkup(raw));
}

/**
 * Extract reasoning/thinking content from API response (DeepSeek-R1, Anthropic Claude extended thinking).
 * Returns the reasoning text or empty string if none found.
 * Only used by story mode to prepend as <think> block.
 */
export function extractReasoningContent(data: Record<string, unknown>): string {
    if (!data) return "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;

    // DeepSeek-R1: reasoning_content field
    const reasoning = d?.choices?.[0]?.message?.reasoning_content;
    if (reasoning) return String(reasoning).trim();

    // Anthropic: thinking blocks in content array
    if (Array.isArray(d?.content)) {
        const thinkingBlocks = d.content
            .filter((b: any) => b.type === "thinking" && b.thinking)
            .map((b: any) => String(b.thinking).trim());
        if (thinkingBlocks.length > 0) return thinkingBlocks.join("\n\n");
    }

    return "";
}
