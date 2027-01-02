// lib/llm-http.ts
// LLM 請求的統一 fetch 出口。所有走 buildProviderRequest 的呼叫點統一經它發請求：
//  - 普通 provider：瀏覽器直連（現狀不變）；
//  - serverProxy 標記（OpenCode 閘道器）：改發本站 /api/llm-proxy，由服務端轉發，
//    繞過 opencode.ai 未開放瀏覽器 CORS 的問題。
//  - Anthropic 原生端點：取樣參數被 400 擋下時拿掉重送一次（見 anthropic-sampling）。

import type { LlmRequestPayload } from "./llm-provider-adapter";
import { sendWithAnthropicSamplingRetry } from "./anthropic-sampling";
import { noteLlmRequest } from "./llm-activity";

export type FetchLlmPayloadOptions = {
    signal?: AbortSignal;
    /** 只准送這一次：被退回也不換參數重送 */
    once?: boolean;
};

export function fetchLlmPayload(
    payload: LlmRequestPayload,
    options: FetchLlmPayloadOptions = {},
): Promise<Response> {
    if (payload.providerKind === "anthropic" && !options.once) {
        return sendWithAnthropicSamplingRetry(payload.body, body => sendBody(payload, body, options));
    }
    return sendBody(payload, payload.body, options);
}

function sendBody(
    payload: LlmRequestPayload,
    body: Record<string, unknown>,
    options: FetchLlmPayloadOptions,
): Promise<Response> {
    const bodyText = JSON.stringify(body);
    noteLlmRequest();
    if (payload.serverProxy) {
        return fetch("/api/llm-proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                url: payload.url,
                headers: payload.headers,
                body: bodyText,
            }),
            signal: options.signal,
        });
    }
    return fetch(payload.url, {
        method: "POST",
        headers: payload.headers,
        body: bodyText,
        signal: options.signal,
    });
}
