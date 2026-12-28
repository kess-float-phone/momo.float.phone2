// lib/memory-cognition.ts
// 常駐認知層：每個角色幾塊有上限的清單（近況、喜好、約定、關係），隨核心記憶一起注入。
// 每次整理全量重寫並淘汰舊條目；使用者手動修正的條目原樣保留，不會被整理蓋掉。
// 每塊存成記憶資料庫裡一筆 type: "cognition" 的記錄，跟著記憶一起備份與還原。

import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { memoryPeopleSection, memoryUserName } from "./memory-people";
import type { CognitionBlockId, MemoryEntry } from "./memory-types";
import { COGNITION_BLOCKS, DEFAULT_COGNITION_PROMPT } from "./memory-types";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { extractJson, normalizeForDedup, parseCognitionBlocks, parseCognitionSources } from "./memory-scoring";
import { canon, conflictWith } from "./memory-stance";
import { buildScrubRecord, coreRetractedSection, saveReviseRecords, scrubRetracted, type ReviseRecord } from "./memory-revise";

export type CognitionItem = {
    text: string;
    manual?: boolean;
    /** 什麼時候得知的（舊資料沒有） */
    since?: string;
    /** 被印證過幾次（第一次得知算 1；舊資料沒有） */
    seen?: number;
};
export type CognitionState = Record<CognitionBlockId, CognitionItem[]>;

const ITEM_MAX_CHARS = 120;
/** 她自己寫的一條最多幾個字：輸入框能打多少就存多少 */
export const MANUAL_ITEM_MAX_CHARS = 200;
const clipFor = (text: string, manual?: boolean) => clipItem(text, manual ? MANUAL_ITEM_MAX_CHARS : ITEM_MAX_CHARS);
/** 太長時留開頭和最後的結果：只留前面，「後來取消了」會剛好被切掉 */
export function clipItem(raw: string, max = ITEM_MAX_CHARS): string {
    const text = raw.trim();
    if (text.length <= max) return text;
    const room = max - 1;
    const sentences = text.match(/[^。！？!?；;\n]+[。！？!?；;」』]*/g) ?? [text];
    let tail = "";
    for (let i = sentences.length - 1; i > 0 && tail.length + sentences[i].length <= Math.floor(room * 0.65); i--) tail = sentences[i] + tail;
    if (!tail) tail = text.slice(-Math.floor(room * 0.65));
    return `${text.slice(0, room - tail.length)}…${tail}`;
}

export function cognitionEntryId(characterId: string, blockId: CognitionBlockId): string {
    return `mem_cog_${characterId}_${blockId}`;
}

function emptyState(): CognitionState {
    return Object.fromEntries(COGNITION_BLOCKS.map(block => [block.id, []])) as unknown as CognitionState;
}

function itemsOf(entry: MemoryEntry | undefined): CognitionItem[] {
    const raw = entry?.metadata?.items;
    if (!Array.isArray(raw)) return [];
    return raw
        .map(item => (item && typeof item === "object" ? item as Record<string, unknown> : null))
        .filter((item): item is Record<string, unknown> => Boolean(item))
        .map(item => ({
            text: clipFor(String(item.text ?? ""), item.manual === true),
            manual: item.manual === true,
            ...(typeof item.since === "string" && Number.isFinite(Date.parse(item.since)) ? { since: item.since } : {}),
            ...(Number(item.seen) >= 1 ? { seen: Math.floor(Number(item.seen)) } : {}),
        }))
        .filter(item => item.text);
}

export function readCognitionState(entries: MemoryEntry[]): CognitionState {
    const state = emptyState();
    for (const block of COGNITION_BLOCKS) {
        state[block.id] = itemsOf(entries.find(entry => entry.type === "cognition" && entry.metadata?.block === block.id));
    }
    return state;
}

export async function loadCognitionState(characterId: string): Promise<CognitionState> {
    return readCognitionState(await loadMemoryEntriesByType(characterId, "cognition", { strict: true }));
}

/** 注入用：每塊一筆，內容是「【區塊名】條目；條目」。空的區塊略過。 */
export function cognitionEntriesForPrompt(entries: MemoryEntry[]): MemoryEntry[] {
    const state = readCognitionState(entries);
    const result: MemoryEntry[] = [];
    for (const block of COGNITION_BLOCKS) {
        const items = state[block.id];
        if (items.length === 0) continue;
        const source = entries.find(entry => entry.metadata?.block === block.id)!;
        result.push({ ...source, content: `【${block.label}】${items.map(item => item.text).join("；")}` });
    }
    const profileEntry = entries.find(entry => entry.type === "cognition" && entry.metadata?.block === PROFILE_BLOCK);
    const profileLine = profilePromptLine(readProfile(profileEntry), state.impression.map(item => item.text), readProfileOwned(profileEntry).manual);
    if (profileEntry && profileLine) result.push({ ...profileEntry, content: profileLine });
    return result;
}

/** 寫入一塊清單（整理結果或使用者修正）。 */
export async function saveCognitionBlock(
    characterId: string,
    blockId: CognitionBlockId,
    items: CognitionItem[],
): Promise<void> {
    const now = new Date().toISOString();
    const existing = (await loadMemoryEntriesByType(characterId, "cognition", { strict: true }))
        .find(entry => entry.metadata?.block === blockId);
    const clean = items
        .map(item => ({
            text: clipFor(item.text, item.manual),
            ...(item.manual ? { manual: true } : {}),
            ...(item.since ? { since: item.since } : {}),
            ...(item.seen ? { seen: item.seen } : {}),
        }))
        .filter(item => item.text);
    await saveMemoryEntry({
        id: cognitionEntryId(characterId, blockId),
        characterId,
        sourceApp: "chat",
        type: "cognition",
        content: clean.map(item => item.text).join("；"),
        importance: 0.9,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        metadata: { block: blockId, items: clean },
    });
}

function bigrams(text: string): Set<string> {
    const key = normalizeForDedup(text);
    const out = new Set<string>();
    if (key.length === 1) out.add(key);
    for (let i = 0; i + 1 < key.length; i++) out.add(key.slice(i, i + 2));
    return out;
}

/** a 的字詞有多少比例出現在 b 裡（0～1）。 */
export function coverage(a: string, b: string): number {
    const grams = bigrams(a);
    if (grams.size === 0) return 0;
    const other = bigrams(b);
    let hit = 0;
    for (const gram of grams) if (other.has(gram)) hit++;
    return hit / grams.size;
}

/** 改寫後還算同一條：文字一樣，或兩邊大部分字詞相同。 */
const SAME_ITEM_COVERAGE = 0.6;
/** 新記憶裡有這條的大部分字詞，算再被印證一次。 */
const CONFIRM_COVERAGE = 0.5;
/** 沒標來源時，跟材料裡某一條有這麼多字詞相同才算有根據。 */
const FALLBACK_COVERAGE = 0.3;

type People = { user: string; she: string };
const ANYONE: People = { user: "對方", she: "她" };
/** 兩句的意思相反：一邊喜歡一邊不喜歡、誰對誰做反過來 */
const opposed = (a: string, b: string, people: People = ANYONE): boolean =>
    conflictWith(canon(a), { text: canon(b), speaker: "him" }, { user: people.user || "對方", she: people.she }) !== "";
/** 只有這些字一樣，不算在講同一件事 */
const COMMON_CHARS = new Set("我你妳他她它您們自己的了是在有不沒會要想去來到說答應約好定一起個和跟與就都也很太還再又被把給讓對帶看做出上下這那哪時候天日月年週周星期禮拜今明昨早晚中最近現在常會能可以後前過得著嗎吧呢啊喔陪讓跟從大小多少".split(""));
/** 記憶裡有在約、在打算、或跟別人有關的字 */
const PLAN_WORDS = /約|一起|答應|同意|說好|保證|承諾|發誓|決定|打算|準備|計畫|預定|下次|以後|之後|到時|明天|後天|週末|周末|下[週周個]|訂|買票|不再|戒|記得|點頭|勾/;
/**
 * 這條記憶只在講他自己當下做的事（「我在陽台澆花」）：沒提到別人，也沒有約定或打算。
 * 「她在打包箱子」→「正在搬家」一個字都不一樣，程式看不出對不對，這種照模型標的出處收。
 */
function onlyHimself(source: string, people: People): boolean {
    if (!/^[^\p{Script=Han}]*(?:今天|昨天|早上|下午|晚上|剛才|剛剛)?我(?![們倆])/u.test(source)) return false;
    return !/[她他它牠妳你您]|對方|使用者|我們|咱/.test(source) && !PLAN_WORDS.test(source) && !(people.user && source.includes(people.user));
}
/** 有沒有講到同一件事：至少一個有意思的字（或英文字）一樣；沒有的話，只擋一看就跟她無關的 */
function touches(text: string, source: string, people: People): boolean {
    const words = (raw: string) => {
        let s = canon(raw).toLowerCase();
        for (const name of [people.user, people.she]) if (name) s = s.split(name.toLowerCase()).join(" ");
        return new Set([...(s.match(/[\p{Script=Latin}\d]{2,}/gu) ?? []), ...(s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? [])].filter(word => !COMMON_CHARS.has(word)));
    };
    const mine = words(text);
    if (mine.size === 0) return true;
    const theirs = words(source);
    return [...mine].some(word => theirs.has(word)) || coverage(text, source) >= FALLBACK_COVERAGE || !onlyHimself(source, people);
}
/** 這幾塊寫的是具體的事，要跟指到的記憶講同一件事；印象、關係、側寫是歸納出來的，字面本來就不一樣 */
const CONCRETE_BLOCKS: ReadonlySet<string> = new Set(["user_now", "user_likes", "promises"]);

/**
 * 合併整理結果：手動條目原樣保留在前，再補模型條目（去掉和手動重複的），補到上限為止。
 * 同一條認知沿用原本的得知時間與印證次數；這批新記憶（evidence，含總結時合併掉的重複記憶）
 * 再提到它，就多算一次印證。新出現的條目從現在、1 次算起。
 */
export function mergeCognitionBlock(
    current: CognitionItem[],
    rewritten: string[],
    limit: number,
    options: { now?: string; evidence?: string[] } = {},
): CognitionItem[] {
    const evidence = (options.evidence ?? []).filter(line => line.trim());
    const confirmed = (text: string) => evidence.some(line => coverage(text, line) >= CONFIRM_COVERAGE);
    const bump = (item: CognitionItem): CognitionItem => {
        if (!confirmed(item.text)) return item;
        return { ...item, seen: (item.seen ?? 1) + 1 };
    };
    const manual = current.filter(item => item.manual).map(bump);
    const keys = new Set(manual.map(item => normalizeForDedup(item.text)));
    const used = new Set<CognitionItem>();
    const previous = current.filter(item => !item.manual);
    const merged: CognitionItem[] = [...manual];
    for (const raw of rewritten) {
        if (merged.length >= limit) break;
        const text = clipItem(raw);
        const key = normalizeForDedup(text);
        if (!key || keys.has(key)) continue;
        keys.add(key);
        const same = previous.find(item => !used.has(item) && normalizeForDedup(item.text) === key)
            ?? previous.find(item => !used.has(item) && Math.min(coverage(item.text, text), coverage(text, item.text)) >= SAME_ITEM_COVERAGE && !opposed(item.text, text));
        if (same) {
            used.add(same);
            merged.push(bump({ text, ...(same.since ? { since: same.since } : {}), ...(same.seen ? { seen: same.seen } : {}) }));
            continue;
        }
        merged.push({ text, ...(options.now ? { since: options.now } : {}), seen: 1 });
    }
    return merged;
}

// ── 對使用者的印象側寫 ──────────────────────────────────
// 跟常駐認知同一次整理一起更新（不多呼叫模型），存成一筆 block: "profile" 的認知記錄，跟著記憶備份。

export const PROFILE_BLOCK = "profile";

export const PROFILE_FIELDS = [
    { id: "values", label: "價值觀" },
    { id: "habits", label: "行為習慣" },
    { id: "emotions", label: "情緒模式" },
    { id: "personality", label: "個性" },
    { id: "changes", label: "最近的變化" },
] as const;

export type ProfileFieldId = (typeof PROFILE_FIELDS)[number]["id"];
export type ImpressionProfile = Partial<Record<ProfileFieldId, string>>;

export const PROFILE_FIELD_MAX = 80;
const PROFILE_PROMPT_FIELD_MAX = 60;
const PROFILE_HISTORY_KEEP = 3;

export function profileEntryId(characterId: string): string {
    return `mem_cog_${characterId}_${PROFILE_BLOCK}`;
}

/** 寫的是使用者的事的那幾塊：新寫的要指得出來自哪條記憶 */
export const USER_BLOCKS: ReadonlySet<string> = new Set(["user_now", "user_likes", "promises", "relationship", "impression"]);

const COGNITION_SOURCE_RULE = `

【來源】
- 新增的記憶每條前面的 [N1] 是代號。user_now、user_likes、promises、relationship、impression 和 profile 裡，新寫的或改過意思的，寫成 {"text":"…","from":["N1"]}，from 填它根據的代號；照舊留著的直接寫原本那句。
- 指不出來自哪一條的，禁止寫進去。禁止新增材料裡沒有的、關於使用者的事實。`;

function cleanProfile(raw: unknown): ImpressionProfile {
    const record = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const out: ImpressionProfile = {};
    for (const field of PROFILE_FIELDS) {
        const given = record[field.id] && typeof record[field.id] === "object" ? (record[field.id] as Record<string, unknown>).text : record[field.id];
        const value = typeof given === "string" ? given.replace(/\s+/g, " ").trim().slice(0, PROFILE_FIELD_MAX) : "";
        if (value) out[field.id] = value;
    }
    return out;
}

/** 她自己改過的欄（manual）和她清掉的內容（cleared）：整理時由程式擋，不靠提示詞。舊資料沒有就是都沒改過 */
type ProfileOwned = { manual: ProfileFieldId[]; cleared: Partial<Record<ProfileFieldId, string[]>> };
const CLEARED_KEEP = 3;
export function readProfileOwned(entry: MemoryEntry | undefined): ProfileOwned {
    const manual = Array.isArray(entry?.metadata?.manual) ? entry!.metadata!.manual as unknown[] : [];
    const raw = entry?.metadata?.cleared && typeof entry.metadata.cleared === "object" ? entry.metadata.cleared as Record<string, unknown> : {};
    const cleared: ProfileOwned["cleared"] = {};
    for (const field of PROFILE_FIELDS) {
        const texts = Array.isArray(raw[field.id]) ? (raw[field.id] as unknown[]).filter((text): text is string => typeof text === "string" && !!text) : [];
        if (texts.length) cleared[field.id] = texts.slice(-CLEARED_KEEP);
    }
    return { manual: PROFILE_FIELDS.map(field => field.id).filter(id => manual.includes(id)), cleared };
}

/** 整理結果要存之前：她改過的欄照她的；她清掉的內容拿掉，跟那些不像的新句子才留 */
function keepOwned(current: ImpressionProfile, incoming: ImpressionProfile, { manual, cleared }: ProfileOwned): ImpressionProfile {
    const out: ImpressionProfile = { ...incoming };
    for (const { id } of PROFILE_FIELDS) {
        if (manual.includes(id) && current[id]) { out[id] = current[id]; continue; }
        const gone = cleared[id];
        if (!gone || !out[id]) continue;
        const pieces = gone.flatMap(text => [text, ...text.split(/[，。；、,;]/)]).map(text => text.trim()).filter(Boolean);
        const parts = pieces.filter(text => text.length >= 2);
        const like = (text: string) => pieces.includes(text) || parts.some(part => part.includes(text) || text.includes(part) || coverage(text, part) >= CONFIRM_COVERAGE || coverage(part, text) >= CONFIRM_COVERAGE);
        const left = out[id]!.split(/(?<=[，。；,;])/).filter(clause => { const text = clause.replace(/[，。；,;\s]+$/, "").trim(); return text && !like(text); }).join("").replace(/[，；,;\s]+$/, "");
        if (left) out[id] = left; else delete out[id];
    }
    return out;
}

export function readProfile(entry: MemoryEntry | undefined): ImpressionProfile {
    return cleanProfile(entry?.metadata?.profile);
}

/** 從常駐認知整理的輸出裡讀 profile；沒有或全空回傳 null（保留原本的側寫）。 */
export function parseImpressionProfile(text: string): ImpressionProfile | null {
    const data = extractJson(text, "{");
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const profile = cleanProfile((data as Record<string, unknown>).profile);
    return Object.keys(profile).length ? profile : null;
}

/** 模型明確留空的欄（""）；沒給或格式不對的不算，照原本的 */
function blankProfileFields(text: string): Set<ProfileFieldId> {
    const raw = (extractJson(text, "{") as { profile?: Record<string, unknown> } | null)?.profile;
    return new Set(PROFILE_FIELDS.map(field => field.id).filter(id => {
        const given = raw?.[id];
        const value = given && typeof given === "object" ? (given as Record<string, unknown>).text : given;
        return typeof value === "string" && !value.trim();
    }));
}

/**
 * 注入用的一行：每欄最多 60 字；跟「對你的長期印象」條目重複的欄位略過，不重複送。全空回傳空字串。
 */
export function profilePromptLine(profile: ImpressionProfile, impressionItems: string[] = [], manual: readonly ProfileFieldId[] = []): string {
    const parts: string[] = [];
    for (const field of PROFILE_FIELDS) {
        const value = profile[field.id];
        if (!value) continue;
        // 她自己寫的整句送，不切也不略過
        if (manual.includes(field.id)) { parts.push(`${field.label}：${value}`); continue; }
        if (impressionItems.some(item => coverage(value, item) >= 0.8)) continue;
        parts.push(`${field.label}：${value.slice(0, PROFILE_PROMPT_FIELD_MAX)}`);
    }
    return parts.length ? `【我對你的了解】${parts.join("；")}` : "";
}

export async function loadProfile(characterId: string): Promise<{ profile: ImpressionProfile; manual: ProfileFieldId[]; updatedAt?: string; history: Array<{ at: string; profile: ImpressionProfile }> }> {
    const entry = (await loadMemoryEntriesByType(characterId, "cognition")).find(item => item.metadata?.block === PROFILE_BLOCK);
    const history = Array.isArray(entry?.metadata?.history)
        ? (entry!.metadata!.history as unknown[]).map(item => {
            const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
            return { at: String(record.at ?? ""), profile: cleanProfile(record.profile) };
        }).filter(item => item.at && Object.keys(item.profile).length)
        : [];
    return { profile: readProfile(entry), manual: readProfileOwned(entry).manual, updatedAt: entry?.updatedAt, history };
}

function sameProfile(a: ImpressionProfile, b: ImpressionProfile): boolean {
    return PROFILE_FIELDS.every(field => (a[field.id] ?? "") === (b[field.id] ?? ""));
}

/** 寫入新的側寫；舊的那版放進 history（最多留 3 版），看得出變化。by＝她自己改的那一欄（清空就是 profile 裡沒有）；restore＝她按復原，照給的寫 */
export async function saveProfile(characterId: string, profile: ImpressionProfile, { by, restore = false }: { by?: ProfileFieldId; restore?: boolean } = {}): Promise<void> {
    const now = new Date().toISOString();
    const existing = (await loadMemoryEntriesByType(characterId, "cognition", { strict: true })).find(item => item.metadata?.block === PROFILE_BLOCK);
    const previous = readProfile(existing);
    const oldHistory = Array.isArray(existing?.metadata?.history) ? existing!.metadata!.history as unknown[] : [];
    const owned = readProfileOwned(existing);
    let clean = cleanProfile(profile);
    if (by) {
        clean = { ...previous, [by]: clean[by] };
        if (!clean[by]) delete clean[by];
        owned.manual = owned.manual.filter(id => id !== by);
        if (clean[by]) { owned.manual.push(by); delete owned.cleared[by]; }
        else if (previous[by]) owned.cleared[by] = [...(owned.cleared[by] ?? []), previous[by]!].slice(-CLEARED_KEEP);
    } else if (!restore) clean = keepOwned(previous, clean, owned);
    // 內容沒變就不動（不多存一版、不改時間）
    if (existing && !by && sameProfile(previous, clean)) return;
    const history = Object.keys(previous).length && !sameProfile(previous, clean)
        ? [...oldHistory, { at: existing!.updatedAt, profile: previous }].slice(-PROFILE_HISTORY_KEEP)
        : oldHistory;
    await saveMemoryEntry({
        id: profileEntryId(characterId),
        characterId,
        sourceApp: "chat",
        type: "cognition",
        content: PROFILE_FIELDS.map(field => clean[field.id] ? `${field.label}：${clean[field.id]}` : "").filter(Boolean).join("；"),
        importance: 0.9,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        metadata: { block: PROFILE_BLOCK, profile: clean, history, ...(owned.manual.length ? { manual: owned.manual } : {}), ...(Object.keys(owned.cleared).length ? { cleared: owned.cleared } : {}) },
    });
}

function describeProfile(profile: ImpressionProfile, manual: readonly ProfileFieldId[] = []): string {
    const lines = PROFILE_FIELDS.map(field => `  ${field.id}「${field.label}」：${profile[field.id] ?? "（空）"}${manual.includes(field.id) ? "（手動）" : ""}`);
    return `profile「對使用者的側寫」（每欄一句，40 字內）：\n${lines.join("\n")}`;
}

function describeBlocks(state: CognitionState): string {
    return COGNITION_BLOCKS.map(block => {
        const items = state[block.id];
        const lines = items.length
            ? items.map(item => `  - ${item.text}${item.manual ? "（手動）" : ""}`).join("\n")
            : "  （空）";
        return `${block.id}「${block.label}」（最多 ${block.limit} 條）：\n${lines}`;
    }).join("\n");
}

/**
 * 依新增的記憶重寫整份認知清單。沒設記憶總結 API、模型失敗、截斷或解析不出來時整份不動。
 */
export async function rewriteCognition(
    characterId: string,
    characterName: string,
    newMemoriesText: string,
    /** 總結時被合併掉的重複記憶（又被提到一次的事）：只拿來算印證次數 */
    reconfirmedText = "",
    /** 收回的訊息，和還留著的記憶（也提到的就不拿掉） */
    retracted: { befores: string[]; support: string[] } = { befores: [], support: [] },
    /** 寫的這段時間記憶被刪或改過 */
    outdated?: () => Promise<boolean>,
): Promise<{ success: boolean; error?: string }> {
    if (!newMemoriesText.trim()) return { success: false, error: "沒有新增的記憶" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "還沒設定記憶總結 API" };

    const state = await loadCognitionState(characterId);
    const { profile, manual } = await loadProfile(characterId);
    // 每條記憶一個代號（一條可能有好幾行）
    let total = 0;
    const numbered = newMemoriesText.split("\n").map(line => line.startsWith("- ") ? `- [N${++total}] ${line.slice(2)}` : line).join("\n");
    const prompt = DEFAULT_COGNITION_PROMPT
        .replace(/\{\{char\}\}/gi, () => characterName)
        .replace(/\{\{blocks\}\}/gi, () => `${describeBlocks(state)}\n${describeProfile(profile, manual)}`)
        .replace(/\{\{events\}\}/gi, () => numbered)
        + memoryPeopleSection(characterName, memoryUserName(characterId), "cognition")
        + COGNITION_SOURCE_RULE
        + MEMORY_WRITING_RULES
        + coreRetractedSection(retracted.befores, "清單和側寫");

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.2, label: `常駐認知·${characterName}` },
    );
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    if (!result.content) return { success: false, error: result.error || "常駐認知整理失敗" };
    if (result.wasTruncated) return { success: false, error: "常駐認知整理結果疑似被截斷，已保留原清單" };

    if (await outdated?.()) return { success: false, error: "記憶剛被改過，已保留原清單，下次再整理" };

    const parsed = parseCognitionBlocks(result.content, COGNITION_BLOCKS.map(block => block.id));
    if (!parsed) return { success: false, error: "常駐認知整理結果無法解析，已保留原清單" };

    const now = new Date().toISOString();
    // 等模型的時候可能手動加了、改了或刪了條目：照最新的清單合併
    const latest = await loadCognitionState(characterId);
    const evidence = `${newMemoriesText}\n${reconfirmedText}`.split("\n").map(line => line.replace(/^-\s*/, "").trim()).filter(Boolean);
    const cited = parseCognitionSources(result.content);
    const user = memoryUserName(characterId);
    const people: People = { user, she: "她" };
    // 代號對應的那條記憶（一條可能有好幾行）
    const sources: string[] = [];
    for (const line of newMemoriesText.split("\n")) {
        if (line.startsWith("- ")) sources.push(line.slice(2));
        else if (sources.length) sources[sources.length - 1] += `\n${line}`;
    }
    /** 有指到真的記憶（fits：那條記憶還要對得上）；整份都沒標來源的（看不懂新格式），改由程式比對字詞 */
    const grounded = (text: string, fits: (source: string) => boolean = () => true) => cited
        ? (cited.get(normalizeForDedup(text)) ?? []).some(code => /^N\d+$/.test(code) && Number(code.slice(1)) >= 1 && Number(code.slice(1)) <= total && fits(sources[Number(code.slice(1)) - 1]))
        : evidence.some(line => coverage(text, line) >= FALLBACK_COVERAGE && fits(line));
    /** 格式不對的條目（空物件、沒有字）：不能當成她要清空 */
    const rawBlocks = extractJson(result.content, "{") as Record<string, unknown> | null;
    const malformed = (block: CognitionBlockId) => {
        const raw = rawBlocks?.[block];
        return Array.isArray(raw) ? raw.length - (parsed[block]?.length ?? 0) : 0;
    };
    const alike = (a: string, b: string) => Math.min(coverage(a, b), coverage(b, a)) >= SAME_ITEM_COVERAGE;
    const { befores, support } = retracted;
    const blockEntries = befores.length ? await loadMemoryEntriesByType(characterId, "cognition", { strict: true }) : [];
    const records: ReviseRecord[] = [];
    const writes: Array<{ block: CognitionBlockId; items: CognitionItem[] }> = [];
    // 收回的內容：模型沒拿掉的在這裡拿掉；她手動寫的不動
    const scrub = (items: CognitionItem[]) => befores.length === 0 ? items : items.flatMap(item => {
        if (item.manual) return [item];
        const left = scrubRetracted(item.text, befores, support);
        return left.removed.length === 0 ? [item] : left.text ? [{ ...item, text: left.text }] : [];
    });
    for (const block of COGNITION_BLOCKS) {
        const source = blockEntries.find(entry => entry.metadata?.block === block.id);
        if (source) for (const item of latest[block.id]) {
            const removed = item.manual ? [] : scrubRetracted(item.text, befores, support).removed;
            if (removed.length) records.push(buildScrubRecord(source, removed.join("，"), { kind: "cognition", block: block.id, ...(item.since ? { since: item.since } : {}), ...(item.seen ? { seen: item.seen } : {}) }, befores, now, records.length));
        }
        let rewritten = parsed[block.id];
        if (rewritten && malformed(block.id) > 0) {
            // 讀不出來的那幾條不知道是哪條：讀得出來的照用，原本的都留著
            const readable = rewritten;
            rewritten = readable.length === 0 ? undefined
                : [...readable, ...latest[block.id].filter(item => !item.manual && !readable.some(text => alike(item.text, text))).map(item => item.text)];
        }
        // 模型沒給這一塊：維持原樣，不當成清空
        if (!rewritten) {
            const items = scrub(latest[block.id]);
            if (items !== latest[block.id] && items.map(item => item.text).join("\n") !== latest[block.id].map(item => item.text).join("\n")) writes.push({ block: block.id, items });
            continue;
        }
        const keyOf = (item: CognitionItem) => normalizeForDedup(item.text);
        // 關於使用者、又指不出根據的新句子不收；它要取代的舊句子留著
        const accepted = !USER_BLOCKS.has(block.id) ? rewritten : Array.from(new Set(rewritten.flatMap(text => {
            const reversed = latest[block.id].filter(item => alike(item.text, text) && opposed(item.text, text, people));
            if (latest[block.id].some(item => keyOf(item) === normalizeForDedup(text) || (alike(item.text, text) && !reversed.includes(item)))) return [text];
            const fits = (source: string) => (!CONCRETE_BLOCKS.has(block.id) || touches(text, source, people))
                // 要把原本的意思反過來，那條記憶就不能也是原本的意思
                && (reversed.length === 0 || !opposed(text, source, people));
            if (grounded(text, fits)) return [text];
            const old = latest[block.id].filter(item => !item.manual).map(item => ({ text: item.text, score: Math.max(coverage(item.text, text), coverage(text, item.text)) })).sort((a, b) => b.score - a.score)[0];
            return old && old.score >= FALLBACK_COVERAGE ? [old.text] : [];
        })));
        const seenBefore = new Set(state[block.id].map(keyOf));
        const stillThere = new Set(latest[block.id].map(keyOf));
        const removedMeanwhile = new Set([...seenBefore].filter(key => !stillThere.has(key)));
        const addedMeanwhile = latest[block.id].filter(item => !item.manual && !seenBefore.has(keyOf(item))).map(item => item.text);
        const next = mergeCognitionBlock(
            latest[block.id],
            [...addedMeanwhile, ...accepted.filter(text => !removedMeanwhile.has(normalizeForDedup(text)))],
            block.limit,
            { now, evidence },
        );
        writes.push({ block: block.id, items: scrub(next) });
    }
    let nextProfile = parseImpressionProfile(result.content);
    const blank = blankProfileFields(result.content);
    // 側寫同樣：改了意思又指不出根據的那欄，照舊
    if (nextProfile) for (const { id } of PROFILE_FIELDS) {
        const text = nextProfile[id];
        // 這次沒給的欄照原本的；明確留空才清
        if (!text) { if (profile[id] && !blank.has(id)) nextProfile[id] = profile[id]; continue; }
        const old = profile[id] ?? "";
        if (normalizeForDedup(text) === normalizeForDedup(old) || (alike(text, old) && !opposed(old, text, people)) || (cited && grounded(text))) continue;
        if (profile[id]) nextProfile[id] = profile[id]; else delete nextProfile[id];
    }
    const profileEntry = blockEntries.find(entry => entry.metadata?.block === PROFILE_BLOCK);
    if (befores.length) {
        const clean: ImpressionProfile = {};
        let touched = false;
        const own = readProfileOwned(profileEntry).manual;
        for (const field of PROFILE_FIELDS) {
            if (own.includes(field.id)) { if (profile[field.id]) clean[field.id] = profile[field.id]; continue; }
            const old = scrubRetracted(profile[field.id] ?? "", befores, support).removed;
            if (old.length && profileEntry) records.push(buildScrubRecord(profileEntry, old.join("，"), { kind: "profile", field: field.id }, befores, now, records.length));
            const left = scrubRetracted((nextProfile ?? profile)[field.id] ?? "", befores, support);
            if (left.removed.length) touched = true;
            if (left.text) clean[field.id] = left.text;
        }
        if (nextProfile || touched) nextProfile = clean;
    }
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    // 先留底再動
    await saveReviseRecords(characterId, records);
    for (const { block, items } of writes) await saveCognitionBlock(characterId, block, items);
    if (nextProfile) {
        try { await saveProfile(characterId, nextProfile); } catch (error) { console.warn("[Cognition] profile skipped:", error); }
    }
    return { success: true };
}
