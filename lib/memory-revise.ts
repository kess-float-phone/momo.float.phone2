// lib/memory-revise.ts
// 整理過的訊息後來收回或改了，記憶跟著改：
// - 存記憶時在本機比對這條是從哪幾則訊息來的，記在 metadata.sourceMessageIds（不呼叫模型）；以前存的沒有這個標記，不猜、不動
// - 下次整理時把「原本說什麼、後來怎樣、哪幾條記憶是從它來的」附在同一次呼叫裡，模型回改好的整條
// - 收回的一定要處理掉：只來自它的整條拿掉，還有別的來源的只拿掉那部分；模型沒照做就在本機拿掉那個子句
// - 收回、還沒來得及改的那段時間，那條記憶先不拿出來想起
// - 動之前先留底（每角色一個鍵，最多 40 筆），記憶庫可以一筆一筆復原；她親手寫的、改過的記憶一律不動
// 純函式＋備份讀寫。

import { reopen, undoChange } from "./memory-state";
import { PRIVATE_PART, type MemoryEntry } from "./memory-types";
import type { ChangedMessage } from "./changed-messages";
import { kvGet, kvSetAsync, registerDynamicPrefix } from "./kv-db";
import { extractJson, normalizeForDedup } from "./memory-scoring";
import { isUserMemory } from "./memory-patch";
import { answerOf } from "./memory-stance";
import { isBox } from "./memory-boxes";

export const REVISE_BACKUP_PREFIX = "float_memory_revise_v1_";
const REVISE_BACKUP_KEEP = 40;
registerDynamicPrefix(REVISE_BACKUP_PREFIX);

/** 一次整理最多附幾則改過的訊息 */
const MAX_CHANGES_PER_CALL = 12;
const MAX_SOURCES = 6;
/** 改過的訊息問過幾次模型都沒回，就維持原樣 */
const MAX_TRIES = 2;

function grams(text: string): Set<string> {
    const key = normalizeForDedup(text);
    const out = new Set<string>();
    for (let i = 0; i + 1 < key.length; i++) out.add(key.slice(i, i + 2));
    return out;
}
/** a 的字詞有多少比例在 b 裡 */
function covered(a: string, b: string): number {
    const mine = grams(a);
    if (mine.size === 0) return 0;
    const other = grams(b);
    return [...mine].filter(gram => other.has(gram)).length / mine.size;
}

/** 事件那行的「[私聊 …] 名字: 」拿掉，只留說的話 */
export const spoken = (line: string) => line.replace(/^\s*\[[^\]]*\]\s*/, "").replace(/^[^:：\s]{1,20}[:：]\s*/, "").trim();

/** 這條記憶是從這批的哪幾則來的（字詞重疊夠多的；都不夠就只取最像的那則；完全對不上就不記）。 */
export function sourceMessagesOf(content: string, events: ReadonlyArray<{ id: string; content: string }>): string[] {
    const scored = events.map(event => {
        const text = spoken(event.content);
        return { id: event.id, score: normalizeForDedup(text).length < 4 ? 0 : Math.max(covered(text, content), covered(content, text) * 0.9) };
    }).sort((a, b) => b.score - a.score);
    const strong = scored.filter(item => item.score >= 0.5);
    return (strong.length ? strong.slice(0, MAX_SOURCES) : scored.slice(0, 1).filter(item => item.score >= 0.3)).map(item => item.id);
}

export function sourceIds(entry: Pick<MemoryEntry, "metadata">): string[] {
    const ids = entry.metadata?.sourceMessageIds;
    return Array.isArray(ids) ? ids.map(String) : [];
}

/** 自動記憶、來源記得清楚，而且每一則來源都在這幾則裡 */
export function onlyFrom(entry: MemoryEntry, ids: ReadonlySet<string>): boolean {
    const own = sourceIds(entry);
    return own.length > 0 && !entry.metadata?.sourceUnknown && !isUserMemory(entry) && own.every(id => ids.has(id));
}

/** 併進或糾正舊記憶時把新的來源補上；那條原本沒記來源的，標成還有別的來源（不能整條拿掉）。 */
export function withSources(entry: MemoryEntry, ids: readonly string[]): MemoryEntry {
    if (ids.length === 0) return entry;
    const own = sourceIds(entry);
    const all = Array.from(new Set([...own, ...ids]));
    // 記不下的那幾則也是來源：標起來，不能當成只從剩下這幾則來的
    return { ...entry, metadata: { ...(entry.metadata ?? {}), sourceMessageIds: all.slice(-20), ...(own.length === 0 || all.length > 20 ? { sourceUnknown: true } : {}) } };
}

/**
 * 收回、還沒處理完的訊息牽涉到的記憶：先不拿出來想起。
 * 改過還沒重新整理的：完全只來自那幾則的先不帶（原文已經是新的），還有別的來源的照帶；整理完就恢復。
 * 後面這條只在組回覆時用（forReply）；核心整理、消化照舊讀得到，不會漏掉那條。
 */
export function withoutRetracted(entries: MemoryEntry[], changes: readonly ChangedMessage[], forReply = false): MemoryEntry[] {
    if (changes.length === 0) return entries;
    const gone = new Set(changes.filter(change => change.after === null).map(change => change.id));
    const changed = new Set(changes.map(change => change.id));
    const dropped = new Set<string>(), kept = entries.flatMap(entry => {
        if (isUserMemory(entry)) return [entry];
        const ids = sourceIds(entry);
        // 只有最近那次改寫是靠收回的那幾則：照改之前的用，不會連過敏、約定一起不見
        const was = ids.some(id => gone.has(id)) ? undoChange(entry, gone) : undefined;
        if (was) return [was];
        if (was === null || (forReply && onlyFrom(entry, changed))) { dropped.add(entry.id); return []; }
        return [entry];
    });
    // 說「取消了」「好了」的那條先不用，被它換下來的就先照原本的
    return dropped.size ? kept.map(entry => reopen(entry, id => dropped.has(id)) ?? entry) : kept;
}

export type RevisionTask = { change: ChangedMessage; entries: MemoryEntry[] };
export type RevisionPlan = {
    tasks: RevisionTask[];
    /** 代號 C1、C2… → 哪條記憶 */
    targets: MemoryEntry[];
    /** 沒有任何記憶從它來：直接結案 */
    nothing: ChangedMessage[];
};

/** 這次整理要一起處理的：每則改過的訊息，和從它來的記憶。 */
export function planRevisions(changes: readonly ChangedMessage[], entries: MemoryEntry[]): RevisionPlan {
    const plan: RevisionPlan = { tasks: [], targets: [], nothing: [] };
    for (const change of changes) {
        const hit = entries.filter(entry => entry.type === "long_term" && !isBox(entry) && !isUserMemory(entry) && sourceIds(entry).includes(change.id));
        if (hit.length === 0) { plan.nothing.push(change); continue; }
        if (plan.tasks.length >= MAX_CHANGES_PER_CALL) continue;
        plan.tasks.push({ change, entries: hit });
        for (const entry of hit) if (!plan.targets.some(item => item.id === entry.id)) plan.targets.push(entry);
    }
    return plan;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 300);

/** 附在整理提示詞最後面的一段；沒有要處理的就是空字串。 */
export function revisionSection(plan: RevisionPlan): string {
    if (plan.tasks.length === 0) return "";
    const code = (entry: MemoryEntry) => `C${plan.targets.findIndex(item => item.id === entry.id) + 1}`;
    return `\n\n【後來收回或改過的訊息】
${plan.tasks.map(({ change, entries }) => `- 原本說「${oneLine(change.before)}」→ ${change.after === null ? "收回了" : `改成「${oneLine(change.after)}」`}。跟它有關的記憶：${entries.map(code).join("、")}`).join("\n")}
要跟著改的記憶：
${plan.targets.map((entry, i) => `[C${i + 1}] ${oneLine(entry.content)}`).join("\n")}
上面每一條 C 都要在陣列裡回一個 {"revise":"C1","content":"改好的整條"}：只動跟那則訊息有關的部分，其他照原樣留著；整條都是收回的內容，content 就給空字串。禁止把收回的內容寫進任何一條記憶。這幾個不算新的記憶。`;
}

/** 模型回的改寫：代號 → 改好的內容（空字串＝整條拿掉）。 */
export function parseRevisions(text: string): Map<string, string> {
    const out = new Map<string, string>();
    const data = extractJson(text, "[");
    if (!Array.isArray(data)) return out;
    for (const raw of data) {
        const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
        const code = typeof record.revise === "string" ? record.revise.trim().toUpperCase() : "";
        if (/^C\d+$/.test(code) && typeof record.content === "string") out.set(code, record.content.trim());
    }
    return out;
}

/** 收回的內容還在不在 */
const stillSays = (content: string, before: string) => covered(before, content) >= 0.5;

/** 模型沒處理好：把講到那則訊息的子句拿掉；拿完沒剩什麼就整條拿掉。 */
export function dropClauses(content: string, before: string): string {
    const kept = content.split(/(?<=[，。；！？\n])/).filter(part => covered(part, before) < 0.4 && covered(before, part) < 0.4).join("").replace(/[，；\s]+$/, "").trim();
    return Array.from(normalizeForDedup(kept)).length >= 6 && !stillSays(kept, before) ? kept : "";
}

export type RevisionEdit = { id: string; content: string | null; changes: ChangedMessage[] };
export type RevisionResult = { edits: RevisionEdit[]; done: ChangedMessage[]; retry: ChangedMessage[] };

const charCount = (text: string) => Array.from(normalizeForDedup(text)).length;
/** 「好」「不要」這種短答：字太短，比對不出記憶裡哪句是它 */
const isShortAnswer = (text: string) => charCount(text) < 6 && answerOf(text) !== "";
/** 靠她答應才成立的 */
const leansOnAnswer = (entry: MemoryEntry, ids: ReadonlySet<string>) => entry.category === "promise" || (Array.isArray(entry.metadata?.proof) && (entry.metadata.proof as Array<{ id?: unknown }>).some(ref => ids.has(String(ref?.id))));

/** 模型回的加上本機把關 → 每條記憶最後改成什麼（null＝拿掉）。 */
export function resolveRevisions(plan: RevisionPlan, answers: Map<string, string>): RevisionResult {
    const result: RevisionResult = { edits: [], done: [], retry: [] };
    const unanswered = new Set<string>();
    plan.targets.forEach((entry, i) => {
        const changes = plan.tasks.filter(task => task.entries.some(item => item.id === entry.id)).map(task => task.change);
        const retracted = changes.filter(change => change.after === null);
        const sources = sourceIds(entry);
        const onlyRetracted = !entry.metadata?.sourceUnknown && sources.length > 0 && sources.every(id => retracted.some(change => change.id === id));
        const answer = answers.get(`C${i + 1}`);
        let content: string | null = answer && answer.length <= Math.max(400, entry.content.length * 2) ? answer : null;
        if (onlyRetracted) content = null;
        else if (retracted.length) {
            let next = content ?? entry.content;
            for (const change of retracted) if (stillSays(next, change.before)) next = dropClauses(next, change.before);
            const short = retracted.filter(change => isShortAnswer(change.before));
            if (short.length && answer === "") next = "";
            else if (short.length && next === entry.content && leansOnAnswer(entry, new Set(short.map(change => change.id)))) {
                // 答應已經收回，記憶卻一個字都沒改：再問一次（跟著下次整理），還是沒改就拿掉
                if (short.some(change => (change.tries ?? 0) + 1 < MAX_TRIES)) { unanswered.add(entry.id); return; }
                next = "";
            }
            content = next || null;
        } else if (!content) {
            // 只是改過：沒回、或說要整條拿掉都不照做，下次再問一次
            unanswered.add(entry.id);
            return;
        }
        if (content !== entry.content) result.edits.push({ id: entry.id, content, changes });
    });
    for (const task of plan.tasks) {
        const waiting = task.entries.some(entry => unanswered.has(entry.id));
        (waiting && (task.change.tries ?? 0) + 1 < MAX_TRIES ? result.retry : result.done).push(task.change);
    }
    return result;
}

// ── 核心記憶與常駐認知裡的收回內容 ──
// 這兩份是整段改寫的，沒有逐句的來源：附在原本的整理呼叫裡請模型拿掉，本機再把關一次。
// 別的記憶也講過同一件事就照留，那不是只從收回的訊息知道的。

export const MAX_CORE_RETRACTED = MAX_CHANGES_PER_CALL;

/** 附在核心整理、常駐認知整理提示詞最後面；沒有就是空字串。 */
export function coreRetractedSection(befores: readonly string[], target: string): string {
    if (befores.length === 0) return "";
    return `\n\n【後來收回的訊息】
${befores.map(text => `- 「${oneLine(text)}」`).join("\n")}
這些是對方說過又收回的。${target}裡只從這些訊息知道的內容要拿掉，換個說法也一樣；上面其他記憶也提到的照留。禁止把收回的內容寫進輸出，也禁止提到有訊息被收回。`;
}

/** 一小句一小句看，hit 的拿掉；剩下的標點接好 */
export function dropParts(text: string, hit: (part: string, rest: readonly string[]) => boolean): { text: string; removed: string[] } {
    const removed: string[] = [], kept: string[] = [], parts = text.split(/(?<=[，。；！？\n])/);
    for (const [i, part] of parts.entries()) {
        if (!hit(part, parts.slice(i + 1))) { kept.push(part); continue; }
        removed.push(part.replace(/^[\s\-•*]+|[，。；！？\s]+$/g, ""));
        // 拿掉的是句尾：前面那句的逗號換成句尾的標點
        const end = /[。；！？\n]$/.exec(part)?.[0];
        const last = kept.length - 1;
        if (end && last >= 0 && /，$/.test(kept[last])) kept[last] = kept[last].replace(/，$/, end);
    }
    return removed.length ? { text: kept.join("").replace(/[，；\s]+$/, "").trim(), removed } : { text, removed };
}

/** 把講到收回內容的子句拿掉（support：還留著的記憶，裡面也有的就不拿）。 */
export function scrubRetracted(text: string, befores: readonly string[], support: readonly string[]): { text: string; removed: string[] } {
    const size = charCount;
    const sources = befores.filter(before => size(before) >= 6);
    // 短的（不到 6 個字）要一字不差地寫在裡面、那句又幾乎只講這件事才算；開頭的「我」寫進記憶會變成別的稱呼
    const brief = befores.filter(before => size(before) < 6 && answerOf(before) === "")
        .map(before => ({ before, words: normalizeForDedup(before).replace(/^[我你妳]/, "") })).filter(item => charCount(item.words) >= 3);
    const saysBrief = (part: string) => brief.some(({ before, words }) => normalizeForDedup(part).includes(words) && covered(part, before) >= 0.6);
    return dropParts(text, part => size(part) >= 4
        && (sources.some(before => covered(part, before) >= 0.6 || covered(before, part) >= 0.5) || saysBrief(part))
        && !support.some(memory => covered(part, memory) >= 0.6));
}

// ── 留底與復原 ──

type CognitionFrom = {
    kind: "cognition"; block: string; since?: string; seen?: number;
    /** 整理時動到的（不是因為收回）：doubled 重複、updated 照新的記憶更新、done 約定已經結束、crowded 位置不夠、wrong 跟原本的記憶對不上、past 已經是以前的事 */
    why?: "doubled" | "updated" | "done" | "crowded" | "wrong" | "past";
    edited?: boolean; was?: string[];
};

export type ReviseRecord = {
    id: string;
    at: string;
    /** 因為哪幾則訊息 */
    reasons: Array<{ before: string; after: string | null }>;
    /** 動之前的樣子（不含向量） */
    entry: MemoryEntry;
    /** 改成什麼；null＝整條拿掉 */
    content: string | null;
    /** 改完那刻的 updatedAt：還一樣才整條換回去 */
    afterUpdatedAt: string;
    /** 從核心記憶或常駐認知拿掉的那幾句（entry.content 就是拿掉的字）；沒有就是一般記憶 */
    /** 舊版核心的記號已經存好了，不用再補（core-retract-marks） */
    coreMarked?: boolean;
    from?: ({ kind: "core" } | CognitionFrom | { kind: "profile"; field: string }) & { /** 拿掉的是兩個人私下的：加回去也要帶著這個記號 */ private?: true; /** 那一句是從哪幾條記憶寫出來的：加回去也要帶著，那幾條後來變成私下的、刪掉了才認得出來 */ sources?: string[] };
};

/** 拿掉的這幾句，原本是不是兩個人私下的 */
function wasPrivate(source: MemoryEntry, removed: string, from: NonNullable<ReviseRecord["from"]>): boolean {
    const meta = source.metadata ?? {}, pieces = removed.split("，").filter(Boolean), inside = (text: string) => pieces.some(piece => text.includes(piece));
    if (from.private) return true;
    if (from.kind === "profile") return Array.isArray(meta.privateFields) && meta.privateFields.includes(from.field);
    if (from.kind === "cognition") return Array.isArray(meta.items) && (meta.items as Array<{ text?: unknown; private?: unknown }>).some(item => item.private === true && typeof item.text === "string" && inside(item.text));
    const at = source.content.indexOf(PRIVATE_PART);
    return at >= 0 ? inside(source.content.slice(at)) : meta.privatePart === true;
}

export function buildScrubRecord(source: MemoryEntry, removed: string, from: NonNullable<ReviseRecord["from"]>, befores: readonly string[], now: string, seq: number): ReviseRecord {
    const { embedding: _embedding, metadata: _metadata, ...rest } = source;
    return {
        id: `revise_${Date.parse(now)}_${from.kind}_${seq}_${Math.random().toString(36).slice(2, 7)}`,
        at: now,
        // 只記真的對得上的那幾則：復原時才不會連別則一起放掉
        reasons: befores.filter(before => scrubRetracted(removed, [before], []).removed.length > 0).map(before => ({ before, after: null })),
        entry: { ...rest, content: removed },
        content: null,
        afterUpdatedAt: now,
        from: wasPrivate(source, removed, from) ? { ...from, private: true } : from,
    };
}

/** 常駐認知整理時拿掉或更新的一條：entry.content 是原本那句，content 是換成什麼（null＝拿掉） */
export function buildCognitionRecord(source: MemoryEntry, block: string, item: { text: string; from?: string[]; since?: string; seen?: number; edited?: boolean; was?: string[]; private?: true }, why: NonNullable<CognitionFrom["why"]>, content: string | null, now: string, seq: number): ReviseRecord {
    const from: NonNullable<ReviseRecord["from"]> = { kind: "cognition", block, why, ...(item.private ? { private: true } : {}), ...(item.from?.length ? { sources: item.from } : {}), ...(item.since ? { since: item.since } : {}), ...(item.seen ? { seen: item.seen } : {}), ...(item.edited ? { edited: true } : {}), ...(item.was?.length ? { was: item.was } : {}) };
    return { ...buildScrubRecord(source, item.text, from, [], now, seq), content };
}

export const reviseBackupKey = (characterId: string) => `${REVISE_BACKUP_PREFIX}${characterId}`;

export function loadReviseRecords(characterId: string): ReviseRecord[] {
    try {
        const data: unknown = JSON.parse(kvGet(reviseBackupKey(characterId)) ?? "[]");
        return Array.isArray(data) ? data as ReviseRecord[] : [];
    } catch {
        return [];
    }
}

export async function saveReviseRecords(characterId: string, records: ReviseRecord[], write = kvSetAsync): Promise<void> {
    if (records.length === 0) return;
    // 上次寫到一半失敗、這次重來的同一筆：換成新的
    const fresh = new Set(records.map(record => `${record.entry.id}|${record.entry.updatedAt}`));
    const rest = loadReviseRecords(characterId).filter(record => !fresh.has(`${record.entry.id}|${record.entry.updatedAt}`));
    await write(reviseBackupKey(characterId), JSON.stringify([...rest, ...records].slice(-REVISE_BACKUP_KEEP)));
}

export async function removeReviseRecord(characterId: string, id: string, write = kvSetAsync): Promise<void> {
    await write(reviseBackupKey(characterId), JSON.stringify(loadReviseRecords(characterId).filter(record => record.id !== id)));
}

/** 糾正、重試時換掉的整條：原本那條完整留著，記憶庫可以改回去 */
export function buildCorrectedRecord(entry: MemoryEntry, content: string, now: string, seq: number): ReviseRecord {
    const { embedding: _embedding, ...rest } = entry;
    return { id: `revise_${Date.parse(now)}_corrected_${seq}_${Math.random().toString(36).slice(2, 7)}`, at: now, reasons: [], entry: rest, content, afterUpdatedAt: now };
}

export function buildReviseRecord(entry: MemoryEntry, edit: RevisionEdit, now: string, seq: number): ReviseRecord {
    const { embedding: _embedding, ...rest } = entry;
    return {
        id: `revise_${Date.parse(now)}_${seq}_${Math.random().toString(36).slice(2, 7)}`,
        at: now,
        reasons: edit.changes.map(change => ({ before: change.before, after: change.after })),
        entry: rest,
        content: edit.content,
        afterUpdatedAt: now,
    };
}

/** 復原一筆：拿掉的整條放回去；改過的換回原本的內容（之後收進的盒、搬的房間、印證次數照現在的）。她後來又改過或刪掉的不動，回 null。 */
export function planReviseUndo(record: ReviseRecord, current: MemoryEntry | undefined, now: string): MemoryEntry | null {
    // 復原是她要留著：之後不再因為同一則訊息又拿掉
    const release = (metadata: MemoryEntry["metadata"]) => { const next = { ...(metadata ?? {}), revisedUndoneAt: now } as Record<string, unknown>; delete next.sourceMessageIds; delete next.sourceUnknown; return next; };
    if (record.content === null) return current ? null : { ...record.entry, updatedAt: now, metadata: release(record.entry.metadata) };
    if (!current || current.content !== record.content) return null;
    return { ...current, content: record.entry.content, updatedAt: now, embedding: undefined, metadata: { ...release(current.metadata), contentEditedAt: now } };
}
