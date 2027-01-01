// 測試用的最小 IndexedDB：只有記憶庫用到的部分（開庫升級、物件庫、索引 getAll／count／openKeyCursor、鍵範圍、put、delete、交易完成）。
// 要在所有 lib 模組之後 import：Dexie 載入時會記下當時的 indexedDB，裝在它之後就不會被 Dexie 拿去用。
import { turnOffSaveGateForTest } from "../../../lib/save-gate";
type Row = Record<string, unknown>;
type Store = { name: string; keyPath: string; rows: Map<string, Row>; indexes: Map<string, string | string[]> };
type Db = { version: number; stores: Map<string, Store> };

const dbs = new Map<string, Db>();
/** 弄壞用：open 回 true 就打不開；op 每個動作前呼叫，丟錯就是那個動作失敗、整筆交易退回 */
export const idbFaults: { open?: () => boolean; op?: (kind: "put" | "delete" | "read", row?: Row) => void; kv?: (key: string) => void } = {};
type Tx = { pending: number; done: () => void; undo: Array<() => void>; fail: (error: unknown) => void; failed?: boolean };
const later = (fn: () => void) => setImmediate(fn);
const keyOf = (value: unknown) => JSON.stringify(value);
const pick = (row: Row, path: string | string[]) => Array.isArray(path) ? path.map(p => row[p]) : row[path];

// IndexedDB 的鍵順序：數字 < 字串 < 陣列；undefined 不是合法的鍵，那一筆不會進索引
const rank = (key: unknown) => (typeof key === "number" ? 1 : typeof key === "string" ? 2 : Array.isArray(key) ? 3 : 0);
const validKey = (key: unknown): boolean => (Array.isArray(key) ? key.every(validKey) : rank(key) > 0);
function compareKeys(a: unknown, b: unknown): number {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (Array.isArray(a) && Array.isArray(b)) {
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
            const diff = compareKeys(a[i], b[i]);
            if (diff) return diff;
        }
        return a.length - b.length;
    }
    return (a as string) < (b as string) ? -1 : (a as string) > (b as string) ? 1 : 0;
}
class FakeKeyRange {
    constructor(readonly lower: unknown, readonly upper: unknown) {}
    static bound(lower: unknown, upper: unknown) { return new FakeKeyRange(lower, upper); }
}
const inRange = (key: unknown, query: unknown) => query === undefined || query === null
    || (query instanceof FakeKeyRange ? compareKeys(key, query.lower) >= 0 && compareKeys(key, query.upper) <= 0 : keyOf(key) === keyOf(query));

function request<T>(run: () => T, tx?: Tx) {
    const req: { result?: T; error: unknown; onsuccess?: () => void; onerror?: () => void } = { error: null };
    if (tx) tx.pending++;
    later(() => {
        if (tx?.failed) return;
        try { req.result = run(); } catch (err) { req.error = err; req.onerror?.(); tx?.fail(err); return; }
        req.onsuccess?.();
        if (tx) { tx.pending--; tx.done(); }
    });
    return req;
}

function storeApi(store: Store, tx?: Tx) {
    const write = (kind: "put" | "delete", key: string, row?: Row) => {
        idbFaults.op?.(kind, row);
        const before = store.rows.get(key);
        tx?.undo.push(() => { if (before) store.rows.set(key, before); else store.rows.delete(key); });
        if (row) store.rows.set(key, structuredClone(row)); else store.rows.delete(key);
    };
    const clone = <T>(v: T): T => structuredClone(v);
    return {
        name: store.name, keyPath: store.keyPath, autoIncrement: false,
        get indexNames() { return { contains: (n: string) => store.indexes.has(n) }; },
        createIndex(name: string, path: string | string[]) { store.indexes.set(name, path); },
        put(row: Row) { return request(() => { write("put", String(row[store.keyPath]), row); return row[store.keyPath]; }, tx); },
        delete(key: string) { return request(() => { write("delete", String(key)); }, tx); },
        clear() { return request(() => { store.rows.clear(); }, tx); },
        get(key: string) { return request(() => { idbFaults.op?.("read"); return clone(store.rows.get(String(key))); }, tx); },
        getAll() { return request(() => { idbFaults.op?.("read"); return [...store.rows.values()].map(clone); }, tx); },
        count() { return request(() => store.rows.size, tx); },
        openCursor() {
            const rows = [...store.rows.entries()].map(([primaryKey, row]) => ({ primaryKey, row }));
            let at = 0;
            const req: { result?: unknown; error: unknown; onsuccess?: () => void } = { error: null };
            const step = () => later(() => { const item = rows[at]; req.result = item ? { primaryKey: item.primaryKey, value: clone(item.row), continue: () => { at++; step(); } } : null; req.onsuccess?.(); });
            step();
            return req;
        },
        index(name: string) {
            const path = store.indexes.get(name);
            if (!path) throw new DOMException("no index", "NotFoundError");
            // 照索引鍵、再照主鍵排，跟真的索引一樣
            const scan = (query: unknown) => [...store.rows.entries()]
                .map(([primaryKey, row]) => ({ key: pick(row, path), primaryKey, row }))
                .filter(item => validKey(item.key) && inRange(item.key, query))
                .sort((a, b) => compareKeys(a.key, b.key) || compareKeys(a.primaryKey, b.primaryKey));
            return {
                getAll: (query?: unknown, count?: number) => request(() => (idbFaults.op?.("read"), scan(query)).slice(0, count || undefined).map(item => clone(item.row)), tx),
                count: (query?: unknown) => request(() => scan(query).length, tx),
                openKeyCursor(query?: unknown, direction?: string) {
                    let items: ReturnType<typeof scan> = [];
                    let at = 0;
                    const req: { result?: unknown; error: unknown; onsuccess?: () => void } = { error: null };
                    const step = () => later(() => {
                        const item = items[at];
                        req.result = item ? { key: item.key, primaryKey: item.primaryKey, continue: () => { at++; step(); } } : null;
                        req.onsuccess?.();
                    });
                    later(() => {
                        items = scan(query);
                        if (direction === "nextunique") items = items.filter((item, i) => i === 0 || compareKeys(items[i - 1].key, item.key) !== 0);
                        step();
                    });
                    return req;
                },
            };
        },
    };
}

function dbApi(name: string, db: Db) {
    return {
        name,
        get version() { return db.version; },
        get objectStoreNames() { return Object.assign([...db.stores.keys()], { contains: (n: string) => db.stores.has(n) }); },
        createObjectStore(n: string, opts: { keyPath: string }) {
            const store: Store = { name: n, keyPath: opts.keyPath, rows: new Map(), indexes: new Map() };
            db.stores.set(n, store);
            return storeApi(store);
        },
        transaction(names: string | string[]) {
            const tx = {
                pending: 0, finished: false,
                oncomplete: undefined as undefined | (() => void), onerror: undefined as undefined | (() => void), onabort: undefined as undefined | (() => void), error: null as unknown, undo: [] as Array<() => void>, failed: false,
                fail(error: unknown) { tx.failed = true; tx.finished = true; tx.error = error; for (const undo of tx.undo.reverse()) undo(); later(() => (tx.onabort ?? tx.onerror)?.()); },
                abort() { tx.fail(new DOMException("aborted", "AbortError")); },
                done() { if (tx.pending === 0 && !tx.finished) { tx.finished = true; later(() => tx.oncomplete?.()); } },
                objectStore(n: string) {
                    const store = db.stores.get(n);
                    if (!store || !(Array.isArray(names) ? names : [names]).includes(n)) throw new DOMException("no store", "NotFoundError");
                    return storeApi(store, tx);
                },
            };
            later(() => tx.done());
            return tx;
        },
        close() { /* nothing */ },
    };
}

const fakeIndexedDB = {
    open(name: string, version?: number) {
        const req: Record<string, unknown> & { result?: unknown; transaction?: unknown } = { error: null };
        later(() => {
            if (idbFaults.open?.()) { req.error = new DOMException("open failed", "UnknownError"); (req.onerror as (() => void) | undefined)?.(); return; }
            let db = dbs.get(name);
            const oldVersion = db?.version ?? 0;
            if (!db) { db = { version: 0, stores: new Map() }; dbs.set(name, db); }
            const api = dbApi(name, db);
            req.result = api;
            if (version && version > db.version) {
                db.version = version;
                req.transaction = { objectStore: (n: string) => storeApi(db!.stores.get(n)!) };
                (req.onupgradeneeded as ((e: unknown) => void) | undefined)?.({ oldVersion });
            }
            (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
    },
};

(globalThis as Record<string, unknown>).indexedDB = fakeIndexedDB;
(globalThis as Record<string, unknown>).IDBKeyRange = FakeKeyRange;
turnOffSaveGateForTest();

export function resetFakeIndexedDB(): void {
    dbs.clear();
}
