// lib/mixology/state.ts
// 獨家特調 · 記住的值 + 生效條件。
//
// 兩件事：
// ① 小票裡勾了「記住」的項，每輪從小票原文裡抽出來存進對局；抽不到就保留上一輪，
//    寧可停滯也不能跳變——數字突然歸零對玩家的破壞感遠大於這輪沒漲。
// ② 每件材料可以帶一個生效條件，裝配前逐條判定，不滿足的這一輪就當沒放。
//    條件是純資料比較，不做表示式求值，所以跟著材料分享出去也不執行任何東西。

import type {
    MixCompareOp,
    MixCondition,
    MixMaterial,
    MixMaterialKind,
    MixSession,
    MixSlotEntry,
    MixState,
    MixStateValue,
    MixTicketMaterial,
    MixTurn,
} from "./types";
import { readNumber } from "../number-draft";
import { MIX_SLOT_ORDER, MIX_SLOT_STACK, mixKindAllowsCondition } from "./types";

/**
 * 鍵名後面跟中英文冒號或等號，取到下一個分隔符為止。
 * 分隔符只認換行和分號/豎線（含全形）——逗號頓號不算，因為「地點：酒吧，吧檯角落」
 * 這種值裡本來就帶逗號，拿它斷句會把值截半截。
 */
const VAR_SEPARATORS = "\\n\\r;；|｜";

function buildVarPattern(name: string): RegExp {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[${VAR_SEPARATORS}])\\s*${escaped}\\s*[：:=][^\\S\\r\\n]*([^${VAR_SEPARATORS}]*)`, "i");
}

/** 從小票原文裡抽一個值；抽不到返回 undefined（呼叫方保留上一輪） */
export function extractMixVar(raw: string, name: string): MixStateValue | undefined {
    if (!raw || !name.trim()) return undefined;
    const matched = buildVarPattern(name.trim()).exec(raw);
    if (!matched) return undefined;
    const text = (matched[1] ?? "").trim();
    if (!text) return undefined;
    // 純數字（含正負號與小數）按數字存，條件裡才能比大小
    if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) return Number(text);
    return text;
}

/** 開局初值：小票裡宣告過初始值的項。多張小票按槽位順序合併，同名項先宣告的優先 */
export function initialMixState(ticket: MixTicketMaterial | MixTicketMaterial[] | undefined): MixState {
    const state: MixState = {};
    const tickets = Array.isArray(ticket) ? ticket : ticket ? [ticket] : [];
    for (const one of tickets) {
        for (const item of one.vars ?? []) {
            const name = item.name.trim();
            if (!name || Object.hasOwn(state, name)) continue;
            const initial = (item.initial ?? "").trim();
            if (!initial) continue;
            state[name] = /^[+-]?\d+(?:\.\d+)?$/.test(initial) ? Number(initial) : initial;
        }
    }
    return state;
}

/** 用這一輪的小票原文更新記住的值 */
export function advanceMixState(
    prev: MixState | undefined,
    ticket: MixTicketMaterial | undefined,
    ticketRaw: string | undefined,
): MixState {
    const next: MixState = { ...(prev ?? {}) };
    const declared = ticket?.vars ?? [];
    if (!declared.length || !ticketRaw) return next;
    for (const item of declared) {
        const name = item.name.trim();
        if (!name) continue;
        const value = extractMixVar(ticketRaw, name);
        if (value !== undefined) next[name] = value;
    }
    return next;
}

/** 回溯 / 重說 / 編輯之後：回到剩下最後一輪的快照 */
export function rollbackMixState(turns: MixTurn[], fallback: MixState): MixState {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
        const snapshot = turns[i].state;
        if (snapshot) return { ...snapshot };
    }
    return { ...fallback };
}

function compare(left: MixStateValue | undefined, op: MixCompareOp, right: string): boolean {
    if (left === undefined) return false;
    // 全形數字、千分位寫法照樣比大小
    const asNumber = (value: MixStateValue) => (typeof value === "number" ? value : /\s/.test(value.trim()) ? null : readNumber(value));
    const leftNum = asNumber(left);
    const rightNum = asNumber(right);
    if (leftNum !== null && rightNum !== null) {
        switch (op) {
            case ">": return leftNum > rightNum;
            case ">=": return leftNum >= rightNum;
            case "<": return leftNum < rightNum;
            case "<=": return leftNum <= rightNum;
            case "=": return leftNum === rightNum;
            case "!=": return leftNum !== rightNum;
        }
    }
    // 非數字：只有相等/不等有意義，大小比較一律不成立
    const leftText = String(left).trim();
    const rightText = right.trim();
    if (op === "=") return leftText === rightText;
    if (op === "!=") return leftText !== rightText;
    return false;
}

/** 判定時能看到的現場 */
export type MixConditionContext = {
    /** 已經發生的輪數 */
    turnCount: number;
    /** 當前記住的值 */
    state: MixState;
    /** 最近若干輪的正文（含玩家這一句），下標 0 是最近的一輪 */
    recentTexts: string[];
    /** 隨機源，注入是為了讓測試可復現 */
    random?: () => number;
};

/** 條件是否成立；不寫條件 = 一直成立 */
export function matchMixCondition(when: MixCondition | undefined, ctx: MixConditionContext): boolean {
    if (!when) return true;
    switch (when.type) {
        case "turn":
            return ctx.turnCount >= Math.max(0, Math.floor(when.after));
        case "var":
            return compare(Object.hasOwn(ctx.state, when.name) ? ctx.state[when.name] : undefined, when.op, when.value);
        case "keyword": {
            const words = when.words.map((w) => w.trim().toLowerCase()).filter(Boolean);
            if (!words.length) return false;
            const within = Math.max(1, Math.floor(when.within ?? 1));
            const haystack = ctx.recentTexts.slice(0, within).join("\n").toLowerCase();
            return words.some((word) => haystack.includes(word));
        }
        case "chance": {
            const percent = Math.max(0, Math.min(100, when.percent));
            if (percent <= 0) return false;
            if (percent >= 100) return true;
            return (ctx.random ?? Math.random)() * 100 < percent;
        }
        default:
            return true;
    }
}

/** 關鍵詞條件最多回看多少輪（與上架的上限一致）：長局裡別每輪都拼一大串正文 */
const MIX_KEYWORD_MAX_LOOKBACK = 50;

/** 從對局取出判定現場（下標 0 是最近的一輪） */
export function buildMixConditionContext(session: MixSession): MixConditionContext {
    return {
        turnCount: session.turns.length,
        state: session.state ?? {},
        recentTexts: session.turns.slice(-MIX_KEYWORD_MAX_LOOKBACK).reverse().map((t) => t.text),
    };
}

/**
 * 按生效條件篩出這一輪真正參與的材料。
 * 累加型的格保留全部命中的（小票/尾調也是——每件各自成塊），
 * 擇一型的格（角色卡/面具）只留第一件命中的；角色卡與面具不設條件，直接過。
 */
export function pickActiveMixMaterials(
    entries: Partial<Record<MixMaterialKind, { entry: MixSlotEntry; material: MixMaterial }[]>>,
    ctx: MixConditionContext,
): Partial<Record<MixMaterialKind, MixMaterial[]>> {
    const picked: Partial<Record<MixMaterialKind, MixMaterial[]>> = {};
    for (const kind of MIX_SLOT_ORDER) {
        const list = entries[kind];
        if (!list?.length) continue;
        const hit: MixMaterial[] = [];
        for (const { entry, material } of list) {
            if (mixKindAllowsCondition(kind) && !matchMixCondition(entry.when, ctx)) continue;
            hit.push(material);
            if (MIX_SLOT_STACK[kind] === "first") break;
        }
        if (hit.length) picked[kind] = hit;
    }
    return picked;
}

/** 條件的人話描述，介面上直接顯示 */
export function describeMixCondition(when: MixCondition | undefined): string {
    if (!when) return "一直出現";
    switch (when.type) {
        case "turn":
            return `聊到第 ${Math.max(0, Math.floor(when.after))} 輪之後`;
        case "var":
            return `當「${when.name}」${when.op} ${when.value}`;
        case "keyword": {
            const words = when.words.filter((w) => w.trim());
            const within = Math.max(1, Math.floor(when.within ?? 1));
            const scope = within > 1 ? `最近 ${within} 輪內` : "";
            return `${scope}提到「${words.join("、") || "…"}」的時候`;
        }
        case "chance":
            return `隨機 ${Math.max(0, Math.min(100, when.percent))}% 的時候`;
        default:
            return "一直出現";
    }
}
