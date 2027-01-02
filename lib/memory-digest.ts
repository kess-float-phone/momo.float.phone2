// lib/memory-digest.ts
// 認知消化：角色回頭看最近記下的事，推動「放不下」和「盼著」的狀態，把想通的事收進常駐認知。
// 這是狀態機，大部分經歷就只是經歷，不另外寫概括：
// - 放不下的事 → 放下了（搬進心裡）／更放不下（重要度上升）／淡了
// - 盼著的事 → 實現了（搬進心裡）／落空了（搬進放不下）；超過 7 天的成為一直惦記（見 memory-consolidation）
// - 從最近的經歷裡：新的擔心（最多 2 條，放進放不下）、新的期待（最多 1 條，放進盼著）、
//   跨時間穩定的領悟（最多 2 條，收進常駐認知對應的區塊）、看出的前因後果（因果連結）
// - 被用來悟出東西的經歷標上 digestedAt，不再進下一次消化
// 安全：動任何記憶前，先把會被改的記憶（不含向量）與常駐認知區塊備份到 kv，記憶庫可「復原上次消化」。
// 模型失敗、截斷或解析不出來時什麼都不動。每次消化留一份紀錄（最近 30 次），記憶庫看得到。
// 整理常駐認知那次剛好也該消化時，兩件事搭同一次呼叫（digestRide），少打一次；平常自己跑也可以。
// 沒推斷過個性（或超過 30 天）時，順便請模型照人設判斷聯想方式與反芻傾向（存在 memory-links 的 temperament；手動設定優先）。

import { isExamRunning } from "./memory-exam/active";
import { daysPassed, isClosed } from "./memory-closure";
import { fromPrivate, holders, mayBePrivate, stateOf } from "./memory-state";
import { withPlainTaiwan } from "./tone-rule";
import { contentWithNotes, currentContent } from "./memory-how-known";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { memoryPeopleSection, memoryUserName } from "./memory-people";
import type { CognitionBlockId, MemoryEntry } from "./memory-types";
import { localDateKey, memoryEventDateKey, memoryEventTime } from "./memory-event-time";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { COGNITION_BLOCKS, isFromMyNote, memoryCategoryLabel } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryEntry, deleteMemoryEntries } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { extractJson, importanceFromLevel, importanceScaleOf, normalizeForDedup } from "./memory-scoring";
import { generateEmbedding, prefetchEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { kvGet, kvReload, kvSet, kvSetAsync, registerKvMigration } from "./kv-db";
import { hopeStateOf, isPinned, roomOf, unresolvedStateOf, memoryRoomLabel } from "./memory-rooms";
import { addLinks, buildAutoLinks, linkKey, loadLinks, loadTemperament, restoreCauseLinks, saveInferredTemperament, saveTemperamentAttempt, type LinkMap } from "./memory-links";
import { parseTemperament, temperamentSection, type InferredTemperament } from "./memory-temperament";
import { loadCharacters } from "./character-storage";
import { markMemoryBusy, unmarkMemoryBusy, withCognitionLock, withTabLock } from "./memory-busy";
import { acceptsInsight, carries, SELF_VIEW_RULE, isHers, loadCognitionState, usableSource, saveCognitionBlock, type CognitionAsk, stripMark, type CognitionItem, type CognitionState } from "./memory-cognition";
import { buildCognitionRecord, saveReviseRecords, type ReviseRecord } from "./memory-revise";
import { consolidateRooms } from "./memory-consolidation";
import { isBox } from "./memory-boxes";
import { futureDaysIn } from "./date-anchors";
import { todayText } from "./memory-today";
import { zonedDateKey } from "./memory-time-anchor";
import { isUserMemory, memorySnapshot, saveIfUnchanged } from "./memory-patch";
import { changedMessages } from "./changed-messages";
import { withoutRetracted } from "./memory-revise";

export const DIGEST_BACKUP_KEY = "float_memory_digest_backup_v1";
registerKvMigration(DIGEST_BACKUP_KEY);

const DAY_MS = 86_400_000;
const KEEP_RUNS = 5;
const KEEP_REPORTS = 30;
const MAX_EPISODES = 30;
const MAX_UNRESOLVED = 12;
/** 放不下的事：最重要的這幾件每次都看，其他照「最久沒看到的先」輪流，N 件最久 ⌈(N−4)÷8⌉ 次就輪完一圈 */
const UNRESOLVED_ALWAYS = 4;
const MAX_HOPES = 10;
/** 盼著的事：最新的這幾件每次都看，其他照「最久沒看到的先」輪流，N 件最久 ⌈(N−3)÷7⌉ 次就輪完一圈 */
const HOPES_ALWAYS = 3;
/** 沒消化過的角色：回看最近 14 天 */
const FIRST_LOOKBACK_DAYS = 14;
const MAX_WORRY = 2;
const MAX_ASPIRE = 1;
const MAX_DISTILL = 2;
const MAX_CAUSES = 5;

type BackupEntry = Omit<MemoryEntry, "embedding">;

export type DigestReport = {
    at: number;
    runId: string;
    reviewed: { episodes: number; unresolved: number; hopes: number };
    /** 這次改了什麼（白話，一行一件） */
    changes: string[];
    /** 收進常駐認知的領悟 */
    cognition: string[];
    /** 角色這次的一句話自我領悟 */
    insight?: string;
};

export type DigestRun = {
    id: string;
    at: number;
    /** 這次新增的記憶 id */
    digestIds: string[];
    /** 被改到的記憶在消化前的樣子（不含向量） */
    originals: BackupEntry[];
    /** 狀態機消化（新版）才有：復原時整份退回 metadata 與重要度 */
    kind?: "state";
    /** 被改到的常駐認知區塊在消化前的樣子 */
    cognitionBefore?: Partial<Record<CognitionBlockId, CognitionItem[]>>;
    /** 那次消化寫完的樣子：復原時只退回消化動過的，之後手動加的保留（舊紀錄沒有） */
    cognitionAfter?: Partial<Record<CognitionBlockId, CognitionItem[]>>;
    /** 2：手動和改過分開記；以前的備份只有手動，放回去時當成改過 */
    cognitionMarks?: 2;
    /** 消化後的重要度：之後又被改過的就不退 */
    importanceAfter?: Record<string, number>;
    /** 消化後放在哪個房間：之後她自己搬過的就不退房間（舊紀錄沒有） */
    roomAfter?: Record<string, unknown>;
    /** 這次從哪個時間看起（null＝沒消化過）；復原後手動再消化要從同一個時間看（舊紀錄沒有） */
    since?: number | null;
    /** 這次看出前因後果的那幾條連結，原本的樣子（null＝原本沒有） */
    linksBefore?: Record<string, LinkMap[string] | null>;
    /** 還沒寫完：備份時就先標上，記憶和認知都寫好才拿掉。中途被關掉、寫失敗又沒退成的會留著，下次消化前先退 */
    unfinished?: true;
};

type DigestStore = {
    runs: Record<string, DigestRun[]>;
    lastAt: Record<string, number>;
    reports?: Record<string, DigestReport[]>;
    /** 放不下的、盼著的事各自上次被拿出來看是什麼時候（角色 → 記憶 id → 時間） */
    reviewed?: Record<string, Record<string, number>>;
    /** 復原過消化的角色：下次消化從這個時間看起（null＝沒消化過）。自動消化要不要跑照舊看 lastAt，不會因為復原就多跑 */
    redoFrom?: Record<string, number | null>;
};

function readStore(): DigestStore {
    try {
        const raw = kvGet(DIGEST_BACKUP_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === "object") {
            return {
                runs: parsed.runs && typeof parsed.runs === "object" ? parsed.runs : {},
                lastAt: parsed.lastAt && typeof parsed.lastAt === "object" ? parsed.lastAt : {},
                reports: parsed.reports && typeof parsed.reports === "object" ? parsed.reports : {},
                reviewed: parsed.reviewed && typeof parsed.reviewed === "object" ? parsed.reviewed : {},
                redoFrom: parsed.redoFrom && typeof parsed.redoFrom === "object" ? parsed.redoFrom : {},
            };
        }
    } catch { /* 壞掉當沒有 */ }
    return { runs: {}, lastAt: {}, reports: {} };
}

function writeStore(store: DigestStore): void {
    kvSet(DIGEST_BACKUP_KEY, JSON.stringify(store));
}

/** 等真的存進資料庫。存不進去、但另外留的那份在（記錄太長時不會有）就算數：下次打開讀得到 */
async function writeStoreNow(store: DigestStore): Promise<void> {
    const value = JSON.stringify(store);
    try {
        await kvSetAsync(DIGEST_BACKUP_KEY, value);
    } catch (error) {
        if (typeof localStorage === "undefined" || localStorage.getItem(DIGEST_BACKUP_KEY) !== value) throw error;
    }
}

/** 寫完了：拿掉「還沒寫完」。先試兩次，存不進去就算了（下次開始前 allWritten 會看出其實寫完了，不會退掉） */
async function markFinished(characterId: string, runId: string): Promise<void> {
    await kvReload(DIGEST_BACKUP_KEY);
    for (let tries = 0; tries < 2; tries++) {
        const latest = readStore();
        latest.runs[characterId] = (latest.runs[characterId] ?? []).map(item => {
            if (item.id !== runId) return item;
            const { unfinished: _done, ...rest } = item;
            return rest;
        });
        try { await writeStoreNow(latest); return; } catch { /* 再試一次 */ }
    }
}

/** 標著沒寫完，其實每一條、每一塊認知都寫好了（只差拿掉記號就被關掉，或記號那次沒存進去） */
async function allWritten(characterId: string, run: DigestRun): Promise<boolean> {
    if (run.kind !== "state") return false;
    const entries = new Map((await loadMemoryEntries(characterId, { strict: true })).map(entry => [entry.id, entry]));
    if (!run.digestIds.every(id => entries.has(id))) return false;
    if (!run.originals.every(entry => entries.get(entry.id)?.metadata?.digestRunId === run.id)) return false;
    const blocks = Object.entries(run.cognitionAfter ?? {});
    if (!blocks.length) return true;
    const now = await loadCognitionState(characterId);
    return blocks.every(([block, items]) => {
        const had = new Set((run.cognitionBefore?.[block as CognitionBlockId] ?? []).map(item => normalizeForDedup(item.text)));
        const has = now[block as CognitionBlockId].map(item => normalizeForDedup(item.text));
        // 太長的存的時候會剪短：開頭一樣就算
        return (items ?? []).map(item => normalizeForDedup(item.text)).every(key => had.has(key) || has.some(text => text === key || (text.length > 10 && key.startsWith(text))));
    });
}

/** 舊版消化（把零碎記憶寫成心得）留下的心得記憶。新版不再寫心得，但舊的照常保留。 */
export function isDigestEntry(entry: MemoryEntry): boolean {
    return entry.metadata?.origin === "digest" && !entry.metadata?.digestKind;
}

function isConsumed(entry: MemoryEntry): boolean {
    return Boolean(entry.metadata?.digestedAt || entry.metadata?.digestedInto);
}

// ── 選材料 ─────────────────────────────────────────────

export type DigestMaterial = {
    episodes: MemoryEntry[];
    unresolved: MemoryEntry[];
    hopes: MemoryEntry[];
    /** 便利貼上的事（判斷是否已結束） */
    pins?: MemoryEntry[];
};

/** 這次要看的材料：上次以來新記下的近況與心裡的事、還放不下的、還盼著的。 */
export function collectDigestMaterial(entries: MemoryEntry[], lastAt: number | undefined, now: number, reviewed: Record<string, number> = {}): DigestMaterial {
    const since = lastAt ?? now - FIRST_LOOKBACK_DAYS * DAY_MS;
    // 時間比現在還晚的（手機時間被調過）等到那時候再看
    const longTerm = entries.filter(entry => entry.type === "long_term" && !isClosed(entry) && !(Date.parse(entry.createdAt) > now));
    const episodes = longTerm
        .filter(entry => {
            const room = roomOf(entry);
            return (room === "recent" || room === "bond")
                && !isConsumed(entry)
                && entry.metadata?.origin !== "digest"
                && !isBox(entry)
                // 跟上次同一刻記下的也看：那次讀完才存好的不會漏（看過、用過的有記號）
                && Date.parse(entry.createdAt) >= since;
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(-MAX_EPISODES);
    const open = longTerm
        .filter(entry => roomOf(entry) === "unresolved" && unresolvedStateOf(entry) === "open")
        .sort((a, b) => b.importance - a.importance);
    const always = open.slice(0, UNRESOLVED_ALWAYS);
    const rest = open.slice(UNRESOLVED_ALWAYS)
        .sort((a, b) => (reviewed[a.id] ?? 0) - (reviewed[b.id] ?? 0) || b.importance - a.importance || a.createdAt.localeCompare(b.createdAt));
    const unresolved = [...always, ...rest.slice(0, MAX_UNRESOLVED - always.length)];
    const newest = (a: MemoryEntry, b: MemoryEntry) => b.createdAt.localeCompare(a.createdAt);
    const waiting = longTerm
        .filter(entry => roomOf(entry) === "hopes" && ["active", "anchor"].includes(hopeStateOf(entry)))
        .sort(newest);
    const turn = waiting.slice(HOPES_ALWAYS)
        .sort((a, b) => (reviewed[a.id] ?? 0) - (reviewed[b.id] ?? 0) || newest(a, b))
        .slice(0, MAX_HOPES - HOPES_ALWAYS);
    const hopes = [...waiting.slice(0, HOPES_ALWAYS), ...turn].sort(newest);
    const pins = longTerm.filter(entry => isPinned(entry, now)).slice(0, 10);
    return { episodes, unresolved, hopes, pins };
}

/** 自動消化要不要做：新經歷夠多，或過了 3 天且有東西可看。 */
export function shouldAutoDigest(material: DigestMaterial, lastAt: number | undefined, now: number): boolean {
    if (material.episodes.length >= 10) return true;
    const waited = !lastAt || now - lastAt >= 3 * DAY_MS;
    return waited && (material.episodes.length >= 4 || (material.episodes.length >= 1 && material.unresolved.length + material.hopes.length > 0));
}

// ── 提示詞與解析 ───────────────────────────────────────

function day(entry: MemoryEntry, timeZone?: string): string {
    // 跟總結同一個時區（角色那邊的），不然同一件事在消化時會差一天
    return (timeZone && memoryEventDateKey(entry, timeZone)) || localDateKey(memoryEventTime(entry));
}

/**
 * 個性推斷：消化時順便照人設判斷聯想方式與反芻傾向（不另外呼叫模型）。
 * 沒推斷過或超過 30 天才問；問過但模型沒給，一天內不再問。
 */
export const TEMPERAMENT_REFRESH_DAYS = 30;

export function needsTemperament(inferredAt: string | undefined, now: number, attemptedAt?: string): boolean {
    const tried = Date.parse(attemptedAt ?? "");
    if (Number.isFinite(tried) && now - tried < DAY_MS && now >= tried) return false;
    const at = Date.parse(inferredAt ?? "");
    return !Number.isFinite(at) || now - at >= TEMPERAMENT_REFRESH_DAYS * DAY_MS;
}

export function buildDigestPrompt(characterName: string, material: DigestMaterial, options?: { persona?: string; timeZone?: string; today?: string; /** 接在常駐認知的提示詞後面，同一次一起問 */ ride?: boolean }): string {
    const dayOf = (entry: MemoryEntry) => day(entry, options?.timeZone);
    const askTemperament = options?.persona !== undefined;
    const episodes = material.episodes.length
        ? material.episodes.map((entry, i) => `[E${i + 1}] ${dayOf(entry)}：${contentWithNotes(entry)}`).join("\n")
        : "（沒有）";
    const unresolved = material.unresolved.length
        ? material.unresolved.map((entry, i) => `[A${i + 1}] ${dayOf(entry)}：${contentWithNotes(entry)}`).join("\n")
        : "（沒有）";
    const hopes = material.hopes.length
        ? material.hopes.map((entry, i) => `[H${i + 1}] ${dayOf(entry)}${hopeStateOf(entry) === "anchor" ? "（惦記很久了）" : ""}：${contentWithNotes(entry)}`).join("\n")
        : "（沒有）";
    const pins = material.pins?.length
        ? material.pins.map((entry, i) => `[P${i + 1}] ${dayOf(entry)}：${contentWithNotes(entry)}`).join("\n")
        : "";
    const blocks = COGNITION_BLOCKS.filter(block => block.id !== "promises").map(block => `${block.id}（${block.label}）`).join("、");
    return `${options?.ride ? `

━━━━━━
【第二件事：回頭想一想】
清單寫完之後，再做這件事，兩件分開想，禁止因為前面寫過就省略。
` : ""}你是${characterName}。安靜下來，回頭看看最近記下的事，還有心裡放不下的、一直盼著的事。${options?.today ? `\n今天是 ${todayText(options.today)}。` : ""}

最近記下的事：
${episodes}

還放不下的事：
${unresolved}

一直盼著的事：
${hopes}
${pins ? `\n貼在便利貼上、近期要記得的事：\n${pins}\n` : ""}${askTemperament ? temperamentSection(options!.persona!) : ""}
請照實際情況判斷，大部分經歷就只是經歷，不用硬悟出什麼：
- 放不下的每一件：從最近的事看，是放下了（resolve）、更放不下（deepen）、慢慢淡了（fade），還是沒變（keep）
- 盼著的每一件：實現了（fulfilled）、落空了（disappointed），還是還在盼（keep）；等的那天已經過了、事情做完了，禁止再寫 keep
- 便利貼的每一件（如果有）：已經結束、不用再特別記著的標 done，日期過了、使用者取消了的也標 done，其他 keep
- worry：最近的事裡讓我真的擔心、想不通的，最多 ${MAX_WORRY} 條，沒有就空陣列
- aspire：最近的事裡讓我開始期待的，最多 ${MAX_ASPIRE} 條，沒有就空陣列
- distill：好幾件事合起來，讓我穩定地明白了什麼（不是一次性的情緒），最多 ${MAX_DISTILL} 條${options?.ride ? "，清單裡已經寫了的不用再寫" : ""}；block 選要收進哪一塊：${blocks}
- causes：最近的事裡有明確前因後果的兩件，例如 ["E1","E3"]，最多 ${MAX_CAUSES} 組
- insight：如果這次對自己有新的認識，用一句話寫下，寫成 {"text":"…","from":["E1"]}；${SELF_VIEW_RULE.split("{{char}}").join(characterName)}沒有就空字串
- 都用第一人稱「我」寫，「我」就是${characterName}；每條 20-80 字；不要編造上面沒有的事
- from 寫依據的經歷代號

${options?.ride ? `一樣只輸出一個 JSON 物件：前面清單的那幾個鍵照寫，最後再加一個 "digest" 鍵，值是下面這個物件` : "只輸出 JSON 物件，不要其他文字或程式碼框"}：
{"unresolved":[{"id":"A1","action":"keep","note":"…"}],"hopes":[{"id":"H1","action":"keep","note":"…"}],"pins":[{"id":"P1","action":"keep"}],"worry":[{"content":"…","importance":3,"tags":["…"],"from":["E2"]}],"aspire":[{"content":"…","importance":3,"tags":["…"],"from":["E4"]}],"distill":[{"text":"…","block":"impression","from":["E1","E5"]}],"causes":[["E1","E3"]],"insight":{"text":"…","from":["E1"]}${askTemperament ? ',"temperament":{"style":"story","rumination":0.3,"reason":"…"}' : ""}}`;
}

type Action<T extends string> = { id: string; action: T; note: string };
type NewItem = { content: string; importance: number; tags: string[]; from: string[] };
export type DigestOutput = {
    unresolved: Action<"resolve" | "deepen" | "fade" | "keep">[];
    hopes: Action<"fulfilled" | "disappointed" | "keep">[];
    pins?: Action<"done" | "keep">[];
    worry: NewItem[];
    aspire: NewItem[];
    distill: Array<{ text: string; block: CognitionBlockId; from: string[] }>;
    causes: Array<[string, string]>;
    insight: string;
    /** 從哪幾件事看出來的 */
    insightFrom?: string[];
    /** 照人設推斷的個性（有問才有） */
    temperament?: InferredTemperament;
};

/** 只收文字和數字；給成物件的不要，不然會變成「[object Object]」 */
const plain = (value: unknown): string => typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.map(plain).filter(Boolean) : [];
}

function parseActions<T extends string>(value: unknown, allowed: readonly T[]): Action<T>[] {
    if (!Array.isArray(value)) return [];
    const out: Action<T>[] = [];
    for (const raw of value) {
        if (!raw || typeof raw !== "object") continue;
        const record = raw as Record<string, unknown>;
        const action = String(record.action ?? "").trim() as T;
        const id = String(record.id ?? "").trim().toUpperCase();
        if (!id || !allowed.includes(action)) continue;
        out.push({ id, action, note: plain(record.note) });
    }
    return out;
}

function parseNewItems(value: unknown, max: number): NewItem[] {
    if (!Array.isArray(value)) return [];
    const out: NewItem[] = [];
    const scale = importanceScaleOf(value.map(raw => raw && typeof raw === "object" ? (raw as Record<string, unknown>).importance : undefined));
    for (const raw of value) {
        if (!raw || typeof raw !== "object") continue;
        const record = raw as Record<string, unknown>;
        const content = plain(record.content);
        if (!content) continue;
        const importance = importanceFromLevel(record.importance, scale);
        out.push({ content, importance, tags: strings(record.tags).slice(0, 5), from: strings(record.from).map(id => id.toUpperCase()) });
        if (out.length >= max) break;
    }
    return out;
}

const OUTPUT_KEYS = ["unresolved", "hopes", "pins", "worry", "aspire", "distill", "causes", "insight", "temperament"];

/** 搭常駐認知那次寫的：在 digest 那一格 */
const ridden = (text: string): string => { const data = extractJson(text, "{") as { digest?: unknown } | null; return data?.digest && typeof data.digest === "object" ? JSON.stringify(data.digest) : ""; };

/** 一份消化回覆裡寫了什麼，照感想、放不下的、期待分開列；分開跑、搭車跑的都讀得懂。讀不懂回 null */
export function digestSays(text: string): { insight: string[]; worry: string[]; aspire: string[]; distill: string[] } | null {
    const output = parseDigestOutput(ridden(text) || text);
    if (!output) return null;
    const SAY = { resolve: "放下了", deepen: "更放不下", fade: "慢慢淡了", keep: "", fulfilled: "實現了", disappointed: "落空了" } as const;
    const acts = (list: ReadonlyArray<{ id: string; action: keyof typeof SAY; note: string }>) => list.filter(item => SAY[item.action] || item.note).map(item => `${item.id}　${SAY[item.action] || "沒變"}${item.note ? `：${item.note}` : ""}`);
    return { insight: output.insight ? [output.insight] : [], worry: [...acts(output.unresolved), ...output.worry.map(item => item.content)], aspire: [...acts(output.hopes), ...output.aspire.map(item => item.content)], distill: output.distill.map(item => item.text) };
}

/** 解析消化結果。整段不是 JSON 物件，或裡面沒有一欄是要的（例如只有錯誤訊息），就回傳 null（什麼都不動）。 */
export function parseDigestOutput(text: string): DigestOutput | null {
    const data = extractJson(text, "{");
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const record = data as Record<string, unknown>;
    if (Object.keys(record).length > 0 && !OUTPUT_KEYS.some(key => key in record)) return null;
    const blockIds = COGNITION_BLOCKS.map(block => block.id) as readonly string[];
    const distill: DigestOutput["distill"] = [];
    if (Array.isArray(record.distill)) {
        for (const raw of record.distill) {
            if (!raw || typeof raw !== "object") continue;
            const item = raw as Record<string, unknown>;
            const textValue = plain(item.text ?? item.content);
            const block = String(item.block ?? "").trim();
            if (!textValue || !blockIds.includes(block)) continue;
            distill.push({ text: textValue, block: block as CognitionBlockId, from: strings(item.from).map(id => id.toUpperCase()) });
            if (distill.length >= MAX_DISTILL) break;
        }
    }
    const causes: Array<[string, string]> = [];
    if (Array.isArray(record.causes)) {
        for (const pair of record.causes) {
            const ids = strings(pair).map(id => id.toUpperCase());
            if (ids.length >= 2 && ids[0] !== ids[1]) causes.push([ids[0], ids[1]]);
            if (causes.length >= MAX_CAUSES) break;
        }
    }
    return {
        unresolved: parseActions(record.unresolved, ["resolve", "deepen", "fade", "keep"] as const),
        hopes: parseActions(record.hopes, ["fulfilled", "disappointed", "keep"] as const),
        pins: parseActions(record.pins, ["done", "keep"] as const),
        worry: parseNewItems(record.worry, MAX_WORRY),
        aspire: parseNewItems(record.aspire, MAX_ASPIRE),
        distill,
        causes,
        insight: plain(record.insight && typeof record.insight === "object" ? (record.insight as Record<string, unknown>).text : record.insight).slice(0, 160),
        insightFrom: record.insight && typeof record.insight === "object" ? strings((record.insight as Record<string, unknown>).from).map(id => id.toUpperCase()) : [],
        ...(parseTemperament(record.temperament) ? { temperament: parseTemperament(record.temperament) } : {}),
    };
}

// ── 套用（純函式） ──────────────────────────────────────

export type DigestPlan = {
    /** 要改的既有記憶（改好的樣子） */
    updates: MemoryEntry[];
    /** 要新增的記憶（還沒有向量） */
    created: MemoryEntry[];
    /** 要加進常駐認知的條目 */
    cognition: Array<{ block: CognitionBlockId; text: string; /** 從哪幾條記憶看出來的 */ from: string[]; /** 那幾條有兩個人私下的 */ private?: true }>;
    causeLinks: LinkMap;
    changes: string[];
    /** 跟 changes 一一對應：那一行說的是哪條記憶（沒動到那條就不寫那一行）；前因後果那行是空字串 */
    changeIds: string[];
};

function preview(text: string): string {
    const clean = text.replace(/\s+/g, " ").trim();
    return clean.length > 24 ? `${clean.slice(0, 24)}…` : clean;
}

export function planDigest(
    characterId: string,
    material: DigestMaterial,
    output: DigestOutput,
    runId: string,
    now: number,
    /** 今天是哪一天、每條是哪一天的事：日子過了、模型沒處理的才收得掉 */
    dates?: { today: string; dayOf: (entry: MemoryEntry) => string },
): DigestPlan {
    const iso = new Date(now).toISOString();
    const updates = new Map<string, MemoryEntry>();
    const changes: string[] = [];
    const changeIds: string[] = [];
    const note = (id: string, text: string) => { changes.push(text); changeIds.push(id); };
    // 模型把同一條寫兩次：只算第一次
    const handled = new Set<string>();
    const first = (id: string) => !handled.has(id) && Boolean(handled.add(id));
    const pick = (list: MemoryEntry[], prefix: string, id: string) => {
        const index = Number(id.replace(prefix, "")) - 1;
        return id.startsWith(prefix) && Number.isInteger(index) ? list[index] : undefined;
    };
    const current = (entry: MemoryEntry) => updates.get(entry.id) ?? entry;
    const withMeta = (entry: MemoryEntry, meta: Record<string, unknown>, extra?: Partial<MemoryEntry>): MemoryEntry => ({
        ...current(entry),
        ...extra,
        metadata: { ...(current(entry).metadata ?? {}), ...meta, digestRunId: runId },
    });

    for (const item of output.unresolved) {
        const entry = pick(material.unresolved, "A", item.id);
        if (!entry || !first(entry.id) || item.action === "keep") continue;
        if (item.action === "resolve") {
            updates.set(entry.id, withMeta(entry, { room: "bond", roomFrom: "unresolved", roomMovedAt: iso, unresolvedState: "resolved", resolvedAt: iso, ...(item.note ? { digestNote: item.note } : {}) }));
            note(entry.id, `放下了：${preview(entry.content)}（搬進${memoryRoomLabel("bond")}）`);
        } else if (item.action === "deepen") {
            const base = current(entry);
            updates.set(entry.id, withMeta(entry, { deepenCount: Number(base.metadata?.deepenCount ?? 0) + 1 }, { importance: Math.min(1, base.importance + 0.1) }));
            note(entry.id, `更放不下：${preview(entry.content)}`);
        } else if (item.action === "fade") {
            const base = current(entry);
            const importance = Math.round(base.importance * 0.7 * 1000) / 1000;
            updates.set(entry.id, withMeta(entry, importance < 0.15 ? { unresolvedState: "faded" } : {}, { importance }));
            note(entry.id, `慢慢淡了：${preview(entry.content)}`);
        }
    }
    for (const item of output.hopes) {
        const entry = pick(material.hopes, "H", item.id);
        if (!entry || !first(entry.id) || item.action === "keep") continue;
        if (item.action === "fulfilled") {
            updates.set(entry.id, withMeta(entry, { room: "bond", roomFrom: "hopes", roomMovedAt: iso, hopeState: "fulfilled", fulfilledAt: iso }));
            note(entry.id, `實現了：${preview(entry.content)}（搬進${memoryRoomLabel("bond")}）`);
        } else {
            updates.set(entry.id, withMeta(entry, { room: "unresolved", roomFrom: "hopes", roomMovedAt: iso, hopeState: "disappointed", unresolvedState: "open", disappointedAt: iso }));
            note(entry.id, `落空了：${preview(entry.content)}（搬進${memoryRoomLabel("unresolved")}）`);
        }
    }

    for (const item of output.pins ?? []) {
        const entry = pick(material.pins ?? [], "P", item.id);
        // 同一條裡還寫著沒到的日子：做完的只是其中一件，便利貼留著
        if (!entry || item.action !== "done" || (dates && futureDaysIn(entry.content, dates.dayOf(entry)).some(one => one.day > dates.today))) continue;
        updates.set(entry.id, withMeta(entry, { pinDone: iso, ...(stateOf(entry) === "open" ? { state: { is: "done", at: iso } } : {}) }));
        note(entry.id, `便利貼拿掉：${preview(entry.content)}`);
    }

    // 寫明的日子都過了、模型沒處理的：只是不再等，不當成做完或落空。盼著的收進心裡，便利貼拿下來。她自己寫的、改過的不動；一直都算數的不算
    const over = (entry: MemoryEntry) => Boolean(dates) && !isUserMemory(entry) && !updates.has(entry.id) && daysPassed(entry.content, dates!.dayOf(entry), dates!.today);
    for (const entry of material.hopes) if (over(entry)) {
        updates.set(entry.id, withMeta(entry, { room: "bond", roomFrom: "hopes", roomMovedAt: iso, hopeState: undefined }));
        note(entry.id, `日子過了：${preview(entry.content)}（搬進${memoryRoomLabel("bond")}）`);
    }
    for (const entry of material.pins ?? []) if (!current(entry).metadata?.pinDone && over(entry)) {
        updates.set(entry.id, withMeta(entry, { pinDone: iso }));
        note(entry.id, `便利貼拿掉：${preview(entry.content)}`);
    }

    const consumed = new Set<string>();
    /** 是從哪幾件給它看過的事來的（經歷、放不下的、盼著的、便利貼）；只有經歷算看過了 */
    const sourceIds = (from: string[]) => Array.from(new Set(from.flatMap(id => {
        const episode = pick(material.episodes, "E", id);
        if (episode) consumed.add(episode.id);
        return (episode ?? pick(material.unresolved, "A", id) ?? pick(material.hopes, "H", id) ?? pick(material.pins ?? [], "P", id))?.id ?? [];
    })));

    const given = holders([...material.episodes, ...material.unresolved, ...material.hopes, ...(material.pins ?? [])]);
    // 它說的來源是普通的，句子卻沿用到私下的那條：也算
    const hiddenTexts = [...given.values()].filter(entry => entry.metadata?.private === true).map(entry => currentContent(entry));
    const secret = (from: string[], text: string) => fromPrivate(from, given) || hiddenTexts.some(old => carries(text, old)) ? { private: true as const } : {};
    const created: MemoryEntry[] = [];
    const sourceApp = material.episodes[material.episodes.length - 1]?.sourceApp ?? "chat";
    const make = (item: NewItem, kind: "worry" | "aspire", index: number): MemoryEntry => ({
        id: `mem_lt_${kind}_${now}_${index}_${Math.random().toString(36).slice(2, 6)}`,
        characterId,
        sourceApp,
        type: "long_term",
        content: item.content,
        importance: item.importance,
        ...(item.tags.length ? { tags: item.tags } : {}),
        createdAt: iso,
        updatedAt: iso,
        metadata: {
            origin: "digest",
            scoreV: 2,
            digestKind: kind,
            digestRunId: runId,
            digestedFrom: sourceIds(item.from),
            ...secret(sourceIds(item.from), item.content),
            ...(kind === "worry"
                ? { room: "unresolved", unresolvedState: "open", mood: "anxious" }
                : { room: "hopes", hopeState: "active" }),
        },
    });
    const add = (kind: "worry" | "aspire", label: string) => (item: NewItem, i: number) => {
        // 指不出來從哪件事來的不寫，不然會多出沒發生過的事
        if (!sourceIds(item.from).length) return;
        const entry = make(item, kind, i);
        created.push(entry);
        note(entry.id, `${label}：${preview(item.content)}`);
    };
    output.worry.forEach(add("worry", "新的擔心"));
    output.aspire.forEach(add("aspire", "新的期待"));

    const cognition: DigestPlan["cognition"] = [];
    for (const item of output.distill) {
        // 每一塊都要指得出是從哪件事來的
        const from = sourceIds(item.from);
        if (from.length) cognition.push({ block: item.block, text: item.text, from, ...secret(from, item.text) });
    }
    const insightFrom = output.insight ? sourceIds(output.insightFrom ?? []) : [];
    if (insightFrom.length && !cognition.some(item => normalizeForDedup(item.text) === normalizeForDedup(output.insight))) {
        cognition.push({ block: "self_view", text: output.insight, from: insightFrom, ...secret(insightFrom, output.insight) });
    }

    for (const id of consumed) {
        const entry = material.episodes.find(item => item.id === id)!;
        updates.set(id, withMeta(entry, { digestedAt: iso }));
    }

    const causeLinks: LinkMap = {};
    for (const [a, b] of output.causes) {
        const first = pick(material.episodes, "E", a);
        const second = pick(material.episodes, "E", b);
        if (first && second && first.id !== second.id) causeLinks[linkKey(first.id, second.id)] = { t: "cause", s: 0.7 };
    }
    if (Object.keys(causeLinks).length) note("", `看出 ${Object.keys(causeLinks).length} 組前因後果`);

    return { updates: [...updates.values()], created, cognition, causeLinks, changes, changeIds };
}

/** 把領悟加進一塊常駐認知：重複的、她改掉的錯誤說法不加；滿了擠掉最早得知的（沒記時間的算最早）；她自己加的、改過的不動。 */
export function addToCognitionBlock(items: CognitionItem[], raw: string, limit: number, /** 從哪幾條記憶來、是哪一天的事 */ origin: Pick<CognitionItem, "from" | "at" | "private"> = {}): CognitionItem[] | null {
    const text = stripMark(raw), key = normalizeForDedup(text);
    if (!key || items.some(item => normalizeForDedup(item.text) === key || item.was?.some(old => normalizeForDedup(old) === key))) return null;
    const next = [...items];
    if (next.length >= limit) {
        let index = -1;
        next.forEach((item, i) => {
            if (!isHers(item) && (index < 0 || (item.since ?? "") < (next[index].since ?? ""))) index = i;
        });
        if (index < 0) return null;
        next.splice(index, 1);
    }
    next.push({ text, since: new Date().toISOString(), seen: 1, ...origin });
    return next;
}

// ── 執行 ───────────────────────────────────────────────

function stripEmbedding(entry: MemoryEntry): BackupEntry {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { embedding, ...rest } = entry;
    return rest;
}

const digestingSet = new Set<string>();

type DigestOptions = { force?: boolean; /** 只想一次、什麼都不存（記憶測驗拿來跟搭車的比） */ draft?: boolean; /** 搭別人那次呼叫：把要問的交給它，不自己打 */ ask?: CognitionAsk };
/**
 * 消化一次。force：手動按的，有材料就做。
 */
export async function runDigest(
    characterId: string,
    characterName: string,
    options?: DigestOptions,
): Promise<{ success: boolean; error?: string; report?: DigestReport }> {
    return withTabLock("digest", characterId, () => runDigestInner(characterId, characterName, options), { success: false, error: "正在消化中" });
}

async function runDigestInner(
    characterId: string,
    characterName: string,
    options?: DigestOptions,
): Promise<{ success: boolean; error?: string; report?: DigestReport }> {
    if (digestingSet.has(characterId)) return { success: false, error: "正在消化中" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "還沒設定記憶總結 API" };

    digestingSet.add(characterId);
    markMemoryBusy(characterId);
    try {
        // 上次寫到一半、還沒退回去的：先退完才做這次；還是退不了就先不做，也不打 API
        // 走到這裡已經拿到鎖，別的分頁沒有正在消化；這邊記得的可能是它寫到一半的樣子，先重讀
        await kvReload(DIGEST_BACKUP_KEY);
        const stuck = lastDigestRun(characterId);
        if (stuck?.unfinished) try {
            if (await allWritten(characterId, stuck)) await markFinished(characterId, stuck.id);
            else await withCognitionLock(characterId, () => undoDigestRun(characterId, stuck.id));
        } catch (error) {
            return { success: false, error: `上次的消化還沒退回，備份留著，下次會再退（${error instanceof Error ? error.message : String(error)}）` };
        }
        const now = Date.now();
        const storedLastAt = readStore().lastAt[characterId];
        // 上次的時間比現在還晚（手機時間被調回來過）：當成沒消化過，不然要等到那個時間才會再看
        const lastAt = storedLastAt > now ? undefined : storedLastAt;
        const entries = await loadMemoryEntries(characterId, { strict: true });
        const readable = withoutRetracted(entries, changedMessages(characterId)).filter(entry => !isFromMyNote(entry));
        // 上次的消化被復原過：那次看的事還沒算看過，從那次的起點再看一遍
        const redo = readStore().redoFrom?.[characterId];
        const since = redo === undefined ? lastAt : redo === null || redo > now ? undefined : redo;
        const material = collectDigestMaterial(readable, since, now, readStore().reviewed?.[characterId]);
        const total = material.episodes.length + material.unresolved.length + material.hopes.length;
        if (total === 0) return { success: false, error: "上次消化以來沒有新記下的事，也沒有放不下或盼著的事" };
        if (!options?.force && !shouldAutoDigest(redo === undefined ? material : collectDigestMaterial(readable, lastAt, now), lastAt, now)) return { success: false, error: "還不用消化" };

        // 個性還沒推斷（或很久沒推斷）就順便問；手動設定的照樣以手動為準
        const temperamentNow = loadTemperament(characterId);
        const timeZone = normalizeTimeZone(loadCharacters().find(item => item.id === characterId)?.timeZone) ?? undefined;
        const today = zonedDateKey(new Date(now).toISOString(), timeZone ?? getSystemTimeZone());
        const character = needsTemperament(temperamentNow.inferredAt, now, temperamentNow.attemptedAt)
            ? loadCharacters().find(item => item.id === characterId)
            : undefined;
        const persona = character
            ? [character.persona, character.personality].map(text => (text ?? "").trim()).filter(Boolean).join("\n")
            : undefined;
        const promptOptions = { ...(persona !== undefined ? { persona } : {}), ...(timeZone ? { timeZone } : {}), today };
        const result = options?.ask ? await options.ask(buildDigestPrompt(characterName, material, { ...promptOptions, ride: true })) : await simpleLLMCall(
            apiConfig,
            [{ role: "user", content: withPlainTaiwan(buildDigestPrompt(characterName, material, promptOptions) + memoryPeopleSection(characterName, memoryUserName(characterId), "first") + "\n- 只能用上面已經有的內容，禁止新增關於使用者的事實。" + MEMORY_WRITING_RULES) }],
            { temperature: 0.3, label: `認知消化·${characterName}` },
        );
        if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
        // 問過就記下時間：模型沒給也一天內不再問
        if (persona !== undefined && result.content) {
            try { saveTemperamentAttempt(characterId, now); } catch { /* 下次再問 */ }
        }
        if (!result.content) return { success: false, error: result.error || "認知消化失敗" };
        if (result.wasTruncated) return { success: false, error: "認知消化結果疑似被截斷，記憶沒有變動" };
        const output = parseDigestOutput(options?.ask ? ridden(result.content) : result.content);
        if (!output) return { success: false, error: "認知消化結果無法解析，記憶沒有變動" };

        if (options?.draft) return { success: true };

        const runId = `digest_${now}_${Math.random().toString(36).slice(2, 8)}`;
        const plan = planDigest(characterId, material, output, runId, now, { today, dayOf: entry => day(entry, timeZone) });
        const known = new Map(entries.map(entry => [entry.id, entry])), user = memoryUserName(characterId);
        const from = (ids: unknown) => (Array.isArray(ids) ? ids : []).map(id => known.get(String(id))).filter((entry): entry is MemoryEntry => Boolean(entry));
        // 只有玩笑、故事、猜的當根據的不收
        const refused = new Set(plan.created.filter(entry => !from(entry.metadata?.digestedFrom).some(usableSource)).map(entry => entry.id));
        if (refused.size) {
            plan.created = plan.created.filter(entry => !refused.has(entry.id));
            plan.changes = plan.changes.filter((_, i) => !refused.has(plan.changeIds[i]));
            plan.changeIds = plan.changeIds.filter(id => !refused.has(id));
        }

        // 新記憶的向量
        const config = loadMemoryConfig();
        const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
            await prefetchEmbeddings(plan.created.map(entry => entry.content), embeddingApiConfig);
            for (const entry of plan.created) {
                try {
                    entry.embedding = (await generateEmbedding(entry.content, embeddingApiConfig)) ?? undefined;
                } catch { /* 沒向量也能靠關鍵字與時間 */ }
            }
        }

        // 等模型的時候她刪掉或改過內容的：從那件事想出來的都不留，不然刪掉的事會換個樣子回來
        const nowContents = new Map((await loadMemoryEntries(characterId, { strict: true })).map(entry => [entry.id, entry.content]));
        const lost = new Set([...material.episodes, ...material.unresolved, ...material.hopes, ...(material.pins ?? [])]
            .filter(entry => nowContents.get(entry.id) !== entry.content).map(entry => entry.id));
        if (lost.size > 0) {
            // 沒寫是從哪件事來的，分不出來，也不留
            const kept = (from: unknown) => Array.isArray(from) && from.length > 0 && !from.some(id => lost.has(String(id)));
            plan.created = plan.created.filter(entry => kept(entry.metadata?.digestedFrom));
            plan.cognition = plan.cognition.filter(item => kept(item.from));
            plan.causeLinks = Object.fromEntries(Object.entries(plan.causeLinks).filter(([key]) => ![...lost].some(id => key.includes(id))));
            output.insight = "";
        }

        // 從這裡到寫完排隊做：核心整理、補寫也會動同一塊認知
        return await withCognitionLock(characterId, async () => {
        // 常駐認知：算出要寫的區塊
        const cognitionState = plan.cognition.length ? await loadCognitionState(characterId) : null;
        const cognitionWrites = new Map<CognitionBlockId, CognitionItem[]>();
        const cognitionAdded: string[] = [];
        if (cognitionState) {
            for (const item of plan.cognition) {
                const sources = from(item.from);
                if (!acceptsInsight(item.block, item.text, sources, { ...cognitionState, ...Object.fromEntries(cognitionWrites) } as CognitionState, user)) { if (item.text === output.insight) output.insight = ""; continue; }
                const block = COGNITION_BLOCKS.find(b => b.id === item.block)!;
                const base = cognitionWrites.get(item.block) ?? cognitionState[item.block];
                const next = addToCognitionBlock(base, item.text, block.limit, { from: item.from, ...(item.private ? { private: true } : {}), at: sources.map(entry => day(entry, timeZone)).sort().at(-1) });
                if (next) {
                    cognitionWrites.set(item.block, next);
                    cognitionAdded.push(`【${block.label}】${item.text}`);
                }
            }
        }

        // 先備份，再動記憶；備份寫不進去就整個不做
        const before = new Map(entries.map(entry => [entry.id, entry]));
        // 等模型的時候她改過或刪掉的：這次不動它們
        const current = new Map((await loadMemoryEntries(characterId, { strict: true })).map(entry => [entry.id, entry]));
        plan.updates = plan.updates.filter(entry => {
            const now = current.get(entry.id);
            const was = before.get(entry.id);
            return Boolean(now && was && memorySnapshot(now) === memorySnapshot(was));
        });
        // 沒動到的那幾條不寫進紀錄（她可能就是不想再看到那件事）
        const touched = new Set([...plan.updates, ...plan.created].map(entry => entry.id));
        const causeCount = Object.keys(plan.causeLinks).length;
        const describe = () => plan.changes.flatMap((text, i) => plan.changeIds[i] ? touched.has(plan.changeIds[i]) ? [text] : [] : causeCount ? [`看出 ${causeCount} 組前因後果`] : []);
        const report: DigestReport = {
            at: now,
            runId,
            reviewed: { episodes: material.episodes.length, unresolved: material.unresolved.length, hopes: material.hopes.length },
            changes: describe(),
            cognition: cognitionAdded,
            ...(output.insight ? { insight: output.insight } : {}),
        };
        const linksNow = causeCount ? loadLinks(characterId) : {};
        // 別的角色可能剛寫過同一份紀錄：重讀最新的，只動自己這格
        await kvReload(DIGEST_BACKUP_KEY);
        const store = readStore(), storedBefore = kvGet(DIGEST_BACKUP_KEY);
        const run: DigestRun = {
            id: runId,
            at: now,
            kind: "state",
            digestIds: plan.created.map(entry => entry.id),
            originals: plan.updates.map(entry => stripEmbedding(before.get(entry.id) ?? entry)),
            cognitionBefore: Object.fromEntries([...cognitionWrites.keys()].map(block => [block, cognitionState![block]])),
            cognitionAfter: Object.fromEntries(cognitionWrites),
            cognitionMarks: 2,
            importanceAfter: Object.fromEntries(plan.updates.map(entry => [entry.id, entry.importance])),
            roomAfter: Object.fromEntries(plan.updates.map(entry => [entry.id, entry.metadata?.room ?? null])),
            since: since ?? null,
            unfinished: true,
            ...(causeCount ? { linksBefore: Object.fromEntries(Object.keys(plan.causeLinks).map(key => [key, linksNow[key] ?? null])) } : {}),
        };
        store.runs[characterId] = [...(store.runs[characterId] ?? []), run].slice(-KEEP_RUNS);
        store.lastAt[characterId] = now;
        if (store.redoFrom) delete store.redoFrom[characterId];
        // 輪到誰了：這次看過的記下時間，刪掉的不佔
        const seen = store.reviewed?.[characterId] ?? {};
        const shown = new Set([...material.unresolved, ...material.hopes].map(entry => entry.id));
        store.reviewed = {
            ...(store.reviewed ?? {}),
            [characterId]: Object.fromEntries([...current.values()].flatMap(entry => shown.has(entry.id) ? [[entry.id, now]] : seen[entry.id] ? [[entry.id, seen[entry.id]]] : [])),
        };
        store.reports = { ...(store.reports ?? {}), [characterId]: [...(store.reports?.[characterId] ?? []), report].slice(-KEEP_REPORTS) };
        try {
            await writeStoreNow(store);
        } catch (error) {
            // 沒存進去：這邊記得的也換回原本的，不然會以為有一次消化做到一半
            try { kvSet(DIGEST_BACKUP_KEY, storedBefore ?? JSON.stringify({ runs: {}, lastAt: {}, reports: {} })); } catch { /* 下次重讀 */ }
            return { success: false, error: `備份寫入失敗，記憶沒有變動（${error instanceof Error ? error.message : String(error)}）` };
        }

        try {
            for (const entry of plan.created) {
                if (!(await saveMemoryEntry(entry))) throw new Error("記憶資料庫打不開");
            }
            let skipped = false;
            for (const entry of plan.updates) if (!(await saveIfUnchanged(entry, before.get(entry.id)!))) { touched.delete(entry.id); skipped = true; }
            if (skipped) {
                // 存的前一刻又被她改過或刪掉的：紀錄裡也拿掉
                report.changes = describe();
                const latest = readStore();
                latest.reports = { ...(latest.reports ?? {}), [characterId]: (latest.reports?.[characterId] ?? []).map(item => item.runId === runId ? report : item) };
                writeStore(latest);
            }
            // 被擠掉的是她改過的：另外留底，之後也找得回來
            const pushed: ReviseRecord[] = [];
            for (const [block, items] of cognitionWrites) for (const item of cognitionState![block]) {
                const source = item.edited && !items.includes(item) ? entries.find(entry => entry.type === "cognition" && entry.metadata?.block === block) : undefined;
                if (source) pushed.push(buildCognitionRecord(source, block, { ...item, ...(item.private || mayBePrivate(item.from, holders(entries)) ? { private: true as const } : {}) }, "crowded", null, new Date(now).toISOString(), pushed.length));
            }
            await saveReviseRecords(characterId, pushed);
            for (const [block, items] of cognitionWrites) await saveCognitionBlock(characterId, block, items);
            await markFinished(characterId, runId);
        } catch (error) {
            // 寫到一半：用剛寫好的備份退回去
            const why = error instanceof Error ? error.message : String(error);
            try {
                await undoDigestRun(characterId, runId);
            } catch {
                // 退不回去：備份留著，「還沒寫完」的記號也還在，下次消化前先退完
                return { success: false, error: `記憶寫入失敗，還沒全部退回，備份留著，下次會再退（${why}）` };
            }
            return { success: false, error: `記憶寫入失敗，已退回（${why}）` };
        }
        // 前因後果（消化時看出來的）＋新寫的心得跟舊記憶的時間／心情／人事連結（不呼叫模型）
        try {
            const fresh = plan.created.filter(entry => entry.type === "long_term");
            const freshIds = new Set(fresh.map(entry => entry.id));
            const autoLinks = fresh.length ? buildAutoLinks(fresh, entries.filter(entry => entry.type === "long_term" && !freshIds.has(entry.id))) : {};
            const added = { ...autoLinks, ...plan.causeLinks };
            if (Object.keys(added).length) addLinks(characterId, added);
        } catch { /* 連結建不起來不影響消化結果 */ }
        if (persona !== undefined && output.temperament) {
            try { saveInferredTemperament(characterId, output.temperament, now); } catch { /* 下次再推斷 */ }
        }
        try {
            await consolidateRooms(characterId);
        } catch { /* 房間下次再整理 */ }
        return { success: true, report };
        });
    } finally {
        digestingSet.delete(characterId);
        unmarkMemoryBusy(characterId);
    }
}

/** 長期總結後順便檢查：開著、而且有夠多新經歷（或過了幾天且有放不下／盼著的事）才做。 */
export async function maybeRunDigest(characterId: string, characterName: string): Promise<void> {
    const config = loadMemoryConfig();
    if (config.digestEnabled === false || isExamRunning()) return;
    const result = await runDigest(characterId, characterName);
    if (!result.success) console.info("[MemoryDigest] skipped:", result.error);
}

/** 整理常駐認知時順便看要不要消化：該做才搭同一次呼叫，不該做就不動。force：不看時候（記憶測驗用） */
export async function digestRide(characterId: string, characterName: string, ask: CognitionAsk, force = false): Promise<void> {
    if (!DIGEST_RIDES || (!force && (loadMemoryConfig().digestEnabled === false || isExamRunning()))) return;
    const result = await runDigest(characterId, characterName, { ask, force });
    if (!result.success) console.info("[MemoryDigest] ride skipped:", result.error);
}
/** 併在一起想得比較淺的話，改成 false 就拆回兩次 */
const DIGEST_RIDES = true;

/** 最近一次還能復原的消化。 */
export function lastDigestRun(characterId: string): DigestRun | null {
    const runs = readStore().runs[characterId] ?? [];
    return runs[runs.length - 1] ?? null;
}

/** 消化紀錄（新到舊）。 */
export function loadDigestReports(characterId: string): DigestReport[] {
    return [...(readStore().reports?.[characterId] ?? [])].reverse();
}

/** 消化（state 版）會寫的 metadata 欄位 */
const DIGEST_META_KEYS = ["room", "roomFrom", "roomMovedAt", "unresolvedState", "resolvedAt", "digestNote", "hopeState", "fulfilledAt", "disappointedAt", "digestRunId", "deepenCount", "pinDone", "digestedAt", "state"];

const ROOM_META_KEYS = ["room", "roomFrom", "roomMovedAt", "unresolvedState", "resolvedAt", "hopeState", "fulfilledAt", "disappointedAt"];

export function restoreDigestMeta(now: MemoryEntry["metadata"], original: MemoryEntry["metadata"]): MemoryEntry["metadata"] {
    const out: Record<string, unknown> = { ...(now ?? {}) };
    const before = (original ?? {}) as Record<string, unknown>;
    for (const key of DIGEST_META_KEYS) {
        if (key in before) out[key] = before[key];
        else delete out[key];
    }
    return out as MemoryEntry["metadata"];
}

/** 退回一塊常駐認知：拿掉那次消化加的、放回被它擠掉的；手動條目和之後的變動保留。 */
function undoCognitionItems(before: CognitionItem[], after: CognitionItem[] | undefined, now: CognitionItem[]): CognitionItem[] {
    const keys = (items: CognitionItem[]) => new Set(items.map(item => normalizeForDedup(item.text)));
    const had = keys(before);
    if (!after) return [...before, ...now.filter(item => isHers(item) && !had.has(normalizeForDedup(item.text)))];
    const wrote = keys(after);
    const added = new Set([...wrote].filter(key => !had.has(key)));
    const kept = now.filter(item => isHers(item) || !added.has(normalizeForDedup(item.text)));
    const present = keys(kept);
    return [...before.filter(item => !wrote.has(normalizeForDedup(item.text)) && !present.has(normalizeForDedup(item.text))), ...kept];
}

async function undoDigestRun(characterId: string, runId: string): Promise<void> {
    const run = (readStore().runs[characterId] ?? []).find(item => item.id === runId);
    if (!run) throw new Error("找不到這次消化的備份");
    const current = new Map((await loadMemoryEntries(characterId, { strict: true })).map(entry => [entry.id, entry]));
    await deleteMemoryEntries(run.digestIds);
    // 有一條沒寫進去就停下來：備份留著，下次從頭再退一遍，結果一樣
    const put = async (entry: MemoryEntry) => { if (!(await saveMemoryEntry(entry))) throw new Error("記憶資料庫打不開"); };
    for (const original of run.originals) {
        const now = current.get(original.id);
        if (run.kind === "state") {
            // 之後被她刪掉的不放回來
            if (!now) continue;
            // 寫到一半就停的：這條還沒輪到，她中途改了什麼都照舊
            if (run.unfinished && now.metadata?.digestRunId !== run.id) continue;
            // 新版：退回消化前的房間、狀態與重要度；內容與向量用現在的
            // 只退回消化會動的欄位；之後才加上的（進事件盒、搬房間以外的標記、便利貼）保留
            const after = run.importanceAfter?.[original.id];
            const importance = after === undefined || now.importance === after ? original.importance : now.importance;
            const metadata = restoreDigestMeta(now.metadata, original.metadata) ?? {};
            // 消化完她自己搬過房間的：房間和狀態照她的
            const room = run.roomAfter?.[original.id];
            if (room !== undefined && now.metadata?.editedByUser && (now.metadata.room ?? null) !== room) {
                for (const key of ROOM_META_KEYS) if (key in now.metadata) metadata[key] = now.metadata[key]; else delete metadata[key];
            }
            const base: MemoryEntry = { ...now, importance, metadata };
            await put(base);
            continue;
        }
        // 舊版：還在的沿用現在的內容（可能後來被改過），只拿掉消化標記；被清掉的照備份放回（沒有向量）
        const base: MemoryEntry = now ?? { ...original };
        const metadata = { ...(base.metadata ?? {}) };
        delete metadata.digestedInto;
        await put({ ...base, metadata });
    }
    const cognitionNow = Object.keys(run.cognitionBefore ?? {}).length ? await loadCognitionState(characterId) : null;
    for (const [key, items] of Object.entries(run.cognitionBefore ?? {})) {
        const block = key as CognitionBlockId;
        await saveCognitionBlock(characterId, block, undoCognitionItems(run.cognitionMarks ? items ?? [] : (items ?? []).map(({ manual, ...item }) => manual ? { ...item, edited: true } : item), run.cognitionAfter?.[block], cognitionNow![block]));
    }
    if (run.linksBefore && !restoreCauseLinks(characterId, run.linksBefore)) throw new Error("前因後果的連結寫不進去");
    // 全部寫成功才拿掉備份；寫的時候別的角色可能動過同一份紀錄，重讀最新的
    const store = readStore();
    if (run.since !== undefined) store.redoFrom = { ...(store.redoFrom ?? {}), [characterId]: run.since };
    store.runs[characterId] = (store.runs[characterId] ?? []).filter(item => item.id !== runId);
    if (store.reports?.[characterId]) store.reports[characterId] = store.reports[characterId].filter(report => report.runId !== runId);
    writeStore(store);
}

/** 復原最近一次消化：刪掉那次新增的記憶，被改過的記憶與常駐認知退回消化前的樣子。 */
export async function undoLastDigest(characterId: string): Promise<{ success: boolean; error?: string }> {
    const busy: { success: boolean; error?: string } = { success: false, error: "正在消化中" };
    if (digestingSet.has(characterId)) return busy;
    // 跟消化用同一把鎖：別的分頁正寫到一半時不能退
    return withTabLock("digest", characterId, () => withCognitionLock(characterId, async () => {
        await kvReload(DIGEST_BACKUP_KEY);
        const run = lastDigestRun(characterId);
        if (!run) return { success: false, error: "沒有可以復原的消化" };
        try {
            await undoDigestRun(characterId, run.id);
            return { success: true };
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : String(error) };
        }
    }), busy);
}

export function describeDigestRun(run: DigestRun): string {
    const d = new Date(run.at);
    if (run.kind === "state") {
        return `上次 ${d.getMonth() + 1}/${d.getDate()}：改了 ${run.originals.length} 條、新增 ${run.digestIds.length} 條、常駐認知 ${Object.keys(run.cognitionBefore ?? {}).length} 塊`;
    }
    const categories = new Set(run.originals.map(entry => memoryCategoryLabel(entry.category)).filter(Boolean));
    const label = categories.size === 1 ? `「${[...categories][0]}」` : "";
    return `上次 ${d.getMonth() + 1}/${d.getDate()}：${run.originals.length} 條${label}記憶→${run.digestIds.length} 條心得`;
}
