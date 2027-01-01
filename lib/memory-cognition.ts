// lib/memory-cognition.ts
// 常駐認知層：每個角色幾塊有上限的清單（近況、喜好、約定、關係），隨核心記憶一起注入。
// 每次整理全量重寫並淘汰舊條目。使用者自己加的（手動）、改正過的（改過）原樣保留，後來有變化就另寫一條。
// 約定不另外寫：照長期記憶裡還沒做完、沒取消的那幾條現算，只有一份。
// 每塊存成記憶資料庫裡一筆 type: "cognition" 的記錄，跟著記憶一起備份與還原。

import { withPlainTaiwan } from "./tone-rule";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { daysPassed, isClosed } from "./memory-closure";
import { futureDaysIn } from "./date-anchors";
import { clipText } from "./clip-text";
import { todayText } from "./memory-today";
import { agoNote, daysSince, isStale } from "./memory-days";
import { contentWithNotes, currentContent, howKnownOf } from "./memory-how-known";
import { safetyNow } from "./memory-safety";
import { holders, isOpenPlan, mayBePrivate, isPromise, stateNote, stateOf, type MemoryState, type StateName } from "./memory-state";
import { needsQuote, quoteNotes } from "./memory-said";
import { isSafety } from "./memory-proof";
import { isNearDuplicateText } from "./memory-text-dedupe";
import { saysDifferentThing } from "./memory-same-thing";
import { isUserMemory } from "./memory-patch";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { zonedDateKey } from "./memory-time-anchor";
import { memoryEventDateKey } from "./memory-event-time";
import { kvGet, kvRemove, kvSetAsync, registerDynamicPrefix } from "./kv-db";
import { safetyItems } from "./core-safety";
import { withCognitionLock } from "./memory-busy";
import { memoryPeopleSection, memoryUserName } from "./memory-people";
import type { CognitionBlockId, MemoryEntry, SentPart } from "./memory-types";
import { COGNITION_BLOCKS, DEFAULT_COGNITION_PROMPT, joinParts } from "./memory-types";
import { getLastCoreSummarizedTimestamp, loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import { resolveAuxiliaryApiConfig, resolveUserIdentity } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { extractJson, normalizeForDedup, parseCognitionBlocks, parseCognitionSources } from "./memory-scoring";
import { buildCognitionRecord, buildScrubRecord, coreRetractedSection, saveReviseRecords, scrubRetracted, type ReviseRecord } from "./memory-revise";

export type CognitionItem = {
    text: string;
    /** 她按＋自己加的：整理時一個字都不動 */
    manual?: boolean;
    /** 她改正過的：整理時一樣不動 */
    edited?: boolean;
    /** 改之前錯的說法（最多三句），不能再變回去；以前改的沒有記 */
    was?: string[];
    editedAt?: string;
    /** 她復原回來的：不再當成重複拿掉，也不算過期 */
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
    /** 她加的約定後來怎樣了：字不動，做完、取消了就不再列 */
    state?: MemoryState;
    /** 從兩個人私下的事寫出來的：來源之後被併掉、刪掉也照樣算 */
    private?: true;
    /** 照長期記憶現算出來的約定，不存 */
    derived?: true;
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
    if (item.text === text) return item;
    // 字改過：改之前記的「做完、取消」說的是舊的那句
    if (item.manual) { const { state: _state, ...rest } = item; return { ...rest, text }; }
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
            ...(item.state && typeof item.state === "object" ? { state: item.state as MemoryState } : {}),
            ...(item.private === true ? { private: true as const } : {}),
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

/** shown：畫面看的那份，約定照現在的長期記憶算；不給就是存著的那份 */
export async function loadCognitionState(characterId: string, { shown = false }: { shown?: boolean } = {}): Promise<CognitionState> {
    const entries = await loadMemoryEntriesByType(characterId, "cognition", { strict: true }), state = readCognitionState(entries);
    return shown ? { ...state, promises: promisesNow(entries, await loadMemoryEntriesByType(characterId, "long_term", { strict: true })) } : state;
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

const PROMISE_LIMIT = COGNITION_BLOCKS.find(block => block.id === "promises")!.limit;
/** 沒有寫日期、也找不到是哪條記憶的舊約定：超過這麼多天不再列 */
const OLD_PROMISE_DAYS = 30;
/** 她從清單上拿掉的那幾條約定（長期記憶的編號） */
const hiddenIn = (entry: MemoryEntry | undefined): string[] => Array.isArray(entry?.metadata?.hidden) ? (entry!.metadata!.hidden as unknown[]).filter((id): id is string => typeof id === "string") : [];

/** 現在還有哪些約定：她自己寫的照原文在前，其他從長期記憶算；做完、取消、日子過了的都不列 */
export function promisesNow(cognition: readonly MemoryEntry[], given: readonly MemoryEntry[] | undefined, now = new Date(), /** 已經在便利貼上的，不再列一次 */ elsewhere: ReadonlySet<string> = new Set()): CognitionItem[] {
    const memories = given ?? [], block = cognition.find(entry => entry.metadata?.block === "promises"), zone = zoneOf(block?.characterId ?? memories[0]?.characterId), today = zonedDateKey(now.toISOString(), zone);
    const known = holders(memories), hidden = new Set(hiddenIn(block));
    const ended = (item: CognitionItem) => (item.state && item.state.is !== "open" && !item.state.partly && (!item.state.by || !given || known.has(item.state.by))) || (Boolean(item.from?.length) && item.from!.every(id => { const source = known.get(id); return source && (isClosed(source) || stateOf(source) === "done" || stateOf(source) === "cancelled"); }));
    const stored = itemsOf(block).filter(item => !ended(item)), own = stored.filter(isHers);
    const plans = memories.filter(entry => isPromise(entry) && isOpenPlan(entry, now.getTime()) && !isClosed(entry) && !["joke", "guess", "story"].includes(howKnownOf(entry) ?? "")
        && !hidden.has(entry.id) && !elsewhere.has(entry.id) && !own.some(item => item.from?.includes(entry.id)))
        .map(entry => { const text = currentContent(entry), at = memoryEventDateKey(entry, zone); return { entry, text, at, next: futureDaysIn(text, at).map(one => one.day).filter(day => day >= today).sort()[0] ?? "9999" }; })
        .filter(({ text, at }) => !daysPassed(text, at, today))
        // 快到的先；沒寫日期的看重要度，再看誰比較新
        .sort((a, b) => a.next.localeCompare(b.next) || b.entry.importance - a.entry.importance || b.at.localeCompare(a.at) || a.entry.id.localeCompare(b.entry.id));
    const derived = plans.map(({ entry, text, at }): CognitionItem => ({ text: isUserMemory(entry) ? text : clipItem(text), since: entry.createdAt, at, from: [entry.id], derived: true }));
    // 以前整理時寫下的：長期記憶裡已經有的不重複列
    const legacy = stored.filter(item => !isHers(item) && !isOver("promises", item, zone, today) && !item.from?.some(id => elsewhere.has(id) || hidden.has(id) || plans.some(plan => plan.entry.id === id))
        && (item.from?.length || daysSince(writtenDay(item, zone) ?? today, today) <= OLD_PROMISE_DAYS) && ![...own, ...derived].some(other => sameLine(other.text, item.text)));
    return [...own, ...[...derived, ...legacy].slice(0, Math.max(0, PROMISE_LIMIT - own.length))];
}

const PROMISE_ENTRY = "her_promise:";
/** 她自己加的約定，整理時當成一條她寫的記憶列出來 */
export const promiseEntry = (characterId: string, item: CognitionItem): MemoryEntry => {
    const at = item.editedAt ?? item.since ?? new Date(0).toISOString();
    return { id: `${PROMISE_ENTRY}${item.text}`, characterId, sourceApp: "chat", type: "long_term", category: "promise", content: item.text, importance: 0.9, createdAt: at, updatedAt: at, metadata: { origin: "manual", editedByUser: true } };
};
export const isPromiseEntry = (entry: Pick<MemoryEntry, "id">): boolean => entry.id.startsWith(PROMISE_ENTRY);
/** 記下她加的那幾條約定現在怎樣了：字、順序都不動 */
export async function markPromises(characterId: string, marks: ReadonlyMap<string, MemoryState>): Promise<void> {
    await withCognitionLock(characterId, async () => {
        const items = (await loadCognitionState(characterId)).promises;
        await saveCognitionBlock(characterId, "promises", items.map(item => isHers(item) && marks.has(item.text) ? { ...item, state: marks.get(item.text) } : item));
    });
}

/** 附在常駐認知裡的原話，全部加起來最多幾個字 */
const QUOTE_TOTAL = 800;
/** 更正、取消之後核心和清單還沒重寫的這段時間，先附上現在的說法；最多幾條 */
const RECENT_FIXES = 6;

/** 注入用：每塊一筆，內容是「【區塊名】條目；條目」。空的區塊略過。近況寫明幾天前，只發生一次的事過了 7 天就不再當近況送。 */
export function cognitionEntriesForPrompt(entries: MemoryEntry[], now = new Date(), /** 這個角色全部的長期記憶：約定、原話、後來改了什麼都從這裡看 */ given?: readonly MemoryEntry[], /** 已經在便利貼上的 */ elsewhere: ReadonlySet<string> = new Set()): MemoryEntry[] {
    const memories = given ?? [], characterId = entries[0]?.characterId ?? memories[0]?.characterId;
    if (!characterId) return [];
    const state = readCognitionState(entries), zone = zoneOf(characterId), today = zonedDateKey(now.toISOString(), zone);
    const known = new Map(memories.map(entry => [entry.id, entry])), wrongNow = correctedTexts(memories);
    for (const { id } of COGNITION_BLOCKS) if (id !== "promises") state[id] = state[id].filter(item => !outdatedItem(item, known) && (isHers(item) || !wrongNow.has(normalizeForDedup(item.text))));
    state.promises = promisesNow(entries, given, now, elsewhere);
    state.user_now = state.user_now.filter(item => !isOver("user_now", item, zone, today));
    state.user_now = state.user_now.filter(item => item.manual || !isStale(item.text, latestDay(item.at, item.editedAt ?? item.since, zone), today)).map(item => item.manual ? item : { ...item, text: `${item.text}${agoNote(item.text, item.at, today)}` });
    // 以前存了比較多條的：先送她寫的，再送最近的那幾條；存著的不動
    const nowLimit = COGNITION_BLOCKS.find(block => block.id === "user_now")!.limit, room = Math.max(0, nowLimit - state.user_now.filter(isHers).length);
    const recent = new Set(state.user_now.filter(item => !isHers(item) && !safetyItems(item.text, []).length).map((item, i) => ({ item, i, day: [item.last, writtenDay(item, zone)].filter(Boolean).sort().at(-1) ?? "" })).sort((a, b) => b.day.localeCompare(a.day) || a.i - b.i).slice(0, room).map(one => one.item));
    state.user_now = state.user_now.filter(item => isHers(item) || recent.has(item) || safetyItems(item.text, []).length > 0);
    const fixes = recentFixes(characterId, memories, entries.map(entry => entry.updatedAt).sort()[0] ?? ""), safe = safetyNow(memories);
    // 過敏、不要提的、約定、剛更正的：附當時的原話，記反了他自己看得出來
    const quoted = COGNITION_BLOCKS.flatMap(({ id }) => state[id]).filter(item => !isHers(item) && (item.derived || isSafety(item.text))).flatMap(item => item.from ?? []);
    const notes = quoteNotes([...new Set([...safe.map(entry => entry.id), ...fixes.map(entry => entry.id), ...quoted])].flatMap(id => known.get(id) ?? []).filter(entry => needsQuote(entry, now.getTime())), { user: memoryUserName(characterId), me: loadCharacters().find(character => character.id === characterId)?.name ?? "" }, QUOTE_TOTAL);
    /** 從記憶現算的約定，裡面有一部分已經變了的：寫明變的是什麼 */
    const changed = (item: CognitionItem) => { const source = item.derived ? known.get(item.from?.[0] ?? "") : undefined, by = (source?.metadata?.state as MemoryState | undefined)?.by, said = by ? known.get(by) : undefined; return source ? stateNote(source, said ? currentContent(said) : "") : ""; };
    const withQuote = (item: CognitionItem) => `${item.text}${changed(item)}${isHers(item) ? "" : (item.from ?? []).map(id => notes.get(id) ?? "").find(Boolean) ?? ""}`;
    const result: MemoryEntry[] = [];
    /** 從私下那幾條寫出來的：有別人在的場合要拿掉（見 memory-private-scale） */
    const held = holders(memories), isPrivate = (id: string) => mayBePrivate([id], held);
    /** 說它變了的那一條是私下的：後面接的「後來怎樣」也是 */
    const laterPrivate = (entry: MemoryEntry) => Boolean((entry.metadata?.state as MemoryState | undefined)?.by) && isPrivate((entry.metadata!.state as MemoryState).by!);
    const laterOf = (list: readonly MemoryEntry[]) => list.flatMap(entry => { const by = laterPrivate(entry) ? held.get((entry.metadata!.state as MemoryState).by!) : undefined; return by ? [currentContent(by)] : []; });
    /** 一條一條拼起來，每條從不是私下的事寫出來的跟著記著（見 SentPart） */
    const built = (entry: MemoryEntry, head: string, list: SentPart[], later: string[] = []): MemoryEntry => ({ ...entry, content: joinParts({ head, list }), metadata: { ...entry.metadata, parts: { head, list }, ...(later.length ? { privateLater: later } : {}) } });
    const asPart = (text: string, hidden: boolean, pre = ""): SentPart => ({ ...(pre ? { pre } : {}), text, ...(hidden ? { private: true } : {}) });
    const oneLine = (entry: MemoryEntry) => contentWithNotes(entry, known).replace(/\s*\n\s*/g, " ");
    if (safe.length) result.push(built(bareBlock(characterId, SAFETY_BLOCK, memories), `${SAFETY_TITLE}（過敏、身體狀況、不要提的；同一件事寫得不一樣時，照日期比較新的；附了原話的以原話為準）`,
        safe.map(entry => asPart(`${oneLine(entry)}${notes.get(entry.id) ?? ""}`, isPrivate(entry.id), `${memoryEventDateKey(entry, zone).slice(5).replace("-", "/")} `)), laterOf(safe)));
    for (const block of COGNITION_BLOCKS) {
        const items = state[block.id];
        if (items.length === 0) continue;
        const source = entries.find(entry => entry.metadata?.block === block.id) ?? bareBlock(characterId, block.id, memories);
        result.push(built(source, `【${block.label}】`, items.map(item => asPart(withQuote(item), item.private === true || mayBePrivate(item.from, held))), laterOf(items.flatMap(item => item.derived ? known.get(item.from?.[0] ?? "") ?? [] : []))));
    }
    const profileEntry = entries.find(entry => entry.type === "cognition" && entry.metadata?.block === PROFILE_BLOCK);
    const profile = readProfile(profileEntry), changedAt = (profileEntry?.metadata?.profileAt as { changes?: string } | undefined)?.changes;
    // 她改過的也一樣會過期（只是不送，存著的不動）
    if (profile.changes && isStale(profile.changes, latestDay(changedAt, readProfileOwned(profileEntry).editedAt.changes ?? profileEntry?.updatedAt, zone), today)) delete profile.changes;
    const profileLines = profileParts(profile, state.impression.map(item => item.text), readProfileOwned(profileEntry).manual, profile.changes ? agoNote(profile.changes, changedAt, today) : ""), profileFrom = profileSources(profileEntry);
    if (profileEntry && profileLines.length) result.push(built(profileEntry, PROFILE_HEAD, profileLines.map(({ id, pre, text }) => asPart(text, privateFieldsOf(profileEntry).includes(id) || mayBePrivate(profileFrom[id], held), pre))));
    if (fixes.length) result.push(built(bareBlock(characterId, FIXES_BLOCK, memories), "【最近更正、取消的（跟其他地方寫的不同時，以這裡為準）】", fixes.map(entry => asPart(`${clipItem(contentWithNotes(entry, known))}${notes.get(entry.id) ?? ""}`, isPrivate(entry.id) || laterPrivate(entry)))));
    return result;
}

export const SAFETY_TITLE = "【一定要記得】";
export const FIXES_BLOCK = "fixes", SAFETY_BLOCK = "safety";
const bareBlock = (characterId: string, block: string, memories: readonly MemoryEntry[]): MemoryEntry => {
    const at = memories.reduce((max, entry) => entry.updatedAt > max ? entry.updatedAt : max, "") || new Date(0).toISOString();
    return { id: block === FIXES_BLOCK || block === SAFETY_BLOCK ? `mem_cog_${characterId}_${block}` : cognitionEntryId(characterId, block as CognitionBlockId), characterId, sourceApp: "chat", type: "cognition", content: "", importance: 0.9, createdAt: at, updatedAt: at, metadata: { block, items: [] } };
};

/** 這條記憶是什麼時候換成新說法、做完或取消的；沒有就是空的 */
const revisedAt = (entry: MemoryEntry): string => {
    const meta = entry.metadata ?? {}, last = Array.isArray(meta.corrections) ? (meta.corrections as Array<{ at?: unknown }>).at(-1)?.at : undefined, state = (meta.state as Partial<MemoryState> | undefined);
    return [typeof last === "string" ? last : "", state?.is && state.is !== "open" && (state.by || state.is !== "done") && typeof state.at === "string" ? state.at : ""].sort().at(-1)!;
};
/** 核心和清單寫完之後才更正、取消的：那幾份還照舊的寫，重寫之前先附上新的說法 */
function recentFixes(characterId: string, memories: readonly MemoryEntry[], storedAt: string): MemoryEntry[] {
    // 沒記到什麼時候重寫的（匯入的、以前存的）：照核心和清單存著的時間
    const writtenAt = getLastCoreSummarizedTimestamp(characterId) || storedAt;
    if (!writtenAt) return [];
    const by = new Map(memories.map(entry => [entry.id, entry])), out = new Set<MemoryEntry>();
    for (const entry of memories) {
        const at = revisedAt(entry);
        if (!at || at <= writtenAt) continue;
        // 被別條取代的，附取代它的那一條
        const now = by.get(String((entry.metadata?.state as MemoryState | undefined)?.by ?? "")) ?? entry;
        if (!isClosed(now)) out.add(now);
    }
    return [...out].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).slice(0, RECENT_FIXES);
}
/** 已經更正掉的那幾句原文（現在還有別條這樣寫的不算）：一字不差又寫回來的不收、不送 */
function correctedTexts(memories: readonly MemoryEntry[]): Set<string> {
    const wrong = new Set(memories.flatMap(entry => [entry.metadata?.correctedFrom, ...(Array.isArray(entry.metadata?.corrections) ? (entry.metadata.corrections as Array<{ was?: unknown }>).map(one => one.was) : [])]).filter((text): text is string => typeof text === "string").map(normalizeForDedup));
    for (const entry of memories) wrong.delete(normalizeForDedup(currentContent(entry)));
    return wrong;
}
/** 根據的記憶裡有改掉、取消、拆開的，又是改之前寫的：不送，等下次整理重寫。她寫的照送；過敏、不要提的另外直接從記憶列 */
function outdatedItem(item: CognitionItem, known: ReadonlyMap<string, MemoryEntry>): boolean {
    if (isHers(item) || item.kept || !item.from?.length) return false;
    const changedAt = (entry: MemoryEntry) => [revisedAt(entry), String(entry.metadata?.splitAt ?? "")].sort().at(-1)!;
    return item.from.some(id => { const source = known.get(id); return Boolean(source) && changedAt(source!) > (item.since ?? "") && stateOf(source!) !== "done" && (isClosed(source!) || currentContent(source!) !== item.text); });
}

/** 寫入一塊清單（整理結果或使用者修正）。 */
export async function saveCognitionBlock(
    characterId: string,
    blockId: CognitionBlockId,
    items: CognitionItem[],
    /** 畫面上原本列的那幾條：沒列出來的照留；現算的約定被拿掉就記下來，不再列 */
    shown?: readonly CognitionItem[],
): Promise<void> {
    const now = new Date().toISOString();
    const existing = (await loadMemoryEntriesByType(characterId, "cognition", { strict: true }))
        .find(entry => entry.metadata?.block === blockId);
    const listed = (item: CognitionItem) => shown!.some(other => other.text === item.text);
    const unlisted = shown && blockId === "promises" ? itemsOf(existing).filter(item => !listed(item)) : [];
    const left = new Set(items.flatMap(item => item.from ?? []));
    const hidden = Array.from(new Set([...hiddenIn(existing), ...(shown ?? []).flatMap(item => item.from ?? []).filter(id => !left.has(id))])).slice(-200);
    const clean = [...items.filter(item => !item.derived || isHers(item)), ...unlisted]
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
            ...(item.state ? { state: item.state } : {}),
            ...(item.private ? { private: true } : {}),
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
        metadata: { block: blockId, items: clean, ...(hidden.length ? { hidden } : {}) },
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

/** 兩句是不是同一句：只認字面（人名、標點、語氣字不算）；意思一不一樣交給模型 */
export function sameLine(a: string, b: string, user = ""): boolean {
    const plain = (text: string) => [user, "使用者", "對方"].filter(Boolean).reduce((out, name) => out.split(name).join("她"), text);
    const [one, other] = [plain(a), plain(b)];
    return normalizeForDedup(one) === normalizeForDedup(other) || ((isNearDuplicateText(one, other) || isNearDuplicateText(other, one)) && !saysDifferentThing(one, other, user ? [user] : []));
}
const alike = (a: string, b: string) => Math.min(coverage(a, b), coverage(b, a)) >= SAME_ITEM_COVERAGE;
/** 一句拆成一小句一小句來認。太短的「後來」「那天」不算；整句就這麼短的照算（字少不代表不是私下的） */
export const clausesOf = (line: string): string[] => { const all = line.split(/[，,。；！？\n]/).map(one => one.trim()).filter(Boolean), long = all.filter(one => one.length >= 3); return long.length || all.length !== 1 || all[0].length < 2 ? long : all; };
/** old 裡有一小句還在 text 裡 */
export const repeats = (text: string, old: string) => clausesOf(old).some(clause => coverage(clause, text) >= SAME_ITEM_COVERAGE);
/** 新寫的這句還沿用舊的那句：整句差不多，或舊的有一小句還在裡面。私下的舊句子照這個認，寧可多認 */
export const carries = (text: string, old: string) => coverage(text, old) >= SAME_ITEM_COVERAGE || repeats(text, old);
/** 她改掉的那句錯的，一字不差又寫回來 */
const isUndone = (text: string, items: readonly CognitionItem[]) => items.some(item => (item.was ?? []).some(old => normalizeForDedup(old) === normalizeForDedup(text)));

/**
 * 合併整理結果：她加的、改過的原樣在前，再補模型寫的，補到上限為止；她寫滿了也至少留一條給新的事。
 * 同一條沿用原本的得知時間與印證次數；這批新記憶再提到它，就多算一次印證。
 */
export function mergeCognitionBlock(
    current: CognitionItem[],
    rewritten: string[],
    limit: number,
    options: { now?: string; /** 這次又提到的記成是哪一天 */ today?: string; evidence?: string[]; /** 這批記憶（知道是哪一條的）：同一條只算一次印證 */ told?: ReadonlyArray<{ id: string; text: string }>; /** 新寫的這句從哪幾條來、是哪一天的事 */ origin?: (text: string) => Pick<CognitionItem, "from" | "at" | "private">; user?: string } = {},
): CognitionItem[] {
    const evidence = (options.evidence ?? []).filter(line => line.trim());
    const bump = (item: CognitionItem): CognitionItem => {
        const again = (options.told ?? []).filter(memory => !item.from?.includes(memory.id) && coverage(item.text, memory.text) >= CONFIRM_COVERAGE).map(memory => memory.id);
        if (!again.length && !evidence.some(line => coverage(item.text, line) >= CONFIRM_COVERAGE)) return item;
        return { ...item, seen: (item.seen ?? 1) + 1, ...(options.today ? { last: options.today } : {}), ...mergeFrom(item.from, again) };
    };
    const hers = current.filter(isHers).map(bump), previous = current.filter(item => !isHers(item));
    const used = new Set<CognitionItem>(), merged: CognitionItem[] = [], room = Math.max(hers.length ? 1 : 0, limit - hers.length);
    for (const raw of rewritten) {
        if (merged.length >= room) break;
        const text = clipItem(raw), key = normalizeForDedup(text);
        if (!key || [...hers, ...merged].some(item => sameLine(item.text, text, options.user))) continue;
        const same = previous.find(item => !used.has(item) && normalizeForDedup(item.text) === key) ?? previous.find(item => !used.has(item) && alike(item.text, text));
        const origin = same && normalizeForDedup(same.text) === key ? {} : options.origin?.(raw) ?? {};
        if (!same) { merged.push({ text, ...(options.now ? { since: options.now } : {}), seen: 1, ...origin }); continue; }
        used.add(same);
        const next = bump({ ...same, text });
        // 換了說法的：從現在起算是新寫的，才不會被當成更正之前的
        merged.push({ ...next, ...(origin.from && options.now ? { since: options.now } : {}), ...(origin.at ? { at: origin.at } : {}), ...(origin.private ? { private: true } : {}), ...mergeFrom(next.from, origin.from) });
    }
    return [...hers, ...merged];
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
- self_view ${SELF_VIEW_RULE}目前的清單裡已經有這類的，這次拿掉。

【對照原本的樣子】
- profile、impression、relationship 更新前，先對照下面{{char}}的角色設定和使用者的資料。一兩次的撒嬌、測試、玩梗、角色扮演，禁止拿來推翻原本的個性、習慣和關係；好幾次都這樣，或對方認真說明改變了，才更新。
- 角色設定和使用者資料只用來對照，禁止照抄進清單，也不算新增的記憶。

【過期的事】
- 今天是 {{today}}。日期已經過了、已經兌現、使用者取消了的，從 user_now 移出。
- user_now 只留現在還在進行、對接下來有影響的 2 到 3 條；超過 ${NOW_QUIET_DAYS} 天沒有後續的移出。

【來源】
- 新增的記憶每條前面的 [N1] 是代號。每一塊和 profile 裡，新寫的或改過意思的，寫成 {"text":"…","from":["N1"]}，from 填它根據的代號；照舊留著的直接寫原本那句。
- 指不出來自哪一條的，禁止寫進去。禁止新增材料裡沒有的、關於使用者的事實。
- 新增的記憶後面附了「取代之前記的」，清單和側寫裡照舊說法寫的要一起改掉，禁止兩種說法並存。附了原話的，以原話的意思為準。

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
const PROFILE_HEAD = "【我對你的了解】";
function profileParts(profile: ImpressionProfile, impressionItems: string[] = [], manual: readonly ProfileFieldId[] = [], /** 接在「最近的變化」後面：哪一天的事 */ changesNote = ""): Array<{ id: ProfileFieldId; pre: string; text: string }> {
    const parts: Array<{ id: ProfileFieldId; pre: string; text: string }> = [];
    for (const field of PROFILE_FIELDS) {
        const value = profile[field.id], note = field.id === "changes" ? changesNote : "";
        if (!value) continue;
        // 她自己寫的整句送，不切也不略過
        if (manual.includes(field.id)) { parts.push({ id: field.id, pre: `${field.label}：`, text: `${value}${note}` }); continue; }
        if (impressionItems.some(item => coverage(value, item) >= 0.8)) continue;
        parts.push({ id: field.id, pre: `${field.label}：`, text: `${value.slice(0, PROFILE_PROMPT_FIELD_MAX)}${note}` });
    }
    return parts;
}
export function profilePromptLine(...args: Parameters<typeof profileParts>): string {
    const list = profileParts(...args);
    return list.length ? joinParts({ head: PROFILE_HEAD, list }) : "";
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

/** 從兩個人私下的事寫出來的那幾欄 */
/** 換回舊版：那一版的這一欄是私下的，換回來也是 */
const wasSecret = (old: unknown, id: ProfileFieldId, text: string) => { const { profile, privateFields } = (old ?? {}) as { profile?: ImpressionProfile; privateFields?: unknown }; return Array.isArray(privateFields) && privateFields.includes(id) && profile?.[id] === text; };
/** 每一欄是從哪幾條記憶寫出來的；以前存的沒有記 */
type ProfileSources = Partial<Record<ProfileFieldId, string[]>>;
const profileSources = (entry: { metadata?: MemoryEntry["metadata"] } | undefined): ProfileSources => { const saved = entry?.metadata?.profileFrom; return saved && typeof saved === "object" ? Object.fromEntries(Object.entries(saved as Record<string, unknown>).flatMap(([id, from]) => Array.isArray(from) ? [[id, from.filter((one): one is string => typeof one === "string")]] : [])) : {}; };
const privateFieldsOf = (entry: MemoryEntry | undefined): ProfileFieldId[] => { const list = entry?.metadata?.privateFields; return PROFILE_FIELDS.map(field => field.id).filter(id => Array.isArray(list) && list.includes(id)); };

/** 這幾欄是私下的：標了的，或寫的時候根據的那幾條裡有私下的、有已經不在的。held 要給存著的全部長期記憶 */
const hiddenFieldsOf = (entry: MemoryEntry | undefined, held: ReadonlyMap<string, MemoryEntry>): ProfileFieldId[] => { const marked = privateFieldsOf(entry), from = profileSources(entry); return PROFILE_FIELDS.map(field => field.id).filter(id => marked.includes(id) || mayBePrivate(from[id], held)); };

/** 寫入新的側寫；舊的那版放進 history（最多留 3 版），看得出變化。by＝她自己改的那一欄（清空就是 profile 裡沒有）；restore＝她按復原，照給的寫 */
export async function saveProfile(characterId: string, profile: ImpressionProfile, { by, restore = false, backed, dates, secret, sources }: { /** 這次新寫的欄是從哪幾條來的 */ sources?: ProfileSources; /** 這次照私下的事寫的欄 */ secret?: ReadonlySet<ProfileFieldId>; by?: ProfileFieldId; restore?: boolean; backed?: ReadonlySet<ProfileFieldId>; /** 這次更新的欄是哪一天的事 */ dates?: Partial<Record<ProfileFieldId, string>> } = {}): Promise<void> {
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
    // 照私下的事寫的；沒換成別的意思的照舊算
    const held = holders(await loadMemoryEntriesByType(characterId, "long_term", { strict: true })), hadSecret = hiddenFieldsOf(existing, held);
    // 來源跟著字走：換了字的記新的來源；還沿用到的（拿掉一部分也算）兩邊都算；換回舊版的用那一版記的
    const oldFrom = profileSources(existing), profileFrom: ProfileSources = {};
    for (const { id } of PROFILE_FIELDS) {
        const text = clean[id], was = previous[id];
        if (!text) continue;
        const then = restore ? oldHistory.find(old => cleanProfile((old as { profile?: unknown }).profile)[id] === text) as { profileFrom?: unknown } | undefined : undefined;
        const from = mergeFrom(was && (sameLine(text, was) || carries(text, was)) ? oldFrom[id] : undefined, then ? profileSources({ metadata: then })[id] : undefined, by ? undefined : sources?.[id]).from;
        if (from?.length) profileFrom[id] = from;
    }
    // 認出來是私下的就存成記號：來源之後再怎麼併、怎麼刪，這一版、留著的舊版都還認得
    const privateFields = PROFILE_FIELDS.map(field => field.id).filter(id => clean[id] && (secret?.has(id) || mayBePrivate(profileFrom[id], held) || (restore && oldHistory.some(old => wasSecret(old, id, clean[id]!))) || (hadSecret.includes(id) && (!previous[id] || restore || by === id || sameLine(clean[id]!, previous[id]!) || carries(clean[id]!, previous[id]!)))));
    const history = Object.keys(previous).length && !sameProfile(previous, clean)
        ? [...oldHistory, { at: existing!.updatedAt, profile: previous, ...(hadSecret.length ? { privateFields: hadSecret } : {}), ...(Object.keys(oldFrom).length ? { profileFrom: oldFrom } : {}) }].slice(-PROFILE_HISTORY_KEEP)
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
        metadata: { block: PROFILE_BLOCK, profile: clean, history, ...(owned.manual.length ? { manual: owned.manual } : {}), ...(Object.keys(owned.cleared).length ? { cleared: owned.cleared } : {}), ...(Object.keys(owned.was).length ? { was: owned.was } : {}), ...(Object.keys(owned.editedAt).length ? { editedAt: owned.editedAt } : {}), ...(Object.keys(profileAt).length ? { profileAt } : {}), ...(privateFields.length ? { privateFields } : {}), ...(Object.keys(profileFrom).length ? { profileFrom } : {}) },
    }))) throw new Error("記憶資料庫打不開");
}

function describeProfile(profile: ImpressionProfile, manual: readonly ProfileFieldId[] = []): string {
    const lines = PROFILE_FIELDS.map(field => `  ${manual.includes(field.id) ? "[手動] " : ""}${field.id}「${field.label}」：${profile[field.id] ?? "（空）"}`);
    return `profile「對使用者的側寫」（每欄一句，40 字內）：\n${lines.join("\n")}`;
}

/** 她寫的另外列，不用模型再抄一次；約定不在這裡寫 */
export function describeBlocks(state: CognitionState): string {
    const blocks = COGNITION_BLOCKS.filter(block => block.id !== "promises").map(block => {
        const own = state[block.id].filter(isHers), items = state[block.id].filter(item => !isHers(item));
        const lines = items.length ? items.map(item => `  - ${stripMark(item.text)}`).join("\n") : "  （空）";
        const fixed = own.length ? `\n  使用者自己寫的（會一直留著，禁止輸出；後來有變化就另寫一條，寫明是後來）：\n${own.map(item => `  - ${item.text}`).join("\n")}` : "";
        return `${block.id}「${block.label}」（最多 ${Math.max(own.length ? 1 : 0, block.limit - own.length)} 條）：\n${lines}${fixed}`;
    }).join("\n");
    const wrong = COGNITION_BLOCKS.flatMap(block => state[block.id].flatMap(item => item.edited ? item.was ?? [] : []));
    return wrong.length ? `${blocks}\n使用者改掉的錯誤說法（禁止再寫，換個說法也一樣）：\n${wrong.map(text => `  - ${text}`).join("\n")}` : blocks;
}

type Placed = { block: CognitionBlockId; items: CognitionItem[] };
/** 整份清單裡一樣的句子只留一條：她寫的、復原回來的不動，再來留已經存著的。意思一樣、說法不同的由模型整理時合起來 */
function dropRepeats(blocks: Placed[], now: string, user: string, dropped: (block: CognitionBlockId, item: CognitionItem) => void): Placed[] {
    const rank = (item: CognitionItem) => isHers(item) || item.kept ? 0 : item.since === now ? 2 : 1;
    const gone = new Set<CognitionItem>(), kept: CognitionItem[] = [], secret = new Set<CognitionItem>();
    for (const { block, item } of blocks.flatMap(({ block, items }) => items.map(item => ({ block, item }))).sort((a, b) => rank(a.item) - rank(b.item))) {
        const same = rank(item) ? kept.find(other => sameLine(other.text, item.text, user)) : undefined;
        // 拿掉的那條是私下的：留下的是同一句，也是
        if (same) { if (item.private) secret.add(same); gone.add(item); if (rank(item) === 1) dropped(block, item); }
        else kept.push(item);
    }
    return blocks.map(({ block, items }) => ({ block, items: items.filter(item => !gone.has(item)).map(item => secret.has(item) ? { ...item, private: true as const } : item) }));
}

/** 拿得來當根據的記憶：玩笑、故事、自己猜的不算 */
export const usableSource = (entry: MemoryEntry): boolean => !entry.metadata?.fiction && !["joke", "guess", "story"].includes(howKnownOf(entry) ?? "");

/** 消化想出來的一句能不能收進常駐認知：指得出來源、還沒寫過。約定不在這裡寫 */
export function acceptsInsight(block: CognitionBlockId, text: string, sources: readonly MemoryEntry[], state: CognitionState, user: string): boolean {
    // 這一區已經有照同樣那幾條寫的：就是同一件事，不再寫一次
    const ids = new Set(sources.map(entry => entry.id));
    if (state[block]?.some(item => item.from?.length && ids.size && [...ids].every(id => item.from!.includes(id)))) return false;
    // 那幾條改掉之前的說法，一字不差又寫回來的不收
    if (sources.some(entry => typeof entry.metadata?.correctedFrom === "string" && sameLine(entry.metadata.correctedFrom, text, user))) return false;
    return block !== "promises" && sources.some(usableSource) && !Object.values(state).flat().some(item => sameLine(item.text, text, user) || isUndone(text, [item]));
}

/** 附在材料裡的原話，全部加起來最多幾個字：一次補很多時，提示詞才不會變成好幾倍長 */
const SOURCE_QUOTE_TOTAL = 4000;
/** 這條取代了哪幾句舊的說法：清單要一起改。舊的是兩個人私下的、這條不是，就不附，免得混進去 */
export function replacedBy(entry: MemoryEntry, all: readonly MemoryEntry[]): string {
    const last = Array.isArray(entry.metadata?.corrections) ? (entry.metadata.corrections as Array<{ was?: unknown }>).at(-1)?.was : undefined;
    const olds = [...(typeof last === "string" && last !== currentContent(entry) ? [last] : []), ...all.filter(other => (other.metadata?.state as MemoryState | undefined)?.by === entry.id && (other.metadata?.private !== true || entry.metadata?.private === true)).map(other => currentContent(other))];
    return olds.length ? `取代之前記的：${olds.slice(0, 3).map(text => `「${clipItem(text, 80)}」`).join("、")}` : "";
}

// ── 這次沒存到的區塊：先記在旁邊，下次直接補寫 ──
// 每個角色一份：兩個分頁各補各的，不會互相蓋掉
const PENDING_KEY = "float_cognition_pending_v1_";
registerDynamicPrefix(PENDING_KEY);
type Pending = { block: string; base: string; items?: CognitionItem[]; profile?: ImpressionProfile; backed?: ProfileFieldId[]; dates?: Partial<Record<ProfileFieldId, string>>; secret?: ProfileFieldId[]; sources?: ProfileSources };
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
        if (one.profile) await saveProfile(characterId, one.profile, { backed: new Set(one.backed ?? []), dates: one.dates, secret: new Set(one.secret ?? []), sources: one.sources });
        else if (one.items && COGNITION_BLOCKS.some(block => block.id === one.block)) await saveCognitionBlock(characterId, one.block as CognitionBlockId, one.items);
    } catch { left.push(one); }
    try { await savePending(characterId, left); } catch { /* 下次再補一次，內容一樣 */ }
}

/** 同一次呼叫順便做的事（認知消化）：section 接在提示詞後面，輸出放在同一個 JSON 裡 */
export type CognitionAsk = (section: string) => Promise<Awaited<ReturnType<typeof simpleLLMCall>>>;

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
    /** 這批記憶本身（跟 newMemoriesText 一行一條、順序一樣）和這個角色全部的長期記憶：來源、日期、原話、更正用 */
    materials?: { batch: readonly MemoryEntry[]; all: readonly MemoryEntry[] },
    /** 有東西要搭這一次呼叫的：把要問的接上，清單存好之後再處理它自己的部分；不搭就不呼叫 ask */
    ride?: (ask: CognitionAsk) => Promise<unknown>,
): Promise<{ success: boolean; error?: string }> {
    await flushPendingCognition(characterId);
    if (!newMemoriesText.trim()) return { success: false, error: "沒有新增的記憶" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "還沒設定記憶總結 API" };

    const state = await loadCognitionState(characterId);
    const { profile, manual } = await loadProfile(characterId);
    const user = memoryUserName(characterId), zone = zoneOf(characterId), today = zonedDateKey(new Date().toISOString(), zone);
    // 每條記憶一個代號（一條可能有好幾行）
    const lines = newMemoriesText.split("\n"), starts = lines.filter(line => line.startsWith("- ")).length;
    const batch = materials && materials.batch.length === starts ? materials.batch : null;
    const dayOf = (entry: MemoryEntry) => entry.metadata?.origin === "import" && !entry.metadata.timeSpan && !entry.metadata.eventAt ? "" : memoryEventDateKey(entry, zone);
    const quotes = batch ? quoteNotes([...batch].reverse(), { user, me: characterName }, SOURCE_QUOTE_TOTAL) : new Map<string, string>();
    let total = 0;
    // 每條後面附哪一天、取代了什麼、當時的原話，模型才不會把誰說的寫反
    const numbered = lines.map((line, i) => {
        const text = line.startsWith("- ") ? `- [N${++total}] ${line.slice(2)}` : line, entry = batch?.[total - 1];
        if (!entry || !(i === lines.length - 1 || lines[i + 1].startsWith("- "))) return text;
        const day = dayOf(entry), notes = [day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 的事` : "", replacedBy(entry, materials!.all)].filter(Boolean).join("；");
        return `${text}${notes ? `（${notes}）` : ""}${quotes.get(entry.id) ?? ""}`;
    }).join("\n");
    const prompt = DEFAULT_COGNITION_PROMPT
        .replace(/\{\{char\}\}/gi, () => characterName)
        .replace(/\{\{blocks\}\}/gi, () => `${describeBlocks(state)}\n${describeProfile(profile, manual)}`)
        .replace(/\{\{events\}\}/gi, () => numbered)
        + memoryPeopleSection(characterName, user, "cognition")
        + COGNITION_SOURCE_RULE.replace(/\{\{char\}\}/g, () => characterName).replace("{{today}}", todayText(today))
        + peopleBrief(characterId, characterName)
        + MEMORY_WRITING_RULES
        + coreRetractedSection(retracted.befores, "清單和側寫");

    let outcome: { success: boolean; error?: string } | undefined;
    const ask: CognitionAsk = async section => {
        outcome = { success: false, error: "常駐認知整理失敗" };
        const result = await simpleLLMCall(apiConfig, [{ role: "user", content: withPlainTaiwan(prompt + section) }], { temperature: 0.2, label: `常駐認知·${characterName}` });
        outcome = isCharacterGone(characterId) ? { success: false, error: CHARACTER_GONE_MESSAGE }
            : !result.content ? { success: false, error: result.error || "常駐認知整理失敗" }
            : result.wasTruncated ? { success: false, error: "常駐認知整理結果疑似被截斷，已保留原清單" }
            : await outdated?.() ? { success: false, error: "記憶剛被改過，已保留原清單，下次再整理" }
            : await apply(result.content);
        return result;
    };
    // 搭車的那邊出錯不影響清單；清單已經問過就不再問第二次
    if (ride) try { await ride(ask); } catch (error) { console.warn("[Cognition] ride skipped:", error); }
    if (!outcome) await ask("");
    return outcome!;

    async function apply(written: string): Promise<{ success: boolean; error?: string }> {
    const parsed = parseCognitionBlocks(written, COGNITION_BLOCKS.map(block => block.id)) ?? (parseImpressionProfile(written) ? {} as NonNullable<ReturnType<typeof parseCognitionBlocks>> : null);
    if (!parsed) return { success: false, error: "常駐認知整理結果無法解析，已保留原清單" };
    for (const id of Object.keys(parsed)) parsed[id] = parsed[id]!.map(stripMark).filter(Boolean);

    // 從讀最新的到寫完排隊做：消化、補寫也會動同一塊
    return withCognitionLock(characterId, async () => {
    const now = new Date().toISOString();
    // 等模型的時候可能手動加了、改了或刪了條目：照最新的清單合併
    const latest = await loadCognitionState(characterId);
    const known = new Map((materials?.all ?? []).map(entry => [entry.id, entry]));
    // 以前沒記日期的近況：來源還在就補上是哪一天的事（最早那條）；找不到的空著，不猜
    latest.user_now = latest.user_now.map(item => { const at = item.at || item.manual ? "" : (item.from ?? []).flatMap(id => { const entry = known.get(id); return entry ? dayOf(entry) : []; }).filter(Boolean).sort()[0]; return at ? { ...item, at } : item; });
    const blockEntries = await loadMemoryEntriesByType(characterId, "cognition", { strict: true });
    const records: ReviseRecord[] = [], heldNow = holders(await loadMemoryEntriesByType(characterId, "long_term", { strict: true }));
    /** 這條本身、或它的來源標了私下的：留底也要記 */
    const secretOf = (item: CognitionItem) => item.private || mayBePrivate(item.from, heldNow) ? { private: true as const } : {};
    const keep = (block: CognitionBlockId, item: CognitionItem, why: "past" | "doubled", left: string | null = null) => {
        const source = blockEntries.find(entry => entry.metadata?.block === block);
        if (source) records.push(buildCognitionRecord(source, block, { ...item, ...secretOf(item) }, why, left, now, records.length));
    };
    // 過了的近況：先留底再拿掉，模型照抄回來也不收
    const past = latest.user_now.filter(item => !isHers(item) && (isStale(item.text, latestDay(item.at, item.since, zone), today) || isOver("user_now", item, zone, today)));
    for (const item of past) keep("user_now", item, "past");
    latest.user_now = latest.user_now.filter(item => !past.includes(item));

    const cited = parseCognitionSources(written, stripMark);
    // 代號對應的那條記憶（一條可能有好幾行）
    const sources: string[] = [];
    for (const line of lines) {
        if (line.startsWith("- ")) sources.push(line.slice(2));
        else if (sources.length) sources[sources.length - 1] += `\n${line}`;
    }
    const evidence = `${batch ? "" : newMemoriesText}\n${reconfirmedText}`.split("\n").map(line => line.replace(/^-\s*/, "").trim()).filter(Boolean);
    /** 這句指到的是第幾條；整份都沒標來源的（看不懂格式），用字詞最像的 */
    const citedOf = (text: string): number[] => {
        if (cited) return (cited.get(normalizeForDedup(text)) ?? []).flatMap(code => /^N\d+$/.test(code) && Number(code.slice(1)) >= 1 && Number(code.slice(1)) <= total ? [Number(code.slice(1)) - 1] : []);
        return sources.map((source, i) => ({ i, score: coverage(text, source) })).filter(one => one.score >= FALLBACK_COVERAGE).sort((a, b) => b.score - a.score).slice(0, 3).map(one => one.i);
    };
    /** 指得出來源，而且不是只有玩笑、故事、猜的 */
    const grounded = (text: string) => citedOf(text).some(i => !batch || usableSource(batch[i]));
    /** 現在看得到的私下的事：清單、側寫裡標了的，和這批裡私下的記憶。新寫的沿用到就也是私下的，不管它說是從哪條來的 */
    const profileEntry = blockEntries.find(entry => entry.metadata?.block === PROFILE_BLOCK), hiddenFields = hiddenFieldsOf(profileEntry, heldNow);
    const hiddenTexts = [...COGNITION_BLOCKS.flatMap(({ id }) => latest[id]).filter(item => item.private || mayBePrivate(item.from, heldNow)).map(item => item.text), ...hiddenFields.flatMap(id => profile[id] ?? []), ...(batch ?? []).filter(entry => entry.metadata?.private === true).map(entry => currentContent(entry))];
    const originOf = (text: string): Pick<CognitionItem, "from" | "at" | "private"> => {
        const hidden = hiddenTexts.some(old => carries(text, old));
        if (!batch) return hidden ? { private: true } : {};
        const own = citedOf(text).map(i => batch[i]), at = own.map(dayOf).filter(Boolean).sort().at(-1);
        return { ...mergeFrom(own.map(entry => entry.id)), ...(at ? { at } : {}), ...(hidden || own.some(entry => entry.metadata?.private === true) ? { private: true } : {}) };
    };
    /** 格式不對的條目（空物件、沒有字）：不能當成要清空 */
    const rawBlocks = extractJson(written, "{") as Record<string, unknown> | null;
    const malformed = (block: CognitionBlockId) => Array.isArray(rawBlocks?.[block]) ? (rawBlocks![block] as unknown[]).length - (parsed[block]?.length ?? 0) : 0;
    const { befores, support } = retracted;
    // 收回的內容：模型沒拿掉的在這裡拿掉；她寫的不動
    const scrub = (items: CognitionItem[]) => befores.length === 0 ? items : items.flatMap(item => {
        if (isHers(item)) return [item];
        const left = scrubRetracted(item.text, befores, support);
        return left.removed.length === 0 ? [item] : left.text ? [{ ...item, text: left.text }] : [];
    });
    const writes: Placed[] = [], wrongNow = correctedTexts(materials?.all ?? []);
    for (const { id, limit } of COGNITION_BLOCKS) {
        const source = blockEntries.find(entry => entry.metadata?.block === id);
        // 以前模型把（手動）抄進句子裡存成的另一條：跟她那條一字不差的拿掉，先留底
        const doubled = latest[id].filter(item => !isHers(item) && !item.kept && stripMark(item.text) !== item.text && latest[id].some(own => isHers(own) && own.text === stripMark(item.text)));
        for (const item of doubled) keep(id, item, "doubled");
        if (doubled.length) latest[id] = latest[id].filter(item => !doubled.includes(item));
        if (source) for (const item of latest[id]) {
            const removed = isHers(item) ? [] : scrubRetracted(item.text, befores, support).removed;
            if (removed.length) records.push(buildScrubRecord(source, removed.join("，"), { kind: "cognition", block: id, ...secretOf(item), ...(item.from?.length ? { sources: item.from } : {}), ...(item.since ? { since: item.since } : {}), ...(item.seen ? { seen: item.seen } : {}) }, befores, now, records.length));
        }
        const given = id === "promises" ? undefined : parsed[id]?.filter(text => !wrongNow.has(normalizeForDedup(text)) && !isUndone(text, latest[id]) && !past.some(item => sameLine(item.text, text, user)));
        // 約定不在這裡寫；模型沒給這一塊、給的全都讀不出來：維持原樣，不當成清空
        if (!given || (malformed(id) > 0 && given.length === 0)) { writes.push({ block: id, items: scrub(latest[id]) }); continue; }
        const plain = latest[id].filter(item => !isHers(item)), key = (item: CognitionItem) => normalizeForDedup(item.text);
        // 照抄原本那句，或指得出來源的才收；指不出來的不收，它換掉的舊句子留著
        let refused = 0;
        const accepted = given.flatMap(text => {
            if (plain.some(item => key(item) === normalizeForDedup(text)) || grounded(text)) return [text];
            refused += 1;
            const old = plain.find(item => alike(item.text, text));
            return old ? [old.text] : [];
        });
        const gone = plain.filter(item => !accepted.some(text => normalizeForDedup(text) === key(item) || alike(item.text, text)));
        const back = malformed(id) > 0 ? gone : gone.slice(0, refused);
        const seenBefore = new Set(state[id].map(key)), stillThere = new Set(latest[id].map(key));
        const added = plain.filter(item => !seenBefore.has(key(item))).map(item => item.text);
        const next = mergeCognitionBlock(latest[id], Array.from(new Set([...added, ...accepted.filter(text => !seenBefore.has(normalizeForDedup(text)) || stillThere.has(normalizeForDedup(text))), ...back.map(item => item.text)])), limit,
            { now, today: [...(batch ?? [])].map(dayOf).filter(Boolean).sort().at(-1) ?? today, evidence, told: batch?.map(entry => ({ id: entry.id, text: currentContent(entry) })), origin: originOf, user },
        ).filter(item => id !== "user_now" || isHers(item) || (!isOver(id, item, zone, today) && !isStale(item.text, latestDay(item.at, item.since, zone), today)));
        // 來源最多記幾條，私下的那條可能被擠掉：直接記在這一條上
        writes.push({ block: id, items: scrub(next).map(item => ({ ...item, ...secretOf(item) })) });
    }
    // ── 側寫：她改過的欄不動；改了意思又指不出來源的那欄照舊；沒給的照舊，明確留空才清 ──
    const given = parseImpressionProfile(written), blank = blankProfileFields(written), dates: Partial<Record<ProfileFieldId, string>> = {}, secret = new Set<ProfileFieldId>(), fieldSources: ProfileSources = {};
    /** 原本私下的欄，這次明確換成別的、來源也都是普通的：才放開 */
    const released = new Set<ProfileFieldId>(), own = readProfileOwned(profileEntry).manual;
    let nextProfile: ImpressionProfile | null = given ? {} : null;
    if (given) for (const { id } of PROFILE_FIELDS) {
        const text = given[id], old = profile[id];
        if (!text || own.includes(id) || (text !== old && !sameLine(text, old ?? "") && !grounded(text))) { if (old && (text || !blank.has(id) || own.includes(id))) nextProfile![id] = old; continue; }
        const { at, from, private: hidden } = text === old ? {} as ReturnType<typeof originOf> : originOf(text);
        if (hidden) secret.add(id); else if (from?.length) released.add(id);
        if (from?.length) fieldSources[id] = from;
        if (at) dates[id] = at;
        if (id !== "changes" || !isStale(text, at, today)) nextProfile![id] = text;
    }
    // 要在拿掉收回的內容之前認：拿掉一部分、或只差一個標點，都還是原本那件私下的事
    for (const id of hiddenFields) if (!released.has(id)) secret.add(id);
    if (befores.length) {
        const clean: ImpressionProfile = {};
        let touched = false;
        for (const field of PROFILE_FIELDS) {
            if (own.includes(field.id)) { if (profile[field.id]) clean[field.id] = profile[field.id]; continue; }
            const old = scrubRetracted(profile[field.id] ?? "", befores, support).removed;
            if (old.length && profileEntry) records.push(buildScrubRecord(profileEntry, old.join("，"), { kind: "profile", field: field.id, ...(hiddenFields.includes(field.id) ? { private: true as const } : {}), ...(profileSources(profileEntry)[field.id]?.length ? { sources: profileSources(profileEntry)[field.id] } : {}) }, befores, now, records.length));
            const current = (nextProfile ?? profile)[field.id] ?? "", left = scrubRetracted(current, befores, support);
            if (left.removed.length) touched = true;
            if (left.text) clean[field.id] = left.text;
        }
        if (nextProfile || touched) nextProfile = clean;
    }
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    // 約定另外算，不跟這幾塊比
    const tidy = [...dropRepeats(writes.filter(write => write.block !== "promises"), now, user, (block, item) => keep(block, item, "doubled")), ...writes.filter(write => write.block === "promises")];
    const stored = readCognitionState(blockEntries);
    // 先留底再動
    await saveReviseRecords(characterId, records);
    // 沒存到的那幾塊記下來，下次直接補寫，不用再打一次 API；記也記不下才算整份失敗
    const pending: Pending[] = [];
    for (const { block, items } of tidy) {
        if (JSON.stringify(items) === JSON.stringify(stored[block]) && (items.length || !parsed[block] || block === "promises")) continue;
        try { await saveCognitionBlock(characterId, block, items); } catch (error) {
            console.warn("[Cognition] block kept for retry:", block, error);
            pending.push({ block, items, base: blockEntries.find(entry => entry.metadata?.block === block)?.updatedAt ?? "" });
        }
    }
    if (nextProfile) try { await saveProfile(characterId, nextProfile, { dates, secret, sources: fieldSources }); } catch (error) {
        console.warn("[Cognition] profile kept for retry:", error);
        pending.push({ block: PROFILE_BLOCK, profile: nextProfile, dates, secret: [...secret], sources: fieldSources, base: profileEntry?.updatedAt ?? "" });
    }
    if (pending.length) try { await savePending(characterId, pending); } catch { return { success: false, error: "常駐認知沒有存好，下次再整理" }; }
    return { success: true };
    });
    }
}
