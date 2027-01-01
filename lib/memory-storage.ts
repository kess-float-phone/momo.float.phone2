// lib/memory-storage.ts
// IndexedDB persistence for long-term memory entries + short-term events + localStorage config.

import { withReopened } from "./memory-state";
import type { MemoryEntry, MemoryConfig } from "./memory-types";
import {
    DEFAULT_CORE_MEMORY_PROMPT,
    DEFAULT_MEMORY_CONFIG,
    DEFAULT_SUMMARIZATION_PROMPT,
    FICTION_SOURCES,
    LEGACY_DEFAULT_CORE_MEMORY_PROMPT,
    PREVIOUS_DEFAULT_CORE_MEMORY_PROMPT,
    LEGACY_DEFAULT_SUMMARIZATION_PROMPT,
    LEGACY_SPLIT_SUMMARIZATION_PROMPT,
    LEGACY_FIRST_PERSON_SUMMARIZATION_PROMPT,
    LEGACY_ROOM_SUMMARIZATION_PROMPT,
    LEGACY_SHORT_SUMMARIZATION_PROMPT,
} from "./memory-types";
import { kvGet, kvRemove, kvSet, registerKvMigration, registerDynamicPrefix } from "./kv-db";
import { openIndexedDbAtLeast } from "./idb-open";
import { reportStorageFailure } from "./storage-health";
import { migrateContextRange } from "./context-range";
import { compareTime } from "./time-order";

// ── Long-term memory DB (unchanged from v1) ──

const DB_NAME = "ai_phone_memory_db_v1";
const DB_VERSION = 3;
const STORE_NAME = "memories";

const CONFIG_KEY = "ai_phone_memory_config_v1";
/** 設定遷移到第 2 版前的原始內容，只寫一次，供出問題時對照或還原。 */
export const CONFIG_PRE_V2_BACKUP_KEY = "ai_phone_memory_config_v1_pre_v2";
const OLD_DEFAULT_LONG_TERM_BUDGET = 100000;

/** 還是舊預設（12 條、3000 token）的換成新預設，只換一次；自己改過的不動。null＝換過了 */
export function migrateRecallLimit(stored: Partial<MemoryConfig>): Partial<MemoryConfig> | null {
    if (stored.recallLimitMigrated === true) return null;
    return {
        recallLimitMigrated: true,
        ...(stored.longTermRecallLimit === undefined || stored.longTermRecallLimit === 12 ? { longTermRecallLimit: DEFAULT_MEMORY_CONFIG.longTermRecallLimit } : {}),
        ...(stored.longTermTokenBudget === 3000 ? { longTermTokenBudget: DEFAULT_MEMORY_CONFIG.longTermTokenBudget } : {}),
    };
}

/** 照實際時刻，早的在前；缺建立時間的照舊丟錯（不默默排錯） */
const byCreatedAt = (a: MemoryEntry, b: MemoryEntry) => a.createdAt.localeCompare(b.createdAt) && compareTime(a.createdAt, b.createdAt);

/** 舊的整理節奏檔位（200/100、100/50、50/20）會順手把保留則數一起存下來，畫面上一直沒有自己填的地方：拿掉一次，照預設 */
export function migrateRawTail(stored: Partial<MemoryConfig>): Partial<MemoryConfig> | null {
    return stored.rawTailMigrated === true ? null : { rawTailMigrated: true, summarizedRawTail: undefined };
}

function hasBrowserApi(): boolean {
    return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function ensureMemoryIndexes(store: IDBObjectStore): void {
    if (!store.indexNames.contains("by_character")) {
        store.createIndex("by_character", "characterId", { unique: false });
    }
    if (!store.indexNames.contains("by_character_type")) {
        store.createIndex("by_character_type", ["characterId", "type"], { unique: false });
    }
    if (!store.indexNames.contains("by_character_created")) {
        store.createIndex("by_character_created", ["characterId", "createdAt"], { unique: false });
    }
}

async function openDb(): Promise<IDBDatabase | null> {
    if (!hasBrowserApi()) return null;
    // Open at >= DB_VERSION: a backup restore may have bumped the stored version
    // higher, and opening at a fixed lower version would throw a VersionError.
    return openIndexedDbAtLeast(DB_NAME, DB_VERSION, (db, _oldVersion, tx) => {
        let store: IDBObjectStore;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
            store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        } else {
            store = tx!.objectStore(STORE_NAME);
        }
        ensureMemoryIndexes(store);
    }).catch(() => null);
}

function runRequest<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

// ── Long-term Entry CRUD ──

// ── 寫入共用的連線 ──
// 一次整理、搬移、匯入常常連續寫上百、上千條；每條都開一次庫再關掉，主執行緒會被開庫卡住。
// 寫入改成共用一條連線，閒置一會兒就關；備份還原等要升級或刪除資料庫時（versionchange）立刻放手，下次寫入再開新的。
// 每條記憶仍是各自一筆交易、寫完才回傳，寫進去的內容與順序都和以前一樣。

/** 最後一次寫入後多久沒再寫就關掉連線 */
const WRITE_CONNECTION_IDLE_MS = 2000;
let writeDb: IDBDatabase | null = null;
let writeDbOpening: Promise<IDBDatabase | null> | null = null;
let writeDbUsers = 0;
let writeDbIdleTimer: ReturnType<typeof setTimeout> | null = null;

function clearWriteDbIdleTimer(): void {
    if (writeDbIdleTimer) {
        clearTimeout(writeDbIdleTimer);
        writeDbIdleTimer = null;
    }
}

/** 放掉共用連線；close 會等這條連線上還沒完成的交易做完才真的關。 */
function forgetWriteDb(db: IDBDatabase): void {
    if (writeDb === db) {
        writeDb = null;
        clearWriteDbIdleTimer();
    }
    try { db.close(); } catch { /* 已經關了 */ }
}

async function acquireWriteDb(): Promise<IDBDatabase | null> {
    clearWriteDbIdleTimer();
    writeDbUsers += 1;
    if (writeDb) return writeDb;
    if (!writeDbOpening) {
        writeDbOpening = openDb().then(db => {
            writeDbOpening = null;
            if (db) {
                db.onversionchange = () => forgetWriteDb(db);
                db.onclose = () => { if (writeDb === db) writeDb = null; };
                writeDb = db;
            }
            return db;
        });
    }
    return writeDbOpening;
}

function releaseWriteDb(): void {
    writeDbUsers = Math.max(0, writeDbUsers - 1);
    if (writeDbUsers > 0 || !writeDb) return;
    clearWriteDbIdleTimer();
    const timer = setTimeout(() => {
        writeDbIdleTimer = null;
        if (writeDbUsers === 0 && writeDb) forgetWriteDb(writeDb);
    }, WRITE_CONNECTION_IDLE_MS);
    // Node（測試）裡不讓這個計時器撐著程序不結束
    (timer as { unref?: () => void }).unref?.();
    writeDbIdleTimer = timer;
}

async function putMemoryEntry(db: IDBDatabase, entry: MemoryEntry): Promise<void> {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(entry);
    await new Promise<void>((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error ?? new Error("記憶寫入被中止"));
    });
}

/** 寫入一條記憶。資料庫打不開時回傳 false（不丟錯，舊呼叫端照舊），寫入失敗或交易中止會丟錯。 */
export async function saveMemoryEntry(entry: MemoryEntry): Promise<boolean> {
    try {
        const saved = await writeMemoryEntry(entry);
        if (!saved && hasBrowserApi()) reportStorageFailure(new DOMException("memory database unavailable", "InvalidStateError"), "記憶");
        return saved;
    } catch (err) {
        reportStorageFailure(err, "記憶");
        throw err;
    }
}

async function writeMemoryEntry(entry: MemoryEntry): Promise<boolean> {
    const db = await acquireWriteDb();
    try {
        if (!db) return false;
        try {
            await putMemoryEntry(db, entry);
        } catch (err) {
            // 共用連線剛好被關掉（開交易時就失敗，什麼都還沒寫）：放掉它，用新開的連線再寫一次
            if (!(err instanceof DOMException && err.name === "InvalidStateError")) throw err;
            forgetWriteDb(db);
            const fresh = await openDb();
            if (!fresh) return false;
            try {
                await putMemoryEntry(fresh, entry);
            } finally {
                fresh.close();
            }
        }
        return true;
    } finally {
        releaseWriteDb();
    }
}

async function patchInDb(db: IDBDatabase, id: string, mutate: (current: MemoryEntry) => MemoryEntry | null): Promise<MemoryEntry | null> {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    let result: MemoryEntry | null = null;
    const done = new Promise<void>((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error ?? new Error("記憶寫入被中止"));
    });
    const request = store.get(id) as IDBRequest<MemoryEntry | undefined>;
    request.onsuccess = () => {
        const current = request.result;
        if (!current) return;
        const next = mutate(current);
        if (!next) return;
        result = next;
        store.put(next);
    };
    await done;
    return result;
}

/**
 * 讀最新那條、改、寫回，同一筆交易做完（別的流程或分頁插不進來）。
 * mutate 要同步；回傳 null 表示不改。這條已經不在就什麼都不做。回傳寫進去的那份，沒寫回 null。
 */
export async function patchMemoryEntry(id: string, mutate: (current: MemoryEntry) => MemoryEntry | null): Promise<MemoryEntry | null> {
    const db = await acquireWriteDb();
    try {
        if (!db) throw new Error("記憶資料庫打不開");
        try {
            return await patchInDb(db, id, mutate);
        } catch (err) {
            if (!(err instanceof DOMException && err.name === "InvalidStateError")) throw err;
            forgetWriteDb(db);
            const fresh = await openDb();
            if (!fresh) throw new Error("記憶資料庫打不開");
            try {
                return await patchInDb(fresh, id, mutate);
            } finally {
                fresh.close();
            }
        }
    } finally {
        releaseWriteDb();
    }
}

/** 一次最多讀幾條：每條帶一千多維的向量，一口氣讀上千條會讓畫面停住幾百毫秒。 */
const READ_PAGE = 100;

/**
 * 分批讀一個角色的全部記憶，回傳依 id 排好的完整一份（同一筆唯讀交易，中間插不進寫入）。
 * 索引沒有、環境不支援、或讀到的條數跟總數對不上（例如有記憶沒有建立時間）回傳 null，呼叫端改用一次讀完。
 */
async function readCharacterPaged(db: IDBDatabase, characterId: string): Promise<MemoryEntry[] | null> {
    if (typeof IDBKeyRange === "undefined") return null;
    const store = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME);
    const total = await runRequest(store.index("by_character").count(characterId));
    const index = store.index("by_character_created");
    const found = new Map<string, MemoryEntry>();
    let after: string | null = null;
    let size = READ_PAGE;
    for (;;) {
        const range: IDBKeyRange = IDBKeyRange.bound(after === null ? [characterId] : [characterId, after], [characterId, []]);
        const page: MemoryEntry[] = await runRequest(index.getAll(range, size));
        for (const entry of page) found.set(entry.id, entry);
        if (page.length < size) break;
        // 下一批從這批最後的時間（含）接著讀；整批都是同一個時間時加大一批的量，才不會卡在原地
        const last: string = page[page.length - 1].createdAt;
        if (last === after) size *= 2;
        else { after = last; size = READ_PAGE; }
    }
    if (found.size !== total) return null;
    return [...found.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * 一批新記憶和要改的舊記憶寫成同一筆交易：全部寫進去，或全部沒寫（寫到一半關掉、空間滿了都不會只存一半）。
 * patches 的 change 跟 patchMemoryEntry 一樣是同步的，回 "delete" 就刪掉，那條已經不在就跳過；同一條有好幾個改法就照順序接著改；more 在舊記憶都改完後再補幾條新的。
 * 資料庫打不開回傳 false，寫入失敗會丟錯。
 */
export async function saveMemoryBatch(
    entries: MemoryEntry[],
    patches: Array<{ id: string; change: (current: MemoryEntry) => MemoryEntry | null | "delete" }> = [],
    more?: () => MemoryEntry[],
): Promise<boolean> {
    if (entries.length === 0 && patches.length === 0 && !more) return true;
    const changes = new Map<string, Array<(current: MemoryEntry) => MemoryEntry | null | "delete">>();
    for (const { id, change } of patches) changes.set(id, [...(changes.get(id) ?? []), change]);
    const write = async (db: IDBDatabase) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const done = new Promise<void>((res, rej) => {
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error);
            tx.onabort = () => rej(tx.error ?? new Error("記憶寫入被中止"));
        });
        // 中途任何一步丟錯（存不進去的資料、改法或補寫出錯）都要中止交易，先前排進去的才不會照樣寫入
        let failure: unknown;
        const guard = (step: () => void) => {
            if (failure !== undefined) return;
            try { step(); } catch (err) {
                failure = err;
                try { tx.abort(); } catch { /* 已經中止了 */ }
            }
        };
        let left = changes.size;
        const finish = () => { if (left === 0) for (const entry of more?.() ?? []) store.put(entry); };
        guard(() => {
            for (const entry of entries) store.put(entry);
            for (const [id, steps] of changes) {
                const request = store.get(id) as IDBRequest<MemoryEntry | undefined>;
                request.onsuccess = () => guard(() => {
                    let next: MemoryEntry | null | "delete" = null;
                    for (const change of request.result ? steps : []) {
                        next = change(next ?? request.result!) ?? next;
                        if (next === "delete") break;
                    }
                    if (next === "delete") store.delete(id);
                    else if (next) store.put(next);
                    left -= 1;
                    finish();
                });
            }
            if (left === 0) finish();
        });
        await done.catch(err => { throw failure ?? err; });
        if (failure !== undefined) throw failure;
    };
    const db = await acquireWriteDb();
    try {
        if (!db) return false;
        try {
            await write(db);
        } catch (err) {
            if (!(err instanceof DOMException && err.name === "InvalidStateError")) throw err;
            forgetWriteDb(db);
            const fresh = await openDb();
            if (!fresh) return false;
            try { await write(fresh); } finally { fresh.close(); }
        }
        return true;
    } finally {
        releaseWriteDb();
    }
}

/** strict：資料庫打不開時丟錯，不當成「沒有記憶」。讀完要拿去判斷重複、整份改寫的都要用。 */
export async function loadMemoryEntries(characterId: string, options?: { strict?: boolean }): Promise<MemoryEntry[]> {
    const db = await openDb();
    if (!db && options?.strict && hasBrowserApi()) throw new Error("記憶資料庫打不開");
    if (!db) return [];
    try {
        let entries: MemoryEntry[];
        try {
            entries = await readCharacterPaged(db, characterId).catch(() => null)
                ?? await runRequest(db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).index("by_character").getAll(characterId));
        } catch {
            const tx = db.transaction(STORE_NAME, "readonly");
            const allEntries: MemoryEntry[] = await runRequest(tx.objectStore(STORE_NAME).getAll());
            entries = allEntries.filter(entry => entry.characterId === characterId);
        }
        entries.sort(byCreatedAt);
        return withReopened(entries);
    } finally {
        db.close();
    }
}

export async function loadMemoryEntriesByType(
    characterId: string,
    type: MemoryEntry["type"],
    options?: { strict?: boolean },
): Promise<MemoryEntry[]> {
    if (type !== "long_term") {
        // 核心、常駐認知只有幾條：直接用索引讀，不必先把上千條長期記憶讀出來再丟掉
        const db = await openDb();
        if (!db && options?.strict && hasBrowserApi()) throw new Error("記憶資料庫打不開");
        if (!db) return [];
        try {
            const index = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).index("by_character_type");
            const entries: MemoryEntry[] = await runRequest(index.getAll([characterId, type]));
            return entries.sort(byCreatedAt);
        } catch {
            // 沒有索引就照原本的讀法
        } finally {
            db.close();
        }
    }
    const entries = await loadMemoryEntries(characterId, options);
    return entries.filter(entry => entry.type === type);
}

/** 刪除用：資料庫打不開就丟錯，不能當成已經刪掉。沒有瀏覽器的環境沒有東西可刪，回 null。 */
async function openDbForDelete(): Promise<IDBDatabase | null> {
    const db = await openDb();
    if (!db && hasBrowserApi()) throw new Error("記憶資料庫打不開");
    return db;
}

export async function deleteMemoryEntry(id: string): Promise<void> {
    const db = await openDbForDelete();
    if (!db) return;
    try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(id);
        await new Promise<void>((res, rej) => {
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error);
            tx.onabort = () => rej(tx.error ?? new Error("記憶刪除被中止"));
        });
    } finally {
        db.close();
    }
}

export async function deleteMemoryEntries(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await openDbForDelete();
    if (!db) return;
    try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        for (const id of ids) {
            store.delete(id);
        }
        await new Promise<void>((res, rej) => {
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error);
            tx.onabort = () => rej(tx.error ?? new Error("記憶刪除被中止"));
        });
    } finally {
        db.close();
    }
}

export async function deleteCharacterMemories(characterId: string): Promise<void> {
    const entries = await loadMemoryEntries(characterId, { strict: true });
    await deleteMemoryEntries(entries.map(e => e.id));
}

export async function deleteCharacterMemoriesByType(
    characterId: string,
    type: MemoryEntry["type"],
): Promise<void> {
    // 讀不到要丟錯：當成沒有記憶的話，畫面會以為已經清掉了
    const entries = await loadMemoryEntriesByType(characterId, type, { strict: true });
    await deleteMemoryEntries(entries.map(e => e.id));
}

export async function getAllCharacterIdsWithMemories(): Promise<string[]> {
    const db = await openDb();
    if (!db) return [];
    try {
        try {
            return await readCharacterIds(db);
        } catch {
            const tx = db.transaction(STORE_NAME, "readonly");
            const entries: MemoryEntry[] = await runRequest(tx.objectStore(STORE_NAME).getAll());
            const ids = new Set<string>();
            for (const e of entries) ids.add(e.characterId);
            return Array.from(ids);
        }
    } finally {
        db.close();
    }
}

/** 只看索引鍵列出角色，不把記憶（連同向量）讀進來；順序照每個角色最前面那條記憶的 id，跟整庫讀出來再列相同。 */
function readCharacterIds(db: IDBDatabase): Promise<string[]> {
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).index("by_character").openKeyCursor(null, "nextunique");
        const found: Array<{ characterId: string; firstId: string }> = [];
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const cursor = request.result;
            if (cursor) {
                found.push({ characterId: String(cursor.key), firstId: String(cursor.primaryKey) });
                cursor.continue();
                return;
            }
            found.sort((a, b) => (a.firstId < b.firstId ? -1 : a.firstId > b.firstId ? 1 : 0));
            resolve(found.map(item => item.characterId));
        };
    });
}

/** 只數條數，不讀內容；庫打不開或索引不能用時回傳 null。 */
async function countByIndex(indexName: string, key: IDBValidKey): Promise<number | null> {
    const db = await openDb();
    if (!db) return hasBrowserApi() ? null : 0;
    try {
        return await runRequest(db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).index(indexName).count(key));
    } catch {
        return null;
    } finally {
        db.close();
    }
}

export async function getMemoryCount(characterId: string): Promise<number> {
    return await countByIndex("by_character", characterId) ?? (await loadMemoryEntries(characterId)).length;
}

/** 讀不到會丟錯，跟「0 條」分得出來。 */
export async function getMemoryCountByType(
    characterId: string,
    type: MemoryEntry["type"],
): Promise<number> {
    return await countByIndex("by_character_type", [characterId, type]) ?? (await loadMemoryEntriesByType(characterId, type, { strict: true })).length;
}

// ── Config (localStorage for fast sync access) ──

/**
 * 舊設定遷移到第 2 版：
 * - 長期記憶注入預算還是舊預設 100,000 token 時改成新預設（使用者自己改過的數字不動）
 * - 總結與核心記憶提示詞還是舊版預設時換成新版預設（自訂過的不動）
 */
export function migrateMemoryConfig(stored: Partial<MemoryConfig>): MemoryConfig {
    const merged: MemoryConfig = { ...DEFAULT_MEMORY_CONFIG, ...stored };
    if (stored.coreMemoryPrompt?.trim() === PREVIOUS_DEFAULT_CORE_MEMORY_PROMPT.trim()) merged.coreMemoryPrompt = DEFAULT_CORE_MEMORY_PROMPT;
    if (stored.coreMemoryPrompt?.trim() === LEGACY_DEFAULT_CORE_MEMORY_PROMPT.trim()) merged.coreMemoryPrompt = DEFAULT_CORE_MEMORY_PROMPT;
    if ((stored.configVersion ?? 1) >= 2) return merged;
    if (stored.longTermTokenBudget === undefined || stored.longTermTokenBudget === OLD_DEFAULT_LONG_TERM_BUDGET) {
        merged.longTermTokenBudget = DEFAULT_MEMORY_CONFIG.longTermTokenBudget;
    }
    if (!stored.summarizationPrompt?.trim() || stored.summarizationPrompt.trim() === LEGACY_DEFAULT_SUMMARIZATION_PROMPT.trim()) {
        merged.summarizationPrompt = DEFAULT_SUMMARIZATION_PROMPT;
    }
    if (!stored.coreMemoryPrompt?.trim() || stored.coreMemoryPrompt.trim() === LEGACY_DEFAULT_CORE_MEMORY_PROMPT.trim()) {
        merged.coreMemoryPrompt = DEFAULT_CORE_MEMORY_PROMPT;
    }
    merged.configVersion = 2;
    return merged;
}

/** 這支手機是全新開始用的：還沒存過記憶設定時，編出來的故事先關著。只有 memory-sources-start 會寫。 */
export const MEMORY_SOURCES_START_KEY = "float_memory_sources_start_v1";
registerKvMigration(MEMORY_SOURCES_START_KEY);
export const hasSavedMemoryConfig = (): boolean => Boolean(kvGet(CONFIG_KEY));
export const isFreshMemoryStart = (): boolean => kvGet(MEMORY_SOURCES_START_KEY) === "fresh";
export function setFreshMemoryStart(fresh: boolean): void {
    if (fresh) kvSet(MEMORY_SOURCES_START_KEY, "fresh");
    else if (kvGet(MEMORY_SOURCES_START_KEY) !== null) kvRemove(MEMORY_SOURCES_START_KEY);
}

export function loadMemoryConfig(): MemoryConfig {
    if (typeof window === "undefined") return { ...DEFAULT_MEMORY_CONFIG };
    try {
        const raw = kvGet(CONFIG_KEY);
        if (!raw) return isFreshMemoryStart()
            ? { ...DEFAULT_MEMORY_CONFIG, shortTermAllowedSources: { ...DEFAULT_MEMORY_CONFIG.shortTermAllowedSources, ...Object.fromEntries(FICTION_SOURCES.map(source => [source, false])) } }
            : { ...DEFAULT_MEMORY_CONFIG };
        const stored = JSON.parse(raw) as Partial<MemoryConfig>;
        // 上下文範圍改版：預算還是舊預設才換新的，改過的不動；做過就記旗標存回去（只寫一次）
        const contextPatch = migrateContextRange(stored), recallPatch = migrateRecallLimit(stored), tailPatch = migrateRawTail(stored);
        if (contextPatch || recallPatch || tailPatch) {
            Object.assign(stored, contextPatch, recallPatch, tailPatch);
            if ((stored.configVersion ?? 1) >= 2) kvSet(CONFIG_KEY, JSON.stringify(stored));
        }
        if ((stored.configVersion ?? 1) >= 2) {
            const merged = { ...DEFAULT_MEMORY_CONFIG, ...stored };
            // 還是上一版預設（第三人稱拆條）就改用新版預設；只在讀取時換，不改寫已存設定
            const storedPrompt = merged.summarizationPrompt?.trim();
            if (storedPrompt === LEGACY_SPLIT_SUMMARIZATION_PROMPT.trim() || storedPrompt === LEGACY_FIRST_PERSON_SUMMARIZATION_PROMPT.trim()
                || storedPrompt === LEGACY_ROOM_SUMMARIZATION_PROMPT.trim() || storedPrompt === LEGACY_SHORT_SUMMARIZATION_PROMPT.trim()) {
                merged.summarizationPrompt = DEFAULT_SUMMARIZATION_PROMPT;
            }
            return merged;
        }
        if (!kvGet(CONFIG_PRE_V2_BACKUP_KEY)) kvSet(CONFIG_PRE_V2_BACKUP_KEY, raw);
        const migrated = migrateMemoryConfig(stored);
        kvSet(CONFIG_KEY, JSON.stringify(migrated));
        return migrated;
    } catch {
        return { ...DEFAULT_MEMORY_CONFIG };
    }
}

export function saveMemoryConfig(config: MemoryConfig): void {
    if (typeof window === "undefined") return;
    kvSet(CONFIG_KEY, JSON.stringify(config));
}

// ── Per-character event counter (localStorage) ──

const EVENT_COUNTER_PREFIX = "ai_phone_mem_evt_count_";
const LAST_SUMMARY_TS_PREFIX = "ai_phone_mem_last_sum_";
const CORE_COUNTER_PREFIX = "ai_phone_mem_core_count_";
const LAST_CORE_SUMMARY_TS_PREFIX = "ai_phone_mem_last_core_sum_";
/** 真正整理完的那一刻（只給卡片顯示；整理到哪一則看 LAST_SUMMARY_TS_PREFIX） */
const SUMMARY_DONE_PREFIX = "ai_phone_mem_sum_done_";
const CORE_DONE_PREFIX = "ai_phone_mem_core_done_";
/** 常駐認知整理到哪裡：只有認知那次失敗、進度落後核心記憶時才有值 */
const COGNITION_BEHIND_PREFIX = "ai_phone_mem_cog_behind_";
registerKvMigration(CONFIG_KEY);
registerKvMigration(CONFIG_PRE_V2_BACKUP_KEY);
registerDynamicPrefix(EVENT_COUNTER_PREFIX);
registerDynamicPrefix(LAST_SUMMARY_TS_PREFIX);
registerDynamicPrefix(CORE_COUNTER_PREFIX);
registerDynamicPrefix(LAST_CORE_SUMMARY_TS_PREFIX);
registerDynamicPrefix(SUMMARY_DONE_PREFIX);
registerDynamicPrefix(CORE_DONE_PREFIX);
registerDynamicPrefix(COGNITION_BEHIND_PREFIX);

export function getEventCounter(characterId: string): number {
    if (typeof window === "undefined") return 0;
    const val = kvGet(EVENT_COUNTER_PREFIX + characterId);
    return val ? parseInt(val, 10) || 0 : 0;
}

export function incrementEventCounter(characterId: string): number {
    const next = getEventCounter(characterId) + 1;
    if (typeof window !== "undefined") {
        kvSet(EVENT_COUNTER_PREFIX + characterId, String(next));
    }
    return next;
}

export function resetEventCounter(characterId: string): void {
    if (typeof window === "undefined") return;
    kvSet(EVENT_COUNTER_PREFIX + characterId, "0");
}

export function getLastSummarizedTimestamp(characterId: string): string | null {
    if (typeof window === "undefined") return null;
    return kvGet(LAST_SUMMARY_TS_PREFIX + characterId) || null;
}

export function setLastSummarizedTimestamp(characterId: string, ts: string): void {
    if (typeof window === "undefined") return;
    // 進度一律存成 Z 的寫法：最後一則是匯入的（+08:00）時，其他 App 拿進度來比才不會差幾小時
    const at = ts.endsWith("Z") ? NaN : Date.parse(ts);
    kvSet(LAST_SUMMARY_TS_PREFIX + characterId, Number.isNaN(at) ? ts : new Date(at).toISOString());
}

export function getCoreMemoryCounter(characterId: string): number {
    if (typeof window === "undefined") return 0;
    const val = kvGet(CORE_COUNTER_PREFIX + characterId);
    return val ? parseInt(val, 10) || 0 : 0;
}

export function incrementCoreMemoryCounter(characterId: string): number {
    const next = getCoreMemoryCounter(characterId) + 1;
    if (typeof window !== "undefined") {
        kvSet(CORE_COUNTER_PREFIX + characterId, String(next));
    }
    return next;
}

export function resetCoreMemoryCounter(characterId: string): void {
    if (typeof window === "undefined") return;
    kvSet(CORE_COUNTER_PREFIX + characterId, "0");
}

export function getLastCoreSummarizedTimestamp(characterId: string): string | null {
    if (typeof window === "undefined") return null;
    return kvGet(LAST_CORE_SUMMARY_TS_PREFIX + characterId) || null;
}

export function setLastCoreSummarizedTimestamp(characterId: string, ts: string): void {
    if (typeof window === "undefined") return;
    kvSet(LAST_CORE_SUMMARY_TS_PREFIX + characterId, ts);
}

/** 上次整理（long）、提煉（core）完成的時間；舊資料沒有就回 null */
export function getSummaryDoneAt(characterId: string, kind: "long" | "core"): string | null {
    if (typeof window === "undefined") return null;
    return (kind === "core" ? kvGet(CORE_DONE_PREFIX + characterId) : kvGet(SUMMARY_DONE_PREFIX + characterId)) || null;
}

export function markSummaryDone(characterId: string, kind: "long" | "core", at = new Date().toISOString()): void {
    if (typeof window === "undefined") return;
    if (kind === "core") kvSet(CORE_DONE_PREFIX + characterId, at);
    else kvSet(SUMMARY_DONE_PREFIX + characterId, at);
}

/** 常駐認知落後時，要從哪裡補起（空字串＝從頭）；沒落後回 null。 */
export function getCognitionBehind(characterId: string): string | null {
    if (typeof window === "undefined") return null;
    const raw = kvGet(COGNITION_BEHIND_PREFIX + characterId);
    return raw?.startsWith("since:") ? raw.slice(6) : null;
}

export function setCognitionBehind(characterId: string, since: string | null): void {
    if (typeof window === "undefined") return;
    if (since === null && !kvGet(COGNITION_BEHIND_PREFIX + characterId)) return;
    kvSet(COGNITION_BEHIND_PREFIX + characterId, since === null ? "" : `since:${since}`);
}
