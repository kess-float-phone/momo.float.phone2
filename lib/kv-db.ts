// lib/kv-db.ts
// Generic IndexedDB-backed key-value store with synchronous in-memory cache.
// Replaces all localStorage usage to avoid the ~5-10MB quota limit.

import Dexie from "dexie";
import { DurableTable, orStall, readWithReopen } from "./durable-table";

class KvDatabase extends Dexie {
    entries!: Dexie.Table<{ key: string; value: string }, string>;
    constructor() {
        super("AiPhoneKvDB");
        this.version(1).stores({ entries: "key" });
    }
}

const kvDb = new KvDatabase();
// 寫不進去的留在這裡重試；補寫成功時把 localStorage 的鏡像拿掉
const kvWrites = new DurableTable<{ key: string; value: string }>(kvDb, kvDb.entries, entry => entry.key, key => {
    const value = _cache.get(key);
    if (value === undefined) _stored.delete(key);
    if (value !== undefined && isManagedLegacyKey(key)) removeLegacyLocalStorageKeyIfValue(key, value);
});

// ── In-memory cache ──
const _cache = new Map<string, string>();
/** 快取裡這個值確定已經在資料庫裡：一樣的內容不必再寫一次 */
const _stored = new Map<string, string>();
let _hydrated = false;
let _hydratePromise: Promise<void> | null = null;
let _hydrateError: unknown = null;

// ── Migration registry ──
const _fixedKeys: string[] = [];
const _dynamicPrefixes: string[] = [];

export function registerKvMigration(lsKey: string): void {
    _fixedKeys.push(lsKey);
    // If hydration already ran, this module was imported late (e.g. a lazily
    // loaded app). Migrate its key now so its localStorage data isn't stranded
    // forever — hydrateKvDb only migrates keys registered before it ran.
    if (_hydrated) migrateLegacyKey(lsKey);
}

export function registerDynamicPrefix(prefix: string): void {
    _dynamicPrefixes.push(prefix);
    if (_hydrated) migrateLegacyPrefix(prefix);
}

// Migrate a single legacy localStorage key into the cache + IDB, then drop it
// from localStorage. Used by both initial hydration and late registration.
function migrateLegacyKey(lsKey: string): void {
    if (typeof window === "undefined") return;
    const raw = localStorage.getItem(lsKey);
    if (raw === null) return;
    if (_cache.get(lsKey) !== raw) {
        _cache.set(lsKey, raw);
        // 確定寫進資料庫才拿掉原本那份
        kvWrites.put({ key: lsKey, value: raw }).then(() => removeLegacyLocalStorageKeyIfValue(lsKey, raw)).catch(() => {});
        return;
    }
    localStorage.removeItem(lsKey);
}

function migrateLegacyPrefix(prefix: string): void {
    if (typeof window === "undefined") return;
    const matched: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) matched.push(k);
    }
    for (const k of matched) migrateLegacyKey(k);
}

function matchesDynamicPrefix(key: string): boolean {
    return _dynamicPrefixes.some(prefix => key.startsWith(prefix));
}

function isManagedLegacyKey(key: string): boolean {
    return _fixedKeys.includes(key) || matchesDynamicPrefix(key);
}

function removeLegacyLocalStorageKey(key: string): void {
    if (typeof window === "undefined") return;
    try {
        localStorage.removeItem(key);
    } catch {
        // Ignore localStorage cleanup failures; IndexedDB remains the source of truth.
    }
}

function removeLegacyLocalStorageKeyIfValue(key: string, value: string): void {
    if (typeof window === "undefined") return;
    try {
        if (localStorage.getItem(key) === value) localStorage.removeItem(key);
    } catch {
        // Ignore localStorage cleanup failures; IndexedDB remains the source of truth.
    }
}

// localStorage 配額只有 ~5MB,超過這個量級的 value(如自定義APP的整批
// 音訊/封面 dataURL)映象必失敗,setItem 前還得整份複製一次記憶體——直接跳過。
const LOCAL_STORAGE_MIRROR_MAX_LENGTH = 400_000;

function writeFallbackLocalStorage(key: string, value: string): void {
    if (typeof window === "undefined" || !isManagedLegacyKey(key)) return;
    if (value.length > LOCAL_STORAGE_MIRROR_MAX_LENGTH) return;
    try {
        localStorage.setItem(key, value);
    } catch {
        // Ignore fallback persistence failures; in-memory cache is already updated.
    }
}

/** 寫進資料庫後拿掉鏡像。值太長時沒有新鏡像，留著的是更早那份，下次開啟會蓋回舊資料，也要拿掉。 */
function dropMirrorAfterWrite(key: string, value: string): void {
    if (_cache.get(key) === value) removeLegacyLocalStorageKey(key);
    else removeLegacyLocalStorageKeyIfValue(key, value);
}

function isAbortLikeError(err: unknown): boolean {
    if (!err || typeof err !== "object") return false;
    const maybe = err as { name?: string; message?: string; inner?: unknown };
    return (
        maybe.name === "AbortError"
        || maybe.message?.includes("transaction was aborted") === true
        || isAbortLikeError(maybe.inner)
    );
}

// ── Hydration (call once at app startup) ──
// 語義與 chat-storage 對齊：成功才置 _hydrated，失敗清掉在途 promise 允許下次重試。
// 此前失敗也置 _hydrated=true：IndexedDB 一次臨時讀不出來，快取就是空的，kvGet
// 全部返回 null，「讀取失敗」和「本來就沒有」無法區分——下一次任何整包
// 讀改寫（如線下記錄追加）都會拿空資料把 IndexedDB 裡的真實歷史覆蓋掉。
export function hydrateKvDb(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return Promise.resolve();
    if (_hydratePromise) return _hydratePromise;
    _hydratePromise = (async () => {
        // Load existing IDB data into cache
        const all = await readWithReopen(kvDb, () => kvDb.entries.toArray());
        for (const { key, value } of all) {
            if (!_cache.has(key)) _cache.set(key, value);
            _stored.set(key, value);
        }

        // 上次沒存進去、這次也還寫不進去的：畫面照新的那份
        for (const [key, entry] of kvWrites.unsaved()) {
            _stored.delete(key);
            if (entry) _cache.set(key, entry.value); else _cache.delete(key);
        }

        // Migrate from localStorage
        const batch: { key: string; value: string }[] = [];
        const removeKeys = new Set<string>();

        // Fixed keys
        for (const lsKey of _fixedKeys) {
            const raw = localStorage.getItem(lsKey);
            if (raw === null) continue;
            if (_cache.get(lsKey) !== raw) {
                batch.push({ key: lsKey, value: raw });
                _cache.set(lsKey, raw);
            }
            removeKeys.add(lsKey);
        }

        // Dynamic prefix keys
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || !matchesDynamicPrefix(k)) continue;
            const raw = localStorage.getItem(k);
            if (raw !== null) {
                if (_cache.get(k) !== raw) {
                    batch.push({ key: k, value: raw });
                    _cache.set(k, raw);
                }
                removeKeys.add(k);
            }
        }

        // 讀取已經成功；搬進資料庫寫不進去（多半是空間滿了）時鏡像留著、下次再搬。
        // 不能當成水合失敗，否則空間滿了就打不開 App，連清空間都沒辦法。
        try {
            if (batch.length > 0) await kvDb.entries.bulkPut(batch);
        } catch (err) {
            console.warn("[KvDB] legacy migration deferred:", err);
            return;
        }
        for (const k of removeKeys) localStorage.removeItem(k);
    })().then(() => {
        _hydrated = true;
        _hydrateError = null;
        _hydratePromise = null;
    }).catch(err => {
        // 不向上拋：既有呼叫方大多不接 catch。失敗狀態通過 isKvHydrated() /
        // getKvHydrationError() 暴露，入口（MainApp）負責攔住使用者並提供重試。
        console.warn("[KvDB] hydration failed, will retry on next call:", err);
        _hydrateError = err;
        _hydratePromise = null;
    });
    return _hydratePromise;
}

/** 最近一次水合失敗的錯誤（成功後清空）。配合 isKvHydrated() 判斷失敗態。 */
export function getKvHydrationError(): unknown {
    return _hydrateError;
}

// ── Synchronous read (IndexedDB-backed in-memory cache only) ──
/** kv 是否已從 IndexedDB 水合完成。孤兒素材清理等「以 kv 內容為安全依據」的
 *  流程必須先確認此狀態：未水合時 kvEntries() 是空的，掃不到引用會導致誤刪。 */
export function isKvHydrated(): boolean {
    return _hydrated;
}

export function kvGet(key: string): string | null {
    const cached = _cache.get(key);
    if (cached !== undefined) return cached;
    return null;
}

/** 別的分頁可能改過這一格：重讀資料庫。自己這邊還有沒存進去的就不換；讀不到照原本的 */
export async function kvReload(key: string): Promise<void> {
    const mine = _cache.get(key);
    if (_stored.get(key) !== mine) return;
    try {
        const value = (await kvDb.entries.get(key))?.value;
        if (value === undefined || _cache.get(key) !== mine || _stored.get(key) !== mine) return;
        _cache.set(key, value);
        _stored.set(key, value);
    } catch { /* 照原本的 */ }
}

// ── 直接對資料庫讀改寫 ──
export type KvTx = {
    /** 資料庫裡現在的值；這一頁剛存、還在寫的算最新 */
    get(key: string): Promise<string | null>;
    withPrefix(prefix: string): Promise<Array<{ key: string; value: string }>>;
    /** null 是刪掉 */
    set(key: string, value: string | null): void;
};

/**
 * 讀最新的、判斷、寫回，全部在同一筆資料庫交易裡：別的分頁插不進來，也不看這一頁的舊快取。
 * 讀不到、寫不進去都丟錯，什麼都不會改到，禁止當成「沒有資料」。寫好才更新快取。
 * work 裡只能等 tx 的讀取（等別的事交易會自己結束）；連線斷掉會重開再做一次，所以重做要得到一樣的結果。
 */
export function kvTransaction<T>(work: (tx: KvTx) => Promise<T>): Promise<T> {
    return readWithReopen(kvDb, async () => {
        const seen = new Map<string, string | null>(), changes = new Map<string, string | null>();
        const latest = (key: string, stored: string | null): string | null => {
            if (changes.has(key)) return changes.get(key)!;
            const mine = kvWrites.unsettled(key), value = mine === undefined ? stored : mine?.value ?? null;
            seen.set(key, value);
            return value;
        };
        const tx: KvTx = {
            get: async key => latest(key, (await kvDb.entries.get(key))?.value ?? null),
            withPrefix: async prefix => {
                const rows = new Map((await kvDb.entries.where("key").startsWith(prefix).toArray()).map(row => [row.key, row.value]));
                // 快取有、資料庫沒有的是別的分頁拿掉的：一起換掉
                for (const key of kvKeysWithPrefix(prefix)) if (!rows.has(key)) latest(key, null);
                return [...rows].flatMap(([key, stored]) => { const value = latest(key, stored); return value === null ? [] : [{ key, value }]; });
            },
            set: (key, value) => { changes.set(key, value); },
        };
        const answer = await orStall(kvDb.transaction("rw", kvDb.entries, async () => {
            const result = await work(tx);
            const gone = [...changes].flatMap(([key, value]) => value === null ? [key] : []);
            const puts = [...changes].flatMap(([key, value]) => value === null ? [] : [{ key, value }]);
            if (gone.length) await kvDb.entries.bulkDelete(gone);
            if (puts.length) await kvDb.entries.bulkPut(puts);
            return result;
        }), 1, () => { /* 太晚才寫好的：下一次讀就看得到 */ });
        kvWrites.superseded([...changes.keys()]);
        for (const [key, value] of new Map([...seen, ...changes])) {
            if (kvWrites.unsettled(key) !== undefined) continue;
            if (value === null) { _cache.delete(key); _stored.delete(key); } else { _cache.set(key, value); _stored.set(key, value); }
        }
        return answer;
    });
}

// ── Write: update cache + fire-and-forget to IDB ──
export function kvSet(key: string, value: string): void {
    if (_stored.get(key) === value && _cache.get(key) === value) {
        if (isManagedLegacyKey(key)) dropMirrorAfterWrite(key, value);
        return;
    }
    _stored.delete(key);
    _cache.set(key, value);
    if (isManagedLegacyKey(key)) writeFallbackLocalStorage(key, value);
    kvWrites.put({ key, value }).then(() => {
        if (_cache.get(key) === value) _stored.set(key, value);
        if (isManagedLegacyKey(key)) dropMirrorAfterWrite(key, value);
    }).catch(err => {
        writeFallbackLocalStorage(key, value);
        if (!isAbortLikeError(err)) {
            console.warn("[KvDB] put failed:", key, err);
        }
    });
}

export async function kvSetAsync(key: string, value: string): Promise<void> {
    _stored.delete(key);
    _cache.set(key, value);
    if (isManagedLegacyKey(key)) writeFallbackLocalStorage(key, value);
    try {
        await kvWrites.put({ key, value });
        if (isManagedLegacyKey(key)) dropMirrorAfterWrite(key, value);
    } catch (err) {
        writeFallbackLocalStorage(key, value);
        if (!isAbortLikeError(err)) {
            console.warn("[KvDB] put failed:", key, err);
        }
        throw err;
    }
}

// ── Delete ──
export function kvRemove(key: string): void {
    _stored.delete(key);
    _cache.delete(key);
    if (isManagedLegacyKey(key)) removeLegacyLocalStorageKey(key);
    kvWrites.deleteMany([key]).catch(err =>
        console.warn("[KvDB] delete failed:", key, err));
}

// ── Iterate keys with a prefix (for dynamic keys) ──
export function kvKeysWithPrefix(prefix: string): string[] {
    const result: string[] = [];
    for (const k of _cache.keys()) {
        if (k.startsWith(prefix)) result.push(k);
    }
    return result;
}

export function kvEntries(): Array<{ key: string; value: string }> {
    return Array.from(_cache.entries()).map(([key, value]) => ({ key, value }));
}
