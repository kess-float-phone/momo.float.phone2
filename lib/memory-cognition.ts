// lib/memory-cognition.ts
// 常駐認知層：每個角色幾塊有上限的清單（近況、喜好、約定、關係），隨核心記憶一起注入。
// 每次整理全量重寫並淘汰舊條目。使用者自己加的（手動）原樣保留；使用者改正過的（改過）有新的記憶才更新，也不會變回錯的那句。
// 每塊存成記憶資料庫裡一筆 type: "cognition" 的記錄，跟著記憶一起備份與還原。

import { withPlainTaiwan } from "./tone-rule";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { closing, daysPassed } from "./memory-closure";
import { futureDaysIn } from "./date-anchors";
import { clipText } from "./clip-text";
import { todayText } from "./memory-today";
import { agoNote, daysSince, isStale, judge, sourceOf, type GateSource, type Verdict } from "./memory-gate";
import { currentContent, howKnownOf } from "./memory-how-known";
import { withSaid } from "./memory-said";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { zonedDateKey } from "./memory-time-anchor";
import { memoryEventDateKey } from "./memory-event-time";
import { kvGet, kvRemove, kvSetAsync, registerDynamicPrefix } from "./kv-db";
import { pastMarkOf } from "./her-corrections";
import { mentionsCured, safetyItems, vagueCure } from "./core-safety";
import { withCognitionLock } from "./memory-busy";
import { memoryPeopleSection, memoryUserName } from "./memory-people";
import type { CognitionBlockId, MemoryEntry } from "./memory-types";
import { COGNITION_BLOCKS, DEFAULT_COGNITION_PROMPT } from "./memory-types";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig, resolveUserIdentity } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { extractJson, normalizeForDedup, parseCognitionBlocks, parseCognitionSources } from "./memory-scoring";
import { canon, contradicts, sharedLength, sharesMatter } from "./memory-stance";
import { callsFor, type Calls } from "./memory-calls";
import { newDetails, repeatClash } from "./memory-repeat";
import { buildCognitionRecord, buildScrubRecord, coreRetractedSection, saveReviseRecords, scrubRetracted, type ReviseRecord } from "./memory-revise";

export type CognitionItem = {
    text: string;
    /** 她按＋自己加的：整理時一個字都不動 */
    manual?: boolean;
    /** 她改正過的：有新的記憶當根據才能更新，位置不夠時排在沒改過的後面才換 */
    edited?: boolean;
    /** 改之前錯的說法（最多三句），不能再變回去；以前改的沒有記 */
    was?: string[];
    editedAt?: string;
    /** 她復原回來的重複條目：不再當成重複拿掉 */
    kept?: boolean;
    /** 什麼時候得知的（舊資料沒有） */
    since?: string;
    /** 被印證過幾次（第一次得知算 1；舊資料沒有） */
    seen?: number;
    /** 從哪幾條記憶來的（舊資料沒有） */
    from?: string[];
    /** 事情是哪一天（YYYY-MM-DD）；看不出來就沒有 */
    at?: string;
    /** 後來又提到、有後續是哪一天（YYYY-MM-DD） */
    last?: string;
};
export type CognitionState = Record<CognitionBlockId, CognitionItem[]>;

const ITEM_MAX_CHARS = 120;
/** 她自己寫的一條最多幾個字：輸入框能打多少就存多少 */
export const MANUAL_ITEM_MAX_CHARS = 200;
const clipFor = (text: string, manual?: boolean) => clipItem(text, manual ? MANUAL_ITEM_MAX_CHARS : ITEM_MAX_CHARS);
/** 她寫的字（自己加的、改過的） */
export const isHers = (item: Pick<CognitionItem, "manual" | "edited">): boolean => Boolean(item.manual || item.edited);
const WAS_KEEP = 3;
/** 一條最多記幾個來源 */
const FROM_KEEP = 8;
const mergeFrom = (...lists: Array<readonly string[] | undefined>) => { const all = Array.from(new Set(lists.flatMap(list => list ?? []))).slice(-FROM_KEEP); return all.length ? { from: all } : {}; };

const MARK = "[（(［\\[【]\\s*(?:手動|改過)\\s*[）)\\]］】]";
const MARK_TAIL = new RegExp(`(?:\\s*${MARK})+\\s*$`);
const MARK_HEAD = new RegExp(`^\\s*(?:${MARK}\\s*)+`);
/** 模型把清單上的記號一起抄回來：拿掉前後的（手動）、[改過]；句子裡的「手動」兩個字不動 */
export const stripMark = (text: string): string => text.replace(MARK_TAIL, "").replace(MARK_HEAD, "").trim();

/** 她改了一條的字：自己加的還是自己加的；其他的標成改過，記下原本錯的那句 */
export function editCognitionItem(item: CognitionItem, text: string, now: string): CognitionItem {
    if (item.manual || item.text === text) return { ...item, text };
    const was = [...(item.was ?? []), stripMark(item.text)].filter(old => old && old !== text);
    return { ...item, text, edited: true, editedAt: now, was: was.slice(-WAS_KEEP) };
}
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
            text: clipFor(String(item.text ?? ""), item.manual === true || item.edited === true),
            // 以前存的 manual 分不出是自己加的還是改過的：當成改過，沒有原文
            manual: item.manual === true && item.added === true,
            ...(item.edited === true || (item.manual === true && item.added !== true) ? { edited: true } : {}),
            ...(Array.isArray(item.was) && item.was.some(old => typeof old === "string" && old) ? { was: item.was.filter((old): old is string => typeof old === "string" && old !== "").slice(-WAS_KEEP) } : {}),
            ...(typeof item.editedAt === "string" ? { editedAt: item.editedAt } : {}),
            ...(item.kept === true ? { kept: true } : {}),
            ...(typeof item.since === "string" && Number.isFinite(Date.parse(item.since)) ? { since: item.since } : {}),
            ...(Number(item.seen) >= 1 ? { seen: Math.floor(Number(item.seen)) } : {}),
            ...(Array.isArray(item.from) ? mergeFrom(item.from.filter((id): id is string => typeof id === "string" && id !== "")) : {}),
            ...(typeof item.at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.at) ? { at: item.at } : {}),
            ...(typeof item.last === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.last) ? { last: item.last } : {}),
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

/** 近況、最近的變化算過期用的日子：有事發日就用；沒有的，寫進來的那天是最晚的可能，只拿來看過期，不當成事發日顯示 */
const latestDay = (at: string | undefined, writtenAt: string | undefined, zone: string) => at ?? (writtenAt ? zonedDateKey(writtenAt, zone) || undefined : undefined);

/** 這個角色那邊的時區 */
const zoneOf = (characterId: string | undefined) => normalizeTimeZone(loadCharacters().find(character => character.id === characterId)?.timeZone) || getSystemTimeZone();

/** 近況超過這麼多天沒有後續就移出 */
export const NOW_QUIET_DAYS = 3;
const writtenDay = (item: CognitionItem, zone: string) => item.at ?? (item.since ? zonedDateKey(item.since, zone) || undefined : undefined);
/** 近況不再是近況：三天沒有後續，寫明的日子也都過了。過敏這類要顧的身體狀況不算 */
const quietNow = (item: CognitionItem, zone: string, today: string): boolean => {
    const day = writtenDay(item, zone), last = [day, item.last].filter((one): one is string => Boolean(one)).sort().at(-1);
    return Boolean(last) && daysSince(last!, today) > NOW_QUIET_DAYS && !futureDaysIn(item.text, day!).some(one => one.day >= today) && !safetyItems(item.text, []).length;
};
/** 過了的：近況沒有後續、約定的日子過了。她自己加的、改過的不在這裡管 */
const isOver = (block: CognitionBlockId, item: CognitionItem, zone: string, today: string): boolean => !isHers(item) && (block === "user_now" ? quietNow(item, zone, today) : block === "promises" && daysPassed(item.text, writtenDay(item, zone), today));

/** 注入用：每塊一筆，內容是「【區塊名】條目；條目」。空的區塊略過。近況寫明幾天前，只發生一次的事過了 7 天就不再當近況送。 */
export function cognitionEntriesForPrompt(entries: MemoryEntry[], now = new Date(), /** 她後來糾正過的：還沒重新整理前，講到舊說法的那幾條先不送。她自己加的、改過的照送 */ fixes: readonly Fix[] = []): MemoryEntry[] {
    const state = readCognitionState(entries), zone = zoneOf(entries[0]?.characterId), today = zonedDateKey(now.toISOString(), zone);
    for (const block of ["user_now", "promises"] as const) state[block] = state[block].filter(item => !isOver(block, item, zone, today));
    state.user_now = state.user_now.filter(item => item.manual || !isStale(item.text, latestDay(item.at, item.editedAt ?? item.since, zone), today)).map(item => item.manual ? item : { ...item, text: `${item.text}${agoNote(item.text, item.at, today)}` });
    if (fixes.length) for (const { id } of COGNITION_BLOCKS) state[id] = state[id].filter(item => isHers(item) || !oldSaying(item.text, fixes));
    // 以前存了比較多條的：先送她寫的，再送最近的那幾條；存著的不動
    const nowLimit = COGNITION_BLOCKS.find(block => block.id === "user_now")!.limit, room = Math.max(0, nowLimit - state.user_now.filter(isHers).length);
    const recent = new Set(state.user_now.filter(item => !isHers(item) && !safetyItems(item.text, []).length).map((item, i) => ({ item, i, day: [item.last, writtenDay(item, zone)].filter(Boolean).sort().at(-1) ?? "" })).sort((a, b) => b.day.localeCompare(a.day) || a.i - b.i).slice(0, room).map(one => one.item));
    state.user_now = state.user_now.filter(item => isHers(item) || recent.has(item) || safetyItems(item.text, []).length > 0);
    const result: MemoryEntry[] = [];
    for (const block of COGNITION_BLOCKS) {
        const items = state[block.id];
        if (items.length === 0) continue;
        const source = entries.find(entry => entry.metadata?.block === block.id)!;
        result.push({ ...source, content: `【${block.label}】${items.map(item => item.text).join("；")}` });
    }
    const profileEntry = entries.find(entry => entry.type === "cognition" && entry.metadata?.block === PROFILE_BLOCK);
    const profile = readProfile(profileEntry), changedAt = (profileEntry?.metadata?.profileAt as { changes?: string } | undefined)?.changes;
    // 她改過的也一樣會過期（只是不送，存著的不動）
    if (profile.changes && isStale(profile.changes, latestDay(changedAt, readProfileOwned(profileEntry).editedAt.changes ?? profileEntry?.updatedAt, zone), today)) delete profile.changes;
    if (fixes.length) for (const { id } of PROFILE_FIELDS) if (profile[id] && !readProfileOwned(profileEntry).manual.includes(id)) {
        const left = withoutOldSayings(profile[id]!, fixes, memoryUserName(profileEntry!.characterId));
        if (left) profile[id] = left; else delete profile[id];
    }
    const profileLine = profilePromptLine(profile, state.impression.map(item => item.text), readProfileOwned(profileEntry).manual, profile.changes ? agoNote(profile.changes, changedAt, today) : "");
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
            text: clipFor(item.text, isHers(item)),
            // 兩種都寫 manual：舊版程式讀到也不會改掉它們
            ...(item.manual ? { manual: true, added: true } : item.edited ? { manual: true, edited: true } : {}),
            ...(item.was?.length ? { was: item.was } : {}),
            ...(item.editedAt ? { editedAt: item.editedAt } : {}),
            ...(item.kept ? { kept: true } : {}),
            ...(item.since ? { since: item.since } : {}),
            ...(item.seen ? { seen: item.seen } : {}),
            ...(item.from?.length ? { from: item.from } : {}),
            ...(item.at ? { at: item.at } : {}),
            ...(item.last ? { last: item.last } : {}),
        }))
        .filter(item => item.text);
    if (!(await saveMemoryEntry({
        id: cognitionEntryId(characterId, blockId),
        characterId,
        sourceApp: "chat",
        type: "cognition",
        content: clean.map(item => item.text).join("；"),
        importance: 0.9,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        metadata: { block: blockId, items: clean },
    }))) throw new Error("記憶資料庫打不開");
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

type People = { user: string; she: string; calls?: Calls };
const ANYONE: People = { user: "對方", she: "她" };
/** 兩句的意思相反：一邊喜歡一邊不喜歡、誰對誰做反過來 */
const opposed = (a: string, b: string, people: People = ANYONE): boolean =>
    contradicts(canon(a), { text: canon(b), speaker: "him" }, { user: people.user || "對方", she: people.she }) !== "";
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

const alike = (a: string, b: string) => Math.min(coverage(a, b), coverage(b, a)) >= SAME_ITEM_COVERAGE;
const wordsOf = (text: string) => new Set([...canon(text)].filter(char => /[\p{L}\p{N}]/u.test(char) && !COMMON_CHARS.has(char)));

/** 名字、你、妳、對方都是她 */
const sameWho = (text: string, people: People) => [people.user, "使用者", "對方", "你", "妳", "您"].filter(Boolean).reduce((out, name) => out.split(name).join(people.she), text);
/** 短到看不出是哪件事的不比 */
const REPEAT_MIN_CHARS = 5;
/**
 * text 是不是把 old 那件事又寫一次（稱呼不同算同一個人）：不是回 null；是的話回 old 沒寫到的那幾小句，沒有就是空的。
 * 只認字面看得出來的；換了整句說法的認不出來，照留。日期、數量、否定、誰對誰對不上的都不算。
 */
export function repeatedOf(text: string, old: string, people: People = ANYONE): string | null {
    const mine = sameWho(text, people), theirs = sameWho(old, people), names = { user: people.she, she: people.she, character: "" };
    if (normalizeForDedup(mine) === normalizeForDedup(theirs)) return "";
    if (Math.min(normalizeForDedup(mine).length, normalizeForDedup(theirs).length) < REPEAT_MIN_CHARS) return null;
    const isNew = (clause: string) => newDetails(clause, theirs, names) !== "";
    const clauses = mine.match(/[^，。！？；,!?;\n]+[，。！？；,!?;\n]*/g) ?? [mine];
    const told = clauses.filter(clause => !isNew(clause)).join(""), extra = clauses.filter(isNew).join("");
    // 舊的那句大部分都在裡面；只有一小句碰巧一樣的不算。沒有新東西的，反過來在舊的裡面也算
    if (!told || (coverage(theirs, told) < REPEAT_COVERAGE && !(extra === "" && coverage(told, theirs) >= REPEAT_COVERAGE && coverage(theirs, told) >= SAME_ITEM_COVERAGE / 2))) return null;
    if (opposed(told, theirs, people) || repeatClash({ content: told, day: "" }, { content: theirs, day: "" }, names)) return null;
    return extra.replace(/^(?:也|又|還|而且|並且|並|且)+/, "").replace(/[，；,;\s]+$/, "");
}
const REPEAT_COVERAGE = 0.8;

/**
 * 這句是不是她改掉的那句錯的（或意思一樣的說法）：
 * 字一樣、比較像舊的那句、意思跟她改的相反；或帶著被改掉的那幾個字、又沒有她改上去的字。
 * gone：這次的清單裡已經沒有她那條，這句多半就是拿來換掉它的。
 */
export function revertsEdit(text: string, item: CognitionItem, gone = false, people: People = ANYONE): boolean {
    const key = normalizeForDedup(text);
    if (key === normalizeForDedup(item.text)) return false;
    return (item.was ?? []).some(old => {
        if (key === normalizeForDedup(old)) return true;
        const like = (other: string) => Math.min(coverage(text, other), coverage(other, text));
        if (like(old) >= SAME_ITEM_COVERAGE && like(old) > like(item.text)) return true;
        if (opposed(item.text, text, people) && !opposed(old, text, people) && opposed(item.text, old, people)) return true;
        const before = wordsOf(old), after = wordsOf(item.text), mine = wordsOf(text);
        const wrong = [...before].filter(word => !after.has(word)), right = [...after].filter(word => !before.has(word));
        if (wrong.length === 0 || right.length === 0 || !wrong.every(word => mine.has(word)) || right.some(word => mine.has(word))) return false;
        return gone || [...before].some(word => after.has(word) && mine.has(word));
    });
}

/** 改過的裡面最早改的（以前改的沒有時間，算最早） */
export function oldestEdited(items: CognitionItem[]): CognitionItem | undefined {
    const at = (item: CognitionItem) => item.editedAt ?? "";
    return items.filter(item => item.edited).reduce<CognitionItem | undefined>((oldest, item) => !oldest || at(item) < at(oldest) ? item : oldest, undefined);
}

/**
 * 合併整理結果：手動條目原樣保留在前，再來是改過的，再補模型條目（去掉和前面重複的），補到上限為止。
 * 改過的：replace 有給新的說法才更新，給 null 就拿掉。位置不夠時先不放沒改過的；全是她的又有新的事，才換掉最早改過的一條。
 * 同一條認知沿用原本的得知時間與印證次數；這批新記憶（evidence，含總結時合併掉的重複記憶）
 * 再提到它，就多算一次印證。新出現的條目從現在、1 次算起。
 */
export function mergeCognitionBlock(
    current: CognitionItem[],
    rewritten: string[],
    limit: number,
    options: { now?: string; /** 這次又提到的記成是哪一天 */ today?: string; evidence?: string[]; replace?: Map<CognitionItem, string | null>; /** 這批記憶（知道是哪一條的）：同一條只算一次印證 */ told?: ReadonlyArray<{ id: string; text: string }>; /** 新寫的這句從哪幾條來、是哪一天的事 */ origin?: (text: string) => Pick<CognitionItem, "from" | "at"> } = {},
): CognitionItem[] {
    const evidence = (options.evidence ?? []).filter(line => line.trim());
    const confirmed = (text: string) => evidence.some(line => coverage(text, line) >= CONFIRM_COVERAGE);
    const seenToday = options.today ? { last: options.today } : {};
    const bump = (item: CognitionItem): CognitionItem => {
        const again = (options.told ?? []).filter(memory => !item.from?.includes(memory.id) && coverage(item.text, memory.text) >= CONFIRM_COVERAGE).map(memory => memory.id);
        if (!again.length && !confirmed(item.text)) return item;
        return { ...item, seen: (item.seen ?? 1) + 1, ...seenToday, ...mergeFrom(item.from, again) };
    };
    const originOf = (text: string) => options.origin?.(text) ?? {};
    const manual = current.filter(item => item.manual).map(bump);
    let edited = current.filter(item => item.edited && !item.manual).flatMap(item => {
        const next = options.replace?.get(item);
        if (next === null) return [];
        return [next === undefined ? bump(item) : bump({ ...item, ...originOf(next), text: clipItem(next) })];
    });
    const hers = [...manual, ...edited];
    const keys = new Set(hers.flatMap(item => [normalizeForDedup(item.text), normalizeForDedup(stripMark(item.text))]));
    const used = new Set<CognitionItem>();
    const previous = current.filter(item => !isHers(item));
    const merged: CognitionItem[] = [];
    const fresh = new Set<CognitionItem>();
    for (const raw of rewritten) {
        // 沒有改過的：照模型給的順序，滿了就停
        if (edited.length === 0 && manual.length + merged.length >= limit) break;
        const text = clipItem(raw);
        const key = normalizeForDedup(text);
        if (!key || keys.has(key)) continue;
        keys.add(key);
        const same = previous.find(item => !used.has(item) && normalizeForDedup(item.text) === key)
            ?? previous.find(item => !used.has(item) && Math.min(coverage(item.text, text), coverage(text, item.text)) >= SAME_ITEM_COVERAGE && !opposed(item.text, text));
        if (same) {
            used.add(same);
            const origin = normalizeForDedup(same.text) === key ? {} : originOf(raw);
            merged.push({ ...bump({ ...same, text }), ...(origin.at ? { at: origin.at } : {}), ...mergeFrom(bump({ ...same, text }).from, origin.from) });
            continue;
        }
        merged.push({ text, ...(options.now ? { since: options.now } : {}), seen: 1, ...originOf(raw) });
        fresh.add(merged[merged.length - 1]);
    }
    let room = Math.max(0, limit - manual.length - edited.length);
    if (room === 0 && fresh.size > 0 && manual.length < limit && edited.length > 0) {
        // 一次只換一條：她改的不會一口氣全被換掉
        const out = oldestEdited(edited);
        edited = edited.filter(item => item !== out);
        room = Math.max(0, limit - manual.length - edited.length);
    }
    if (merged.length <= room) return [...manual, ...edited, ...merged];
    const chosen = new Set((edited.length ? [...merged.filter(item => fresh.has(item)), ...merged.filter(item => !fresh.has(item))] : merged).slice(0, room));
    return [...manual, ...edited, ...merged.filter(item => chosen.has(item))];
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

/** 情話和玩笑不是個性：寫進去每天帶著，他會變成只圍著她轉 */
export const SELF_VIEW_RULE = "只寫{{char}}自己的性格、原則、處事方式、在意的事和生活重心。聊天裡的撒嬌、情話、一時的玩笑和誇張說法，禁止當成他是怎樣的人寫進去；配合對方玩笑說的話、別人之間的關係，也禁止寫進去。";

/** 給模型對照用的精簡版：最多幾個字 */
const PERSONA_BRIEF = 1200, USER_BRIEF = 600;
function peopleBrief(characterId: string, characterName: string): string {
    const character = loadCharacters().find(item => item.id === characterId), identity = resolveUserIdentity(characterId, "chat");
    const names = (text: string) => text.replace(/\{\{char\}\}/gi, () => characterName).replace(/\{\{user\}\}/gi, () => memoryUserName(characterId)).trim();
    const join = (parts: Array<string | undefined>) => names(parts.map(text => (text ?? "").trim()).filter(Boolean).join("\n"));
    const persona = clipText(join([character?.personality, character?.persona]), PERSONA_BRIEF), user = clipText(join([identity?.bio, identity?.customSettings]), USER_BRIEF);
    return [persona && `\n\n【${characterName}的角色設定（對照用）】\n${persona}`, user && `\n\n【使用者的資料（對照用）】\n${user}`].filter(Boolean).join("");
}

const COGNITION_SOURCE_RULE = `

【我是怎樣的人】
- self_view ${SELF_VIEW_RULE}目前的清單裡已經有這類的，這次拿掉；標了「手動」「改過」的不動。

【對照原本的樣子】
- profile、impression、relationship 更新前，先對照下面{{char}}的角色設定和使用者的資料。一兩次的撒嬌、測試、玩梗、角色扮演，禁止拿來推翻原本的個性、習慣和關係；好幾次都這樣，或對方認真說明改變了，才更新。
- 角色設定和使用者資料只用來對照，禁止照抄進清單，也不算新增的記憶。

【過期的事】
- 今天是 {{today}}。日期已經過了、已經兌現、使用者取消了的，從 promises 和 user_now 移出；還沒到、沒取消的約定禁止漏掉。
- user_now 只留現在還在進行、對接下來有影響的 2 到 3 條；超過 ${NOW_QUIET_DAYS} 天沒有後續的移出。

【來源】
- 新增的記憶每條前面的 [N1] 是代號。user_now、user_likes、promises、relationship、impression、self_view、my_craft 和 profile 裡，新寫的或改過意思的，寫成 {"text":"…","from":["N1"]}，from 填它根據的代號；照舊留著的直接寫原本那句。
- 指不出來自哪一條的，禁止寫進去。禁止新增材料裡沒有的、關於使用者的事實。
- 標了「改過」的要更新時，不管在哪一塊都要寫 from。

【不要重複】
- 同一件事在整份清單裡只能留一條，同一塊和不同塊都算：寫在最合適的那一塊，禁止換句話再寫一次，禁止拆到別塊再寫。
- 新增的記憶只是又提到清單上已經有的事，就照抄原本那句；有新的發展，補進原本那句，禁止另外寫一條。`;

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
type ProfileOwned = { manual: ProfileFieldId[]; cleared: Partial<Record<ProfileFieldId, string[]>>; /** 她改掉的錯的說法 */ was: Partial<Record<ProfileFieldId, string[]>>; /** 她什麼時候改的 */ editedAt: Partial<Record<ProfileFieldId, string>> };
const CLEARED_KEEP = 3;
export function readProfileOwned(entry: MemoryEntry | undefined): ProfileOwned {
    const manual = Array.isArray(entry?.metadata?.manual) ? entry!.metadata!.manual as unknown[] : [];
    const raw = entry?.metadata?.cleared && typeof entry.metadata.cleared === "object" ? entry.metadata.cleared as Record<string, unknown> : {};
    const cleared: ProfileOwned["cleared"] = {};
    for (const field of PROFILE_FIELDS) {
        const texts = Array.isArray(raw[field.id]) ? (raw[field.id] as unknown[]).filter((text): text is string => typeof text === "string" && !!text) : [];
        if (texts.length) cleared[field.id] = texts.slice(-CLEARED_KEEP);
    }
    const old = entry?.metadata?.was && typeof entry.metadata.was === "object" ? entry.metadata.was as Record<string, unknown> : {}, times = entry?.metadata?.editedAt && typeof entry.metadata.editedAt === "object" ? entry.metadata.editedAt as Record<string, unknown> : {};
    const was: ProfileOwned["was"] = {}, editedAt: ProfileOwned["editedAt"] = {};
    for (const { id } of PROFILE_FIELDS) {
        const texts = Array.isArray(old[id]) ? (old[id] as unknown[]).filter((text): text is string => typeof text === "string" && !!text) : [];
        if (texts.length) was[id] = texts.slice(-WAS_KEEP);
        if (typeof times[id] === "string") editedAt[id] = times[id] as string;
    }
    return { manual: PROFILE_FIELDS.map(field => field.id).filter(id => manual.includes(id)), cleared, was, editedAt };
}

/** 整理結果要存之前：她改過的欄照她的（backed：有她改了之後才記下的新根據的，照新的）；她清掉的內容拿掉，跟那些不像的新句子才留 */
function keepOwned(current: ImpressionProfile, incoming: ImpressionProfile, { manual, cleared }: ProfileOwned, backed: ReadonlySet<ProfileFieldId> = new Set()): ImpressionProfile {
    const out: ImpressionProfile = { ...incoming };
    for (const { id } of PROFILE_FIELDS) {
        if (manual.includes(id) && current[id] && !backed.has(id)) { out[id] = current[id]; continue; }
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
    for (const { id } of PROFILE_FIELDS) if (profile[id]) { profile[id] = stripMark(profile[id]!); if (!profile[id]) delete profile[id]; }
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
export function profilePromptLine(profile: ImpressionProfile, impressionItems: string[] = [], manual: readonly ProfileFieldId[] = [], /** 接在「最近的變化」後面：哪一天的事 */ changesNote = ""): string {
    const parts: string[] = [];
    for (const field of PROFILE_FIELDS) {
        const value = profile[field.id], note = field.id === "changes" ? changesNote : "";
        if (!value) continue;
        // 她自己寫的整句送，不切也不略過
        if (manual.includes(field.id)) { parts.push(`${field.label}：${value}${note}`); continue; }
        if (impressionItems.some(item => coverage(value, item) >= 0.8)) continue;
        parts.push(`${field.label}：${value.slice(0, PROFILE_PROMPT_FIELD_MAX)}${note}`);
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
export async function saveProfile(characterId: string, profile: ImpressionProfile, { by, restore = false, backed, dates }: { by?: ProfileFieldId; restore?: boolean; backed?: ReadonlySet<ProfileFieldId>; /** 這次更新的欄是哪一天的事 */ dates?: Partial<Record<ProfileFieldId, string>> } = {}): Promise<void> {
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
        const old = previous[by];
        if (clean[by] && old && old !== clean[by]) owned.was[by] = [...(owned.was[by] ?? []), old].filter(text => text !== clean[by]).slice(-WAS_KEEP);
        owned.editedAt[by] = now;
        if (clean[by]) { owned.manual.push(by); delete owned.cleared[by]; }
        else if (previous[by]) owned.cleared[by] = [...(owned.cleared[by] ?? []), previous[by]!].slice(-CLEARED_KEEP);
    } else if (!restore) clean = keepOwned(previous, clean, owned, backed);
    // 內容沒變就不動（不多存一版、不改時間）
    if (existing && !by && sameProfile(previous, clean)) return;
    const profileAt = { ...(existing?.metadata?.profileAt as Partial<Record<ProfileFieldId, string>> | undefined) };
    for (const { id } of PROFILE_FIELDS) if ((previous[id] ?? "") !== (clean[id] ?? "")) { if (dates?.[id] && !by && !restore) profileAt[id] = dates[id]; else if (!(by && clean[id] && previous[id] && alike(clean[id]!, previous[id]!))) delete profileAt[id]; }
    const history = Object.keys(previous).length && !sameProfile(previous, clean)
        ? [...oldHistory, { at: existing!.updatedAt, profile: previous }].slice(-PROFILE_HISTORY_KEEP)
        : oldHistory;
    if (!(await saveMemoryEntry({
        id: profileEntryId(characterId),
        characterId,
        sourceApp: "chat",
        type: "cognition",
        content: PROFILE_FIELDS.map(field => clean[field.id] ? `${field.label}：${clean[field.id]}` : "").filter(Boolean).join("；"),
        importance: 0.9,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        metadata: { block: PROFILE_BLOCK, profile: clean, history, ...(owned.manual.length ? { manual: owned.manual } : {}), ...(Object.keys(owned.cleared).length ? { cleared: owned.cleared } : {}), ...(Object.keys(owned.was).length ? { was: owned.was } : {}), ...(Object.keys(owned.editedAt).length ? { editedAt: owned.editedAt } : {}), ...(Object.keys(profileAt).length ? { profileAt } : {}) },
    }))) throw new Error("記憶資料庫打不開");
}

function describeProfile(profile: ImpressionProfile, manual: readonly ProfileFieldId[] = []): string {
    const lines = PROFILE_FIELDS.map(field => `  ${manual.includes(field.id) ? "[手動] " : ""}${field.id}「${field.label}」：${profile[field.id] ?? "（空）"}`);
    return `profile「對使用者的側寫」（每欄一句，40 字內）：\n${lines.join("\n")}`;
}

/** 記號一律放在句子前面；自己加的另外列，不用模型再抄一次 */
export function describeBlocks(state: CognitionState): string {
    const blocks = COGNITION_BLOCKS.map(block => {
        const own = state[block.id].filter(item => item.manual), items = state[block.id].filter(item => !item.manual);
        const lines = items.length
            ? items.map(item => `  - ${item.edited ? `[改過] ${item.text}` : stripMark(item.text)}`).join("\n")
            : "  （空）";
        const fixed = own.length ? `\n  手動的（會一直留著，不用再輸出）：\n${own.map(item => `  - ${item.text}`).join("\n")}` : "";
        return `${block.id}「${block.label}」（最多 ${Math.max(0, block.limit - own.length)} 條）：\n${lines}${fixed}`;
    }).join("\n");
    const wrong = COGNITION_BLOCKS.flatMap(block => state[block.id].flatMap(item => item.edited ? item.was ?? [] : []));
    return wrong.length ? `${blocks}\n使用者改掉的錯誤說法（禁止再寫，換個說法也一樣）：\n${wrong.map(text => `  - ${text}`).join("\n")}` : blocks;
}

/** 講的是同一件事：字詞重疊夠多，或有一段三個字以上一樣 */
const related = (a: string, b: string) => Math.max(coverage(a, b), coverage(b, a)) >= FALLBACK_COVERAGE || sharedLength(a, b) >= 3;
/** 有「取消」「過」這些字，講的卻是還在：「沒有取消」「不要取消」「再過兩天」 */
const NOT_SETTLED = /(?:沒有?|不要|不會|不用|不能|不可以|(?<!得)不|(?<!特)別|未)取消|再過|(?<![去來玩待住做看吃])過(?:[幾一二兩三四五六七八九十]+|\d+)個?(?:天|日|週|周|星期|禮拜|小時|月|年)/;
/** 這條新記憶講的是那個約定已經做了或取消了（看提到它的那一小句；只是又約、又提到的不算） */
const settled = (promise: string, line: string) => line.split(/[，。；！？,;!?\n]/)
    .some(part => related(promise, part) && /了|過|完|取消|沒去/.test(part) && !/約|說好|答應|決定|想|期待|打算|還沒/.test(part) && !NOT_SETTLED.test(part));

const dayMarks = (text: string) => [...text.matchAll(/(\d{1,2})\s*[月\/]\s*(\d{1,2})/g)].map(hit => `${Number(hit[1])}/${Number(hit[2])}`);
const matters = (text: string, people: People) => { const plain = canon(sameWho(text, people)).replace(/\d+/g, " ").match(/[\p{Script=Han}]+/gu) ?? []; return new Set(plain.flatMap(part => Array.from(part).slice(1).map((char, i) => part[i] + char)).filter(pair => ![...pair].every(char => COMMON_CHARS.has(char)))); };
/** 寫了日期的約定，新記憶寫明同一天那件事做了：「12月29日等她抽到卡」和「她 12/29 抽到了」 */
const doneThatDay = (promise: string, line: string, people: People) => {
    const days = dayMarks(promise), key = matters(promise, people);
    if (!days.length || !dayMarks(line).some(day => days.includes(day))) return false;
    return line.split(/[，。；！？,;!?\n]/).some(part => /了|過|完成/.test(part) && !/約|說好|答應|決定|想|期待|打算|還沒|沒有?|不|如果|會|要/.test(part) && !NOT_SETTLED.test(part) && [...matters(part, people)].some(pair => key.has(pair)));
};

/** 新記憶寫明那個約定取消了：同一小句講的就是那件事（人名一樣不算），兩邊都寫日期的要對得上 */
const calledOff = (promise: string, line: string, names: readonly string[]) => {
    const bare = (text: string) => names.reduce((out, name) => out.split(name).join("，"), canon(text)), days = dayMarks(promise), said = dayMarks(line);
    if (days.length && said.length && !said.some(day => days.includes(day))) return false;
    return line.split(/[，。；！？,;!?\n]/).some(part => /取消|作罷|不[去約辦]了/.test(part) && !NOT_SETTLED.test(part) && !/如果|可能|想/.test(part) && sharesMatter(bare(promise), bare(part)));
};

/** 模型這次的清單裡，哪幾句是要更新她改過的條目；其他的照一般規則 */
function settleEdits(
    block: CognitionBlockId,
    edits: CognitionItem[],
    /** 模型看過的；等它寫的時候她才改的那幾條不拿來更新 */
    seen: CognitionItem[],
    lines: string[],
    { grounded, evidence, people }: { grounded: (text: string, fits?: (source: string) => boolean) => boolean; evidence: string[]; people: People },
): { replace: Map<CognitionItem, string | null>; others: string[] } {
    const replace = new Map<CognitionItem, string | null>();
    const same = (item: CognitionItem, text: string) => normalizeForDedup(item.text) === normalizeForDedup(text);
    const missing = seen.filter(item => !lines.some(text => same(item, text)));
    const others: string[] = [];
    for (const text of lines) {
        if (edits.some(item => same(item, text)) || edits.some(item => revertsEdit(text, item, missing.includes(item), people))) continue;
        const backed = (item: CognitionItem) => grounded(text, source => touches(text, source, people) && !(opposed(item.text, text, people) && opposed(text, source, people)));
        const near = missing.filter(item => !replace.has(item) && alike(item.text, text));
        if (near.length) {
            if (backed(near[0])) replace.set(near[0], text);
            continue;
        }
        // 說法差很多，但根據的那條記憶講的就是她那件事
        const about = missing.find(item => !replace.has(item) && related(item.text, text) && grounded(text, source => related(item.text, source)));
        if (about) replace.set(about, text);
        else others.push(text);
    }
    if (block === "promises") for (const item of missing) {
        if (!replace.has(item) && evidence.some(line => settled(item.text, line))) replace.set(item, null);
    }
    // 模型照抄著沒拿掉的也看：日期和那件事都對得上才算
    if (block === "promises") for (const item of seen) {
        if (!replace.has(item) && evidence.some(line => doneThatDay(item.text, line, people))) replace.set(item, null);
    }
    return { replace, others };
}

/** 「我是怎樣的人」「我會的事」：沒有新記憶當根據的句子不收，原本那句留著；一句都沒根據時，被它換掉的也留著 */
function keepSelf(lines: string[], plain: CognitionItem[], grounded: (text: string) => boolean, people: People): string[] {
    const mine = plain.filter(item => !item.manual), key = normalizeForDedup;
    let refused = 0;
    const out = lines.flatMap(text => {
        if (plain.some(item => key(item.text) === key(text)) || grounded(text)) return [text];
        refused += 1;
        const old = mine.find(item => alike(item.text, text) && !opposed(item.text, text, people));
        return old ? [old.text] : [];
    });
    const kept = new Set(out.map(key));
    const left = mine.filter(item => !kept.has(key(item.text)) && !out.some(text => alike(item.text, text)));
    return Array.from(new Set([...out, ...left.slice(0, refused).map(item => item.text)]));
}

const FEELING = /心疼|擔心|捨不得|開心|高興|難過|生氣|害怕|感動|愧疚|委屈|想念|心動|不安|羨慕|驕傲/;
/** 其中一句多了他的感受：事情和感受是兩回事，不算重複 */
const feelsMore = (a: string, b: string, people: People) => [[a, b], [b, a]].some(([long, short]) => FEELING.test(long) && !FEELING.test(short) && coverage(sameWho(long, people), sameWho(short, people)) < 0.95);
/** 這句放在這塊合不合適：說她的放她那幾塊，說我對她的放關係，說我自己的放「我是怎樣的人」 */
function fitness(block: CognitionBlockId, text: string, people: People): number {
    const plain = sameWho(text, people), me = plain.indexOf("我"), her = plain.indexOf(people.she);
    const about = me >= 0 && (her < 0 || me < her || /我(?:會|很|就|都|總|常)/.test(plain)) ? (her >= 0 && !FEELING.test(plain) ? "us" : "me") : her >= 0 ? "her" : "me";
    const order: Record<string, readonly string[]> = {
        us: ["promises", "relationship", "self_view", "impression", "user_now", "user_likes", "my_craft"],
        me: ["promises", "self_view", "my_craft", "relationship", "impression", "user_now", "user_likes"],
        her: ["promises", "user_likes", "user_now", "impression", "relationship", "self_view", "my_craft"],
    };
    const at = order[about].indexOf(block);
    return at < 0 ? 0 : 10 - at;
}

type Placed = { block: CognitionBlockId; items: CognitionItem[] };
/**
 * 同一件事只留一條。只動模型寫的：她加的、改過的、復原回來的（kept）不動。
 * 同一塊：跟她的那條或前面那條講同一件事的收掉，多出來的那幾小句留著；不同塊：這次新寫的跟別塊已有的講同一件事就不收。
 * 拿掉已經存著的那條，由 dropped 回報，先留底再拿。
 */
export function dropRepeats(blocks: Placed[], now: string, people: People, dropped: (block: CognitionBlockId, item: CognitionItem, left: string | null) => void = () => undefined): Placed[] {
    const free = (item: CognitionItem) => !isHers(item) && !item.kept;
    const isNew = (item: CognitionItem) => item.since === now;
    const within = blocks.map(({ block, items }): Placed => {
        const out: CognitionItem[] = [];
        // 先放她的，再照原本的順序；已經存著的排在新寫的前面比
        const order = [...items.filter(item => !free(item)), ...items.filter(item => free(item) && !isNew(item)), ...items.filter(item => free(item) && isNew(item))];
        const place = new Map<CognitionItem, CognitionItem | null>();
        for (const item of order) {
            if (!free(item)) { out.push(item); place.set(item, item); continue; }
            let text: string | null = item.text, into: CognitionItem | undefined;
            for (const other of out) {
                const extra: string | null = repeatedOf(text, other.text, people);
                if (extra === null) continue;
                into = other; text = extra; break;
            }
            if (!into) { out.push(item); place.set(item, item); continue; }
            const own = !free(into);
            const joined = `${into.text.replace(/[，。；,;\s]+$/, "")}，${text}`;
            if (text && !own && joined.length > ITEM_MAX_CHARS) { out.push(item); place.set(item, item); continue; }
            let result: CognitionItem | null = null;
            // 補進模型自己寫的那條；她寫的不動，多出來的自己成一條
            if (text && !own) Object.assign(into, { text: joined });
            else if (text && normalizeForDedup(text).length >= REPEAT_MIN_CHARS) { result = { ...item, text }; out.push(result); }
            if (!isNew(item)) dropped(block, item, text ? (own ? text : joined) : null);
            place.set(item, result);
        }
        return { block, items: items.flatMap(item => place.get(item) ?? []) };
    });
    // 別塊：新寫的跟別塊已有的重複就不收；已經存著的兩條說的一樣，留在比較合適的那一塊
    const gone = new Set<CognitionItem>();
    // 只差我、會、時這種字、順序也一樣的，也是同一句
    const bare = (text: string) => sameWho(text, people).replace(/[我的了是在時會就都也很\s，。、]/g, "");
    const twice = (a: string, b: string) => (repeatedOf(a, b, people) === "" || (bare(a) === bare(b) && !opposed(a, b, people))) && !feelsMore(a, b, people);
    const all = within.flatMap(({ block, items }) => items.map(item => ({ block, item })));
    for (const one of all) {
        if (!free(one.item) || gone.has(one.item)) continue;
        for (const other of all) {
            if (other.block === one.block || gone.has(other.item) || gone.has(one.item) || !twice(one.item.text, other.item.text)) continue;
            if (isNew(one.item) && !isNew(other.item)) { gone.add(one.item); break; }
            // 都是新的，或都已經存著：兩邊互相都說得到才算同一件；拿不準的都留
            if (!twice(other.item.text, one.item.text) || (isNew(other.item) && !isNew(one.item))) continue;
            const out = !free(other.item) || fitness(one.block, one.item.text, people) <= fitness(other.block, other.item.text, people) ? one : other;
            gone.add(out.item);
            if (!isNew(out.item)) dropped(out.block, out.item, null);
        }
    }
    return within.map(({ block, items }) => ({ block, items: items.filter(item => !gone.has(item)) }));
}

/** 舊的說法 → 後來糾正成什麼 */
type Fix = { old: string; now: string };
export function correctionsOf(entries: readonly MemoryEntry[]): Fix[] {
    return entries.flatMap(entry => {
        const meta = entry.metadata;
        if (!meta || (meta.correctedFrom === undefined && !Array.isArray(meta.corrections) && !meta.past)) return [];
        const now = currentContent(entry);
        // 她說那句是騙人的：整條都是舊的說法
        if (pastMarkOf(entry)?.joke) return [{ old: now, now: "" }];
        const was = [meta.correctedFrom, ...(Array.isArray(meta.corrections) ? meta.corrections.map(item => (item as { was?: unknown })?.was) : [])];
        return Array.from(new Set(was.filter((text): text is string => typeof text === "string" && !!text && text !== now)))
            // 糾正時留下來的小句沒有錯：不算舊的說法
            .map(old => ({ old: old.split(/(?<=[，。；])/).filter(part => { const plain = part.replace(/[，。；\s]+$/, ""); return plain && !now.includes(plain); }).join("").replace(/[，；]$/, ""), now })).filter(fix => fix.old);
    });
}
/** 這句還是糾正之前的說法 */
export const oldSaying = (text: string, fixes: readonly Fix[]): boolean => fixes.some(fix => normalizeForDedup(text).includes(normalizeForDedup(fix.old)) || (coverage(fix.old, text) >= CONFIRM_COVERAGE || coverage(text, fix.old) >= CONFIRM_COVERAGE) && revertsEdit(text, { text: fix.now, was: [fix.old] }));

/** 一段文字（核心、側寫）：只拿掉講到舊說法的那一小句，其他照留；主詞寫在拿掉的那句裡的，補回名字 */
export function withoutOldSayings(text: string, fixes: readonly Fix[], user: string): string {
    if (!fixes.length) return text;
    const old = (part: string) => { const plain = part.trim().replace(/^[-・•*\d.、\s]+/, "").replace(/[，。！？!?；;\s]+$/, ""); return plain.length >= 4 && oldSaying(plain, fixes); };
    let changed = false;
    const out = text.split(/(?<=[。！？!?\n])/).flatMap(sentence => {
        const parts = sentence.split(/(?<=[，；])/), kept = parts.filter(part => !old(part));
        if (kept.length === parts.length && !(parts.length > 1 && old(sentence))) return [sentence];
        changed = true;
        if (!kept.length || kept.length === parts.length) return /\n$/.test(sentence) ? ["\n"] : [];
        const lead = /^[-・•*\d.、\s]*/.exec(parts[0])![0], bare = parts[0].slice(lead.length), headless = kept[0] !== parts[0] && user && bare.startsWith(user) && !/^(?:我|她|他)/.test(kept[0]) && !kept[0].includes(user);
        const end = /[。！？!?]?\n?$/.exec(sentence)![0];
        return [`${kept[0] !== parts[0] ? lead : ""}${headless ? user : ""}${kept.join("").replace(/[，；]$/, "")}${kept.at(-1) === parts.at(-1) ? "" : end}`];
    });
    return changed ? out.join("").trim() : text;
}

/** 只發生過一次的，不是「會的事」 */
const ONE_NIGHT = /昨[天晚]|今[天晚早]|剛[剛才]|那[天晚次]|這次|上次|上[週周]|\d{1,2}[\/月]\d{1,2}/;
const alikeEnough = (a: string, b: string) => Math.max(coverage(a, b), coverage(b, a)) >= CONFIRM_COVERAGE;

/**
 * 消化想出來的一句能不能收進常駐認知：跟整理時同一套檢查。sources 是它指到的那幾條記憶。
 * 沒有來源、跟來源相反、看不出在講同一件事、別塊已經有了、跟她自己加的相反，都不收。
 */
export function acceptsInsight(block: CognitionBlockId, text: string, sources: readonly MemoryEntry[], state: CognitionState, fixes: readonly Fix[], user: string, history: () => readonly MemoryEntry[]): boolean {
    if (!sources.length || oldSaying(text, fixes) || (block === "my_craft" && ONE_NIGHT.test(text))) return false;
    const people: People = { user, she: "她", calls: callsFor(sources[0].characterId) }, zone = zoneOf(sources[0].characterId), gates = withSaid(sources).map(entry => sourceOf(entry, zone));
    const verdict = judge(text, gates, people, { block, history: () => history().map(entry => sourceOf(entry, zone)) });
    if (verdict.kind === "wrong" || (verdict.kind === "unsure" && CONCRETE_BLOCKS.has(block))) return false;
    if (block === "user_now" && isStale(text, gates.map(source => source.day).sort().at(-1), zonedDateKey(new Date().toISOString(), zone))) return false;
    const items = Object.values(state).flat();
    return !items.some(item => (repeatedOf(text, item.text, people) === "" && !feelsMore(text, item.text, people)) || (item.manual && opposed(item.text, text, people) && alikeEnough(item.text, text)));
}

/** 原話只附最新這幾條：平常一次整理不到這麼多；一次補很多時，提示詞才不會變成好幾倍長 */
const NOTE_ENTRIES = 60;
const NOTE_LINES = 3, NOTE_CHARS = 40;
/** 接在一條記憶後面給模型看：哪一天、當時誰說了什麼 */
function sourceNote(entry: MemoryEntry, day: string, user: string, withWords: boolean): string {
    const said = !withWords ? "" : (Array.isArray(entry.metadata?.said) ? entry.metadata.said as Array<{ by: string; text: string }> : []).filter(line => line.by !== "other").slice(0, NOTE_LINES)
        .map(line => `${line.by === "user" ? user : "我"}說「${line.text.replace(/\s+/g, " ").slice(0, NOTE_CHARS)}」`).join("、");
    const parts = [day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 的事` : "", said ? `原話：${said}` : ""].filter(Boolean);
    return parts.length ? `（${parts.join("；")}）` : "";
}

// ── 這次沒存到的區塊：先記在旁邊，下次直接補寫 ──
// 每個角色一份：兩個分頁各補各的，不會互相蓋掉
const PENDING_KEY = "float_cognition_pending_v1_";
registerDynamicPrefix(PENDING_KEY);
type Pending = { block: string; base: string; items?: CognitionItem[]; profile?: ImpressionProfile; backed?: ProfileFieldId[]; dates?: Partial<Record<ProfileFieldId, string>> };
function readPending(characterId: string): Pending[] {
    try { const data: unknown = JSON.parse(kvGet(PENDING_KEY + characterId) || "[]"); return Array.isArray(data) ? data as Pending[] : []; } catch { return []; }
}
async function savePending(characterId: string, list: Pending[]): Promise<void> {
    if (list.length) await kvSetAsync(PENDING_KEY + characterId, JSON.stringify(list));
    else kvRemove(PENDING_KEY + characterId);
}
/** 補寫上次沒存到的常駐認知。她後來自己動過那一塊的照她的，不蓋過去 */
export async function flushPendingCognition(characterId: string): Promise<void> {
    if (readPending(characterId).length) await withCognitionLock(characterId, () => flushPending(characterId));
}
async function flushPending(characterId: string): Promise<void> {
    const list = readPending(characterId);
    if (!list.length || isCharacterGone(characterId)) return;
    const left: Pending[] = [];
    for (const one of list) try {
        const entry = (await loadMemoryEntriesByType(characterId, "cognition", { strict: true })).find(item => item.metadata?.block === one.block);
        if ((entry?.updatedAt ?? "") !== one.base) continue;
        if (one.profile) await saveProfile(characterId, one.profile, { backed: new Set(one.backed ?? []), dates: one.dates });
        else if (one.items && COGNITION_BLOCKS.some(block => block.id === one.block)) await saveCognitionBlock(characterId, one.block as CognitionBlockId, one.items);
    } catch { left.push(one); }
    try { await savePending(characterId, left); } catch { /* 下次再補一次，內容一樣 */ }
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
    /** 這批記憶本身（跟 newMemoriesText 一行一條、順序一樣）和這個角色全部的長期記憶：核對來源、日期、原話、糾正用 */
    materials?: { batch: readonly MemoryEntry[]; all: readonly MemoryEntry[] },
): Promise<{ success: boolean; error?: string }> {
    await flushPendingCognition(characterId);
    if (!newMemoriesText.trim()) return { success: false, error: "沒有新增的記憶" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "還沒設定記憶總結 API" };

    const fixes = correctionsOf(materials?.all ?? []);
    const state = await loadCognitionState(characterId);
    // 已經糾正過的舊說法不再拿給模型看，也不留
    for (const { id } of COGNITION_BLOCKS) state[id] = state[id].filter(item => isHers(item) || !oldSaying(item.text, fixes));
    const loaded = await loadProfile(characterId), manual = loaded.manual, profile = { ...loaded.profile };
    for (const { id } of PROFILE_FIELDS) if (profile[id] && !manual.includes(id) && oldSaying(profile[id]!, fixes)) delete profile[id];
    // 每條記憶一個代號（一條可能有好幾行）
    let total = 0;
    const starts = newMemoriesText.split("\n").filter(line => line.startsWith("- ")).length;
    const batch = materials && materials.batch.length === starts ? withSaid(materials.batch) : null;
    const zone = zoneOf(characterId), today = zonedDateKey(new Date().toISOString(), zone);
    const dayOf = (entry: MemoryEntry) => entry.metadata?.origin === "import" && !entry.metadata.timeSpan && !entry.metadata.eventAt ? "" : memoryEventDateKey(entry, zone);
    const lines = newMemoriesText.split("\n");
    // 每條後面附哪一天、當時的原話，模型才不會把誰說的寫反
    const numbered = lines.map((line, i) => {
        const text = line.startsWith("- ") ? `- [N${++total}] ${line.slice(2)}` : line;
        return batch && (i === lines.length - 1 || lines[i + 1].startsWith("- ")) && total > 0 ? `${text}${sourceNote(batch[total - 1], dayOf(batch[total - 1]), memoryUserName(characterId), batch.length - total < NOTE_ENTRIES)}` : text;
    }).join("\n");
    const prompt = DEFAULT_COGNITION_PROMPT
        .replace(/\{\{char\}\}/gi, () => characterName)
        .replace(/\{\{blocks\}\}/gi, () => `${describeBlocks(state)}\n${describeProfile(profile, manual)}`)
        .replace(/\{\{events\}\}/gi, () => numbered)
        + memoryPeopleSection(characterName, memoryUserName(characterId), "cognition")
        + COGNITION_SOURCE_RULE.replace(/\{\{char\}\}/g, () => characterName).replace("{{today}}", todayText(today))
        + peopleBrief(characterId, characterName)
        + MEMORY_WRITING_RULES
        + coreRetractedSection(retracted.befores, "清單和側寫");

    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: withPlainTaiwan(prompt) }],
        { temperature: 0.2, label: `常駐認知·${characterName}` },
    );
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    const written = result.content;
    if (!written) return { success: false, error: result.error || "常駐認知整理失敗" };
    if (result.wasTruncated) return { success: false, error: "常駐認知整理結果疑似被截斷，已保留原清單" };

    if (await outdated?.()) return { success: false, error: "記憶剛被改過，已保留原清單，下次再整理" };

    const parsed = parseCognitionBlocks(written, COGNITION_BLOCKS.map(block => block.id)) ?? (parseImpressionProfile(written) ? {} as NonNullable<ReturnType<typeof parseCognitionBlocks>> : null);
    if (parsed) for (const id of Object.keys(parsed)) parsed[id] = parsed[id]!.map(stripMark).filter(Boolean);
    if (!parsed) return { success: false, error: "常駐認知整理結果無法解析，已保留原清單" };

    // 從讀最新的到寫完排隊做：消化、補寫也會動同一塊
    return withCognitionLock(characterId, async () => {
    const now = new Date().toISOString();
    // 等模型的時候可能手動加了、改了或刪了條目：照最新的清單合併
    const latest = await loadCognitionState(characterId);
    // 以前沒記日期的近況：來源還在就補上是哪一天的事（最早那條）；找不到的空著，不猜
    const known = new Map((materials?.all ?? []).map(entry => [entry.id, entry]));
    latest.user_now = latest.user_now.map(item => { const at = item.at || item.manual ? "" : (item.from ?? []).flatMap(id => { const entry = known.get(id); return entry ? dayOf(entry) : []; }).filter(Boolean).sort()[0]; return at ? { ...item, at } : item; });
    // 糾正過的舊說法、過了的近況：先留底再拿掉
    const outgoing: Array<{ block: CognitionBlockId; item: CognitionItem; why: "wrong" | "past" | "done" }> = [];
    for (const { id } of COGNITION_BLOCKS) latest[id] = latest[id].filter(item => {
        const why = isHers(item) ? undefined : oldSaying(item.text, fixes) ? "wrong" as const : id === "user_now" && isStale(item.text, latestDay(item.at, item.since, zone), today) ? "past" as const : undefined;
        if (why) outgoing.push({ block: id, item, why });
        return !why;
    });
    // 她取消了、已經做完的：這批新記憶寫明了，模型照抄著沒拿掉的也拿掉
    const names = [memoryUserName(characterId), characterName, ...loadCharacters().map(item => item.name)].filter(Boolean);
    const over = (block: CognitionBlockId, item: CognitionItem) => !isHers(item) && batch?.some(entry => {
        const line = currentContent(entry), day = dayOf(entry), known = item.since ?? "";
        if (entry.createdAt <= known || item.from?.includes(entry.id) || !["user", "self", undefined].includes(howKnownOf(entry) ?? undefined)) return false;
        return closing(item.text, writtenDay(item, zone) ?? day, { text: line, day, names, marked: false })?.rest === ""
            || (block === "promises" && (doneThatDay(item.text, line, { user: memoryUserName(characterId), she: "她" }) || calledOff(item.text, line, names)));
    });
    for (const id of ["user_now", "promises"] as const) latest[id] = latest[id].filter(item => {
        const why = isOver(id, item, zone, today) ? "past" as const : over(id, item) ? "done" as const : undefined;
        if (why) outgoing.push({ block: id, item, why });
        return !why;
    });
    const ended = (block: CognitionBlockId, text: string) => outgoing.some(one => one.block === block && normalizeForDedup(one.item.text) === normalizeForDedup(text));
    const newLines = newMemoriesText.split("\n").map(line => line.replace(/^-\s*/, "").trim()).filter(Boolean);
    const evidence = `${newMemoriesText}\n${reconfirmedText}`.split("\n").map(line => line.replace(/^-\s*/, "").trim()).filter(Boolean);
    const reconfirmed = reconfirmedText.split("\n").map(line => line.replace(/^-\s*/, "").trim()).filter(Boolean);
    const cited = parseCognitionSources(written, stripMark);
    const user = memoryUserName(characterId);
    const people: People = { user, she: "她", calls: callsFor(characterId) };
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
    // ── 存之前的共用檢查（memory-gate）：誰對誰做、是不是她的喜好、有沒有約成、是不是真的發生過 ──
    const gates: GateSource[] = batch ? batch.map(entry => sourceOf(entry, zone)) : sources.map((text, i) => ({ id: `N${i + 1}`, text, said: [], day: "" }));
    const past = (() => { let list: GateSource[] | undefined; return () => list ??= (materials?.all ?? []).map(entry => sourceOf(entry, zone)); })();
    /** 這句指到的記憶；整份都沒標來源的，用字詞最像的那幾條 */
    const citedOf = (text: string): GateSource[] => {
        const codes = cited?.get(normalizeForDedup(text));
        if (codes) return gates.filter((_, i) => codes.includes(`N${i + 1}`));
        if (cited) return [];
        return gates.map(source => ({ source, score: coverage(text, source.text) })).filter(item => item.score >= FALLBACK_COVERAGE).sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.source);
    };
    const verdicts = new Map<string, Verdict>();
    const verdictOf = (text: string, block: string): Verdict => {
        const key = `${block}|${text}`;
        if (!verdicts.has(key)) verdicts.set(key, oldSaying(text, fixes) ? { kind: "wrong", reason: "後來糾正過" } : judge(text, citedOf(text), people, { block, history: past }));
        return verdicts.get(key)!;
    };
    const originOf = (text: string): Pick<CognitionItem, "from" | "at"> => {
        if (!batch) return {};
        const own = citedOf(text), at = own.map(source => source.day).filter(Boolean).sort().at(-1);
        return { ...mergeFrom(own.map(source => source.id)), ...(at ? { at } : {}) };
    };
    const told = batch?.map(entry => ({ id: entry.id, text: currentContent(entry) }));
    /** 格式不對的條目（空物件、沒有字）：不能當成她要清空 */
    const rawBlocks = extractJson(written, "{") as Record<string, unknown> | null;
    const malformed = (block: CognitionBlockId) => {
        const raw = rawBlocks?.[block];
        return Array.isArray(raw) ? raw.length - (parsed[block]?.length ?? 0) : 0;
    };
    const { befores, support } = retracted;
    const blockEntries = await loadMemoryEntriesByType(characterId, "cognition", { strict: true });
    const records: ReviseRecord[] = [];
    for (const { block, item, why } of outgoing) {
        const source = blockEntries.find(entry => entry.metadata?.block === block);
        if (source) records.push(buildCognitionRecord(source, block, item, why, null, now, records.length));
    }
    const writes: Array<{ block: CognitionBlockId; items: CognitionItem[] }> = [];
    // 收回的內容：模型沒拿掉的在這裡拿掉；她手動寫的不動
    const scrub = (items: CognitionItem[]) => befores.length === 0 ? items : items.flatMap(item => {
        if (isHers(item)) return [item];
        const left = scrubRetracted(item.text, befores, support);
        return left.removed.length === 0 ? [item] : left.text ? [{ ...item, text: left.text }] : [];
    });
    for (const block of COGNITION_BLOCKS) {
        const source = blockEntries.find(entry => entry.metadata?.block === block.id);
        // 以前模型把（手動）抄進句子裡存成的另一條：跟她那條一字不差的拿掉，先留底
        const doubled = source ? latest[block.id].filter(item => !isHers(item) && !item.kept && stripMark(item.text) !== item.text
            && latest[block.id].some(own => isHers(own) && own.text === stripMark(item.text))) : [];
        for (const item of doubled) records.push(buildCognitionRecord(source!, block.id, item, "doubled", null, now, records.length));
        if (doubled.length) latest[block.id] = latest[block.id].filter(item => !doubled.includes(item));
        if (source) for (const item of latest[block.id]) {
            const removed = isHers(item) ? [] : scrubRetracted(item.text, befores, support).removed;
            if (removed.length) records.push(buildScrubRecord(source, removed.join("，"), { kind: "cognition", block: block.id, ...(item.since ? { since: item.since } : {}), ...(item.seen ? { seen: item.seen } : {}) }, befores, now, records.length));
        }
        let rewritten = parsed[block.id]?.filter(text => !ended(block.id, text));
        if (rewritten && malformed(block.id) > 0) {
            // 讀不出來的那幾條不知道是哪條：讀得出來的照用，原本的都留著
            const readable = rewritten;
            rewritten = readable.length === 0 ? undefined
                : [...readable, ...latest[block.id].filter(item => !isHers(item) && !readable.some(text => alike(item.text, text))).map(item => item.text)];
        }
        // 模型沒給這一塊：維持原樣，不當成清空
        if (!rewritten) {
            const items = scrub(latest[block.id]);
            if (doubled.length || outgoing.some(one => one.block === block.id) || items !== latest[block.id] && items.map(item => item.text).join("\n") !== latest[block.id].map(item => item.text).join("\n")) writes.push({ block: block.id, items });
            continue;
        }
        const keyOf = (item: CognitionItem) => normalizeForDedup(item.text);
        // 她改過的：沒有根據不能動，也不能變回錯的那句；有新的記憶才更新
        // 她按＋加的：只有她自己後來說了相反的才換，猜的、別人說的都不行
        const yielded = latest[block.id].filter(item => item.manual).flatMap(item => {
            const text = rewritten!.find(line => opposed(item.text, line, people) && alikeEnough(item.text, line) && batch?.some(entry => howKnownOf(entry) === "user" && citedOf(line).some(source => source.id === entry.id)
                && (!item.since || entry.createdAt > item.since) && opposed(item.text, currentContent(entry), people) && judge(line, [sourceOf(entry, zone)], people, { block: block.id }).kind === "ok"));
            return text ? [{ item, text }] : [];
        });
        for (const { item, text } of yielded) {
            latest[block.id] = latest[block.id].filter(one => one !== item);
            if (source) records.push(buildCognitionRecord(source, block.id, item, "updated", text, now, records.length));
        }
        rewritten = rewritten.filter(line => !latest[block.id].some(item => item.manual && opposed(item.text, line, people) && alikeEnough(item.text, line)));
        const edits = latest[block.id].filter(item => item.edited);
        const shown = new Set(state[block.id].map(item => item.text));
        const { replace, others } = edits.length ? settleEdits(block.id, edits, edits.filter(item => shown.has(item.text)), rewritten, { grounded: (text, fits) => grounded(text, fits) && verdictOf(text, block.id).kind !== "wrong", evidence: newLines, people }) : { replace: new Map<CognitionItem, string | null>(), others: rewritten };
        const plain = latest[block.id].filter(item => !item.edited);
        // 關於使用者、又指不出根據的新句子不收；它要取代的舊句子留著
        const passes = (text: string) => verdictOf(text, block.id).kind !== "wrong";
        const accepted = !USER_BLOCKS.has(block.id) ? keepSelf(others, plain, text => grounded(text) && passes(text) && !(block.id === "my_craft" && ONE_NIGHT.test(text)), people) : Array.from(new Set(others.flatMap(text => {
            // 照抄原本那句：不用再比
            if (plain.some(item => keyOf(item) === normalizeForDedup(text))) return [text];
            const verdict = verdictOf(text, block.id);
            const reversed = plain.filter(item => alike(item.text, text) && opposed(item.text, text, people));
            // 只是換幾個字：沒標來源的看不出改得對不對，留原本那句
            const nearby = plain.find(item => alike(item.text, text) && !reversed.includes(item));
            if (nearby && verdict.kind !== "wrong") return [verdict.kind === "unsure" || cited && !cited.has(normalizeForDedup(text)) && repeatedOf(text, nearby.text, people) !== "" ? nearby.text : text];
            // 長期印象是他自己慢慢看出來的，本來就不會跟原話一樣：指得出來源、沒有反過來就收
            if (grounded(text) && (verdict.kind === "ok" || (verdict.kind === "unsure" && block.id === "impression" && !reversed.length))) return [text];
            const old = plain.filter(item => !item.manual).map(item => ({ text: item.text, score: Math.max(coverage(item.text, text), coverage(text, item.text)) })).sort((a, b) => b.score - a.score)[0];
            if (old && old.score >= FALLBACK_COVERAGE) return [old.text];
            // 寫反了、寫過頭的近況，和看不出對不對的：照抄來源那句
            const from = citedOf(text), source = verdict.kind === "unsure" ? verdict.source ?? from[0] : verdict.source;
            if (!source || !from.includes(source) || (verdict.kind === "wrong" && block.id !== "user_now")) return [];
            if (source.fiction || source.saidAs === "joke" || (source.known && source.known !== "user" && source.known !== "self") || source.text.length > ITEM_MAX_CHARS || isStale(source.text, source.day, today) || oldSaying(source.text, fixes) || (verdict.kind === "unsure" && !touches(text, source.text, people))) return [];
            return block.id === "user_now" || judge(source.text, [source], people, { block: block.id }).kind === "ok" ? [source.text] : [];
        })));
        // 只籠統說過敏好了，寫明是哪一種的照留
        for (const item of plain) if (!item.manual && !accepted.includes(item.text) && newLines.some(line => vagueCure(line, item.text, [user, "使用者", "對方", "她"])) && !newLines.some(line => mentionsCured(line, item.text, [user, "使用者", "對方", "她"]))) accepted.push(item.text);
        const seenBefore = new Set(state[block.id].map(keyOf));
        const stillThere = new Set(latest[block.id].map(keyOf));
        const removedMeanwhile = new Set([...seenBefore].filter(key => !stillThere.has(key)));
        const addedMeanwhile = latest[block.id].filter(item => !isHers(item) && !seenBefore.has(keyOf(item))).map(item => item.text);
        const next = mergeCognitionBlock(
            latest[block.id],
            [...addedMeanwhile, ...accepted.filter(text => !removedMeanwhile.has(normalizeForDedup(text)))],
            block.limit,
            { now, today: [...(batch ?? [])].map(dayOf).filter(Boolean).sort().at(-1) ?? today, evidence: told ? reconfirmed : evidence, replace, told, origin: text => { const direct = gates.find(source => source.text === text); return direct && batch ? { from: [direct.id], ...(direct.day ? { at: direct.day } : {}) } : originOf(text); } },
        ).filter(item => !isOver(block.id, item, zone, today)).filter(item => block.id !== "user_now" || isHers(item) || !isStale(item.text, latestDay(item.at, item.since, zone), today));
        // 她改過的被更新、拿掉、換掉：都先留底
        if (source) for (const item of edits) {
            if (next.some(kept => kept.edited && kept.text === item.text)) continue;
            const updated = replace.get(item);
            records.push(buildCognitionRecord(source, block.id, item, updated ? "updated" : updated === null ? "done" : "crowded", updated ? clipItem(updated) : null, now, records.length));
        }
        writes.push({ block: block.id, items: scrub(next) });
    }
    let nextProfile = parseImpressionProfile(written);
    const blank = blankProfileFields(written);
    // 側寫同樣：改了意思又指不出根據的那欄，照舊
    if (nextProfile) for (const { id } of PROFILE_FIELDS) {
        const text = nextProfile[id];
        // 這次沒給的欄照原本的；明確留空才清
        if (!text) { if (profile[id] && !blank.has(id)) nextProfile[id] = profile[id]; continue; }
        const old = profile[id] ?? "";
        if (normalizeForDedup(text) === normalizeForDedup(old) || (alike(text, old) && !opposed(old, text, people)) || (cited && grounded(text) && verdictOf(text, id).kind !== "wrong")) continue;
        if (profile[id]) nextProfile[id] = profile[id]; else delete nextProfile[id];
    }
    const profileEntry = blockEntries.find(entry => entry.metadata?.block === PROFILE_BLOCK);
    // 她改過的欄：她改了之後才記下的新根據、又不是她改掉的那句，才更新
    const owned = readProfileOwned(profileEntry), backed = new Set<ProfileFieldId>(), dates: Partial<Record<ProfileFieldId, string>> = {};
    if (nextProfile) for (const { id } of PROFILE_FIELDS) {
        const text = nextProfile[id];
        if (!text || text === profile[id]) continue;
        const origin = originOf(text);
        if (origin.at) dates[id] = origin.at;
        const fresh = batch?.some(entry => origin.from?.includes(entry.id) && (!owned.editedAt[id] || entry.createdAt > owned.editedAt[id]!));
        if (owned.manual.includes(id) && fresh && verdictOf(text, id).kind === "ok" && !revertsEdit(text, { text: profile[id] ?? "", was: owned.was[id] }, false, people)) backed.add(id);
        if (id === "changes" && isStale(text, origin.at, today) && !owned.manual.includes(id)) delete nextProfile[id];
    }
    if (befores.length) {
        const clean: ImpressionProfile = {};
        let touched = false;
        const own = readProfileOwned(profileEntry).manual;
        for (const field of PROFILE_FIELDS) {
            if (own.includes(field.id) && !backed.has(field.id)) { if (profile[field.id]) clean[field.id] = profile[field.id]; continue; }
            const old = scrubRetracted(profile[field.id] ?? "", befores, support).removed;
            if (old.length && profileEntry) records.push(buildScrubRecord(profileEntry, old.join("，"), { kind: "profile", field: field.id }, befores, now, records.length));
            const left = scrubRetracted((nextProfile ?? profile)[field.id] ?? "", befores, support);
            if (left.removed.length) touched = true;
            if (left.text) clean[field.id] = left.text;
        }
        if (nextProfile || touched) nextProfile = clean;
    }
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    // 整份一起看，同一件事只留一條，已經存著的也看
    const tidy = dropRepeats(COGNITION_BLOCKS.map(({ id }) => writes.find(write => write.block === id) ?? { block: id, items: latest[id] }), now, people, (block, item, left) => {
        const source = blockEntries.find(entry => entry.metadata?.block === block);
        if (source) records.push(buildCognitionRecord(source, block, item, "doubled", left, now, records.length));
    });
    for (const one of tidy) {
        const write = writes.find(item => item.block === one.block);
        if (write) write.items = one.items;
        else if (one.items.length !== latest[one.block].length || one.items.some((item, i) => item.text !== latest[one.block][i].text)) writes.push(one);
    }
    // 先留底再動
    await saveReviseRecords(characterId, records);
    // 沒存到的那幾塊記下來，下次直接補寫，不用再打一次 API；記也記不下才算整份失敗
    const pending: Pending[] = [];
    for (const { block, items } of writes) try { await saveCognitionBlock(characterId, block, items); } catch (error) {
        console.warn("[Cognition] block kept for retry:", block, error);
        pending.push({ block, items, base: blockEntries.find(entry => entry.metadata?.block === block)?.updatedAt ?? "" });
    }
    if (nextProfile) try { await saveProfile(characterId, nextProfile, { backed, dates }); } catch (error) {
        console.warn("[Cognition] profile kept for retry:", error);
        pending.push({ block: PROFILE_BLOCK, profile: nextProfile, backed: [...backed], dates, base: profileEntry?.updatedAt ?? "" });
    }
    if (pending.length) try { await savePending(characterId, pending); } catch { return { success: false, error: "常駐認知沒有存好，下次再整理" }; }
    return { success: true };
    });
}
