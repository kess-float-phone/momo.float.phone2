"use client";

// 聊天室全屏特效（微信同款）：訊息文本包含觸發詞時播放全屏動畫。
// 兩類配置，均為全域性、所有會話共用，在聊天設定面板中管理：
// - 表情雨規則：觸發詞 + 自定義表情，使用者可增刪；
// - 內建全屏特效：禮花/煙花/愛心/炸彈/骰子，固定條目、可開關；只能通過
//   單獨傳送特效圖示觸發（表情面板「特效」欄點選直髮）。

import { kvGet, kvSet } from "./kv-db";

export type ChatScreenEffectType = "emoji_rain" | "confetti" | "fireworks" | "hearts" | "bomb" | "dice";
export type BuiltinScreenEffectType = Exclude<ChatScreenEffectType, "emoji_rain">;

export type ChatScreenEffectRule = {
    id: string;
    /** 觸發詞：訊息包含即觸發；支援逗號/頓號/空格分隔多個 */
    keyword: string;
    /** 表情雨使用的表情（支援多個，如 "🎂🎉"） */
    emojis: string;
    enabled: boolean;
};

export type BuiltinScreenEffectSetting = {
    enabled: boolean;
};

export type ChatScreenEffectMatch = {
    effect: ChatScreenEffectType;
    emojis: string;
};

const RAIN_RULES_KEY = "chat-screen-effect-rules";
const BUILTIN_SETTINGS_KEY = "chat-screen-effect-builtins";
const MAX_RULES = 50;
const MAX_KEYWORD_LENGTH = 60;
const MAX_EMOJIS_LENGTH = 16;

export const CHAT_SCREEN_EFFECT_RULES_EVENT = "chat-screen-effect-rules-updated";

// 表情雨預置規則（可改可刪）。順序即優先順序：更具體的觸發詞放前面。
const DEFAULT_RAIN_RULES: ChatScreenEffectRule[] = [
    { id: "preset_birthday", keyword: "生日快樂", emojis: "🎂🎉", enabled: true },
    { id: "preset_fortune", keyword: "恭喜發財", emojis: "🧧", enabled: true },
    { id: "preset_kiss", keyword: "麼麼噠", emojis: "💋", enabled: true },
    { id: "preset_miss", keyword: "想你了", emojis: "🌟", enabled: true },
    { id: "preset_night", keyword: "晚安", emojis: "🌙✨", enabled: true },
];

// 內建全屏特效：圖示就是唯一觸發方式——單獨發一條只含該圖示的訊息（表情面板
// 「特效」欄點選即發這種訊息），夾在文字裡不觸發
export const BUILTIN_SCREEN_EFFECTS: {
    type: BuiltinScreenEffectType;
    name: string;
    icon: string;
}[] = [
    { type: "fireworks", name: "全螢幕煙火", icon: "🎆" },
    { type: "hearts", name: "全螢幕愛心", icon: "💗" },
    { type: "confetti", name: "全螢幕彩帶", icon: "🎊" },
    { type: "bomb", name: "全螢幕炸彈", icon: "💣" },
    { type: "dice", name: "擲骰子", icon: "🎲" },
];

function notifyRulesUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CHAT_SCREEN_EFFECT_RULES_EVENT));
    }
}

function normalizeRainRule(raw: unknown): ChatScreenEffectRule | null {
    if (!raw || typeof raw !== "object") return null;
    const rule = raw as Record<string, unknown>;
    // 相容首版資料：帶 effect 欄位的禮花規則併入內建禮花，不再作為表情雨規則保留
    if (rule.effect && rule.effect !== "emoji_rain") return null;
    const keyword = typeof rule.keyword === "string" ? rule.keyword.trim().slice(0, MAX_KEYWORD_LENGTH) : "";
    if (!keyword) return null;
    return {
        id: typeof rule.id === "string" && rule.id ? rule.id : `fx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        keyword,
        emojis: typeof rule.emojis === "string" ? rule.emojis.trim().slice(0, MAX_EMOJIS_LENGTH) : "",
        enabled: rule.enabled !== false,
    };
}

export function loadChatScreenEffectRules(): ChatScreenEffectRule[] {
    try {
        const raw = kvGet(RAIN_RULES_KEY);
        if (!raw) return DEFAULT_RAIN_RULES.map(rule => ({ ...rule }));
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return DEFAULT_RAIN_RULES.map(rule => ({ ...rule }));
        return parsed.map(normalizeRainRule).filter((rule): rule is ChatScreenEffectRule => rule !== null).slice(0, MAX_RULES);
    } catch {
        return DEFAULT_RAIN_RULES.map(rule => ({ ...rule }));
    }
}

export function saveChatScreenEffectRules(rules: ChatScreenEffectRule[]): void {
    kvSet(RAIN_RULES_KEY, JSON.stringify(rules.slice(0, MAX_RULES)));
    notifyRulesUpdated();
}

export function resetChatScreenEffectRules(): ChatScreenEffectRule[] {
    const rules = DEFAULT_RAIN_RULES.map(rule => ({ ...rule }));
    saveChatScreenEffectRules(rules);
    return rules;
}

export function createChatScreenEffectRule(): ChatScreenEffectRule {
    return {
        id: `fx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        keyword: "",
        emojis: "🎉",
        enabled: true,
    };
}

export function loadBuiltinScreenEffectSettings(): Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting> {
    let stored: Record<string, unknown> = {};
    try {
        const raw = kvGet(BUILTIN_SETTINGS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
    } catch {
        stored = {};
    }
    const result = {} as Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting>;
    for (const effect of BUILTIN_SCREEN_EFFECTS) {
        const entry = stored[effect.type];
        const record = entry && typeof entry === "object" ? entry as Record<string, unknown> : null;
        result[effect.type] = { enabled: record?.enabled !== false };
    }
    return result;
}

export function saveBuiltinScreenEffectSettings(settings: Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting>): void {
    kvSet(BUILTIN_SETTINGS_KEY, JSON.stringify(settings));
    notifyRulesUpdated();
}

export function resetBuiltinScreenEffectSettings(): Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting> {
    const result = {} as Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting>;
    for (const effect of BUILTIN_SCREEN_EFFECTS) {
        result[effect.type] = { enabled: true };
    }
    saveBuiltinScreenEffectSettings(result);
    return result;
}

// ── 擲骰子 ──────────────────────────────────────────────
// 點數擲定後作為「骰子氣泡」訊息進入聊天記錄（氣泡翻滾後定格點數），
// 內容文本帶結果供角色讀取，全屏動效播放同一點數。

export function rollChatDiceFace(): number {
    return 1 + Math.floor(Math.random() * 6);
}

export function formatChatDiceResultMessage(face: number): string {
    return `🎲 擲出了 ${face} 點`;
}

/** 整條訊息就是骰子圖示（表情面板點出的 🎲）→ 直接轉成骰子氣泡 */
export function isDiceOnlyMessage(text: string): boolean {
    if (text.trim() !== "🎲") return false;
    return loadBuiltinScreenEffectSettings().dice.enabled;
}

/** 注入聊天提示詞的特效說明；全部特效關閉時不注入 */
export function buildScreenEffectPromptHint(): string {
    try {
        const builtins = loadBuiltinScreenEffectSettings();
        const anyEnabled = BUILTIN_SCREEN_EFFECTS.some(effect => builtins[effect.type].enabled)
            || loadChatScreenEffectRules().some(rule => rule.enabled && rule.keyword);
        if (!anyEnabled) return "";
        // 前面留空行與上一板塊隔開（掛在自定義 APP 指令之後）
        return "\n\n### 聊天室全屏特效\n"
            + "想烘托氣氛時，單獨發一條只包含對應圖示的訊息即可觸發全屏動畫：煙花「🎆」、愛心「💗」、禮花「🎊」、炸彈「💣」、擲骰子「🎲」。圖示夾在其他文字裡不會觸發。"
            + "擲骰子會擲出 1-6 點，結果由系統旁白公佈（「🎲 擲出了 N 點」）。使用者擲的點數你能直接看到；你自己擲的結果要到下一輪才可見。請以旁白公佈的點數為準回應，不要自行編造點數。\n";
    } catch {
        return "";
    }
}

function keywordHit(text: string, keyword: string): boolean {
    return keyword
        .split(/[,，、\s]+/)
        .some(word => word && text.includes(word));
}

/** 首個命中的啟用規則：表情雨按「包含」匹配；內建全屏特效沒有觸發詞，
 *  只認整條訊息恰好是特效圖示本身（🎆💗🎊💣🎲），夾在句子裡不觸發 */
export function matchChatScreenEffectRule(text: string): ChatScreenEffectMatch | null {
    if (!text) return null;
    for (const rule of loadChatScreenEffectRules()) {
        if (rule.enabled && keywordHit(text, rule.keyword)) {
            return { effect: "emoji_rain", emojis: rule.emojis };
        }
    }
    const trimmed = text.trim();
    const builtins = loadBuiltinScreenEffectSettings();
    for (const effect of BUILTIN_SCREEN_EFFECTS) {
        if (trimmed === effect.icon && builtins[effect.type].enabled) {
            return { effect: effect.type, emojis: "" };
        }
    }
    return null;
}
