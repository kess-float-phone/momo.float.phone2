import Dexie from "dexie";
import { DurableTable, readWithReopen } from "./durable-table";
import { CHECKPHONE_APP_SPECS, type CheckPhoneAppId, type CheckPhoneManifest, type CheckPhoneSnapshot } from "./checkphone-config";
import { kvGet, kvRemove, kvSet, registerDynamicPrefix } from "./kv-db";
import { formatPromptTimestamp } from "./prompt-time";

type CheckPhoneManifestRow = CheckPhoneManifest;
type CheckPhoneSnapshotRow = CheckPhoneSnapshot;
export type CheckPhoneProjectionEntry = {
  id: string;
  appId: CheckPhoneAppId;
  timestamp: string;
  content: string;
};

const CHECKPHONE_EVENT_PREFIX = "ai_phone_checkphone_events_";
const CHECKPHONE_UNREAD_PREFIX = "ai_phone_checkphone_unread_";
const MAX_CHECKPHONE_EVENTS_PER_CHARACTER = 120;

registerDynamicPrefix(CHECKPHONE_EVENT_PREFIX);
registerDynamicPrefix(CHECKPHONE_UNREAD_PREFIX);

class CheckPhoneDatabase extends Dexie {
  manifests!: Dexie.Table<CheckPhoneManifestRow, string>;
  snapshots!: Dexie.Table<CheckPhoneSnapshotRow, string>;

  constructor() {
    super("AiPhoneCheckPhoneDB");
    this.version(1).stores({
      manifests: "characterId, updatedAt",
    });
    this.version(2).stores({
      manifests: "characterId, updatedAt",
      snapshots: "id, characterId, appId, updatedAt, [characterId+appId]",
    });
  }
}

const db = new CheckPhoneDatabase();
const manifestWrites = new DurableTable<CheckPhoneManifestRow>(db, db.manifests, item => item.characterId);
const snapshotWrites = new DurableTable<CheckPhoneSnapshotRow>(db, db.snapshots, item => item.id);
const manifestCache = new Map<string, CheckPhoneManifest>();
const snapshotCache = new Map<string, CheckPhoneSnapshot>();
let hydrated = false;

function projectionStorageKey(characterId: string): string {
  return `${CHECKPHONE_EVENT_PREFIX}${characterId}`;
}

function unreadStorageKey(characterId: string): string {
  return `${CHECKPHONE_UNREAD_PREFIX}${characterId}`;
}

export function loadCheckPhoneUnreadAppIds(characterId: string): CheckPhoneAppId[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(unreadStorageKey(characterId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((appId): appId is CheckPhoneAppId =>
      typeof appId === "string" && appId in CHECKPHONE_APP_SPECS
    ))];
  } catch {
    return [];
  }
}

export function saveCheckPhoneUnreadAppIds(characterId: string, appIds: CheckPhoneAppId[]): void {
  if (typeof window === "undefined") return;
  const normalized = [...new Set(appIds.filter((appId) => appId in CHECKPHONE_APP_SPECS))];
  if (normalized.length === 0) {
    kvRemove(unreadStorageKey(characterId));
    return;
  }
  kvSet(unreadStorageKey(characterId), JSON.stringify(normalized));
}

function cleanEventText(value: unknown, maxLength: number): string {
  const text = String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function loadProjectionEventsByKey(key: string): CheckPhoneProjectionEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is CheckPhoneProjectionEntry =>
        entry
        && typeof entry.id === "string"
        && typeof entry.appId === "string"
        && entry.appId in CHECKPHONE_APP_SPECS
        && typeof entry.timestamp === "string"
        && typeof entry.content === "string"
      )
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  } catch {
    return [];
  }
}

function saveProjectionEventsByKey(key: string, entries: CheckPhoneProjectionEntry[]): void {
  if (typeof window === "undefined") return;
  const compacted = [...entries]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-MAX_CHECKPHONE_EVENTS_PER_CHARACTER);
  kvSet(key, JSON.stringify(compacted));
}

/** 同一個 App 在這段時間內重複打開或重新整理，只算一次偷看。 */
export const CHECKPHONE_PEEK_MERGE_MS = 30 * 60 * 1000;

/**
 * 記一筆「{{user}}偷看了某 App」：只在使用者真的打開那個 App 頁面時記，
 * 一次批次生成好幾個 App、還沒點開的不算。時間用打開的時間，不是內容生成的時間。
 */
export function recordCheckPhonePeek(characterIdRaw: string, appId: CheckPhoneAppId, at: Date = new Date()): boolean {
  const characterId = cleanEventText(characterIdRaw, 160);
  if (!characterId) return false;
  const spec = CHECKPHONE_APP_SPECS[appId];
  if (!spec) return false;

  const key = projectionStorageKey(characterId);
  const current = loadProjectionEventsByKey(key);
  const lastSameApp = current.filter(item => item.appId === appId).pop();
  if (lastSameApp && Math.abs(at.getTime() - (Date.parse(lastSameApp.timestamp) || 0)) < CHECKPHONE_PEEK_MERGE_MS) return false;

  const timestamp = at.toISOString();
  const formattedTime = formatPromptTimestamp(timestamp);
  const label = cleanEventText(spec.shortLabel || spec.label, 40) || appId;
  const entry: CheckPhoneProjectionEntry = {
    id: `checkphone_${appId}_${at.getTime()}`,
    appId,
    timestamp,
    content: `${formattedTime ? `[查手機 ${formattedTime}]` : "[查手機]"} {{user}}偷窺了{{char}}的手機的${label}APP。`,
  };
  saveProjectionEventsByKey(key, [entry, ...current.filter(item => item.id !== entry.id)]);
  return true;
}

// 使用者目前打開的查手機 App 頁面；只有正在看的那一頁生成或更新內容，才算偷看。
let viewingApp: { characterId: string; appId: CheckPhoneAppId } | null = null;

/** 查手機畫面打開／關閉某個 App 頁面時呼叫。打開時已經有內容就記一次偷看。 */
export async function setCheckPhoneViewingApp(characterId: string | null, appId: CheckPhoneAppId | null): Promise<void> {
  if (!characterId || !appId) {
    viewingApp = null;
    return;
  }
  const next = { characterId, appId };
  viewingApp = next;
  const snapshot = await loadPhoneSnapshot(characterId, appId);
  if (snapshot && viewingApp === next) recordCheckPhonePeek(characterId, appId);
}

export async function hydrateCheckPhoneStorage(): Promise<void> {
  if (hydrated || typeof window === "undefined") return;
  try {
    const [rows, snapshots] = await readWithReopen(db, () => Promise.all([
      db.manifests.toArray(),
      db.snapshots.toArray(),
    ]));
    hydrated = true;
    for (const row of rows) {
      manifestCache.set(row.characterId, row);
    }
    for (const row of snapshots) {
      snapshotCache.set(row.id, row);
    }
  } catch (error) {
    console.warn("[CheckPhoneStorage] hydrate error:", error);
  }
}

export function readPhoneManifestCache(characterId: string): CheckPhoneManifest | null {
  return manifestCache.get(characterId) ?? null;
}

export async function loadPhoneManifest(characterId: string): Promise<CheckPhoneManifest | null> {
  const cached = manifestCache.get(characterId);
  if (cached) return cached;
  try {
    const row = await readWithReopen(db, () => db.manifests.get(characterId));
    if (row) {
      manifestCache.set(characterId, row);
      return row;
    }
  } catch (error) {
    console.warn("[CheckPhoneStorage] load manifest error:", error);
  }
  return null;
}

export async function savePhoneManifest(manifest: CheckPhoneManifest): Promise<void> {
  manifestCache.set(manifest.characterId, manifest);
  try {
    await manifestWrites.put(manifest);
  } catch (error) {
    console.warn("[CheckPhoneStorage] save manifest error:", error);
  }
}

export async function clearPhoneManifest(characterId: string): Promise<void> {
  manifestCache.delete(characterId);
  try {
    await manifestWrites.deleteMany([characterId]);
  } catch (error) {
    console.warn("[CheckPhoneStorage] clear manifest error:", error);
  }
}

function snapshotKey(characterId: string, appId: CheckPhoneAppId): string {
  return `${characterId}:${appId}`;
}

export function readPhoneSnapshotCache<AppPayload = unknown>(
  characterId: string,
  appId: CheckPhoneAppId,
): CheckPhoneSnapshot<AppPayload> | null {
  return (snapshotCache.get(snapshotKey(characterId, appId)) as CheckPhoneSnapshot<AppPayload> | undefined) ?? null;
}

export async function loadPhoneSnapshot<AppPayload = unknown>(
  characterId: string,
  appId: CheckPhoneAppId,
): Promise<CheckPhoneSnapshot<AppPayload> | null> {
  const key = snapshotKey(characterId, appId);
  const cached = snapshotCache.get(key);
  if (cached) return cached as CheckPhoneSnapshot<AppPayload>;
  try {
    const row = await readWithReopen(db, () => db.snapshots.get(key));
    if (row) {
      snapshotCache.set(key, row);
      return row as CheckPhoneSnapshot<AppPayload>;
    }
  } catch (error) {
    console.warn("[CheckPhoneStorage] load snapshot error:", error);
  }
  return null;
}

export async function savePhoneSnapshot<AppPayload = unknown>(snapshot: CheckPhoneSnapshot<AppPayload>): Promise<void> {
  snapshotCache.set(snapshot.id, snapshot as CheckPhoneSnapshot);
  try {
    await snapshotWrites.put(snapshot as CheckPhoneSnapshot);
  } catch (error) {
    console.warn("[CheckPhoneStorage] save snapshot error:", error);
  }
  if (viewingApp && viewingApp.characterId === snapshot.characterId && viewingApp.appId === snapshot.appId) {
    recordCheckPhonePeek(snapshot.characterId, snapshot.appId);
  }
}

export async function clearPhoneSnapshot(characterId: string, appId: CheckPhoneAppId): Promise<void> {
  const key = snapshotKey(characterId, appId);
  snapshotCache.delete(key);
  try {
    await snapshotWrites.deleteMany([key]);
  } catch (error) {
    console.warn("[CheckPhoneStorage] clear snapshot error:", error);
  }
}

/** 清除某角色查手機（查崗）寫入短期記憶的全部記錄。 */
export function clearCheckPhoneProjectionEntries(characterId: string): void {
  if (typeof window === "undefined") return;
  kvRemove(projectionStorageKey(characterId));
}

/** 刪除某角色查手機記錄中的一條。 */
export function removeCheckPhoneProjectionEntry(characterId: string, entryId: string): void {
  if (typeof window === "undefined") return;
  const key = projectionStorageKey(characterId);
  const remaining = loadProjectionEventsByKey(key).filter(entry => entry.id !== entryId);
  if (remaining.length === 0) {
    kvRemove(key);
    return;
  }
  saveProjectionEventsByKey(key, remaining);
}

export function loadCheckPhoneProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string },
): CheckPhoneProjectionEntry[] {
  const entries = loadProjectionEventsByKey(projectionStorageKey(characterId));
  if (!options?.afterTimestamp) return entries;
  return entries.filter(entry => entry.timestamp > options.afterTimestamp!);
}
