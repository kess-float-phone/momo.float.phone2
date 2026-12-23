// 測試用的最小 IndexedDB：只有記憶庫用到的部分（開庫升級、物件庫、索引 getAll、put、delete、交易完成）。
// 要在所有 lib 模組之後 import：Dexie 載入時會記下當時的 indexedDB，裝在它之後就不會被 Dexie 拿去用。
type Row = Record<string, unknown>;
type Store = { keyPath: string; rows: Map<string, Row>; indexes: Map<string, string | string[]> };
type Db = { version: number; stores: Map<string, Store> };

const dbs = new Map<string, Db>();
const later = (fn: () => void) => setTimeout(fn, 0);
const keyOf = (value: unknown) => JSON.stringify(value);
const pick = (row: Row, path: string | string[]) => Array.isArray(path) ? path.map(p => row[p]) : row[path];

function request<T>(run: () => T, tx?: { pending: number; done: () => void }) {
    const req: { result?: T; error: unknown; onsuccess?: () => void; onerror?: () => void } = { error: null };
    if (tx) tx.pending++;
    later(() => {
        try { req.result = run(); req.onsuccess?.(); } catch (err) { req.error = err; req.onerror?.(); }
        if (tx) { tx.pending--; tx.done(); }
    });
    return req;
}

function storeApi(store: Store, tx?: { pending: number; done: () => void }) {
    const clone = <T>(v: T): T => structuredClone(v);
    return {
        get indexNames() { return { contains: (n: string) => store.indexes.has(n) }; },
        createIndex(name: string, path: string | string[]) { store.indexes.set(name, path); },
        put(row: Row) { return request(() => { store.rows.set(String(row[store.keyPath]), clone(row)); return row[store.keyPath]; }, tx); },
        delete(key: string) { return request(() => { store.rows.delete(String(key)); }, tx); },
        clear() { return request(() => { store.rows.clear(); }, tx); },
        get(key: string) { return request(() => clone(store.rows.get(String(key))), tx); },
        getAll() { return request(() => [...store.rows.values()].map(clone), tx); },
        count() { return request(() => store.rows.size, tx); },
        index(name: string) {
            const path = store.indexes.get(name);
            if (!path) throw new DOMException("no index", "NotFoundError");
            return { getAll: (key: unknown) => request(() => [...store.rows.values()].filter(r => keyOf(pick(r, path)) === keyOf(key)).map(clone), tx) };
        },
    };
}

function dbApi(name: string, db: Db) {
    return {
        name,
        get version() { return db.version; },
        objectStoreNames: { contains: (n: string) => db.stores.has(n) },
        createObjectStore(n: string, opts: { keyPath: string }) {
            const store: Store = { keyPath: opts.keyPath, rows: new Map(), indexes: new Map() };
            db.stores.set(n, store);
            return storeApi(store);
        },
        transaction(names: string | string[]) {
            const tx = {
                pending: 0, finished: false,
                oncomplete: undefined as undefined | (() => void), onerror: undefined, onabort: undefined, error: null,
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

export function resetFakeIndexedDB(): void {
    dbs.clear();
}
