// lib/memory-duplicates.ts — 「重複的記憶」清單：把已經存著、講同一件事的長期記憶找出來，算好併完會變成什麼樣子。
// 只在本機比（文字、日期、已經存著的向量），不呼叫模型，也不改任何資料；要不要併由她決定。
// 分不清就不列：日期、人、金額、否定、取消對不上的不算同一件（repeatClash、detailsClash）。純函式。

import { isBox } from "./memory-boxes";
import { isAnotherTime, memoryEventDateKey, RECUR_AFTER_DAYS } from "./memory-event-time";
import { isUserMemory } from "./memory-patch";
import { newDetails, repeatClash, upcomingDays, type RepeatNames, type RepeatSide } from "./memory-repeat";
import { hopeStateOf, isPinned, unresolvedStateOf } from "./memory-rooms";
import { detailsClash, saysDifferentThing } from "./memory-same-thing";
import { DUPLICATE_SIMILARITY, MEMORY_ITEM_MAX_CHARS, normalizeForDedup } from "./memory-scoring";
import { AGREED, contradicts, sharedLength } from "./memory-stance";
import { isNearDuplicateText } from "./memory-text-dedupe";
import type { MemoryEntry } from "./memory-types";

export type DuplicateContext = { names: RepeatNames; timeZone: string; now: number };
export type DuplicatePlan = {
    /** 留下來的那條（原本的樣子） */
    kept: MemoryEntry;
    /** 併進去的，照順序；added 是接在後面的字，沒有新的細節就是空的 */
    merged: Array<{ entry: MemoryEntry; added: string }>;
    /** 併完那條的字 */
    content: string;
};

/** 兩條的順序不影響 */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

const older = (a: MemoryEntry, b: MemoryEntry) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0) || (a.id < b.id ? -1 : 1);

/**
 * 併完會變成什麼樣子：留她親手寫或改過的，再來是貼著便利貼的，不然留最早記下的；那條的字不動，後面接「補充」。
 * 併了會丟東西的回 null：有兩條都是她寫的、她寫的那條需要補字、便利貼不在留下的那條、併完太長。
 */
export function planDuplicateMerge(members: readonly MemoryEntry[], context: Pick<DuplicateContext, "names" | "now">): DuplicatePlan | null {
    if (members.length < 2) return null;
    const rank = (entry: MemoryEntry) => (isUserMemory(entry) ? 2 : 0) + (isPinned(entry, context.now) ? 1 : 0);
    const [kept, ...rest] = [...members].sort((a, b) => rank(b) - rank(a) || older(a, b));
    if (rest.some(entry => rank(entry) > 0)) return null;
    let content = kept.content;
    const merged: DuplicatePlan["merged"] = [];
    for (const entry of rest) {
        const details = newDetails(entry.content.replace(/\n補充：/g, "\n"), content, context.names).replace(/\s*\n\s*/g, " ");
        if (details && isUserMemory(kept)) return null;
        const added = details ? `\n補充：${details}` : "";
        content += added;
        if (content.length > MEMORY_ITEM_MAX_CHARS) return null;
        merged.push({ entry, added });
    }
    return { kept, merged, content };
}

/** 可以拿來比的：事件盒和盒裡的、消化過的、心得、群聊話題、糾正過的、已經過去或有結果的都不列 */
export function canCompare(entry: MemoryEntry): boolean {
    const meta = entry.metadata ?? {};
    return entry.type === "long_term" && entry.content.trim().length > 0 && !isBox(entry)
        && !meta.boxId && !meta.past && !meta.digestedInto && !meta.digestedAt && !meta.corrections
        && meta.origin !== "digest" && meta.origin !== "group_topic"
        && (meta.room !== "hopes" || ["active", "anchor"].includes(hopeStateOf(entry)));
}

/** 約的時候常寫、看不出是哪件事的字 */
const COMMON = /一起|說好|約好|約定|答應|期待|我們|自己|[我你妳您她他了的會要想去來到和跟與陪在等也都就又還很]/g;
/** 「還我、還給她」是歸還；別的比對把「還」當成沒意思的字，借和還會看成同一件 */
const RETURNED = /還(?:給|[我你妳他她])/;
const VISIT = /找我|來我(?:家|這)|見面/;
/** 整句大多一樣、卻有幾個字換掉：多半是換了一樣東西 */
const MOSTLY_SAME = 0.5;

type Side = RepeatSide & { entry: MemoryEntry; key: string; /** 每兩個相鄰的字；grams 不含兩個人的名字 */ all: Set<string>; grams: Set<string>; ahead: number[]; unit: Float32Array | null };

/** 先把長度除好，之後每兩條只要乘一次 */
function unitVector(vector: number[] | undefined): Float32Array | null {
    const size = Math.sqrt((vector ?? []).reduce((sum, value) => sum + value * value, 0));
    return vector && size ? Float32Array.from(vector, value => value / size) : null;
}
const gramsOf = (text: string) => { const chars = Array.from(normalizeForDedup(text)); return new Set(chars.slice(1).map((char, i) => chars[i] + char)); };
/** 兩條的字詞有多少比例一樣（照比較長的那條算） */
function overlap(a: Side, b: Side): number {
    let hit = 0;
    for (const gram of a.all) if (b.all.has(gram)) hit++;
    return hit / Math.max(1, a.all.size, b.all.size);
}
/** 跟 cosine 一樣；長度不同（換過向量模型）的不比 */
function similarity(a: Float32Array | null, b: Float32Array | null): number {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot;
}

function sideOf(entry: MemoryEntry, { names, timeZone }: DuplicateContext): Side {
    const side: RepeatSide = {
        content: entry.content,
        day: memoryEventDateKey(entry, timeZone),
        entities: Array.isArray(entry.metadata?.entities) ? entry.metadata.entities.map(String) : [],
    };
    const planned = entry.category === "promise" || entry.metadata?.room === "hopes" || AGREED.test(entry.content);
    return { ...side, entry, key: normalizeForDedup(entry.content), all: gramsOf(entry.content), grams: gramsOf(withoutNames(entry.content, names, "")), ahead: upcomingDays(side, planned), unit: unitVector(entry.embedding) };
}
const withoutNames = (text: string, names: RepeatNames, to: string) => [names.user, names.character].filter(Boolean).reduce((out, name) => out.split(name).join(to), text);

/** 都是那天之前記下的、講的是同一天、同一件事：「12/31 她來找我看煙火」換著說法記了好幾次 */
function samePlan(a: Side, b: Side, names: RepeatNames): boolean {
    if (!a.ahead.some(day => b.ahead.includes(day))) return false;
    if (VISIT.test(a.content) && VISIT.test(b.content)) return true;
    const bare = (text: string) => withoutNames(text, names, "，").replace(COMMON, "，");
    return sharedLength(bare(a.content), bare(b.content)) >= 3;
}

/** 有地方對不上：不能放在同一組 */
function differs(a: Side, b: Side, { names, timeZone }: DuplicateContext): boolean {
    const x = a.entry, y = b.entry;
    if (Boolean(x.metadata?.fiction) !== Boolean(y.metadata?.fiction) || (x.metadata?.howKnown === "joke") !== (y.metadata?.howKnown === "joke")) return true;
    if (unresolvedStateOf(x) !== unresolvedStateOf(y)) return true;
    // 已經做過的事隔幾天又做一次不是同一次；沒分類的照經歷算。講的是同一個還沒到的日子就不看隔幾天
    if (!a.ahead.some(day => b.ahead.includes(day))) {
        const event = (entry: MemoryEntry) => ({ content: entry.content, category: entry.category ?? "experience" });
        if (isAnotherTime(event(x), a.day, y, timeZone) || isAnotherTime(event(y), b.day, x, timeZone)) return true;
    }
    if (RETURNED.test(a.content) !== RETURNED.test(b.content)) return true;
    if (repeatClash(a, b, names) || repeatClash(b, a, names) || detailsClash(a.content, b.content)) return true;
    const people = { user: names.user, she: names.she };
    return contradicts(a.content, { text: b.content, speaker: "him" }, people) !== "" || contradicts(b.content, { text: a.content, speaker: "him" }, people) !== "";
}

/** 看起來在講同一件事（還沒看有沒有對不上）。shared 是兩條有幾個字詞一樣，先擋掉差很多的 */
function alike(a: Side, b: Side, { names }: DuplicateContext, shared = Infinity): boolean {
    if (a.key === b.key) return true;
    const similar = similarity(a.unit, b.unit) >= DUPLICATE_SIMILARITY || samePlan(a, b, names);
    if (!similar && shared < Math.max(a.grams.size, b.grams.size) * 0.3) return false;
    const self = names.user ? [names.user] : [];
    const close = overlap(a, b) >= MOSTLY_SAME;
    const says = (one: Side, other: Side) => !saysDifferentThing(one.content, other.content, self);
    if (close) {
        const gap = Math.abs(Date.parse(a.day) - Date.parse(b.day)) / 86_400_000;
        if (gap <= RECUR_AFTER_DAYS && ((isNearDuplicateText(a.content, b.content) && says(a, b)) || (isNearDuplicateText(b.content, a.content) && says(b, a)))) return true;
    }
    return similar && (!close || says(a, b) || says(b, a) || !newDetails(a.content, b.content, names) || !newDetails(b.content, a.content, names));
}

/** 兩條算不算同一件事 */
export function isSameMemory(a: MemoryEntry, b: MemoryEntry, context: DuplicateContext): boolean {
    const x = sideOf(a, context), y = sideOf(b, context);
    return canCompare(a) && canCompare(b) && alike(x, y, context) && !differs(x, y, context);
}

const breathe = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * 找出每一組重複的記憶，最近記下的在前。notSame 是她說過「不是同一件」的（pairKey）。
 * 記憶多時會分段做，畫面不會卡住；stopped 回 true 就不再往下找。
 */
export async function findDuplicateGroups(entries: readonly MemoryEntry[], context: DuplicateContext, notSame: ReadonlySet<string> = new Set(), stopped: () => boolean = () => false): Promise<MemoryEntry[][]> {
    let since = Date.now();
    const pause = async () => { if (Date.now() - since > 12) { await breathe(); since = Date.now(); } };
    const sides: Side[] = [];
    for (const entry of entries.filter(canCompare).sort(older)) { sides.push(sideOf(entry, context)); await pause(); }
    // 先挑有字詞一樣的再細看，不用每兩條都比
    const byGram = new Map<string, number[]>(), byKey = new Map<string, number[]>();
    sides.forEach((side, i) => {
        for (const gram of side.grams) { const list = byGram.get(gram); if (list) list.push(i); else byGram.set(gram, [i]); }
        const list = byKey.get(side.key);
        if (list) list.push(i); else byKey.set(side.key, [i]);
    });
    const barred = (i: number, j: number) => notSame.has(pairKey(sides[i].entry.id, sides[j].entry.id));
    const verdicts = new Map<string, boolean>();
    const clash = (i: number, j: number) => {
        const key = i < j ? `${i},${j}` : `${j},${i}`;
        if (!verdicts.has(key)) verdicts.set(key, barred(i, j) || differs(sides[i], sides[j], context));
        return verdicts.get(key)!;
    };
    const near: number[][] = sides.map(() => []);
    for (let i = 0; i < sides.length; i++) {
        if (stopped()) return [];
        const shared = new Map<number, number>();
        for (const gram of sides[i].grams) for (const j of byGram.get(gram)!) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
        for (const j of byKey.get(sides[i].key)!) if (j > i) shared.set(j, Infinity);
        for (const [j, count] of shared) {
            if (count < 2 || barred(i, j)) continue;
            if (alike(sides[i], sides[j], context, count) && !clash(i, j)) { near[i].push(j); near[j].push(i); }
            await pause();
        }
        await pause();
    }
    const used = new Set<number>(), groups: MemoryEntry[][] = [];
    for (let i = 0; i < sides.length; i++) {
        if (used.has(i)) continue;
        const group = [i];
        // 要跟組裡至少一條像、跟每一條都沒有對不上，而且併得起來
        for (let at = 0; at < group.length; at++) for (const j of near[group[at]]) {
            if (used.has(j) || group.includes(j) || group.some(member => clash(member, j))) continue;
            if (!planDuplicateMerge([...group, j].map(index => sides[index].entry), context)) continue;
            group.push(j);
        }
        if (group.length < 2) continue;
        for (const index of group) used.add(index);
        groups.push(group.map(index => sides[index].entry).sort(older));
        await pause();
    }
    const latest = (group: MemoryEntry[]) => Math.max(...group.map(entry => Date.parse(entry.createdAt) || 0));
    return groups.sort((a, b) => latest(b) - latest(a));
}
