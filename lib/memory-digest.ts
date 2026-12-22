// lib/memory-digest.ts
// 記憶後續（認知消化）：把一個月前、同一類的零碎長期記憶，交給記憶總結 API 消化成 1～3 條心得。
// - 原記憶不刪、不改內容，只在 metadata 標 digestedInto；排序時打折，讓心得排前面（見 memory-scoring）。
// - 動到記憶之前，先把這批原記憶整份（不含向量）備份到 kv，記憶庫可「復原上次消化」。
// - 手動新增或改過的記憶、重要度 4 以上的記憶不消化，原樣保留。
// - 自動執行每個角色最多每 7 天一次；模型失敗、截斷或解析不出來時什麼都不動。

import type { MemoryCategory, MemoryEntry } from "./memory-types";
import { memoryCategoryLabel } from "./memory-types";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryEntry, deleteMemoryEntries } from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { parseSummaryItems } from "./memory-scoring";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export const DIGEST_BACKUP_KEY = "float_memory_digest_backup_v1";
registerKvMigration(DIGEST_BACKUP_KEY);

const DAY_MS = 86_400_000;
const MIN_AGE_DAYS = 30;
/** 自動消化：可消化的記憶至少這麼多才動手 */
const AUTO_MIN_POOL = 30;
/** 手動按「消化」：至少這麼多 */
const MANUAL_MIN_POOL = 6;
const BATCH_MAX = 16;
const BATCH_MIN = 6;
const AUTO_INTERVAL_MS = 7 * DAY_MS;
const KEEP_RUNS = 5;
/** 重要度 4（0.75）以上的記憶保留原文，不消化 */
const KEEP_IMPORTANCE = 0.75;

type BackupEntry = Omit<MemoryEntry, "embedding">;

export type DigestRun = {
    id: string;
    at: number;
    /** 這次新增的心得記憶 id */
    digestIds: string[];
    /** 這批原記憶在消化前的樣子（不含向量） */
    originals: BackupEntry[];
};

type DigestStore = {
    runs: Record<string, DigestRun[]>;
    lastAt: Record<string, number>;
};

function readStore(): DigestStore {
    try {
        const raw = kvGet(DIGEST_BACKUP_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === "object") {
            return {
                runs: parsed.runs && typeof parsed.runs === "object" ? parsed.runs : {},
                lastAt: parsed.lastAt && typeof parsed.lastAt === "object" ? parsed.lastAt : {},
            };
        }
    } catch { /* 壞掉當沒有 */ }
    return { runs: {}, lastAt: {} };
}

function writeStore(store: DigestStore): void {
    kvSet(DIGEST_BACKUP_KEY, JSON.stringify(store));
}

function isUserMemory(entry: MemoryEntry): boolean {
    const origin = String(entry.metadata?.origin ?? "");
    return origin === "user_manual" || origin === "user_edited" || entry.id.includes("_manual_");
}

export function isDigestEntry(entry: MemoryEntry): boolean {
    return entry.metadata?.origin === "digest";
}

/** 可以消化的記憶：一個月前的自動長期記憶，不是心得、沒消化過、不是手動的、不是很重要的。由舊到新。 */
export function digestCandidates(entries: MemoryEntry[], now: number): MemoryEntry[] {
    return entries
        .filter(entry => entry.type === "long_term"
            && !isUserMemory(entry)
            && !isDigestEntry(entry)
            && !entry.metadata?.digestedInto
            && entry.importance < KEEP_IMPORTANCE
            && now - Date.parse(entry.createdAt) >= MIN_AGE_DAYS * DAY_MS)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 挑一批：可消化最多的那一類，取最舊的；那類不夠就不分類取最舊的。 */
export function pickDigestBatch(candidates: MemoryEntry[]): MemoryEntry[] {
    const byCategory = new Map<string, MemoryEntry[]>();
    for (const entry of candidates) {
        if (!entry.category) continue;
        const list = byCategory.get(entry.category) ?? [];
        list.push(entry);
        byCategory.set(entry.category, list);
    }
    const biggest = [...byCategory.values()].sort((a, b) => b.length - a.length)[0];
    if (biggest && biggest.length >= BATCH_MIN) return biggest.slice(0, BATCH_MAX);
    return candidates.slice(0, BATCH_MAX);
}

function buildPrompt(characterName: string, batch: MemoryEntry[]): string {
    const lines = batch.map(entry => `- ${entry.createdAt.slice(0, 10)}：${entry.content}`).join("\n");
    return `你是${characterName}。下面是你一段時間以前記下的一些零碎的事。回頭看，把它們消化成 1～3 條你後來明白、會一直記得的心得。

記下的事：
${lines}

要求：
- 用第一人稱「我」寫，「我」就是${characterName}；每條 30-90 字，能單獨看懂
- 把相關的事串起來，寫出它們合起來代表什麼（對方是怎樣的人、我們之間怎麼了、我學到什麼）
- 保留具體事實：人名、地點、日期、約定、對方的喜好；不要編造上面沒有的事
- importance：1（瑣碎）到 5（非常重要）的整數
- tags：1-3 個簡短關鍵詞（人名、地名、物品優先）

只輸出 JSON 陣列，不要其他文字或程式碼框：
[{"content":"…","importance":3,"tags":["…"]}]`;
}

function stripEmbedding(entry: MemoryEntry): BackupEntry {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { embedding, ...rest } = entry;
    return rest;
}

const digestingSet = new Set<string>();

/**
 * 消化一批記憶。force：手動按的，不看 7 天間隔，門檻較低。
 */
export async function runDigest(
    characterId: string,
    characterName: string,
    options?: { force?: boolean },
): Promise<{ success: boolean; error?: string; digested?: number; created?: number }> {
    if (digestingSet.has(characterId)) return { success: false, error: "正在消化中" };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { success: false, error: "未配置記憶總結 API" };

    digestingSet.add(characterId);
    try {
        const now = Date.now();
        const entries = await loadMemoryEntries(characterId);
        const candidates = digestCandidates(entries, now);
        const minPool = options?.force ? MANUAL_MIN_POOL : AUTO_MIN_POOL;
        if (candidates.length < minPool) {
            return { success: false, error: `一個月前的零碎記憶不到 ${minPool} 條，還不用消化` };
        }
        const batch = pickDigestBatch(candidates);

        const result = await simpleLLMCall(
            apiConfig,
            [{ role: "user", content: buildPrompt(characterName, batch) }],
            { temperature: 0.3, label: `認知消化·${characterName}` },
        );
        if (!result.content) return { success: false, error: result.error || "認知消化失敗" };
        if (result.wasTruncated) return { success: false, error: "認知消化結果疑似被截斷，記憶沒有變動" };
        const items = parseSummaryItems(result.content)?.slice(0, 3);
        if (!items || items.length === 0) return { success: false, error: "認知消化結果無法解析，記憶沒有變動" };

        const config = loadMemoryConfig();
        const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));

        const runId = `digest_${now}_${Math.random().toString(36).slice(2, 8)}`;
        const iso = new Date(now).toISOString();
        const categories = new Set(batch.map(entry => entry.category).filter(Boolean));
        const category = categories.size === 1 ? [...categories][0] as MemoryCategory : undefined;
        const maxImportance = Math.max(...batch.map(entry => entry.importance));
        const timeSpan = `${batch[0].createdAt.slice(0, 10)} ~ ${batch[batch.length - 1].createdAt.slice(0, 10)}`;

        const digests: MemoryEntry[] = [];
        for (const [index, item] of items.entries()) {
            let embedding: number[] | undefined;
            if (canEmbed) {
                try {
                    embedding = (await generateEmbedding(item.content, embeddingApiConfig!)) ?? undefined;
                } catch { /* 沒向量也能靠關鍵字與時間 */ }
            }
            digests.push({
                id: `mem_lt_digest_${now}_${index}_${Math.random().toString(36).slice(2, 6)}`,
                characterId,
                sourceApp: batch[0].sourceApp,
                type: "long_term",
                content: item.content,
                embedding,
                importance: Math.max(item.importance, maxImportance),
                ...(category ? { category } : {}),
                ...(item.tags.length ? { tags: item.tags } : {}),
                createdAt: iso,
                updatedAt: iso,
                metadata: { origin: "digest", digestRunId: runId, digestedFrom: batch.map(entry => entry.id), timeSpan },
            });
        }

        // 先備份，再動記憶；備份寫不進去就整個不做
        const store = readStore();
        const run: DigestRun = { id: runId, at: now, digestIds: digests.map(entry => entry.id), originals: batch.map(stripEmbedding) };
        store.runs[characterId] = [...(store.runs[characterId] ?? []), run].slice(-KEEP_RUNS);
        store.lastAt[characterId] = now;
        try {
            writeStore(store);
        } catch (error) {
            return { success: false, error: `備份寫入失敗，記憶沒有變動（${error instanceof Error ? error.message : String(error)}）` };
        }

        try {
            for (const entry of digests) {
                if (!(await saveMemoryEntry(entry))) throw new Error("記憶資料庫打不開");
            }
            for (const entry of batch) {
                await saveMemoryEntry({ ...entry, metadata: { ...(entry.metadata ?? {}), digestedInto: runId } });
            }
        } catch (error) {
            // 寫到一半：用剛寫好的備份退回去
            await undoDigestRun(characterId, runId).catch(() => undefined);
            return { success: false, error: `記憶寫入失敗，已退回（${error instanceof Error ? error.message : String(error)}）` };
        }
        return { success: true, digested: batch.length, created: digests.length };
    } finally {
        digestingSet.delete(characterId);
    }
}

/** 長期總結後順便檢查：開著、離上次 7 天以上、可消化的夠多才做。 */
export async function maybeRunDigest(characterId: string, characterName: string): Promise<void> {
    const config = loadMemoryConfig();
    if (config.digestEnabled === false) return;
    const lastAt = readStore().lastAt[characterId] ?? 0;
    if (Date.now() - lastAt < AUTO_INTERVAL_MS) return;
    const result = await runDigest(characterId, characterName);
    if (!result.success) console.info("[MemoryDigest] skipped:", result.error);
}

/** 最近一次還能復原的消化。 */
export function lastDigestRun(characterId: string): DigestRun | null {
    const runs = readStore().runs[characterId] ?? [];
    return runs[runs.length - 1] ?? null;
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
        // 還在的：沿用現在的內容（可能後來被改過），只拿掉消化標記；被清掉的：照備份放回（沒有向量）
        const base: MemoryEntry = now ?? { ...original };
        const metadata = { ...(base.metadata ?? {}) };
        delete metadata.digestedInto;
        await saveMemoryEntry({ ...base, metadata });
    }
    store.runs[characterId] = runs.filter(item => item.id !== runId);
    writeStore(store);
}

/** 復原最近一次消化：刪掉那次的心得，原記憶拿掉消化標記（被自動清掉的照備份放回）。 */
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
    const categories = new Set(run.originals.map(entry => memoryCategoryLabel(entry.category)).filter(Boolean));
    const label = categories.size === 1 ? `「${[...categories][0]}」` : "";
    return `上次 ${d.getMonth() + 1}/${d.getDate()}：${run.originals.length} 條${label}記憶→${run.digestIds.length} 條心得`;
}
