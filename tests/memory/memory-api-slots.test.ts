// 記憶設定直接填 API：不動到別人在用的那組，也不把舊金鑰送到新網址
import test from "node:test";
import assert from "node:assert/strict";
import { missingInMemoryApiForm, planMemoryApiSave } from "../../lib/memory-api-slots";
import type { ApiConfig, BindingConfig } from "../../lib/settings-types";

const URL1 = "https://api.example.com/v1";
const api = (id: string, more: Partial<ApiConfig> = {}): ApiConfig => ({ id, name: id, provider: "Custom", apiKey: "k", baseUrl: URL1, defaultModel: "m", enableImageRecognition: false, enableImageGeneration: false, ...more });
const binding = (more: Partial<BindingConfig>): BindingConfig => ({ globalDefaults: { apiConfigId: "chat" }, characterBindings: [], ...more });

test("沒選過：新增一組並套用，原本的清單不動", () => {
    const configs = [api("chat")];
    const plan = planMemoryApiSave("embeddingApiConfigId", { baseUrl: URL1, apiKey: "k2", model: "embed" }, null, "", configs, binding({}), "new");
    assert.equal(plan.binding.embeddingApiConfigId, "new");
    assert.deepEqual(plan.configs[0], configs[0]);
    assert.equal(plan.config.name, "記憶向量");
});

test("聊天也在用的那組：改了模型就另存一組，聊天的不變", () => {
    const configs = [api("chat")];
    const plan = planMemoryApiSave("memorySummaryApiConfigId", { baseUrl: URL1, apiKey: "", model: "small" }, configs[0], URL1, configs, binding({ memorySummaryApiConfigId: "chat" }), "new");
    assert.deepEqual(plan.configs[0], configs[0]);
    assert.equal(plan.config.id, "new");
    assert.equal(plan.config.apiKey, "k", "金鑰留空就沿用");
    assert.equal(plan.binding.globalDefaults.apiConfigId, "chat");
});

test("只有這一格在用：直接改那組，不多一組", () => {
    const configs = [api("chat"), api("mine", { apiKey: "k9" })];
    const plan = planMemoryApiSave("rerankApiConfigId", { baseUrl: URL1, apiKey: "", model: "rank" }, configs[1], URL1, configs, binding({ rerankApiConfigId: "mine" }), "new");
    assert.equal(plan.configs.length, 2);
    assert.equal(plan.configs[1].defaultModel, "rank");
    assert.equal(plan.configs[1].apiKey, "k9");
});

test("換了網址又沒填金鑰：要求重填，不送舊金鑰", () => {
    const current = api("mine");
    assert.match(missingInMemoryApiForm({ baseUrl: "https://other.example.com/v1", apiKey: "", model: "m" }, current, URL1) ?? "", /金鑰要重新填/);
    assert.equal(missingInMemoryApiForm({ baseUrl: URL1, apiKey: "", model: "m" }, current, URL1), null);
    assert.ok(missingInMemoryApiForm({ baseUrl: "api.example.com", apiKey: "k", model: "m" }, null, ""));
});
