import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { explainProviderError, settingsPageForMessage } from "../../lib/provider-error-text";
import { formatFailureLine, describeRequestFailure } from "../../lib/usage-log";
import { isChatApiConfigReady, pickGlobalApiConfigId } from "../../lib/settings-storage";
import { CHAR_BLOCKED_FIELDS, parseCharacterFromJson } from "../../lib/character-storage";
import { ChatEngineError } from "../../lib/chat-engine";
import type { ApiConfig } from "../../lib/settings-types";

const cfg = (over: Partial<ApiConfig>): ApiConfig => ({
    id: "a", name: "", provider: "Custom", apiKey: "k", baseUrl: "https://x.test/v1", defaultModel: "m",
    enableImageRecognition: false, enableImageGeneration: false, ...over,
} as ApiConfig);

test("常見的 API 錯誤都翻成白話：發生什麼、怎麼解決", () => {
    const cases: [string, RegExp][] = [
        ['API Error 401: {"error":{"message":"Incorrect API key provided"}}', /API Key 不對.*「API 設定」.*401/],
        ["API 錯誤 402: Insufficient Balance", /額度用完.*儲值.*402/],
        ['API Stream Error 429: {"error":{"code":"insufficient_quota"}}', /額度用完.*429/],
        ["API Error 429: Rate limit reached for requests", /等一分鐘再試/],
        ['API 錯誤 404: {"error":{"message":"The model `gpt-9` does not exist"}}', /找不到這個模型.*「API 設定」/],
        ['API Error 400: {"error":{"message":"模型不存在"}}', /找不到這個模型/],
        ["API 錯誤 404: <html><h1>404 Not Found</h1></html>", /Base URL 不對/],
        ["API Error 502: upstream", /服務商那邊暫時出錯/],
        ["Failed to fetch", /連不上服務商/],
        ["Stream Network Error connecting to AI Provider: Load failed", /連不上服務商/],
        [`Unexpected token '<', "<!doctype "... is not valid JSON`, /不是 API 資料/],
        ["AI 回覆超時（500秒），請重試。", /等太久/],
        ["LLM 返回了空內容；provider=Custom", /模型回了空白/],
        ["API Key 為空：provider=OpenAI", /還沒填 API Key/],
    ];
    for (const [raw, expected] of cases) {
        const text = explainProviderError(new Error(raw));
        assert.ok(text, raw);
        assert.match(text, expected);
        assert.doesNotMatch(text, /[{}<>]|provider=|fetch/);
    }
    assert.match(explainProviderError('API Error 400: {"error":{"message":"temperature must be <= 2"}}')!, /拒絕了這次請求（400）：temperature must be/);
});

test("不是 API 的錯誤、已經是白話的句子不亂翻", () => {
    assert.equal(explainProviderError("找不到這個角色。"), null);
    assert.equal(explainProviderError("還沒有可用的 API，先到「API 設定」加一組"), null);
    assert.equal(settingsPageForMessage("還沒有可用的 API，先到「API 設定」加一組"), "api");
    assert.equal(settingsPageForMessage("到「API 套用規則」重選"), "binding");
    assert.equal(settingsPageForMessage("已放置道具"), null);
});

test("對話引擎的錯誤：畫面看到白話，記帳仍認得出代碼", () => {
    const error = new ChatEngineError('API Error 401: {"error":"bad"}');
    assert.match(error.message, /API Key 不對/);
    assert.match(formatFailureLine(error), /^回覆失敗：API Key 不對/);
    assert.equal(describeRequestFailure(error).reason, "金鑰無效或沒有權限（401）");
    assert.equal(describeRequestFailure(new ChatEngineError("LLM returned empty content (finishReason: stop).")).kind, "empty");
});

test("全域預設 API：停在沒填 Key 的範例時換成填齊的，自己選的不動", () => {
    const sample = cfg({ id: "default-openai", provider: "OpenAI", apiKey: "", baseUrl: undefined, defaultModel: "gpt-4o" });
    const embed = cfg({ id: "e", defaultModel: "text-embedding-3-small" });
    const mine = cfg({ id: "mine" });
    assert.equal(pickGlobalApiConfigId([sample], undefined), undefined);
    assert.equal(pickGlobalApiConfigId([sample, embed, mine], "default-openai"), "mine");
    assert.equal(pickGlobalApiConfigId([sample, mine], undefined), "mine");
    assert.equal(pickGlobalApiConfigId([sample, cfg({ id: "b", apiKey: "" }), mine], "b"), "b");
    assert.equal(pickGlobalApiConfigId([mine], "gone"), "mine");
    assert.equal(isChatApiConfigReady(cfg({ baseUrl: "" })), false);
});

test("角色卡：外部卡不再變成空白角色", () => {
    const card = { spec: "chara_card_v2", data: { name: "林知夏", description: "圖書館員" } };
    assert.equal(parseCharacterFromJson(JSON.stringify(card))?.name, "林知夏");
    assert.throws(() => parseCharacterFromJson(JSON.stringify({ ...card, data: { ...card.data, first_mes: "嗨" } })), new RegExp(CHAR_BLOCKED_FIELDS));
    assert.equal(parseCharacterFromJson("[1,2]"), null);
    assert.equal(parseCharacterFromJson(JSON.stringify({ hello: 1 })), null);
});
