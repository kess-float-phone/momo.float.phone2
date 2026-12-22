// lib/embedding-setup.ts
// 向量 API 的狀態與一次性遷移。向量 API 只認明確選的那組（不跟著全域預設的對話 API）；
// 沒選就不送向量請求，記憶只用關鍵字和時間找。

import type { ApiConfig, BindingConfig } from "./settings-types";
import { resolveEmbeddingModel } from "./memory-embedding";
import { loadApiConfigs, loadBindingConfig, saveBindingConfig } from "./settings-storage";
import { isKvHydrated } from "./kv-db";

export type EmbeddingSetup =
    | { kind: "chosen"; config: ApiConfig; model: string | null }
    | { kind: "none" };

export const EMBEDDING_UNSET_EXPLAINER = "設好向量 API，角色才能依意思想起相關記憶；沒設只會用關鍵字和時間找";

export function apiConfigDisplayName(config: Pick<ApiConfig, "name" | "provider">): string {
    return config.name || config.provider;
}

/** 跟 resolveAuxiliaryApiConfig("embeddingApiConfigId") 同一套規則：選了且還在才算。 */
export function resolveEmbeddingSetup(
    binding: Pick<BindingConfig, "embeddingApiConfigId">,
    apiConfigs: ApiConfig[],
): EmbeddingSetup {
    const chosen = binding.embeddingApiConfigId
        ? apiConfigs.find(c => c.id === binding.embeddingApiConfigId)
        : undefined;
    return chosen ? { kind: "chosen", config: chosen, model: resolveEmbeddingModel(chosen) } : { kind: "none" };
}

/** 實際會不會送向量請求（有選、也解析得出向量模型）。 */
export function embeddingSetupUsable(setup: EmbeddingSetup): setup is Extract<EmbeddingSetup, { kind: "chosen" }> & { model: string } {
    return setup.kind === "chosen" && Boolean(setup.model);
}

export function describeEmbeddingSetup(setup: EmbeddingSetup): string {
    if (setup.kind === "chosen") {
        return setup.model ? `已選：${apiConfigDisplayName(setup.config)}` : `已選：${apiConfigDisplayName(setup.config)}（不是向量模型）`;
    }
    return "未設定";
}

/**
 * 一次性遷移：以前沒選向量 API 時會跟著全域預設的對話配置，而且那組解析得出向量模型才真的在用。
 * 這種使用者把那組寫進 embeddingApiConfigId，行為不變；其他人什麼都不寫。不論有沒有寫，都記下跑過了。
 * 只改繫結設定，不碰記憶。回傳要存的新設定；已經跑過就回 null。
 */
export function planEmbeddingFallbackMigration(
    binding: BindingConfig,
    apiConfigs: ApiConfig[],
): BindingConfig | null {
    if (binding.embeddingFallbackMigrated) return null;
    const next: BindingConfig = { ...binding, embeddingFallbackMigrated: true };
    const chosenStillThere = binding.embeddingApiConfigId && apiConfigs.some(c => c.id === binding.embeddingApiConfigId);
    if (!chosenStillThere) {
        const fallbackId = binding.globalDefaults?.apiConfigId;
        const fallback = fallbackId ? apiConfigs.find(c => c.id === fallbackId) : undefined;
        if (fallback && resolveEmbeddingModel(fallback)) next.embeddingApiConfigId = fallback.id;
    }
    return next;
}

/** 啟動時呼叫一次（設定水合之後）。 */
export function migrateEmbeddingFallbackOnce(): void {
    // 設定沒讀進來就不動，免得把空白設定寫回去
    if (typeof window === "undefined" || !isKvHydrated()) return;
    try {
        const next = planEmbeddingFallbackMigration(loadBindingConfig(), loadApiConfigs());
        if (next) saveBindingConfig(next, false);
    } catch (err) {
        console.warn("[EmbeddingSetup] migration failed:", err);
    }
}
