// Anthropic 官方端點從瀏覽器直連要帶放行標頭；中轉站和別家一律不帶。看的是最後真的送出去的那一份
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as apiHelpers from "../../lib/api-helpers";
import * as chatApis from "../../lib/chat-api-configs";
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as thinking from "../../lib/thinking-level";
import * as plain from "../../lib/plain-error";
import * as reason from "../../lib/provider-error-text";
import * as clip from "../../lib/clip-text";
import * as gemini from "../../lib/gemini-safety";
import { buildProviderRequest } from "../../lib/llm-provider-adapter";
import { fetchLlmPayload } from "../../lib/llm-http";

const FLAG = "anthropic-dangerous-direct-browser-access";
const NATIVE = { "Content-Type": "application/json", "x-api-key": "fixture-value", "anthropic-version": "2023-06-01", [FLAG]: "true" };
const BEARER = { "Content-Type": "application/json", Authorization: "Bearer fixture-value" };
const config = (over: Record<string, unknown> = {}) => ({ id: "甲", name: "甲", provider: "Anthropic", apiKey: "fixture-value", defaultModel: "claude-sonnet-4-6", baseUrl: "", ...over }) as any;
const RELAY = "https://relay.invalid/v1";
const OTHERS = [config({ baseUrl: RELAY }), config({ provider: "OpenAI" }), config({ provider: "DeepSeek" }), config({ provider: "Custom", baseUrl: RELAY })];

type Sent = { url: string; headers: Record<string, string> };
/** 把 fetch 換掉，記下每一次真的送出去的網址和標頭 */
async function capture(run: () => Promise<unknown>): Promise<Sent[]> {
    const real = globalThis.fetch, sent: Sent[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
        sent.push({ url: String(url), headers: init.headers });
        return new Response(JSON.stringify({ content: [{ type: "text", text: "好" }] }), { headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    try { await run(); } finally { globalThis.fetch = real; }
    return sent;
}

test("對話、串流、工具呼叫：官方端點帶放行標頭，中轉站和別家不帶", async () => {
    const send = (api: any, options = {}) => capture(() => fetchLlmPayload(buildProviderRequest(api, null, [{ role: "user", content: "hi" }], options)));
    const tools = [{ name: "t", description: "t", parameters: { type: "object", properties: {} } }];
    for (const options of [{}, { stream: true }, { tools }]) {
        const [native] = await send(config(), options);
        assert.equal(native.url, "https://api.anthropic.com/v1/messages");
        assert.deepEqual(native.headers, NATIVE);
        for (const api of OTHERS) assert.deepEqual((await send(api, options))[0].headers, BEARER, `${api.provider} ${api.baseUrl}`);
    }
});

test("簡易呼叫（連線測試、背景整理）：官方端點帶放行標頭，中轉站不帶", async () => {
    const send = async (api: any) => (await capture(() => apiHelpers.simpleLLMCall(api, [{ role: "user", content: "hi" }])))[0];
    assert.deepEqual((await send(config())).headers, NATIVE);
    assert.deepEqual((await send(config({ baseUrl: RELAY }))).headers, BEARER);
});

type Node = { type: unknown; props: Record<string, any> };
const text = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" || typeof kid === "number" ? String(kid) : kid?.props ? text(kid) : "").join("");

/** 在真的 API 設定頁按「抓取模型列表」 */
async function fetchModelList(api: any): Promise<Sent> {
    store.saveApiConfigs([api]);
    const sent: Sent[] = [];
    const page = mountFile("components/settings/api-settings.tsx", "ApiSettings", { "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction() {} } } }, "@/lib/chat-api-configs": chatApis, "@/lib/settings-storage": store, "@/lib/settings-drafts": drafts, "@/lib/settings-delete-notice": { describeDeleteImpact: () => "" }, "@/lib/api-helpers": apiHelpers, "@/lib/thinking-level": thinking, "@/lib/plain-error": plain, "@/lib/provider-error-text": reason, "@/lib/clip-text": clip, "@/lib/gemini-safety": gemini, "@/lib/memory-embedding": { isEmbeddingModelName: () => false } }, { localStorage: { getItem: () => null, setItem() {} }, fetch: async (url: string, init: any) => { sent.push({ url, headers: init.headers }); return { ok: true, json: async () => ({ data: [{ id: "m" }], models: [{ name: "models/m" }] }) }; } });
    const draw = (): Node[] => page.render(); draw(); draw();
    draw().find(node => node.props["aria-label"] === "編輯 甲")!.props.onClick(); draw();
    await draw().find(node => node.type === "button" && text(node).includes("抓取模型"))!.props.onClick();
    assert.equal(sent.length, 1);
    return sent[0];
}

test("抓取模型列表：官方 Anthropic 用 x-api-key，不送 Authorization", async () => {
    const native = await fetchModelList(config());
    assert.equal(native.url, "https://api.anthropic.com/v1/models");
    assert.deepEqual({ ...native.headers }, NATIVE);
});

test("抓取模型列表：中轉站和別家照舊", async () => {
    for (const api of [...OTHERS, config({ provider: "OpenRouter" })]) assert.deepEqual({ ...(await fetchModelList(api)).headers }, BEARER, `${api.provider} ${api.baseUrl}`);
    const google = await fetchModelList(config({ provider: "Google" }));
    assert.match(google.url, /\/v1beta\/models\?key=fixture-value$/);
    assert.deepEqual({ ...google.headers }, { "Content-Type": "application/json" });
});
