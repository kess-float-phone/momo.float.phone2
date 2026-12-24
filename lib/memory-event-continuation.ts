// lib/memory-event-continuation.ts
// 接著聊之前的事：使用者這句話像是在接一件進行中的事（「那個考試過了！」「她又來了」），
// 而最近幾則對話裡又找不到在說什麼時，用本機的輕量索引去事件盒找那件事。
// - 判斷和查找都在本機：不呼叫模型、不算向量
// - 只把分數過門檻的盒加進候選，而且只是墊高分數，仍跟一般想起的記憶一起排，不保證入選
// - 索引在閒置時建、盒沒變就沿用（最多記住 2 個角色）；回覆時還沒建好就跳過，不當場建
// 純函式為主，只有索引快取是模組內的狀態。

import type { MemoryEntry } from "./memory-types";
import { boxMemberIds, boxTitle, isBox, tellsBoxStory } from "./memory-boxes";

// ── 判斷是不是在接著說 ─────────────────────────────────

/** 分數到這裡才算在接著說 */
export const CONTINUATION_THRESHOLD = 0.62;

const REFERENCE_RE = /(?:那個|那个|這個|这个|那些|這些|这些|那件事|這件事|这件事|之前那|之前的|還是那|还是那|這樣|这样|那樣|那样|怎麼又|怎么又|果然|又來|又来|又是|後來呢|后来呢|結果呢|结果呢|然後呢|然后呢|\bta\b|她|他|它)/iu;
const RESULT_RE = /(?:過了|过了|通過了|通过了|成了|沒成|没成|成功了|失敗了|失败了|好了|搞定了|結束了|结束了|出來了|出来了|到了|來了|来了|走了|沒了|没了|贏了|赢了|輸了|输了|批了|拒了|錄取了|录取了|掛了|挂了|崩了|修好了|辦好了|办好了)[!！?？。…~～]*$/u;
const RESULT_ROOT_RE = /(?:通過|通过|成功|失敗|失败|搞定|結束|结束|出來|出来|錄取|录取|修好|辦好|办好|沒成|没成|過|过|成|贏|赢|輸|输|批|拒|掛|挂|崩)/u;
const ANCHOR_NOUNS = "考試|考试|成績|成绩|面試|面试|申請|申请|審核|审核|專案|项目|計畫|计划|文件|方案|報告|报告|論文|论文|比賽|比赛|證書|证书|駕照|驾照|訂單|订单|包裹|快遞|快递|手術|手术|檢查|检查|作業|作业|任務|任务|帳號|账号|照片|影片|视频|合約|合同|工作|學校|学校|公司|醫院|医院|課程|课程|活動|活动|會議|会议|行程|車票|车票|機票|机票|房子|租約|租约|offer";
const ANCHOR_RE = new RegExp(`(?:${ANCHOR_NOUNS})`, "giu");
const QUOTED_RE = /[「『《“"【]([^」』》”"】]{2,40})[」』》”"】]/gu;
const LATIN_RE = /[A-Za-z][A-Za-z0-9._-]{1,30}|\d{2,}(?:[-/.年月日號号]\d{1,4})*/gu;
const DETERMINED_RE = /(?:這個|这个|那個|那个|這份|这份|那份|這場|这场|那場|那场|這次|这次|那次|那件|這件|这件)([\p{Script=Han}]{2,6}?)(?=$|[，,。！？!?、\s]|給|给|發|发|交|放|拿|做|改|刪|删|傳|传|提|處|处|完|好|壞|坏|成|過|过|的|呢|了)/gu;
const ARGUMENT_RE = /(?:我|你|他|她|它|[\p{Script=Han}]{2,8})(?:今天|昨天|剛才|刚才|已經|已经|終於|终于|後來|后来|又)?把.{2,24}(?:給|给|發給|发给|交給|交给|放到|拿到|提交|處理|处理|改完|刪掉|删掉|傳給|传给)/u;
const LOCATION_ACTION_RE = /(?:去|來|来|到|在)[\p{Script=Han}]{2,10}(?:開會|开会|出差|上班|上課|上课|考試|考试|面試|面试|見面|见面|辦事|办事|學習|学习|工作)/u;
const COMPETING_RE = /(?:和|跟|還是|还是|或者|或是|以及|、|分別|分别|兩個|两个|幾個|几个)/u;

function clamp01(value: number): number {
    return Math.max(0, Math.min(1, value));
}

function meaningfulLength(text: string): number {
    return Array.from(text.replace(/[\s\p{P}\p{S}]/gu, "")).length;
}

/** 句子裡具體的東西：常見事物名、引號裡的、英數字、「那個 X」的 X。 */
export function continuationAnchors(text: string): string[] {
    const anchors = new Set<string>();
    for (const m of text.matchAll(ANCHOR_RE)) anchors.add(m[0].toLowerCase());
    for (const m of text.matchAll(QUOTED_RE)) anchors.add(m[1].trim().toLowerCase());
    for (const m of text.matchAll(LATIN_RE)) anchors.add(m[0].toLowerCase());
    for (const m of text.matchAll(DETERMINED_RE)) anchors.add(m[1].toLowerCase());
    return [...anchors];
}

export type ContinuationQuery = { text: string; weight: number };
export type ContinuationAnalysis = {
    /** 0～1：這句話要靠前情才聽得懂的程度 */
    score: number;
    continuing: boolean;
    /** 要拿去事件盒查的字（只有 continuing 時才有） */
    queries: ContinuationQuery[];
};

type HistoryLike = { role: string; content: string; mediaType?: string; isRetracted?: boolean };

function isText(msg: HistoryLike): boolean {
    if (msg.isRetracted || (msg.mediaType && msg.mediaType !== "quote")) return false;
    const text = msg.content?.trim() ?? "";
    return Boolean(text) && !/^data:/.test(text);
}

/**
 * 看使用者最後連續說的那幾則，是不是在接一件進行中的事。
 * 分數由幾個信號加總：短、缺主詞受詞、像在報結果、有「那個／她」這種指代、自己說不清楚、最近幾則也沒提到是什麼；
 * 句子裡已經有明確的東西則扣分。過門檻、而且最近幾則對話裡找不到明確對象，才算在接著說。
 */
export function analyzeContinuation(history: readonly HistoryLike[], explicitEntity = false): ContinuationAnalysis {
    const none: ContinuationAnalysis = { score: 0, continuing: false, queries: [] };
    const messages = history.filter(isText);
    let end = messages.length - 1;
    if (end < 0 || messages[end].role !== "user") return none;
    let start = end;
    while (start > 0 && messages[start - 1].role === "user") start--;
    const current = messages.slice(start, end + 1).map(msg => msg.content.trim()).join("\n");
    const context = messages.slice(Math.max(0, start - 6), start).map(msg => msg.content.trim()).join("\n");
    if (!current) return none;

    const length = meaningfulLength(current);
    const anchors = continuationAnchors(current);
    const selfContained = ARGUMENT_RE.test(current) || LOCATION_ACTION_RE.test(current) || (anchors.length > 0 && length >= 7);
    const contextAnchors = continuationAnchors(context);
    const contextClear = contextAnchors.length > 0 && !(contextAnchors.length > 1 && COMPETING_RE.test(context));

    const result = RESULT_RE.test(current) ? 1 : RESULT_ROOT_RE.test(current) ? 0.45 : 0;
    const reference = REFERENCE_RE.test(current) ? 1 : 0;
    const entity = explicitEntity ? 1 : clamp01(anchors.length);
    const recent = contextClear ? 1 : contextAnchors.length > 0 ? 0.35 : 0;
    const bare = length <= 3 && result === 0 && reference === 0;
    const sufficiency = selfContained ? 1 : anchors.length > 0 ? 0.55 : bare ? 0.85 : length >= 10 ? 0.35 : 0.15;
    const shortness = clamp01((18 - length) / 16);
    const missing = selfContained ? 0 : 1;
    const score = clamp01(
        shortness * 0.22 + missing * 0.22 + result * 0.18 + reference * 0.18
        + (1 - sufficiency) * 0.16 + (1 - recent) * 0.12 - entity * 0.22,
    );
    const structural = missing >= 0.7 || reference >= 0.35 || sufficiency < 0.45;
    // 只有「好了」「到了」「來了」這種結果詞、沒指代也沒具體的東西：多半是日常回話，不算接著說
    const bareResult = result > 0 && reference === 0 && anchors.length === 0;
    if (score < CONTINUATION_THRESHOLD || contextClear || !structural || bareResult) return { score, continuing: false, queries: [] };
    // 查詢：句子裡具體的東西各一路（比重 1）；整句夠長（超過 4 個字）才另外一路（比重 0.7）
    const queries: ContinuationQuery[] = anchors.slice(0, 5).map(text => ({ text, weight: 1 }));
    if (length > WHOLE_QUERY_MIN_CHARS) queries.push({ text: current.slice(0, 200), weight: 0.7 });
    // 沒東西可查（例如只有「他呢」）就不查
    return { score, continuing: queries.length > 0, queries };
}

/** 整句要超過幾個字才拿去查 */
const WHOLE_QUERY_MIN_CHARS = 4;

// ── 事件盒輕量索引 ─────────────────────────────────────

/** 盒的分數至少要到這裡才加進候選 */
export const BOX_MATCH_THRESHOLD = 0.58;
export const MAX_CONTINUATION_BOXES = 4;

type FieldSource = "title" | "box_tag" | "box_story" | "member_tag" | "member_content";
/** bigrams：只收兩字一組（長文欄位，省記憶體） */
type Field = { source: FieldSource; compact: string; grams: Set<string>; bigrams: boolean; ceiling: number };
type BoxDoc = { boxId: string; representative: MemoryEntry; fields: Field[] };
export type BoxLightIndex = { docs: Map<string, BoxDoc>; postings: Map<string, Set<string>>; signature: string };
export type BoxCandidate = { boxId: string; entry: MemoryEntry; score: number; weight: number; source: FieldSource };

/** 各欄位的可信度上限：盒名最準，成員內文最鬆 */
const FIELD_CEILING: Record<FieldSource, number> = {
    title: 1,
    box_tag: 0.95,
    member_tag: 0.86,
    box_story: 0.76,
    member_content: 0.68,
};
/** 整合的經過最多收幾個字、成員內文最多收幾個字（都只收兩字一組） */
const STORY_INDEX_CHARS = 600;
const MEMBER_INDEX_CHARS = 120;
/** 成員內文至少要對上幾組字才算 */
const MEMBER_MIN_OVERLAP = 2;

const FILLER = ["那個", "那个", "這個", "这个", "那些", "這些", "这些", "事情", "之前", "以前", "後來", "后来", "然後", "然后", "結果", "结果",
    "怎麼", "怎么", "已經", "已经", "現在", "现在", "一下", "一個", "一个", "沒有", "没有", "可以", "就是", "什麼", "什么", "記得", "记得",
    "我們", "我们", "你們", "你们", "他們", "他们"];
/** 查詢時拿掉的結果詞（「過了」「到了」這種本身不指任何事） */
const RESULT_WORDS = ["通過了", "通过了", "成功了", "失敗了", "失败了", "搞定了", "結束了", "结束了", "出來了", "出来了", "錄取了", "录取了",
    "修好了", "辦好了", "办好了", "過了", "过了", "成了", "沒成", "没成", "好了", "到了", "來了", "来了", "走了", "沒了", "没了",
    "贏了", "赢了", "輸了", "输了", "批了", "拒了", "掛了", "挂了", "崩了"];
const FILLER_SET = new Set(FILLER);

function normalize(text: string): string {
    return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/gu, " ");
}

function strip(text: string, words: readonly string[]): string {
    let out = text;
    for (const word of words) out = out.split(word).join(" ");
    return out;
}

/** 切字：中文取 2～4 字一組（bigramsOnly 時只取兩字；整段夠短也收整段），英數字整個詞。 */
function grams(prepared: string, bigramsOnly = false): Set<string> {
    const out = new Set<string>();
    for (const chunk of prepared.split(/\s+/u).filter(Boolean)) {
        if (/\p{Script=Han}/u.test(chunk)) {
            const chars = Array.from(chunk);
            if (!bigramsOnly && chars.length >= 2 && chars.length <= 32) out.add(chunk);
            const maxSize = bigramsOnly ? 2 : Math.min(4, chars.length);
            for (let size = 2; size <= maxSize; size++) {
                for (let i = 0; i + size <= chars.length; i++) {
                    const gram = chars.slice(i, i + size).join("");
                    if (!FILLER_SET.has(gram)) out.add(gram);
                }
            }
        } else if (chunk.length >= 2 && !FILLER_SET.has(chunk)) {
            out.add(chunk);
        }
    }
    return out;
}

function field(source: FieldSource, text: string, bigrams = false): Field | null {
    const normalized = normalize(text);
    const compact = normalized.replace(/\s+/gu, "");
    if (!compact) return null;
    const g = grams(normalized, bigrams);
    return g.size ? { source, compact, grams: g, bigrams, ceiling: FIELD_CEILING[source] } : null;
}

/** 盒的代表：整合過的盒就是盒本身；還沒整合的用盒裡最重要（一樣重要取較新）的那條。 */
function representativeOf(box: MemoryEntry, members: MemoryEntry[], tells: boolean): MemoryEntry | undefined {
    if (tells) return box;
    return [...members].sort((a, b) => b.importance - a.importance || b.createdAt.localeCompare(a.createdAt))[0];
}

/** 索引的指紋：盒與成員的 id 和更新時間；一樣就沿用舊索引。 */
export function boxIndexSignature(entries: readonly MemoryEntry[]): string {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const parts: string[] = [];
    for (const box of entries) {
        if (!isBox(box)) continue;
        parts.push(`${box.id}@${box.updatedAt ?? box.createdAt}`);
        for (const id of boxMemberIds(box)) parts.push(`${id}@${byId.get(id)?.updatedAt ?? "-"}`);
    }
    return parts.join(",");
}

/**
 * 建索引：每盒收盒名、盒的標籤、成員的標籤（2～4 字一組），整合的經過前 600 字與成員內文前 120 字（只收兩字一組），
 * 再建「字 → 盒」的倒排。
 */
export function buildBoxLightIndex(entries: readonly MemoryEntry[]): BoxLightIndex {
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const docs = new Map<string, BoxDoc>();
    const postings = new Map<string, Set<string>>();
    for (const box of entries) {
        if (!isBox(box) || box.type !== "long_term") continue;
        const members = boxMemberIds(box).map(id => byId.get(id)).filter((e): e is MemoryEntry => Boolean(e && e.content.trim()));
        const tells = tellsBoxStory(box, byId);
        const representative = representativeOf(box, members, tells);
        if (!representative) continue;
        const fields: Field[] = [];
        const add = (source: FieldSource, text: string, bigrams = false) => { const f = field(source, text, bigrams); if (f) fields.push(f); };
        if (typeof box.metadata?.title === "string") add("title", box.metadata.title);
        else if (!tells) add("title", boxTitle(box));
        for (const tag of box.tags ?? []) add("box_tag", tag);
        if (tells) add("box_story", box.content.slice(0, STORY_INDEX_CHARS), true);
        for (const member of members) {
            for (const tag of member.tags ?? []) add("member_tag", tag);
            add("member_content", member.content.slice(0, MEMBER_INDEX_CHARS), true);
        }
        if (fields.length === 0) continue;
        docs.set(box.id, { boxId: box.id, representative, fields });
        for (const f of fields) {
            for (const gram of f.grams) {
                const set = postings.get(gram);
                if (set) set.add(box.id); else postings.set(gram, new Set([box.id]));
            }
        }
    }
    return { docs, postings, signature: boxIndexSignature(entries) };
}

/** 最多記住幾個角色的索引（最近用到的留下） */
const INDEX_CACHE_SIZE = 2;
const indexCache = new Map<string, BoxLightIndex>();
const building = new Set<string>();

type IndexScheduler = (run: () => void) => void;

function defaultIndexScheduler(): IndexScheduler {
    const w = globalThis as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback === "function") return run => { w.requestIdleCallback!(run, { timeout: 5_000 }); };
    return run => { setTimeout(run, 0); };
}

function remember(characterId: string, index: BoxLightIndex): void {
    indexCache.delete(characterId);
    indexCache.set(characterId, index);
    while (indexCache.size > INDEX_CACHE_SIZE) indexCache.delete(indexCache.keys().next().value!);
}

/**
 * 取這個角色的索引：盒沒變就用記住的；沒有或過期就排到閒置時建，這次回傳 null（回覆時不當場建，直接跳過接著說）。
 * 每次想起記憶都呼叫一次，索引就會在下次要用之前準備好。
 */
export function getBoxLightIndex(characterId: string, entries: readonly MemoryEntry[], scheduler?: IndexScheduler): BoxLightIndex | null {
    const signature = boxIndexSignature(entries);
    const cached = indexCache.get(characterId);
    if (cached && cached.signature === signature) {
        remember(characterId, cached);
        return cached;
    }
    if (!building.has(characterId) && signature) {
        building.add(characterId);
        const snapshot = entries.slice();
        (scheduler ?? defaultIndexScheduler())(() => {
            try {
                remember(characterId, buildBoxLightIndex(snapshot));
            } catch { /* 下次再建 */ } finally {
                building.delete(characterId);
            }
        });
    }
    return null;
}

/** 目前記住了哪些角色的索引（測試用） */
export function cachedBoxIndexIds(): string[] {
    return [...indexCache.keys()];
}

type PreparedQuery = { compact: string; grams: Set<string>; bigrams: Set<string>; weight: number };

function prepareQuery(query: ContinuationQuery): PreparedQuery | null {
    const prepared = strip(strip(normalize(query.text), RESULT_WORDS), FILLER);
    const compact = prepared.replace(/\s+/gu, "");
    const g = grams(prepared);
    if (!compact || g.size === 0) return null;
    return { compact, grams: g, bigrams: grams(prepared, true), weight: query.weight };
}

/**
 * 一個欄位的分數：完全一樣給滿（上限），互相包含（至少 3 字）給 94%，否則看查詢的字有多少落在欄位裡（少於 45% 不算）。
 * 長文欄位只比兩字一組；成員內文至少要對上 2 組字。
 */
function scoreField(query: PreparedQuery, f: Field): number {
    const queryGrams = f.bigrams ? query.bigrams : query.grams;
    if (queryGrams.size === 0) return 0;
    let overlap = 0;
    for (const gram of queryGrams) if (f.grams.has(gram)) overlap++;
    if (f.source === "member_content" && overlap < MEMBER_MIN_OVERLAP) return 0;
    if (query.compact === f.compact) return f.ceiling;
    const shorter = Math.min(Array.from(query.compact).length, Array.from(f.compact).length);
    if (shorter >= 3 && (query.compact.includes(f.compact) || f.compact.includes(query.compact))) return f.ceiling * 0.94;
    const coverage = overlap / queryGrams.size;
    if (coverage < 0.45) return 0;
    return f.ceiling * (0.42 + 0.52 * coverage);
}

const weighted = (candidate: { score: number; weight: number }) => candidate.score * (0.65 + 0.35 * candidate.weight);

/** 用查詢找盒：先用倒排縮小範圍，每盒取最好的欄位分數，過門檻的留下，最多 4 盒。 */
export function lookupBoxCandidates(
    index: BoxLightIndex,
    queries: readonly ContinuationQuery[],
    max: number = MAX_CONTINUATION_BOXES,
): BoxCandidate[] {
    const best = new Map<string, BoxCandidate>();
    for (const raw of queries) {
        const query = prepareQuery(raw);
        if (!query) continue;
        const boxIds = new Set<string>();
        for (const gram of query.grams) for (const id of index.postings.get(gram) ?? []) boxIds.add(id);
        for (const boxId of boxIds) {
            const doc = index.docs.get(boxId);
            if (!doc) continue;
            let score = 0;
            let source: FieldSource = "title";
            for (const f of doc.fields) {
                const s = scoreField(query, f);
                if (s > score) { score = s; source = f.source; }
            }
            if (score < BOX_MATCH_THRESHOLD) continue;
            const candidate: BoxCandidate = { boxId, entry: doc.representative, score: clamp01(score), weight: clamp01(query.weight), source };
            const prev = best.get(boxId);
            if (!prev || weighted(candidate) > weighted(prev)) best.set(boxId, candidate);
        }
    }
    return [...best.values()]
        .sort((a, b) => weighted(b) - weighted(a) || b.entry.importance - a.entry.importance || b.entry.createdAt.localeCompare(a.entry.createdAt))
        .slice(0, Math.max(0, max));
}

/**
 * 盒候選墊高到的分數：0.7 起跳，再依盒的分數、查詢比重、接著說的把握加最多 0.4。
 * 一般記憶的分數大約落在 0～1，所以墊高的盒會排前面，但仍跟其他記憶一起依名額與預算取用。
 */
export function continuationFloor(candidate: BoxCandidate, confidence: number): number {
    return 0.7 + 0.4 * candidate.score * (0.65 + 0.35 * candidate.weight) * (0.75 + 0.25 * clamp01(confidence));
}
