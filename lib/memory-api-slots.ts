// lib/memory-api-slots.ts
// 記憶設定裡直接填的三個 API（整理、向量、重排序）。資料就是「API 設定」那一份清單，
// 套用在哪就是「API 套用規則」那一份繫結，這裡只決定要改哪一組、還是另外新增一組。純函式。

import type { ApiConfig, BindingConfig } from "./settings-types";

export type MemoryApiSlot = "memorySummaryApiConfigId" | "embeddingApiConfigId" | "rerankApiConfigId";
/** apiKey 留空＝沿用已存的那把 */
export type MemoryApiForm = { baseUrl: string; apiKey: string; model: string };

export const MEMORY_API_SLOT_NAMES: Record<MemoryApiSlot, string> = {
    memorySummaryApiConfigId: "整理",
    embeddingApiConfigId: "向量",
    rerankApiConfigId: "重排序",
};

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url.trim(); } };

/** 這組 API 除了這一格，還有沒有別的地方在用。 */
export function isApiConfigShared(binding: BindingConfig, slot: MemoryApiSlot, id: string): boolean {
    return JSON.stringify({ ...binding, [slot]: undefined }).includes(JSON.stringify(id));
}

/** 還缺什麼。換了網址就要重新填金鑰，不把舊網址的金鑰送到新的地方。 */
export function missingInMemoryApiForm(form: MemoryApiForm, current: ApiConfig | null, currentBaseUrl: string): string | null {
    const baseUrl = form.baseUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(baseUrl)) return "網址要以 https:// 開頭";
    if (!form.apiKey.trim() && !(current?.apiKey.trim() && hostOf(currentBaseUrl) === hostOf(baseUrl))) {
        return current?.apiKey.trim() ? "換了網址，金鑰要重新填" : "還沒填金鑰";
    }
    if (!form.model.trim()) return "還沒填模型";
    return null;
}

/**
 * 填好的內容要存成哪一組：
 * - 清單裡已經有一模一樣的：直接用那組。
 * - 目前這組只有這一格在用：改那組。
 * - 沒選過，或那組別的地方也在用（例如聊天）：另外新增一組，不動到別人的。
 */
export function planMemoryApiSave(
    slot: MemoryApiSlot,
    form: MemoryApiForm,
    current: ApiConfig | null,
    currentBaseUrl: string,
    configs: ApiConfig[],
    binding: BindingConfig,
    newId: string,
): { config: ApiConfig; configs: ApiConfig[]; binding: BindingConfig } {
    const baseUrl = form.baseUrl.trim(), model = form.model.trim(), apiKey = form.apiKey.trim() || current?.apiKey || "";
    const bind = (config: ApiConfig, list: ApiConfig[]) => ({ config, configs: list, binding: { ...binding, [slot]: config.id } });
    // 網址沒改就沿用原本的服務商；改了就當自訂的
    const sameUrl = Boolean(current) && baseUrl === currentBaseUrl.trim();
    if (current && sameUrl && apiKey === current.apiKey && model === current.defaultModel) return bind(current, configs);
    const twin = configs.find(item => item.baseUrl?.trim() === baseUrl && item.apiKey === apiKey && item.defaultModel === model);
    if (twin) return bind(twin, configs);
    const fields = sameUrl && current
        ? { provider: current.provider, baseUrl: current.baseUrl, apiKey, defaultModel: model }
        : { provider: "Custom", baseUrl, apiKey, defaultModel: model };
    if (current && binding[slot] === current.id && !isApiConfigShared(binding, slot, current.id)) {
        const config = { ...current, ...fields };
        return bind(config, configs.map(item => item.id === current.id ? config : item));
    }
    const base = `記憶${MEMORY_API_SLOT_NAMES[slot]}`;
    let name = base;
    for (let i = 2; configs.some(item => item.name === name); i++) name = `${base} ${i}`;
    const config: ApiConfig = { id: newId, name, enableImageRecognition: false, enableImageGeneration: false, ...fields };
    return bind(config, [...configs, config]);
}
