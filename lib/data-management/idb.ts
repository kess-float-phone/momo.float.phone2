import { planVnRestore } from "../vn-restore";
import type { VnMessage, VnSession } from "../vn-types";
import type {
  ClearResult,
  DataSource,
  IndexedDbSource,
  IndexedDbSourceBackup,
  KvSource,
  KvSourceBackup,
  LocalStorageSource,
  LocalStorageSourceBackup,
  SourceBackup,
  StoreIndexBackup,
  StoreRecordBackup,
} from "./types";
import {
  deserializeStorageString,
  deserializeValue,
  estimateValueBytes,
  serializeStorageString,
  serializeValue,
  type MediaCollector,
  type MediaResolver,
} from "./serializers";
import { openExistingIndexedDb } from "../idb-open";
import { isDiaryEntriesKey, mergeImportedDiaries } from "../diary-entry-storage";
import { kvEntries, kvGet, kvRemove, kvSetAsync } from "../kv-db";
import { keepExistingMedia, keepExistingMediaInString } from "./keep-media";
import { keepsPhoneVersions, replacedInBackup, withoutReplacedTurns } from "./replaced-on-restore";
import { deletedNoteIds, importMyNotes, isMyNotesKey } from "../my-notes-storage";
import { mergeReplaced, REPLY_REPLACED_PREFIX } from "../replaced-replies";
import { REPLY_VERSIONS_PREFIX } from "../reply-versions-store";

type SourceStats = {
  records: number;
  bytes: number;
  details?: Array<{ id: string; label: string; records: number; bytes: number }>;
  /** 資料庫在、但打不開：不是真的沒有東西 */
  unreadable?: true;
};

const MEMORY_DB_NAME = "ai_phone_memory_db_v1";
const MEMORY_STORE_NAME = "memories";
const MEMORY_INDEX_SPECS: StoreIndexBackup[] = [
  { name: "by_character", keyPath: "characterId", unique: false, multiEntry: false },
  { name: "by_character_type", keyPath: ["characterId", "type"], unique: false, multiEntry: false },
  { name: "by_character_created", keyPath: ["characterId", "createdAt"], unique: false, multiEntry: false },
];

function hasIndexedDb(): boolean {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function getMissingKnownStoreIndexes(dbName: string, store: IDBObjectStore): StoreIndexBackup[] {
  if (dbName !== MEMORY_DB_NAME || store.name !== MEMORY_STORE_NAME) return [];
  return MEMORY_INDEX_SPECS.filter((index) => !store.indexNames.contains(index.name));
}

function ensureKnownStoreIndexes(dbName: string, store: IDBObjectStore): void {
  for (const index of getMissingKnownStoreIndexes(dbName, store)) {
    store.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
  }
}

/** 只跟裝置有關、還原時略過的鍵（跟 modules.ts 的 deviceKeys 一致，有測試比對） */
export const DEVICE_ONLY_KV_KEYS: ReadonlySet<string> = new Set(["float_memory_summary_backoff_v1", "float_memory_core_backoff_v1"]);

function matchesKey(key: string, source: { keys?: string[]; prefixes?: string[]; includeAll?: boolean; excludeKeys?: string[]; excludePrefixes?: string[] }): boolean {
  if (source.excludeKeys?.includes(key)) return false;
  if (source.excludePrefixes?.some((prefix) => key.startsWith(prefix))) return false;
  if (source.includeAll) return true;
  if (source.keys?.includes(key)) return true;
  return source.prefixes?.some((prefix) => key.startsWith(prefix)) ?? false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getArrayMergeKey(value: unknown): string | null {
  if (!isRecord(value)) return null;
  for (const field of ["id", "key", "characterId", "bookId"]) {
    const raw = value[field];
    if (typeof raw === "string" && raw.trim()) return `${field}:${raw}`;
    if (typeof raw === "number" && Number.isFinite(raw)) return `${field}:${raw}`;
  }
  return null;
}

function tryMergeJsonArrayByKey(existingRaw: string, incomingRaw: string): string | null {
  let existing: unknown;
  let incoming: unknown;
  try {
    existing = JSON.parse(existingRaw);
    incoming = JSON.parse(incomingRaw);
  } catch {
    return null;
  }

  if (!Array.isArray(existing) || !Array.isArray(incoming)) return null;
  if (incoming.length === 0) return null;

  const merged = [...existing];
  const indexByKey = new Map<string, number>();
  for (let index = 0; index < merged.length; index += 1) {
    const key = getArrayMergeKey(merged[index]);
    if (key) indexByKey.set(key, index);
  }

  let changed = false;
  for (const item of incoming) {
    // 壞掉的一格（null）跳過，不連累其他列；有內容但認不出是哪一筆的，整份不合
    if (item === null) continue;
    const key = getArrayMergeKey(item);
    if (!key) return null;
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, merged.length);
      merged.push(item);
      changed = true;
      continue;
    }
    const before = JSON.stringify(merged[existingIndex]);
    const after = JSON.stringify(item);
    if (before !== after) {
      merged[existingIndex] = item;
      changed = true;
    }
  }

  return changed ? JSON.stringify(merged) : null;
}

function isEffectivelyEmptyJson(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (isRecord(value)) return Object.values(value).every(isEffectivelyEmptyJson);
  return false;
}

function tryReplaceEmptyJsonValue(existingRaw: string, incomingRaw: string): string | null {
  let existing: unknown;
  let incoming: unknown;
  try {
    existing = JSON.parse(existingRaw);
    incoming = JSON.parse(incomingRaw);
  } catch {
    return null;
  }
  if (!isEffectivelyEmptyJson(existing) || isEffectivelyEmptyJson(incoming)) return null;
  return incomingRaw;
}

const OFFLINE_TURNS_PREFIX = "ai_phone_chat_offline_turns:";
const BINDINGS_KEY = "ai_phone_bindings_v1";
/** 內建預設的編號都是 builtin 開頭（見 builtin-preset.ts；那個檔會帶進整套提示詞，這裡不引入，有測試比對） */
export const isBuiltInPresetId = (id: string): boolean => id.startsWith("builtin");

/**
 * 綁定是一整個物件，合併匯入原本遇到就整份跳過。新手機第一次開啟會先寫一份空的綁定，
 * 於是角色用哪個 API、預設、世界書全部接不回來。這台還沒綁 API 也沒有角色綁定時，整份用備份的；
 * 已經在用的手機只補上還沒綁過的角色，其他不動。
 */
export function tryMergeBindings(existingRaw: string, incomingRaw: string): string | null {
  let existing: unknown;
  let incoming: unknown;
  try {
    existing = JSON.parse(existingRaw);
    incoming = JSON.parse(incomingRaw);
  } catch {
    return null;
  }
  if (!isRecord(existing) || !isRecord(incoming)) return null;
  const current = Array.isArray(existing.characterBindings) ? existing.characterBindings : [];
  const backup = Array.isArray(incoming.characterBindings) ? incoming.characterBindings : [];
  const chosen = isRecord(existing.globalDefaults) ? existing.globalDefaults : {};
  const known = new Set(current.map(getArrayMergeKey));
  const missing = backup.filter((item) => {
    const key = getArrayMergeKey(item);
    if (key === null || known.has(key)) return false;
    known.add(key);
    return true;
  });
  if (current.length === 0 && !chosen.apiConfigId) {
    // 開啟時自動補的（內建預設、第一個身份）用備份的；她自己選過的預設、各 App 的設定留著
    const keepPreset = typeof chosen.presetId === "string" && chosen.presetId && !isBuiltInPresetId(chosen.presetId);
    const ownApps = isRecord(existing.appDefaults) ? Object.fromEntries(Object.entries(existing.appDefaults).filter(([, slot]) => !isEffectivelyEmptyJson(slot))) : {};
    if (!keepPreset && Object.keys(ownApps).length === 0) return incomingRaw === existingRaw ? null : incomingRaw;
    const merged = JSON.stringify({
      ...incoming, characterBindings: missing,
      globalDefaults: { ...(isRecord(incoming.globalDefaults) ? incoming.globalDefaults : {}), ...(keepPreset ? { presetId: chosen.presetId } : {}) },
      appDefaults: { ...(isRecord(incoming.appDefaults) ? incoming.appDefaults : {}), ...ownApps },
    });
    return merged === existingRaw ? null : merged;
  }
  return missing.length > 0 ? JSON.stringify({ ...existing, characterBindings: [...current, ...missing] }) : null;
}

/** 雲端恢復：清單裡同一筆以備份為準，手機上多出來的留著。不是清單的就整份用備份的 */
export function keepLocalExtras(key: string, existingRaw: string, incomingRaw: string): string {
  let existing: unknown;
  let incoming: unknown;
  try {
    existing = JSON.parse(existingRaw);
    incoming = JSON.parse(incomingRaw);
  } catch {
    return incomingRaw;
  }
  const extras = (mine: unknown[], theirs: unknown[]): unknown[] | null => {
    // 壞掉的一格（null）不連累其他列；兩邊都要是有編號的清單才合
    const isKeyed = (list: unknown[]) => { const rows = list.filter((item) => item !== null); return rows.length === 0 || rows.some((item) => getArrayMergeKey(item) !== null); };
    if (!isKeyed(mine) || !isKeyed(theirs)) return null;
    const known = new Set(theirs.map((item) => getArrayMergeKey(item) ?? JSON.stringify(item)));
    // 手機上認不出編號的那幾列也留著，備份裡一模一樣的除外
    const rest = mine.filter((item) => item !== null && !known.has(getArrayMergeKey(item) ?? JSON.stringify(item)));
    return rest.length > 0 ? [...theirs, ...rest] : null;
  };
  if (Array.isArray(existing) && Array.isArray(incoming)) {
    const merged = extras(existing, incoming);
    return merged ? JSON.stringify(merged) : incomingRaw;
  }
  if (key === BINDINGS_KEY && isRecord(existing) && isRecord(incoming) && Array.isArray(existing.characterBindings)) {
    const merged = extras(existing.characterBindings, Array.isArray(incoming.characterBindings) ? incoming.characterBindings : []);
    return merged ? JSON.stringify({ ...incoming, characterBindings: merged }) : incomingRaw;
  }
  return incomingRaw;
}

// Delete a whole IndexedDB database (used to clean up orphaned legacy DBs).
// Resolves regardless of outcome; never throws.
export function deleteDatabase(dbName: string): Promise<void> {
  return new Promise((resolve) => {
    if (!hasIndexedDb()) return resolve();
    const request = indexedDB.deleteDatabase(dbName);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

async function openDb(
  dbName: string,
  version?: number,
  upgrade?: (db: IDBDatabase, tx: IDBTransaction | null) => void,
  opts: { blockedGraceMs?: number; deadlineMs?: number } = {},
): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return null;
  return new Promise((resolve) => {
    const request = version ? indexedDB.open(dbName, version) : indexedDB.open(dbName);
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | undefined;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const settle = (db: IDBDatabase | null) => {
      if (settled) {
        // 超時放棄之後連線才姍姍來遲：沒人用了，關掉防洩漏。
        db?.close();
        return;
      }
      settled = true;
      if (blockedTimer) clearTimeout(blockedTimer);
      if (deadlineTimer) clearTimeout(deadlineTimer);
      resolve(db);
    };
    // 排在一個被 blocked 的升級請求後面的 open 不會收到任何事件，只會無限掛起，
    // 需要總體超時兜底（IDBOpenDBRequest 無法取消，遲到的連線由 settle 關閉）。
    if (opts.deadlineMs && opts.deadlineMs > 0) {
      deadlineTimer = setTimeout(() => settle(null), opts.deadlineMs);
    }
    request.onupgradeneeded = () => upgrade?.(request.result, request.transaction);
    request.onsuccess = () => settle(request.result);
    request.onerror = () => settle(null);
    // blocked ≠ 失敗：持有舊連線的頁面隨時可能鬆手（Dexie 等庫收到 versionchange
    // 會自動關閉），之後 success 照常觸發。立刻放棄會讓「應用自己開著庫」這種
    // 最常見的場景整庫匯入失敗（恢復內容不全），所以給一個寬限視窗，等不到再放棄。
    request.onblocked = () => {
      const grace = opts.blockedGraceMs ?? 0;
      if (grace <= 0) return settle(null);
      if (!blockedTimer) blockedTimer = setTimeout(() => settle(null), grace);
    };
  });
}

function runRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function formatImportError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (error && typeof error === "object") {
    const maybe = error as { name?: unknown; message?: unknown };
    const name = typeof maybe.name === "string" ? maybe.name : "Error";
    const message = typeof maybe.message === "string" ? maybe.message : "";
    return message ? `${name}: ${message}` : name;
  }
  return String(error);
}

function getStoreNames(db: IDBDatabase, source: IndexedDbSource): string[] {
  const all = Array.from(db.objectStoreNames);
  return source.stores?.filter((store) => all.includes(store)) ?? all;
}

function recordTimeMs(value: Record<string, unknown>): number | null {
  const raw = value.createdAt;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

type ImageRangeResult = { skip: boolean; value: unknown };

/**
 * Build a backup-only copy with old dynamic images removed.
 * Text, messages, posts and comments remain intact; the live IndexedDB record is never mutated.
 * Avatars and desktop/theme assets live in other sources and deliberately bypass this filter.
 */
function filterOldDynamicImages(
  dbName: string,
  storeName: string,
  value: unknown,
  imageCutoffMs?: number,
): ImageRangeResult {
  if (!imageCutoffMs || !isRecord(value)) return { skip: false, value };
  const createdAt = recordTimeMs(value);
  if (createdAt === null || createdAt >= imageCutoffMs) return { skip: false, value };

  if (dbName === "AiPhoneMediaCacheDB" && storeName === "entries") {
    return value.mediaCategory === "image"
      ? { skip: true, value }
      : { skip: false, value };
  }

  if (dbName === "AiPhoneMomentsDB" && storeName === "posts" && typeof value.photoUrl === "string") {
    const next = { ...value };
    delete next.photoUrl;
    return { skip: false, value: next };
  }

  if (dbName === "AiPhoneChatDB" && storeName === "messages") {
    const mediaType = value.mediaType;
    const mediaData = isRecord(value.mediaData) ? value.mediaData : null;
    const isImageMessage = mediaType === "image"
      || (mediaType === "media_file" && mediaData?.fileType === "image")
      || (typeof value.mediaUrl === "string" && value.mediaUrl.startsWith("data:image/"));
    const isImageShare = mediaType === "xiaohongshu_note_share"
      && typeof mediaData?.xiaohongshuImageAssetId === "string";
    if (!isImageMessage && !isImageShare) return { skip: false, value };

    const next = { ...value };
    const nextMediaData = mediaData ? { ...mediaData } : null;
    if (isImageMessage) {
      delete next.mediaUrl;
      if (nextMediaData) delete nextMediaData.imageGenerationMediaRef;
    }
    if (isImageShare && nextMediaData) delete nextMediaData.xiaohongshuImageAssetId;
    if (nextMediaData) next.mediaData = nextMediaData;
    return { skip: false, value: next };
  }

  return { skip: false, value };
}

async function openForRead(dbName: string): Promise<{ db: IDBDatabase | null; missing: boolean }> {
  return hasIndexedDb() ? openExistingIndexedDb(dbName) : { db: null, missing: false };
}

async function exportIndexedDbSource(
  source: IndexedDbSource,
  collector?: MediaCollector,
  excludeMedia = false,
  imageCutoffMs?: number,
): Promise<IndexedDbSourceBackup> {
  const { db, missing } = await openForRead(source.dbName);
  // 這個 App 還沒用過，庫不存在：照實當作沒有資料，不順手建一個空殼
  if (missing) return { type: "indexeddb", dbName: source.dbName, stores: [] };
  if (!db) {
    // 打不開 ≠ 沒資料：走到這裡說明是真報錯（被瀏覽器清除中/損壞/被佔用）。必須帶出錯誤，
    // 否則會打出一個"看起來成功、實際缺整庫"的備份（使用者實報踩坑）。
    return { type: "indexeddb", dbName: source.dbName, stores: [], error: `無法開啟資料庫 ${source.dbName}（可能已被瀏覽器清除或損壞）` };
  }

  try {
    const storeNames = getStoreNames(db, source);
    const stores: IndexedDbSourceBackup["stores"] = [];

    for (const storeName of storeNames) {
      const transaction = db.transaction(storeName, "readonly");
      const store = transaction.objectStore(storeName);
      // Capture index definitions synchronously — store.index() throws once the
      // transaction has finished (it auto-commits after the cursor drains).
      const indexes = Array.from(store.indexNames).map((indexName) => {
        const index = store.index(indexName);
        return {
          name: index.name,
          keyPath: index.keyPath as string | string[],
          unique: index.unique,
          multiEntry: index.multiEntry,
        };
      });
      const records: StoreRecordBackup[] = [];
      const rawRecords: StoreRecordBackup[] = [];
      const request = store.openCursor();

      await new Promise<void>((resolve, reject) => {
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            resolve();
            return;
          }
          rawRecords.push({ key: cursor.primaryKey, value: cursor.value });
          cursor.continue();
        };
        request.onerror = () => reject(request.error);
      });

      // 逐條序列化，並立刻鬆開原始記錄的引用。游標必須先排空（IDB 事務裡不能 await），
      // 但排空之後沒理由讓原始值和序列化結果兩份同時活著——大庫匯出時這份多餘的複製
      // 就是壓垮移動端的最後一根稻草。原地置空，順序不變，邊走邊還記憶體。
      for (let index = 0; index < rawRecords.length; index += 1) {
        const record = rawRecords[index];
        rawRecords[index] = undefined as unknown as StoreRecordBackup;
        const filtered = filterOldDynamicImages(source.dbName, storeName, record.value, imageCutoffMs);
        if (filtered.skip) continue;
        records.push({
          key: await serializeValue(record.key),
          value: await serializeValue(filtered.value, collector, { excludeMedia }),
        });
      }

      stores.push({
        name: store.name,
        keyPath: store.keyPath as string | string[] | null,
        autoIncrement: store.autoIncrement,
        indexes,
        records,
      });
    }

    return { type: "indexeddb", dbName: source.dbName, stores };
  } finally {
    db.close();
  }
}

async function readKvRecords(source: KvSource): Promise<{ key: string; value: string }[]> {
  // 讀不到真實儲存時必須失敗，絕不靜默退回記憶體快取：KV 水合失敗時快取可能是
  // 空的/不完整的，退回快取會生成一份「匯出成功」但缺資料的備份——使用者換裝置
  // 匯入後才發現歷史沒了。寧可備份報錯，也不產出表面正常的殘缺 ZIP。
  const byKey = new Map<string, { key: string; value: string }>();
  const { db, missing } = await openForRead("AiPhoneKvDB");
  if (!db && !missing) {
    throw new Error("本機資料庫（AiPhoneKvDB）打不開，為避免生成不完整的備份已中止。請重啟瀏覽器後重試。");
  }
  try {
    // 庫剛建、還沒有 entries 表 = 這臺裝置確實沒寫過 KV 資料，不算讀取失敗
    if (db && Array.from(db.objectStoreNames).includes("entries")) {
      const transaction = db.transaction("entries", "readonly");
      const request = transaction.objectStore("entries").openCursor();
      await new Promise<void>((resolve, reject) => {
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return resolve();
          const record = cursor.value as { key: string; value: string };
          if (matchesKey(record.key, source)) byKey.set(record.key, record);
          cursor.continue();
        };
        request.onerror = () => reject(request.error);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    }
  } catch (error) {
    throw new Error(`本機資料讀取失敗，為避免生成不完整的備份已中止（${error instanceof Error ? error.message : String(error)}）。請重試。`);
  } finally {
    db?.close();
  }

  // 記憶體快取仍然要並進來：kvSet 是先寫快取再非同步落盤，快取可能比 IndexedDB 新。
  // 手記那幾格只用交易寫、寫好才進快取，快取只會比較舊（別的分頁改過、刪過）：只認資料庫
  for (const record of kvEntries()) {
    if (matchesKey(record.key, source) && !isMyNotesKey(record.key)) byKey.set(record.key, record);
  }
  return Array.from(byKey.values()).sort((a, b) => a.key.localeCompare(b.key));
}

async function exportKvSource(source: KvSource, collector?: MediaCollector): Promise<KvSourceBackup> {
  const records = await readKvRecords(source);
  if (!collector) return { type: "kv", records };
  for (let index = 0; index < records.length; index += 1) {
    records[index] = { ...records[index], value: await serializeStorageString(records[index].value, collector) };
  }
  return { type: "kv", records };
}

async function exportLocalStorageSource(source: LocalStorageSource, collector?: MediaCollector): Promise<LocalStorageSourceBackup> {
  if (typeof window === "undefined") return { type: "localStorage", records: [] };
  const records: { key: string; value: string }[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key || !matchesKey(key, source)) continue;
    const value = window.localStorage.getItem(key);
    if (value !== null) records.push({ key, value: await serializeStorageString(value, collector) });
  }
  return { type: "localStorage", records };
}

export async function exportSource(
  source: DataSource,
  collector?: MediaCollector,
  excludeMedia = false,
  imageCutoffMs?: number,
): Promise<SourceBackup> {
  if (source.type === "indexeddb") return exportIndexedDbSource(source, collector, excludeMedia, imageCutoffMs);
  if (source.type === "kv") return exportKvSource(source, collector);
  return exportLocalStorageSource(source, collector);
}

export async function inspectSource(source: DataSource): Promise<SourceStats> {
  if (source.type === "indexeddb") {
    const { db, missing } = await openForRead(source.dbName);
    if (!db) return { records: 0, bytes: 0, details: [], ...(missing || !hasIndexedDb() ? {} : { unreadable: true as const }) };

    try {
      const storeNames = getStoreNames(db, source);
      const details: SourceStats["details"] = [];
      let records = 0;
      let bytes = 0;

      for (const storeName of storeNames) {
        const transaction = db.transaction(storeName, "readonly");
        const store = transaction.objectStore(storeName);
        const request = store.openCursor();
        let storeRecords = 0;
        let storeBytes = 0;

        await new Promise<void>((resolve, reject) => {
          request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
              resolve();
              return;
            }
            storeRecords += 1;
            storeBytes += estimateValueBytes(cursor.primaryKey) + estimateValueBytes(cursor.value);
            cursor.continue();
          };
          request.onerror = () => reject(request.error);
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });

        records += storeRecords;
        bytes += storeBytes;
        details?.push({
          id: `${source.dbName}/${storeName}`,
          label: `${source.label ?? source.dbName} / ${storeName}`,
          records: storeRecords,
          bytes: storeBytes,
        });
      }

      return { records, bytes, details };
    } finally {
      db.close();
    }
  }

  const payload = await exportSource(source) as KvSourceBackup | LocalStorageSourceBackup;
  let bytes = 0;
  for (const record of payload.records) {
    bytes += new Blob([record.key, record.value]).size;
  }
  return {
    records: payload.records.length,
    bytes,
    details: [{
      id: source.type === "kv" ? `kv/${source.label ?? "selected"}` : `localStorage/${source.label ?? "selected"}`,
      label: source.label ?? (source.type === "kv" ? "鍵值資料" : "localStorage"),
      records: payload.records.length,
      bytes,
    }],
  };
}

type StoreSpec = {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes?: StoreIndexBackup[];
};

// Recreate the indexes the backup declared (e.g. Dexie's bookId / compound indexes)
// on a store. Without them, indexed queries throw SchemaError after restoring into
// a browser where the owning app never created the schema itself.
function applySpecIndexes(store: IDBObjectStore, spec: StoreSpec): void {
  for (const idx of spec.indexes ?? []) {
    if (store.indexNames.contains(idx.name)) continue;
    try {
      store.createIndex(idx.name, idx.keyPath, { unique: idx.unique, multiEntry: idx.multiEntry });
    } catch {
      // An incompatible existing schema shouldn't abort the record restore.
    }
  }
}

// Create every needed object store for a DB in a SINGLE version bump. Bumping the
// version once per store (the old behaviour) pushed a freshly-restored DB far above
// the version the app opens it at (e.g. reading-db's 5 stores → v6 vs the app's v3),
// which then failed with "lower version than existing". One bump caps the gap at +1
// so the app's own open just upgrades over it.
async function ensureStores(dbName: string, specs: StoreSpec[]): Promise<IDBDatabase | null> {
  const opened = await openForRead(dbName);
  // 庫還不存在：直接在第 1 版建好倉庫，App 之後照自己的版本升級，不會撞到更高的版本
  if (opened.missing) {
    return openDb(dbName, 1, (newDb) => {
      for (const spec of specs) {
        const store = spec.keyPath === null
          ? newDb.createObjectStore(spec.name, { autoIncrement: spec.autoIncrement })
          : newDb.createObjectStore(spec.name, { keyPath: spec.keyPath, autoIncrement: spec.autoIncrement });
        applySpecIndexes(store, spec);
        ensureKnownStoreIndexes(dbName, store);
      }
    }, { blockedGraceMs: 15_000 });
  }
  let db = opened.db;
  if (!db) return null;
  const existing = new Set(Array.from(db.objectStoreNames));
  const missing = specs.filter((s) => !existing.has(s.name));
  // Only repair the memory store when its indexes are actually missing.
  // Always bumping the DB version can be blocked by a live memory-page
  // connection, which makes restore skip the real memory records.
  let knownIndexRepairNeeded = false;
  if (dbName === MEMORY_DB_NAME && existing.has(MEMORY_STORE_NAME)) {
    try {
      const tx = db.transaction(MEMORY_STORE_NAME, "readonly");
      knownIndexRepairNeeded = getMissingKnownStoreIndexes(dbName, tx.objectStore(MEMORY_STORE_NAME)).length > 0;
    } catch {
      knownIndexRepairNeeded = true;
    }
  }

  // Existing stores that lack indexes the backup declares need an upgrade pass too
  // (repairs DBs left index-less by restores made before indexes were backed up).
  let indexRepairNeeded = false;
  const presentWithIndexes = specs.filter((s) => existing.has(s.name) && (s.indexes?.length ?? 0) > 0);
  if (presentWithIndexes.length > 0) {
    try {
      const tx = db.transaction(presentWithIndexes.map((s) => s.name), "readonly");
      indexRepairNeeded = presentWithIndexes.some((s) =>
        s.indexes!.some((idx) => !tx.objectStore(s.name).indexNames.contains(idx.name)));
    } catch {
      indexRepairNeeded = false;
    }
  }

  if (missing.length === 0 && !knownIndexRepairNeeded && !indexRepairNeeded) return db;

  const nextVersion = db.version + 1;
  db.close();
  db = await openDb(dbName, nextVersion, (upgradeDb, upgradeTx) => {
    for (const spec of specs) {
      let store: IDBObjectStore;
      if (!upgradeDb.objectStoreNames.contains(spec.name)) {
        store = spec.keyPath === null
          ? upgradeDb.createObjectStore(spec.name, { autoIncrement: spec.autoIncrement })
          : upgradeDb.createObjectStore(spec.name, { keyPath: spec.keyPath, autoIncrement: spec.autoIncrement });
      } else {
        if (!upgradeTx) continue;
        store = upgradeTx.objectStore(spec.name);
      }
      applySpecIndexes(store, spec);
      ensureKnownStoreIndexes(dbName, store);
    }
  }, { blockedGraceMs: 15_000 });
  // 升級被佔用/失敗時退回無版本開啟：能寫進已存在的 store 就寫，缺失的 store
  // 由匯入側逐個上報。整庫直接放棄（舊行為）= 使用者看到「恢復完成」但整塊資料沒了。
  // 這個回退 open 會排在仍然 blocked 的升級請求後面，必須帶總體超時。
  if (!db) db = await openDb(dbName, undefined, undefined, { deadlineMs: 3_000 });
  return db;
}

const myNoteIdOf = (value: unknown): string | undefined => {
  const id = isRecord(value) && isRecord(value.metadata) ? value.metadata.myNoteId : undefined;
  return typeof id === "string" ? id : undefined;
};

type IndexedDbStores = Extract<SourceBackup, { type: "indexeddb" }>["stores"];

/** 漫卷：先把存檔照章合好存進去，再回傳剩下要照一般做法放的（訊息已換到對的章） */
async function mergeVnStores(
  db: IDBDatabase, stores: IndexedDbStores, overwrite: boolean,
  result: { skipped: number; overwritten: number }, tick: () => void,
): Promise<IndexedDbStores> {
  const sessions = stores.find((store) => store.name === "sessions"), messages = stores.find((store) => store.name === "messages");
  if (!sessions?.records.length || !db.objectStoreNames.contains("sessions") || !db.objectStoreNames.contains("messages")) return stores;
  const local = (await runRequest(db.transaction("sessions", "readonly").objectStore("sessions").getAll()) as VnSession[]).filter((item) => item?.id && Array.isArray(item.chapters));
  if (!local.length) return stores;
  const incoming = (await Promise.all(sessions.records.map((record) => deserializeValue(record.value))) as VnSession[]).filter((item) => item?.id && Array.isArray(item.chapters));
  const rows = (messages?.records ?? []).map((record) => record.value as VnMessage).filter((item) => item?.id);
  // 只記編號和在哪一章，不把語音留在記憶體裡
  let stored: Promise<Pick<VnMessage, "id" | "sessionId" | "chapterIndex">[]> | null = null;
  const storedIn = async (sessionId: string) => {
    stored ??= (runRequest(db.transaction("messages", "readonly").objectStore("messages").getAll()) as Promise<VnMessage[]>)
      .then((all) => all.map((item) => ({ id: item.id, sessionId: item.sessionId, chapterIndex: item.chapterIndex })));
    return (await stored).filter((item) => item.sessionId === sessionId);
  };
  const plan = await planVnRestore(local, storedIn, incoming, rows, overwrite);
  // 先存章再放訊息：放到一半斷了，再還原一次認得出是同一章
  if (plan.sessions.length) {
    const transaction = db.transaction("sessions", "readwrite");
    const done = transactionDone(transaction);
    for (const session of plan.sessions) transaction.objectStore("sessions").put(session);
    await done;
  }
  const idOf = (value: unknown) => (value as VnSession | null)?.id ?? "";
  for (const record of sessions.records) {
    if (!plan.handled.has(idOf(record.value))) continue;
    if (plan.sessions.length) result.overwritten += 1;
    else result.skipped += 1;
    tick();
  }
  return stores.map((store) => store === sessions ? { ...store, records: store.records.filter((record) => !plan.handled.has(idOf(record.value))) }
    : store === messages ? { ...store, records: store.records.map((record) => (record.value as VnMessage | null)?.id ? { ...record, value: plan.place(record.value as VnMessage) } : record) }
    : store);
}

export async function importSource(
  payload: SourceBackup,
  overwrite = false,
  resolver?: MediaResolver,
  onProgress?: (done: number, total: number) => void,
  /** 備份不含（或只含部分）圖片時設為 true：手機上原有的圖片、音檔不會被空白蓋掉 */
  keepMedia = false,
  /** 雲端恢復用：整份存成一個清單的，手機上多出來的那幾筆留著 */
  keepExtras = false,
): Promise<{ added: number; skipped: number; overwritten: number; errors: string[] }> {
  const result = { added: 0, skipped: 0, overwritten: 0, errors: [] as string[] };
  /** 這一筆有圖片在備份裡找不到：照「備份不含圖片」的做法，手機上原有的圖片留著 */
  let lostMedia = false;
  const trackedResolver: MediaResolver | undefined = resolver && (async (ref) => {
    const media = await resolver(ref);
    if (!media) lostMedia = true;
    return media;
  });
  const totalRecords = payload.type === "indexeddb"
    ? payload.stores.reduce((sum, store) => sum + store.records.length, 0)
    : payload.records.length;
  let doneRecords = 0;
  const tick = () => {
    doneRecords += 1;
    onProgress?.(doneRecords, totalRecords);
  };

  if (payload.type === "localStorage") {
    for (const record of payload.records) {
      // 單條失敗（配額滿、單條資料損壞）只損失這一條，剩下的照常匯入。
      try {
        const current = window.localStorage.getItem(record.key);
        const exists = current !== null;
        if (exists && !overwrite) {
          result.skipped += 1;
          continue;
        }
        lostMedia = false;
        const restored = await deserializeStorageString(record.value, trackedResolver);
        const value = keepMedia || lostMedia ? keepExistingMediaInString(restored, current) : restored;
        window.localStorage.setItem(record.key, value);
        if (exists) result.overwritten += 1;
        else result.added += 1;
      } catch (error) {
        result.errors.push(`localStorage.${record.key}: ${formatImportError(error)}`);
      } finally {
        tick();
      }
    }
    return result;
  }

  if (payload.type === "kv") {
    for (const record of payload.records) {
      // 舊備份帶著的裝置狀態（例如記憶整理的失敗次數）：這台手機用自己的
      if (DEVICE_ONLY_KV_KEYS.has(record.key)) { result.skipped += 1; tick(); continue; }
      // 逐條兜底：以前整個迴圈包在一個 try 裡，第一條出錯後剩餘記錄全部
      // 靜默丟棄——正是「恢復內容不全」的來源之一。
      try {
        lostMedia = false;
        const restored = await deserializeStorageString(record.value, trackedResolver);
        // 她自己寫的手記和偷看紀錄：照新舊合，哪一種匯入都不整包蓋；偷看設定照這次選的匯入方式。都不看快取
        if (isMyNotesKey(record.key)) { result[await importMyNotes(record.key, restored, overwrite)] += 1; continue; }
        // 等圖片的時候手機上可能又存了新的，讀完才拿現在的來合
        const existing = kvGet(record.key);
        // 日記分成好幾段存，舊備份還放在兩個分類：照每一篇的 id 合，不是整段蓋掉
        if (isDiaryEntriesKey(record.key)) {
          const merged = await mergeImportedDiaries(restored, overwrite);
          if (merged) {
            if (existing === null && merged.added > 0) result.added += 1;
            else if (merged.added + merged.replaced > 0) result.overwritten += 1;
            else result.skipped += 1;
            continue;
          }
        }
        let incoming = keepMedia || lostMedia ? keepExistingMediaInString(restored, existing) : restored;
        const exists = existing !== null;
        if (!exists) {
          await kvSetAsync(record.key, incoming);
          result.added += 1;
          continue;
        }
        // 重新生成換掉過哪幾則：手機上的一定留著，備份的只補手機不知道的
        if (record.key.startsWith(REPLY_REPLACED_PREFIX)) {
          const both = mergeReplaced(existing, incoming);
          if (both === existing) result.skipped += 1;
          else { await kvSetAsync(record.key, both); result.overwritten += 1; }
          continue;
        }
        if (overwrite && record.key.startsWith(REPLY_VERSIONS_PREFIX)
          && await keepsPhoneVersions(async () => (await openForRead("AiPhoneChatDB")).db, record.key.slice(REPLY_VERSIONS_PREFIX.length), incoming)) {
          result.skipped += 1;
          continue;
        }
        // 線下重試換掉的那段不加回來；整份換成備份的（一般覆蓋）本來就不會並排
        if ((!overwrite || keepExtras) && record.key.startsWith(OFFLINE_TURNS_PREFIX)) incoming = withoutReplacedTurns(record.key.slice(OFFLINE_TURNS_PREFIX.length), existing, incoming);
        if (overwrite) {
          await kvSetAsync(record.key, keepExtras ? keepLocalExtras(record.key, existing, incoming) : incoming);
          result.overwritten += 1;
          continue;
        }
        const merged = tryMergeJsonArrayByKey(existing, incoming)
          ?? tryReplaceEmptyJsonValue(existing, incoming)
          ?? (record.key === BINDINGS_KEY ? tryMergeBindings(existing, incoming) : null);
        if (!merged) {
          result.skipped += 1;
          continue;
        }
        await kvSetAsync(record.key, merged);
        result.overwritten += 1;
      } catch (error) {
        result.errors.push(`kv.${record.key}: ${formatImportError(error)}`);
      } finally {
        tick();
      }
    }
    return result;
  }

  // 備份當時這個庫還沒有任何倉庫：沒東西要還原，也不必建庫
  if (payload.stores.length === 0) return result;

  // Create every store the payload needs in ONE version bump, then write each.
  const db = await ensureStores(
    payload.dbName,
    payload.stores.map((s) => ({ name: s.name, keyPath: s.keyPath, autoIncrement: s.autoIncrement, indexes: s.indexes })),
  );
  if (!db) {
    result.errors.push(`無法開啟 ${payload.dbName}`);
    return result;
  }
  try {
    const stores = payload.dbName === "AiPhoneVnDB" ? await mergeVnStores(db, payload.stores, overwrite, result, tick) : payload.stores;
    for (const storePayload of stores) {
      if (!db.objectStoreNames.contains(storePayload.name)) {
        // 升級被其它連線擋住又等不到 → 該 store 建不出來。一次性上報清楚，
        // 而不是對每條記錄拋一個 NotFoundError。
        result.errors.push(`${payload.dbName}.${storePayload.name}: 資料庫被其它頁面佔用，無法建立該物件倉庫，已跳過 ${storePayload.records.length} 條（請關閉其它標籤頁後重試）`);
        doneRecords += storePayload.records.length;
        onProgress?.(doneRecords, totalRecords);
        continue;
      }
      // 手記已經刪掉：看過它的那幾位的記憶不帶回來
      const deletedNotes = payload.dbName === MEMORY_DB_NAME && storePayload.name === MEMORY_STORE_NAME && storePayload.records.some(record => myNoteIdOf(record.value)) ? await deletedNoteIds() : null;
      const replaced = payload.dbName === "AiPhoneChatDB" && storePayload.name === "messages" ? await replacedInBackup(db, storePayload.records) : null;
      for (let recordIndex = 0; recordIndex < storePayload.records.length; recordIndex += 1) {
        // 手機上已經重新生成、換成新的那版：舊的不加回來
        if (replaced?.size && replaced.has((storePayload.records[recordIndex].value as { id?: string } | null)?.id ?? "")) { result.skipped += 1; tick(); continue; }
        if (deletedNotes?.has(myNoteIdOf(storePayload.records[recordIndex].value) ?? "")) { result.skipped += 1; tick(); continue; }
        let done: Promise<void> | null = null;
        try {
          const record = storePayload.records[recordIndex];
          const key = await deserializeValue(record.key);
          lostMedia = false;
          const value = await deserializeValue(record.value, trackedResolver);
          const hasKey = key !== undefined && key !== null;
          const transaction = db.transaction(storePayload.name, "readwrite");
          done = transactionDone(transaction);
          const store = transaction.objectStore(storePayload.name);
          const existing = hasKey ? await runRequest(store.get(key as IDBValidKey)) : undefined;
          if (existing !== undefined && !overwrite) {
            await done;
            result.skipped += 1;
            continue;
          }
          const next = (keepMedia || lostMedia) && existing !== undefined ? keepExistingMedia(value, existing) : value;
          if (store.keyPath === null && hasKey) {
            await runRequest(store.put(next, key as IDBValidKey));
          } else {
            await runRequest(store.put(next));
          }
          await done;
          if (existing !== undefined) result.overwritten += 1;
          else result.added += 1;
        } catch (error) {
          await done?.catch(() => undefined);
          result.errors.push(`${payload.dbName}.${storePayload.name}#${recordIndex + 1}: ${formatImportError(error)}`);
        } finally {
          tick();
        }
      }
    }
  } finally {
    db.close();
  }

  return result;
}

export async function clearSource(source: DataSource): Promise<ClearResult> {
  const result: ClearResult = { removed: 0, errors: [] };

  if (source.type === "localStorage") {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key && matchesKey(key, source)) keys.push(key);
    }
    for (const key of keys) {
      window.localStorage.removeItem(key);
      result.removed += 1;
    }
    return result;
  }

  if (source.type === "kv") {
    const records = await readKvRecords(source.deviceKeys ? { ...source, keys: [...(source.keys ?? []), ...source.deviceKeys] } : source);
    const { db, missing } = await openForRead("AiPhoneKvDB");
    if (!db && !missing) result.errors.push("設定資料庫打不開，沒有清");
    if (!db || !Array.from(db.objectStoreNames).includes("entries")) return result;
    const removedKeys: string[] = [];
    try {
      const transaction = db.transaction("entries", "readwrite");
      const store = transaction.objectStore("entries");
      for (const record of records) {
        store.delete(record.key);
        removedKeys.push(record.key);
      }
      await transactionDone(transaction);
      result.removed += removedKeys.length;
      for (const key of removedKeys) {
        kvRemove(key);
      }
    } catch (error) {
      result.errors.push(String(error));
    } finally {
      db.close();
    }
    return result;
  }

  const { db, missing } = await openForRead(source.dbName);
  if (!db) {
    if (!missing) result.errors.push(`無法開啟資料庫 ${source.dbName}，沒有清`);
    return result;
  }
  try {
    const storeNames = getStoreNames(db, source);
    for (const storeName of storeNames) {
      const transaction = db.transaction(storeName, "readwrite");
      const store = transaction.objectStore(storeName);
      const count = await runRequest(store.count());
      store.clear();
      await transactionDone(transaction);
      result.removed += count;
    }
  } catch (error) {
    result.errors.push(String(error));
  } finally {
    db.close();
  }
  return result;
}
