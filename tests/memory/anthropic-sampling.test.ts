import test from "node:test";
import assert from "node:assert/strict";
import {
    anthropicAcceptsSampling,
    applyAnthropicSampling,
    isAnthropicSamplingError,
    sendWithAnthropicSamplingRetry,
    stripAnthropicSampling,
} from "../../lib/anthropic-sampling";

test("Anthropic 取樣參數：只有名單裡的舊模型接受", () => {
    for (const id of [
        "claude-3-haiku-20240307", "claude-3-5-sonnet-latest", "claude-3-7-sonnet-20250219", "claude-3-opus-20240229",
        "claude-2.1", "claude-instant-1.2",
        "claude-opus-4-20250514", "claude-opus-4-0", "claude-opus-4-1", "claude-opus-4-1-20250805",
        "claude-opus-4-5", "claude-opus-4-5-20251101", "claude-opus-4-6",
        "claude-sonnet-4-20250514", "claude-sonnet-4-0", "claude-sonnet-4-5", "claude-sonnet-4-5-20250929", "claude-sonnet-4-6",
        "claude-haiku-4-5", "claude-haiku-4-5-20251001", " Claude-Sonnet-4-6 ",
        // 有些代理或設定寫成點號
        "claude-sonnet-4.5", "claude-opus-4.1", "claude-haiku-4.5", "claude-opus-4.6",
    ]) assert.equal(anthropicAcceptsSampling(id), true, id);
    for (const id of [
        "claude-opus-4-7", "claude-opus-4.7", "claude-sonnet-4.7", "claude-opus-4-8", "claude-opus-5", "claude-opus-5-5",
        "claude-sonnet-5", "claude-sonnet-5-5", "claude-haiku-5-5",
        "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-mythos-5-2",
        "claude-opus-6", "claude-future-model", "", "gpt-4o",
    ]) assert.equal(anthropicAcceptsSampling(id), false, id);
    assert.equal(anthropicAcceptsSampling(undefined), false);
});

test("Anthropic 取樣參數：新模型全部拿掉，舊模型 temperature / top_p 只留一個", () => {
    const fresh: Record<string, unknown> = { model: "claude-opus-5-5", temperature: 0.8, top_p: 1, top_k: 5, max_tokens: 10 };
    applyAnthropicSampling(fresh, "claude-opus-5-5");
    assert.deepEqual(fresh, { model: "claude-opus-5-5", max_tokens: 10 });

    const both: Record<string, unknown> = { temperature: 0.8, top_p: 0.9, top_k: 5 };
    applyAnthropicSampling(both, "claude-sonnet-4-6");
    assert.deepEqual(both, { temperature: 0.8, top_k: 5 });

    const onlyTopP: Record<string, unknown> = { top_p: 0.9 };
    applyAnthropicSampling(onlyTopP, "claude-haiku-4-5");
    assert.deepEqual(onlyTopP, { top_p: 0.9 });
});

test("Anthropic 取樣參數：只有 400 且提到取樣參數才算", () => {
    assert.equal(isAnthropicSamplingError(400, '{"error":{"message":"temperature is not supported for this model"}}'), true);
    assert.equal(isAnthropicSamplingError(400, "`top_p` and `temperature` cannot both be specified"), true);
    assert.equal(isAnthropicSamplingError(400, "sampling parameters are deprecated"), true);
    assert.equal(isAnthropicSamplingError(400, "max_tokens too large"), false);
    // 只是提到參數名、沒有在說它不被接受，不算（例如別的欄位錯誤裡順帶列出了 temperature）
    assert.equal(isAnthropicSamplingError(400, "messages: field required (temperature=0.8 was sent)"), false);
    assert.equal(isAnthropicSamplingError(400, "Invalid model name"), false);
    assert.equal(isAnthropicSamplingError(400, "Only one of temperature or top_p may be set"), true);
    assert.equal(isAnthropicSamplingError(400, "temperature may only be set to 1 when thinking is enabled"), true);
    assert.equal(isAnthropicSamplingError(400, "`temperature` must be 1.0 or unset for this model"), true);
    assert.equal(isAnthropicSamplingError(400, "top_p is not compatible with extended thinking"), true);
    assert.equal(isAnthropicSamplingError(400, "top_k is incompatible with this model"), true);
    assert.equal(isAnthropicSamplingError(400, "top_p: must be unset or omitted"), true);
    assert.equal(isAnthropicSamplingError(400, "max_tokens must be less than 8192"), false);
    assert.equal(isAnthropicSamplingError(500, "temperature"), false);
    assert.equal(stripAnthropicSampling({ model: "x" }), null);
    assert.deepEqual(stripAnthropicSampling({ model: "x", top_k: 1 }), { model: "x" });
});

function fakeSender(responses: Response[]) {
    const sent: Record<string, unknown>[] = [];
    return {
        sent,
        send: async (body: Record<string, unknown>) => {
            sent.push(body);
            return responses.shift() ?? new Response("{}", { status: 200 });
        },
    };
}

test("Anthropic 取樣參數：被 400 擋下時拿掉重送一次", async () => {
    const { sent, send } = fakeSender([
        new Response('{"error":{"message":"temperature: not supported"}}', { status: 400 }),
        new Response('{"ok":true}', { status: 200 }),
    ]);
    const res = await sendWithAnthropicSamplingRetry({ model: "m", temperature: 0.8, top_k: 3 }, send);
    assert.equal(res.status, 200);
    assert.deepEqual(sent, [{ model: "m", temperature: 0.8, top_k: 3 }, { model: "m" }]);
});

test("Anthropic 取樣參數：別的 400、沒有取樣參數、重送又失敗都不再重試", async () => {
    const other = fakeSender([new Response("max_tokens too large", { status: 400 })]);
    assert.equal((await sendWithAnthropicSamplingRetry({ temperature: 0.8 }, other.send)).status, 400);
    assert.equal(other.sent.length, 1);

    const none = fakeSender([new Response("temperature not supported", { status: 400 })]);
    assert.equal((await sendWithAnthropicSamplingRetry({ model: "m" }, none.send)).status, 400);
    assert.equal(none.sent.length, 1);

    const twice = fakeSender([
        new Response("temperature not supported", { status: 400 }),
        new Response("temperature still not supported", { status: 400 }),
    ]);
    const res = await sendWithAnthropicSamplingRetry({ temperature: 0.8 }, twice.send);
    assert.equal(res.status, 400);
    assert.equal(await res.text(), "temperature still not supported");
    assert.equal(twice.sent.length, 2);

    // 第一次的錯誤內容沒被吃掉，呼叫端還讀得到
    const kept = fakeSender([new Response("max_tokens too large", { status: 400 })]);
    assert.equal(await (await sendWithAnthropicSamplingRetry({ temperature: 0.8 }, kept.send)).text(), "max_tokens too large");
});

test("Anthropic 原生請求：新模型不帶取樣參數，舊模型只帶一個", async () => {
    const { buildProviderRequest } = await import("../../lib/llm-provider-adapter");
    const config = (model: string) => ({ provider: "Anthropic", apiKey: "k", baseUrl: "", defaultModel: model }) as unknown as Parameters<typeof buildProviderRequest>[0];
    const preset = { temperature: 0.7, top_p: 0.9 } as unknown as Parameters<typeof buildProviderRequest>[1];
    const messages = [{ role: "user" as const, content: "hi" }];
    const fresh = buildProviderRequest(config("claude-opus-5-5"), preset, messages);
    assert.equal(fresh.providerKind, "anthropic");
    for (const key of ["temperature", "top_p", "top_k"]) assert.equal(key in fresh.body, false, key);
    const old = buildProviderRequest(config("claude-sonnet-4-6"), preset, messages);
    assert.equal(old.body.temperature, 0.7);
    assert.equal("top_p" in old.body, false);
});
