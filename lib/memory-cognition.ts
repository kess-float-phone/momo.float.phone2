// lib/memory-cognition.ts
// 常駐認知層：每個角色幾塊有上限的清單（近況、喜好、約定、關係），隨核心記憶一起注入。
// 每次整理全量重寫並淘汰舊條目；使用者手動修正的條目原樣保留，不會被整理蓋掉。
// 每塊存成記憶資料庫裡一筆 type: "cognition" 的記錄，跟著記憶一起備份與還原。

import type { CognitionBlockId, MemoryEntry } from "./memory-types";
import { COGNITION_BLOCKS, DEFAULT_COGNITION_PROMPT } from "./memory-types";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { extractJson, normalizeForDedup, parseCognitionBlocks } from "./memory-scoring";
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
            text: String(item.text ?? "").trim().slice(0, ITEM_MAX_CHARS),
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
    const profileLine = profilePromptLine(readProfile(profileEntry), state.impression.map(item => item.text));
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
            text: item.text.trim().slice(0, ITEM_MAX_CHARS),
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
        const text = raw.slice(0, ITEM_MAX_CHARS);
        const key = normalizeForDedup(text);
        if (!key || keys.has(key)) continue;
        keys.add(key);
        const same = previous.find(item => !used.has(item) && normalizeForDedup(item.text) === key)
            ?? previous.find(item => !used.has(item) && Math.min(coverage(item.text, text), coverage(text, item.text)) >= SAME_ITEM_COVERAGE);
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

const PROFILE_FIELD_MAX = 80;
const PROFILE_PROMPT_FIELD_MAX = 60;
const PROFILE_HISTORY_KEEP = 3;

export function profileEntryId(characterId: string): string {
    return `mem_cog_${characterId}_${PROFILE_BLOCK}`;
}

function cleanProfile(raw: unknown): ImpressionProfile {
    const record = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const out: ImpressionProfile = {};
    for (const field of PROFILE_FIELDS) {
        const value = typeof record[field.id] === "string" ? (record[field.id] as string).replace(/\s+/g, " ").trim().slice(0, PROFILE_FIELD_MAX) : "";
        if (value) out[field.id] = value;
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

/**
 * 注入用的一行：每欄最多 60 字；跟「對你的長期印象」條目重複的欄位略過，不重複送。全空回傳空字串。
 */
export function profilePromptLine(profile: ImpressionProfile, impressionItems: string[] = []): string {
    const parts: string[] = [];
    for (const field of PROFILE_FIELDS) {
        const value = profile[field.id];
        if (!value) continue;
        if (impressionItems.some(item => coverage(value, item) >= 0.8)) continue;
        parts.push(`${field.label}：${value.slice(0, PROFILE_PROMPT_FIELD_MAX)}`);
    }
    return parts.length ? `【我對你的了解】${parts.join("；")}` : "";
}

export async function loadProfile(characterId: string): Promise<{ profile: ImpressionProfile; updatedAt?: string; history: Array<{ at: string; profile: ImpressionProfile }> }> {
    const entry = (await loadMemoryEntriesByType(characterId, "cognition")).find(item => item.metadata?.block === PROFILE_BLOCK);
    const history = Array.isArray(entry?.metadata?.history)
        ? (entry!.metadata!.history as unknown[]).map(item => {
            const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
            return { at: String(record.at ?? ""), profile: cleanProfile(record.profile) };
        }).filter(item => item.at && Object.keys(item.profile).length)
        : [];
    return { profile: readProfile(entry), updatedAt: entry?.updatedAt, history };
}

/** 寫入新的側寫；舊的那版放進 history（最多留 3 版），看得出變化。 */
function sameProfile(a: ImpressionProfile, b: ImpressionProfile): boolean {
    return PROFILE_FIELDS.every(field => (a[field.id] ?? "") === (b[field.id] ?? ""));
}

export async function saveProfile(characterId: string, profile: ImpressionProfile): Promise<void> {
    const now = new Date().toISOString();
    const existing = (await loadMemoryEntriesByType(characterId, "cognition", { strict: true })).find(item => item.metadata?.block === PROFILE_BLOCK);
    const previous = readProfile(existing);
    const oldHistory = Array.isArray(existing?.metadata?.history) ? existing!.metadata!.history as unknown[] : [];
    const clean = cleanProfile(profile);
    // 內容沒變就不動（不多存一版、不改時間）
    if (existing && sameProfile(previous, clean)) return;
    const history = Object.keys(previous).length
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
        metadata: { block: PROFILE_BLOCK, profile: clean, history },
    });
}

function describeProfile(profile: ImpressionProfile): string {
    const lines = PROFILE_FIELDS.map(field => `  ${field.id}「${field.label}」：${profile[field.id] ?? "（空）"}`);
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
): Promise<{ success: boolean; error?: string }> {
    if (!newMemoriesText.trim()) return { success: false, error: "沒有新增的記憶" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "未配置記憶總結 API" };

    const state = await loadCognitionState(characterId);
    const { profile } = await loadProfile(characterId);
    const prompt = DEFAULT_COGNITION_PROMPT
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{blocks\}\}/gi, () => `${describeBlocks(state)}\n${describeProfile(profile)}`)
        .replace(/\{\{events\}\}/gi, () => newMemoriesText)
        + coreRetractedSection(retracted.befores, "清單和側寫");

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: prompt }],
        { temperature: 0.2, label: `常駐認知·${characterName}` },
    );
    if (!result.content) return { success: false, error: result.error || "常駐認知整理失敗" };
    if (result.wasTruncated) return { success: false, error: "常駐認知整理結果疑似被截斷，已保留原清單" };

    const parsed = parseCognitionBlocks(result.content, COGNITION_BLOCKS.map(block => block.id));
    if (!parsed) return { success: false, error: "常駐認知整理結果無法解析，已保留原清單" };

    const now = new Date().toISOString();
    // 等模型的時候可能手動加了、改了或刪了條目：照最新的清單合併
    const latest = await loadCognitionState(characterId);
    const evidence = `${newMemoriesText}\n${reconfirmedText}`.split("\n").map(line => line.replace(/^-\s*/, "").trim()).filter(Boolean);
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
        const rewritten = parsed[block.id];
        // 模型沒給這一塊：維持原樣，不當成清空
        if (!rewritten) {
            const items = scrub(latest[block.id]);
            if (items !== latest[block.id] && items.map(item => item.text).join("\n") !== latest[block.id].map(item => item.text).join("\n")) writes.push({ block: block.id, items });
            continue;
        }
        const keyOf = (item: CognitionItem) => normalizeForDedup(item.text);
        const seenBefore = new Set(state[block.id].map(keyOf));
        const stillThere = new Set(latest[block.id].map(keyOf));
        const removedMeanwhile = new Set([...seenBefore].filter(key => !stillThere.has(key)));
        const addedMeanwhile = latest[block.id].filter(item => !item.manual && !seenBefore.has(keyOf(item))).map(item => item.text);
        const next = mergeCognitionBlock(
            latest[block.id],
            [...addedMeanwhile, ...rewritten.filter(text => !removedMeanwhile.has(normalizeForDedup(text)))],
            block.limit,
            { now, evidence },
        );
        writes.push({ block: block.id, items: scrub(next) });
    }
    let nextProfile = parseImpressionProfile(result.content);
    const profileEntry = blockEntries.find(entry => entry.metadata?.block === PROFILE_BLOCK);
    if (befores.length) {
        const clean: ImpressionProfile = {};
        let touched = false;
        for (const field of PROFILE_FIELDS) {
            const old = scrubRetracted(profile[field.id] ?? "", befores, support).removed;
            if (old.length && profileEntry) records.push(buildScrubRecord(profileEntry, old.join("，"), { kind: "profile", field: field.id }, befores, now, records.length));
            const left = scrubRetracted((nextProfile ?? profile)[field.id] ?? "", befores, support);
            if (left.removed.length) touched = true;
            if (left.text) clean[field.id] = left.text;
        }
        if (nextProfile || touched) nextProfile = clean;
    }
    // 先留底再動
    await saveReviseRecords(characterId, records);
    for (const { block, items } of writes) await saveCognitionBlock(characterId, block, items);
    if (nextProfile) {
        try { await saveProfile(characterId, nextProfile); } catch (error) { console.warn("[Cognition] profile skipped:", error); }
    }
    return { success: true };
}
