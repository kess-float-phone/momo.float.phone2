// lib/memory-lifelike.ts — 讓他像真人一樣想起事情。四項各有開關，關掉就跟以前一樣；都不打 API，也不改、不刪存著的記憶。
// 1. 想起不等於聊過：他真的講到、她也在聊同一件事，才算「聊過」（以前只要放進提示詞就算）。
// 2. 他提了、她沒接的舊事放幾天；她自己說起就照常給。
// 3. 很久以前的小事只剩大概；她在問的時候給原文。
// 4. 隔一陣子自己想起一件好的舊事。
import type { ChatMessage } from "./chat-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadCharacters } from "./character-storage";
import { dayNote } from "./date-anchors";
import { pastMarkOf } from "./her-corrections";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { isBox } from "./memory-boxes";
import { loadRecallStats } from "./memory-dynamics";
import { memoryEventDateKey, memoryEventIso, memoryEventTime } from "./memory-event-time";
import { howKnownOf } from "./memory-how-known";
import { HEAVY } from "./memory-quiet-turn";
import { isDormant, isPinned, moodOf, moodValence, roomOf } from "./memory-rooms";
import { DREAM } from "./memory-same-thing";
import { importanceToLevel } from "./memory-scoring";
import { talkedOf } from "./memory-talked";
import type { MemoryEntry } from "./memory-types";
import { aboutPlan, planWords } from "./plan-cooldown";
import { COMMON_WORDS, isPlainChar, restedTopicsOf, speechOf, spokenText } from "./rested-topics";
import { loadUserIdentities } from "./settings-storage";
import { zonedDateKey } from "./memory-time-anchor";

/** 一項一個開關；要關哪一項就改成 false */
export const LIFELIKE = { talkedCounts: true, restUnanswered: true, fadeSmall: true, randomRecall: true };

/** 他提了、她沒接：放幾天 */
export const REST_DAYS = 5;
/** 小事放多久才只剩大概；這麼多天內還聊過的不算 */
export const FADE_AFTER_DAYS = 180;
export const FADE_QUIET_DAYS = 60;
/** 自己想起一件舊事：至少隔幾天，再隨機多幾天 */
export const SPARK_EVERY_DAYS = 10;
const SPARK_EXTRA_DAYS = 6;
/** 多久以前、多久沒聊的才算舊事 */
const SPARK_OLD_DAYS = 60;
/** 挑好之後帶多久（講到就收起來） */
const SPARK_HOLD_MS = 12 * 3_600_000;

const DAY_MS = 86_400_000;
export const MEMORY_TALK_KEY = "float_memory_talk_v1";
registerKvMigration(MEMORY_TALK_KEY);

type Line = Pick<ChatMessage, "role" | "content" | "createdAt" | "isRetracted" | "mediaType" | "senderCharacterId">;
type Pending = { session: string; at: number; items: Array<{ id: string; words: string[]; rest?: boolean }> };
type Rest = { id: string; words: string[]; at: number };
type Spark = { next: number; id?: string; until?: number };
type State = { pending?: Pending[]; rests?: Rest[]; spark?: Spark };

function readAll(): Record<string, State> {
    try {
        const saved: unknown = JSON.parse(kvGet(MEMORY_TALK_KEY) || "{}");
        return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, State> : {};
    } catch { return {}; }
}
function save(characterId: string, change: (state: State) => State): void {
    const all = readAll(), next = change(all[characterId] ?? {});
    if (JSON.stringify(next) !== JSON.stringify(all[characterId] ?? {})) kvSet(MEMORY_TALK_KEY, JSON.stringify({ ...all, [characterId]: next }));
}

const zoneOf = (characterId: string) => normalizeTimeZone(loadCharacters().find(item => item.id === characterId)?.timeZone) || getSystemTimeZone();
const namesOf = (characterId: string) => [loadCharacters().find(item => item.id === characterId)?.name, ...loadUserIdentities().map(item => item.name), "對方", "使用者"].map(name => name?.trim() ?? "").filter(Boolean);

const wordCache = new Map<string, string[]>();
/** 這條記憶專門在講的詞；名字不算 */
function wordsOf(entry: MemoryEntry, names: string[]): string[] {
    const key = `${entry.id}|${entry.updatedAt ?? entry.createdAt}|${entry.content.length}|${names.join(",")}`;
    let words = wordCache.get(key);
    if (!words) {
        if (wordCache.size > 5000) wordCache.clear();
        words = planWords(entry.content, names);
        wordCache.set(key, words);
    }
    return words;
}

/** 有沒有說到這幾個詞的一部分（咖哩飯、咖哩）：給不給她看寧可寬一點 */
function touches(text: string, words: readonly string[]): boolean {
    if (!text) return false;
    return words.some(word => {
        if (text.includes(word)) return true;
        for (let i = 0; i + 2 <= word.length; i += 1) {
            const pair = word.slice(i, i + 2);
            if (!COMMON_WORDS.has(pair) && !isPlainChar(pair[0]) && !isPlainChar(pair[1]) && text.includes(pair)) return true;
        }
        return false;
    });
}

/** 沒再說一次那個詞，但是接著那件事在聊 */
const FOLLOWS = /然後呢|後來呢|結果呢|後來(?:怎|有|還)|真的假的|真的嗎|那次|那時|那天|當時|(?:你|我)(?:還|都)?記得|忘不了|想起來/;
/** 她在問以前的事 */
const ASKS_PAST = /記得|記不記得|忘了|那次|那時|那天|當時|上次|之前|以前|去年|前年|第一次|幾號|哪天|什麼時候/;

/** 不能放著不提、也不能變模糊的 */
const BODY = /過敏|生病|慢性|手術|住院|醫院|回診|看診|吃藥|藥物|血壓|血糖|氣喘|心臟|癲癇|經期|生理期|月經|經痛|懷孕|憂鬱|焦慮症|恐慌|失眠|受傷|骨折|體檢|健檢|確診|不能吃|不能喝|身體/;
const BIG_DAY = /生日|紀念日|週年|周年|忌日|結婚|訂婚|婚禮|畢業|過世|去世|出生|在一起的(?:那天|日子)|告白|交往/;
const LIMITS = /不喜歡|討厭|受不了|害怕|最怕|喜歡|最愛|底線|不要(?:叫|碰|提|對)|不准|不可以|禁止/;
const guarded = (entry: MemoryEntry, now: number): boolean => entry.type !== "long_term" || entry.category === "promise" || entry.category === "preference"
    || isPinned(entry, now) || ["hopes", "unresolved", "self", "about_you"].includes(roomOf(entry, now)) || BODY.test(entry.content) || BIG_DAY.test(entry.content);
/** 裡面說的日子還沒到 */
const stillAhead = (entry: MemoryEntry, now: number, zone: string): boolean => /還有|就是今天|明天|後天/.test(dayNote(entry.content, new Date(memoryEventIso(entry)), new Date(now), zone).replace(/說的「[^」]*」/g, ""));
const ageDays = (entry: MemoryEntry, now: number) => (now - memoryEventTime(entry)) / DAY_MS;

/** 舊事裡可以先放著的：發生過的事，不是約定、喜好、身體、重要日子（再重要的經歷，天天提也一樣煩） */
const canRest = (entry: MemoryEntry, now: number, zone: string): boolean => !guarded(entry, now) && ageDays(entry, now) >= 2 && !stillAhead(entry, now, zone);

const time = (line: Line) => Date.parse(line.createdAt);

// ── 1、2：上一輪給他的記憶，後來到底有沒有聊 ─────────────────

/**
 * 每次組好提示詞叫一次：先看之前給過的那幾批後來有沒有聊，再記下這一批。
 * 回傳真的聊到的記憶 id（1）；他提了她沒接的順手記下來放幾天（2）。
 */
export function settleTalk(input: { characterId: string; sessionId: string; history: readonly Line[]; memories: readonly MemoryEntry[]; now: number; /** 群聊只看這個人說的 */ speaker?: string }): string[] {
    const { characterId, sessionId, history, memories, now, speaker } = input;
    if (!LIFELIKE.talkedCounts && !LIFELIKE.restUnanswered) return [];
    const zone = zoneOf(characterId), names = namesOf(characterId);
    const talked = new Set<string>(), rests = new Map<string, Rest>(), mentioned = new Set<string>();
    const his = (line: Line) => speechOf(line, "assistant") && (!speaker || line.senderCharacterId === speaker);
    save(characterId, state => {
        for (const rest of state.rests ?? []) if (now - rest.at < REST_DAYS * DAY_MS && rest.at <= now + DAY_MS) rests.set(rest.id, rest);
        const left = (state.pending ?? []).filter(batch => {
            if (batch.session !== sessionId) return now - batch.at < 3 * DAY_MS;
            const from = history.findIndex(line => time(line) >= batch.at && his(line));
            if (from < 0) return now - batch.at < 3 * DAY_MS;
            const said: Line[] = [], hers: string[] = [];
            let i = from;
            for (; i < history.length && !speechOf(history[i], "user"); i += 1) if (his(history[i])) said.push(history[i]);
            for (; i < history.length && !speechOf(history[i], "assistant"); i += 1) if (speechOf(history[i], "user")) hers.push(spokenText(history[i].content));
            const before = history.slice(0, from).filter(line => speechOf(line, "user")).slice(-3).map(line => spokenText(line.content)).join("\n");
            const answer = hers.join("\n");
            for (const item of batch.items) {
                const lines = said.map(line => spokenText(line.content)).filter(text => aboutPlan(text, item.words, false));
                if (!lines.length) continue;
                mentioned.add(item.id);
                const asked = touches(before, item.words);
                // 她還沒回：先不下結論（她先問起的，他講了就算聊到）
                if (!hers.length && !asked) continue;
                const spoke = planWords(lines.join("\n"), names);
                if (asked || touches(answer, item.words) || spoke.some(word => answer.includes(word)) || FOLLOWS.test(answer)) { talked.add(item.id); rests.delete(item.id); }
                else if (item.rest && LIFELIKE.restUnanswered) rests.set(item.id, { id: item.id, words: item.words.filter(word => lines.some(text => text.includes(word))), at: time(said[said.length - 1]) });
            }
            return !hers.length && now - batch.at < 3 * DAY_MS;
        });
        const items = memories.filter(entry => entry.type === "long_term").map(entry => ({ id: entry.id, words: wordsOf(entry, names).slice(0, 24), ...(canRest(entry, now, zone) ? { rest: true } : {}) })).filter(item => item.words.length);
        const pending = [...left, ...(items.length ? [{ session: sessionId, at: now, items }] : [])].slice(-6);
        const { id, until, ...spark } = state.spark ?? { next: 0 };
        return {
            ...(pending.length ? { pending } : {}),
            ...(rests.size ? { rests: [...rests.values()].slice(-30) } : {}),
            // 自己想起的那件已經講出口了：收起來
            ...(state.spark ? { spark: id && !mentioned.has(id) ? { ...spark, id, until } : spark } : {}),
        };
    });
    return LIFELIKE.talkedCounts ? [...talked] : [];
}

type Hers = { history?: ReadonlyArray<{ role: string; content: string; createdAt?: string }>; events?: readonly string[]; text?: string };
/** 她最近說的話；沒有對話的 App 就看這次在講的那幾件事。since：只算這個時間以後說的 */
function herWords({ history, events, text }: Hers, since = 0): string {
    if (!history) return [...(events ?? []), text ?? ""].join("\n");
    return history.filter(line => line.role === "user" && !(line.createdAt && Date.parse(line.createdAt) <= since)).slice(-6).map(line => spokenText(String(line.content ?? ""))).join("\n");
}

/** 2：先放著的不拿出來；同一件事存了好幾條的一起放 */
export function withoutResting(characterId: string, entries: MemoryEntry[], hers: Hers, now: number): MemoryEntry[] {
    if (!LIFELIKE.restUnanswered) return entries;
    const rests = (readAll()[characterId]?.rests ?? []).filter(rest => now - rest.at < REST_DAYS * DAY_MS && rest.at <= now + DAY_MS && !touches(herWords(hers, rest.at), rest.words));
    if (!rests.length) return entries;
    const zone = zoneOf(characterId), names = namesOf(characterId);
    return entries.filter(entry => !(rests.some(rest => rest.id === entry.id || aboutPlan(rest.words.join("|"), wordsOf(entry, names), false)) && canRest(entry, now, zone)));
}

// ── 3：很久以前的小事只剩大概 ─────────────────

const faded = new WeakSet<MemoryEntry>();
export const isFaded = (entry: MemoryEntry): boolean => faded.has(entry);
/** 送出前改過字的那份，淡忘照原本那條 */
export const keepFaded = (from: MemoryEntry, to: MemoryEntry): void => { if (faded.has(from)) faded.add(to); };

/** 最近一次真的聊到是什麼時候：整理時記的、和第 1 項算到的，取晚的 */
const lastTalk = (entry: MemoryEntry, zone: string, stats: ReturnType<typeof loadRecallStats>) => Math.max(Date.parse(talkedOf(entry, zone)?.last ?? "") || 0, stats[entry.id]?.lastTalk ?? 0);

export function shouldFade(entry: MemoryEntry, now: number, zone: string, stats: ReturnType<typeof loadRecallStats> = {}): boolean {
    // 看不出原本幾分、不知道是哪一天的，都給原文
    if (typeof entry.importance !== "number" || !Number.isFinite(entry.importance) || importanceToLevel(entry.importance) > 2) return false;
    if (isBox(entry) || guarded(entry, now) || LIMITS.test(entry.content)) return false;
    if (entry.metadata?.origin === "import" && typeof entry.metadata?.timeSpan !== "string") return false;
    return ageDays(entry, now) >= FADE_AFTER_DAYS && now - lastTalk(entry, zone, stats) >= FADE_QUIET_DAYS * DAY_MS && !stillAhead(entry, now, zone);
}

/** 標好這次哪幾條只給大概；她正在問以前的事、或說到那件事，就給原文 */
export function markFaded(characterId: string, entries: readonly MemoryEntry[], hers: Hers, now: number): void {
    const text = LIFELIKE.fadeSmall && entries.length ? herWords(hers) : "", zone = zoneOf(characterId), names = namesOf(characterId), stats = loadRecallStats(characterId);
    const last = hers.history ? hers.history.filter(line => line.role === "user").slice(-2).map(line => String(line.content ?? "")).join("\n") : "";
    for (const entry of entries) {
        if (LIFELIKE.fadeSmall && !ASKS_PAST.test(last) && shouldFade(entry, now, zone, stats) && !touches(text, wordsOf(entry, names))) faded.add(entry);
        else faded.delete(entry);
    }
}

/** 接不下去就意思不對的開頭 */
const NEEDS_NEXT = /^(?:雖然|如果|要是|原本|本來|因為|只要|除非|當|等|以為|差點|不是)/;
const TURNS = /^(?:但|可是|不過|結果|後來|才|卻|就|所以|只是|其實|還是|沒想到|最後)/;
/** 只留開頭那個意思完整的一段，其他忘了；一個字都不改寫 */
export function gistOf(content: string): string {
    const parts = content.trim().split(/(?<=[，,；;。！？!?\n])/);
    let out = parts[0] ?? "", i = 1;
    while (i < parts.length && (out.replace(/[，,；;。！？!?\s]/g, "").length < 8 || NEEDS_NEXT.test(parts[i - 1].trim()) || TURNS.test(parts[i].trim()))) out += parts[i++];
    return i >= parts.length ? content.trim() : `${out.trim().replace(/[，,；;。]$/, "")}……`;
}
export const roughAge = (entry: MemoryEntry, now: number): string => {
    const days = ageDays(entry, now);
    return days < 270 ? "大概半年前" : days < 550 ? "大概一年前" : days < 912 ? "大概兩年前" : "好幾年前";
};
export const FADED_NOTE = "〔記得不太清楚〕";
export const FADED_RULE = "（標了「記得不太清楚」的，你只剩這點印象：可以說不確定，也可以問對方。禁止自己補上日期、地點、誰說了什麼這些細節。）";

// ── 4：偶爾自己想起一件 ─────────────────

const MADE_UP = new RegExp(`故事|劇情|小劇場|漫卷|冒險|扮演|副本|專訪|${DREAM}`);
const SOUR = /吵架|生氣|冷戰|誤會|不要再|別再|取消|分開|失約|爽約|騙|兇|罵|嫉妒|吃醋/;

/** 可以拿來想起的：真的發生過、是好事、放很久了，她也沒叫他別提 */
export function sparkCandidates(characterId: string, entries: readonly MemoryEntry[], now: number): MemoryEntry[] {
    const zone = zoneOf(characterId), stats = loadRecallStats(characterId), quiet = restedTopicsOf(characterId).map(item => item.word);
    return entries.filter(entry => {
        if (entry.type !== "long_term" || isBox(entry) || isDormant(entry) || isPinned(entry, now) || entry.metadata?.origin === "digest") return false;
        if (entry.category !== "experience" && entry.category !== "emotion" && entry.category !== "relationship") return false;
        if (entry.metadata?.origin === "import" && typeof entry.metadata?.timeSpan !== "string") return false;
        const known = howKnownOf(entry), mood = moodOf(entry);
        if ((known && known !== "self" && known !== "user") || pastMarkOf(entry) || moodValence(mood) === "negative" || roomOf(entry, now) === "unresolved") return false;
        if (importanceToLevel(entry.importance) < 3 || MADE_UP.test(entry.content) || SOUR.test(entry.content) || HEAVY.test(entry.content) || BODY.test(entry.content)) return false;
        return ageDays(entry, now) >= SPARK_OLD_DAYS && now - lastTalk(entry, zone, stats) >= SPARK_OLD_DAYS * DAY_MS && !quiet.some(word => entry.content.includes(word));
    });
}

/** 往年的這幾天（前後三天） */
export function onThisDay(entry: MemoryEntry, now: number, zone: string): boolean {
    const then = memoryEventDateKey(entry, zone), today = zonedDateKey(new Date(now).toISOString(), zone);
    if (ageDays(entry, now) < 300) return false;
    return [-1, 0, 1].some(shift => Math.abs(Date.parse(`${Number(today.slice(0, 4)) + shift}${then.slice(4)}`) - Date.parse(today)) <= 3 * DAY_MS);
}

/** 這次要不要多帶一件；大部分時候沒有。load：輪到了才讀記憶 */
export async function pickSpark(input: { characterId: string; history: readonly Line[]; now: number; load: () => Promise<MemoryEntry[]>; rng?: () => number; /** 只是預覽：不排日子、不抽，已經想起的那件照帶 */ peek?: boolean }): Promise<MemoryEntry | null> {
    const { characterId, history, now, load, rng = Math.random } = input;
    if (!LIFELIKE.randomRecall) return null;
    const spark = readAll()[characterId]?.spark;
    if (input.peek && !(spark?.id !== undefined && now < (spark.until ?? 0))) return null;
    const later = (days: number) => now + days * DAY_MS;
    // 剛開始用、或手機日期被調過：先排一個日子，不馬上來
    if (!spark || !input.peek && spark.next > later(SPARK_EVERY_DAYS + SPARK_EXTRA_DAYS + 1)) { save(characterId, state => ({ ...state, spark: { next: later(1 + rng() * SPARK_EXTRA_DAYS) } })); return null; }
    const holding = spark.id !== undefined && now < (spark.until ?? 0);
    if (!holding && now < spark.next) return null;
    // 她正在難過，不是時候
    const hers = history.filter(line => speechOf(line, "user")).slice(-4).map(line => spokenText(line.content)).join("\n").replace(/笑死/g, "");
    if (HEAVY.test(hers)) return null;
    const pool = withoutResting(characterId, sparkCandidates(characterId, await load(), now), {}, now);
    if (holding) return pool.find(entry => entry.id === spark.id) ?? null;
    if (!pool.length) { save(characterId, state => ({ ...state, spark: { next: later(1) } })); return null; }
    const zone = zoneOf(characterId), yearly = pool.filter(entry => onThisDay(entry, now, zone)), from = yearly.length ? yearly : pool;
    const picked = from[Math.min(from.length - 1, Math.floor(rng() * from.length))];
    save(characterId, state => ({ ...state, spark: { next: later(SPARK_EVERY_DAYS + rng() * SPARK_EXTRA_DAYS), id: picked.id, until: now + SPARK_HOLD_MS } }));
    return picked;
}
export const sparkBlock = (line: string): string => `【你剛好想起的一件舊事】\n${line}\n（這是你自己想到的，對方沒有問：有合適的話頭才順口說，沒有就不提。禁止硬轉話題，禁止補上沒寫的細節。）`;
