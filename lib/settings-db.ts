// lib/settings-db.ts
// IndexedDB persistence for presets, world books, and regex configs.
// Same pattern as chat-db.ts: in-memory cache + async fire-and-forget writes.

import Dexie from "dexie";
import { DurableTable, readWithReopen } from "./durable-table";
import type { PresetConfig, WorldBookConfig, RegexConfig } from "./settings-types";

// ── Database Schema ──────────────────────────────

class SettingsDatabase extends Dexie {
    presets!: Dexie.Table<PresetConfig, string>;
    worldBooks!: Dexie.Table<WorldBookConfig, string>;
    regexes!: Dexie.Table<RegexConfig, string>;

    constructor() {
        super("AiPhoneSettingsDB");
        this.version(1).stores({
            presets: "id",
            worldBooks: "id",
            regexes: "id",
        });
    }
}

const settingsDb = new SettingsDatabase();

const presetWrites = new DurableTable<PresetConfig>(settingsDb, settingsDb.presets, item => item.id);
const worldBookWrites = new DurableTable<WorldBookConfig>(settingsDb, settingsDb.worldBooks, item => item.id);
const regexWrites = new DurableTable<RegexConfig>(settingsDb, settingsDb.regexes, item => item.id);

// ── localStorage keys (for migration) ──

const LS_PRESETS_KEY = "ai_phone_presets_v1";
const LS_WORLDBOOKS_KEY = "ai_phone_worldbooks_v1";
const LS_REGEXES_KEY = "ai_phone_regexes_v1";
const LS_MIGRATED_FLAG = "ai_phone_settings_idb_migrated_v1";

// ── In-memory caches ──

let _presets: PresetConfig[] | null = null;
let _worldBooks: WorldBookConfig[] | null = null;
let _regexes: RegexConfig[] | null = null;
let _hydrated = false;
let _presetsWriteQueue: Promise<void> = Promise.resolve();

function safeParse<T>(raw: string | null): T[] {
    try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}

function readAll(): Promise<{ presets: PresetConfig[]; worldBooks: WorldBookConfig[]; regexes: RegexConfig[] }> {
    return readWithReopen(settingsDb, async () => {
        const [presets, worldBooks, regexes] = await Promise.all([
            settingsDb.presets.toArray(),
            settingsDb.worldBooks.toArray(),
            settingsDb.regexes.toArray(),
        ]);
        return { presets, worldBooks, regexes };
    });
}

// ── Hydration (must be called once at startup) ──

// 讀不出來就保持「還沒讀好」並丟錯，讓入口擋下來重試。
// 以前會當成「一個都沒有」繼續：下一次存預設或世界書是整批替換，等於把原有的全部清掉。
export async function hydrateSettingsDb(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return;

    const alreadyMigrated = window.localStorage.getItem(LS_MIGRATED_FLAG);

    if (!alreadyMigrated) {
        // Guard against a lost migration flag while IndexedDB still holds data.
        // The flag lives in volatile localStorage; the data lives in durable IDB and
        // can outlive the flag (e.g. clearing the "cache" data module). Re-migrating
        // from now-empty localStorage would shadow real data with empty caches and
        // the next write would wipe IDB — so reuse IDB data when it already exists.
        const existing = await readAll();
        if (existing.presets.length + existing.worldBooks.length + existing.regexes.length > 0) {
            // 標記寫不進去（空間滿了）只是下次再檢查一遍，不能因此丟掉已經讀出來的資料
            try { window.localStorage.setItem(LS_MIGRATED_FLAG, "1"); } catch { /* 下次再標 */ }
            _presets = existing.presets;
            _worldBooks = existing.worldBooks;
            _regexes = existing.regexes;
            _hydrated = true;
            console.log(`[SettingsDB] Migration flag missing but IndexedDB has data; reusing it: ${existing.presets.length} presets, ${existing.worldBooks.length} worldBooks, ${existing.regexes.length} regexes`);
            return;
        }

        // Migrate from localStorage → IndexedDB
        try {
            const lsPresets: PresetConfig[] = safeParse(window.localStorage.getItem(LS_PRESETS_KEY));
            const lsWorldBooks: WorldBookConfig[] = safeParse(window.localStorage.getItem(LS_WORLDBOOKS_KEY));
            const lsRegexes: RegexConfig[] = safeParse(window.localStorage.getItem(LS_REGEXES_KEY));

            if (lsPresets.length > 0) await settingsDb.presets.bulkPut(lsPresets);
            if (lsWorldBooks.length > 0) await settingsDb.worldBooks.bulkPut(lsWorldBooks);
            if (lsRegexes.length > 0) await settingsDb.regexes.bulkPut(lsRegexes);

            window.localStorage.setItem(LS_MIGRATED_FLAG, "1");
            window.localStorage.removeItem(LS_PRESETS_KEY);
            window.localStorage.removeItem(LS_WORLDBOOKS_KEY);
            window.localStorage.removeItem(LS_REGEXES_KEY);

            console.log(`[SettingsDB] Migrated: ${lsPresets.length} presets, ${lsWorldBooks.length} worldBooks, ${lsRegexes.length} regexes`);

            _presets = lsPresets;
            _worldBooks = lsWorldBooks;
            _regexes = lsRegexes;
        } catch (err) {
            console.error("[SettingsDB] Migration failed, falling back to localStorage:", err);
            _presets = safeParse(window.localStorage.getItem(LS_PRESETS_KEY));
            _worldBooks = safeParse(window.localStorage.getItem(LS_WORLDBOOKS_KEY));
            _regexes = safeParse(window.localStorage.getItem(LS_REGEXES_KEY));
        }
    } else {
        // Already migrated: load from IndexedDB
        const loaded = await readAll();
        _presets = loaded.presets;
        _worldBooks = loaded.worldBooks;
        _regexes = loaded.regexes;
        console.log(`[SettingsDB] Loaded: ${loaded.presets.length} presets, ${loaded.worldBooks.length} worldBooks, ${loaded.regexes.length} regexes`);
    }
    _hydrated = true;
}

export function isSettingsHydrated(): boolean {
    return _hydrated;
}

// ── Sync reads from cache ──

export function readPresetsCache(): PresetConfig[] {
    return _presets ?? [];
}

export function readWorldBooksCache(): WorldBookConfig[] {
    return _worldBooks ?? [];
}

export function readRegexesCache(): RegexConfig[] {
    return _regexes ?? [];
}

// ── Writes: update cache + async persist ──

// clear + bulkPut are wrapped in a single transaction so a crash/close between
// them can never leave the store emptied. (Matches dbReplaceContacts in chat-db.)
function persistPresetsSnapshot(presets: PresetConfig[]): Promise<void> {
    return presetWrites.replaceAll(presets);
}

function enqueuePresetsPersist(presets: PresetConfig[], warnInQueue: boolean): Promise<void> {
    const task = _presetsWriteQueue.then(() => persistPresetsSnapshot(presets));
    _presetsWriteQueue = task.catch(err => {
        if (warnInQueue) console.warn("[SettingsDB] save presets failed:", err);
    });
    return task;
}

export function writePresetsCache(presets: PresetConfig[]): void {
    _presets = presets;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writePresetsCache before hydration; using additive write to avoid replacing existing presets.");
        presetWrites.putMany(presets).catch(err => console.warn("[SettingsDB] additive save presets failed:", err));
        return;
    }
    void enqueuePresetsPersist(presets, true);
}

export async function writePresetsCacheAsync(presets: PresetConfig[]): Promise<void> {
    _presets = presets;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writePresetsCacheAsync before hydration; using additive write to avoid replacing existing presets.");
        await presetWrites.putMany(presets);
        return;
    }
    try {
        await enqueuePresetsPersist(presets, false);
    } catch (err) {
        console.warn("[SettingsDB] save presets failed:", err);
        throw err;
    }
}

export function writeWorldBooksCache(books: WorldBookConfig[]): void {
    _worldBooks = books;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writeWorldBooksCache before hydration; using additive write to avoid replacing existing worldBooks.");
        worldBookWrites.putMany(books).catch(err => console.warn("[SettingsDB] additive save worldBooks failed:", err));
        return;
    }
    worldBookWrites.replaceAll(books).catch(err => console.warn("[SettingsDB] save worldBooks failed:", err));
}

export function writeRegexesCache(regexes: RegexConfig[]): void {
    _regexes = regexes;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[SettingsDB] writeRegexesCache before hydration; using additive write to avoid replacing existing regexes.");
        regexWrites.putMany(regexes).catch(err => console.warn("[SettingsDB] additive save regexes failed:", err));
        return;
    }
    regexWrites.replaceAll(regexes).catch(err => console.warn("[SettingsDB] save regexes failed:", err));
}
