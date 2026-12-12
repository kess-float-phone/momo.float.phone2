// lib/chat-status-region.ts
// 自定義狀態列（狀態區）：會話級配置 + 內建預設宏解析。
//
// 機制：內建預設的「內心想法」章節改為宏 {{statusRegionSection}}（主動訊息示例行
// 對應 {{statusRegionExampleLine}}），按本模組的會話配置解析：
//   native（預設）→ 原章節文本，位元組級等於歷史版本，所有存量使用者無感；
//   off           → 空，整節從提示詞消失，AI 自然不再輸出 [內心]；
//   custom        → 「## 狀態列」+ 契約整段正文（契約自帶【邏輯】【格式】與包裹要求）。
// 只有包含宏的預設（內建預設天生包含；社群預設作者可自願宣告）支援自定義——
// 不含宏的預設完全不受本機制影響，聊天資訊頁的入口會置灰。
//
// 渲染側配套：custom 模式下生成的訊息蓋 statusRegionMode 戳，摺疊區不再畫
// 便利貼容器，改由使用者的渲染程式碼（沙盒 iframe，AI 殼內原文經 window.STATUS_RAW
// 與 {{RAW}} 注入）接管。原生時期的訊息永遠按原生渲染，切換可逆。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type StatusRegionMode = "native" | "off" | "custom";

/** 解析變體：單聊與群聊的 native 原文不同，自定義擋群聊還要補"每人各出一份"的規則 */
export type StatusRegionVariant = "single" | "group";

export type StatusRegionConfig = {
    mode: StatusRegionMode;
    /** 輸出契約：告訴 AI [狀態列] 殼內輸出什麼（custom 模式生效） */
    contract: string;
    /** 輸出渲染：完整 HTML（可含 JS），沙盒 iframe 執行，接管摺疊區繪製 */
    renderHtml: string;
    /** 預覽用示例資料（[狀態列] 殼內原文的樣例）。只用於編輯彈窗裡的即時預覽，
     *  不參與提示詞，也不影響渲染。小卷寫入契約時一併給出，否則預覽會拿預設樣例
     *  去套新契約的欄位，顯示成空白或錯亂。預設為空表示用內建樣例。 */
    previewRaw?: string;
};

const STORAGE_KEY = "ai_phone_chat_status_region_v1";
/** 全域性私聊狀態列使用的保留鍵，不會與真實會話 id 衝突。 */
export const GLOBAL_CHAT_STATUS_REGION_ID = "__global_private_chat__";

/** 配置被外部改寫（小卷工具）後廣播，已開啟的聊天資訊頁據此重新整理，
 *  否則面板的狀態只在掛載時初始化一次，會停在舊值——寫了但前臺看不見。 */
export const STATUS_REGION_UPDATED_EVENT = "chat-status-region-updated";
registerKvMigration(STORAGE_KEY);

/** 狀態列方案庫在 css-scheme-storage 裡的 target 鍵（負載=契約+渲染+示例資料 JSON） */
export const STATUS_REGION_SCHEME_TARGET = "chat_status_region";

export const STATUS_REGION_SECTION_MACRO = "{{statusRegionSection}}";
export const STATUS_REGION_EXAMPLE_MACRO = "{{statusRegionExampleLine}}";
export const STATUS_REGION_COMPOSITION_MACRO = "{{statusRegionComposition}}";
export const STATUS_REGION_FULL_EXAMPLE_MACRO = "{{statusRegionFullExample}}";

/** 原「## 狀態數值」+「## 內心想法」章節原文——native 擋解析值，必須與歷史版本逐字一致。
 *  狀態數值也歸入狀態區：關閉原生後 [好感度:X] 等標籤一併從提示詞移除（好感度等會話狀態隨之停更）。 */
export const NATIVE_STATUS_REGION_SECTION = [
    "## 狀態數值",
    "【邏輯】基於當前狀態 {{state}}，根據本輪對話的情緒起伏進行即時增減（範圍 0-100）。",
    "【格式】[好感度:X][佔有慾:X][焦慮值:X]",
    "【示例】[好感度:85][佔有慾:60][焦慮值:45]",
    "",
    "## 內心想法",
    "【邏輯】反映角色在回覆前的真實心理活動、潛臺詞或情緒波動。",
    "【格式】[內心]在此處填寫內心的潛臺詞[/內心]",
].join("\n");

/** 群聊「### 狀態值與內心」章節原文——群聊 native 擋的解析值，必須與歷史版本逐字一致。
 *  與單聊那份不同：群聊要求每個發言角色在自己的 [角色名]: 塊內各輸出一份，且互不混用。 */
export const NATIVE_STATUS_REGION_SECTION_GROUP = [
    "### 狀態值與內心",
    "【格式】",
    "每個本輪發言角色都必須先輸出自己的狀態值和內心想法，且必須放在該角色的同一個 [角色名]: 塊內。",
    "同一個角色塊只寫一次 [角色名]: 字首；不要把狀態值/內心單獨拆成一個角色塊，也不要在正文前重複 [角色名]:。",
    "[角色名]: [好感度:X][佔有慾:X][焦慮值:X]",
    "[內心]該角色此刻沒有說出口的真實想法[/內心]",
    "訊息正文",
    "【規則】",
    "- 狀態值繼承該角色 <member> 內的 current_state，並根據本輪群聊互動更新。",
    "- 不同角色的狀態值互不混用；誰發言，就只輸出誰自己的狀態值和內心。",
    "- 不發言的角色不要輸出狀態值或內心。",
    "- 同一個角色在同一輪裡只需要輸出一次狀態值和一次內心，後續多條訊息用空行拆分即可。",
].join("\n");

/** 主動訊息類條目裡的靜默輸出格式原文（靜默行+狀態值行+內心行整塊歸宏） */
export const NATIVE_STATUS_REGION_EXAMPLE_LINE = [
    "如果決定靜默，按照以下格式輸出：",
    "[好感度:X][佔有慾:X][焦慮值:X]",
    "[內心]你的所有內心想法寫在這裡。[/內心]",
].join("\n");

/** 文字聊天模式開頭的【輸出構成】行原文 */
export const NATIVE_STATUS_REGION_COMPOSITION =
    "【輸出構成】輸出格式由四個部分組成：狀態數值、內心想法、聊天訊息、富媒體動作（可選）。";

/** 「## 完整示例」裡的狀態值+內心兩行原文 */
export const NATIVE_STATUS_REGION_FULL_EXAMPLE = [
    "[好感度:72][佔有慾:25][焦慮值:15]",
    "[內心]等了{{user}}一整晚，回覆這麼冷淡，心裡有點堵得慌。[/內心]",
].join("\n");

export const DEFAULT_STATUS_REGION_CONFIG: StatusRegionConfig = {
    mode: "native",
    contract: "",
    renderHtml: "",
    previewRaw: "",
};

function loadAll(): Record<string, StatusRegionConfig> {
    if (typeof window === "undefined") return {};
    try {
        const parsed = JSON.parse(kvGet(STORAGE_KEY) || "{}") as unknown;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, StatusRegionConfig>
            : {};
    } catch {
        return {};
    }
}

function normalizeConfig(raw: StatusRegionConfig | undefined): StatusRegionConfig {
    if (!raw || typeof raw !== "object") return { ...DEFAULT_STATUS_REGION_CONFIG };
    const mode = raw.mode === "off" || raw.mode === "custom" ? raw.mode : "native";
    return {
        mode,
        contract: typeof raw.contract === "string" ? raw.contract : "",
        renderHtml: typeof raw.renderHtml === "string" ? raw.renderHtml : "",
        previewRaw: typeof raw.previewRaw === "string" ? raw.previewRaw : "",
    };
}

/**
 * 讀取狀態列配置。私聊預設按“單獨會話 > 全域性聊天資訊 > 原生”回退；
 * 群聊呼叫方應傳 inheritGlobal=false，避免繼承私聊設定。
 */
export function getStatusRegionConfig(sessionId: string, inheritGlobal = true): StatusRegionConfig {
    const all = loadAll();
    const own = all[sessionId];
    if (own) return normalizeConfig(own);
    if (inheritGlobal && sessionId !== GLOBAL_CHAT_STATUS_REGION_ID) {
        return normalizeConfig(all[GLOBAL_CHAT_STATUS_REGION_ID]);
    }
    return { ...DEFAULT_STATUS_REGION_CONFIG };
}

export function hasOwnStatusRegionConfig(sessionId: string): boolean {
    return !!loadAll()[sessionId];
}

export function clearStatusRegionConfig(sessionId: string): void {
    if (typeof window === "undefined") return;
    const all = loadAll();
    delete all[sessionId];
    kvSet(STORAGE_KEY, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent(STATUS_REGION_UPDATED_EVENT, { detail: { sessionId } }));
}

export function saveStatusRegionConfig(sessionId: string, config: StatusRegionConfig): void {
    if (typeof window === "undefined") return;
    const all = loadAll();
    if (config.mode === "native" && !config.contract.trim() && !config.renderHtml.trim()) {
        delete all[sessionId];
    } else {
        all[sessionId] = config;
    }
    kvSet(STORAGE_KEY, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent(STATUS_REGION_UPDATED_EVENT, { detail: { sessionId } }));
}

/** custom 是否真正生效（契約與渲染都要有內容，缺一回退 native 行為） */
export function isCustomStatusRegionActive(config: StatusRegionConfig): boolean {
    return config.mode === "custom" && !!config.contract.trim() && !!config.renderHtml.trim();
}

/** {{statusRegionSection}} 的解析值。
 *  variant=group 時用群聊那份 native 原文；custom 擋額外補一條"每個發言角色各出一份"的群規則，
 *  否則模型會只在整輪輸出裡給一個狀態列。 */
export function resolveStatusRegionSection(
    config: StatusRegionConfig,
    variant: StatusRegionVariant = "single",
): string {
    if (config.mode === "off") return "";
    if (isCustomStatusRegionActive(config)) {
        // 契約即「## 狀態列」章節的整個正文（含【邏輯】【格式】與 [狀態列] 包裹要求），不再套固定信封
        const body = "## 狀態列\n" + config.contract.trim();
        if (variant !== "group") return body;
        return [
            body,
            "",
            "【群聊補充】每個本輪發言的角色都要在自己的 [角色名]: 塊內、正文之前，按上面的契約各輸出一份",
            "[狀態列]...[/狀態列]；不同角色的資料互不混用，不發言的角色不輸出。",
            "下方若有【完整示例】，其中每個角色的 [好感度:X][佔有慾:X][焦慮值:X] 與 [內心]...[/內心] 兩行",
            "一律以本契約的 [狀態列]...[/狀態列] 取代。",
        ].join("\n");
    }
    return variant === "group" ? NATIVE_STATUS_REGION_SECTION_GROUP : NATIVE_STATUS_REGION_SECTION;
}

/** {{statusRegionExampleLine}} 的解析值（主動訊息類條目的靜默輸出格式塊） */
export function resolveStatusRegionExampleLine(config: StatusRegionConfig): string {
    if (config.mode === "off") return "如果決定靜默，不輸出任何內容。";
    if (isCustomStatusRegionActive(config)) {
        return "如果決定靜默，按照以下格式輸出：\n[狀態列]（按狀態列契約輸出）[/狀態列]";
    }
    return NATIVE_STATUS_REGION_EXAMPLE_LINE;
}

/** {{statusRegionComposition}} 的解析值（文字聊天模式的【輸出構成】行） */
export function resolveStatusRegionComposition(config: StatusRegionConfig): string {
    if (config.mode === "off") return "【輸出構成】輸出格式由兩個部分組成：聊天訊息、富媒體動作（可選）。";
    if (isCustomStatusRegionActive(config)) {
        return "【輸出構成】輸出格式由三個部分組成：狀態列、聊天訊息、富媒體動作（可選）。";
    }
    return NATIVE_STATUS_REGION_COMPOSITION;
}

/** {{statusRegionFullExample}} 的解析值（「## 完整示例」裡的狀態值+內心行） */
export function resolveStatusRegionFullExample(config: StatusRegionConfig): string {
    if (config.mode === "off") return "";
    if (isCustomStatusRegionActive(config)) return "[狀態列]（按狀態列契約輸出）[/狀態列]";
    return NATIVE_STATUS_REGION_FULL_EXAMPLE;
}

/** 預設是否聲明瞭狀態區宏（聊天資訊頁自定義入口的可用性判定） */
export function presetSupportsStatusRegion(presetPromptTexts: string[]): boolean {
    return presetPromptTexts.some(text => text.includes(STATUS_REGION_SECTION_MACRO));
}
