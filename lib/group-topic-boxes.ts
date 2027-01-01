// lib/group-topic-boxes.ts
// 群聊公共話題盒：每個群一份，整個群共用（不是每個成員各存一份）。
// - 最近 40 則留給聊天原文；更早還沒整理的累積到 100 則，就用記憶總結 API 整理一次（每群一次呼叫，不分成員）
// - 一次最多整理 150 則，寫成 1～3 個話題盒（標題、經過、關鍵詞），存在 float_group_topics_v1，跟記憶一起備份
// - 回覆時只在這個群裡想起：跟最近聊的有關的最多 2 盒、合計 400 字，放在聊天紀錄後面
// 不寫進任何成員的個人記憶；刪掉一盒只刪這一盒。
// - 已經有很多舊訊息的群第一次自動整理，只從最近 40 則前面那一批開始，不自動回頭整理整段歷史；更早的由「現在整理」一批批補
// - 自動整理失敗會記下次數，之後越隔越久才再試（最長 6 小時）；手動不受限
// - 每群最多存 60 盒（話題盒是整理出來的摘要，不是個人記憶），超過時丟最舊的話題盒

import { clipText } from "./clip-text";
import { kvGet, kvSet } from "./kv-db";
import { extractJson, keywordScores, keywordTokens } from "./memory-scoring";
import { compareTime } from "./time-order";

export const GROUP_TOPICS_KEY = "float_group_topics_v1";
export const GROUP_TOPICS_EVENT = "float-group-topics-changed";
export const TOPIC_HOT_ZONE = 40;
export const TOPIC_BATCH_MIN = 100;
export const TOPIC_BATCH_MAX = 150;
export const TOPIC_PROMPT_MAX_BOXES = 2;
export const TOPIC_PROMPT_MAX_CHARS = 400;
export const TOPIC_STORE_MAX = 60;
export const TOPIC_SCORE_RECENT = 20;
export const TOPIC_BACKOFF_BASE_MS = 5 * 60_000;
export const TOPIC_BACKOFF_MAX_MS = 6 * 3_600_000;
const TOPIC_TITLE_MAX = 20;
const TOPIC_SUMMARY_MAX = 300;

export type TopicBox = {
    id: string;
    title: string;
    summary: string;
    tags: string[];
    /** 整理的那段聊天的起訖時間 */
    from: string;
    to: string;
    /** 整理了幾則 */
    count: number;
    createdAt: string;
    /** 已經收進哪些成員自己的記憶（見 group-topic-share） */
    sharedTo?: string[];
    /** 這段寫明做完、取消的約定：成員 → 他的哪幾條記憶（見 group-topic-share-runner） */
    ended?: Array<{ is: "done" | "cancelled"; memories: Record<string, string[]> }>;
};
/** 這個群裡約好、還在等的事：成員 → 他記著的那幾條 */
export type TopicWaiting = { text: string; memories: Record<string, string[]> };

export type GroupTopicState = {
    /** 往後整理到哪一則（時間） */
    through?: string;
    /** 跟 through 同一刻、已經整理過的那幾則（同一刻可能還有沒整理到的） */
    throughIds?: string[];
    /** 第一次整理時沒有回頭整理的舊訊息：到這則為止（含）還沒整理 */
    olderUntil?: string;
    /** 跟 olderUntil 同一刻、第一次就整理過的 */
    olderSkipIds?: string[];
    /** 舊訊息手動補到哪一則 */
    olderThrough?: string;
    olderThroughIds?: string[];
    /** 上次自動整理的時間與連續失敗次數 */
    lastAttemptAt?: number;
    failures?: number;
    boxes: TopicBox[];
};

export type TopicLine = { id: string; at: string; text: string };

// 解析結果以原字串當鍵快取：私聊每次送出都會讀，字串沒變就不重新解析（回傳的物件不要直接改）
let cache: { raw: string | null; parsed: Record<string, GroupTopicState> } | null = null;

function readAll(): Record<string, GroupTopicState> {
    const raw = kvGet(GROUP_TOPICS_KEY);
    if (cache && cache.raw === raw) return cache.parsed;
    let parsed: Record<string, GroupTopicState> = {};
    try {
        const data: unknown = raw ? JSON.parse(raw) : {};
        if (data && typeof data === "object" && !Array.isArray(data)) parsed = data as Record<string, GroupTopicState>;
    } catch { /* 壞掉當作沒有 */ }
    cache = { raw, parsed };
    return parsed;
}

export function loadGroupTopics(groupId: string): GroupTopicState {
    const state = readAll()[groupId];
    return { ...(state ?? {}), boxes: Array.isArray(state?.boxes) ? state!.boxes : [] };
}

/** 新的在前（依聊天時間） */
const newestFirst = (a: TopicBox, b: TopicBox): number => compareTime(b.to, a.to);

/** 超過上限時丟最舊的話題盒（依聊天時間）。 */
export function capTopicBoxes(boxes: TopicBox[], max = TOPIC_STORE_MAX): TopicBox[] {
    if (boxes.length <= max) return boxes;
    const keep = new Set([...boxes].sort(newestFirst).slice(0, max).map(box => box.id));
    return boxes.filter(box => keep.has(box.id));
}

function writeAll(all: Record<string, GroupTopicState>, groupId: string): void {
    kvSet(GROUP_TOPICS_KEY, JSON.stringify(all));
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GROUP_TOPICS_EVENT, { detail: { groupId } }));
}

function writeGroupTopics(groupId: string, state: GroupTopicState): void {
    const all = { ...readAll() };
    all[groupId] = { ...state, boxes: capTopicBoxes(state.boxes) };
    writeAll(all, groupId);
}

/** 刪掉群聊時一起刪它的話題盒；順便清掉已經不存在的群（validIds 是還在的會話）。 */
export function removeGroupTopics(groupId: string, validIds?: Iterable<string>): void {
    const all = readAll();
    const valid = validIds ? new Set(validIds) : null;
    const next: Record<string, GroupTopicState> = {};
    let changed = false;
    for (const [id, state] of Object.entries(all)) {
        if (id === groupId || (valid && !valid.has(id))) { changed = true; continue; }
        next[id] = state;
    }
    if (changed) writeAll(next, groupId);
}

/** 第幾次失敗後要隔多久才自動再試：5 分鐘起每次加倍，最長 6 小時。 */
export function topicBackoffMs(failures: number): number {
    if (failures <= 0) return 0;
    return Math.min(TOPIC_BACKOFF_MAX_MS, TOPIC_BACKOFF_BASE_MS * 2 ** (failures - 1));
}

/** 只拿最近的幾盒來比對（越久的話題越少被想起，也省得每次都全部算一遍）。 */
function recentBoxes(boxes: TopicBox[], max = TOPIC_SCORE_RECENT): TopicBox[] {
    return boxes.length <= max ? boxes : [...boxes].sort(newestFirst).slice(0, max);
}

function localDate(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function deleteGroupTopicBox(groupId: string, boxId: string): void {
    const state = loadGroupTopics(groupId);
    writeGroupTopics(groupId, { ...state, boxes: state.boxes.filter(box => box.id !== boxId) });
}

/** 在 at 之後；同一刻的看 doneIds 裡有沒有（以前沒記就當作都整理過） */
const isAfter = (line: TopicLine, at: string, doneIds?: readonly string[]): boolean => {
    const order = compareTime(line.at, at);
    return order > 0 || (order === 0 && Boolean(doneIds?.length) && !doneIds!.includes(line.id));
};
/** 跟 at 同一刻的那幾則的 id；水位停在原本那一刻時，連以前記的一起 */
function idsAt(batch: readonly TopicLine[], at: string, before?: { at?: string; ids?: string[] }): string[] {
    const kept = before?.at && compareTime(before.at, at) === 0 ? before.ids ?? [] : [];
    return [...kept, ...batch.filter(line => compareTime(line.at, at) === 0).map(line => line.id)];
}

/** 還沒整理、也不在最近 40 則裡的訊息（依時間）。 */
export function pendingTopicLines(lines: TopicLine[], through: string | undefined, hotZone = TOPIC_HOT_ZONE, throughIds?: readonly string[]): TopicLine[] {
    const older = lines.slice(0, Math.max(0, lines.length - hotZone));
    return through ? older.filter(line => isAfter(line, through, throughIds)) : older;
}

/** 這次要整理哪一批；不到 100 則（手動時至少 10 則）回傳空陣列。 */
export function nextTopicBatch(lines: TopicLine[], through: string | undefined, options: { manual?: boolean; throughIds?: readonly string[] } = {}): TopicLine[] {
    const pending = pendingTopicLines(lines, through, undefined, options.throughIds);
    const min = options.manual ? 10 : TOPIC_BATCH_MIN;
    return pending.length >= min ? pending.slice(0, TOPIC_BATCH_MAX) : [];
}

export function buildTopicPrompt(groupName: string, batch: TopicLine[], waiting: readonly TopicWaiting[] = []): string {
    return `下面是群聊「${groupName}」的一段聊天紀錄。把它整理成 1～3 個大家聊過的話題，給群裡每個人之後回想用。

聊天紀錄：
${batch.map(line => line.text).join("\n")}
${waiting.length ? `\n之前在群裡約好、還在等的事：\n${waiting.map((item, i) => `[P${i + 1}] ${item.text}`).join("\n")}\n` : ""}
要求：
- title：話題名稱，12 字以內
- summary：用第三人稱寫這個話題的經過：誰提起、誰說了什麼、最後怎樣，60～200 字；保留名字、約定和有結論的事，不要編造
- tags：1～4 個關鍵詞（人名、地名、物品優先）
- 閒聊寒暄併進相關話題，不要單獨成盒
${waiting.length ? "- ended：聊天紀錄裡寫明已經做完（done）或取消（cancelled）的那幾件，寫成 [[\"P1\",\"done\"]]，放在講到它的那個話題；還沒做、看不出來的禁止寫。上面那幾件只用來對，聊天裡沒講到的禁止寫進 summary\n" : ""}
只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"title":"…","summary":"…","tags":["…"]}]`;
}

/** 解析整理結果；解析不出來或沒有內容回傳 null。 */
export function parseTopicBoxes(text: string, batch: TopicLine[], now: number, makeId: () => string, waiting: readonly TopicWaiting[] = []): TopicBox[] | null {
    const data = extractJson(text, "[");
    if (!Array.isArray(data) || batch.length === 0) return null;
    const iso = new Date(now).toISOString();
    const boxes: TopicBox[] = [];
    for (const raw of data.slice(0, 3)) {
        if (!raw || typeof raw !== "object") continue;
        const record = raw as Record<string, unknown>;
        // 只收文字：物件、陣列轉成字會變成 [object Object]
        const plain = (value: unknown, max: number) => typeof value === "string" ? clipText(value.replace(/\s+/g, " ").trim(), max) : "";
        const title = plain(record.title, TOPIC_TITLE_MAX);
        const summary = plain(record.summary, TOPIC_SUMMARY_MAX);
        if (!summary) continue;
        const tags = Array.isArray(record.tags) ? Array.from(new Set(record.tags.filter(tag => typeof tag === "string" || typeof tag === "number").map(tag => String(tag).trim()).filter(Boolean))).slice(0, 4) : [];
        const ended = (Array.isArray(record.ended) ? record.ended : []).flatMap((one): NonNullable<TopicBox["ended"]> => {
            const plan = Array.isArray(one) ? waiting[Number(/^P(\d+)$/.exec(String(one[0]).trim().toUpperCase())?.[1]) - 1] : undefined, is = Array.isArray(one) ? one[1] : undefined;
            return plan && (is === "done" || is === "cancelled") ? [{ is, memories: plan.memories }] : [];
        });
        boxes.push({ ...(ended.length ? { ended } : {}), id: makeId(), title: title || clipText(summary, 12), summary, tags, from: batch[0].at, to: batch[batch.length - 1].at, count: batch.length, createdAt: iso });
    }
    return boxes.length ? boxes : null;
}

/** 回覆時要帶的話題盒：跟最近聊的有關的最多 2 盒；都沒關係就帶最新一盒。合計不超過 400 字。 */
export function pickTopicBoxes(allBoxes: TopicBox[], recentText: string, maxBoxes = TOPIC_PROMPT_MAX_BOXES, maxChars = TOPIC_PROMPT_MAX_CHARS): TopicBox[] {
    if (allBoxes.length === 0) return [];
    const boxes = recentBoxes(allBoxes);
    // 關鍵字快取以 id＋時間當鍵，盒的 id 加前綴避免跟記憶撞
    const docs = boxes.map(box => ({ id: `gtopic:${box.id}`, updatedAt: box.createdAt, content: `${box.title} ${box.summary}`, tags: box.tags }));
    const scores = keywordScores(keywordTokens(recentText.slice(-2000)), docs as unknown as Parameters<typeof keywordScores>[1]);
    const relevant = boxes.map((box, i) => ({ box, score: scores[i] })).filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || newestFirst(a.box, b.box)).map(item => item.box);
    const ordered = relevant.length ? relevant : [...boxes].sort(newestFirst).slice(0, 1);
    const out: TopicBox[] = [];
    let used = 0;
    for (const box of ordered) {
        if (out.length >= maxBoxes) break;
        const cost = box.title.length + box.summary.length;
        if (used + cost > maxChars) continue;
        out.push(box);
        used += cost;
    }
    return out;
}

export function formatGroupTopics(boxes: TopicBox[]): string {
    if (boxes.length === 0) return "";
    return [
        "<group_topics>",
        "這個群之前聊過的話題（群裡每個人都知道，需要時自然提起，不用複述）：",
        ...boxes.map(box => `- ${localDate(box.from)}｜${box.title}：${box.summary}`),
        "</group_topics>",
    ].join("\n");
}

export const MEMBER_TOPIC_MAX_BOXES = 2;
export const MEMBER_TOPIC_MAX_CHARS = 300;
export const MEMBER_TOPIC_RECENT_DAYS = 14;

/**
 * 私聊時帶成員所在群的話題：跟最近聊的有關的先，不夠再補 14 天內最新的；最多 2 盒、合計 300 字。
 * groups：這個角色在的群（群名＋話題盒）。回傳可直接接在長期記憶後的幾行，沒有就空字串。
 */
export function memberTopicLines(
    groups: Array<{ groupName: string; boxes: TopicBox[] }>,
    recentText: string,
    now: number,
    maxBoxes = MEMBER_TOPIC_MAX_BOXES,
    maxChars = MEMBER_TOPIC_MAX_CHARS,
): string {
    // 時間在未來的（手機時鐘改過、匯入的資料）還沒發生，不能說聊過
    const all = groups.flatMap(group => recentBoxes(group.boxes.filter(box => !(Date.parse(box.to) > now))).map(box => ({ box, groupName: group.groupName })));
    if (all.length === 0) return "";
    const docs = all.map(({ box }) => ({ id: `gtopic:${box.id}`, updatedAt: box.createdAt, content: `${box.title} ${box.summary}`, tags: box.tags }));
    const scores = keywordScores(keywordTokens(recentText.slice(-2000)), docs as unknown as Parameters<typeof keywordScores>[1]);
    const relevant = all.map((item, i) => ({ ...item, score: scores[i] })).filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || newestFirst(a.box, b.box));
    const cutoff = now - MEMBER_TOPIC_RECENT_DAYS * 86_400_000;
    const recent = all.filter(item => Date.parse(item.box.to) >= cutoff && !relevant.some(hit => hit.box.id === item.box.id))
        .sort((a, b) => newestFirst(a.box, b.box));
    const lines: string[] = [];
    let used = 0;
    for (const { box, groupName } of [...relevant, ...recent]) {
        if (lines.length >= maxBoxes) break;
        const line = `- 群「${groupName}」聊過：${box.title}——${box.summary}`;
        if (used + line.length > maxChars) continue;
        lines.push(line);
        used += line.length;
    }
    return lines.join("\n");
}

/** 記下哪些盒已經收進哪位成員的記憶（重讀後再寫，不蓋掉別的改動）。 */
export function markTopicsShared(groupId: string, shared: Record<string, string[]>): void {
    const state = loadGroupTopics(groupId);
    let changed = false;
    const boxes = state.boxes.map(box => {
        const add = shared[box.id];
        if (!add?.length) return box;
        const sharedTo = Array.from(new Set([...(box.sharedTo ?? []), ...add]));
        if (sharedTo.length === (box.sharedTo ?? []).length) return box;
        changed = true;
        return { ...box, sharedTo };
    });
    if (changed) writeGroupTopics(groupId, { ...state, boxes });
}

/** 這麼多天內的話題，有成員還沒收到就補；更早的不補 */
export const TOPIC_MISSED_DAYS = 14;
/** 還有成員沒收到的話題盒：整理出來時他正在整理記憶，或中途被關掉。收過、重複、後來自己刪掉的都算收到 */
export function missedTopics(groupId: string, memberIds: readonly string[], now = Date.now()): TopicBox[] {
    return loadGroupTopics(groupId).boxes.filter(box => now - Date.parse(box.to) < TOPIC_MISSED_DAYS * 86_400_000 && memberIds.some(id => !box.sharedTo?.includes(id)));
}

/** 有哪些群的話題盒（給私聊用；只讀）。 */
export function loadAllGroupTopics(): Record<string, GroupTopicState> {
    return readAll();
}

const running = new Set<string>();

export function isGroupTopicRunning(groupId: string): boolean {
    return running.has(groupId);
}

type TopicPlan = { batch: TopicLine[]; apply: (state: GroupTopicState) => GroupTopicState };

/**
 * 這次整理哪一批、整理完水位怎麼動（純函式）。
 * - 往後的：照常（自動 100 則、手動 10 則起）
 * - 第一次整理就積了超過一批：只整理最靠近最近 40 則的那 150 則，更早的記成「還沒回頭整理」
 * - 手動且往後沒有可整理的：回頭補更早的，一次 150 則
 */
export function planTopicBatch(lines: TopicLine[], state: GroupTopicState, manual = false): TopicPlan | null {
    const pending = pendingTopicLines(lines, state.through, undefined, state.throughIds);
    if (!state.through && !state.olderUntil && pending.length > TOPIC_BATCH_MAX) {
        const batch = pending.slice(-TOPIC_BATCH_MAX);
        const olderUntil = pending[pending.length - TOPIC_BATCH_MAX - 1].at;
        // 同一刻、但不屬於「更早的」：這批裡的，還有最近 40 則裡的（之後往後整理會輪到，不能回頭補時又拿一次）；
        // 反過來，更早的那幾則跟水位同一刻時也記成過了，留給回頭補，不會往後整理時又送一次
        const through = batch[batch.length - 1].at, olderSkipIds = idsAt(lines.slice(pending.length - TOPIC_BATCH_MAX), olderUntil);
        return { batch, apply: s => ({ ...s, through, throughIds: idsAt(pending, through), olderUntil, olderSkipIds: olderSkipIds.length ? olderSkipIds : undefined, olderThrough: undefined, olderThroughIds: undefined }) };
    }
    const forward = nextTopicBatch(lines, state.through, { manual, throughIds: state.throughIds });
    if (forward.length) {
        const through = forward[forward.length - 1].at;
        return { batch: forward, apply: s => ({ ...s, through, throughIds: idsAt(forward, through, { at: s.through, ids: s.throughIds }) }) };
    }
    if (!manual || !state.olderUntil) return null;
    const until = state.olderUntil;
    const older = lines.filter(line => compareTime(line.at, until) <= 0 && !state.olderSkipIds?.includes(line.id)
        && (!state.olderThrough || isAfter(line, state.olderThrough, state.olderThroughIds)));
    const finish = (s: GroupTopicState): GroupTopicState => ({ ...s, olderUntil: undefined, olderSkipIds: undefined, olderThrough: undefined, olderThroughIds: undefined });
    if (older.length === 0) return { batch: [], apply: finish };
    const batch = older.slice(0, TOPIC_BATCH_MAX);
    const done = batch.length === older.length;
    const upTo = batch[batch.length - 1].at;
    return { batch, apply: s => done ? finish(s) : { ...s, olderThrough: upTo, olderThroughIds: idsAt(batch, upTo, { at: s.olderThrough, ids: s.olderThroughIds }) } };
}

/**
 * 整理一批；同一群同時只跑一次。call 是模型呼叫（記憶總結 API）。
 * 回傳新增幾盒；不到門檻回傳 0；正在整理回傳 running；自動整理在失敗後的冷卻期間回傳 0。
 * 失敗回傳錯誤，水位不動，記下失敗次數。
 */
export async function runGroupTopicBatch(
    groupId: string,
    groupName: string,
    lines: TopicLine[],
    call: (prompt: string) => Promise<{ content: string | null; error?: string; wasTruncated?: boolean }>,
    options: { manual?: boolean; now?: () => number; /** 群和這批訊息都還在；不在就丟掉結果，不寫入、不記失敗 */ alive?: (ids: readonly string[]) => boolean;
        /** 送出去的這批現在還是一樣的字；整理期間有收回或改過就丟掉結果，水位不動，照失敗的冷卻等下次 */
        unchanged?: (batch: readonly TopicLine[]) => boolean;
        /** 在這個群裡約好、還在等的事：同一次順便看做完了沒有 */
        waiting?: readonly TopicWaiting[] } = {},
): Promise<{ added: number; error?: string; running?: boolean; /** 整理期間原文變了，這次沒存 */ changed?: boolean; boxes?: TopicBox[] }> {
    if (running.has(groupId)) return { added: 0, running: true };
    const clock = options.now ?? Date.now;
    const state = loadGroupTopics(groupId);
    if (!options.manual && state.failures && state.lastAttemptAt && clock() < state.lastAttemptAt + topicBackoffMs(state.failures)) {
        return { added: 0 };
    }
    const plan = planTopicBatch(lines, state, options.manual);
    if (!plan) return { added: 0 };
    if (plan.batch.length === 0) {
        writeGroupTopics(groupId, plan.apply(state));
        return { added: 0 };
    }
    const batch = plan.batch;
    running.add(groupId);
    const gone = () => options.alive ? !options.alive(batch.map(line => line.id)) : false;
    const fail = (error: string) => {
        if (gone()) return { added: 0 };
        const latest = loadGroupTopics(groupId);
        writeGroupTopics(groupId, { ...latest, lastAttemptAt: clock(), failures: (latest.failures ?? 0) + 1 });
        return { added: 0, error };
    };
    try {
        let result: { content: string | null; error?: string; wasTruncated?: boolean };
        try {
            result = await call(buildTopicPrompt(groupName, batch, options.waiting));
        } catch (err) {
            return fail(err instanceof Error ? err.message : String(err));
        }
        if (gone()) return { added: 0 };
        if (options.unchanged && !options.unchanged(batch)) {
            const latest = loadGroupTopics(groupId);
            writeGroupTopics(groupId, { ...latest, lastAttemptAt: clock(), failures: Math.max(1, latest.failures ?? 0) });
            return { added: 0, changed: true };
        }
        if (!result.content || result.wasTruncated) return fail(result.error || "整理結果被截斷");
        const now = clock();
        const boxes = parseTopicBoxes(result.content, batch, now, () => `gtopic_${now}_${Math.random().toString(36).slice(2, 8)}`, options.waiting);
        if (!boxes) return fail("整理結果無法解析");
        // 寫入前重讀：整理期間被刪掉的盒不會被寫回
        const latest = loadGroupTopics(groupId);
        writeGroupTopics(groupId, { ...plan.apply(latest), lastAttemptAt: now, failures: 0, boxes: [...latest.boxes, ...boxes] });
        return { added: boxes.length, boxes };
    } finally {
        running.delete(groupId);
    }
}
