"use client";
import { SettingIcon } from "@/components/ui/setting-row";

import { connectionErrorText } from "@/lib/connection-error-text";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  AlertTriangle,
  Archive,
  Brain,
  Database,
  Download,
  HardDrive,
  Loader2,
  MessageCircle,
  Palette,
  Check,
  RotateCcw,
  Share2,
  ShieldCheck,
  Settings2,
  Smartphone,
  Sparkles,
  Store,
  Trash2,
  Upload,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { DATA_MODULES, getLightModuleIds } from "@/lib/data-management/modules";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";
import { Select, Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { CloudUpload } from "lucide-react";
import { Alert } from "@/components/ui/feedback";
import {
  DEFAULT_CLOUD_BACKUP_CONFIG,
  isCloudBackupConfigured,
  loadCloudBackupConfig,
  saveCloudBackupConfig,
  type CloudBackupConfig,
} from "@/lib/cloud-backup/config";
import { getRuntimePwaDisplayMode } from "@/lib/pwa-display-mode";
import { listCloudBackups, loadCloudBackupState, restoreFromCloudManifest, runCloudBackup, type CloudBackupListItem, type CloudBackupState } from "@/lib/cloud-backup/engine";
import { CloudDownload } from "lucide-react";
import {
  clearModules,
  createBackupBlob,
  describeImportErrors,
  downloadBackupBlob,
  formatBytes,
  BackupIncompleteError,
  describeBackupGaps,
  importBackupBlob,
  inspectData,
  readBackupManifest,
} from "@/lib/data-management/backup";
import {
  cleanupOrphanThemeAssets,
  DEFAULT_MEDIA_MAINTENANCE_CONFIG,
  formatMediaMaintenanceResult,
  loadMediaMaintenanceConfig,
  loadMediaMaintenanceState,
  runMediaMaintenance,
  saveMediaMaintenanceConfig,
  type MediaMaintenanceConfig,
  type MediaMaintenanceState,
} from "@/lib/media-maintenance";
import { isRestorePending } from "@/lib/data-management/restore-pending";
import { dynamicImageDaysFor, loadDynamicImageRange, saveDynamicImageRange, type DynamicImageRange } from "@/lib/dynamic-image-range";
import { clearStorageCategory, scanStorageSpace, type StorageCategoryId, type StorageCategoryStat } from "@/lib/storage-space";
import { isAndroidBrowser, isIOSBrowser } from "@/lib/download-utils";
import { waitForWrites } from "@/lib/durable-table";
import type { BackupGap, BackupManifest, DataModuleId, DataSnapshot, ImportResult, ModuleStats } from "@/lib/data-management/types";

type PendingImport = {
  file: File;
  manifest: BackupManifest;
};

type PendingExport = {
  blob: Blob;
  manifest: BackupManifest;
};

type PendingCloudRestore = {
  item: CloudBackupListItem;
};

type ConfirmRequest =
  | { type: "export"; moduleIds: DataModuleId[]; labels: string; dynamicImageDays?: 3 | 7 }
  | { type: "import"; moduleIds: DataModuleId[]; labels: string; overwrite: boolean }
  | { type: "clear"; moduleIds: DataModuleId[]; labels: string }
  | { type: "media-maintenance" }
  | { type: "orphan-theme" };

type DataManagementProps = {
  onNotice?: (message: string) => void;
};

const ALL_MODULE_IDS = DATA_MODULES.map((module) => module.id);

const MODULE_ICONS: Record<DataModuleId, LucideIcon> = {
  chat: MessageCircle,
  settings: Settings2,
  characters: UserRound,
  desktop: Palette,
  memory: Brain,
  social: UsersRound,
  apps: Smartphone,
  resource_hub: Store,
  creative: Sparkles,
  cache: Archive,
};

const MODULE_ACCENTS: Record<DataModuleId, string> = {
  chat: "#eda676",
  settings: "#8fb4e8",
  characters: "#d98ba0",
  desktop: "#e6c66f",
  memory: "#a99be0",
  social: "#7cc4c0",
  apps: "#9cc58f",
  resource_hub: "#e57f73",
  creative: "#7f8fd6",
  cache: "#b9b4c4",
};

const iconStyle = (color: string): CSSProperties => ({
  "--icon-color": color,
} as CSSProperties);

function DataSectionTitle({ children }: { children: string }) {
  return (
    <div className="flex justify-between items-center gap-3">
      <p className="settings-menu-section-title">{children}</p>
    </div>
  );
}

type ModuleChipItem = {
  id: DataModuleId;
  label: string;
  meta?: string;
};

function ModuleChipSelector({
  items,
  selectedIds,
  onChange,
  ariaLabel,
}: {
  items: ModuleChipItem[];
  selectedIds: DataModuleId[];
  onChange: (ids: DataModuleId[]) => void;
  ariaLabel: string;
}) {
  return (
    <div className="data-module-chip-grid" role="group" aria-label={ariaLabel}>
      {items.map((item) => {
        const selected = selectedIds.includes(item.id);
        const Icon = MODULE_ICONS[item.id] ?? Archive; // 較新版本的備份可能有這版還不認得的模組
        return (
          <button
            key={item.id}
            type="button"
            className="data-module-chip"
            aria-pressed={selected}
            style={iconStyle(MODULE_ACCENTS[item.id] ?? MODULE_ACCENTS.cache)}
            {...(selected ? { "data-selected": "" } : {})}
            onClick={() => {
              if (selected) onChange(selectedIds.filter((id) => id !== item.id));
              else onChange([...selectedIds, item.id]);
            }}
          >
            <span className="data-chip-mark" aria-hidden="true">
              <Icon size={13} strokeWidth={2} />
            </span>
            <span className="data-chip-main">
              <span className="data-chip-label">{item.label}</span>
              {item.meta && <span className="data-chip-meta">{item.meta}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const detailLabels: Record<string, string> = {
  messages: "訊息", sessions: "對話", contacts: "聯絡人", assets: "媒體", images: "圖片",
  characters: "角色", memories: "記憶", settings: "設定", stickers: "貼圖", emojis: "表情符號",
};
function ModulePieChart({ modules, totalBytes }: { modules: ModuleStats[]; totalBytes: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const visibleModules = modules.filter((module) => module.bytes > 0);
  let offset = 0;

  return (
    <div className="data-pie-panel" aria-label="模組資料佔比">
      <div className="data-pie-chart">
        <svg viewBox="0 0 120 120" role="img" aria-label="模組佔比餅圖">
          <circle className="data-pie-track" cx="60" cy="60" r={radius} />
          {visibleModules.length > 0 ? visibleModules.map((module) => {
            const length = totalBytes > 0 ? (module.bytes / totalBytes) * circumference : 0;
            const gap = visibleModules.length > 1 ? Math.min(1.2, length * 0.2) : 0;
            const dash = Math.max(0, length - gap);
            const segment = (
              <circle
                key={module.moduleId}
                className="data-pie-segment"
                cx="60"
                cy="60"
                r={radius}
                stroke={MODULE_ACCENTS[module.moduleId]}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += length;
            return segment;
          }) : null}
        </svg>
        <div className="data-pie-center">
          <span>{formatBytes(totalBytes)}</span>
          <small>總量</small>
        </div>
      </div>
      <div className="data-pie-legend">
        {modules.map((module) => (
          <div key={module.moduleId} className="data-pie-legend-item">
            <span className="data-pie-dot" style={{ background: MODULE_ACCENTS[module.moduleId] }} />
            <span className="data-pie-name">{module.label}</span>
            <span className="data-pie-value">{module.unreadable ? "有資料讀不出來" : `${module.percent}% · ${formatBytes(module.bytes)}`}</span>
            {module.details && module.details.length > 0 && (
              <span className="data-pie-detail">
                {module.details.slice(0, 3).map((detail, index) => (
                  <span key={`${detail.label}-${index}`}>{`${detailLabels[detail.label] ?? detail.label} ${formatBytes(detail.bytes)}`}</span>
                ))}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function moduleLabel(id: DataModuleId): string {
  return DATA_MODULES.find((module) => module.id === id)?.label ?? id;
}

/** 不是今年的寫出年份；seconds：同一分鐘有好幾份時才帶秒數 */
function formatTime(value?: string, seconds = false): string {
  if (!value) return "無記錄";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      ...(new Date(value).getFullYear() !== new Date().getFullYear() ? { year: "numeric" as const } : {}),
      ...(seconds ? { second: "2-digit" as const } : {}),
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

type RestartNotice = {
  title: string;
  summary: string;
  /** 清理後的重開說明另寫：沒有匯入任何東西 */
  cleared?: boolean;
};

/**
 * 匯入 / 雲端恢復 / 清理之後必須徹底重啟應用。
 *
 * kv 層（lib/kv-db.ts）是「IndexedDB + 同步記憶體快取」：啟動時把整張 kv 表讀進記憶體，
 * 之後所有讀都只走記憶體。匯入是直接寫 IndexedDB 的，不會回灌這份記憶體快取，所以留在
 * 當前頁面不僅看到的還是舊資料，接下來任何一次寫入都會用記憶體裡的舊值把剛恢復的資料
 * 覆蓋掉。以前只用一條 2.2 秒的 toast 提示「請重新整理」，使用者基本看不到，改成彈窗。
 */
function buildRestartMessage({ summary, cleared }: RestartNotice): string {
  const standalone = typeof window !== "undefined" && getRuntimePwaDisplayMode() !== "browser";
  const howTo = standalone
    ? "請把 App 完全關掉（在多工畫面往上滑掉），再重新打開。"
    : "請把 App 完全關掉再重開：點下方按鈕，或自己關掉頁面再進來。";
  if (cleared) return `${summary}\n\n選中的資料已經從本機清掉，但目前頁面還留著舊的暫存資料。${howTo}\n\n重開之前繼續用，清掉的資料可能又被存回來。`;
  return `${summary}\n\n資料已經寫進本機，但目前頁面還在用舊的暫存資料。${howTo}\n\n重開之前繼續用，舊的暫存資料可能會蓋掉剛匯入的內容。`;
}

export function DataManagement({ onNotice }: DataManagementProps) {
  const [snapshot, setSnapshot] = useState<DataSnapshot | null>(null);
  const [selectedExportModules, setSelectedExportModules] = useState<DataModuleId[]>(ALL_MODULE_IDS);
  const [dynamicImageRange, setDynamicImageRange] = useState<DynamicImageRange>("all");
  const [selectedImportModules, setSelectedImportModules] = useState<DataModuleId[]>([]);
  const [selectedClearModules, setSelectedClearModules] = useState<DataModuleId[]>([]);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [pendingExport, setPendingExport] = useState<PendingExport | null>(null);
  /** 上一次按了取消：檔案還沒存到 */
  const [exportCancelled, setExportCancelled] = useState(false);
  const [exportSaving, setExportSaving] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const [incompleteImport, setIncompleteImport] = useState<{ moduleIds: DataModuleId[]; overwrite: boolean; gaps: BackupGap[] } | null>(null);
  const [restartNotice, setRestartNotice] = useState<RestartNotice | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [persistSupported, setPersistSupported] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cloudConfig, setCloudConfig] = useState<CloudBackupConfig>(DEFAULT_CLOUD_BACKUP_CONFIG);
  const [cloudBackingUp, setCloudBackingUp] = useState(false);
  const [cloudProgress, setCloudProgress] = useState<{ percent: number; detail: string } | null>(null);
  const [cloudState, setCloudState] = useState<CloudBackupState>({});
  const [showRestore, setShowRestore] = useState(false);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [restoreList, setRestoreList] = useState<CloudBackupListItem[]>([]);
  const [restorePending, setRestorePending] = useState<PendingCloudRestore | null>(null);
  const [mediaConfig, setMediaConfig] = useState<MediaMaintenanceConfig>(DEFAULT_MEDIA_MAINTENANCE_CONFIG);
  const [mediaState, setMediaState] = useState<MediaMaintenanceState>({});
  const [spaceStats, setSpaceStats] = useState<StorageCategoryStat[] | null>(null);
  const [spaceScanning, setSpaceScanning] = useState(false);
  const [spaceScanDetail, setSpaceScanDetail] = useState<string | null>(null);
  const [spaceClearPending, setSpaceClearPending] = useState<StorageCategoryStat | null>(null);
  const [spaceClearRange, setSpaceClearRange] = useState<number>(30);
  const [restorePendingNotice, setRestorePendingNotice] = useState(false);

  useEffect(() => {
    setCloudConfig(loadCloudBackupConfig());
    setCloudState(loadCloudBackupState());
    setDynamicImageRange(loadDynamicImageRange());
    setRestorePendingNotice(isRestorePending());
  }, []);

  useEffect(() => {
    setMediaConfig(loadMediaMaintenanceConfig());
    setMediaState(loadMediaMaintenanceState());
    const handleUpdate = () => setMediaState(loadMediaMaintenanceState());
    window.addEventListener("media-maintenance-updated", handleUpdate);
    return () => window.removeEventListener("media-maintenance-updated", handleUpdate);
  }, []);

  const runBackupNow = async () => {
    if (cloudBackingUp) return;
    setCloudBackingUp(true);
    try {
      saveCloudBackupConfig(cloudConfig);
      // Cloud uploads are chunked → large media is fine; always back up in full (incl. images).
      const result = await runCloudBackup(cloudConfig, { force: true, excludeMedia: false, onProgress: setCloudProgress });
      setCloudState(loadCloudBackupState());
      if (result.status === "anomaly") {
        onNotice?.("資料明顯變小，已存為待複核備份並保留之前的備份。");
      } else if (result.status === "skipped") {
        onNotice?.("資料沒有變化，已跳過本次備份。");
      } else {
        onNotice?.(`已備份：上傳 ${result.uploadedModules} 個模組，${formatBytes(result.totalBytes)}。`);
      }
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "備份失敗。");
      setCloudState(loadCloudBackupState());
    } finally {
      setCloudBackingUp(false);
      setCloudProgress(null);
    }
  };

  const [restoreError, setRestoreError] = useState("");
  const loadRestoreList = async () => {
    setRestoreLoading(true);
    setRestoreError("");
    try {
      saveCloudBackupConfig(cloudConfig);
      setRestoreList(await listCloudBackups(cloudConfig));
    } catch (error) {
      // 沒讀到不等於沒有備份：把原因留在清單的位置
      setRestoreError(connectionErrorText(error) ?? (error instanceof Error ? error.message : "讀取雲端備份列表失敗。"));
      setRestoreList([]);
    } finally {
      setRestoreLoading(false);
    }
  };

  const restoreTime = (createdAt: string) => formatTime(createdAt, restoreList.filter((item) => formatTime(item.createdAt) === formatTime(createdAt)).length > 1);

  const openRestore = () => {
    const next = !showRestore;
    setShowRestore(next);
    if (next) void loadRestoreList();
  };

  const confirmRestore = (pending: PendingCloudRestore) => runAction("恢復中", async () => {
    try {
      // Cloud restore is a recovery path: "merge" keeps extra local records, but
      // same-ID conflicts should still prefer the backup so partial/empty local
      // shells cannot block a complete cloud backup from coming back.
      const result = await restoreFromCloudManifest(cloudConfig, pending.item.name, { overwrite: true, onProgress: setCloudProgress });
      setRestorePending(null);
      setShowRestore(false);
      if (result.errors.length > 0) {
        console.warn("[DataManagement] cloud restore errors:", result.errors);
      }
      const restoredCount = result.added + result.overwritten;
      if (restoredCount === 0 && result.errors.length > 0) {
        throw new Error(`雲端恢復失敗：${describeImportErrors(result.errors)}`);
      }
      const errorDetails = result.errors.length > 0 ? `\n${describeImportErrors(result.errors)}` : "";
      setRestartNotice({
        title: result.errors.length > 0 ? "恢復部分完成，請把 App 完全關掉再重開" : "恢復完成，請把 App 完全關掉再重開",
        summary: `已從雲端恢復：新增 ${result.added}，覆蓋 ${result.overwritten}，跳過 ${result.skipped}。${errorDetails}`,
      });
    } finally {
      setCloudProgress(null);
    }
  });

  const updateCloud = (patch: Partial<CloudBackupConfig>) => {
    setCloudConfig((prev) => {
      const next = { ...prev, ...patch };
      saveCloudBackupConfig(next);
      return next;
    });
  };

  const updateMediaMaintenance = (enabled: boolean) => {
    const next = saveMediaMaintenanceConfig({ enabled });
    setMediaConfig(next);
  };

  const moduleChipItems = useMemo<ModuleChipItem[]>(
    () => DATA_MODULES.map((module) => ({ id: module.id, label: module.label })),
    [],
  );
  const pendingImportItems = useMemo<ModuleChipItem[]>(
    () => pendingImport?.manifest.modules.map((module) => ({
      id: module.id,
      label: module.label,
      meta: `${module.records} 項 · ${formatBytes(module.bytes)}`,
    })) ?? [],
    [pendingImport],
  );
  const reloadStats = async () => {
    const nextSnapshot = await inspectData();
    setSnapshot(nextSnapshot);
    setPersisted(nextSnapshot.storage?.persisted ?? null);
  };

  useEffect(() => {
    setPersistSupported(typeof navigator !== "undefined" && Boolean(navigator.storage?.persist));
    void reloadStats().catch((error) => {
      onNotice?.("讀取資料統計失敗。");
      console.warn("[DataManagement] inspect failed:", error);
    });
  }, [onNotice]);

  const runAction = async (label: string, action: () => Promise<string | void>) => {
    setBusy(label);
    try {
      const message = await action();
      if (message) onNotice?.(message);
      await reloadStats();
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "操作失敗，請稍後再試。");
      console.warn("[DataManagement] action failed:", error);
    } finally {
      setBusy(null);
      setRestorePendingNotice(isRestorePending());
    }
  };

  const handleExport = (moduleIds: DataModuleId[]) => {
    if (moduleIds.length === 0) {
      onNotice?.("請選擇要匯出的模組。");
      return;
    }
    const labels = moduleIds.map(moduleLabel).join("、");
    const dynamicImageDays = dynamicImageDaysFor(dynamicImageRange, cloudConfig.excludeMedia);
    setConfirmRequest({ type: "export", moduleIds, labels, dynamicImageDays });
  };

  const executeExport = (moduleIds: DataModuleId[], dynamicImageDays?: 3 | 7, excludeMedia = cloudConfig.excludeMedia) => runAction("匯出中", async () => {
    // 本地檔案帶上雲服務連線資訊：恢復後雲備份直接是通的，不用再走一遍部署
    const { blob, manifest, warnings } = await createBackupBlob(moduleIds, {
      excludeMedia,
      dynamicImageDays,
      includeCloudCredentials: true,
    });
    const note = manifest.mediaExcluded
      ? "（不含圖片/多媒體）"
      : manifest.dynamicImageDays
        ? `（動態圖片僅最近${manifest.dynamicImageDays}天，頭像與主題資源完整）`
        : "";
    // 匯出側不靜默：資料庫打不開 / 關鍵模組 0 記錄必須當面告知，
    // 否則使用者會帶著一個"看起來成功、實際缺整庫"的備份走（使用者實報踩坑）
    const warnNote = warnings.length > 0 ? `⚠️ ${warnings.join("；")}` : "";
    if (isIOSBrowser() || isAndroidBrowser()) {
      setExportCancelled(false);
      setPendingExport({ blob, manifest });
      return `備份檔案已生成：${manifest.modules.length} 個模組，${formatBytes(manifest.totalBytes)}${note}。請點「儲存備份檔案」。${warnNote}`;
    }
    await downloadBackupBlob(blob, manifest, { disableNativeShare: true });
    return `已匯出 ${manifest.modules.length} 個模組，${formatBytes(manifest.totalBytes)}${note}。${warnNote}`;
  });

  const savePendingExport = async () => {
    if (!pendingExport || exportSaving) return;
    setExportSaving(true);
    setExportCancelled(false);
    try {
      const useNativeShare = isIOSBrowser();
      const result = await downloadBackupBlob(pendingExport.blob, pendingExport.manifest, useNativeShare ? { nativeShareOnly: true } : { disableNativeShare: true });
      // 關掉分享面板＝沒有存：視窗留著，備份還在，可以再按一次
      if (result === "cancelled") {
        setExportCancelled(true);
        return;
      }
      setPendingExport(null);
      onNotice?.(useNativeShare ? "已交給系統。到「檔案」App 確認有 ai-phone-backup 開頭的檔案。" : "已開始下載備份檔案。");
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "無法開啟系統分享，請稍後再試。");
    } finally {
      setExportSaving(false);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    await runAction("讀取備份", async () => {
      const manifest = await readBackupManifest(file);
      setPendingImport({ file, manifest });
      setSelectedImportModules(manifest.modules.map((module) => module.id));
      return `已讀取備份：${manifest.modules.map((module) => module.label).join("、")}`;
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleImport = (overwrite = false) => {
    if (!pendingImport) {
      onNotice?.("請先選擇備份檔案。");
      return;
    }
    if (selectedImportModules.length === 0) {
      onNotice?.("請選擇要匯入的模組。");
      return;
    }
    const labels = selectedImportModules.map(moduleLabel).join("、");
    setConfirmRequest({ type: "import", moduleIds: selectedImportModules, labels, overwrite });
  };

  const executeImport = (moduleIds: DataModuleId[], overwrite = false, allowGaps = false) => runAction("匯入中", async () => {
    if (!pendingImport) return "請先選擇備份檔案。";
    let result: ImportResult;
    try {
      result = await importBackupBlob(pendingImport.file, moduleIds, { overwrite, allowGaps });
    } catch (error) {
      // 備份少了東西：什麼都還沒寫，讓使用者看過再決定
      if (!(error instanceof BackupIncompleteError)) throw error;
      setIncompleteImport({ moduleIds, overwrite, gaps: error.gaps });
      return;
    }
    const importedCount = result.added + result.overwritten;
    if (importedCount === 0 && result.errors.length > 0) {
      throw new Error(`匯入失敗：${describeImportErrors(result.errors)}`);
    }
    setPendingImport(null);
    const summary = `匯入完成：新增 ${result.added}，跳過 ${result.skipped}，覆蓋 ${result.overwritten}`;
    if (result.errors.length > 0) console.warn("[DataManagement] import errors:", result.errors);
    const errorNote = result.errors.length > 0 ? `\n${describeImportErrors(result.errors)}` : "";
    setRestartNotice({
      title: result.errors.length > 0 ? "匯入部分完成，請把 App 完全關掉再重開" : "匯入完成，請把 App 完全關掉再重開",
      summary: `${summary}。${errorNote}`,
    });
  });

  const handlePersist = () => runAction("申請保護", async () => {
    if (!navigator.storage?.persist) return "目前瀏覽器不支援持久化儲存申請。";
    const ok = await navigator.storage.persist();
    setPersisted(ok);
    return ok ? "已開啟瀏覽器持久化保護。" : "瀏覽器未授予持久化保護，可繼續使用檔案備份。";
  });

  const handlePersistToggle = (next: boolean) => {
    if (next) {
      void handlePersist();
      return;
    }
    void runAction("更新保護", async () => "瀏覽器不允許網頁主動關閉持久化保護，請在瀏覽器的網站設定中撤銷或清除網站資料。");
  };

  const handleClearSelected = () => {
    if (selectedClearModules.length === 0) {
      onNotice?.("請選擇要清理的模組。");
      return;
    }
    const labels = selectedClearModules.map(moduleLabel).join("、");
    setConfirmRequest({ type: "clear", moduleIds: selectedClearModules, labels });
  };

  const executeClearSelected = (moduleIds: DataModuleId[]) => runAction("清理中", async () => {
    const result = await clearModules(moduleIds);
    setSelectedClearModules([]);
    const errorNote = result.errors.length > 0 ? `，另有 ${result.errors.length} 個錯誤` : "";
    setRestartNotice({ title: "清理完成，請把 App 完全關掉再重開", summary: `已清理 ${result.removed} 項${errorNote}。`, cleared: true });
  });

  const executeMediaMaintenance = () => runAction("媒體清理中", async () => {
    const result = await runMediaMaintenance({ force: true });
    setMediaState(loadMediaMaintenanceState());
    return formatMediaMaintenanceResult(result);
  });

  const rescanStorageSpace = async (silent = false) => {
    if (spaceScanning) return;
    setSpaceScanning(true);
    if (!silent) setSpaceStats(null);
    try {
      const stats = await scanStorageSpace((detail) => setSpaceScanDetail(detail));
      setSpaceStats(stats);
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "掃描儲存佔用失敗。");
    } finally {
      setSpaceScanning(false);
      setSpaceScanDetail(null);
    }
  };

  const executeStorageClear = (categoryId: StorageCategoryId, label: string, keepDays?: number) => runAction("空間清理中", async () => {
    const result = await clearStorageCategory(categoryId, { keepDays });
    // 清理完成後自動重掃，讓列表反映真實佔用（不清空已展示的列表，避免閃爍）
    void rescanStorageSpace(true);
    return `已清理「${label}」${result.cleared} 項，釋放約 ${formatBytes(result.freedBytes)}。${result.failed ? `有 ${result.failed} 項沒刪成，還在手機裡，等一下再試。` : ""}`;
  });

  const executeOrphanThemeCleanup = () => runAction("孤兒素材清理中", async () => {
    const result = await cleanupOrphanThemeAssets();
    setMediaState(loadMediaMaintenanceState());
    if (result.deletedAssets === 0) return "沒有發現確定無引用的主題素材。";
    return `已刪除 ${result.deletedAssets} 個未引用主題素材，預計釋放 ${formatBytes(result.freedBytes)}。`;
  });

  const handleConfirmRequest = () => {
    if (!confirmRequest) return;
    const request = confirmRequest;
    setConfirmRequest(null);
    if (request.type === "export") {
      void executeExport(request.moduleIds, request.dynamicImageDays);
      return;
    }
    if (request.type === "import") {
      void executeImport(request.moduleIds, request.overwrite);
      return;
    }
    if (request.type === "media-maintenance") {
      void executeMediaMaintenance();
      return;
    }
    if (request.type === "orphan-theme") {
      void executeOrphanThemeCleanup();
      return;
    }
    void executeClearSelected(request.moduleIds);
  };

  return (
    <div className="page-menu data-management-menu" style={{ padding: 0 }}>
      <div className="data-section settings-section">
        <DataSectionTitle>匯出與匯入</DataSectionTitle>
        {restorePendingNotice && (
          <Alert variant="danger" role="alert" title="上次還原沒有跑完">已經寫進來的部分都在，其他還沒寫。請再匯入（或雲端恢復）一次同一份備份，不會重複。</Alert>
        )}
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">本機匯出·不含圖片/多媒體</span>
              <span className="menu-desc">只影響下面的「匯出備份」：去掉桌布、聊天圖、朋友圈圖和你加入的歌（還原後歌要重新加入），角色頭像會留著。檔案更小、匯出不卡。雲端備份已支援分片上傳，會完整備份圖片，不受此開關影響。</span>
            </div>
            <span className="menu-right">
              <Toggle checked={cloudConfig.excludeMedia} onChange={(checked) => updateCloud({ excludeMedia: checked })} />
            </span>
          </div>
          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">匯出模組</span>
              <span className="menu-desc">已選擇 {selectedExportModules.length} / {DATA_MODULES.length} 個模組</span>
            </div>
            <div className="menu-right data-inline-actions">
              <button type="button" className="ui-btn ui-btn-small ui-btn-outline" disabled={selectedExportModules.length === ALL_MODULE_IDS.length} onClick={() => setSelectedExportModules(ALL_MODULE_IDS)}>
                全選
              </button>
              <button type="button" className="ui-btn ui-btn-small ui-btn-outline" onClick={() => setSelectedExportModules(getLightModuleIds())}>
                輕量
              </button>
            </div>
          </div>
          <div className="data-chip-panel">
            <ModuleChipSelector
              items={moduleChipItems}
              selectedIds={selectedExportModules}
              onChange={setSelectedExportModules}
              ariaLabel="選擇匯出模組"
            />
          </div>
          <div className="menu-item data-readonly-item data-image-range-item">
            <div className="menu-label-group">
              <span className="menu-label">動態圖片備份範圍</span>
              <span className="menu-desc">限制聊天與朋友圈圖片的時間範圍；使用者/角色頭像、主題圖片、圖示和桌布始終完整保留。</span>
            </div>
            <div className="data-image-range-options" role="group" aria-label="動態圖片備份範圍">
              {([
                { value: "all", label: "全部" },
                { value: "7d", label: "最近7天" },
                { value: "3d", label: "最近3天" },
              ] as const).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`ui-btn data-image-range-button ${dynamicImageRange === option.value && !cloudConfig.excludeMedia ? "ui-btn-primary" : "ui-btn-outline"}`}
                  onClick={() => {
                    setDynamicImageRange(option.value);
                    saveDynamicImageRange(option.value);
                    if (cloudConfig.excludeMedia) updateCloud({ excludeMedia: false });
                  }}
                  disabled={Boolean(busy)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="data-menu-actions">
            <button type="button" className={`ui-btn ui-btn-primary ${busy === "匯出中" ? "is-busy" : ""}`} onClick={() => handleExport(selectedExportModules)} disabled={Boolean(busy)}>
              {busy === "匯出中" ? <><Loader2 size={16} className="animate-spin" /> 匯出中…</> : <><Download size={16} /> 匯出備份</>}
            </button>
            <button type="button" className={`ui-btn ui-btn-outline ${busy === "讀取備份" ? "is-busy" : ""}`} onClick={() => fileInputRef.current?.click()} disabled={Boolean(busy)}>
              {busy === "讀取備份" ? <><Loader2 size={16} className="animate-spin" /> 讀取中…</> : <><Upload size={16} /> 匯入備份</>}
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".aiphone,.zip,application/zip"
            className="hidden"
            onChange={(event) => void handleFileSelected(event.target.files?.[0])}
          />
        </div>
      </div>

      <div id="data-cloud-backup" className="data-section settings-section">
        <DataSectionTitle>雲端備份</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <SettingIcon icon={CloudUpload} color={BINDING_ACCENTS.api} />
            <div className="menu-label-group">
              <span className="menu-label">備份到你的 Supabase</span>
              <span className="menu-desc">雲端備份與恢復</span>
            </div>
          </div>

          <div className="data-cloud-form">
            <div className="flex items-center gap-3">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${isCloudBackupConfigured(cloudConfig) ? "bg-green-500" : "bg-black/20"}`} />
              <span className="menu-label flex-1">{isCloudBackupConfigured(cloudConfig) ? "已部署" : "未部署"}</span>
              <button
                type="button"
                className="ui-btn ui-btn-small ui-btn-outline shrink-0"
                onClick={() => window.dispatchEvent(new CustomEvent("settings-navigate", { detail: { page: "cloud" } }))}
              >
                {isCloudBackupConfigured(cloudConfig) ? "重新部署" : "去部署"}
              </button>
            </div>

            <div className="data-cloud-actions">
              <button
                type="button"
                className={`ui-btn ui-btn-primary ${cloudBackingUp ? "is-busy" : ""}`}
                onClick={() => void runBackupNow()}
                disabled={cloudBackingUp || !isCloudBackupConfigured(cloudConfig)}
              >
                {cloudBackingUp ? <><Loader2 size={16} className="animate-spin" /> 備份中…</> : <><CloudUpload size={16} /> 立即備份</>}
              </button>
              <button
                type="button"
                className="ui-btn ui-btn-outline"
                onClick={() => void openRestore()}
                disabled={cloudBackingUp || !isCloudBackupConfigured(cloudConfig)}
              >
                <CloudDownload size={16} /> {showRestore ? "收起" : "雲端恢復"}
              </button>
            </div>

            {cloudBackingUp && cloudProgress && (
              <div className="data-cloud-progress" role="status">
                <div className="data-cloud-progress-track">
                  <div className="data-cloud-progress-fill" style={{ width: `${Math.min(100, Math.round(cloudProgress.percent))}%` }} />
                </div>
                <span className="data-cloud-progress-text">{cloudProgress.detail} · {Math.round(cloudProgress.percent)}%</span>
              </div>
            )}

            {cloudState.lastCreatedAt && (
              <div className="data-cloud-status">
                上次備份：{formatTime(cloudState.lastCreatedAt)}
                {typeof cloudState.lastTotalBytes === "number" ? ` · ${formatBytes(cloudState.lastTotalBytes)}` : ""}
                {cloudState.lastResult === "anomaly" ? " · ⚠️ 待複核（資料異常變小）" : ""}
                {cloudState.lastResult === "skipped" ? " · 無變化已跳過" : ""}
              </div>
            )}
            {cloudState.lastResult === "error" && cloudState.lastError && (
              <Alert variant="danger" role="status">最近一次雲備份失敗：{cloudState.lastError}</Alert>
            )}

            {showRestore && (
              <div className="data-cloud-restore">
                <div className="data-cloud-status">恢復時會合併資料：同 ID 以雲端為準，本機額外資料會保留。</div>
                {busy === "恢復中" ? (
                  <div className="data-cloud-progress" role="status">
                    <div className="data-cloud-progress-track">
                      <div className="data-cloud-progress-fill" style={{ width: `${Math.min(100, Math.round(cloudProgress?.percent ?? 0))}%` }} />
                    </div>
                    <span className="data-cloud-progress-text">
                      {cloudProgress ? `${cloudProgress.detail} · ${Math.round(cloudProgress.percent)}%` : "正在從雲端恢復，請稍候…"}
                    </span>
                  </div>
                ) : restoreLoading ? (
                  <div className="data-cloud-status"><Loader2 size={14} className="animate-spin" /> 讀取雲端備份…</div>
                ) : restoreError ? (
                  <Alert variant="danger" role="alert">
                    讀不到雲端備份，備份還在不在現在看不出來。{restoreError}
                    <div style={{ marginTop: 8 }}>
                      <button type="button" className="ui-btn ui-btn-small ui-btn-outline" onClick={() => void loadRestoreList()}>再試一次</button>
                    </div>
                  </Alert>
                ) : restoreList.length === 0 ? (
                  <div className="data-cloud-status">雲端還沒有備份。</div>
                ) : (
                  <ul className="data-cloud-restore-list">
                    {restoreList.map((item) => (
                      <li key={item.name} className="data-cloud-restore-item">
                        <div className="menu-label-group">
                          <span className="menu-label">
                            {restoreTime(item.createdAt)}{item.error ? " · 清單損壞" : item.quarantine ? " · 待複核" : ""}
                          </span>
                          <span className="menu-desc">
                            {item.error ?? `${formatBytes(item.totalBytes)} · ${item.totalRecords} 項`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="ui-btn ui-btn-small ui-btn-outline"
                          onClick={() => setRestorePending({ item })}
                          disabled={Boolean(busy) || Boolean(item.error)}
                        >
                          恢復
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">自動備份</span>
              <span className="menu-desc">開啟後按間隔在背景自動備份。</span>
            </div>
            <span className="menu-right">
              <Toggle
                checked={cloudConfig.enabled}
                onChange={(checked) => updateCloud({ enabled: checked })}
                disabled={!isCloudBackupConfigured(cloudConfig)}
              />
            </span>
          </div>

          <div className="data-cloud-options">
            <label className="data-cloud-field">
              <span className="menu-desc ml-1">備份間隔</span>
              <Select
                value={String(cloudConfig.intervalHours)}
                onChange={(e) => updateCloud({ intervalHours: Number(e.target.value) })}
                disabled={!cloudConfig.enabled}
              >
                <option value="0.5">每 30 分鐘</option>
                <option value="1">每小時</option>
                <option value="6">每 6 小時</option>
                <option value="12">每 12 小時</option>
                <option value="24">每天</option>
              </Select>
            </label>
            <label className="data-cloud-field">
              <span className="menu-desc ml-1">保留份數</span>
              <Select
                value={String(cloudConfig.keepCount)}
                onChange={(e) => updateCloud({ keepCount: Number(e.target.value) })}
                disabled={!cloudConfig.enabled}
              >
                <option value="2">2 份</option>
                <option value="3">3 份</option>
              </Select>
            </label>
          </div>
        </div>
      </div>
      <div className="data-section settings-section">
        <DataSectionTitle>本機保護</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <SettingIcon icon={ShieldCheck} color={persisted ? BINDING_ACCENTS.embedding : BINDING_ACCENTS.regex} />
            <div className="menu-label-group">
              <span className="menu-label">瀏覽器持久化保護</span>
              <span className="menu-desc">{persistSupported ? persisted ? "已開啟；關閉需到瀏覽器網站設定中撤銷" : "降低被自動清理的機率，但不能替代備份" : "目前瀏覽器不支援持久化申請，請依賴檔案備份"}</span>
            </div>
            <span className="menu-right">
              <Toggle checked={Boolean(persisted)} onChange={handlePersistToggle} disabled={!persistSupported || Boolean(busy && !persisted)} />
            </span>
          </div>
        </div>
      </div>

      <div className="data-section settings-section">
        <DataSectionTitle>各類用量</DataSectionTitle>
        <div className="menu-group">
          {snapshot?.modules.length ? (
            <div className="menu-item data-readonly-item data-pie-item">
              <ModulePieChart modules={snapshot.modules} totalBytes={snapshot.totalBytes} />
            </div>
          ) : (
            <div className="menu-item data-readonly-item">
              <SettingIcon icon={Database} color={BINDING_ACCENTS.api} />
              <div className="menu-label-group">
                <span className="menu-label">正在統計</span>
                <span className="menu-desc">讀取本機儲存中</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="data-section settings-section">
        <DataSectionTitle>儲存空間</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <SettingIcon icon={HardDrive} color={BINDING_ACCENTS.api} />
            <div className="menu-label-group">
              <span className="menu-label">儲存空間佔用</span>
              <span className="menu-desc">
                {spaceScanning
                  ? (spaceScanDetail ?? "掃描中…")
                  : spaceStats
                    ? `共約 ${formatBytes(spaceStats.reduce((sum, item) => sum + item.bytes, 0))}，按內容類別列出，可單獨清理`
                    : "按圖片、語音、音樂等內容類別統計佔用，看得懂再清理"}
              </span>
            </div>
            <div className="menu-right data-inline-actions">
              <button
                type="button"
                className="ui-btn ui-btn-small ui-btn-outline"
                onClick={() => void rescanStorageSpace()}
                disabled={spaceScanning || Boolean(busy)}
              >
                {spaceScanning ? <Loader2 size={14} className="animate-spin" /> : spaceStats ? "重新掃描" : "掃描佔用"}
              </button>
            </div>
          </div>
          {spaceStats?.map((stat) => (
            <div key={stat.id} className="menu-item data-readonly-item">
              <div className="menu-label-group">
                <span className="menu-label">
                  {stat.label} · {formatBytes(stat.bytes)}{stat.count > 0 ? `（${stat.count} 項）` : ""}
                </span>
                <span className="menu-desc">{stat.description}</span>
              </div>
              <div className="menu-right data-inline-actions">
                <button
                  type="button"
                  className="ui-btn ui-btn-small ui-btn-outline"
                  onClick={() => {
                    setSpaceClearRange(30);
                    setSpaceClearPending(stat);
                  }}
                  disabled={Boolean(busy) || spaceScanning || (stat.bytes === 0 && stat.count === 0)}
                >
                  清理
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="data-section settings-section">
        <DataSectionTitle>媒體清理</DataSectionTitle>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <SettingIcon icon={Archive} color={CONTENT_APP_ACCENTS.moments} />
            <div className="menu-label-group">
              <span className="menu-label">圖片/多媒體檔案自動壓縮及清理</span>
              <span className="menu-desc">開啟後每天最多執行一次：4 天以上壓縮聊天、朋友圈、小紅書動態圖片；7 天以上清理聊天圖片、朋友圈/小紅書真實圖和本機音樂。桌布、圖示、dock、字型等常駐資源不納入自動清理。</span>
            </div>
            <span className="menu-right">
              <Toggle checked={mediaConfig.enabled} onChange={updateMediaMaintenance} disabled={Boolean(busy)} />
            </span>
          </div>
          <div className="menu-item data-readonly-item">
            <div className="menu-label-group">
              <span className="menu-label">清理狀態</span>
              <span className="menu-desc">
                {mediaState.lastRunAt ? `上次執行：${formatTime(mediaState.lastRunAt)}。` : "尚未執行。"}
                {mediaState.lastResult ? formatMediaMaintenanceResult(mediaState.lastResult) : ""}
                {mediaState.lastError ? ` 最近錯誤：${mediaState.lastError}` : ""}
              </span>
            </div>
          </div>
          <div className="data-menu-actions">
            <button
              type="button"
              className={`ui-btn ui-btn-primary ${busy === "媒體清理中" ? "is-busy" : ""}`}
              onClick={() => setConfirmRequest({ type: "media-maintenance" })}
              disabled={Boolean(busy)}
            >
              {busy === "媒體清理中" ? <><Loader2 size={16} className="animate-spin" /> 執行中…</> : <><Archive size={16} /> 立即執行</>}
            </button>
            <button
              type="button"
              className={`ui-btn ui-btn-outline ${busy === "孤兒素材清理中" ? "is-busy" : ""}`}
              onClick={() => setConfirmRequest({ type: "orphan-theme" })}
              disabled={Boolean(busy)}
            >
              {busy === "孤兒素材清理中" ? <><Loader2 size={16} className="animate-spin" /> 清理中…</> : <><Trash2 size={16} /> 清理未引用主題素材</>}
            </button>
          </div>
        </div>
      </div>


      {spaceClearPending && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!busy) setSpaceClearPending(null); }}>
          <div className="modal-dialog data-import-modal" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">清理{spaceClearPending.label}</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p className="menu-desc" style={{ marginBottom: 12 }}>
                目前佔用 {formatBytes(spaceClearPending.bytes)}（{spaceClearPending.count} 項）。{spaceClearPending.description}
              </p>
              {spaceClearPending.supportsKeepDays ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 8 }}>
                  {[
                    { value: 30, label: "清理 30 天前的內容", note: "最近 30 天的保留" },
                    { value: 7, label: "清理 7 天前的內容", note: "最近 7 天的保留" },
                    { value: 0, label: "全部清理", note: "該類內容全部刪除" },
                  ].map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className="ui-btn ui-btn-outline pick-one"
                      aria-pressed={spaceClearRange === option.value}
                      onClick={() => setSpaceClearRange(option.value)}
                    >
                      <Check size={16} strokeWidth={2} aria-hidden="true" />
                      <span>{option.label}<small>{option.note}</small></span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="menu-desc">該類別將整體清理。建議先做一次備份。</p>
              )}
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                type="button"
                className="ui-btn ui-btn-danger"
                style={{ width: "100%", whiteSpace: "nowrap" }}
                onClick={() => {
                  const stat = spaceClearPending;
                  setSpaceClearPending(null);
                  void executeStorageClear(stat.id, stat.label, stat.supportsKeepDays ? spaceClearRange : undefined);
                }}
                disabled={Boolean(busy)}
              >
                <Trash2 size={16} /> 確認清理
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => setSpaceClearPending(null)} disabled={Boolean(busy)}>取消</button>
            </div>
          </div>
        </div>
      )}

      {pendingExport && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!exportSaving) setPendingExport(null); }}>
          <div className="modal-dialog data-import-modal" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">儲存備份檔案</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p className="menu-desc" style={{ marginBottom: 12 }}>
                {pendingExport.manifest.modules.length} 個模組 · {formatBytes(pendingExport.manifest.totalBytes)}
                {pendingExport.manifest.mediaExcluded ? " · 不含圖片/多媒體" : ""}
                {pendingExport.manifest.dynamicImageDays ? ` · 動態圖片最近${pendingExport.manifest.dynamicImageDays}天` : ""}
              </p>
              <p className="menu-desc">
                {isIOSBrowser()
                  ? "iOS 需要從系統分享面板儲存備份檔案。請點選下方按鈕，然後選擇「儲存到檔案」。"
                  : "備份檔案已準備好。請點選下方按鈕下載檔案。"}
              </p>
              {pendingExport.manifest.mediaExcluded && <p className="menu-desc" style={{ marginTop: 12 }}>這份沒有圖片，也沒有你加入的歌。</p>}
              {exportCancelled && <p className="menu-desc" role="alert" style={{ marginTop: 12, color: "var(--c-danger)", opacity: 1 }}>還沒存到檔案。再按一次「分享/儲存檔案」，選「儲存到檔案」。</p>}
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => void savePendingExport()} disabled={exportSaving}>
                {exportSaving
                  ? <><Loader2 size={16} className="animate-spin" /> {isIOSBrowser() ? "開啟中…" : "下載中…"}</>
                  : isIOSBrowser()
                    ? <><Share2 size={16} /> 分享/儲存檔案</>
                    : <><Download size={16} /> 下載備份檔案</>}
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => setPendingExport(null)} disabled={exportSaving}>取消</button>
            </div>
          </div>
        </div>
      )}

      {pendingImport && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!busy) setPendingImport(null); }}>
          <div className="modal-dialog data-import-modal" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <h3 className="modal-title">匯入備份</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p className="menu-desc" style={{ marginBottom: 12 }}>
                {formatTime(pendingImport.manifest.createdAt)} · {formatBytes(pendingImport.manifest.totalBytes)}
                {pendingImport.manifest.mediaExcluded ? " · 不含圖片和歌" : ""}
                {pendingImport.manifest.dynamicImageDays ? ` · 動態圖片最近${pendingImport.manifest.dynamicImageDays}天` : ""}
              </p>
              <div className="data-inline-actions" style={{ marginBottom: 10 }}>
                <span className="menu-desc" style={{ marginRight: "auto" }}>選擇要匯入的模組（{selectedImportModules.length} / {pendingImportItems.length}）</span>
                <button type="button" className="ui-btn ui-btn-small ui-btn-outline" disabled={selectedImportModules.length === pendingImportItems.length} onClick={() => setSelectedImportModules(pendingImportItems.map((item) => item.id))}>全選</button>
                <button type="button" className="ui-btn ui-btn-small ui-btn-outline" onClick={() => setSelectedImportModules([])}>清空</button>
              </div>
              <div className="data-chip-panel">
                <ModuleChipSelector
                  items={pendingImportItems}
                  selectedIds={selectedImportModules}
                  onChange={setSelectedImportModules}
                  ariaLabel="選擇匯入模組"
                />
              </div>
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button type="button" className="ui-btn ui-btn-primary" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => handleImport(false)} disabled={Boolean(busy)}>
                {busy === "匯入中" ? <Loader2 size={16} className="animate-spin" /> : null} 合併匯入
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => handleImport(true)} disabled={Boolean(busy)}>
                {busy === "匯入中" ? <Loader2 size={16} className="animate-spin" /> : null} 覆蓋匯入
              </button>
              <button type="button" className="ui-btn ui-btn-outline" style={{ width: "100%", whiteSpace: "nowrap" }} onClick={() => setPendingImport(null)} disabled={Boolean(busy)}>取消</button>
            </div>
          </div>
        </div>
      )}

      <div className="data-section data-cleanup-section settings-section">
        <DataSectionTitle>分類清理</DataSectionTitle>
        <Alert variant="danger" role="note" title="危險操作">清理會刪除所選模組的本機資料。執行前請先匯出備份，誤刪後只能用備份檔案恢復。</Alert>
        <div className="menu-group">
          <div className="menu-item data-readonly-item">
            <SettingIcon icon={Trash2} color="#E5484D" />
            <div className="menu-label-group">
              <span className="menu-label">清理模組</span>
              <span className="menu-desc">已選擇 {selectedClearModules.length} / {DATA_MODULES.length} 個模組。清理不會自動備份，請先匯出</span>
            </div>
            <div className="menu-right data-inline-actions">
              <button type="button" className="ui-btn ui-btn-small ui-btn-outline" onClick={() => setSelectedClearModules([])}>
                取消勾選
              </button>
            </div>
          </div>
          <div className="data-chip-panel">
            <ModuleChipSelector
              items={moduleChipItems}
              selectedIds={selectedClearModules}
              onChange={setSelectedClearModules}
              ariaLabel="選擇清理模組"
            />
          </div>
          <div className="data-menu-actions data-menu-actions-single">
            <button type="button" className="ui-btn ui-btn-danger" onClick={handleClearSelected} disabled={Boolean(busy)}>
              <Trash2 size={16} /> 清理選中模組
            </button>
          </div>
        </div>
      </div>

      {confirmRequest && (
        <ConfirmDialog
          title={
            confirmRequest.type === "export"
              ? "確認匯出備份？"
              : confirmRequest.type === "import"
                ? confirmRequest.overwrite ? "確認覆蓋匯入？" : "確認合併匯入？"
                : confirmRequest.type === "media-maintenance"
                  ? "確認立即清理媒體？"
                  : confirmRequest.type === "orphan-theme"
                    ? "確認清理未引用主題素材？"
                    : "確認清理模組？"
          }
          message={
            confirmRequest.type === "export"
              ? `將匯出以下模組：${confirmRequest.labels}。${cloudConfig.excludeMedia ? "不含圖片和歌的話，還原後桌布、貼文圖和歌會是空的；一起匯出的檔案會大很多，要等比較久。" : confirmRequest.dynamicImageDays ? `聊天與朋友圈動態圖片僅包含最近${confirmRequest.dynamicImageDays}天，頭像與主題資源完整保留。` : "本次包含全部圖片/多媒體。"}${cloudConfig.excludeMedia ? "" : "是否繼續？"}`
              : confirmRequest.type === "import"
                ? confirmRequest.overwrite
                  ? `覆蓋匯入會用備份中的資料覆蓋已選模組：${confirmRequest.labels}。${pendingImport?.manifest.mediaExcluded || pendingImport?.manifest.dynamicImageDays ? "這份備份沒有帶齊圖片，手機上原有的圖片會留著。" : ""}建議先匯出目前資料。是否繼續？`
                  : `將合併匯入以下模組：${confirmRequest.labels}。列表型資料同一筆以備份為準；長期記憶以手機上現在的為準，只補進缺少的。換新手機或重裝，想完全照備份還原請用「覆蓋匯入」。是否繼續？`
                : confirmRequest.type === "media-maintenance"
                  ? "將按規則壓縮/清理過期動態媒體：4 天以上壓縮圖片，7 天以上清理聊天圖片、朋友圈/小紅書真實圖和本機音樂，並清理確定無引用的舊主題素材。桌布、圖示、dock、字型等仍在引用的常駐資源不會刪除。是否繼續？"
                  : confirmRequest.type === "orphan-theme"
                    ? "將掃描目前仍被引用的主題素材，只刪除確定無引用的舊圖片、舊字型、舊 dock、舊圖示皮膚等素材。是否繼續？"
                    : `會從這台裝置刪掉：${confirmRequest.labels}。清理不會自動備份，刪掉後只能用自己匯出的備份檔還原。`
          }
          icon={confirmRequest.type === "export" ? Download : confirmRequest.type === "import" ? Upload : confirmRequest.type === "media-maintenance" ? Archive : AlertTriangle}
          variant={confirmRequest.type === "clear" || confirmRequest.type === "media-maintenance" || confirmRequest.type === "orphan-theme" || (confirmRequest.type === "import" && confirmRequest.overwrite) ? "danger" : "action"}
          confirmLabel={
            confirmRequest.type === "export"
              ? cloudConfig.excludeMedia ? "不含圖片和歌" : "確認匯出"
              : confirmRequest.type === "import"
                ? confirmRequest.overwrite ? "確認覆蓋" : "確認匯入"
                : confirmRequest.type === "media-maintenance"
                  ? "立即執行"
                  : "確認清理"
          }
          extraAction={confirmRequest.type === "export" && cloudConfig.excludeMedia ? { label: "連圖片和歌一起匯出", onClick: () => { setConfirmRequest(null); void executeExport(confirmRequest.moduleIds, undefined, false); } } : confirmRequest.type === "clear" ? { label: "先匯出備份", onClick: () => handleExport(confirmRequest.moduleIds) } : undefined}
          onConfirm={handleConfirmRequest}
          onCancel={() => setConfirmRequest(null)}
        />
      )}

      {incompleteImport && (
        <ConfirmDialog
          title="這份備份少了內容"
          message={`${describeBackupGaps(incompleteImport.gaps)}。手機上的資料還沒有變動，建議換一份完整的備份。`}
          icon={AlertTriangle}
          variant="danger"
          cancelLabel="先不匯入"
          confirmLabel="照樣匯入"
          onConfirm={() => { const again = incompleteImport; setIncompleteImport(null); void executeImport(again.moduleIds, again.overwrite, true); }}
          onCancel={() => setIncompleteImport(null)}
        />
      )}

      {restorePending && (
        <ConfirmDialog
          title="確認從雲端恢復？"
          message={`將把 ${restoreTime(restorePending.item.createdAt)} 這份雲端備份合併到本機資料；本機沒有的資料會新增，同 ID 資料以雲端為準，本機額外資料會保留。建議先「立即備份」目前資料。是否繼續？`}
          icon={CloudDownload}
          variant="action"
          confirmLabel="確認恢復"
          onConfirm={() => { const pending = restorePending; setRestorePending(null); if (pending) void confirmRestore(pending); }}
          onCancel={() => setRestorePending(null)}
        />
      )}

      {/* 不給遮罩掛 onClick：這條必須讓使用者顯式選一個，誤觸關掉就等於沒提示過。 */}
      {restartNotice && (
        <div className="modal-overlay" data-ui="modal">
          <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <div className="ui-icon-circle"><RotateCcw size={20} /></div>
              <h3 className="modal-title">{restartNotice.title}</h3>
            </div>
            <div className="modal-body" data-ui="modal-body" style={{ textAlign: "left", width: "100%" }}>
              <p style={{ whiteSpace: "pre-line" }}>{buildRestartMessage(restartNotice)}</p>
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                type="button"
                className="ui-btn ui-btn-primary"
                style={{ width: "100%", whiteSpace: "nowrap" }}
                onClick={() => { void waitForWrites(15_000).finally(() => window.location.reload()); }}
              >
                <RotateCcw size={16} /> 立即重新開啟
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
