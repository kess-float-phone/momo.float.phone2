import JSZip from "jszip";
import { downloadFile, type DownloadFileOptions } from "../download-utils";
import { sha256BlobHex } from "../sha256-stream";
import { CLOUD_CREDENTIAL_KV_KEYS, DATA_MODULES, getDataModule } from "./modules";
import { clearSource, exportSource, importSource, inspectSource } from "./idb";
import { markRestorePending } from "./restore-pending";
import { ensureNoPendingWrites, waitForWrites } from "../durable-table";
import { unsavedMessageCount } from "../chat-db";
import { resetAllLinkBackfill } from "../memory-links";
import { createMediaCollector, estimateValueBytes, utf8Bytes, type MediaCollector, type MediaResolver } from "./serializers";
import type {
  BackupEnvelope,
  BackupGap,
  BackupManifest,
  ClearResult,
  DataModuleId,
  DataSnapshot,
  ImportOptions,
  ImportResult,
  ModulePayload,
  ModuleStats,
  SourceBackup,
  DataSource,
} from "./types";

const BACKUP_FILE_VERSION = 2;                       // new backups: media stored as binary entries
const SUPPORTED_BACKUP_VERSIONS = new Set<number>([1, 2]); // still restore old base64 (v1) backups

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isBackupManifest(value: unknown): value is BackupManifest {
  if (!value || typeof value !== "object") return false;
  const manifest = value as Partial<BackupManifest>;
  return manifest.format === "ai-phone-backup"
    && SUPPORTED_BACKUP_VERSIONS.has(Number(manifest.version))
    && typeof manifest.createdAt === "string"
    && Number.isFinite(Date.parse(manifest.createdAt))
    && (manifest.dynamicImageDays === undefined || manifest.dynamicImageDays === 3 || manifest.dynamicImageDays === 7)
    && isFiniteNonNegative(manifest.totalBytes)
    && isFiniteNonNegative(manifest.totalRecords)
    && Array.isArray(manifest.modules)
    && manifest.modules.every((item) => (
      item
      && typeof item.id === "string"
      && typeof item.label === "string"
      && isFiniteNonNegative(item.records)
      && isFiniteNonNegative(item.bytes)
    ));
}

function isSourceBackup(value: unknown): value is SourceBackup {
  if (!value || typeof value !== "object") return false;
  const source = value as Partial<SourceBackup>;
  if (source.type === "kv" || source.type === "localStorage") {
    return Array.isArray(source.records) && source.records.every((record) => (
      record && typeof record.key === "string" && typeof record.value === "string"
    ));
  }
  if (source.type !== "indexeddb" || typeof source.dbName !== "string" || !Array.isArray(source.stores)) return false;
  return source.stores.every((store) => (
    store
    && typeof store.name === "string"
    && Array.isArray(store.records)
  ));
}

function isModulePayload(value: unknown): value is ModulePayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Partial<ModulePayload>;
  return typeof payload.moduleId === "string"
    && Array.isArray(payload.sources)
    && payload.sources.length > 0
    && payload.sources.every(isSourceBackup);
}

const UNREADABLE_ZIP = "這個檔案打不開：不是備份檔，或下載、傳送時沒有完整。手機上的資料沒有變動，請選匯出時存下的 ai-phone-backup 開頭的 .zip。";

async function openBackupZip(blob: Blob): Promise<JSZip> {
  try {
    return await JSZip.loadAsync(blob);
  } catch {
    throw new Error(UNREADABLE_ZIP);
  }
}

/** 匯入的逐筆錯誤 → 看得懂的一兩句話 */
export function describeImportErrors(errors: string[]): string {
  if (errors.length === 0) return "";
  const full = errors.filter((error) => /quota/i.test(error)).length;
  if (full > 0) {
    return `手機空間不夠，有 ${full} 筆沒寫進去，原本的資料還在。請先清出空間，再匯入一次同一個檔案。`;
  }
  return `有 ${errors.length} 項沒有還原：${errors.slice(0, 3).join("；")}${errors.length > 3 ? "……" : ""}。其他內容都已還原；這幾項在手機上原本的資料沒有變動。`;
}

async function parseManifestFile(file: JSZip.JSZipObject): Promise<BackupManifest> {
  let value: unknown;
  try {
    value = JSON.parse(await file.async("string"));
  } catch {
    throw new Error("備份檔的清單壞了，讀不出內容。手機上的資料沒有變動，請換一份備份檔再試。");
  }
  if (!isBackupManifest(value)) throw new Error("這份備份檔的格式不支援，或清單已經損壞。手機上的資料沒有變動。");
  return value;
}

function getSelectedModules(moduleIds?: DataModuleId[]) {
  if (!moduleIds || moduleIds.length === 0) return DATA_MODULES;
  const selected = new Set(moduleIds);
  return DATA_MODULES.filter((module) => selected.has(module.id));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

export async function inspectData(): Promise<DataSnapshot> {
  const moduleStats: ModuleStats[] = [];
  let totalBytes = 0;
  let totalRecords = 0;

  for (const dataModule of DATA_MODULES) {
    let records = 0;
    let bytes = 0;
    const details: ModuleStats["details"] = [];
    for (const source of dataModule.sources) {
      const stats = await inspectSource(source);
      records += stats.records;
      bytes += stats.bytes;
      details.push(...(stats.details ?? []));
    }
    totalBytes += bytes;
    totalRecords += records;
    moduleStats.push({
      moduleId: dataModule.id,
      label: dataModule.label,
      description: dataModule.description,
      variant: dataModule.variant,
      records,
      bytes,
      percent: 0,
      critical: Boolean(dataModule.critical),
      large: Boolean(dataModule.large),
      details: details.sort((a, b) => b.bytes - a.bytes),
    });
  }

  for (const stats of moduleStats) {
    stats.percent = totalBytes > 0 ? Math.round((stats.bytes / totalBytes) * 100) : 0;
  }

  const storage = typeof navigator !== "undefined" && navigator.storage
    ? {
        ...(await navigator.storage.estimate().catch(() => ({}))),
        persisted: await navigator.storage.persisted().catch(() => undefined),
      }
    : undefined;

  return {
    totalBytes,
    totalRecords,
    modules: moduleStats,
    storage,
    createdAt: new Date().toISOString(),
  };
}

export type BackupOptions = {
  /** Strip embedded images/audio/video (keeps text/config/structure + avatars). */
  excludeMedia?: boolean;
  /** Keep only recent dynamic images; avatars and desktop/theme assets stay complete. */
  dynamicImageDays?: 3 | 7;
  /**
   * 把雲服務連線資訊（專案地址 + 金鑰 + 專用專案標記）一併寫進備份。
   * 只給本地匯出的檔案用——檔案在使用者自己手裡，恢復時靠它直接連回原來的雲專案；
   * 雲端備份不傳這個（連線雲的憑據不該躺在那個雲裡）。
   */
  includeCloudCredentials?: boolean;
};

/** 雲服務連線資訊的附加資料來源：掛在「設定與規則」模組下，匯入時按普通鍵值寫回 */
const CLOUD_CREDENTIAL_SOURCE: DataSource = { type: "kv", label: "雲服務連線資訊", keys: CLOUD_CREDENTIAL_KV_KEYS };
const CLOUD_CREDENTIAL_MODULE: DataModuleId = "settings";
/** 檔名裡的序號遠離正常資料來源的下標，匯入時與它們互不衝突 */
const CLOUD_CREDENTIAL_SOURCE_INDEX = 900;

// Modules whose media is kept even in "exclude media" mode (avatars are identity).
const MEDIA_KEEP_MODULE_IDS = new Set<DataModuleId>(["characters"]);

const MEDIA_DATAURL_RE = /^data:(?:image|audio|video|application\/octet-stream)/i;
const MEDIA_MIN_BYTES = 2048;

function stripMediaDeep(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > MEDIA_MIN_BYTES && MEDIA_DATAURL_RE.test(value) ? "" : value;
  }
  if (Array.isArray(value)) return value.map(stripMediaDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = stripMediaDeep(v);
    return out;
  }
  return value;
}

// KV / localStorage values are JSON strings; parse, strip nested data-URLs, re-stringify.
function stripMediaInString(value: string): string {
  if (typeof value !== "string" || value.length <= MEDIA_MIN_BYTES) return value;
  if (MEDIA_DATAURL_RE.test(value)) return "";
  if (/"data:(?:image|audio|video)/i.test(value)) {
    try { return JSON.stringify(stripMediaDeep(JSON.parse(value))); } catch { return value; }
  }
  return value;
}

function stripMediaFromSource(payload: SourceBackup): SourceBackup {
  if (payload.type === "indexeddb") {
    return {
      ...payload,
      stores: payload.stores.map((store) => ({
        ...store,
        records: store.records.map((record) => ({ ...record, value: stripMediaDeep(record.value) })),
      })),
    };
  }
  return {
    ...payload,
    records: payload.records.map((record) => ({ ...record, value: stripMediaInString(record.value) })),
  };
}


function countSourceRecords(sourcePayload: SourceBackup): number {
  if (sourcePayload.type === "indexeddb") {
    return sourcePayload.stores.reduce((sum, store) => sum + store.records.length, 0);
  }
  return sourcePayload.records.length;
}

/**
 * Build one source instead of one whole UI module. Large modules such as
 * “內容應用” group several unrelated databases; treating that group as the
 * streaming unit still lets all of them pile up in memory at once.
 */
export async function buildSingleSourcePayload(
  dataModule: ReturnType<typeof getSelectedModules>[number],
  sourceIndex: number,
  options: BackupOptions = {},
  collector?: MediaCollector,
): Promise<{ payload: ModulePayload; records: number; warnings: string[] }> {
  const source = dataModule.sources[sourceIndex];
  if (!source) throw new Error(`找不到 ${dataModule.label} 的第 ${sourceIndex + 1} 個數據源`);
  const stripping = Boolean(options.excludeMedia) && !MEDIA_KEEP_MODULE_IDS.has(dataModule.id);
  const moduleCollector = stripping ? undefined : collector;
  const imageCutoffMs = options.dynamicImageDays
    ? Date.now() - options.dynamicImageDays * 24 * 60 * 60 * 1000
    : undefined;
  let sourcePayload = await exportSource(source, moduleCollector, stripping, imageCutoffMs);
  if (stripping) sourcePayload = stripMediaFromSource(sourcePayload);
  const records = countSourceRecords(sourcePayload);
  const payload: ModulePayload = { moduleId: dataModule.id, sources: [sourcePayload] };
  const warnings = sourcePayload.type === "indexeddb" && sourcePayload.error
    ? [`「${dataModule.label}」${sourcePayload.error}`]
    : [];
  return { payload, records, warnings };
}

export async function buildBackupEnvelope(moduleIds?: DataModuleId[], options: BackupOptions = {}): Promise<BackupEnvelope> {
  return buildEnvelope(moduleIds, options);
}

/** Module list for streaming (one-at-a-time) backup builds — see buildSingleModulePayload. */
export function getBackupModules(moduleIds?: DataModuleId[]) {
  return getSelectedModules(moduleIds);
}

/**
 * Build ONE module's payload. Lets callers stream "read → compress → upload →
 * release" per module instead of holding every module's data (objects + JSON
 * strings) in memory at once — the all-at-once peak is what crashes mobile
 * WebKit (page reload) on large libraries. Counts records from the payload
 * itself so callers don't need the double full read of inspectData().
 */
export async function buildSingleModulePayload(
  dataModule: ReturnType<typeof getSelectedModules>[number],
  options: BackupOptions = {},
  collector?: MediaCollector,
): Promise<{ payload: ModulePayload; records: number; warnings: string[] }> {
  const sources: SourceBackup[] = [];
  const warnings: string[] = [];
  let records = 0;
  for (let sourceIndex = 0; sourceIndex < dataModule.sources.length; sourceIndex += 1) {
    const built = await buildSingleSourcePayload(dataModule, sourceIndex, options, collector);
    sources.push(built.payload.sources[0]);
    records += built.records;
    warnings.push(...built.warnings);
  }
  const payload: ModulePayload = { moduleId: dataModule.id, sources };
  if (dataModule.critical && records === 0) {
    warnings.push(`「${dataModule.label}」匯出了 0 條記錄——如果這臺裝置上有過這類資料，說明備份不完整，請勿依賴。`);
  }
  return { payload, records, warnings };
}

async function buildEnvelope(moduleIds?: DataModuleId[], options: BackupOptions = {}, collector?: MediaCollector): Promise<BackupEnvelope> {
  // 這裡刻意不再調 inspectData()：它會把所有庫完整讀第二遍，只為拿幾個統計數字。
  // 記錄數從 payload 自己數，位元組數用零分配的 estimateValueBytes 量。
  const selectedModules = getSelectedModules(moduleIds);
  const modulePayloads: ModulePayload[] = [];
  const manifestModules: BackupManifest["modules"] = [];

  for (const dataModule of selectedModules) {
    const built = await buildSingleModulePayload(dataModule, options, collector);
    modulePayloads.push(built.payload);
    manifestModules.push({
      id: dataModule.id,
      label: dataModule.label,
      records: built.records,
      bytes: estimateValueBytes(built.payload),
    });
  }

  const manifest: BackupManifest = {
    format: "ai-phone-backup",
    // v2 only when media was actually extracted to binary entries (collector present).
    version: collector ? 2 : 1,
    createdAt: new Date().toISOString(),
    origin: typeof window !== "undefined" ? window.location.origin : "",
    modules: manifestModules,
    totalBytes: manifestModules.reduce((sum, item) => sum + item.bytes, 0),
    totalRecords: manifestModules.reduce((sum, item) => sum + item.records, 0),
    ...(options.excludeMedia ? { mediaExcluded: true } : {}),
    ...(!options.excludeMedia && options.dynamicImageDays ? { dynamicImageDays: options.dynamicImageDays } : {}),
  };

  return { manifest, modules: modulePayloads };
}

/**
 * 逐模組流式匯出：讀一個模組 → 序列化 → 立刻釋放物件樹 → 轉成 Blob 交給 zip →
 * 釋放字串 → 媒體隨模組寫進 zip → 下一個。雲備份（cloud-backup/engine）早就是
 * 這麼走的，本地匯出此前還是"全部模組讀完再一起 stringify 再一起壓"，峰值記憶體能到
 * 資料本身的四五倍——大庫使用者點匯出就閃退（移動端 WebKit 超限直接殺頁，不報錯）。
 *
 * 關鍵在於每一步都不讓兩份大數據同時活著：
 *  - payload 置空後，JSON 字串是唯一的一份；
 *  - 字串轉成 Blob 後立刻丟掉引用：Blob 由瀏覽器託管（通常落盤），不佔 JS 堆，
 *    否則所有模組的 JSON 會一直堆在堆裡直到 generateAsync；
 *  - 媒體每模組寫完即從 collector 裡鬆手（zip 自己持有引用），不攢到最後。
 */
export async function createBackupBlob(moduleIds?: DataModuleId[], options: BackupOptions = {}): Promise<{ blob: Blob; manifest: BackupManifest; warnings: string[] }> {
  const zip = new JSZip();
  const selectedModules = getSelectedModules(moduleIds);
  const warnings: string[] = [];
  // 還在寫的等它寫完；寫不進去的不在資料庫裡，備份就會少，一定要講
  const unsaved = await waitForWrites();
  const unsavedMessages = unsaved > 0 ? unsavedMessageCount() : 0;
  if (unsaved > 0) warnings.push(`這份備份不完整：還有 ${unsaved} 筆沒存進手機${unsavedMessages ? `，其中 ${unsavedMessages} 則是聊天訊息` : ""}（多半是空間滿了）。清出空間後再匯出一次`);
  const manifestModules: BackupManifest["modules"] = [];
  const writtenMedia = new Set<string>();
  let totalRecords = 0;
  let totalBytes = 0;

  for (const dataModule of selectedModules) {
    let moduleRecords = 0;
    let moduleBytes = 0;
    const files: NonNullable<BackupManifest["modules"][number]["files"]> = [];
    for (let sourceIndex = 0; sourceIndex < dataModule.sources.length; sourceIndex += 1) {
      // One collector per source. writtenMedia still dedupes identical objects
      // across the complete archive.
      const collector = createMediaCollector();
      const built = await buildSingleSourcePayload(dataModule, sourceIndex, options, collector);
      warnings.push(...built.warnings);
      moduleRecords += built.records;

      let json: string | null = JSON.stringify(built.payload);
      built.payload = null as unknown as ModulePayload;
      const jsonBytes = utf8Bytes(json);
      const sourceBlob = new Blob([json], { type: "application/json" });
      json = null;
      const name = `modules/${dataModule.id}/${String(sourceIndex).padStart(3, "0")}.json`;
      zip.file(name, sourceBlob);
      files.push({ name, records: built.records });

      let mediaBytes = 0;
      for (const [ref, mediaBlob] of collector.media) {
        mediaBytes += mediaBlob.size;
        if (writtenMedia.has(ref)) continue;
        writtenMedia.add(ref);
        zip.file(`media/${ref}.bin`, mediaBlob, { compression: "STORE" });
      }
      collector.media.clear();
      moduleBytes += jsonBytes + mediaBytes;
    }

    if (dataModule.critical && moduleRecords === 0) {
      warnings.push(`「${dataModule.label}」匯出了 0 條記錄——如果這臺裝置上有過這類資料，說明備份不完整，請勿依賴。`);
    }

    manifestModules.push({
      id: dataModule.id,
      label: dataModule.label,
      records: moduleRecords,
      bytes: moduleBytes,
      files,
    });
    totalRecords += moduleRecords;
    totalBytes += moduleBytes;
  }

  // 雲服務連線資訊：不在任何模組的常規資料來源裡（雲端備份要排除它），本地檔案單獨補一份
  if (options.includeCloudCredentials && selectedModules.some((m) => m.id === CLOUD_CREDENTIAL_MODULE)) {
    const sourcePayload = await exportSource(CLOUD_CREDENTIAL_SOURCE);
    const records = countSourceRecords(sourcePayload);
    if (records > 0) {
      const payload: ModulePayload = { moduleId: CLOUD_CREDENTIAL_MODULE, sources: [sourcePayload] };
      const json = JSON.stringify(payload);
      const jsonBytes = utf8Bytes(json);
      const name = `modules/${CLOUD_CREDENTIAL_MODULE}/${String(CLOUD_CREDENTIAL_SOURCE_INDEX).padStart(3, "0")}.json`;
      zip.file(name, new Blob([json], { type: "application/json" }));
      const entry = manifestModules.find((m) => m.id === CLOUD_CREDENTIAL_MODULE);
      if (entry) { entry.files?.push({ name, records }); entry.records += records; entry.bytes += jsonBytes; }
      totalRecords += records;
      totalBytes += jsonBytes;
    }
  }

  const manifest: BackupManifest = {
    format: "ai-phone-backup",
    version: BACKUP_FILE_VERSION,
    createdAt: new Date().toISOString(),
    origin: typeof window !== "undefined" ? window.location.origin : "",
    modules: manifestModules,
    totalBytes,
    totalRecords,
    ...(unsaved > 0 ? { unsaved: { records: unsaved, messages: unsavedMessages } } : {}),
    ...(options.excludeMedia ? { mediaExcluded: true } : {}),
    ...(!options.excludeMedia && options.dynamicImageDays ? { dynamicImageDays: options.dynamicImageDays } : {}),
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));

  const blob = await generateZipBlob(zip);
  return { blob, manifest, warnings };
}

/** 攢到這個量就把已壓好的位元組交給瀏覽器託管，JS 堆立刻還回去。 */
const ZIP_FLUSH_BYTES = 8 * 1024 * 1024;

/**
 * 流式收 zip 輸出。generateAsync({type:"blob"}) 會把整個壓縮結果先在 JS 堆裡攢成
 * 一片，幾百 MB 的備份到這一步仍可能被系統殺頁——前面省下來的全白省。改成邊壓邊把
 * 分片封進 Blob（瀏覽器通常落盤），堆裡任何時刻只留最後不到 8MB。
 */
function generateZipBlob(zip: JSZip): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const parts: Blob[] = [];
    // Cast 同 serializers.bytesToBlob：TS 5.7 把 Uint8Array 標成 <ArrayBufferLike>，
    // BlobPart 要的是 <ArrayBuffer>。
    let pending: BlobPart[] = [];
    let pendingBytes = 0;

    const flush = () => {
      if (pendingBytes === 0) return;
      parts.push(new Blob(pending));
      pending = [];
      pendingBytes = 0;
    };

    try {
      zip.generateInternalStream({ type: "uint8array", compression: "DEFLATE" })
        .on("data", (chunk: Uint8Array) => {
          pending.push(chunk as unknown as BlobPart);
          pendingBytes += chunk.length;
          if (pendingBytes >= ZIP_FLUSH_BYTES) flush();
        })
        .on("error", (error: Error) => reject(error))
        .on("end", () => {
          flush();
          resolve(new Blob(parts, { type: "application/zip" }));
        })
        .resume();
    } catch (error) {
      // 老版本 JSZip 沒有 generateInternalStream 時退回一次性生成——慢且吃記憶體，
      // 但總比導不出來強。
      zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/zip" })
        .then(resolve)
        .catch(() => reject(error));
    }
  });
}

export async function readBackupBlob(blob: Blob): Promise<BackupEnvelope> {
  const zip = await openBackupZip(blob);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) throw new Error("這個 .zip 不是小手機的備份，手機上的資料沒有變動；要選 ai-phone-backup 開頭的那個。");
  const manifest = await parseManifestFile(manifestFile);

  const modules: ModulePayload[] = [];
  const moduleFolder = zip.folder("modules");
  if (!moduleFolder) return { manifest, modules };

  const fileNames = Object.keys(zip.files).filter((name) => name.startsWith("modules/") && name.endsWith(".json"));
  for (const fileName of fileNames) {
    const file = zip.file(fileName);
    if (!file) continue;
    const payload = JSON.parse(await file.async("string")) as unknown;
    if (!isModulePayload(payload)) throw new Error(`${fileName}: 資料結構損壞`);
    modules.push(payload);
  }

  return { manifest, modules };
}

/** Read only the tiny manifest for the import preview; module JSON stays compressed. */
export async function readBackupManifest(blob: Blob): Promise<BackupManifest> {
  const zip = await openBackupZip(blob);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) throw new Error("這個 .zip 不是小手機的備份，手機上的資料沒有變動；要選 ai-phone-backup 開頭的那個。");
  return parseManifestFile(manifestFile);
}

export async function downloadBackupBlob(blob: Blob, manifest: BackupManifest, options: DownloadFileOptions = {}): Promise<void> {
  const date = manifest.createdAt.replace(/[:.]/g, "-").slice(0, 19);
  const zipBlob = blob.type === "application/zip" ? blob : blob.slice(0, blob.size, "application/zip");
  // Plain .zip extension so iOS Safari's file picker recognizes the type and
  // lets the user select it for import (a custom .aiphone extension is greyed
  // out on iOS, which has no UTI for it). The backup is validated by the
  // manifest's format/version on import, not by the file extension.
  await downloadFile(zipBlob, `ai-phone-backup-${date}.zip`, options);
}

const moduleFileNames = (zip: JSZip) => Object.keys(zip.files).filter((name) => name.startsWith("modules/") && name.endsWith(".json"));

/** 讀出一份檔案有幾筆；沒有這份或內容壞了回 null。讀完就放掉，不把整包留在記憶體 */
async function countFileRecords(zip: JSZip, name: string): Promise<number | null> {
  const file = zip.file(name);
  if (!file) return null;
  try {
    const parsed = JSON.parse(await file.async("string")) as unknown;
    return isModulePayload(parsed) ? parsed.sources.reduce((sum, source) => sum + countSourceRecords(source), 0) : null;
  } catch {
    return null;
  }
}

/**
 * 寫入任何資料前先對一次：清單上的每一份檔案都在、讀得出來、筆數一樣。
 * 舊備份沒有逐檔清單，就用每個模組的總筆數對。
 */
async function findBackupGaps(zip: JSZip, manifest: BackupManifest, selected: ReadonlySet<DataModuleId> | null): Promise<BackupGap[]> {
  const gaps: BackupGap[] = [];
  const present = moduleFileNames(zip);
  for (const item of manifest.modules) {
    if (item.records === 0 || (selected && !selected.has(item.id))) continue;
    const names = item.files?.map(file => file.name) ?? present.filter(name => name.startsWith(`modules/${item.id}/`) || name === `modules/${item.id}.json`);
    let found = 0;
    for (const name of names) found += await countFileRecords(zip, name) ?? 0;
    if (found < item.records) gaps.push({ moduleId: item.id, label: getDataModule(item.id)?.label ?? item.label, expected: item.records, found });
  }
  return gaps;
}

export async function checkBackupBlob(blob: Blob, moduleIds?: DataModuleId[]): Promise<BackupGap[]> {
  const zip = await openBackupZip(blob);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) throw new Error("這個 .zip 不是小手機的備份，手機上的資料沒有變動；要選 ai-phone-backup 開頭的那個。");
  return findBackupGaps(zip, await parseManifestFile(manifestFile), moduleIds?.length ? new Set(moduleIds) : null);
}

/** 備份少了東西：什麼都還沒寫，等使用者決定 */
export class BackupIncompleteError extends Error {
  constructor(readonly gaps: BackupGap[]) {
    super(`這份備份少了內容，手機上的資料沒有變動：${describeBackupGaps(gaps)}`);
    this.name = "BackupIncompleteError";
  }
}
export const describeBackupGaps = (gaps: BackupGap[]): string =>
  gaps.map(gap => `「${gap.label}」應該有 ${gap.expected} 筆，檔案裡${gap.found ? `只有 ${gap.found} 筆` : "沒有"}`).join("；");

export async function importBackupBlob(blob: Blob, moduleIds?: DataModuleId[], options: ImportOptions = {}): Promise<ImportResult> {
  const zip = await openBackupZip(blob);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) throw new Error("這個 .zip 不是小手機的備份，手機上的資料沒有變動；要選 ai-phone-backup 開頭的那個。");
  const manifest = await parseManifestFile(manifestFile);
  // 不含圖片、或只含最近幾天圖片的備份：手機上原有的圖片留著，不拿空白去蓋
  const keepMedia = Boolean(manifest.mediaExcluded || manifest.dynamicImageDays);

  await ensureNoPendingWrites();

  const selected = moduleIds && moduleIds.length > 0 ? new Set(moduleIds) : null;
  if (!options.allowGaps) {
    const gaps = await findBackupGaps(zip, manifest, selected);
    if (gaps.length) throw new BackupIncompleteError(gaps);
  }
  const total: ImportResult = { added: 0, skipped: 0, overwritten: 0, errors: [] };

  // Pull each media binary straight from the zip, one at a time (low peak memory).
  // v1 backups have no media/ entries — markers there are inline base64, resolver is never hit.
  const invalidMedia = new Set<string>();
  const resolver: MediaResolver = async (ref) => {
    const file = zip.file(`media/${ref}.bin`);
    if (!file) { invalidMedia.add(ref); return null; }
    const media = await file.async("blob");
    if (await sha256BlobHex(media) !== ref) {
      invalidMedia.add(ref);
      return null;
    }
    return media;
  };

  // Process modules one at a time — never hold every module's parsed JSON at once
  // (the all-at-once parse of base64-laden modules is what OOM-crashed mobile WebKit).
  const fileNames = Object.keys(zip.files).filter((name) => name.startsWith("modules/") && name.endsWith(".json"));
  for (const fileName of fileNames) {
    const file = zip.file(fileName);
    if (!file) continue;
    let modulePayload: ModulePayload;
    try {
      const parsed = JSON.parse(await file.async("string")) as unknown;
      if (!isModulePayload(parsed)) throw new Error("資料結構損壞");
      modulePayload = parsed;
    } catch {
      const moduleId = fileName.split("/")[1]?.replace(/\.json$/, "") as DataModuleId;
      if (selected && !selected.has(moduleId)) continue;
      total.errors.push(`「${getDataModule(moduleId)?.label ?? moduleId}」有一份內容在備份檔裡已經損壞`);
      continue;
    }
    if (selected && !selected.has(modulePayload.moduleId)) continue;
    for (const sourcePayload of modulePayload.sources) {
      markRestorePending(true);
      const result = await importSource(sourcePayload, Boolean(options.overwrite), resolver, undefined, keepMedia);
      total.added += result.added;
      total.skipped += result.skipped;
      total.overwritten += result.overwritten;
      total.errors.push(...result.errors);
    }
  }

  if (invalidMedia.size > 0) {
    total.errors.push(`${invalidMedia.size} 個媒體物件缺失或損壞，部分圖片/檔案可能丟失`);
  }

  // 記憶換了一批：記憶連結的補建從頭來，正在跑的放棄（連結本身不動）
  if (!selected || selected.has("memory")) resetAllLinkBackfill();
  markRestorePending(false);

  return total;
}

export async function clearModules(moduleIds: DataModuleId[]): Promise<ClearResult> {
  const selected = getSelectedModules(moduleIds);
  const total: ClearResult = { removed: 0, errors: [] };
  if (selected.some(dataModule => dataModule.id === "memory")) resetAllLinkBackfill();

  for (const dataModule of selected) {
    for (const source of dataModule.sources) {
      const result = await clearSource(source);
      total.removed += result.removed;
      total.errors.push(...result.errors);
    }
  }

  return total;
}
