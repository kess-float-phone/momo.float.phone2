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
import { describeEmbeddingSetup, embeddingSetupUsable, resolveEmbeddingSetup } from "../../lib/embedding-setup";
import type { ApiConfig } from "../../lib/settings-types";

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

test("向量 API 狀態：已選、跟著預設、沒有可用模型", () => {
    const relay = cfg("a", "Custom", "gpt-4o", "我的中轉");
    const openai = cfg("b", "OpenAI", "gpt-4o", "OpenAI");
    const embed = cfg("c", "Custom", "bge-m3", "向量站");

    const chosen = resolveEmbeddingSetup({ embeddingApiConfigId: "c", globalDefaults: { apiConfigId: "a" } }, [relay, embed]);
    assert.equal(describeEmbeddingSetup(chosen), "已選：向量站");
    assert.equal(embeddingSetupUsable(chosen), true);

    const viaDefault = resolveEmbeddingSetup({ globalDefaults: { apiConfigId: "b" } }, [openai]);
    assert.equal(describeEmbeddingSetup(viaDefault), "跟著預設：OpenAI（text-embedding-3-small）");

    const nothing = resolveEmbeddingSetup({ globalDefaults: { apiConfigId: "a" } }, [relay]);
    assert.equal(describeEmbeddingSetup(nothing), "沒有可用的向量模型，只用關鍵字和時間找記憶");
    assert.equal(embeddingSetupUsable(nothing), false);

    // 選過的配置被刪掉：跟 resolveAuxiliaryApiConfig 一樣退回預設
    const stale = resolveEmbeddingSetup({ embeddingApiConfigId: "gone", globalDefaults: { apiConfigId: "b" } }, [openai]);
    assert.equal(stale.kind, "fallback");
    assert.equal(describeEmbeddingSetup(resolveEmbeddingSetup({ globalDefaults: {} }, [])), "沒有可用的向量模型，只用關鍵字和時間找記憶");
});
