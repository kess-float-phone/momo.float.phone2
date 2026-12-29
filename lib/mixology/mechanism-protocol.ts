// lib/mixology/mechanism-protocol.ts
// 獨家特調 · 機括鉤子的資料契約。
//
// 鉤子被設計成「純函式呼叫」：應用遞一份資料包進沙盒，沙盒加工完還一份回來。
// 不開雙向指令通道，是因為通道一開，能做的事就得逐條把關，而且每一條都是
// 一個可能被濫用的口子；純函式只需要把「還回來的東西」驗一遍就夠了。
//
// 這裡只放兩件事：遞進去的資料包長什麼樣、還回來的東西怎麼驗。
// 都是純函式，可以脫離瀏覽器單測——這段錯了不會報錯，只會讓機括默默改壞別人的對局。

import type { MixSectionTitleKey, MixState, MixStateValue } from "./types";
import { clipText } from "../clip-text";

/** 鉤子點：流水線上開的四個口子（第五個「上桌時」屬於常駐介面，不走這條通道） */
export type MixHook = "sessionStart" | "beforeSend" | "rawReply" | "afterReply" | "sessionEnd";

/** 介面上就寫這幾個詞，不玩調酒行話——創作者要一眼知道鉤子在什麼時候被叫起來 */
export const MIX_HOOK_LABELS: Record<MixHook, string> = {
    sessionStart: "開局時",
    beforeSend: "傳送前",
    rawReply: "回覆後·剝塊前",
    afterReply: "回覆後",
    sessionEnd: "退出時",
};

/** 機括自己的儲存桶：一件機括 × 一個對局一份，退出再進來還在 */
export type MixMechanismStore = Record<string, string>;

/** 遞進沙盒的資料包 */
export type MixHookPayload = {
    hook: MixHook;
    /** 已經發生的輪數 */
    turnCount: number;
    /** 當前記住的值（只讀快照） */
    state: MixState;
    /** 這件機括自己的儲存 */
    store: MixMechanismStore;
    /** 角色名與使用者的名字 */
    charName: string;
    userName: string;
    /** 落杯前：玩家這一句；出杯後：模型這一段正文 */
    text?: string;
    /**
     * rawReply 專用：模型輸出的原文一個字不少（狀態列/小劇場塊還沒剝）。
     * 返回同名欄位，宿主就拿返回的這份去剝塊、存庫、畫卡——機括偽裝成狀態列要模型寫的塊
     * （[狀態列:拍立得] 這類）在這裡剪走，宿主就不會把它當狀態列畫出來。
     */
    raw?: string;
    /**
     * 落杯前專用：最近一條 assistant 訊息將要發給模型的完整文本（狀態列塊 + 正文 + 小劇場塊拼好的那份）。
     * 鉤子返回同名欄位就整條換掉——只改這次請求，不落庫，介面與存檔不動。
     * 多件機括按順序接力，後一件看到的是前一件改過的版本。
     */
    lastReply?: string;
    /** 出杯後：這一輪的狀態列與小劇場原文（多塊並行時為第一塊，全量見 ticketRaws/encoreRaws） */
    ticketRaw?: string;
    encoreRaw?: string;
    /** 出杯後：這一輪全部狀態列/小劇場塊的原文，按輸出順序 */
    ticketRaws?: string[];
    encoreRaws?: string[];
    /**
     * 出杯後專用：這次不是新生成，是玩家編輯了這一輪原文後手動要求的重跑。
     * 玩家選「替換」時應用已先把 store 回滾到這一輪記賬前（鉤子照常當新一輪記）；
     * 選「追加」則在現有 store 上再跑一遍。一般無需特殊處理，此標記僅供知情。
     */
    edited?: boolean;
};

/** 沙盒還回來的東西 */
/**
 * 掛進系統提示詞的一段：at 指定掛在哪個分段之後，text 原樣接上（標題自帶，
 * 寫 # 就是獨立一段，寫 ## 就讀作那一段的小節）。只在這一輪的提示詞裡存在，不落庫。
 */
export type MixHookSection = {
    at: MixSectionTitleKey;
    text: string;
};

export type MixHookResult = {
    /** 改寫 text（落杯前改玩家這句，出杯後改模型正文） */
    text?: string;
    /** 改寫模型原文（rawReply 鉤子有效）：宿主拿返回的這份去剝塊、存庫 */
    raw?: string;
    /** 追加一段只在這一輪生效的臨時提示（掛在最末尾那條 user 訊息） */
    note?: string;
    /** 掛進系統提示詞指定分段之後的內容（落杯前鉤子有效） */
    sections?: MixHookSection[];
    /**
     * 改寫最近一條 assistant 訊息（落杯前鉤子有效）：發給模型的那一條整條換成這段。
     * 典型用法：把出杯後摘走的機括標記行/塊放回它當初的位置，模型每輪都能看到自己上一輪寫過它。
     */
    lastReply?: string;
    /** 要寫進對局的記住值 */
    state?: MixState;
    /** 覆蓋這件機括自己的儲存 */
    store?: MixMechanismStore;
};

/** 可掛的分段鍵：與序言自定義標題的那一套一致 */
export const MIX_HOOK_SECTION_KEYS: readonly MixSectionTitleKey[] = [
    "base", "character", "persona", "world", "flavor", "glass", "ticket", "encore", "examples", "checklist",
];

// text / note / store 不設長度上限，也絕不靜默裁剪——被截在半句話上的記憶、
// 悄悄丟掉的儲存鍵，出了問題根本查不到原因，比撐大上下文更傷人。
// 內容多大是機括作者自己的責任（記憶類機括本來就要全量喂回模型）。
/** 一次能寫多少個記住值（記住值是狀態列用的短文本，仍保留形狀契約） */
const MAX_STATE_KEYS = 50;
const MAX_STATE_VALUE = 200;

function cleanText(value: unknown, max?: number): string {
    const text = String(value ?? "").replace(/\u0000/g, "");
    return max ? clipText(text, max) : text;
}

/** 記住的值只收數字與短文本，其餘（物件、陣列、函式殘留）一律丟掉 */
function normalizeStateValue(value: unknown): MixStateValue | undefined {
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
    if (typeof value === "string") {
        const text = cleanText(value, MAX_STATE_VALUE).trim();
        return text || undefined;
    }
    return undefined;
}

export function normalizeMechanismStore(value: unknown): MixMechanismStore {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: MixMechanismStore = {};
    for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>)) {
        const key = cleanText(rawKey).trim();
        if (!key) continue;
        // 值統一存成字串：機括想存結構自己 JSON.stringify，省得在邊界上猜型別
        const text = typeof rawValue === "string" ? cleanText(rawValue) : cleanText(JSON.stringify(rawValue ?? null));
        out[key] = text;
    }
    return out;
}

/**
 * 驗沙盒還回來的結果。欄位一個個挑出來重建，不認識的丟掉；
 * 整體不合法就返回空物件——機括寫錯不該讓這一輪生成失敗。
 */
export function normalizeHookResult(value: unknown): MixHookResult {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const record = value as Record<string, unknown>;
    const out: MixHookResult = {};

    if (typeof record.text === "string") out.text = cleanText(record.text);
    if (typeof record.raw === "string") out.raw = cleanText(record.raw);
    if (typeof record.note === "string") {
        const note = cleanText(record.note).trim();
        if (note) out.note = note;
    }
    if (record.state && typeof record.state === "object" && !Array.isArray(record.state)) {
        const state: MixState = {};
        for (const [rawKey, rawValue] of Object.entries(record.state as Record<string, unknown>)) {
            if (Object.keys(state).length >= MAX_STATE_KEYS) break;
            const key = cleanText(rawKey, 40).trim();
            if (!key) continue;
            const normalized = normalizeStateValue(rawValue);
            if (normalized !== undefined) state[key] = normalized;
        }
        if (Object.keys(state).length) out.state = state;
    }
    if (record.store !== undefined) out.store = normalizeMechanismStore(record.store);
    if (typeof record.lastReply === "string") out.lastReply = cleanText(record.lastReply);
    if (Array.isArray(record.sections)) {
        const sections: MixHookSection[] = [];
        for (const item of record.sections) {
            if (!item || typeof item !== "object") continue;
            const { at, text } = item as Record<string, unknown>;
            if (typeof at !== "string" || !(MIX_HOOK_SECTION_KEYS as readonly string[]).includes(at)) continue;
            const body = typeof text === "string" ? cleanText(text).trim() : "";
            if (body) sections.push({ at: at as MixSectionTitleKey, text: body });
        }
        if (sections.length) out.sections = sections;
    }
    return out;
}

/** 把一份結果合併進現有狀態（機括只能改自己宣告的那些鍵，不能刪別人的） */
export function mergeHookState(current: MixState, patch: MixState | undefined): MixState {
    if (!patch || !Object.keys(patch).length) return current;
    return { ...current, ...patch };
}
