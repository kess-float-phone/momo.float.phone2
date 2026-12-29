// lib/mixology/card-freeform.ts
// 角色卡的兩種資料編輯模式之間的換算。
//
// 分框表單：九個欄位各佔一框，裝配時每框一個 ## 小節（標題就是框的標籤）。
// 一框式：角色資料 / 世界與劇情各一個大框，作者直接寫 ## 小節，正文原樣進提示詞。
// 兩邊換算的口徑與裝配器一字不差：表單 → 一框式無損；一框式 → 表單按已知標題認領，
// 認不出的小節降級成 ### 並進兜底框（角色資料 → 背景，世界與劇情 → 附加設定），
// 不認標題的散文也進兜底框——不丟內容，只是位置變了。
// 角色名不參與換算：它由卡的 charName 提供，裝配時自動補 ## 角色名。

import type { MixCharacterCard } from "./types";

export type MixCardProfileKey = "baseInfo" | "personality" | "appearance" | "background";
export type MixCardWorldKey = "worldview" | "cognition" | "relations" | "plot" | "extra";
export type MixCardFieldKey = MixCardProfileKey | MixCardWorldKey;

export type MixCardFieldSpec<K extends MixCardFieldKey> = {
    key: K;
    /** 框的標籤 = 提示詞裡的 ## 標題 */
    label: string;
    /** 一框式切回表單時也認的別名（老文案/口語寫法） */
    aliases?: string[];
};

/** 「角色資料」段的框，按裝配順序 */
export const MIX_CARD_PROFILE_FIELDS: MixCardFieldSpec<MixCardProfileKey>[] = [
    { key: "baseInfo", label: "基礎資訊" },
    { key: "personality", label: "性格" },
    { key: "appearance", label: "外貌" },
    { key: "background", label: "背景" },
];

/** 「世界與劇情」段的框，按裝配順序 */
export const MIX_CARD_WORLD_FIELDS: MixCardFieldSpec<MixCardWorldKey>[] = [
    { key: "worldview", label: "世界觀" },
    { key: "cognition", label: "對{{user}}的初始認知", aliases: ["初始認知", "對user的初始認知"] },
    { key: "relations", label: "關係與身份" },
    { key: "plot", label: "當前劇情", aliases: ["目前劇情"] },
    { key: "extra", label: "附加設定" },
];

export const MIX_CARD_FIELD_KEYS: MixCardFieldKey[] = [
    ...MIX_CARD_PROFILE_FIELDS.map((f) => f.key),
    ...MIX_CARD_WORLD_FIELDS.map((f) => f.key),
];

/** 一框式下認不出的內容落到哪個框 */
export const MIX_CARD_PROFILE_FALLBACK: MixCardProfileKey = "background";
export const MIX_CARD_WORLD_FALLBACK: MixCardWorldKey = "extra";

/** 角色名的 ## 標題：一框式正文裡若寫了這一節，裝配時不重複補 */
export const MIX_CARD_NAME_LABEL = "角色名";

export function isMixCardFreeform(card: Pick<MixCharacterCard, "profileMode">): boolean {
    return card.profileMode === "freeform";
}

type FieldValues = Partial<Record<MixCardFieldKey, string | undefined>>;

/** 表單 → 一框式：非空的框各成一個 ## 小節，順序與裝配一致 */
export function buildMixCardFreeformText<K extends MixCardFieldKey>(
    fields: MixCardFieldSpec<K>[],
    values: FieldValues,
): string {
    return fields
        .map((f) => {
            const value = values[f.key]?.trim();
            return value ? `## ${f.label}\n${value}` : "";
        })
        .filter(Boolean)
        .join("\n\n");
}

export type MixCardParsedFreeform<K extends MixCardFieldKey> = {
    values: Partial<Record<K, string>>;
    /** 認不出標題的小節數（含沒有標題的散文段），用來在切換前提示作者 */
    unmatched: number;
};

function normalizeHeading(text: string): string {
    return text.replace(/\s+/g, "").replace(/[{}]/g, "").toLowerCase();
}

/**
 * 一框式 → 表單。逐行掃 `## 標題`，按標籤（含別名）認領到對應框；
 * 同一個標題寫了兩次就按順序拼接。認不出的小節降為 ### 後連同無標題散文一起
 * 並進兜底框末尾。`## 角色名` 一節直接丟棄（角色名由卡名提供）。
 */
export function parseMixCardFreeformText<K extends MixCardFieldKey>(
    text: string,
    fields: MixCardFieldSpec<K>[],
    fallback: K,
): MixCardParsedFreeform<K> {
    const lookup = new Map<string, K>();
    for (const f of fields) {
        lookup.set(normalizeHeading(f.label), f.key);
        for (const alias of f.aliases ?? []) lookup.set(normalizeHeading(alias), f.key);
    }
    const nameHeading = normalizeHeading(MIX_CARD_NAME_LABEL);

    const values: Partial<Record<K, string>> = {};
    const rest: string[] = [];
    let unmatched = 0;
    const push = (key: K, body: string) => {
        const trimmed = body.trim();
        if (!trimmed) return;
        values[key] = values[key] ? `${values[key]}\n\n${trimmed}` : trimmed;
    };

    // 拆成 [標題, 正文] 小節；第一節標題可能為空（散文開頭）
    const sections: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
    for (const line of text.split(/\r?\n/)) {
        const m = /^##\s+(.+?)\s*$/.exec(line);
        if (m && !/^#/.test(m[1])) {
            sections.push({ heading: m[1], lines: [] });
        } else {
            sections[sections.length - 1].lines.push(line);
        }
    }

    for (const section of sections) {
        const body = section.lines.join("\n").trim();
        if (section.heading === null) {
            if (!body) continue;
            unmatched += 1;
            rest.push(body);
            continue;
        }
        const normalized = normalizeHeading(section.heading);
        if (normalized === nameHeading) {
            // 第一行是角色名（卡名另外提供，丟掉）；同一節裡接著寫的其他內容要留下
            const more = body.split("\n").slice(1).join("\n").trim();
            if (more) {
                unmatched += 1;
                rest.push(more);
            }
            continue;
        }
        const key = lookup.get(normalized);
        if (key) {
            push(key, body);
        } else {
            unmatched += 1;
            rest.push(body ? `### ${section.heading}\n${body}` : `### ${section.heading}`);
        }
    }
    if (rest.length) push(fallback, rest.join("\n\n"));
    return { values, unmatched };
}

/** 裝配/展示口徑：不管哪種模式，取「角色資料」段的正文（不含角色名） */
export function mixCardProfileText(card: MixCharacterCard): string {
    return isMixCardFreeform(card) ? (card.profileText ?? "").trim() : buildMixCardFreeformText(MIX_CARD_PROFILE_FIELDS, card);
}

/** 裝配/展示口徑：不管哪種模式，取「世界與劇情」段的正文 */
export function mixCardWorldText(card: MixCharacterCard): string {
    return isMixCardFreeform(card) ? (card.worldText ?? "").trim() : buildMixCardFreeformText(MIX_CARD_WORLD_FIELDS, card);
}

/** 一框式正文裡作者自己寫了 ## 角色名 時，裝配不再重複補 */
export function mixCardTextHasNameHeading(text: string): boolean {
    return text.split(/\r?\n/).some((line) => {
        const m = /^##\s+(.+?)\s*$/.exec(line);
        return Boolean(m) && normalizeHeading(m![1]) === normalizeHeading(MIX_CARD_NAME_LABEL);
    });
}

/** 寫了 ## 角色名 卻沒填內文的，把卡名補在標題底下；有內文的原樣 */
export function fillMixCardNameHeading(text: string, charName: string): string {
    const lines = text.split("\n");
    const nameHeading = normalizeHeading(MIX_CARD_NAME_LABEL);
    for (let i = 0; i < lines.length; i++) {
        const m = /^##\s+(.+?)\s*$/.exec(lines[i]);
        if (!m || normalizeHeading(m[1]) !== nameHeading) continue;
        const next = lines.slice(i + 1).find((line) => line.trim());
        if (next === undefined || /^##\s/.test(next)) lines.splice(i + 1, 0, charName);
    }
    return lines.join("\n");
}

/**
 * 把卡歸一到它宣告的模式：一框式清空九個欄位（正文只認 profileText/worldText），
 * 表單式清掉兩段正文。給儲存/匯入/工具寫入統一用，避免兩套資料並存後各讀各的。
 * 切模式時若目標側是空的，先從另一側換算過來，不丟內容。
 */
export function normalizeMixCardProfile<T extends MixCharacterCard>(card: T): T {
    const next: MixCharacterCard = { ...card };
    if (isMixCardFreeform(card)) {
        if (!next.profileText?.trim()) next.profileText = buildMixCardFreeformText(MIX_CARD_PROFILE_FIELDS, card) || undefined;
        if (!next.worldText?.trim()) next.worldText = buildMixCardFreeformText(MIX_CARD_WORLD_FIELDS, card) || undefined;
        for (const key of MIX_CARD_FIELD_KEYS) delete next[key];
        next.profileMode = "freeform";
        if (!next.profileText) delete next.profileText;
        if (!next.worldText) delete next.worldText;
    } else {
        // 兩段各看各的：角色資料已有分框、世界觀卻只在整段正文裡時，世界觀也要換算過來
        if (!MIX_CARD_PROFILE_FIELDS.some((f) => card[f.key]?.trim())) {
            Object.assign(next, parseMixCardFreeformText(card.profileText ?? "", MIX_CARD_PROFILE_FIELDS, MIX_CARD_PROFILE_FALLBACK).values);
        }
        if (!MIX_CARD_WORLD_FIELDS.some((f) => card[f.key]?.trim())) {
            Object.assign(next, parseMixCardFreeformText(card.worldText ?? "", MIX_CARD_WORLD_FIELDS, MIX_CARD_WORLD_FALLBACK).values);
        }
        delete next.profileMode;
        delete next.profileText;
        delete next.worldText;
    }
    return next as T;
}
