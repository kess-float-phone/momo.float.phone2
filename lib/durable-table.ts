// lib/durable-table.ts
// 記憶體快取背後的寫入：失敗不吞掉，留著重試。
//
// 各庫的寫法都是「先改記憶體、再丟給 IndexedDB」。以前寫失敗只印一行 console，
// 畫面看起來存好了，關掉再開就倒退。這裡把沒寫成的每一筆（以主鍵記最新的那份）留在記憶體，
// 空間清出來或連線恢復後補寫；同一筆後來又寫過，就以後來的為準。

import type Dexie from "dexie";
import { classifyStorageError, isIndexedDbMissing, reportStorageFailure, reportStorageRecovered } from "./storage-health";

type Op<T> = { type: "put"; value: T } | { type: "delete" };

/** 連線剛斷時很快再試一次；空間滿了就隔久一點 */
const QUICK_RETRY_MS = 300;
const RETRY_MIN_MS = 10_000;
const RETRY_MAX_MS = 60_000;

/** 讀取前先確定連得上；連線被系統關掉時重開再讀，還是不行才丟錯。不會把讀不到當成沒有資料。 */
export async function readWithReopen<R>(db: Dexie, read: () => Promise<R>, delays: number[] = [150, 600]): Promise<R> {
    for (let attempt = 0; ; attempt += 1) {
        try {
            return await read();
        } catch (err) {
            if (attempt >= delays.length || isIndexedDbMissing(err) || classifyStorageError(err) === "full") throw err;
            console.warn(`[Storage] ${db.name} 讀取失敗，重開後再試：`, err);
            await new Promise(resolve => setTimeout(resolve, delays[attempt]));
            reopen(db);
        }
    }
}

function reopen(db: Dexie): void {
    // 下一次讀寫會自己重新開啟
    try { db.close({ disableAutoOpen: false }); } catch { /* 本來就關著 */ }
}

const _dirty = new Set<DurableTable<never>>();
let _timer: ReturnType<typeof setTimeout> | null = null;
let _delay = RETRY_MIN_MS;
let _flushing: Promise<void> | null = null;
let _listening = false;

function schedule(ms: number): void {
    if (_timer) return;
    _timer = setTimeout(() => {
        _timer = null;
        void retryPendingWrites();
    }, ms);
    (_timer as { unref?: () => void }).unref?.();
}

/** 正在寫的每一批；等它們寫完才算真的存好了 */
const _active = new Map<Promise<unknown>, number>();
/** 一次寫這麼多筆以上還沒完就先別走；平常傳一則訊息不會碰到 */
const BUSY_ROWS = 20;
/** 有沒有欠著的筆數變了（聊天室要標出哪幾則還沒存好） */
export const UNSAVED_CHANGED_EVENT = "storage-unsaved-changed";
const announce = () => { if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") window.dispatchEvent?.(new CustomEvent(UNSAVED_CHANGED_EVENT)); };

function track<R>(rows: number, work: Promise<R>): Promise<R> {
    _active.set(work, rows);
    const done = () => { _active.delete(work); };
    work.then(done, done);
    if (rows >= BUSY_ROWS) listenOnce();
    return work;
}

/** 還有一大批在寫，或有沒寫進去的：這時離開會少資料 */
export function hasUnfinishedWrites(): boolean {
    let rows = 0;
    for (const count of _active.values()) rows += count;
    return rows >= BUSY_ROWS || _dirty.size > 0;
}

/** 等正在寫的都寫完、欠著的補一次。回還是寫不進去的筆數（0＝都存好了）。 */
export async function waitForWrites(timeoutMs = 60_000): Promise<number> {
    const until = Date.now() + timeoutMs;
    while (_active.size > 0 && Date.now() < until) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.allSettled([..._active.keys()]), new Promise(resolve => { timer = setTimeout(resolve, Math.max(0, until - Date.now())); })]);
        clearTimeout(timer);
    }
    if (_dirty.size > 0) await retryPendingWrites();
    let rows = 0;
    for (const count of _active.values()) rows += count;
    return pendingWriteCount() + rows;
}

function listenOnce(): void {
    if (_listening || typeof document === "undefined" || !document.addEventListener) return;
    _listening = true;
    // 還沒寫完就要離開：電腦和 Android 的瀏覽器會先問一聲（iPhone 不給問）
    if (typeof window !== "undefined") window.addEventListener?.("beforeunload", event => {
        if (!hasUnfinishedWrites()) return;
        event.preventDefault();
        event.returnValue = "";
    });
    // 切到背景前、回到前景後各補一次：iPhone 常在背景把連線關掉
    document.addEventListener("visibilitychange", () => { if (_dirty.size > 0) void retryPendingWrites(); });
}

/** 還有幾筆沒寫進去 */
export function pendingWriteCount(): number {
    let total = 0;
    for (const table of _dirty) total += table.pendingCount;
    return total;
}

/** 立刻補寫一次。 */
export function retryPendingWrites(): Promise<void> {
    if (_flushing) return _flushing;
    if (_timer) { clearTimeout(_timer); _timer = null; }
    _flushing = (async () => {
        for (const table of [..._dirty]) await table.flush();
    })().finally(() => {
        _flushing = null;
        if (_dirty.size === 0) {
            _delay = RETRY_MIN_MS;
            reportStorageRecovered();
        } else {
            schedule(_delay);
            _delay = Math.min(RETRY_MAX_MS, _delay * 2);
        }
    });
    return _flushing;
}

/**
 * 匯入、還原之前先把欠著的補完；補不完就不要開始。
 * 不然還原好的資料會被晚到的舊寫入蓋回去，而且空間不夠時還原也只會寫到一半。
 */
export async function ensureNoPendingWrites(): Promise<void> {
    if (_dirty.size === 0 && _active.size === 0) return;
    const left = await waitForWrites();
    if (left > 0) throw new Error(`還有 ${left} 筆變更沒存進手機（多半是空間滿了），先清出空間再還原`);
}

export class DurableTable<T> {
    private pending = new Map<string, Op<T>>();
    /** 整批替換失敗時：這些主鍵以外的要刪掉。null＝沒有欠著的替換 */
    private keep: Set<string> | null = null;
    private seq = 0;
    private inFlight = 0;
    private lastSeq = new Map<string, number>();
    private lastReplaceSeq = 0;
    private needsReopen = false;

    constructor(
        private readonly db: Dexie,
        private readonly table: Dexie.Table<T, string>,
        private readonly keyOf: (value: T) => string,
        private readonly onSaved?: (key: string) => void,
    ) {}

    get pendingCount(): number {
        return this.pending.size + (this.keep && this.pending.size === 0 ? 1 : 0);
    }

    /** 這一筆還沒存進去 */
    isPending(key: string): boolean {
        return this.pending.has(key);
    }

    put(value: T): Promise<void> {
        return this.write([[this.keyOf(value), { type: "put", value }]]);
    }

    putMany(values: T[]): Promise<void> {
        return this.write(values.map(value => [this.keyOf(value), { type: "put", value }]));
    }

    deleteMany(keys: string[]): Promise<void> {
        return this.write(keys.map(key => [key, { type: "delete" }]));
    }

    /** 整批換掉（清空再寫，同一筆交易）。 */
    replaceAll(values: T[]): Promise<void> {
        return track(values.length, this.replace(values));
    }

    private async replace(values: T[]): Promise<void> {
        const seq = ++this.seq;
        this.lastReplaceSeq = seq;
        const ops = values.map(value => [this.keyOf(value), { type: "put", value }] as [string, Op<T>]);
        this.pending.clear();
        this.keep = null;
        for (const [key] of ops) this.lastSeq.set(key, seq);
        this.inFlight += 1;
        try {
            await this.db.transaction("rw", this.table, async () => {
                await this.table.clear();
                await this.table.bulkPut(values);
            });
            for (const [key] of ops) this.onSaved?.(key);
            this.settle();
        } catch (err) {
            if (this.lastReplaceSeq === seq) {
                // 這段時間裡別的寫入可能已經成功，它們的主鍵也要留著
                this.keep = new Set([...ops.map(([key]) => key), ...this.lastSeq.keys(), ...this.pending.keys()]);
                for (const [key, op] of ops) if (this.lastSeq.get(key) === seq) this.pending.set(key, op);
            }
            this.fail(err);
            throw err;
        }
    }

    private write(ops: Array<[string, Op<T>]>): Promise<void> {
        return ops.length === 0 ? Promise.resolve() : track(ops.length, this.commit(ops));
    }

    private async commit(ops: Array<[string, Op<T>]>): Promise<void> {
        const seq = ++this.seq;
        for (const [key, op] of ops) {
            this.lastSeq.set(key, seq);
            this.pending.delete(key);
            if (op.type === "put") this.keep?.add(key);
        }
        this.inFlight += 1;
        try {
            await this.run(ops);
            for (const [key] of ops) this.onSaved?.(key);
            this.settle();
        } catch (err) {
            if (this.lastReplaceSeq < seq) {
                for (const [key, op] of ops) if (this.lastSeq.get(key) === seq) this.pending.set(key, op);
            }
            this.fail(err);
            throw err;
        }
    }

    private async run(ops: Array<[string, Op<T>]>): Promise<void> {
        const puts: T[] = [];
        const deletes: string[] = [];
        for (const [key, op] of ops) {
            if (op.type === "put") puts.push(op.value);
            else deletes.push(key);
        }
        if (deletes.length === 0) {
            if (puts.length === 1) await this.table.put(puts[0]);
            else await this.table.bulkPut(puts);
            return;
        }
        if (puts.length === 0) {
            await this.table.bulkDelete(deletes);
            return;
        }
        await this.db.transaction("rw", this.table, async () => {
            await this.table.bulkDelete(deletes);
            await this.table.bulkPut(puts);
        });
    }

    private settle(): void {
        this.inFlight -= 1;
        if (this.inFlight === 0) this.lastSeq.clear();
        if (this.pending.size === 0 && !this.keep && _dirty.delete(this as unknown as DurableTable<never>)) announce();
    }

    private fail(err: unknown): void {
        // 沒有 IndexedDB 的環境（伺服器、測試）留著也沒用
        if (isIndexedDbMissing(err)) {
            this.pending.clear();
            this.keep = null;
        }
        this.settle();
        if (this.pending.size === 0 && !this.keep) return;
        _dirty.add(this as unknown as DurableTable<never>);
        announce();
        listenOnce();
        const kind = classifyStorageError(err);
        if (kind !== "full") this.needsReopen = true;
        if (_flushing) {
            reportStorageFailure(err, this.db.name);
        } else if (kind === "full") {
            reportStorageFailure(err, this.db.name);
            schedule(RETRY_MIN_MS);
        } else {
            // 連線斷掉通常重開就好：先安靜地補一次，補不進去才提醒
            schedule(QUICK_RETRY_MS);
        }
    }

    /** 補寫欠著的。整批寫不進去就一筆一筆試：空間只夠放小的，就先放小的。 */
    async flush(): Promise<void> {
        if (this.needsReopen) {
            this.needsReopen = false;
            reopen(this.db);
        }
        const keep = this.keep;
        if (keep) {
            try {
                await this.db.transaction("rw", this.table, async () => {
                    const stale = (await this.table.toCollection().primaryKeys()).filter(key => !keep.has(key));
                    if (stale.length > 0) await this.table.bulkDelete(stale);
                });
                if (this.keep === keep) this.keep = null;
            } catch (err) {
                this.needsReopen = classifyStorageError(err) !== "full";
                reportStorageFailure(err, this.db.name);
                return;
            }
        }
        const ops = [...this.pending.entries()];
        if (ops.length === 0) {
            if (!this.keep) _dirty.delete(this as unknown as DurableTable<never>);
            return;
        }
        let failures = 0;
        if (ops.length > 1) {
            try {
                await this.write(ops);
                return;
            } catch (err) {
                if (classifyStorageError(err) === "unavailable") return;
            }
        }
        for (const [key, op] of ops) {
            if (this.pending.get(key) !== op) continue;
            try {
                await this.write([[key, op]]);
            } catch (err) {
                // 內容本身存不了（不是空間也不是連線），再試也一樣，不一直卡著
                if (classifyStorageError(err) === "other") {
                    if (this.pending.get(key) === op) this.pending.delete(key);
                } else {
                    failures += 1;
                }
            }
            if (failures >= 3) return;
        }
        if (this.pending.size === 0 && !this.keep) _dirty.delete(this as unknown as DurableTable<never>);
    }
}
