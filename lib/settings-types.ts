export type SettingItemMeta = {
    id: string;
    name: string;
    description?: string;
    createdAt: number;
    updatedAt: number;
};

// --- WorldBook ---
export type WorldBookEntry = {
    uid: string;
    key: string;
    content: string;
    comment: string;
    use_regex: boolean;
    disable: boolean;
    constant: boolean;
    position: "before_char" | "after_char" | "before_em" | "after_em" | "before_an" | "after_an" | number;
    depth?: number;
    probability?: number;
    useProbability?: boolean;
    role?: number;
    insertion_order: number;
    /** 次要關鍵字（逗號分隔）與邏輯：0 含任一、1 不含全部、2 不含任一、3 含全部。沒填就不啟用次要條件。 */
    keySecondary?: string;
    keySecondaryRegex?: boolean;
    keyLogic?: number;
    /** 只掃描最近幾則訊息；沒填就用全域範圍。 */
    scanDepth?: number;
    caseSensitive?: boolean;
    matchWholeWords?: boolean;
    /** 連鎖觸發（夢境、劇情、線下）：不被其他條目觸發／不觸發其他條目。沒填＝匯入檔沒寫，用安全預設（見 lib/worldbook-chain.ts）。 */
    excludeRecursion?: boolean;
    preventRecursion?: boolean;
    /** 只在這些場合用；沒填＝除了記憶與整理以外都用（見 lib/worldbook-scenes.ts）。 */
    scenes?: WorldBookScene[];
};

export type WorldBookScene = "private" | "proactive" | "group" | "offline" | "other_apps" | "memory";

export type WorldBookConfig = SettingItemMeta & {
    entries: WorldBookEntry[];
    /** 整本開關；沒填＝開著（舊資料照舊生效）。 */
    enabled?: boolean;
    /** 外層分組（見 lib/worldbook-groups.ts）；沒填或分組已刪＝未分組。 */
    groupId?: string;
};

// --- Preset ---
export type PromptOrderEntry = {
    identifier: string;
    enabled: boolean;
};

export type GenerationParameterKey =
    | "temperature"
    | "top_p"
    | "top_k"
    | "min_p"
    | "top_a"
    | "repetition_penalty"
    | "frequency_penalty"
    | "presence_penalty"
    | "max_tokens";

export type Prompt = {
    identifier: string;
    name: string;
    role: "system" | "user" | "assistant" | string;
    content: string;
    injection_depth: number;
    /** @deprecated Prompt order is determined by prompt_order / array order when depth matches. */
    injection_order?: number;
    enabled: boolean;
    system_prompt?: boolean;
    marker?: boolean;
    forbid_overrides?: boolean;
    injection_position?: number;
    /** @deprecated Use `tags` instead. */
    featureTag?: string;
    /** @deprecated Use `tags: [..., "followup"]` instead. */
    followUpOnly?: boolean;
    /** Multi-tag filtering. Entry is included only when ALL its tags are present in the active appTags. Empty/undefined = universal. */
    tags?: string[];
};

export type PresetConfig = SettingItemMeta & {
    builtIn?: boolean;
    builtInVersion?: number;
    temperature: number;
    top_p: number;
    top_k: number;
    frequency_penalty: number;
    presence_penalty: number;
    repetition_penalty: number;
    openai_max_tokens: number;
    openai_max_context: number;
    /**
     * Explicit allow-list of generation parameters sent to model providers.
     * Undefined keeps legacy behavior so existing/imported presets remain compatible.
     */
    enabled_generation_parameters?: GenerationParameterKey[];
    top_a?: number;
    min_p?: number;
    wrap_in_quotes?: boolean;
    names_behavior?: number;
    send_if_empty?: string;
    impersonation_prompt?: string;
    new_chat_prompt?: string;
    new_group_chat_prompt?: string;
    new_example_chat_prompt?: string;
    continue_nudge_prompt?: string;
    group_nudge_prompt?: string;
    bias_preset_selected?: string;
    max_context_unlocked?: boolean;
    wi_format?: string;
    scenario_format?: string;
    personality_format?: string;
    story_summary_tag?: string;
    /** 線下/劇情模式的思維鏈標籤名：從模型輸出的 XML 裡提取思考過程（預設 thinking，相容 thought）。
     *  僅當 offline_thinking_enabled 開啟時才啟用標籤解析；關閉時走模型原生 reasoning。 */
    thinking_tag?: string;
    /** 線上模式的思維鏈標籤名：從模型輸出的 XML 裡提取思考過程（預設 thinking）。
     *  僅當 online_thinking_enabled 開啟時才啟用標籤解析；關閉時走模型原生 reasoning。 */
    online_thinking_tag?: string;
    /** 線上模式是否啟用思維鏈標籤解析（預設關；關 = 走模型原生 reasoning） */
    online_thinking_enabled?: boolean;
    /** 線下模式是否啟用思維鏈標籤解析（預設關；關 = 走模型原生 reasoning） */
    offline_thinking_enabled?: boolean;
    /** 模型回覆中直接剔除的文本片段列表（字面量刪除，不走正則）：如 <思考結束> 等殘留標籤，
     *  生成時即刪除，不進入訊息、不進入發給模型的記錄。 */
    strip_texts?: string[];
    prompt_order?: PromptOrderEntry[];
    prompts: Prompt[];
};

// --- Regex ---
// Regex rule config.
export type RegexRule = {
    id: string;
    scriptName: string;
    findRegex: string;
    replaceString: string;
    /** Multi-tag filtering. Rule is included only when ALL its tags are present in the active appTags. Empty/undefined = universal. */
    tags?: string[];
    trimStrings?: string[];       // Strings to remove from each capture-group match before replacement
    disabled: boolean;
    placement: number[];          // 1=USER_INPUT, 2=AI_OUTPUT, 3=SLASH_COMMAND, 5=WORLD_INFO, 6=REASONING
    markdownOnly?: boolean;       // true → only apply during display rendering (non-destructive)
    promptOnly?: boolean;         // true → only apply during prompt assembly (non-destructive)
    runOnEdit?: boolean;          // true → also apply when user edits an existing message
    historyOnly?: boolean;        // true → only apply to chat history message blocks, never to system prompts/preset/world book
    substituteRegex?: number;     // 0=NONE, 1=RAW macro substitution in findRegex, 2=ESCAPED
    minDepth?: number;            // Minimum message depth (-1 = unlimited)
    maxDepth?: number;            // Maximum message depth
};

export type RegexConfig = SettingItemMeta & {
    builtIn?: boolean;
    rules: RegexRule[];
};

// --- ApiConfig (migrated from api-settings.tsx) ---
export type ApiConfig = {
    id: string;
    name?: string;
    provider: string;
    apiKey: string;
    baseUrl?: string;
    defaultModel: string;
    enableNativeTools?: boolean;
    enableImageRecognition: boolean;
    enableImageGeneration: boolean;
    preventEmptyGenerateRambling?: boolean;
    /** Gemini 原生協議的 safetySettings 門檻（官方 HarmBlockThreshold）；沒選＝維持原本的行為 */
    geminiSafetyThreshold?: "OFF" | "BLOCK_NONE" | "BLOCK_ONLY_HIGH" | "BLOCK_MEDIUM_AND_ABOVE" | "BLOCK_LOW_AND_ABOVE";
};

// --- VoiceApiConfig (migrated from voice-settings.tsx) ---
export type VoiceApiConfig = {
    id: string;
    name?: string;
    provider: string;
    apiKey: string;
    baseUrl?: string;
    region?: string;
    model?: string;
    sttModel?: string;
    defaultVoice: string;
    languageBoost?: string;
    /** Minimax voice_setting.speed. Missing values keep the legacy 1.0x behavior. */
    speechSpeed?: number;
    /** Minimax voice_setting.pitch（半音，±12）。預設保持舊行為（0，原聲）。 */
    speechPitch?: number;
    customVoices?: { id: string; name: string; createdAt?: number }[];
    enableSTT: boolean;
    enableTTS: boolean;
};

// --- Image Generation ---
export type ImageGenerationProvider = "openai" | "novelai";

export type ImageGenerationRequestMode = "server" | "direct";

export type OpenAiImagePreset = {
    id: string;
    name: string;
    requestMode: ImageGenerationRequestMode;
    apiKey: string;
    baseUrl: string;
    model: string;
    size: string;
    quality: string;
    extraPrompt: string;
};

export type ImageHostingProvider = "none" | "imgbb";

export type ImageHostingSettings = {
    provider: ImageHostingProvider;
    imgbbApiKey: string;
    defaultExpirationSeconds: number;
    maxUploadBytes: number;
    autoConvertToWebp: boolean;
    allowMascotUpload: boolean;
};

export type NovelAiPreset = {
    id: string;
    name: string;
    model: string;
    resolution: string; // e.g. "832x1216", "1216x832", "1024x1024", "1024x1536"
    steps: number;
    scale: number;
    sampler: string; // e.g. "k_euler", "k_dpmpp_2m", "k_euler_ancestral"
    noiseSchedule?: string; // e.g. "karras", "native", "exponential"
    positivePrompt: string; // 畫師串 / 風格 / 質量正向詞
    negativePrompt: string; // 負面提示詞 / undesired content
    qualityToggle?: boolean;
    smea?: boolean;
    smeaDyn?: boolean;
};

export type NovelAiSettings = {
    apiKey: string;
    requestMode?: ImageGenerationRequestMode;
    activePresetId: string;
    presets: NovelAiPreset[];
};

export type ImageGenerationSettings = {
    enabled: boolean;
    provider?: ImageGenerationProvider;
    requestMode: ImageGenerationRequestMode;
    // OpenAI 模式配置（舊欄位保留用於相容遷移）
    apiKey: string;
    baseUrl: string;
    model: string;
    size: string;
    quality: string;
    extraPrompt: string;
    openaiPresets?: OpenAiImagePreset[];
    activeOpenAiPresetId?: string;
    // NovelAI 模式配置
    novelai?: NovelAiSettings;
    characterReferences: Record<string, {
        assetId?: string;
        updatedAt: number;
        /** 角色固定外觀特徵，會追加到該角色的每次生圖提示詞。 */
        featurePrompt?: string;
        /** NovelAI 是否追加人物專屬提示詞；預設開啟。 */
        novelAiFeaturePromptEnabled?: boolean;
        /** 暫時關閉參考圖但保留圖片與選臉區域，預設開啟。 */
        enabled?: boolean;
        /** 開啟時，僅自拍語義的圖片使用參考圖，預設開啟。 */
        selfieOnly?: boolean;
        /** 歸一化的正方形臉部選區。 */
        faceCrop?: {
            x: number;
            y: number;
            size: number;
        };
    }>;
    imageHosting: ImageHostingSettings;
};

// --- Configuration Binding System ---

// Content apps that can have per-character bindings.
export type ContentAppId =
    | "chat" | "diary" | "music" | "reading"
    | "forum" | "cocreate" | "story" | "game" | "xiaohongshu" | "dwelling"
    | "checkphone" | "shopping" | "calendar" | "interview_magazine"
    | "moments" | "group_chat" | "vn" | "adventure"
    | "black_market" | "mixology" | "threads" | "letters" | "strategy" | "dreams";

export const CONTENT_APP_IDS: ContentAppId[] = [
    "chat", "diary", "music", "reading",
    "cocreate", "story", "game", "xiaohongshu", "dwelling",
    "checkphone", "shopping", "black_market", "calendar", "interview_magazine",
    "moments", "group_chat", "vn", "adventure",
    "mixology", "threads", "letters", "strategy", "dreams"
];

export const CONTENT_APP_LABELS: Record<ContentAppId, string> = {
    chat: "聊天",
    diary: "手記",
    music: "音樂",
    reading: "閱讀",
    forum: "論壇（舊）",
    cocreate: "共創",
    story: "劇情",
    game: "遊戲",
    xiaohongshu: "小紅書",
    dwelling: "棲所",
    checkphone: "查手機",
    shopping: "購物",
    calendar: "日曆",
    interview_magazine: "在場",
    moments: "朋友圈",
    group_chat: "群聊",
    vn: "漫卷",
    adventure: "冒險",
    black_market: "黑市",
    mixology: "獨家特調",
    threads: "脆",
    letters: "時光信",
    strategy: "攻略本",
    dreams: "夢境劇場",
};

// Binding slot — config selections for a given scope
export type BindingSlot = {
    apiConfigId?: string;
    /** 生圖方案 ID，格式為 openai:<presetId> 或 novelai:<presetId>。 */
    imageConfigId?: string;
    voiceConfigId?: string;
    presetId?: string;
    userIdentityId?: string;
    worldBookIds?: string[];
    /** App 專屬世界書怎麼用：replace＝取代角色預設的書（沒填就是這個）；append＝角色預設的書照讀，再加掛這幾本。 */
    worldBookMode?: "replace" | "append";
    regexIds?: string[];
};

// Character binding: character defaults + per-app overrides
export type CharacterBinding = {
    characterId: string;
    defaults: BindingSlot;
    appOverrides: Partial<Record<string, BindingSlot>>;
};

// Overall binding configuration
export type BindingConfig = {
    globalDefaults: BindingSlot;
    /** App-level defaults shared by every character; character app overrides still win. */
    appDefaults?: Partial<Record<string, BindingSlot>>;
    characterBindings: CharacterBinding[];
    /** Auxiliary API: used for memory summarization (global, not per-character) */
    memorySummaryApiConfigId?: string;
    /** Auxiliary API: used for embedding/vector recall (global, not per-character) */
    embeddingApiConfigId?: string;
    /** Auxiliary API: used by the mascot assistant (global, not per-character) */
    mascotApiConfigId?: string;
    /** Auxiliary API: used by the QA workshop agent (global, not per-character) */
    qaApiConfigId?: string;
    /** Auxiliary API: used to translate reasoning/chain-of-thought text (global, not per-character) */
    reasoningTranslateApiConfigId?: string;
    /** 選用：想起記憶時的重排序 API；沒選就不重排，不跟著全域預設 */
    rerankApiConfigId?: string;
    /** 向量 API 不再跟著全域預設的一次性遷移跑過了（跟繫結設定一起備份，恢復舊備份時會照舊備份的狀態重跑） */
    embeddingFallbackMigrated?: boolean;
};

// --- Chat Toolbox ---
export type RestToolPackageConfig = {
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    builtIn?: boolean;
    createdBy?: "user" | "ai";
    createdAt: number;
    updatedAt: number;
};

export type RestToolConfig = {
    id: string;
    packageId?: string;
    name: string;
    description: string;
    endpoint: string;
    method: "GET" | "POST";
    headers?: Record<string, string>;
    bodyTemplate?: string;        // Optional JSON body template with {{param}} placeholders
    parameterSchema: string;       // JSON Schema for LLM-visible params only
    fixedParams?: Record<string, string>;  // auto-injected params (api_key etc), hidden from LLM
    enabled: boolean;
    builtIn?: boolean;
    directFetch?: boolean;         // true = browser direct fetch, false = server proxy
    createdBy?: "user" | "ai";
    createdAt: number;
    updatedAt: number;
};

export type CompositeToolStep = {
    id: string;
    name?: string;
    toolType?: "auto" | "rest" | "internal" | "mcp" | "composite" | "script";
    toolId?: string;
    serverId?: string;
    toolName?: string;
    argsTemplate?: string;        // JSON object template. Supports {{input.xxx}}, {{steps.key.data}}, {{last.data}}
    script?: string;              // Arbitrary async JS for script steps. Receives input, steps, last, args, context.
    saveAs?: string;
};

export type CompositeToolPackageConfig = {
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    builtIn?: boolean;
    createdBy?: "user" | "ai";
    createdAt: number;
    updatedAt: number;
};

export type CompositeToolConfig = {
    id: string;
    packageId?: string;
    name: string;
    description: string;
    parameterSchema: string;
    steps: CompositeToolStep[];
    outputTemplate?: string;
    enabled: boolean;
    builtIn?: boolean;
    createdBy?: "user" | "ai";
    createdAt: number;
    updatedAt: number;
};

export type McpDiscoveredTool = {
    name: string;
    description: string;
    inputSchema: object;
};

export type McpServerConfig = {
    id: string;
    name: string;
    description?: string;
    url: string;
    enabled: boolean;
    /** 直連模式：瀏覽器直接請求（本機/內網 MCP 用），不走服務端代理 */
    directFetch?: boolean;
    headers?: Record<string, string>;
    discoveredTools?: McpDiscoveredTool[];
    // Session state (runtime, not persisted across page refresh)
    sessionId?: string;
    // OAuth tokens (persisted)
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: number;
    oauthClientId?: string;
    oauthClientSecret?: string;
    oauthTokenEndpoint?: string;
    oauthAuthorizationEndpoint?: string;
    oauthRegistrationEndpoint?: string;
    oauthAuthorizationServer?: string;
    oauthProtectedResourceMetadataUrl?: string;
    createdAt: number;
    updatedAt: number;
};

// --- Internal Capabilities ---
export type InternalCapabilityMode = "off" | "confirm" | "auto";

export type InternalCapabilityConfig = {
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    mode: InternalCapabilityMode;
    createdAt: number;
    updatedAt: number;
};
