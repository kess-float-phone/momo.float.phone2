// lib/chat-plugin-loader.ts
// 聊天外掛系統 · 載入器：把外掛 ES Module 原始碼經 Blob URL 動態 import 變成可執行模組。
// 方案 B：外掛與宿主同環境執行（無沙盒）—— 安裝時已向用戶明示風險。

import type { ChatPluginModule } from "./chat-plugin-types";
import { loadChatPlugins, persistChatPlugin, validateChatPluginManifest } from "./chat-plugin-storage";

/**
 * 執行外掛原始碼並校驗模組形狀。
 * 注意：import 即執行模組頂層程式碼 —— 安裝校驗與執行載入共用本函式。
 */
export async function loadChatPluginModule(code: string): Promise<{ module?: ChatPluginModule; error?: string }> {
    if (typeof window === "undefined") return { error: "外掛只能在瀏覽器環境載入" };
    let url = "";
    try {
        const blob = new Blob([code], { type: "text/javascript" });
        url = URL.createObjectURL(blob);
        // webpackIgnore：這是執行時使用者程式碼，不能讓打包器靜態分析
        const mod: unknown = await import(/* webpackIgnore: true */ url);
        const def = (mod as { default?: unknown })?.default;
        if (!def || typeof def !== "object") {
            return { error: "外掛必須 export default { manifest, setup }" };
        }
        const candidate = def as Partial<ChatPluginModule>;
        const { manifest, error } = validateChatPluginManifest(candidate.manifest);
        if (!manifest) return { error };
        if (typeof candidate.setup !== "function") {
            return { error: "default 匯出缺少 setup(ctx) 函式" };
        }
        return { module: { manifest, setup: candidate.setup } };
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return { error: `外掛指令碼執行失敗：${message}` };
    } finally {
        if (url) URL.revokeObjectURL(url);
    }
}

/** 安裝（或同 id 升級）一個外掛：執行校驗 → 落庫；執行時監聽儲存變化自動載入。
 * 同 id 覆蓋安裝 = 升級：settings 與外掛私有資料全部保留（uninstall 才會清）。 */
export async function installChatPluginFromCode(code: string, opts?: {
    /** 更新場景：要求原始碼裡的 manifest.id 必須等於該值，防止把別的外掛誤裝成"更新" */
    expectedId?: string;
}): Promise<{
    ok: boolean; error?: string; name?: string;
    /** 同 id 覆蓋升級（而非新裝） */
    upgraded?: boolean; fromVersion?: string; toVersion?: string;
}> {
    const trimmed = code.trim();
    if (!trimmed) return { ok: false, error: "外掛原始碼為空" };
    const { module, error } = await loadChatPluginModule(trimmed);
    if (!module) return { ok: false, error };
    if (opts?.expectedId && module.manifest.id !== opts.expectedId) {
        return { ok: false, error: `這份程式碼的外掛 id（${module.manifest.id}）與當前外掛（${opts.expectedId}）不一致，不是它的新版本` };
    }
    const existing = loadChatPlugins().find(p => p.manifest.id === module.manifest.id);
    const persisted = persistChatPlugin(module.manifest, trimmed);
    if (!persisted.ok) return { ok: false, error: persisted.error };
    return {
        ok: true,
        name: module.manifest.name,
        upgraded: !!existing,
        fromVersion: existing?.manifest.version,
        toVersion: module.manifest.version,
    };
}
