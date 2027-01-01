// lib/memory-injector.ts
// Formats long-term memory entries into injectable prompt text.

import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { memoryCategoryLabel } from "./memory-types";
import { loadCharacters } from "./character-storage";
import { memoryTimeRange } from "./memory-recall-query";
import { isDateKey, memoryEventDateKey, memoryEventIso } from "./memory-event-time";
import { boxMemberIds, boxTitle, integratedIdsOf, isBox } from "./memory-boxes";
import { coverage } from "./memory-cognition";
import { detailsClash } from "./memory-same-thing";
import { contentChangedAt, isUserMemory } from "./memory-patch";
import { mustKeepMemory } from "./group-memory-cap";
import { compareTime } from "./time-order";
import { getSystemTimeZone } from "./character-time";
import { talkedNote } from "./memory-talked";
import { dayNote } from "./date-anchors";
import { HOW_KNOWN_RULE, currentContent, howKnownNote } from "./memory-how-known";
import { sentNoteOf } from "./memory-sent-notes";
import { QUOTE_RULE } from "./memory-said";
import { FADED_NOTE, FADED_RULE, gistOf, isFaded, roughAge } from "./memory-lifelike";
import { quietFor } from "./rested-text";
import { formerNamesIn } from "./former-names";
import { resolveUserIdentity } from "./settings-storage";

const DAY_MS = 86_400_000;

/** 某個時間在指定時區是哪一天（年、月、日）。時區無效就用本機。 */
function zonedYmd(time: number, timeZone?: string): { y: number; m: number; d: number } {
    try {
        const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(time));
        const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
        return { y: get("year"), m: get("month"), d: get("day") };
    } catch {
        const date = new Date(time);
        return { y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate() };
    }
}

/**
 * 記憶的日期標籤：相對＋絕對，例如「3 週前（11/30）」「昨天（12/21）」「去年以前寫年份（2024/11/30）」。
 * 用記下的那段時間的結束日；日子照角色那邊的時區算。
 */
export function memoryDateLabel(entry: MemoryEntry, now: number, timeZone?: string): string {
    const span = typeof entry.metadata?.timeSpan === "string" ? entry.metadata.timeSpan : "";
    // 搬家來的、沒寫日期的：建立時間是搬家那天，不是事情發生的那天
    if (!span && entry.metadata?.origin === "import") return "搬來的舊事";
    const range = memoryTimeRange(entry);
    if (!range) return "";
    // 事件盒的 timeSpan 是盒裡記憶事情發生的起訖（見 boxTimeSpan），不看整合或更新的時間，免得整合完變成「今天」
    const b = zonedYmd(now, timeZone);
    // 只寫日期的（搬家來的）就是那一天，不換時區
    const lastDay = span.split("~").pop()!.trim();
    const dateOnly = isDateKey(lastDay) ? lastDay.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
    const a = dateOnly
        ? { y: Number(dateOnly[1]), m: Number(dateOnly[2]), d: Number(dateOnly[3]) }
        : zonedYmd(Math.min(range.end, now), timeZone);
    return dayLabel(a, b);
}

function dayLabel(a: { y: number; m: number; d: number }, b: { y: number; m: number; d: number }): string {
    const days = Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / DAY_MS);
    const absolute = a.y === b.y ? `${a.m}/${a.d}` : `${a.y}/${a.m}/${a.d}`;
    // 還沒到的日子只寫日期，不叫今天
    if (days < 0) return absolute;
    const relative = days === 0 ? "今天" : days === 1 ? "昨天" : days < 7 ? `${days} 天前`
        : days < 30 ? `${Math.floor(days / 7)} 週前` : days < 365 ? `${Math.floor(days / 30)} 個月前` : `${Math.floor(days / 365)} 年前`;
    return `${relative}（${absolute}）`;
}

function characterTimeZone(entry: MemoryEntry | undefined): string | undefined {
    if (!entry) return undefined;
    try {
        return loadCharacters().find(character => character.id === entry.characterId)?.timeZone || undefined;
    } catch {
        return undefined;
    }
}

/** 記憶裡寫的是改名前的名字：註明是同一個人，不然會當成別人。沒有舊名字就不加 */
function renamedNote(lines: readonly string[], characterId: string): string[] {
    try {
        const found = formerNamesIn(lines.join("\n"), loadCharacters(), resolveUserIdentity(characterId, "chat"));
        return found.length ? [`（${found.map(({ was, now }) => `「${was}」是${now}以前的名字`).join("，")}，是同一個人，不是別人。）`] : [];
    } catch { return []; }
}

/**
 * Format long-term memories for prompt injection.
 * The service layer already handles token-budget filtering,
 * so this just formats the selected entries.
 */
export function formatLongTermMemories(memories: MemoryEntry[], options: { now?: number; timeZone?: string | null; /** 群聊不寫哪天聊到的：那可能是私下聊的 */ talked?: boolean } = {}): string {
    if (memories.length === 0) return "";
    const now = options.now ?? Date.now();
    const timeZone = options.timeZone === undefined ? characterTimeZone(memories[0]) : options.timeZone ?? undefined;

    // 只在講「她叫我別提」的句子不送；整條都是的就不列（存著的不動）
    const quiet = quietFor(memories[0].characterId);

    const line = (entry: MemoryEntry) => {
        const content = quiet(currentContent(entry));
        if (!content && entry.content) return "";
        // 事件盒帶標題；每條帶日期（相對＋絕對），讓角色知道是多久以前的事
        const label = isBox(entry) ? `事件：${boxTitle(entry)}` : memoryCategoryLabel(entry.category);
        // 很久以前的小事只剩大概：不寫確切日期，也不附算好的日子
        if (isFaded(entry)) return `${label ? `[${label}] ` : ""}${roughAge(entry, now)} ${gistOf(content)}${howKnownNote(entry)}${FADED_NOTE}${sentNoteOf(entry)?.text ?? ""}${sentNoteOf(entry)?.quote ?? ""}`;
        const date = memoryDateLabel(entry, now, timeZone);
        const head = [label ? `[${label}]` : "", date].filter(Boolean).join(" ");
        // 記憶裡的「明天」是記下那天的明天：附上真正的日期，免得每天都當成明天。盒是好幾天整合的，不附
        const days = isBox(entry) || entry.metadata?.origin === "import" ? "" : dayNote(currentContent(entry), new Date(memoryEventIso(entry)), new Date(now), timeZone || getSystemTimeZone());
        return `${head ? `${head} ` : ""}${content}${howKnownNote(entry)}${days}${options.talked === false || isBox(entry) ? "" : talkedNote(entry, timeZone || getSystemTimeZone(), iso => dayLabel(zonedYmd(Date.parse(iso), timeZone), zonedYmd(now, timeZone)))}${sentNoteOf(entry)?.text ?? ""}${sentNoteOf(entry)?.quote ?? ""}`;
    };
    const lines: string[] = [];
    for (const group of groupRecalledMemories(memories, timeZone || getSystemTimeZone())) {
        const top = line(group.entry);
        if (top) lines.push(`- ${top}`);
        for (const member of group.details) {
            const text = line(member);
            if (text) lines.push(`${top ? "  " : ""}- 當時記下：${text}`);
        }
    }
    const renamed = renamedNote(lines, memories[0].characterId);
    if (memories.some(entry => sentNoteOf(entry)?.quote)) lines.push(QUOTE_RULE);
    if (memories.some(howKnownNote)) lines.push(HOW_KNOWN_RULE);
    if (lines.some(text => text.includes(FADED_NOTE))) lines.push(FADED_RULE);
    return [...lines, ...renamed].join("\n");
}

/**
 * 接在想起的記憶後面：怎麼用，不是有哪些。沒有這段時模型看到一條條帶日期的清單，容易照唸或整段複述。
 * 日期照留在每一條前面，讓他分得出剛發生還是很久以前。
 */
export const MEMORY_USE_NOTE = [
    "（這些是你心裡本來就知道的事，不是要交代的資料：",
    "- 裡面的「我」就是你自己，「對方」是正在跟你說話的人，寫到名字的就是那個人。禁止把誰對誰做的事對調。",
    "- 禁止條列、報日期、整段複述；聊到相關的，用你自己的話帶到一點就好，沒關係就不要提。對方問是哪一天，才說日期。",
    "- 禁止每次都拿同一件舊事出來講：最近聊天裡已經說過的，換別的，或聊現在的事。",
    "- 每條前面的時間是給你分新舊的：剛發生的當近況接著聊，隔很久的當往事講，禁止把往事說成剛剛的事。",
    "- 後來改了、取消了、已經做完的，以最新的為準；禁止再催、再約，或當成還沒做的事提起。）",
].join("\n");

/** 群聊版：每位成員各有自己的記憶，規則整個群只放一次 */
export const GROUP_MEMORY_USE_NOTE = [
    "### 各成員想起的事怎麼用",
    "- 成員區塊裡的記憶只有那位成員自己知道：禁止讓別的成員知道、接話或附和；其中私下聊到的，禁止在群裡說出來或暗示，本人自己在群裡說起才接。",
    "- 記憶裡的「我」是那位成員自己，「對方」是使用者，寫到名字的就是那個人。禁止把誰對誰做的事對調。",
    "- 禁止條列、報日期、整段複述；聊到相關的，用那位成員自己的話帶到一點就好，沒關係就不要提。",
    "- 禁止每次都拿同一件舊事出來講；群裡最近已經說過的，換別的或聊現在的事。",
    "- 剛發生的當近況，隔很久的當往事；後來改了、取消了、已經做完的，以最新的為準，禁止再催、再約。",
].join("\n");

const normalized = (text: string) => text.replace(/\s+/g, "").trim();

const clausesOf = (text: string) => text.split(/[，,。；;！!？?\n]/).map(part => part.trim()).filter(Boolean);
/** 盒的經過已經把這條寫進去了：寫的時候讀過它、之後沒改過，而且要記住的那幾句（約定、過敏、不要提的）經過裡都有 */
function toldByBox(entry: MemoryEntry, box: MemoryEntry): boolean {
    const at = typeof box.metadata?.integratedAt === "string" ? box.metadata.integratedAt : box.updatedAt ?? "";
    if (!box.content?.trim() || !(Number(box.metadata?.integratedCount ?? 0) > 0) || !integratedIdsOf(box).includes(entry.id)) return false;
    if (!at || compareTime(contentChangedAt(entry), at) > 0 || sentNoteOf(entry)?.text || isUserMemory(entry)) return false;
    const story = normalized(box.content), text = currentContent(entry);
    const named = (clause: string) => mustKeepMemory({ ...entry, category: undefined, content: clause }, [], 0) || PROMISE.test(clause);
    // 分類是約定、字裡又看不出是哪一句：整條都要對
    const must = clausesOf(text).filter(named), check = must.length || entry.category !== "promise" ? must : clausesOf(text);
    return check.every(clause => story.includes(normalized(clause)) || (coverage(clause, box.content) >= TOLD_COVERAGE && !detailsClash(clause, box.content, { strict: true })));
}
const PROMISE = /約|答應|說好|保證|承諾|下次|以後|記得|禁止|不要|不准|不可以|別再/;
const TOLD_COVERAGE = 0.8;

/**
 * 想起的記憶放進提示詞前整理一次（只影響這次怎麼寫，不改想起了哪些、不改存的東西）：
 * - 同一條（同 id）或內容完全一樣的只寫一次
 * - 事件盒和盒裡的記憶一起被想起時，盒裡的記憶縮排接在盒那一行底下，同一件事只寫成一項；
 *   經過是讀過那條寫成的就省掉；裡面有經過沒寫到的約定、過敏、不要提的，那條照留
 * - 盒沒被想起的成員照一般一行寫
 */
export function groupRecalledMemories(memories: MemoryEntry[], timeZone = getSystemTimeZone()): Array<{ entry: MemoryEntry; details: MemoryEntry[] }> {
    const seenIds = new Set<string>();
    const seenContent = new Set<string>();
    const unique: MemoryEntry[] = [];
    for (const entry of memories) {
        const text = normalized(entry.content ?? "");
        // 同一句話但是不同天的經歷（又發生一次）：各寫各的；哪一天照角色那邊的日子
        const content = text && (entry.category === "experience" || entry.category === "emotion") ? `${text}|${memoryEventDateKey(entry, timeZone)}` : text;
        if (seenIds.has(entry.id) || (content && seenContent.has(content))) continue;
        seenIds.add(entry.id);
        if (content) seenContent.add(content);
        unique.push(entry);
    }
    const boxOfMember = new Map<string, MemoryEntry>();
    for (const box of unique) {
        if (!isBox(box)) continue;
        for (const id of boxMemberIds(box)) if (!boxOfMember.has(id)) boxOfMember.set(id, box);
    }
    const boxById = new Map(unique.filter(isBox).map(box => [box.id, box]));
    const groups: Array<{ entry: MemoryEntry; details: MemoryEntry[] }> = [];
    const groupOfBox = new Map<string, { entry: MemoryEntry; details: MemoryEntry[] }>();
    const pending = new Map<string, MemoryEntry[]>();
    for (const entry of unique) {
        if (isBox(entry)) {
            const group = { entry, details: pending.get(entry.id) ?? [] };
            groups.push(group);
            groupOfBox.set(entry.id, group);
            continue;
        }
        const box = boxOfMember.get(entry.id) ?? boxById.get(String(entry.metadata?.boxId ?? ""));
        if (!box) {
            groups.push({ entry, details: [] });
            continue;
        }
        const content = normalized(entry.content ?? "");
        // 盒的經過已經包含這一整句，沒有多的資訊；寫經過時已經讀過它的，也不再印一次
        if (content && normalized(box.content ?? "").includes(content)) continue;
        if (toldByBox(entry, box)) continue;
        const group = groupOfBox.get(box.id);
        if (group) group.details.push(entry);
        else pending.set(box.id, [...(pending.get(box.id) ?? []), entry]);
    }
    return groups;
}

/** 多人劇情最多替幾位其他在場角色想起記憶。 */
export const OTHER_MEMORY_MAX_CHARACTERS = 4;

/** 其他在場角色每人最多想起幾條（多人同場時每個角色照一般的條數各自想起，最多 15 條） */
export const OTHER_MEMORY_MAX_ITEMS = 15;
/** 每位其他在場角色的便利貼和約定最多幾 token */
export const OTHER_PROMISE_BUDGET = 400;
/** 其他在場角色每人至少分到的 token 預算 */
export const OTHER_MEMORY_MIN_BUDGET = 300;

/**
 * 其他在場角色想起記憶用的設定：條數照記憶設定（最多 15 條）；
 * token 預算合計不超過主角色的預算，平分給每個人，每人至少 300。人數上限見 OTHER_MEMORY_MAX_CHARACTERS。
 */
export function otherMemoryConfig(config: MemoryConfig, count: number): MemoryConfig {
    const share = Math.floor(config.longTermTokenBudget / Math.max(1, count));
    return {
        ...config,
        longTermRecallLimit: Math.min(OTHER_MEMORY_MAX_ITEMS, config.longTermRecallLimit),
        longTermTokenBudget: Math.max(OTHER_MEMORY_MIN_BUDGET, share),
    };
}

/** 多人劇情：其他在場角色各自想起的事，每人一小段。 */
export function formatOtherCharacterMemories(list: Array<{ name: string; memories: MemoryEntry[]; timeZone?: string; /** 他自己的便利貼和約定 */ promises?: MemoryEntry[] }>, now = Date.now()): string {
    const blocks = list
        .filter(item => item.memories.length > 0 || item.promises?.length)
        .map(item => `【${item.name}】\n${[item.promises?.length ? formatCoreMemories(item.promises, now) : "", item.memories.length ? formatLongTermMemories(item.memories, { now, timeZone: item.timeZone ?? null }) : ""].filter(Boolean).join("\n")}`);
    return blocks.length ? `# 其他在場角色記得的事\n各自只知道自己記得的，不要互相轉述：\n${blocks.join("\n")}` : "";
}

const RELATIVE_DAY = /明天|明早|明晚|後天|大後天|(?:下下|下|這|本)(?:個)?(?:週|星期|禮拜)[一二三四五六日天]/;
/** 核心記憶、常駐認知裡的「明天」：有可信日期就附真正的日期；好幾天整合起來、說不準是哪天寫的，寫明時間不明。只改送出的文字。 */
function coreDayNote(entry: MemoryEntry, now: number): string {
    if (entry.id.startsWith("mem_pins_") || !RELATIVE_DAY.test(entry.content)) return "";
    const own = entry.metadata?.origin === "user_manual" || entry.id.includes("_manual_");
    const said = typeof entry.metadata?.eventDate === "string" ? entry.metadata.eventDate : own && !entry.metadata?.editedByUser ? entry.createdAt : "";
    const note = said ? dayNote(entry.content, new Date(said), new Date(now), characterTimeZone(entry) || getSystemTimeZone()) : "";
    return note || "（裡面的「明天」「下週」是以前寫的，時間不明，禁止當成從今天算）";
}

export function formatCoreMemories(memories: MemoryEntry[], now = Date.now()): string {
    if (memories.length === 0) return "";

    const quiet = quietFor(memories[0].characterId);
    const lines: string[] = [];
    for (const entry of memories) {
        const content = quiet(currentContent(entry));
        if (content || !entry.content) lines.push(`- ${content}${coreDayNote(entry, now)}`);
    }
    return [...lines, ...renamedNote(lines, memories[0].characterId)].join("\n");
}
