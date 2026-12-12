// lib/llm-http.ts
// LLM 請求的統一 fetch 出口。所有走 buildProviderRequest 的呼叫點統一經它發請求：
//  - 普通 provider：瀏覽器直連（現狀不變）；
//  - serverProxy 標記（OpenCode 閘道器）：改發本站 /api/llm-proxy，由服務端轉發，
//    繞過 opencode.ai 未開放瀏覽器 CORS 的問題。

import type { LlmRequestPayload } from "./llm-provider-adapter";

export type FetchLlmPayloadOptions = {
    signal?: AbortSignal;
};

export function fetchLlmPayload(
    payload: LlmRequestPayload,
    options: FetchLlmPayloadOptions = {},
): Promise<Response> {
    const bodyText = JSON.stringify(payload.body);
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
