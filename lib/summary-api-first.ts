// 作息、簡量人設這類背景整理：先用「記憶總結 API」，沒選才用角色的對話 API。
// 只認明確選了而且還在的那組；resolveAuxiliaryApiConfig 會退到全域預設，所以這裡不經它，
// 跟 memory-import-runner 的 resolveImportApiConfig 同一個做法。

import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import type { ApiConfig } from "./settings-types";

export function resolveSummaryFirstApiConfig(characterId: string): ApiConfig | null {
    const bindings = loadBindingConfig();
    const configs = loadApiConfigs();
    const summaryId = bindings.memorySummaryApiConfigId;
    const summary = summaryId ? configs.find(config => config.id === summaryId) : undefined;
    if (summary) return summary;
    const chatId = resolveBinding(bindings, characterId, "chat").apiConfigId;
    return (chatId ? configs.find(config => config.id === chatId) : undefined) ?? null;
}
