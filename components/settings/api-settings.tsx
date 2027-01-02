"use client";

import { HeaderAction } from "@/components/ui/header-action";
import { withoutSecrets } from "@/lib/plain-error";
import { THINKING_LEVELS, normalizeThinkingLevel, thinkingLevelProblem } from "@/lib/thinking-level";
import { GEMINI_SAFETY_OPTIONS, normalizeGeminiSafetyThreshold } from "@/lib/gemini-safety";
import { useState, useEffect, useCallback, useContext, useRef } from "react";
import { clipText } from "@/lib/clip-text";
import { Plus, RefreshCw, Rss, AlertCircle, FileEdit, Trash2, X, Check, List } from "lucide-react";
import { SettingsContext } from "../phone-settings-app";
import type { ApiConfig, BindingConfig } from "@/lib/settings-types";
import { MemoryApiZone } from "@/components/memory/memory-api-panel";
import { NON_CHAT_API_NOTES, chatApiConfigs, nonChatApiKind } from "@/lib/chat-api-configs";
import { VECTOR_SETUP_EVENT, takeVectorSetupRequest } from "@/lib/vector-setup-request";
import { commitDraft } from "@/lib/settings-drafts";
import { describeDeleteImpact } from "@/lib/settings-delete-notice";
import { apiConfigsUnreadable, ensureGlobalBindingDefaults, loadApiConfigs, loadBindingConfig, removeApiConfigReferences, saveApiConfigs } from "@/lib/settings-storage";
import { generateEmbedding, isEmbeddingModelName } from "@/lib/memory-embedding";
import { ConfirmDialog } from "@/components/ui/modal";
import { SortSheet, applySortOrder } from "@/components/ui/sort-sheet";
import { Toggle, Input } from "@/components/ui/form";
import { Alert } from "@/components/ui/feedback";
import { buildRequestHeaders, determineBaseUrl, isNativeAnthropicApi, simpleLLMCall } from "@/lib/api-helpers";
import { UsageLogPanel } from "./usage-log-panel";
import { explainProviderError } from "@/lib/provider-error-text";

function omit<T>(all: Record<string, T>, id: string): Record<string, T> {
    const rest = { ...all };
    delete rest[id];
    return rest;
}

const DEFAULT_CONFIGS: ApiConfig[] = [
    {
        id: "default-openai",
        name: "OpenAI 官方",
        provider: "OpenAI",
        apiKey: "",
        defaultModel: "gpt-4o",
        enableNativeTools: true,
        enableImageRecognition: true,
        enableImageGeneration: true,
        preventEmptyGenerateRambling: true,
    }
];

function getNativeToolProtocolLabel(config: ApiConfig): string {
    if (isNativeAnthropicApi(config)) return "Anthropic";
    if (config.provider === "Google") return "Gemini";
    return "OpenAI-compatible";
}

/** 還缺什麼就直接說，不先送出去失敗一次。 */
function missingFieldMessage(config: ApiConfig): string | null {
    const baseUrl = determineBaseUrl(config).trim();
    if (!baseUrl) return "先填 Base URL，服務商會給一個 https:// 開頭的網址";
    if (!/^https?:\/\//i.test(baseUrl)) return "Base URL 要以 https:// 開頭";
    if (!config.apiKey.trim()) return "先填 API Key，到服務商網站複製過來";
    return null;
}

/** 已經在 API 設定裡了，不用再叫人「到 API 設定」。 */
/** 看得到服務商給的完整說明；金鑰和完整網址先拿掉 */
function formErrorText(error: unknown, key?: string): string {
    const text = explainProviderError(error, true) ?? (error instanceof Error ? error.message : String(error));
    return withoutSecrets(text, key).replace(/到「API 設定」檢查，/g, "").replace(/到「API 設定」/g, "");
}

export function ApiSettings() {
    const { setSubpageRightAction } = useContext(SettingsContext);
    const [configs, setConfigs] = useState<ApiConfig[]>([]);
    // 編輯視窗改的是草稿，打勾才存；按 X 直接丟掉，原本的 Key 不會動到
    const [draft, setDraft] = useState<ApiConfig | null>(null);
    /** 新增時漏填的提醒；看過再按一次打勾就照存 */
    const [draftHint, setDraftHint] = useState("");
    const [manualModel, setManualModel] = useState(false);
    const [isNewConfig, setIsNewConfig] = useState(false);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [sorting, setSorting] = useState(false);
    // 整理、向量選了哪一組，跟「記憶設定」「API 套用規則」同一份
    const [binding, setBinding] = useState<BindingConfig>(loadBindingConfig);
    /** 新手清單叫我們直接打開向量的表單 */
    const [vectorFocus, setVectorFocus] = useState(0);

    // Testing and Fetching states
    const [isFetching, setIsFetching] = useState<Record<string, boolean>>({});
    const [fetchedModels, setFetchedModels] = useState<Record<string, string[]>>({});
    const [isTesting, setIsTesting] = useState<Record<string, boolean>>({});
    const [testResult, setTestResult] = useState<Record<string, { success: boolean; notice?: boolean; message: string }>>({});
    const [braveSearchKey, setBraveSearchKey] = useState("");
    const [braveKeySaved, setBraveKeySaved] = useState(false);
    const [braveKeyError, setBraveKeyError] = useState(false);
    /** 編輯視窗現在的內容：測試、抓模型回來時，對得上送出時的那份才算數 */
    const draftRef = useRef<ApiConfig | null>(null);
    draftRef.current = draft;
    const stillSame = (sent: ApiConfig, withModel: boolean): boolean => {
        const now = draftRef.current?.id === sent.id ? draftRef.current : loadApiConfigs().find(item => item.id === sent.id);
        return Boolean(now) && now!.provider === sent.provider && now!.apiKey === sent.apiKey && (now!.baseUrl || "") === (sent.baseUrl || "") && (!withModel || now!.defaultModel === sent.defaultModel);
    };

    // Load from localStorage on mount
    useEffect(() => {
        const loaded = loadApiConfigs();
        if (loaded.length > 0) {
            setConfigs(loaded);
        } else {
            setConfigs(DEFAULT_CONFIGS);
            // 存著的那份讀不懂時不蓋掉，等她自己存了才換
            if (!apiConfigsUnreadable()) saveApiConfigs(DEFAULT_CONFIGS);
        }
        try {
            setBraveSearchKey(localStorage.getItem("float_brave_search_api_key") || "");
        } catch { /* ignore */ }
        setIsLoaded(true);
    }, []);

    /** 下面兩區存好，或別處改了選擇：重讀同一份 */
    const reload = useCallback(() => {
        const latest = loadApiConfigs();
        if (latest.length > 0) setConfigs(latest);
        setBinding(loadBindingConfig());
    }, []);
    useEffect(() => {
        window.addEventListener("settings-bindings-updated", reload);
        return () => window.removeEventListener("settings-bindings-updated", reload);
    }, [reload]);
    useEffect(() => {
        const open = () => { if (takeVectorSetupRequest()) setVectorFocus(value => value + 1); };
        open();
        window.addEventListener(VECTOR_SETUP_EVENT, open);
        return () => window.removeEventListener(VECTOR_SETUP_EVENT, open);
    }, []);

    const updateBraveSearchKey = useCallback((value: string) => {
        setBraveSearchKey(value);
        setBraveKeySaved(false);
        try {
            localStorage.setItem("float_brave_search_api_key", value.trim());
            setBraveKeyError(false);
            setBraveKeySaved(true);
        } catch { setBraveKeyError(true); }
    }, []);

    const persist = useCallback((newConfigs: ApiConfig[]) => {
        setConfigs(newConfigs);
        saveApiConfigs(newConfigs);
    }, []);

    const addConfig = useCallback(() => {
        const newConfig: ApiConfig = {
            id: `config-${Date.now()}`,
            name: "新方案",
            provider: "Custom",
            apiKey: "",
            defaultModel: "",
            enableNativeTools: true,
            enableImageRecognition: false,
            enableImageGeneration: false,
            preventEmptyGenerateRambling: true,
        };
        setIsNewConfig(true);
        setDraftHint("");
        setManualModel(false);
        setDraft(newConfig);
    }, []);

    /** 打開時這組真的存在：之後不見了就是在別處被刪 */
    const openedStoredRef = useRef(false);
    const openEditor = (config: ApiConfig) => {
        openedStoredRef.current = loadApiConfigs().some(item => item.id === config.id);
        setIsNewConfig(false);
        setDraftHint("");
        setManualModel(false);
        setDraft(config);
    };

    useEffect(() => {
        setSubpageRightAction("api",
            <HeaderAction label="新增 API 方案" items={[{ label: "新增 API 方案", icon: Plus, onSelect: addConfig }]} />
        );
        return () => setSubpageRightAction("api", null);
    }, [addConfig, setSubpageRightAction]);

    const updateConfig = (id: string, updates: Partial<ApiConfig>) => {
        setDraftHint("");
        // 換了網址或金鑰，剛抓的清單、測試結果就不是這一組的了
        const moved = "baseUrl" in updates || "apiKey" in updates || "provider" in updates;
        if (moved) setFetchedModels(prev => omit(prev, id));
        if (moved || "defaultModel" in updates) setTestResult(prev => omit(prev, id));
        if (draftRef.current?.id === id) draftRef.current = { ...draftRef.current, ...updates };
        setDraft(prev => prev?.id === id ? { ...prev, ...updates } : prev);
    };

    const removeConfig = (id: string) => {
        persist(loadApiConfigs().filter(c => c.id !== id));
        removeApiConfigReferences(id);
        // 刪掉的是全域預設時馬上換成下一組填齊的，跟確認視窗說的一樣
        ensureGlobalBindingDefaults();
        const newFetchedModels = { ...fetchedModels };
        delete newFetchedModels[id];
        setFetchedModels(newFetchedModels);

        const newTestResults = { ...testResult };
        delete newTestResults[id];
        setTestResult(newTestResults);
    };

    /** saved：打勾存起來的。取消時，改過又測過的結果不留給原本那組 */
    const closeEditor = (saved = false) => {
        if (!saved && draft && JSON.stringify(draft) !== JSON.stringify(loadApiConfigs().find(item => item.id === draft.id))) {
            setFetchedModels(prev => omit(prev, draft.id));
            setTestResult(prev => omit(prev, draft.id));
        }
        setIsNewConfig(false);
        setDraft(null);
        setDraftHint("");
    };

    /** 打勾才存；填齊的第一組直接成為全域預設，不用再去綁一次。 */
    const saveDraft = () => {
        if (!draft) return;
        if (isNewConfig && !draftHint) {
            const missing = missingFieldMessage(draft) ?? (draft.defaultModel.trim() ? null : "還沒選模型");
            if (missing) {
                setDraftHint(`${missing}。要先存起來就再按一次右上角打勾`);
                return;
            }
        }
        const latest = loadApiConfigs();
        // 編輯到一半，這組在別處被刪掉了：先說一聲，不直接帶著金鑰放回去
        if (!isNewConfig && !draftHint && openedStoredRef.current && !latest.some(item => item.id === draft.id)) {
            setDraftHint("這組已經在別的地方刪掉了。要重新存回來就再按一次右上角打勾");
            return;
        }
        persist(commitDraft(latest, { ...draft, defaultModel: draft.defaultModel.trim() }));
        ensureGlobalBindingDefaults();
        closeEditor(true);
    };

    // Use unified determineBaseUrl from api-helpers

    const fetchModels = async (config: ApiConfig) => {
        setIsFetching(prev => ({ ...prev, [config.id]: true }));
        setTestResult(prev => ({ ...prev, [config.id]: { success: false, message: "" } }));

        try {
            const baseUrl = determineBaseUrl(config);
            const missing = missingFieldMessage(config);
            if (missing) throw new Error(missing);

            // Gemini 原生協議（/v1beta）：URL 用 ?key= 鑑權，響應是 { models: [{ name }] }
            // OpenAI 相容（/v1）：Authorization: Bearer + 響應是 { data: [{ id }] }
            const isGoogleNative = config.provider === "Google";
            // 使用者常把完整端點填進 Base URL（如 .../v1/embeddings、.../v1/chat/completions），
            // 拼 /models 前剝掉這類端點字尾；已以 /models 結尾則原樣使用。
            const modelsBase = baseUrl
                .replace(/\/$/, "")
                .replace(/\/(chat\/completions|completions|embeddings|messages)$/i, "");
            const modelsUrl = /\/models$/i.test(modelsBase) ? modelsBase : `${modelsBase}/models`;
            const url = isGoogleNative
                ? `${modelsUrl}?key=${encodeURIComponent(config.apiKey)}`
                : modelsUrl;
            // 官方 Anthropic 跟對話請求用同一組標頭（x-api-key），其他照舊
            const headers: Record<string, string> = isNativeAnthropicApi(config)
                ? buildRequestHeaders(config, baseUrl)
                : { "Content-Type": "application/json" };
            if (!isGoogleNative && !isNativeAnthropicApi(config)) headers["Authorization"] = `Bearer ${config.apiKey}`;

            const response = await fetch(url, { method: "GET", headers });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(`HTTP ${response.status}: ${JSON.stringify(errorData)}`);
            }

            const data = await response.json();
            let modelNames: string[] = [];
            if (isGoogleNative && Array.isArray(data?.models)) {
                // Gemini 原生：name 可能是 "models/gemini-2.5-pro" 或純名字
                modelNames = data.models.map((m: { name?: string } | null) => (m?.name || "").replace(/^models\//, ""));
            } else if (Array.isArray(data?.data)) {
                modelNames = data.data.map((m: { id: string } | null) => m?.id ?? "");
            } else {
                throw new Error("服務商沒有給模型清單，直接輸入模型名稱就好");
            }
            modelNames = [...new Set(modelNames.map(name => typeof name === "string" ? name.trim() : "").filter(Boolean))];
            if (!stillSame(config, false)) return;
            setFetchedModels(prev => ({ ...prev, [config.id]: modelNames }));
            setTestResult(prev => ({ ...prev, [config.id]: { success: modelNames.length > 0, notice: modelNames.length > 0 && Boolean(config.defaultModel) && !modelNames.includes(config.defaultModel), message: modelNames.length === 0
                ? "服務商沒有給模型清單，直接輸入模型名稱就好"
                : config.defaultModel && !modelNames.includes(config.defaultModel)
                    ? `拿到 ${modelNames.length} 個模型，但「${config.defaultModel}」不在裡面，請重選`
                    : `拿到 ${modelNames.length} 個模型，從上面選一個` } }));
        } catch (error: unknown) {
            if (!stillSame(config, false)) return;
            setTestResult(prev => ({ ...prev, [config.id]: { success: false, message: formErrorText(error, config.apiKey) } }));
            setFetchedModels(prev => ({ ...prev, [config.id]: [] }));
        } finally {
            setIsFetching(prev => ({ ...prev, [config.id]: false }));
        }
    };

    const testConnection = async (config: ApiConfig) => {
        const missing = missingFieldMessage(config) ?? (config.defaultModel.trim() ? null : "先輸入模型名稱，或按「抓取模型列表」選一個");
        if (missing) {
            setTestResult(prev => ({ ...prev, [config.id]: { success: false, message: missing } }));
            return;
        }

        // 儲存時會去掉模型名稱前後的空白：測的要跟存的一樣
        const asSaved = { ...config, defaultModel: config.defaultModel.trim() };
        setIsTesting(prev => ({ ...prev, [config.id]: true }));
        setTestResult(prev => ({ ...prev, [config.id]: { success: false, message: "" } }));

        try {
            // 向量模型配置：測 /embeddings 端點。原來一律測 /chat/completions，
            // 導致 embedding 配置永遠 404「測試失敗」。
            if (isEmbeddingModelName(config.defaultModel)) {
                const embedding = await generateEmbedding("你好", asSaved, { throwOnError: true });
                if (!embedding) throw new Error("模型沒給向量資料，確認這是不是向量模型");
                if (!stillSame(config, true)) return;
                setTestResult(prev => ({
                    ...prev,
                    [config.id]: { success: true, message: `可以用了。向量模型，維度 ${embedding.length}` },
                }));
                return;
            }
            const result = await simpleLLMCall(
                asSaved,
                [{ role: "user", content: "你好" }],
                // Cap (not spend): reasoning models (deepseek-reasoner / gemini-pro 等) burn
                // tokens on hidden reasoning first, so a tiny cap leaves the visible
                // content empty and the test falsely fails (finishReason=length).
                // 4096 covers heavy thinkers; a "你好" reply still stops well before it.
                { temperature: 0.2, max_tokens: 4096 },
            );
            if (result.error || !result.content) {
                throw new Error(result.rawError || result.error || "模型回了空內容");
            }
            if (!stillSame(config, true)) return;
            const reply = result.content.replace(/\s+/g, " ").trim();
            const preview = reply.length > 80 ? `${clipText(reply, 80)}...` : reply;
            setTestResult(prev => ({
                ...prev,
                [config.id]: { success: true, message: `可以用了，模型回：${preview}` },
            }));
        } catch (error: unknown) {
            if (!stillSame(config, true)) return;
            setTestResult(prev => ({ ...prev, [config.id]: { success: false, message: formErrorText(error, config.apiKey) } }));
        } finally {
            setIsTesting(prev => ({ ...prev, [config.id]: false }));
        }
    };

    if (!isLoaded) return null;

    // 全域預設誤選到向量的那組也留在聊天這邊，寫清楚它不能聊天
    const chatList = chatApiConfigs(configs, binding, binding.globalDefaults.apiConfigId);
    // 使用中的向量模型排最上面（只排畫面，存的清單不動）
    const otherList = configs.filter(config => nonChatApiKind(config, binding))
        .sort((a, b) => Number(b.id === binding.embeddingApiConfigId) - Number(a.id === binding.embeddingApiConfigId));
    const summaryOf = (config: ApiConfig) => {
        const kind = nonChatApiKind(config, binding);
        return !config.apiKey ? "還沒填 API Key" : kind ? NON_CHAT_API_NOTES[kind] : config.defaultModel || "還沒選模型";
    };
    const cardActions = (config: ApiConfig) => (
        <div className="flex gap-2 shrink-0 items-center justify-end">
            <button
                type="button"
                onClick={(event) => {
                    event.stopPropagation();
                    openEditor(config);
                }}
                aria-label={`編輯 ${config.name || config.provider}`}
                className="ui-link-btn api-card-icon"
            >
                <FileEdit size={18} />
            </button>
            <button
                type="button"
                onClick={(event) => {
                    event.stopPropagation();
                    setConfirmDeleteId(config.id);
                }}
                aria-label={`刪除 ${config.name || config.provider}`}
                className="ui-link-btn api-card-icon"
                data-variant="danger"
            >
                <Trash2 size={18} />
            </button>
        </div>
    );

    /** 一組一列，點哪裡都能打開編輯 */
    const apiRow = (config: ApiConfig, desc: string) => (
        <div
            key={config.id}
            className="api-other-row cursor-pointer"
            role="button"
            tabIndex={0}
            aria-label={`編輯 ${config.name || config.provider}`}
            onClick={() => openEditor(config)}
            onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openEditor(config);
                }
            }}
        >
            <span className="flex min-w-0 flex-col">
                <span className="menu-label truncate">{config.name || config.provider}</span>
                <span className="menu-desc truncate">{desc}</span>
            </span>
            {cardActions(config)}
        </div>
    );

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
            <section className="ui-config-card api-zone" style={{ padding: "12px" }}>
            <div className="api-zone-head">
                <span className="api-zone-title" role="heading" aria-level={3}>聊天模型</span>
                {chatList.length > 1 && <button type="button" className="ui-link-btn ts-13" onClick={() => setSorting(true)}>排序</button>}
            </div>
            <span className="menu-desc">他跟你聊天用的</span>
            {chatList.length === 0 ? (
                <div className="ui-empty">
                    <div className="ui-icon-circle">
                        <AlertCircle size={24} />
                    </div>
                    <span className="menu-label">還沒有聊天模型</span>
                    <span className="menu-desc max-w-[240px]">
                        設定 API 金鑰和模型以連線到 AI 服務。
                    </span>
                    <button onClick={addConfig} className="ui-btn ui-btn-primary mt-2">
                        <Plus size={16} /> 新增設定
                    </button>
                </div>
            ) : (
                <div className="flex flex-col">{chatList.map(config => apiRow(config, summaryOf(config)))}</div>
            )}
            </section>

            <MemoryApiZone slot="memorySummaryApiConfigId" data={{ configs, binding }} onSaved={reload} />

            <MemoryApiZone slot="embeddingApiConfigId" data={{ configs, binding }} onSaved={reload} focus={vectorFocus}>
                {otherList.length > 0 ? (
                    <div className="flex flex-col">
                        {otherList.map(config => apiRow(config, nonChatApiKind(config, binding) === "rerank"
                            ? `重排序用，${config.defaultModel}`
                            : `${config.id === binding.embeddingApiConfigId ? "使用中，" : ""}${config.defaultModel || "還沒選模型"}`))}
                    </div>
                ) : null}
            </MemoryApiZone>
            </div>

            <div className="ui-config-card flex flex-col gap-2" style={{ padding: "12px" }}>
                <span className="text-[length:calc(var(--type-body)*var(--app-text-scale,1))] leading-tight text-[var(--c-text-title)]">網頁搜尋 API（Brave Search）</span>
                <span className="menu-desc">小手機查網頁用的搜尋 API。免費方案每月 $5 額度，約 1000 次搜尋，到 brave.com/search/api 註冊後把 Key 貼在下面，儲存後立即生效。沒填時會改用免費網頁搜尋（常被搜尋引擎擋下）。</span>
                <div className="flex flex-col gap-1">
                    <label className="menu-desc ml-1">Brave Search API Key</label>
                    <Input
                        type="password"
                        value={braveSearchKey}
                        onChange={(e) => updateBraveSearchKey(e.target.value)}
                        placeholder="BSA-..."
                    />
                </div>
                {braveKeySaved && braveSearchKey && <span className="menu-desc">已儲存</span>}
                {braveKeyError && <span className="menu-desc" role="alert">沒有存起來，手機空間可能滿了，清出空間再填一次</span>}
            </div>

            <UsageLogPanel />

            {draft && (
                <div className="modal-overlay modal-overlay-bottom">
                    <div className="modal-sheet" data-ui="modal-sheet">
                        <div className="modal-header" data-ui="modal-header">
                            <button onClick={() => closeEditor()} className="modal-header-btn modal-header-btn-muted" aria-label="取消"><X size={18} /></button>
                            <span className="modal-header-title">{isNewConfig ? "新增設定" : "編輯設定"}</span>
                            <button onClick={saveDraft} className="modal-header-btn modal-header-btn-action" aria-label="儲存"><Check size={18} /></button>
                        </div>

                        <div className="modal-body hide-scrollbar flex flex-col gap-4 pb-10" data-ui="modal-body">
                            {(() => {
                                const config = draft;
                                return (
                                    <>
                                        {draftHint && (
                                            <Alert variant="danger">
                                                {draftHint}
                                            </Alert>
                                        )}
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">設定名稱</label>
                                            <Input
                                                type="text"
                                                value={config.name || ""}
                                                onChange={(e) => updateConfig(config.id, { name: e.target.value })}
                                                placeholder="例：我的 OpenAI"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">服務商</label>
                                            <select
                                                value={config.provider}
                                                onChange={(e) => updateConfig(config.id, { provider: e.target.value })}
                                                className="ui-select"
                                            >
                                                <option value="OpenAI">OpenAI</option>
                                                <option value="Anthropic">Anthropic</option>
                                                <option value="Google">Google Gemini</option>
                                                <option value="DeepSeek">DeepSeek</option>
                                                <option value="Groq">Groq</option>
                                                <option value="OpenRouter">OpenRouter</option>
                                                <option value="Moonshot">Kimi (Moonshot)</option>
                                                <option value="Zhipu">Zhipu (GLM)</option>
                                                <option value="SiliconFlow">SiliconFlow</option>
                                                <option value="TogetherAI">Together AI</option>
                                                <option value="Custom">自訂 (Custom)</option>
                                            </select>
                                        </div>

                                        {/* Custom 必填 Base URL；其他 provider 可選填中轉站地址 */}
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">
                                                Base URL {config.provider === "Custom" ? "（必填）" : "（可選，留空用官方端點）"}
                                                {config.provider === "Google" && (
                                                    <span style={{ marginLeft: 6 }}>
                                                        中轉站填 https://xxx/v1beta 走原生協議
                                                    </span>
                                                )}
                                            </label>
                                            <Input
                                                type="url"
                                                value={config.baseUrl || ""}
                                                onChange={(e) => updateConfig(config.id, { baseUrl: e.target.value.trim() })}
                                                placeholder={
                                                    config.provider === "Custom"
                                                        ? "例如 https://api.example.com/v1"
                                                        : config.provider === "Google"
                                                            ? "例如 https://your-proxy.example.com/v1beta"
                                                            : "預設用官方端點，留空即可"
                                                }
                                            />
                                        </div>

                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">API Key</label>
                                            <Input
                                                type="password"
                                                value={config.apiKey}
                                                onChange={(e) => updateConfig(config.id, { apiKey: e.target.value.trim() })}
                                                placeholder="例如 sk-..."
                                            />
                                        </div>

                                        <div className="flex flex-col gap-1">
                                            <div className="flex items-center justify-between">
                                                <label className="menu-desc ml-1">預設模型</label>
                                                {fetchedModels[config.id]?.length > 0 && (
                                                    <button type="button" className="ui-link-btn ts-13" onClick={() => setManualModel(value => !value)}>
                                                        {manualModel ? <List size={14} /> : <FileEdit size={14} />}
                                                        <span className="ml-1">{manualModel ? "從列表選" : "手動輸入"}</span>
                                                    </button>
                                                )}
                                            </div>
                                            <div className="flex gap-2">
                                                {fetchedModels[config.id]?.length > 0 && !manualModel ? (
                                                    <select
                                                        value={config.defaultModel}
                                                        onChange={(e) => updateConfig(config.id, { defaultModel: e.target.value })}
                                                        className="ui-select flex-1"
                                                    >
                                                        <option value="">請選擇模型…</option>
                                                        {config.defaultModel && !fetchedModels[config.id].includes(config.defaultModel) && (
                                                            <option value={config.defaultModel}>{config.defaultModel}（不在清單裡）</option>
                                                        )}
                                                        {fetchedModels[config.id].map(m => (
                                                            <option key={m} value={m}>{m}</option>
                                                        ))}
                                                    </select>
                                                ) : (
                                                    <input
                                                        type="text"
                                                        value={config.defaultModel}
                                                        onChange={(e) => updateConfig(config.id, { defaultModel: e.target.value })}
                                                        placeholder="例如 gpt-4o"
                                                        className="ui-input flex-1"
                                                    />
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex gap-3 mt-1">
                                            <button
                                                onClick={() => fetchModels(config)}
                                                disabled={isFetching[config.id]}
                                                className="ui-btn ui-btn ui-btn-soft-action flex-1"
                                            >
                                                <RefreshCw size={16} className={isFetching[config.id] ? "animate-spin" : ""} />
                                                {isFetching[config.id] ? "抓取中…" : "抓取模型列表"}
                                            </button>

                                            <button
                                                onClick={() => testConnection(config)}
                                                disabled={isTesting[config.id]}
                                                className="ui-btn ui-btn-ghost flex-1"
                                            >
                                                <Rss size={16} className={isTesting[config.id] ? "animate-spin" : ""} />
                                                {isTesting[config.id] ? "測試中…" : "測試連線"}
                                            </button>
                                        </div>

                                        {testResult[config.id] && testResult[config.id].message && (
                                            <Alert variant={testResult[config.id].notice ? "warning" : testResult[config.id].success ? "success" : "danger"}>
                                                {testResult[config.id].message}
                                            </Alert>
                                        )}

                                        <div
                                            className="ui-toggle-row mt-2 overflow-visible"
                                            style={{ display: "block", position: "relative", height: "auto", flexShrink: 0, padding: "14px 76px 14px 16px" }}
                                        >
                                            <span className="menu-label">啟用原生工具呼叫</span>
                                            <span className="menu-desc whitespace-normal break-words leading-[1.45]">
                                                開啟後自動選擇該服務商可用的原生工具格式（目前：{getNativeToolProtocolLabel(config)}）；關閉後使用文字動作協議。
                                            </span>
                                            <span style={{ position: "absolute", top: 0, bottom: 0, right: 16, display: "flex", alignItems: "center" }}>
                                                <Toggle
                                                    checked={config.enableNativeTools !== false}
                                                    onChange={(v) => updateConfig(config.id, { enableNativeTools: v })}
                                                />
                                            </span>
                                        </div>

                                        {!isEmbeddingModelName(config.defaultModel) && (
                                            <div className="flex flex-col gap-1 mt-2">
                                                <label className="menu-desc ml-1" htmlFor={`thinking-${config.id}`}>推理強度</label>
                                                <select
                                                    id={`thinking-${config.id}`}
                                                    value={config.thinkingLevel ?? ""}
                                                    onChange={(e) => updateConfig(config.id, { thinkingLevel: normalizeThinkingLevel(e.target.value) })}
                                                    className="ui-select"
                                                >
                                                    <option value="">自動（照模型原本的）</option>
                                                    {THINKING_LEVELS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                                </select>
                                                <span className="menu-desc ml-1 whitespace-normal leading-[1.45]">
                                                    {(config.thinkingLevel && thinkingLevelProblem(config, config.thinkingLevel))
                                                        || "回覆前先想多久。選高會想得比較久，回覆變慢、用量也變多。用這一組的地方都會照這個。"}
                                                </span>
                                            </div>
                                        )}

                                        {config.provider === "Google" && (
                                            <div className="flex flex-col gap-1 mt-2">
                                                <label className="menu-desc ml-1" htmlFor={`gemini-safety-${config.id}`}>Gemini 安全過濾門檻</label>
                                                <select
                                                    id={`gemini-safety-${config.id}`}
                                                    value={config.geminiSafetyThreshold ?? ""}
                                                    onChange={(e) => updateConfig(config.id, { geminiSafetyThreshold: normalizeGeminiSafetyThreshold(e.target.value) })}
                                                    className="ui-select"
                                                >
                                                    <option value="">維持原本設定（聊天送 BLOCK_NONE，其他交給官方預設）</option>
                                                    {GEMINI_SAFETY_OPTIONS.map(o => (
                                                        <option key={o.value} value={o.value}>{o.label}</option>
                                                    ))}
                                                </select>
                                                <span className="menu-desc ml-1 whitespace-normal leading-[1.45]">
                                                    Gemini 官方 safetySettings：騷擾、仇恨言論、色情露骨、危險內容四類用同一個門檻。兒童安全等核心保護官方一律攔截，無法調整。
                                                </span>
                                            </div>
                                        )}

                                        <div className="ui-toggle-row mt-2">
                                            <span className="menu-label">啟用影像識別</span>
                                            <Toggle checked={config.enableImageRecognition} onChange={(v) => updateConfig(config.id, { enableImageRecognition: v })} />
                                        </div>

                                        <div className="ui-toggle-row mt-2">
                                            <span className="flex min-w-0 flex-col">
                                                <span className="menu-label">防胡言亂語</span>
                                                <span className="menu-desc">防止沒有使用者輸入時胡言亂語</span>
                                            </span>
                                            <Toggle
                                                checked={config.preventEmptyGenerateRambling === true}
                                                onChange={(v) => updateConfig(config.id, { preventEmptyGenerateRambling: v })}
                                            />
                                        </div>

                                    </>
                                )
                            })()}
                        </div>
                    </div>
                </div>
            )}

            {sorting && <SortSheet title="調整順序" items={chatList.map(config => ({ id: config.id, name: config.name || config.provider, note: config.defaultModel }))} onSort={ids => { ensureGlobalBindingDefaults(); persist(applySortOrder(loadApiConfigs(), ids)); }} onClose={() => setSorting(false)} />}

            {confirmDeleteId && (
                <ConfirmDialog
                    title="確認刪除？"
                    message={`${describeDeleteImpact("api", confirmDeleteId)}刪除設定後無法恢復。是否繼續？`}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        removeConfig(confirmDeleteId);
                        setConfirmDeleteId(null);
                    }}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}
        </div>
    );
}
