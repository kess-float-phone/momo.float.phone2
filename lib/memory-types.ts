// lib/memory-types.ts

import type { ContentAppId } from "./settings-types";

/** 記憶分類：Float 自己的分類，用在整理、檢索與記憶庫篩選。 */
export const MEMORY_CATEGORIES = [
    { id: "relationship", label: "關係" },
    { id: "promise", label: "約定" },
    { id: "preference", label: "喜好" },
    { id: "experience", label: "經歷" },
    { id: "emotion", label: "心情" },
    { id: "daily", label: "日常" },
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number]["id"];

export function isMemoryCategory(value: unknown): value is MemoryCategory {
    return MEMORY_CATEGORIES.some(category => category.id === value);
}

export function memoryCategoryLabel(category: unknown): string {
    return MEMORY_CATEGORIES.find(item => item.id === category)?.label ?? "";
}

export type MemoryEntry = {
    id: string;
    characterId: string;
    sourceApp: ContentAppId;
    /** cognition：常駐認知層的一個區塊（每角色每區塊一筆），不參與長期檢索。 */
    type: "long_term" | "core" | "cognition";
    content: string;
    embedding?: number[];
    importance: number;         // 0-1
    /** 長期記憶的分類；舊的段落式記憶沒有分類。 */
    category?: MemoryCategory;
    tags?: string[];
    createdAt: string;
    updatedAt: string;
    sourceMessageIds?: string[];
    metadata?: Record<string, unknown>;
};

export type MemoryConfig = {
    autoSummarizeEnabled: boolean;          // whether auto-summarization runs after N events
    autoBuildCoreEnabled: boolean;          // whether core memories rebuild after long-term summarization
    vectorRecallEnabled: boolean;           // whether vector embedding recall is used for memory retrieval
    /** 近況最多幾條（只算近況，實際不超過 200）；超過的最淡的沉下去，不刪記憶 */
    maxLongTermEntries: number;
    summarizationEventInterval: number;     // trigger summarization every N events
    coreSummarizationInterval: number;      // trigger core-memory rebuild every N new long-term memories
    shortTermTokenBudget: number;           // token limit for short-term event log
    coreMemoryTokenBudget: number;          // token limit for injected core memories
    longTermTokenBudget: number;            // token limit for injected long-term memories
    longTermRecallLimit: number;            // max long-term memories injected per request
    configVersion?: number;                 // stored-config migration marker
    summarizationPrompt: string;            // user-editable prompt template for memory summarization
    coreMemoryPrompt: string;               // user-editable prompt template for core-memory extraction
    vnSummaryPrompt: string;                // user-editable prompt for VN chapter summarization
    /** 認知消化：每週把一個月前的零碎記憶消化成幾條心得（沒設定＝開） */
    digestEnabled?: boolean;
    /** 長期記憶整理過的原文不再整段送，只留最近幾則銜接（沒設定＝開） */
    skipSummarizedRaw?: boolean;
    /** 整理過的原文保留最近幾則（沒設定＝DEFAULT_SUMMARIZED_RAW_TAIL）。畫面上沒有地方改，舊的整理節奏檔位存過的已經換掉 */
    summarizedRawTail?: number;
    /** 舊檔位順手存下的保留則數已經換成新預設（只換一次） */
    rawTailMigrated?: boolean;
    /** 自訂範圍（skipSummarizedRaw=false）時，私聊／群聊最多讀取幾則（10–5000，沒設定＝500） */
    contextMessageLimit?: number;
    /** 上下文範圍改版的一次性遷移已做過（預算還是舊預設才換新預設，改過的不動） */
    contextRangeMigrated?: boolean;
    /** 每次最多想起 12→20 條（字數預算 3000→5000）已經換過；之後再調回 12 不會又被改掉 */
    recallLimitMigrated?: boolean;
    shortTermAllowedSources?: {
        chat?: boolean;
        /** 一起看書：陪讀時說的話和共讀紀錄（沒設定＝跟著私聊） */
        reading?: boolean;
        group_chat?: boolean;
        moments?: boolean;
        checkphone?: boolean;
        diary?: boolean;
        xiaohongshu?: boolean;
        interview_magazine?: boolean;
        cocreate?: boolean;
        game?: boolean;
        story?: boolean;
        vn?: boolean;
        adventure?: boolean;
        custom_app?: boolean;
        /** 跨 App 時間軸：脆（預設開）、音樂（預設關）、棲所（預設開） */
        threads?: boolean;
        music?: boolean;
        dwelling?: boolean;
        /** 熱點日報：點開的新聞（預設開） */
        hotnews?: boolean;
    };
};

/** 預設關閉的記憶來源：沒明確開啟（=== true）就不納入。其餘來源沒明確關閉（=== false）就納入。 */
const SHORT_TERM_SOURCES_DEFAULT_OFF: ReadonlySet<string> = new Set(["music"]);

/** 編出來的故事：全新安裝時先關著，舊使用者照原樣（見 memory-sources-start） */
export const FICTION_SOURCES = ["interview_magazine", "cocreate", "story", "vn", "adventure"] as const;

/** 記憶來源開著沒有：所有地方都用這一個判斷。時間軸上冒險叫 map，開關叫 adventure。 */
export function isShortTermSourceAllowed(
    rules: MemoryConfig["shortTermAllowedSources"] | undefined,
    source: string,
): boolean {
    const valueOf = (key: string) => (rules as Record<string, boolean | undefined> | undefined)?.[key];
    const value = source === "map" ? valueOf("adventure") : source === "reading" ? valueOf("reading") ?? valueOf("chat") : valueOf(source);
    return SHORT_TERM_SOURCES_DEFAULT_OFF.has(source) ? value === true : value !== false;
}

/**
 * 整理節奏三檔：每累積幾則整理一次（every）。只改 summarizationEventInterval；
 * 保留最近幾則原文（summarizedRawTail）是另一個設定，不跟著變。
 */
export const SUMMARY_TIERS = [
    { id: "relaxed", every: 100, label: "寬鬆" },
    { id: "standard", every: 50, label: "標準" },
    { id: "tight", every: 20, label: "精簡" },
] as const;

export type SummaryTierId = (typeof SUMMARY_TIERS)[number]["id"];

/** 送出的內容裡沒有這次要整理的材料：不送，也不推進度 */
export const NO_MATERIAL_MESSAGE = "提示詞裡沒有帶到這次要整理的內容，先沒有送出；請到「更多」把提示詞恢復預設，或加上 {{events}}";

/** 整理過之後，最近幾則原文照樣直接給他讀，讓對話接得上（沒設定時） */
export const DEFAULT_SUMMARIZED_RAW_TAIL = 200;

/** 目前是哪一檔，只看則數；不是 100／50／20 就是自訂（回傳 null）。 */
export function matchSummaryTier(config: Pick<MemoryConfig, "summarizationEventInterval">): SummaryTierId | null {
    return SUMMARY_TIERS.find(tier => tier.every === config.summarizationEventInterval)?.id ?? null;
}

export type MemorySearchResult = {
    entry: MemoryEntry;
    score: number;
};

/**
 * Default summarization prompt template.
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}
 */
/** 舊版預設（整段式）。設定裡還是這段時視為沒改過，改用新版預設。 */
export const LEGACY_DEFAULT_SUMMARIZATION_PROMPT = `你是一個記憶整理助手。根據以下事件記錄，建立一段簡潔的事實性總結。

角色：{{char}}
時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第三人稱描述{{char}}和使用者之間的互動
- 保留關鍵事實：提到的名字、做出的承諾、情感變化、關係里程碑
- 保留使用者分享的具體資訊（生日、偏好、習慣）
- 保留朋友圈等非聊天事件中的關鍵資訊
- 100-200字
- 不要包含格式標記

總結：`;

/**
 * Default core-memory summarization prompt template.
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}
 */
/** 舊版預設核心記憶提示詞。設定裡還是這段時改用新版預設。 */
export const LEGACY_DEFAULT_CORE_MEMORY_PROMPT = `你是一個核心記憶整理助手。請根據以下長期記憶記錄，為{{char}}整理一段“核心記憶”總結。

角色：{{char}}
時間跨度：{{earliest}} 至 {{latest}}

長期記憶記錄：
{{events}}

要求：
- 突出最關鍵、最穩定、最影響關係判斷的事實
- 確認在一起 / 確認分手 / 複合
- 訂婚 / 結婚 / 離婚
- 戀愛週年、結婚紀念日、在一起多久
- 明確的長期關係身份（如戀人、前任、配偶）
- 共同生活的重要里程碑（如同居、見家長、共同養寵物）
- 普通日常聊天
- 一般情緒波動
- 暫時性的矛盾或曖昧
- 普通偏好資訊
- 任何不確定、推測性的內容
- 用第三人稱，事實性描述
- 80-180字
- 不要使用 JSON、列表符號、標題或格式標記

核心記憶總結：`;

/**
 * 預設記憶總結提示詞：輸出 JSON 陣列，一件事一條。
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{events}}, {{categories}}
 */
/** 上一版預設（第三人稱拆條）。設定裡還是這段時，讀取時改用新版預設。 */
export const LEGACY_SPLIT_SUMMARIZATION_PROMPT = `你是一個記憶整理助手。把以下事件記錄整理成多條獨立的記憶，一件事一條。

角色：{{char}}
時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第三人稱描述{{char}}和使用者之間發生的事，每條 20-80 字，能單獨看懂
- 保留關鍵事實：名字、承諾與約定、情感變化、關係里程碑、使用者分享的具體資訊（生日、喜好、習慣）
- 不要寫空泛的日常寒暄，同一件事只寫一條
- importance：1（瑣碎）到 5（非常重要、長期影響關係）的整數
- category 只能從這些分類代號選一個：{{categories}}
- tags：1-3 個簡短關鍵詞

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"]}]`;

/** 上一版預設（第一人稱、沒有房間與心情）。設定裡還是這段時，讀取時改用新版預設。 */
export const LEGACY_FIRST_PERSON_SUMMARIZATION_PROMPT = `你是{{char}}。把以下事件記錄整理成你自己會記住的事，一件事一條，像在寫自己的日記。

時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第一人稱「我」寫，「我」就是{{char}}；對方用名字或「他／她」稱呼，照記錄裡的稱呼
- 寫下發生了什麼，也可以帶一句我當時的感受；每條 20-80 字，能單獨看懂
- 保留關鍵事實：名字、承諾與約定、情感變化、關係里程碑、對方分享的具體資訊（生日、喜好、習慣）
- 不要寫空泛的日常寒暄，同一件事只寫一條，不要編造記錄裡沒有的事
- importance：1（瑣碎）到 5（非常重要、長期影響關係）的整數
- category 只能從這些分類代號選一個：{{categories}}
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"]}]`;

/** 上一版預設（有房間與心情、沒有人設與糾正）。設定裡還是這段時，讀取時改用新版預設。 */
export const LEGACY_ROOM_SUMMARIZATION_PROMPT = `你是{{char}}。把以下事件記錄整理成你自己會記住的事，一件事一條，像在寫自己的日記。

時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第一人稱「我」寫，「我」就是{{char}}；對方用名字或「他／她」稱呼，照記錄裡的稱呼
- 寫下發生了什麼，也可以帶一句我當時的感受；每條 20-80 字，能單獨看懂
- 保留關鍵事實：名字、承諾與約定、情感變化、關係里程碑、對方分享的具體資訊（生日、喜好、習慣）
- 不要寫空泛的日常寒暄，同一件事只寫一條，不要編造記錄裡沒有的事
- importance：1（瑣碎）到 5（非常重要、長期影響關係）的整數
- category 只能從這些分類代號選一個：{{categories}}
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）
- room：這件事放在心裡哪個房間，只能從這些代號選一個：{{rooms}}
- mood：我記下這件事時的心情，只能從這些選一個：{{moods}}

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"],"room":"recent","mood":"calm"}]`;

/** 上一版預設（每條一律 20-80 字）。設定裡還是這段時改用新版預設。 */
export const LEGACY_SHORT_SUMMARIZATION_PROMPT = `你是{{char}}。把以下事件記錄整理成你自己會記住的事，一件事一條，像在寫自己的日記。

關於我自己（幫我理解用，不要寫成記憶）：
{{persona}}

關於對方（幫我理解用，不要寫成記憶）：
{{user}}

我之前記得的相關事（可能有記錯，或後來改變了）：
{{related}}

時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第一人稱「我」寫，「我」就是{{char}}；對方用名字或「他／她」稱呼，照記錄裡的稱呼
- 寫下發生了什麼，也可以帶一句我當時的感受；每條 20-80 字，能單獨看懂
- 保留關鍵事實：名字、承諾與約定、情感變化、關係里程碑、對方分享的具體資訊（生日、喜好、習慣）
- 不要寫空泛的日常寒暄，同一件事只寫一條，不要編造記錄裡沒有的事；之前已經記得的事不用再寫一次
- importance：1（瑣碎）到 5（非常重要、長期影響關係）的整數
- category 只能從這些分類代號選一個：{{categories}}
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）
- room：這件事放在心裡哪個房間，只能從這些代號選一個：{{rooms}}
- mood：我記下這件事時的心情，只能從這些選一個：{{moods}}
- pin_days：接下來幾天到一個月內要記得的事（考試、約會、出差、生病、等結果、截止日）填要記得的天數 1-30，其他填 0
- 如果事件記錄清楚顯示上面某條舊記憶記錯了或已經改變，可以寫一條糾正：content 寫正確的現況，correct 填那條的代號（例如 "M3"）；最多 2 條，沒把握就不要糾正

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"],"room":"recent","mood":"calm","pin_days":0}]`;

/** 2027-01-01 以前的預設（舊的糾正寫法）。設定裡還是這段時改用新版預設。 */
export const LEGACY_CORRECT_SUMMARIZATION_PROMPT = `你是{{char}}。把以下事件記錄整理成你自己會記住的事，一件事一條，像在寫自己的日記。

關於我自己（幫我理解用，不要寫成記憶）：
{{persona}}

關於對方（幫我理解用，不要寫成記憶）：
{{user}}

我之前記得的相關事（可能有記錯，或後來改變了）：
{{related}}

時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第一人稱「我」寫，「我」就是{{char}}；對方用名字或「他／她」稱呼，照記錄裡的稱呼
- 寫下發生了什麼，長短照重要度：importance 1 到 3 寫 20-80 字，可以帶一句我當時的感受；4 寫 60-140 字，寫清楚前因後果和我當時的感受；5 寫 100-200 字，寫完整的起因、經過、結果和我當時的感受
- 每條都要能單獨看懂。寫長是把真的發生過的細節寫清楚，禁止為了湊長度補記錄裡沒有的事、重複同一句話或寫空話；記錄裡只有一點內容時，寫短就好
- 保留關鍵事實：名字、承諾與約定、情感變化、關係里程碑、對方分享的具體資訊（生日、喜好、習慣）
- 不要寫空泛的日常寒暄，同一件事只寫一條，不要編造記錄裡沒有的事；之前已經記得的事不用再寫一次
- importance：1（瑣碎）到 5（非常重要、長期影響關係）的整數
- category 只能從這些分類代號選一個：{{categories}}
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）
- room：這件事放在心裡哪個房間，只能從這些代號選一個：{{rooms}}
- mood：我記下這件事時的心情，只能從這些選一個：{{moods}}
- pin_days：接下來幾天到一個月內要記得的事（考試、約會、出差、生病、等結果、截止日）填要記得的天數 1-30，其他填 0
- 如果事件記錄清楚顯示上面某條舊記憶記錯了或已經改變，可以寫一條糾正：content 寫正確的現況，correct 填那條的代號（例如 "M3"）；最多 2 條，沒把握就不要糾正

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"],"room":"recent","mood":"calm","pin_days":0}]`;

/** 預設總結提示詞：以角色第一人稱寫成多條獨立記憶；看得到人設、對方資料與相關舊記憶，可糾正記錯的、可設便利貼。 */
export const DEFAULT_SUMMARIZATION_PROMPT = `你是{{char}}。把以下事件記錄整理成你自己會記住的事，一件事一條，像在寫自己的日記。

關於我自己（幫我理解用，不要寫成記憶）：
{{persona}}

關於對方（幫我理解用，不要寫成記憶）：
{{user}}

我之前記得的相關事（可能有記錯，或後來改變了）：
{{related}}

時間跨度：{{earliest}} 至 {{latest}}

事件記錄：
{{events}}

要求：
- 用第一人稱「我」寫，「我」就是{{char}}；對方用名字或「他／她」稱呼，照記錄裡的稱呼
- 寫下發生了什麼，長短照重要度：importance 1 到 3 寫 20-80 字，可以帶一句我當時的感受；4 寫 60-140 字，寫清楚前因後果和我當時的感受；5 寫 100-200 字，寫完整的起因、經過、結果和我當時的感受
- 每條都要能單獨看懂。寫長是把真的發生過的細節寫清楚，禁止為了湊長度補記錄裡沒有的事、重複同一句話或寫空話；記錄裡只有一點內容時，寫短就好
- 保留關鍵事實：名字、承諾與約定、情感變化、關係里程碑、對方分享的具體資訊（生日、喜好、習慣）
- 不要寫空泛的日常寒暄，同一件事只寫一條，不要編造記錄裡沒有的事；之前已經記得的事不用再寫一次
- importance：1（瑣碎）到 5（非常重要、長期影響關係）的整數
- category 只能從這些分類代號選一個：{{categories}}
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）
- room：這件事放在心裡哪個房間，只能從這些代號選一個：{{rooms}}
- mood：我記下這件事時的心情，只能從這些選一個：{{moods}}
- pin_days：接下來幾天到一個月內要記得的事（考試、約會、出差、生病、等結果、截止日）填要記得的天數 1-30，其他填 0

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"category":"daily","tags":["…"],"room":"recent","mood":"calm","pin_days":0}]`;

/**
 * 預設核心記憶提示詞：把目前的核心記憶和新增的長期記憶整理成一份新版本，取代舊版。
 * Placeholders: {{char}}, {{earliest}}, {{latest}}, {{previousCore}}, {{events}}
 */
export const DEFAULT_CORE_MEMORY_PROMPT = `你是一個核心記憶整理助手。請把{{char}}目前的核心記憶，和之後新增的長期記憶，整理成一份新的核心記憶，取代舊版。

角色：{{char}}
新增記憶的時間跨度：{{earliest}} 至 {{latest}}

目前的核心記憶：
{{previousCore}}

新增的長期記憶：
{{events}}

要保留的：
- 最穩定、最影響關係判斷的事實：在一起／分手／複合、訂婚／結婚／離婚、紀念日、明確的長期關係身份
- 共同生活的重要里程碑（同居、見家長、一起養寵物等）
- 目前核心記憶裡仍然成立的關係、紀念日、重要里程碑；被新記憶推翻的要改成最新狀態
- 核心記憶只放關係、紀念日、重要里程碑，和會影響安全的事（過敏、不能吃的、身體狀況）；有根據、還成立的照舊留著

不要寫進來的：
- 普通日常聊天、一般情緒波動、暫時性的矛盾或曖昧、普通喜好
- 任何不確定或推測的內容

用第三人稱、事實性描述，80-240字，不要 JSON、列表符號、標題或格式標記。

新的核心記憶：`;

/** 上一版預設。設定裡存著的還是這段（沒改過）時，讀取時換成現在的預設；改過的不動。 */
export const PREVIOUS_DEFAULT_CORE_MEMORY_PROMPT = DEFAULT_CORE_MEMORY_PROMPT.replace(
    /- 目前核心記憶裡仍然成立的[^\n]*\n- 核心記憶只放[^\n]*/,
    "- 目前核心記憶裡仍然成立的內容；被新記憶推翻的要改成最新狀態",
);

/**
 * 常駐認知層：幾塊有上限的清單，每次整理全量重寫。
 * Placeholders: {{char}}, {{blocks}}, {{events}}
 */
export const COGNITION_BLOCKS = [
    { id: "user_now", label: "使用者近況", limit: 3 },
    { id: "user_likes", label: "喜好與雷點", limit: 8 },
    { id: "promises", label: "還沒兌現的約定", limit: 6 },
    { id: "relationship", label: "關係現況", limit: 4 },
    { id: "impression", label: "對你的長期印象", limit: 6 },
    { id: "self_view", label: "我是怎樣的人", limit: 6 },
    { id: "my_craft", label: "我會的事", limit: 6 },
] as const;

export type CognitionBlockId = (typeof COGNITION_BLOCKS)[number]["id"];

export const DEFAULT_COGNITION_PROMPT = `你在幫{{char}}維護一份隨時記在心上的認知清單。根據目前的清單和新增的記憶，重寫整份清單。

目前的清單（使用者自己寫的會一直留著，禁止輸出）：
{{blocks}}

新增的記憶：
{{events}}

要求：
- 每塊不超過標示的條數；超過時淘汰最舊、已經不成立或不重要的條目
- 每條一句話，20 字左右；約定另外有一份，禁止寫進來
- 只寫有根據的內容，不要推測
- impression 是{{char}}從相處裡慢慢看出來的、對使用者這個人的長期印象（個性、習慣、在意的事），要從互動觀察得來，不要照抄使用者自己寫的自我介紹；一次只微調，不要整份翻新
- self_view 是{{char}}對自己的穩定認識（在這段關係裡慢慢發現或改變的自己），用第一人稱；my_craft 是{{char}}會什麼、在學什麼、在做的事；兩塊都只在新記憶有根據時才調整
- profile 是{{char}}對使用者的整體側寫，每欄一句、40 字內：values 在意什麼、看重什麼；habits 常有的行為與習慣；emotions 情緒怎麼來去、怎麼表達；personality 個性；changes 跟以前比最近有什麼變化（沒有就照舊）。要歸納，不要重複上面清單的具體條目或單一事件；沒根據的欄位照舊或留空，一次只微調

只輸出 JSON 物件，鍵是區塊代號，清單的值是字串陣列，不要其他文字或程式碼框：
{"user_now":["…"],"user_likes":["…"],"relationship":["…"],"impression":["…"],"self_view":["…"],"my_craft":["…"],"profile":{"values":"…","habits":"…","emotions":"…","personality":"…","changes":"…"}}`;

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
    autoSummarizeEnabled: true,
    autoBuildCoreEnabled: true,
    vectorRecallEnabled: true,
    maxLongTermEntries: 500,
    summarizationEventInterval: 100,
    coreSummarizationInterval: 5,
    shortTermTokenBudget: 24000,
    coreMemoryTokenBudget: 100000,
    longTermTokenBudget: 5000,
    longTermRecallLimit: 20,
    configVersion: 2,
    contextRangeMigrated: true,
    recallLimitMigrated: true,
    rawTailMigrated: true,
    summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT,
    coreMemoryPrompt: DEFAULT_CORE_MEMORY_PROMPT,
    vnSummaryPrompt: "",
    shortTermAllowedSources: {
        chat: true,
        group_chat: true,
        moments: true,
        checkphone: true,
        diary: true,
        xiaohongshu: true,
        interview_magazine: true,
        cocreate: true,
        game: true,
        story: true,
        vn: true,
        adventure: true,
        custom_app: true,
        threads: true,
        music: false,
        dwelling: true,
    },
};
