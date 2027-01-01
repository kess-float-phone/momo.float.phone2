// lib/npc-import.ts — 「生成配角」的另外兩個來源：自己的角色卡、已經有的角色。
// 這裡只管關係網：一次問完大家彼此的關係、把這批人標成配角並連起來。讀卡和存角色照平常的匯入（phone-character-app）。
import { withPlainTaiwan } from "./tone-rule";
import { simpleLLMCall } from "./api-helpers";
import { getCharacterWorldGroup, linkCharactersInWorld, loadCharacterWorldGroups, saveCharacterWorldGroups } from "./character-world-storage";
import { clipText } from "./clip-text";
import { loadDiaryEntryTimerSettings, saveDiaryEntryTimerSettings } from "./diary-entry-storage";
import { HIS_LETTERS_KEY, setHisLettersOn } from "./his-letters";
import { kvGet, kvRemove, kvSet } from "./kv-db";
import { CharacterGoneError, assertCharacterHere, isCharacterGone } from "./gone";
import { noticeLlmCut } from "./llm-cut";
import { GENERATED_NPC_TAG, setAutoPostEnabledPatch } from "./moments-autopost";
import { loadMomentsConfig, saveMomentsConfig } from "./moments-storage";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import type { Character } from "./character-types";

export type CastMember = Pick<Character, "id" | "name" | "persona" | "personality" | "briefPersona" | "tags"> & {
    /** 這次才匯入的新角色；選已有的、覆蓋舊的都不是 */
    fresh: boolean;
    /** 卡裡附的世界書內容（還沒存進手機）：只挑提到這批人的送 */
    bookTexts?: string[];
};
/** from 是 to 的 label */
export type CastRelation = { from: string; to: string; label: string };

export const CAST_LABEL_MAX = 20;
const BOOK_CHARS = 3000;
const pairKey = (from: string, to: string) => JSON.stringify([from, to]);

/** 這批人之間（含主角）原本就連好的 */
export function existingCastRelations(ids: readonly string[]): CastRelation[] {
    const inCast = new Set(ids);
    return (getCharacterWorldGroup(ids[0])?.relations ?? [])
        .filter(r => inCast.has(r.fromCharacterId) && inCast.has(r.toCharacterId))
        .map(r => ({ from: r.fromCharacterId, to: r.toCharacterId, label: r.label }));
}

function castApi(mainId: string) {
    const slot = resolveBinding(loadBindingConfig(), mainId, "chat");
    if (!slot.apiConfigId) throw new Error(NO_API_MESSAGE);
    const config = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!config) throw new Error(BOUND_API_GONE_MESSAGE);
    return config;
}
/** 有沒有 API 可以幫忙填；沒有就自己填 */
export function hasCastApi(mainId: string): boolean {
    try { return Boolean(castApi(mainId).apiKey); } catch { return false; }
}

export function buildCastPrompt(people: readonly CastMember[], known: readonly CastRelation[], worldDescription: string): string {
    const at = new Map(people.map((p, i) => [p.id, i]));
    const cards = people.map((person, i) => {
        const others = people.filter(p => p.id !== person.id).map(p => p.name.trim()).filter(Boolean);
        const book = clipText((person.bookTexts ?? []).filter(text => others.some(name => text.includes(name))).join("\n"), BOOK_CHARS);
        return [
            `[${i}] ${person.name}${i === 0 ? "（主角）" : "（配角）"}`,
            person.persona.trim() && `人設：${person.persona.trim()}`,
            person.personality?.trim() && `性格：${person.personality.trim()}`,
            person.briefPersona?.trim() && `簡介：${person.briefPersona.trim()}`,
            book && `附的世界書裡提到其他人的部分：${book}`,
        ].filter(Boolean).join("\n");
    });
    return [
        "你是角色檔案助手。下面是一位主角和幾位配角的角色卡，請找出卡片上寫到的、他們彼此之間的關係。",
        `【角色卡】\n${cards.join("\n\n")}`,
        worldDescription.trim() && `【世界觀】\n${worldDescription.trim()}`,
        known.length > 0 && `【已經有的關係，不用再寫】\n${known.map(r => `${at.get(r.from)}>${at.get(r.to)}｜${r.label}`).join("\n")}`,
        [
            "要求：",
            "- 只寫角色卡或世界觀明確寫到的關係。主角和配角之間、配角彼此之間都要看。",
            "- 禁止編造：沒有寫到的不要寫，也不要猜；只是背景或職業相近，不算寫到。",
            "- 兩個方向分開寫。寫明的關係可以照字面換成另一個方向的稱呼；換不出來就只寫確定的那個方向。",
            "- 卡片裡的 {{char}} 是那張卡的角色，{{user}} 是使用者。使用者不在名單裡，跟使用者的關係不要寫。",
            "- 稱呼 2～6 個字，用台灣繁體中文。",
        ].join("\n"),
        "每行一條，照這個格式，意思是前面那位是後面那位的什麼人：\n編號>編號｜稱呼\n除此之外不要輸出任何文字。一條都沒有寫到時，只輸出：無",
    ].filter(Boolean).join("\n\n");
}

/** 讀回覆：編號不對、指向自己、重複的方向都不收；已經有的方向不動 */
export function parseCastRelations(text: string, ids: readonly string[], known: readonly CastRelation[] = []): CastRelation[] {
    const taken = new Set(known.map(r => pairKey(r.from, r.to)));
    const out: CastRelation[] = [];
    for (const line of text.split(/\r?\n/)) {
        const match = line.match(/^[\s\-*•·]*\[?(\d+)\]?\s*(?:->|→|[>＞])\s*\[?(\d+)\]?\s*[｜|:：]\s*(.+?)\s*$/);
        if (!match) continue;
        const from = ids[Number(match[1])], to = ids[Number(match[2])];
        const label = clipText(match[3].replace(/^[「『"]|[」』"。]$/g, "").trim(), CAST_LABEL_MAX);
        if (!from || !to || from === to || !label || /^(無|沒有|未知|不明|無關係|沒有關係|未提及)$/.test(label)) continue;
        if (taken.has(pairKey(from, to))) continue;
        taken.add(pairKey(from, to));
        out.push({ from, to, label });
    }
    return out;
}

/** 全部卡片問一次模型。people 第一位是主角。失敗丟出說得明白的錯，什麼都不寫。 */
export async function suggestCastRelations(people: readonly CastMember[]): Promise<CastRelation[]> {
    const mainId = people[0].id;
    const config = castApi(mainId);
    const ids = people.map(p => p.id);
    const known = existingCastRelations(ids);
    assertCharacterHere(mainId);
    const result = await simpleLLMCall(config, [
        { role: "system", content: buildCastPrompt(people, known, getCharacterWorldGroup(mainId)?.description ?? "") },
        { role: "user", content: withPlainTaiwan(`請列出這 ${people.length} 位之間，卡片上有寫到的關係。`) },
    ], { temperature: 0.2, max_tokens: 8192 });
    assertCharacterHere(mainId);
    if (result.error || !result.content?.trim()) throw new Error(result.error || "模型沒有回內容，可以再試一次，或自己填。");
    let text = result.content.trim();
    if (result.wasTruncated) text = text.slice(0, Math.max(0, text.lastIndexOf("\n"))); // 最後一行可能只寫了一半
    const found = parseCastRelations(text, ids, known);
    if (found.length === 0 && !result.wasTruncated && !/^[「『"]?無[」』"。]?$/.test(text)
        && !parseCastRelations(text, ids).length) throw new Error("模型回的格式讀不懂，可以再試一次，或自己填。");
    noticeLlmCut(result.finishReason, "npc");
    return found;
}

export const asSupporting = <T extends { tags?: string[] }>(character: T): T =>
    character.tags?.includes(GENERATED_NPC_TAG) ? character : { ...character, tags: [...(character.tags ?? []), GENERATED_NPC_TAG] };

/** 主角還在、而且這批裡選已有的也都還在；存之前先問，不在就什麼都不寫 */
export function assertCastReady(mainId: string, members: readonly CastMember[]): void {
    if (isCharacterGone(mainId)) throw new CharacterGoneError();
    const gone = members.filter(m => !m.fresh && isCharacterGone(m.id));
    if (gone.length > 0) throw new Error(`「${gone.map(m => m.name).join("」「")}」已經刪掉了，先把他拿掉再按一次`);
}

/** 替已有的角色加「配角」標籤前先把目前的自動發文規則存定：很舊的設定會用這個標籤推斷，不能因為貼了標籤就變 */
export function keepAutoPostRule(): void {
    saveMomentsConfig(loadMomentsConfig());
}

/** 記下現在的世界、關係、自動發文、主動寫信和定時日記；連到一半失敗時照這份還原（角色要先還原） */
export function castUndo(): () => void {
    const groups = loadCharacterWorldGroups(), config = loadMomentsConfig(), letters = kvGet(HIS_LETTERS_KEY), diary = loadDiaryEntryTimerSettings();
    return () => {
        saveCharacterWorldGroups(groups); saveMomentsConfig(config); saveDiaryEntryTimerSettings(diary);
        if (letters === null) kvRemove(HIS_LETTERS_KEY); else kvSet(HIS_LETTERS_KEY, letters);
    };
}

/** 角色存好以後：放進主角的世界、連關係、新來的先不自動發朋友圈（除非勾了）。其他主動功能存角色時就全關了（proactive-defaults），之後照「設定 › 主動功能」。 */
export function linkSupportingCast(mainId: string, members: readonly CastMember[], relations: readonly CastRelation[], allowAutoPost: boolean): void {
    const world = getCharacterWorldGroup(mainId);
    if (!world) throw new CharacterGoneError();
    linkCharactersInWorld(world.id, members.filter(m => m.fresh).map(m => m.id), relations);
    const fresh = members.filter(m => m.fresh);
    if (fresh.length > 0) {
        const config = loadMomentsConfig();
        saveMomentsConfig(fresh.reduce((now, m) => ({ ...now, ...setAutoPostEnabledPatch(now, m.id, allowAutoPost) }), config));
    }
}
