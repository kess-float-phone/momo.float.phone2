import type { Prompt, PresetConfig } from "./settings-types";

/**
 * 預設「單條目」的解析與落位。
 *
 * 順序這件事在這個應用裡有兩份真相：`prompts` 陣列和 `prompt_order`。
 * 介面顯示、以及組裝 prompt 時的先後，都以 `prompt_order` 為準、把不在其中的
 * 條目（孤兒）接在後面（見 preset-manager 的渲染與 llm-prompt-assembler 的
 * buildProcessingOrder）。所以插入/覆蓋必須在"顯示順序"這份列表上做，
 * 再由它重建兩份資料，否則使用者看到的位置和實際生效的位置會對不上。
 */

/** 還原成與介面一致的顯示順序：prompt_order 的次序 + 不在其中的孤兒條目。 */
export function displayOrderPrompts(preset: PresetConfig): Prompt[] {
    const ordered = preset.prompt_order && preset.prompt_order.length > 0
        ? preset.prompt_order
            .map(entry => preset.prompts.find(p => p.identifier === entry.identifier))
            .filter((p): p is Prompt => !!p)
        : [...(preset.prompts || [])];
    const seen = new Set(ordered.map(p => p.identifier));
    return [...ordered, ...(preset.prompts || []).filter(p => !seen.has(p.identifier))];
}

/** 按顯示順序重建兩份資料，逐條沿用原有的啟用狀態。 */
function rebuild(preset: PresetConfig, displayed: Prompt[]): PresetConfig {
    return {
        ...preset,
        prompts: displayed,
        prompt_order: displayed.map(p => ({
            identifier: p.identifier,
            enabled: preset.prompt_order?.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled,
        })),
    };
}

/** 單條 prompt 的消毒（與預設管理頁的條目匯入同一套規則）。 */
export function sanitizePromptEntry(raw: unknown, fallbackIdentifier: string): Prompt | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.name !== "string" && typeof obj.content !== "string" && typeof obj.identifier !== "string") return null;
    const role = obj.role === "user" || obj.role === "assistant" || obj.role === "system" ? obj.role : "system";
    const prompt: Prompt = {
        identifier: typeof obj.identifier === "string" && obj.identifier ? obj.identifier : fallbackIdentifier,
        name: typeof obj.name === "string" ? obj.name : "",
        role,
        content: typeof obj.content === "string" ? obj.content : "",
        injection_depth: typeof obj.injection_depth === "number" ? obj.injection_depth : 0,
        injection_position: typeof obj.injection_position === "number" ? obj.injection_position : 0,
        enabled: obj.enabled !== false,
        marker: !!obj.marker,
        system_prompt: !!obj.system_prompt,
        forbid_overrides: !!obj.forbid_overrides,
    };
    if (Array.isArray(obj.tags)) prompt.tags = obj.tags.filter((t): t is string => typeof t === "string");
    if (typeof obj.featureTag === "string") prompt.featureTag = obj.featureTag;
    if (typeof obj.followUpOnly === "boolean") prompt.followUpOnly = obj.followUpOnly;
    return prompt;
}

export type ParsedEntryFile =
    | { ok: true; prompt: Prompt }
    /** 整份預設或多條條目：這條路只處理單條，讓呼叫方去引導使用者改用「預設」目的地 */
    | { ok: false; reason: "multiple"; count: number }
    | { ok: false; reason: "invalid" };

/**
 * 把檔案解析成"一條"預設條目。
 * 接受：單條 prompt 物件、只含一條的陣列。
 * 拒絕：整份預設、多條陣列——那是「預設」目的地該乾的事。
 */
export function parseSinglePromptEntry(text: string): ParsedEntryFile {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, reason: "invalid" };
    }
    if (Array.isArray(raw)) {
        if (raw.length !== 1) return { ok: false, reason: "multiple", count: raw.length };
        const prompt = sanitizePromptEntry(raw[0], `prompt-${Date.now()}`);
        return prompt ? { ok: true, prompt } : { ok: false, reason: "invalid" };
    }
    if (raw && typeof raw === "object") {
        const obj = raw as Record<string, unknown>;
        // 整份預設有 prompts 陣列：它有 name 欄位，直接當條目消毒會得到一條空垃圾
        if (Array.isArray(obj.prompts)) {
            return obj.prompts.length === 1
                ? (() => {
                    const prompt = sanitizePromptEntry(obj.prompts[0], `prompt-${Date.now()}`);
                    return prompt ? { ok: true as const, prompt } : { ok: false as const, reason: "invalid" as const };
                })()
                : { ok: false, reason: "multiple", count: obj.prompts.length };
        }
        const prompt = sanitizePromptEntry(raw, `prompt-${Date.now()}`);
        return prompt ? { ok: true, prompt } : { ok: false, reason: "invalid" };
    }
    return { ok: false, reason: "invalid" };
}

/** identifier 撞車時加字尾，避免頂掉預設裡已有的條目。 */
function uniqueIdentifier(preset: PresetConfig, wanted: string): string {
    const used = new Set((preset.prompts || []).map(p => p.identifier));
    if (!used.has(wanted)) return wanted;
    let n = 1;
    let id = `${wanted}_${n}`;
    while (used.has(id)) id = `${wanted}_${++n}`;
    return id;
}

/**
 * 插到 afterIdentifier 那一條之後；afterIdentifier 為 null 表示放到最前面。
 * 返回新的預設物件（不落盤，由呼叫方儲存）。
 */
export function insertPromptAfter(preset: PresetConfig, afterIdentifier: string | null, prompt: Prompt): PresetConfig {
    const entry = { ...prompt, identifier: uniqueIdentifier(preset, prompt.identifier) };
    const displayed = displayOrderPrompts(preset);
    if (afterIdentifier === null) {
        displayed.unshift(entry);
    } else {
        const idx = displayed.findIndex(p => p.identifier === afterIdentifier);
        if (idx >= 0) displayed.splice(idx + 1, 0, entry);
        else displayed.push(entry);
    }
    return rebuild(preset, displayed);
}

/**
 * 覆蓋 targetIdentifier 那一條，位置不變。
 * 新條目的 identifier 若與預設裡"別的"條目撞車，保留被覆蓋條目的 identifier，
 * 否則會連帶頂掉另一條。
 */
export function replacePromptEntry(preset: PresetConfig, targetIdentifier: string, prompt: Prompt): PresetConfig {
    const clashesElsewhere = prompt.identifier !== targetIdentifier
        && (preset.prompts || []).some(p => p.identifier === prompt.identifier);
    const finalId = clashesElsewhere ? targetIdentifier : prompt.identifier;
    const entry = { ...prompt, identifier: finalId };
    const displayed = displayOrderPrompts(preset).map(p => p.identifier === targetIdentifier ? entry : p);
    return rebuild(preset, displayed);
}
