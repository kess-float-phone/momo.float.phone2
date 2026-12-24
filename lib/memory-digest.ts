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
// 沒推斷過個性（或超過 30 天）時，順便請模型照人設判斷聯想方式與反芻傾向（存在 memory-links 的 temperament；手動設定優先）。

import type { CognitionBlockId, MemoryEntry } from "./memory-types";
import { localDateKey, memoryEventDateKey, memoryEventTime } from "./memory-event-time";
import { normalizeTimeZone } from "./character-time";
import { COGNITION_BLOCKS, memoryCategoryLabel } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryEntry, deleteMemoryEntries } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { extractJson, importanceFromLevel, importanceScaleOf, normalizeForDedup } from "./memory-scoring";
import { generateEmbedding, prefetchEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { hopeStateOf, isPinned, roomOf, unresolvedStateOf, memoryRoomLabel } from "./memory-rooms";
import { ASSOCIATION_STYLES, addLinks, buildAutoLinks, isAssociationStyle, linkKey, loadTemperament, saveInferredTemperament, saveTemperamentAttempt, type AssociationStyle, type LinkMap } from "./memory-links";
import { loadCharacters } from "./character-storage";
import { markMemoryBusy, unmarkMemoryBusy, withTabLock } from "./memory-busy";
import { loadCognitionState, saveCognitionBlock, type CognitionItem } from "./memory-cognition";
import { consolidateRooms } from "./memory-consolidation";
import { isBox } from "./memory-boxes";
import { memorySnapshot, saveIfUnchanged } from "./memory-patch";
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
    /** 消化後的重要度：之後又被改過的就不退 */
    importanceAfter?: Record<string, number>;
};

type DigestStore = {
    runs: Record<string, DigestRun[]>;
    lastAt: Record<string, number>;
    reports?: Record<string, DigestReport[]>;
    /** 放不下的、盼著的事各自上次被拿出來看是什麼時候（角色 → 記憶 id → 時間） */
    reviewed?: Record<string, Record<string, number>>;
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
            };
        }
    } catch { /* 壞掉當沒有 */ }
    return { runs: {}, lastAt: {}, reports: {} };
}

function writeStore(store: DigestStore): void {
    kvSet(DIGEST_BACKUP_KEY, JSON.stringify(store));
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
    const longTerm = entries.filter(entry => entry.type === "long_term");
    const episodes = longTerm
        .filter(entry => {
            const room = roomOf(entry);
            return (room === "recent" || room === "bond")
                && !isConsumed(entry)
                && entry.metadata?.origin !== "digest"
                && !isBox(entry)
                && Date.parse(entry.createdAt) > since;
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

function temperamentSection(persona: string): string {
    const styles = ASSOCIATION_STYLES.map(style => `${style.id}（${style.label}：${style.hint}）`).join("、");
    return `
關於我的個性（照這段人設判斷，不要寫成記憶）：
${persona.slice(0, 1200) || "（沒有）"}
- temperament：照人設判斷我想事情的方式。style 只能從這些選一個：${styles}；rumination 是 0 到 1 的小數，我有多容易反覆想起放不下的事（0～0.2 灑脫、0.3～0.5 一般、0.6～0.8 容易糾結、0.9～1 很執著）
`;
}

export function buildDigestPrompt(characterName: string, material: DigestMaterial, options?: { persona?: string; timeZone?: string }): string {
    const dayOf = (entry: MemoryEntry) => day(entry, options?.timeZone);
    const askTemperament = options?.persona !== undefined;
    const episodes = material.episodes.length
        ? material.episodes.map((entry, i) => `[E${i + 1}] ${dayOf(entry)}：${entry.content}`).join("\n")
        : "（沒有）";
    const unresolved = material.unresolved.length
        ? material.unresolved.map((entry, i) => `[A${i + 1}] ${dayOf(entry)}：${entry.content}`).join("\n")
        : "（沒有）";
    const hopes = material.hopes.length
        ? material.hopes.map((entry, i) => `[H${i + 1}] ${dayOf(entry)}${hopeStateOf(entry) === "anchor" ? "（惦記很久了）" : ""}：${entry.content}`).join("\n")
        : "（沒有）";
    const pins = material.pins?.length
        ? material.pins.map((entry, i) => `[P${i + 1}] ${dayOf(entry)}：${entry.content}`).join("\n")
        : "";
    const blocks = COGNITION_BLOCKS.map(block => `${block.id}（${block.label}）`).join("、");
    return `你是${characterName}。安靜下來，回頭看看最近記下的事，還有心裡放不下的、一直盼著的事。

最近記下的事：
${episodes}

還放不下的事：
${unresolved}

一直盼著的事：
${hopes}
${pins ? `\n貼在便利貼上、近期要記得的事：\n${pins}\n` : ""}${askTemperament ? temperamentSection(options!.persona!) : ""}
請照實際情況判斷，大部分經歷就只是經歷，不用硬悟出什麼：
- 放不下的每一件：從最近的事看，是放下了（resolve）、更放不下（deepen）、慢慢淡了（fade），還是沒變（keep）
- 盼著的每一件：實現了（fulfilled）、落空了（disappointed），還是還在盼（keep）
- 便利貼的每一件（如果有）：已經結束、不用再特別記著的標 done，其他 keep
- worry：最近的事裡讓我真的擔心、想不通的，最多 ${MAX_WORRY} 條，沒有就空陣列
- aspire：最近的事裡讓我開始期待的，最多 ${MAX_ASPIRE} 條，沒有就空陣列
- distill：好幾件事合起來，讓我穩定地明白了什麼（不是一次性的情緒），最多 ${MAX_DISTILL} 條；block 選要收進哪一塊：${blocks}
- causes：最近的事裡有明確前因後果的兩件，例如 ["E1","E3"]，最多 ${MAX_CAUSES} 組
- insight：如果這次對自己有新的認識，用一句話寫下；沒有就空字串
- 都用第一人稱「我」寫，「我」就是${characterName}；每條 20-80 字；不要編造上面沒有的事
- from 寫依據的經歷代號

只輸出 JSON 物件，不要其他文字或程式碼框：
{"unresolved":[{"id":"A1","action":"keep","note":"…"}],"hopes":[{"id":"H1","action":"keep","note":"…"}],"pins":[{"id":"P1","action":"keep"}],"worry":[{"content":"…","importance":3,"tags":["…"],"from":["E2"]}],"aspire":[{"content":"…","importance":3,"tags":["…"],"from":["E4"]}],"distill":[{"text":"…","block":"impression","from":["E1","E5"]}],"causes":[["E1","E3"]],"insight":""${askTemperament ? ',"temperament":{"style":"story","rumination":0.3}' : ""}}`;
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
    /** 照人設推斷的個性（有問才有） */
    temperament?: { style?: AssociationStyle; rumination?: number };
};

function parseTemperament(value: unknown): DigestOutput["temperament"] {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const style = typeof record.style === "string" && isAssociationStyle(record.style.trim()) ? record.style.trim() as AssociationStyle : undefined;
    const num = Number(record.rumination ?? record.ruminationTendency);
    const rumination = record.rumination !== undefined || record.ruminationTendency !== undefined
        ? (Number.isFinite(num) ? Math.round(Math.max(0, Math.min(1, num)) * 10) / 10 : undefined)
        : undefined;
    if (!style && rumination === undefined) return undefined;
    return { ...(style ? { style } : {}), ...(rumination !== undefined ? { rumination } : {}) };
}

function strings(value: unknown): string[] {
    return Array.isArray(value) ? value.map(item => String(item).trim()).filter(Boolean) : [];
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
        out.push({ id, action, note: String(record.note ?? "").trim() });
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
        const content = String(record.content ?? "").trim();
        if (!content) continue;
        const importance = importanceFromLevel(record.importance, scale);
        out.push({ content, importance, tags: strings(record.tags).slice(0, 5), from: strings(record.from).map(id => id.toUpperCase()) });
        if (out.length >= max) break;
    }
    return out;
}

/** 解析消化結果。整段不是 JSON 物件就回傳 null（什麼都不動）。 */
export function parseDigestOutput(text: string): DigestOutput | null {
    const data = extractJson(text, "{");
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const record = data as Record<string, unknown>;
    const blockIds = COGNITION_BLOCKS.map(block => block.id) as readonly string[];
    const distill: DigestOutput["distill"] = [];
    if (Array.isArray(record.distill)) {
        for (const raw of record.distill) {
            if (!raw || typeof raw !== "object") continue;
            const item = raw as Record<string, unknown>;
            const textValue = String(item.text ?? item.content ?? "").trim();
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
        insight: typeof record.insight === "string" ? record.insight.trim().slice(0, 160) : "",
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
    cognition: Array<{ block: CognitionBlockId; text: string }>;
    causeLinks: LinkMap;
    changes: string[];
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
): DigestPlan {
    const iso = new Date(now).toISOString();
    const updates = new Map<string, MemoryEntry>();
    const changes: string[] = [];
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
        if (!entry || item.action === "keep") continue;
        if (item.action === "resolve") {
            updates.set(entry.id, withMeta(entry, { room: "bond", roomFrom: "unresolved", roomMovedAt: iso, unresolvedState: "resolved", resolvedAt: iso, ...(item.note ? { digestNote: item.note } : {}) }));
            changes.push(`放下了：${preview(entry.content)}（搬進${memoryRoomLabel("bond")}）`);
        } else if (item.action === "deepen") {
            const base = current(entry);
            updates.set(entry.id, withMeta(entry, { deepenCount: Number(base.metadata?.deepenCount ?? 0) + 1 }, { importance: Math.min(1, base.importance + 0.1) }));
            changes.push(`更放不下：${preview(entry.content)}`);
        } else if (item.action === "fade") {
            const base = current(entry);
            const importance = Math.round(base.importance * 0.7 * 1000) / 1000;
            updates.set(entry.id, withMeta(entry, importance < 0.15 ? { unresolvedState: "faded" } : {}, { importance }));
            changes.push(`慢慢淡了：${preview(entry.content)}`);
        }
    }
    for (const item of output.hopes) {
        const entry = pick(material.hopes, "H", item.id);
        if (!entry || item.action === "keep") continue;
        if (item.action === "fulfilled") {
            updates.set(entry.id, withMeta(entry, { room: "bond", roomFrom: "hopes", roomMovedAt: iso, hopeState: "fulfilled", fulfilledAt: iso }));
            changes.push(`實現了：${preview(entry.content)}（搬進${memoryRoomLabel("bond")}）`);
        } else {
            updates.set(entry.id, withMeta(entry, { room: "unresolved", roomFrom: "hopes", roomMovedAt: iso, hopeState: "disappointed", unresolvedState: "open", disappointedAt: iso }));
            changes.push(`落空了：${preview(entry.content)}（搬進${memoryRoomLabel("unresolved")}）`);
        }
    }

    for (const item of output.pins ?? []) {
        const entry = pick(material.pins ?? [], "P", item.id);
        if (!entry || item.action !== "done") continue;
        updates.set(entry.id, withMeta(entry, { pinDone: iso }));
        changes.push(`便利貼拿掉：${preview(entry.content)}`);
    }

    const consumed = new Set<string>();
    const sourceIds = (from: string[]) => from
        .map(id => pick(material.episodes, "E", id))
        .filter((entry): entry is MemoryEntry => Boolean(entry))
        .map(entry => { consumed.add(entry.id); return entry.id; });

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
            ...(kind === "worry"
                ? { room: "unresolved", unresolvedState: "open", mood: "anxious" }
                : { room: "hopes", hopeState: "active" }),
        },
    });
    output.worry.forEach((item, i) => { created.push(make(item, "worry", i)); changes.push(`新的擔心：${preview(item.content)}`); });
    output.aspire.forEach((item, i) => { created.push(make(item, "aspire", i)); changes.push(`新的期待：${preview(item.content)}`); });

    const cognition: DigestPlan["cognition"] = [];
    for (const item of output.distill) {
        sourceIds(item.from);
        cognition.push({ block: item.block, text: item.text });
    }
    if (output.insight && !cognition.some(item => normalizeForDedup(item.text) === normalizeForDedup(output.insight))) {
        cognition.push({ block: "self_view", text: output.insight });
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
    if (Object.keys(causeLinks).length) changes.push(`看出 ${Object.keys(causeLinks).length} 組前因後果`);

    return { updates: [...updates.values()], created, cognition, causeLinks, changes };
}

/** 把領悟加進一塊常駐認知：重複的不加；滿了就擠掉最早得知的非手動條目（沒記時間的算最早）。 */
export function addToCognitionBlock(items: CognitionItem[], text: string, limit: number): CognitionItem[] | null {
    const key = normalizeForDedup(text);
    if (!key || items.some(item => normalizeForDedup(item.text) === key)) return null;
    const next = [...items];
    if (next.length >= limit) {
        let index = -1;
        next.forEach((item, i) => {
            if (!item.manual && (index < 0 || (item.since ?? "") < (next[index].since ?? ""))) index = i;
        });
        if (index < 0) return null;
        next.splice(index, 1);
    }
    next.push({ text, since: new Date().toISOString(), seen: 1 });
    return next;
}

// ── 執行 ───────────────────────────────────────────────

function stripEmbedding(entry: MemoryEntry): BackupEntry {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { embedding, ...rest } = entry;
    return rest;
}

const digestingSet = new Set<string>();

/**
 * 消化一次。force：手動按的，有材料就做。
 */
export async function runDigest(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<{ success: boolean; error?: string; report?: DigestReport }> {
    return withTabLock("digest", characterId, () => runDigestInner(characterId, characterName, options), { success: false, error: "正在消化中" });
}

async function runDigestInner(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<{ success: boolean; error?: string; report?: DigestReport }> {
    if (digestingSet.has(characterId)) return { success: false, error: "正在消化中" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "未配置記憶總結 API" };

    digestingSet.add(characterId);
    markMemoryBusy(characterId);
    try {
        const now = Date.now();
        const storedLastAt = readStore().lastAt[characterId];
        // 上次的時間比現在還晚（手機時間被調回來過）：當成沒消化過，不然要等到那個時間才會再看
        const lastAt = storedLastAt > now ? undefined : storedLastAt;
        const entries = await loadMemoryEntries(characterId, { strict: true });
        const material = collectDigestMaterial(withoutRetracted(entries, changedMessages(characterId)), lastAt, now, readStore().reviewed?.[characterId]);
        const total = material.episodes.length + material.unresolved.length + material.hopes.length;
        if (total === 0) return { success: false, error: "上次消化以來沒有新記下的事，也沒有放不下或盼著的事" };
        if (!options?.force && !shouldAutoDigest(material, lastAt, now)) return { success: false, error: "還不用消化" };

        // 個性還沒推斷（或很久沒推斷）就順便問；手動設定的照樣以手動為準
        const temperamentNow = loadTemperament(characterId);
        const timeZone = normalizeTimeZone(loadCharacters().find(item => item.id === characterId)?.timeZone) ?? undefined;
        const character = needsTemperament(temperamentNow.inferredAt, now, temperamentNow.attemptedAt)
            ? loadCharacters().find(item => item.id === characterId)
            : undefined;
        const persona = character
            ? [character.persona, character.personality].map(text => (text ?? "").trim()).filter(Boolean).join("\n")
            : undefined;
        const result = await simpleLLMCall(
            apiConfig,
            [{ role: "user", content: buildDigestPrompt(characterName, material, { ...(persona !== undefined ? { persona } : {}), ...(timeZone ? { timeZone } : {}) }) }],
            { temperature: 0.3, label: `認知消化·${characterName}` },
        );
        // 問過就記下時間：模型沒給也一天內不再問
        if (persona !== undefined && result.content) {
            try { saveTemperamentAttempt(characterId, now); } catch { /* 下次再問 */ }
        }
        if (!result.content) return { success: false, error: result.error || "認知消化失敗" };
        if (result.wasTruncated) return { success: false, error: "認知消化結果疑似被截斷，記憶沒有變動" };
        const output = parseDigestOutput(result.content);
        if (!output) return { success: false, error: "認知消化結果無法解析，記憶沒有變動" };

        const runId = `digest_${now}_${Math.random().toString(36).slice(2, 8)}`;
        const plan = planDigest(characterId, material, output, runId, now);

        // 常駐認知：算出要寫的區塊
        const cognitionState = plan.cognition.length ? await loadCognitionState(characterId) : null;
        const cognitionWrites = new Map<CognitionBlockId, CognitionItem[]>();
        const cognitionAdded: string[] = [];
        if (cognitionState) {
            for (const item of plan.cognition) {
                const block = COGNITION_BLOCKS.find(b => b.id === item.block)!;
                const base = cognitionWrites.get(item.block) ?? cognitionState[item.block];
                const next = addToCognitionBlock(base, item.text, block.limit);
                if (next) {
                    cognitionWrites.set(item.block, next);
                    cognitionAdded.push(`【${block.label}】${item.text}`);
                }
            }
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

        const report: DigestReport = {
            at: now,
            runId,
            reviewed: { episodes: material.episodes.length, unresolved: material.unresolved.length, hopes: material.hopes.length },
            changes: plan.changes,
            cognition: cognitionAdded,
            ...(output.insight ? { insight: output.insight } : {}),
        };

        // 先備份，再動記憶；備份寫不進去就整個不做
        const before = new Map(entries.map(entry => [entry.id, entry]));
        // 等模型的時候她改過或刪掉的：這次不動它們
        const current = new Map((await loadMemoryEntries(characterId, { strict: true })).map(entry => [entry.id, entry]));
        plan.updates = plan.updates.filter(entry => {
            const now = current.get(entry.id);
            const was = before.get(entry.id);
            return Boolean(now && was && memorySnapshot(now) === memorySnapshot(was));
        });
        // 別的角色可能剛寫過同一份紀錄：重讀最新的，只動自己這格
        const store = readStore();
        const run: DigestRun = {
            id: runId,
            at: now,
            kind: "state",
            digestIds: plan.created.map(entry => entry.id),
            originals: plan.updates.map(entry => stripEmbedding(before.get(entry.id) ?? entry)),
            cognitionBefore: Object.fromEntries([...cognitionWrites.keys()].map(block => [block, cognitionState![block]])),
            cognitionAfter: Object.fromEntries(cognitionWrites),
            importanceAfter: Object.fromEntries(plan.updates.map(entry => [entry.id, entry.importance])),
        };
        store.runs[characterId] = [...(store.runs[characterId] ?? []), run].slice(-KEEP_RUNS);
        store.lastAt[characterId] = now;
        // 輪到誰了：這次看過的記下時間，刪掉的不佔
        const seen = store.reviewed?.[characterId] ?? {};
        const shown = new Set([...material.unresolved, ...material.hopes].map(entry => entry.id));
        store.reviewed = {
            ...(store.reviewed ?? {}),
            [characterId]: Object.fromEntries([...current.values()].flatMap(entry => shown.has(entry.id) ? [[entry.id, now]] : seen[entry.id] ? [[entry.id, seen[entry.id]]] : [])),
        };
        store.reports = { ...(store.reports ?? {}), [characterId]: [...(store.reports?.[characterId] ?? []), report].slice(-KEEP_REPORTS) };
        try {
            writeStore(store);
        } catch (error) {
            return { success: false, error: `備份寫入失敗，記憶沒有變動（${error instanceof Error ? error.message : String(error)}）` };
        }

        try {
            for (const entry of plan.created) {
                if (!(await saveMemoryEntry(entry))) throw new Error("記憶資料庫打不開");
            }
            for (const entry of plan.updates) await saveIfUnchanged(entry, before.get(entry.id)!);
            for (const [block, items] of cognitionWrites) await saveCognitionBlock(characterId, block, items);
        } catch (error) {
            // 寫到一半：用剛寫好的備份退回去
            await undoDigestRun(characterId, runId).catch(() => undefined);
            return { success: false, error: `記憶寫入失敗，已退回（${error instanceof Error ? error.message : String(error)}）` };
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
    } finally {
        digestingSet.delete(characterId);
        unmarkMemoryBusy(characterId);
    }
}

/** 長期總結後順便檢查：開著、而且有夠多新經歷（或過了幾天且有放不下／盼著的事）才做。 */
export async function maybeRunDigest(characterId: string, characterName: string): Promise<void> {
    const config = loadMemoryConfig();
    if (config.digestEnabled === false) return;
    const result = await runDigest(characterId, characterName);
    if (!result.success) console.info("[MemoryDigest] skipped:", result.error);
}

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
const DIGEST_META_KEYS = ["room", "roomFrom", "roomMovedAt", "unresolvedState", "resolvedAt", "digestNote", "hopeState", "fulfilledAt", "disappointedAt", "digestRunId", "deepenCount", "pinDone", "digestedAt"];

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
    if (!after) return [...before, ...now.filter(item => item.manual && !had.has(normalizeForDedup(item.text)))];
    const wrote = keys(after);
    const added = new Set([...wrote].filter(key => !had.has(key)));
    const kept = now.filter(item => item.manual || !added.has(normalizeForDedup(item.text)));
    const present = keys(kept);
    return [...before.filter(item => !wrote.has(normalizeForDedup(item.text)) && !present.has(normalizeForDedup(item.text))), ...kept];
}

async function undoDigestRun(characterId: string, runId: string): Promise<void> {
    const store = readStore();
    const runs = store.runs[characterId] ?? [];
    const run = runs.find(item => item.id === runId);
    if (!run) throw new Error("找不到這次消化的備份");
    const current = new Map((await loadMemoryEntries(characterId)).map(entry => [entry.id, entry]));
    await deleteMemoryEntries(run.digestIds);
    for (const original of run.originals) {
        const now = current.get(original.id);
        if (run.kind === "state") {
            // 之後被她刪掉的不放回來
            if (!now) continue;
            // 新版：退回消化前的房間、狀態與重要度；內容與向量用現在的
            // 只退回消化會動的欄位；之後才加上的（進事件盒、搬房間以外的標記、便利貼）保留
            const after = run.importanceAfter?.[original.id];
            const importance = after === undefined || now.importance === after ? original.importance : now.importance;
            const base: MemoryEntry = { ...now, importance, metadata: restoreDigestMeta(now.metadata, original.metadata) };
            await saveMemoryEntry(base);
            continue;
        }
        // 舊版：還在的沿用現在的內容（可能後來被改過），只拿掉消化標記；被清掉的照備份放回（沒有向量）
        const base: MemoryEntry = now ?? { ...original };
        const metadata = { ...(base.metadata ?? {}) };
        delete metadata.digestedInto;
        await saveMemoryEntry({ ...base, metadata });
    }
    const cognitionNow = Object.keys(run.cognitionBefore ?? {}).length ? await loadCognitionState(characterId) : null;
    for (const [key, items] of Object.entries(run.cognitionBefore ?? {})) {
        const block = key as CognitionBlockId;
        await saveCognitionBlock(characterId, block, undoCognitionItems(items ?? [], run.cognitionAfter?.[block], cognitionNow![block]));
    }
    store.runs[characterId] = runs.filter(item => item.id !== runId);
    if (store.reports?.[characterId]) store.reports[characterId] = store.reports[characterId].filter(report => report.runId !== runId);
    writeStore(store);
}

/** 復原最近一次消化：刪掉那次新增的記憶，被改過的記憶與常駐認知退回消化前的樣子。 */
export async function undoLastDigest(characterId: string): Promise<{ success: boolean; error?: string }> {
    const run = lastDigestRun(characterId);
    if (!run) return { success: false, error: "沒有可以復原的消化" };
    try {
        await undoDigestRun(characterId, run.id);
        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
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
