// lib/durable-table.ts
// 記憶體快取背後的寫入：失敗不吞掉，留著重試。
//
// 各庫的寫法都是「先改記憶體、再丟給 IndexedDB」。以前寫失敗只印一行 console，
// 畫面看起來存好了，關掉再開就倒退。這裡把沒寫成的每一筆（以主鍵記最新的那份）留在記憶體，
// 空間清出來或連線恢復後補寫；同一筆後來又寫過，就以後來的為準。

import type Dexie from "dexie";
import { classifyStorageError, isIndexedDbMissing, reportStorageFailure, reportStorageRecovered, type StorageFailureKind } from "./storage-health";

type Op<T> = { type: "put"; value: T } | { type: "delete" };

/** 連線剛斷時很快再試一次；空間滿了就隔久一點 */
const QUICK_RETRY_MS = 300;
const RETRY_MIN_MS = 10_000;
const RETRY_MAX_MS = 60_000;

// ── 還沒存進資料庫的，另外留一份在 localStorage ──
// 資料庫卡死時補寫也進不去，這時關掉就不見了。每一筆自己一個鍵，確定存好就拿掉；下次打開先接回來。
export const RESCUE_PREFIX = "float_rescue_v1:";
const RESCUE_ITEM_MAX = 800_000;
const RESCUE_TOTAL_MAX = 2_000_000;
/** 寫了這麼久還沒好，就先留一份 */
const RESCUE_AFTER_MS = 1_500;
const store = (): Storage | null => { try { return typeof window !== "undefined" ? window.localStorage ?? null : null; } catch { return null; } };
const rescueKeys = (prefix: string): string[] => {
    const box = store(), keys: string[] = [];
    for (let i = 0; box && i < box.length; i += 1) { const key = box.key(i); if (key?.startsWith(prefix)) keys.push(key); }
    return keys;
};
/** 不會跟真的主鍵撞在一起 */
const REPLACED_MARK = "\u0001only";
const readKeys = (raw: string | null): Set<string> | null => {
    try { const keys: unknown = raw ? JSON.parse(raw) : null; return Array.isArray(keys) && keys.every(key => typeof key === "string") ? new Set(keys) : null; } catch { return null; }
};
/** 圖檔這種不能變成文字的不留 */
const asText = (value: unknown): string | null => {
    try {
        return JSON.stringify(value, (_key, part) => {
            if ((typeof Blob !== "undefined" && part instanceof Blob) || part instanceof ArrayBuffer || ArrayBuffer.isView(part)) throw new Error("binary");
            return part;
        });
    } catch { return null; }
};
const _tables = new Map<Dexie, Set<DurableTable<never>>>();
const _restored = new Map<Dexie, Promise<void>>();
/** 上次沒存進去的先寫回資料庫，再讀。同一次打開只做一次 */
export function restoreRescued(db: Dexie): Promise<void> {
    let work = _restored.get(db);
    if (!work) {
        work = (async () => { for (const table of _tables.get(db) ?? []) await table.restoreRescued(); })();
        _restored.set(db, work);
    }
    return work;
}

/** 讀取前先確定連得上；連線被系統關掉時重開再讀，還是不行才丟錯。不會把讀不到當成沒有資料。 */
export async function readWithReopen<R>(db: Dexie, read: () => Promise<R>, delays: number[] = [150, 600]): Promise<R> {
    await restoreRescued(db);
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

/** 這麼久還沒寫完、也沒有失敗：當成連線卡死（iPhone 切到背景再回來常這樣），重開後補寫。筆數多的多等一下 */
let _stallMs = (rows: number): number => Math.min(60_000, 12_000 + rows * 20);
/** 測試用；回傳還原 */
export function setStallForTest(ms: number): () => void {
    const before = _stallMs;
    _stallMs = () => ms;
    return () => { _stallMs = before; };
}

class StalledWriteError extends Error {
    name = "TimeoutError";
    constructor() { super("寫入一直沒有回應"); }
}

/** 等 work；太久就丟 StalledWriteError。之後才有結果的交給 late，不再影響這一次。 */
export function orStall<R>(work: Promise<R>, rows: number, late: (ok: boolean) => void): Promise<R> {
    return new Promise((resolve, reject) => {
        let over = false;
        let timer: ReturnType<typeof setTimeout>;
        const arm = () => {
            const ms = _stallMs(rows);
            const from = Date.now();
            timer = setTimeout(() => {
                // 頁面剛才在背景被凍住：時間不算，回來再給一次機會
                if ((typeof document !== "undefined" && document.hidden) || Date.now() - from > ms * 1.5 + 1_000) { arm(); return; }
                over = true;
                reject(new StalledWriteError());
            }, ms);
            (timer as { unref?: () => void }).unref?.();
        };
        arm();
        work.then(
            value => { clearTimeout(timer); if (over) late(true); else resolve(value); },
            err => { clearTimeout(timer); if (over) late(false); else reject(err); },
        );
    });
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

/** 開始有一大批在寫、或都寫完了 */
export const WRITES_BUSY_EVENT = "storage-writes-busy";
let _activeRows = 0;
const announceBusy = () => { if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") window.dispatchEvent?.(new CustomEvent(WRITES_BUSY_EVENT)); };

function track<R>(rows: number, work: Promise<R>): Promise<R> {
    _active.set(work, rows);
    const wasBusy = hasBusyWrites();
    _activeRows += rows;
    listenOnce();
    const done = () => {
        _active.delete(work);
        const before = hasBusyWrites();
        _activeRows -= rows;
        if (before && !hasBusyWrites()) announceBusy();
    };
    work.then(done, done);
    // 看全部加起來：一筆一筆寫了很多也是一大批
    if (hasBusyWrites()) {
        listenOnce();
        if (!wasBusy) announceBusy();
    }
    return work;
}

let _failedRounds = 0;
let _failedKind: StorageFailureKind = "unavailable";
/** 補寫過還是寫不進去：是哪一種（空間滿了、連不上）；都存好了就是 null */
export const stuckWrites = (): StorageFailureKind | null => _failedRounds > 0 && _dirty.size > 0 ? _failedKind : null;

/** 正在寫的加起來是一大批 */
export const hasBusyWrites = (): boolean => _activeRows >= BUSY_ROWS;

/** 還有一大批在寫，或有沒寫進去的：這時離開會少資料 */
export function hasUnfinishedWrites(): boolean {
    return hasBusyWrites() || _dirty.size > 0;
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
    return pendingWriteCount() + _activeRows;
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
    if (typeof window !== "undefined") window.addEventListener?.("pagehide", rescueAll);
    document.addEventListener("visibilitychange", () => { if (document.hidden) rescueAll(); });
    document.addEventListener("visibilitychange", () => { if (_dirty.size > 0) void retryPendingWrites(); });
}

/** 還有幾筆沒寫進去 */
export function pendingWriteCount(): number {
    let total = 0;
    for (const table of _dirty) total += table.pendingCount;
    return total;
}

/** 要離開畫面了：還沒存好的每一筆都先留一份 */
function rescueAll(): void {
    for (const tables of _tables.values()) for (const table of tables) table.rescue();
}

/** 立刻補寫一次。 */
export function retryPendingWrites(): Promise<void> {
    if (_flushing) return _flushing;
    if (_timer) { clearTimeout(_timer); _timer = null; }
    _flushing = (async () => {
        for (const table of [..._dirty]) await table.flush();
    })().finally(() => {
        _flushing = null;
        _failedRounds = _dirty.size === 0 ? 0 : _failedRounds + 1;
        announceBusy();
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
    // 上次沒存進去、還沒接回來的先接回來；寫不回去就算在下面沒存好的裡面
    if (rescueKeys(RESCUE_PREFIX).length > 0) for (const db of _tables.keys()) await restoreRescued(db);
    const left = _dirty.size === 0 && _active.size === 0 ? 0 : await waitForWrites();
    if (left > 0) throw new Error(`還有 ${left} 筆變更沒存進手機（多半是空間滿了），先清出空間再還原`);
    // 一律清掉：留著的舊內容、舊清單，重開時會蓋掉或刪掉剛還原的
    for (const key of rescueKeys(RESCUE_PREFIX)) store()?.removeItem(key);
}

export class DurableTable<T> {
    private pending = new Map<string, Op<T>>();
    /** 整批替換失敗時：這些主鍵以外的要刪掉。null＝沒有欠著的替換 */
    private keep: Set<string> | null = null;
    private seq = 0;
    private inFlight = 0;
    /** 還有寫入在路上時，每一筆最新要存的是哪一份 */
    private latest = new Map<string, { seq: number; op: Op<T> }>();
    /** 卡住、還沒有結果的寫入有幾批 */
    private stalled = 0;
    private lastReplaceSeq = 0;
    private needsReopen = false;

    constructor(
        private readonly db: Dexie,
        private readonly table: Dexie.Table<T, string>,
        private readonly keyOf: (value: T) => string,
        private readonly onSaved?: (key: string) => void,
    ) {
        _tables.set(db, (_tables.get(db) ?? new Set()).add(this as unknown as DurableTable<never>));
    }

    /** 還沒確定存好的，每一筆最新的那份 */
    private open = new Map<string, Op<T>>();
    private get rescueName(): string { return `${RESCUE_PREFIX}${this.db.name}:${this.table.name}:`; }
    /**
     * 整批換掉、還沒確定存好時：這張表只該剩哪些主鍵。跟著暫存一起留，重開後才知道哪些是已經不要的。
     * 之後（這一頁或別的分頁）又寫好的也加進來，不會被當成不要的刪掉。
     */
    private replaced: Set<string> | null = null;
    private get replacedName(): string { return `${this.rescueName}${REPLACED_MARK}`; }

    rescue(): void {
        const box = store();
        if (!box || (this.open.size === 0 && !this.replaced)) return;
        if (this.replaced) {
            const only = new Set(this.replaced);
            for (const [key, op] of this.open) { if (op.type === "put") only.add(key); else only.delete(key); }
            const text = JSON.stringify([...only]);
            // 清單太長或寫不下：不留，重開時寧可多留舊資料，也不猜哪些可以刪
            try { if (text.length <= RESCUE_ITEM_MAX) box.setItem(this.replacedName, text); else box.removeItem(this.replacedName); } catch { box.removeItem(this.replacedName); }
            // 整批換之前卡著的舊稿也不要了
            for (const name of rescueKeys(this.rescueName)) if (name !== this.replacedName && !this.open.has(name.slice(this.rescueName.length))) box.removeItem(name);
        }
        let room = RESCUE_TOTAL_MAX;
        // 新的先留：放不下時少的是最早的
        for (const [key, op] of [...this.open].reverse()) {
            const text = op.type === "put" ? asText(op.value) : null;
            if (op.type === "put" && (text === null || text.length > RESCUE_ITEM_MAX || text.length > room)) {
                // 留不下新的，舊的那份也不能留著，下次會接回舊的
                box.removeItem(this.rescueName + key);
                continue;
            }
            room -= text?.length ?? 0;
            try { box.setItem(this.rescueName + key, op.type === "put" ? `p${text}` : "d"); } catch { box.removeItem(this.rescueName + key); }
        }
    }

    private saved(ops: Array<[string, Op<T>]>, whole = false): void {
        for (const [key, op] of ops) if (this.open.get(key) === op) this.open.delete(key);
        if (whole) this.replaced = null;
        else if (this.replaced) for (const [key, op] of ops) { if (op.type === "put") this.replaced.add(key); else this.replaced.delete(key); }
        const box = store();
        if (!box) return;
        this.noteWritten(box, whole ? [] : ops);
        const names = whole ? rescueKeys(this.rescueName)
            // 筆數多時反過來找，只拿掉這次寫好的那幾筆：別的分頁還沒存好的不能動
            : ops.length > 200 ? (written => rescueKeys(this.rescueName).filter(name => written.has(name)))(new Set(ops.map(([key]) => this.rescueName + key)))
            : ops.map(([key]) => this.rescueName + key);
        for (const name of names) if ((whole || name !== this.replacedName) && !this.open.has(name.slice(this.rescueName.length))) box.removeItem(name);
    }

    /** 別的分頁留著「只該剩哪些」的清單時，這一頁剛寫好的也要算進去 */
    private noteWritten(box: Storage, ops: Array<[string, Op<T>]>): void {
        const raw = ops.length ? box.getItem(this.replacedName) : null;
        if (!raw) return;
        try {
            const only = new Set(JSON.parse(raw) as string[]);
            for (const [key, op] of ops) { if (op.type === "put") only.add(key); else only.delete(key); }
            box.setItem(this.replacedName, JSON.stringify([...only]));
        } catch { box.removeItem(this.replacedName); }
    }

    async restoreRescued(): Promise<void> {
        const box = store();
        const names = rescueKeys(this.rescueName);
        if (!box || names.length === 0) return;
        const ops: Array<[string, Op<T>]> = [];
        const only = readKeys(box.getItem(this.replacedName));
        if (!only) box.removeItem(this.replacedName);
        for (const name of names) {
            const raw = box.getItem(name) ?? "", key = name.slice(this.rescueName.length);
            if (name === this.replacedName || this.open.has(key)) continue;
            if (raw === "d") { ops.push([key, { type: "delete" }]); continue; }
            try { ops.push([key, { type: "put", value: JSON.parse(raw.slice(1)) as T }]); } catch { box.removeItem(name); }
        }
        if (!only) { await this.write(ops).catch(() => undefined); return; }
        // 上次是整批換掉：先寫回新的，再把不在清單裡的拿掉，同一筆交易
        for (const [key, op] of ops) { this.open.set(key, op); this.pending.set(key, op); if (op.type === "put") only.add(key); }
        // 這次打開後已經在寫的也算進去，不會被當成不要的刪掉
        for (const [key, op] of this.open) { if (op.type === "put") only.add(key); else only.delete(key); }
        this.replaced = only;
        this.keep = new Set(only);
        await this.flush();
        if (this.keep) { _dirty.add(this as unknown as DurableTable<never>); listenOnce(); schedule(QUICK_RETRY_MS); }
    }

    /** 多的已經清掉了：清單不用留 */
    private settleReplaced(): void {
        this.replaced = null;
        store()?.removeItem(this.replacedName);
    }

    /** 還沒寫進去的值（讀出來的那份要用這個蓋上去） */
    unsaved(): Array<[string, T | null]> {
        return [...this.pending].map(([key, op]) => [key, op.type === "put" ? op.value : null]);
    }

    get pendingCount(): number {
        return this.pending.size + (this.keep && this.pending.size === 0 ? 1 : 0);
    }

    /** 這一筆還沒存進去 */
    isPending(key: string): boolean {
        return this.pending.has(key);
    }

    /** 還沒確定存好的那一份（正在寫的也算；要刪掉的是 null）；已經存好、沒動過的回 undefined */
    unsettled(key: string): T | null | undefined {
        const op = this.open.get(key);
        return op && (op.type === "put" ? op.value : null);
    }

    /** 這幾筆已經由另一筆交易直接寫好了：欠著的舊寫入不要再補，免得蓋回去 */
    superseded(keys: readonly string[]): void {
        for (const key of keys) {
            this.pending.delete(key);
            this.open.delete(key);
            this.latest.delete(key);
            store()?.removeItem(this.rescueName + key);
        }
        if (this.pending.size === 0 && !this.keep && _dirty.delete(this as unknown as DurableTable<never>)) announce();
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

    /** 只動有變的那幾筆：別的分頁同時加的、刪的不受影響 */
    change(values: T[], removed: string[]): Promise<void> {
        return this.write([
            ...values.map(value => [this.keyOf(value), { type: "put", value }] as [string, Op<T>]),
            ...removed.map(key => [key, { type: "delete" }] as [string, Op<T>]),
        ]);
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
        this.open.clear();
        this.replaced = new Set(ops.map(([key]) => key));
        for (const [key, op] of ops) { this.latest.set(key, { seq, op }); this.open.set(key, op); }
        this.inFlight += 1;
        try {
            await this.guarded(this.db.transaction("rw", this.table, async () => {
                await this.table.clear();
                await this.table.bulkPut(values);
            }), ops, true);
            this.saved(ops, true);
            for (const [key] of ops) this.onSaved?.(key);
            this.settle();
        } catch (err) {
            if (this.lastReplaceSeq === seq) {
                // 這段時間裡別的寫入可能已經成功，它們的主鍵也要留著
                this.keep = new Set([...ops.map(([key]) => key), ...this.latest.keys(), ...this.pending.keys()]);
                for (const [key, op] of ops) if (this.latest.get(key)?.seq === seq) this.pending.set(key, op);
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
            this.latest.set(key, { seq, op });
            this.open.delete(key);
            this.open.set(key, op);
            this.pending.delete(key);
            if (op.type === "put") this.keep?.add(key);
        }
        this.inFlight += 1;
        try {
            // 已經有存不進去的：新的這筆也先留一份
            if (this.pending.size > 0 || this.stalled > 0) this.rescue();
            await this.guarded(this.run(ops), ops, false);
            this.saved(ops);
            for (const [key] of ops) this.onSaved?.(key);
            this.settle();
        } catch (err) {
            if (this.lastReplaceSeq < seq) {
                for (const [key, op] of ops) if (this.latest.get(key)?.seq === seq) this.pending.set(key, op);
            }
            this.fail(err);
            throw err;
        }
    }

    /** 卡住太久就當成失敗；後來才寫成的，不能讓它蓋掉更新的那份 */
    private guarded(work: Promise<unknown>, ops: Array<[string, Op<T>]>, whole: boolean): Promise<unknown> {
        const early = setTimeout(() => this.rescue(), RESCUE_AFTER_MS);
        (early as { unref?: () => void }).unref?.();
        const stop = () => clearTimeout(early);
        work.then(stop, stop);
        return orStall(work, ops.length, ok => {
            this.stalled -= 1;
            if (ok) this.arrivedLate(new Map(ops), whole);
            this.forget();
        }).catch(err => {
            if (err instanceof StalledWriteError) this.stalled += 1;
            throw err;
        });
    }

    private arrivedLate(written: Map<string, Op<T>>, whole: boolean): void {
        this.saved([...written]);
        for (const [key, op] of written) if (this.pending.get(key) === op) { this.pending.delete(key); this.onSaved?.(key); }
        // 整批替換會先清空：後來才寫的每一筆都要再補一次，不只重複的那幾筆
        for (const [key, { op }] of this.latest) {
            const old = written.get(key);
            if (old ? old !== op : whole && op.type === "put") this.pending.set(key, op);
        }
        if (this.pending.size > 0) { _dirty.add(this as unknown as DurableTable<never>); schedule(QUICK_RETRY_MS); }
        else if (!this.keep) _dirty.delete(this as unknown as DurableTable<never>);
        if (_dirty.size === 0) { _failedRounds = 0; announceBusy(); }
        announce();
    }

    private forget(): void {
        if (this.inFlight === 0 && this.stalled === 0) this.latest.clear();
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
        this.forget();
        if (this.pending.size === 0 && !this.keep && _dirty.delete(this as unknown as DurableTable<never>)) announce();
    }

    private fail(err: unknown): void {
        // 沒有 IndexedDB 的環境（伺服器、測試）留著也沒用
        if (isIndexedDbMissing(err)) {
            this.pending.clear();
            this.open.clear();
            this.replaced = null;
            this.keep = null;
        }
        this.settle();
        this.rescue();
        if (this.pending.size === 0 && !this.keep) return;
        _dirty.add(this as unknown as DurableTable<never>);
        announce();
        listenOnce();
        const kind = classifyStorageError(err);
        _failedKind = kind;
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
            // 整批替換：清掉多的和寫進新的同一筆交易，不會只換一半
            const ops = [...this.pending];
            try {
                await this.guarded(this.db.transaction("rw", this.table, async () => {
                    const gone = ops.filter(([, op]) => op.type === "delete").map(([key]) => key);
                    const stale = [...(await this.table.toCollection().primaryKeys()).filter(key => !keep.has(key)), ...gone];
                    if (stale.length > 0) await this.table.bulkDelete(stale);
                    const puts = ops.flatMap(([, op]) => op.type === "put" ? [op.value] : []);
                    if (puts.length > 0) await this.table.bulkPut(puts);
                }), ops, false);
                if (this.keep === keep) { this.keep = null; this.settleReplaced(); }
                this.saved(ops);
                for (const [key, op] of ops) if (this.pending.get(key) === op) { this.pending.delete(key); this.onSaved?.(key); }
            } catch (err) {
                if (classifyStorageError(err) === "unavailable") {
                    _failedKind = "unavailable";
                    this.needsReopen = true;
                    reportStorageFailure(err, this.db.name);
                    return;
                }
            }
        }
        // 空間不夠一次換完：先清掉多的，再放得下多少放多少
        if (keep && this.keep === keep) {
            try {
                await this.guarded(this.db.transaction("rw", this.table, async () => {
                    const stale = (await this.table.toCollection().primaryKeys()).filter(key => !keep.has(key));
                    if (stale.length > 0) await this.table.bulkDelete(stale);
                }), [], false);
                if (this.keep === keep) { this.keep = null; this.settleReplaced(); }
            } catch (err) {
                _failedKind = classifyStorageError(err);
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
                    if (this.pending.get(key) === op) { this.pending.delete(key); this.saved([[key, op]]); }
                } else {
                    failures += 1;
                }
            }
            if (failures >= 3) return;
        }
        if (this.pending.size === 0 && !this.keep) _dirty.delete(this as unknown as DurableTable<never>);
    }
}
