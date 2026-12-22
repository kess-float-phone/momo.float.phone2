// lib/embedding-setup.ts
// 記憶設定頁「向量 API」那一行要顯示的狀態。解析規則跟 resolveAuxiliaryApiConfig 一樣：
// 有選且還在就用選的，否則跟著全域預設的對話配置。

import type { ApiConfig, BindingConfig } from "./settings-types";
import { resolveEmbeddingModel } from "./memory-embedding";

export type EmbeddingSetup =
    | { kind: "chosen"; config: ApiConfig; model: string | null }
    | { kind: "fallback"; config: ApiConfig; model: string | null }
    | { kind: "none" };

export function apiConfigDisplayName(config: Pick<ApiConfig, "name" | "provider">): string {
    return config.name || config.provider;
}

export function resolveEmbeddingSetup(
    binding: Pick<BindingConfig, "embeddingApiConfigId" | "globalDefaults">,
    apiConfigs: ApiConfig[],
): EmbeddingSetup {
    const chosen = binding.embeddingApiConfigId
        ? apiConfigs.find(c => c.id === binding.embeddingApiConfigId)
        : undefined;
    if (chosen) return { kind: "chosen", config: chosen, model: resolveEmbeddingModel(chosen) };
    const fallbackId = binding.globalDefaults?.apiConfigId;
    const fallback = fallbackId ? apiConfigs.find(c => c.id === fallbackId) : undefined;
    if (fallback) return { kind: "fallback", config: fallback, model: resolveEmbeddingModel(fallback) };
    return { kind: "none" };
}

/** 實際會不會送向量請求（有配置、也解析得出向量模型）。 */
export function embeddingSetupUsable(setup: EmbeddingSetup): setup is Exclude<EmbeddingSetup, { kind: "none" }> & { model: string } {
    return setup.kind !== "none" && Boolean(setup.model);
}

export function describeEmbeddingSetup(setup: EmbeddingSetup): string {
    if (setup.kind === "chosen") return `已選：${apiConfigDisplayName(setup.config)}`;
    if (setup.kind === "fallback" && setup.model) return `跟著預設：${apiConfigDisplayName(setup.config)}（${setup.model}）`;
    return "沒有可用的向量模型，只用關鍵字和時間找記憶";
}
