import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
    EMBEDDING_COOLDOWN_MS,
    countsTowardCooldown,
    embeddingCooldownKey,
    isEmbeddingCoolingDown,
    recordEmbeddingFailure,
    recordEmbeddingSuccess,
    type EmbeddingCooldownState,
} from "../../lib/embedding-cooldown";
import { describeEmbeddingSetup, embeddingSetupUsable, planEmbeddingFallbackMigration, resolveEmbeddingSetup } from "../../lib/embedding-setup";
import type { ApiConfig, BindingConfig } from "../../lib/settings-types";

const NOW = 1_700_000_000_000;
const KEY = embeddingCooldownKey("cfg", "https://relay.example/v1/embeddings", "text-embedding-3-small");

test("向量 API 連錯 3 次 4xx 才暫停 30 分鐘，時間到再放行", () => {
    let state: EmbeddingCooldownState = {};
    state = recordEmbeddingFailure(state, KEY, NOW);
    state = recordEmbeddingFailure(state, KEY, NOW + 1);
    assert.equal(isEmbeddingCoolingDown(state, KEY, NOW + 2), false);
    state = recordEmbeddingFailure(state, KEY, NOW + 2);
    assert.equal(isEmbeddingCoolingDown(state, KEY, NOW + 3), true);
    assert.equal(isEmbeddingCoolingDown(state, KEY, NOW + 2 + EMBEDDING_COOLDOWN_MS - 1), true);
    assert.equal(isEmbeddingCoolingDown(state, KEY, NOW + 2 + EMBEDDING_COOLDOWN_MS), false);
    // 暫停結束後試的第一次又錯：直接再停
    const later = NOW + 2 + EMBEDDING_COOLDOWN_MS + 10;
    state = recordEmbeddingFailure(state, KEY, later);
    assert.equal(isEmbeddingCoolingDown(state, KEY, later + 1), true);
});

test("成功一次就清掉紀錄；沒紀錄時成功不改狀態", () => {
    let state: EmbeddingCooldownState = {};
    for (let i = 0; i < 3; i++) state = recordEmbeddingFailure(state, KEY, NOW);
    state = recordEmbeddingSuccess(state, KEY);
    assert.deepEqual(state, {});
    const empty: EmbeddingCooldownState = {};
    assert.equal(recordEmbeddingSuccess(empty, KEY), empty);
});

test("不同配置、網址或模型各算各的", () => {
    const other = embeddingCooldownKey("cfg", "https://relay.example/v1/embeddings", "bge-m3");
    let state: EmbeddingCooldownState = {};
    for (let i = 0; i < 3; i++) state = recordEmbeddingFailure(state, KEY, NOW);
    assert.equal(isEmbeddingCoolingDown(state, other, NOW + 1), false);
});

test("只有明確的 4xx 算失敗；限流、逾時、5xx 不算", () => {
    for (const status of [400, 401, 403, 404, 405, 422]) assert.equal(countsTowardCooldown(status), true, String(status));
    for (const status of [200, 408, 429, 500, 502, 503]) assert.equal(countsTowardCooldown(status), false, String(status));
});

const cfg = (id: string, provider: string, defaultModel: string, name = ""): ApiConfig =>
    ({ id, provider, defaultModel, name, apiKey: "k", baseUrl: "" } as unknown as ApiConfig);

test("向量 API 狀態：只認明確選的，不跟著全域預設", () => {
    const relay = cfg("a", "Custom", "gpt-4o", "我的中轉");
    const openai = cfg("b", "OpenAI", "gpt-4o", "OpenAI");
    const embed = cfg("c", "Custom", "bge-m3", "向量站");

    const chosen = resolveEmbeddingSetup({ embeddingApiConfigId: "c" }, [relay, embed]);
    assert.equal(describeEmbeddingSetup(chosen), "已選：向量站");
    assert.equal(embeddingSetupUsable(chosen), true);

    const notEmbedding = resolveEmbeddingSetup({ embeddingApiConfigId: "a" }, [relay]);
    assert.equal(describeEmbeddingSetup(notEmbedding), "已選：我的中轉（不是向量模型）");
    assert.equal(embeddingSetupUsable(notEmbedding), false);

    // 沒選：就算全域預設是 OpenAI 也不用
    const unset = resolveEmbeddingSetup({}, [openai]);
    assert.equal(unset.kind, "none");
    assert.equal(embeddingSetupUsable(unset), false);
    // 選過的配置被刪掉：當作沒選
    assert.equal(resolveEmbeddingSetup({ embeddingApiConfigId: "gone" }, [openai]).kind, "none");
});

const binding = (partial: Partial<BindingConfig>): BindingConfig => ({ globalDefaults: {}, characterBindings: [], ...partial });

test("一次性遷移：舊使用者靠全域預設在用向量的，寫進向量 API", () => {
    const openai = cfg("b", "OpenAI", "gpt-4o", "OpenAI");
    const next = planEmbeddingFallbackMigration(binding({ globalDefaults: { apiConfigId: "b" } }), [openai]);
    assert.equal(next?.embeddingApiConfigId, "b");
    assert.equal(next?.embeddingFallbackMigrated, true);
    assert.deepEqual(next?.globalDefaults, { apiConfigId: "b" });
});

test("一次性遷移：全域預設解析不出向量模型的，什麼都不寫，只記下跑過", () => {
    const relay = cfg("a", "Custom", "gpt-4o", "我的中轉");
    const next = planEmbeddingFallbackMigration(binding({ globalDefaults: { apiConfigId: "a" } }), [relay]);
    assert.equal(next?.embeddingApiConfigId, undefined);
    assert.equal(next?.embeddingFallbackMigrated, true);
    // 本來就選好的不動
    const embed = cfg("c", "Custom", "bge-m3", "向量站");
    const kept = planEmbeddingFallbackMigration(binding({ embeddingApiConfigId: "c", globalDefaults: { apiConfigId: "a" } }), [relay, embed]);
    assert.equal(kept?.embeddingApiConfigId, "c");
});

test("一次性遷移：跑過就不再跑", () => {
    const openai = cfg("b", "OpenAI", "gpt-4o", "OpenAI");
    const first = planEmbeddingFallbackMigration(binding({ globalDefaults: { apiConfigId: "b" } }), [openai])!;
    // 使用者之後改成「不使用」
    const userCleared = { ...first, embeddingApiConfigId: undefined };
    assert.equal(planEmbeddingFallbackMigration(userCleared, [openai]), null);
});

test("記憶以外的小幫手仍跟著全域預設，向量不跟", async () => {
    const { resolveAuxiliaryApiConfig, saveApiConfigs, saveBindingConfig } = await import("../../lib/settings-storage");
    saveApiConfigs([cfg("b", "OpenAI", "gpt-4o", "OpenAI")]);
    saveBindingConfig(binding({ globalDefaults: { apiConfigId: "b" } }), false);
    assert.equal(resolveAuxiliaryApiConfig("embeddingApiConfigId"), null);
    assert.equal(resolveAuxiliaryApiConfig("memorySummaryApiConfigId")?.id, "b");
    saveBindingConfig(binding({ globalDefaults: { apiConfigId: "b" }, embeddingApiConfigId: "b" }), false);
    assert.equal(resolveAuxiliaryApiConfig("embeddingApiConfigId")?.id, "b");
});
