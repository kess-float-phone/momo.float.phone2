"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileJson,
  HardDrive,
  ImageIcon,
  Info,
  Layers,
  Pencil,
  PackageCheck,
  RefreshCw,
  Search,
  LoaderCircle,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { customAppGlyphPath } from "@/components/icon-glyph";

import { connectionErrorText } from "@/lib/connection-error-text";
import { CUSTOM_APP_CREATOR_GUIDE_MD } from "@/lib/custom-app-creator-guide";
import { permissionLabelWithContext } from "@/lib/custom-app-permission-labels";
import { submitContentReport } from "@/lib/moderation-client";
import {
  fetchCustomAppMarketItems,
  fetchMyCustomAppMarketItems,
  deleteCustomAppMarketItem,
  publishCustomAppMarketItem,
  recordCustomAppInstall,
  updateCustomAppMarketItem,
  uploadCustomAppPackageAsset,
  validateCustomAppMarketItem,
} from "@/lib/custom-app-market-client";
import type { CustomAppMarketItem } from "@/lib/custom-app-market-types";
import { buildMarketItemByAppId, classifyInstalledApp, linkedOwnMarketItem } from "@/lib/custom-app-ownership";
import {
  applyCustomAppRegistrationsAsync,
  formatCustomAppRegistrationRemovalSummary,
  formatCustomAppRegistrationSummary,
  removeCustomAppRegistrationsAsync,
} from "@/lib/custom-app-registration";
import {
  CUSTOM_APPS_UPDATED_EVENT,
  installCustomAppAsync,
  loadCustomAppPackage,
  loadInstalledCustomApps,
  loadSingleHtmlCustomApp,
  normalizeCustomAppManifestId,
  saveInstalledCustomApps,
  uninstallCustomAppAsync,
  getCustomAppIconStyle,
  setCustomAppIconStyle,
  type CustomAppIconStyle,
} from "@/lib/custom-app-storage";
import type { CustomAppManifest, CustomAppPermission, CustomAppResourceDeclarations, InstalledCustomApp } from "@/lib/custom-app-types";
import { createCustomAppPackageFile } from "@/lib/custom-app-package";
import { downloadFile } from "@/lib/download-utils";
import {
  loadCustomAppMarketPackageApp,
  newestCustomAppMarketItem,
  isCustomAppMarketItemNewerThanInstalled,
  updateInstalledCustomAppFromMarket as updateInstalledCustomAppFromMarketPackage,
} from "@/lib/custom-app-market-update";

type AppMarketAppProps = {
  onClose: () => void;
  onOpenCustomApp: (appId: string) => void;
  onInstallToDesktop: (app: InstalledCustomApp) => void;
  onNotice?: (message: string) => void;
  launchContext?: Record<string, unknown> | null;
};

type AppMarketTab = "discover" | "installed" | "create";

type ManualUploadFiles = {
  manifest: File | null;
  entry: File | null;
  icon: File | null;
  presets: File | null;
  regex: File | null;
  worldBooks: File | null;
  bindings: File | null;
  assets: File[];
};

const EMPTY_MANUAL_FILES: ManualUploadFiles = {
  manifest: null,
  entry: null,
  icon: null,
  presets: null,
  regex: null,
  worldBooks: null,
  bindings: null,
  assets: [],
};

const DECLARATION_FILES = [
  { file: "presets.json", label: "預設", icon: Layers },
  { file: "regex.json", label: "正則", icon: Sparkles },
  { file: "worldbooks.json", label: "世界書", icon: FileJson },
  { file: "bindings.json", label: "預設綁定", icon: CheckCircle2 },
] as const;

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}

function formatPackageSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "未知大小";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function normalizePackagePath(value: string, fallback: string): string {
  const text = (value || fallback).replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").trim();
  return text || fallback;
}

function resourceKeyForPath(path: string): keyof CustomAppResourceDeclarations | null {
  const file = path.split("/").pop()?.toLowerCase() ?? "";
  if (file === "presets.json") return "presets";
  if (file === "regex.json" || file === "regexes.json") return "regexes";
  if (file === "worldbook.json" || file === "worldbooks.json") return "worldBooks";
  if (file === "bindings.json") return "bindings";
  if (file === "tools.json") return "tools";
  if (file === "voices.json") return "voices";
  return null;
}

function appendResourcePath(resources: CustomAppResourceDeclarations, key: keyof CustomAppResourceDeclarations, path: string): void {
  const current = resources[key] ?? [];
  if (!current.includes(path)) resources[key] = [...current, path];
}

function replaceResourcePath(resources: CustomAppResourceDeclarations, key: keyof CustomAppResourceDeclarations, path: string): void {
  resources[key] = path ? [path] : [];
}

function normalizeManualResources(value: unknown): CustomAppResourceDeclarations {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value as CustomAppResourceDeclarations : {};
  return {
    presets: [...(record.presets ?? [])],
    regexes: [...(record.regexes ?? [])],
    worldBooks: [...(record.worldBooks ?? [])],
    bindings: [...(record.bindings ?? [])],
    tools: [...(record.tools ?? [])],
    voices: [...(record.voices ?? [])],
    assets: [...(record.assets ?? [])],
  };
}

function appWithVersion(app: InstalledCustomApp, versionInput: string): InstalledCustomApp {
  const version = versionInput.trim() || app.version || "1.0.0";
  return {
    ...app,
    version,
    manifest: {
      ...app.manifest,
      version,
      permissions: app.permissions,
    },
  };
}

function bytesFromDataUrl(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return new Uint8Array();
  const meta = dataUrl.slice(0, comma).toLowerCase();
  const payload = dataUrl.slice(comma + 1);
  if (meta.includes(";base64")) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  return new TextEncoder().encode(decodeURIComponent(payload));
}

function resourcePathsForKey(resources: CustomAppResourceDeclarations, key: keyof CustomAppResourceDeclarations): string[] {
  return (resources[key] ?? []).map(path => normalizePackagePath(path, path)).filter(Boolean);
}

function findAssetPath(app: InstalledCustomApp | null, filename: string): string {
  if (!app) return "";
  const lower = filename.toLowerCase();
  return Object.values(app.assets).find(asset => asset.path.toLowerCase() === lower)?.path ?? "";
}

function existingDeclarationPath(
  app: InstalledCustomApp | null,
  manifest: CustomAppManifest | undefined,
  key: keyof CustomAppResourceDeclarations,
  fallback: string,
): string {
  const fromManifest = manifest ? resourcePathsForKey(normalizeManualResources(manifest.resources), key)[0] : "";
  return fromManifest || findAssetPath(app, fallback);
}

function existingOtherAssetPaths(app: InstalledCustomApp | null, manifest: CustomAppManifest | undefined): string[] {
  const resources = normalizeManualResources(manifest?.resources);
  const reserved = new Set([
    "manifest.json",
    normalizePackagePath(manifest?.entry || "index.html", "index.html"),
    normalizePackagePath(manifest?.icon || "icon.png", "icon.png"),
    "presets.json",
    "regex.json",
    "worldbooks.json",
    "bindings.json",
    ...resourcePathsForKey(resources, "presets"),
    ...resourcePathsForKey(resources, "regexes"),
    ...resourcePathsForKey(resources, "worldBooks"),
    ...resourcePathsForKey(resources, "bindings"),
  ].map(path => path.toLowerCase()));
  const paths = new Set<string>();
  for (const path of resourcePathsForKey(resources, "assets")) {
    const normalized = normalizePackagePath(path, path);
    if (normalized && !reserved.has(normalized.toLowerCase())) paths.add(normalized);
  }
  if (app) {
    for (const asset of Object.values(app.assets)) {
      const normalized = normalizePackagePath(asset.path, asset.path);
      if (normalized && !reserved.has(normalized.toLowerCase())) paths.add(normalized);
    }
  }
  return Array.from(paths);
}

function fileSlotLabel(selected: File | null, existingPath: string, fallback: string, loading = false): string {
  if (selected) return selected.name;
  if (existingPath) return `目前：${existingPath}`;
  if (loading) return "正在讀取線上檔案…";
  return fallback;
}

function assetSlotLabel(selected: File[], existingPaths: string[], fallback: string, loading = false): string {
  if (selected.length > 0) return `${selected.length} 個檔案`;
  if (existingPaths.length > 0) {
    const preview = existingPaths.slice(0, 2).join("、");
    return existingPaths.length > 2 ? `目前：${existingPaths.length} 個資源 · ${preview}…` : `目前：${preview}`;
  }
  if (loading) return "正在讀取線上檔案…";
  return fallback;
}

function appNameFromEntryPath(path: string): string {
  const filename = path.split("/").pop() || "custom-app";
  return filename.replace(/\.[^.]+$/, "").trim() || "custom-app";
}

async function createPackageFileFromApp(app: InstalledCustomApp): Promise<File> {
  return createCustomAppPackageFile(app);
}

function statusLabel(status: CustomAppMarketItem["reviewStatus"]): string {
  if (status === "approved") return "已上架";
  if (status === "rejected") return "未通過";
  return "待上架";
}

function hasDeclaration(app: InstalledCustomApp | null, filename: string): boolean {
  if (!app) return false;
  return Object.values(app.assets).some(asset => asset.path.toLowerCase() === filename.toLowerCase());
}

function declarationCount(app: InstalledCustomApp | null): number {
  return DECLARATION_FILES.filter(item => hasDeclaration(app, item.file)).length;
}

// 沒傳圖示的 APP:按名字雜湊穩定地選一個 mdi 字形——和桌面圖示同一套形狀體系,
// 同一個 APP 在市場/桌面/已安裝各處字形一致;顏色沿用市場頁原來的統一藍,不花哨。
function AppIcon({ iconDataUrl, seed = "", className = "" }: {
  iconDataUrl?: string;
  seed?: string;
  className?: string;
}) {
  if (iconDataUrl) {
    return (
      <span className={`app-market-app-icon ${className}`}>
        <img src={iconDataUrl} alt="" />
      </span>
    );
  }
  return (
    <span className={`app-market-app-icon ${className}`}>
      <svg viewBox="0 0 24 24" style={{ width: "58%", height: "58%" }} aria-hidden>
        <path d={customAppGlyphPath(seed)} fill="currentColor" />
      </svg>
    </span>
  );
}

export function AppMarketApp({ onClose, onOpenCustomApp, onInstallToDesktop, onNotice, launchContext }: AppMarketAppProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const repackInputRef = useRef<HTMLInputElement | null>(null);
  const manualLoadSeqRef = useRef(0);
  const consumedLaunchTargetRef = useRef("");
  const [tab, setTab] = useState<AppMarketTab>("discover");
  const [apps, setApps] = useState<InstalledCustomApp[]>(() => loadInstalledCustomApps());
  const [marketApps, setMarketApps] = useState<CustomAppMarketItem[]>([]);
  const [myMarketApps, setMyMarketApps] = useState<CustomAppMarketItem[]>([]);
  // 市場資料是否至少完成過一輪拉取:沒完成前不能做"本地測試"歸類——老版安裝
  // (無 marketItemId 標記)要靠市場資料排除,資料沒到就歸類會把別人釋出的 APP
  // 漏進本地測試,給非創作者暴露換包/編輯入口
  const [marketReady, setMarketReady] = useState(false);
  const [pendingApp, setPendingApp] = useState<InstalledCustomApp | null>(null);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [selectedMarketApp, setSelectedMarketApp] = useState<CustomAppMarketItem | null>(null);
  const [selectedInstalledApp, setSelectedInstalledApp] = useState<InstalledCustomApp | null>(null);
  const [marketEditTarget, setMarketEditTarget] = useState<CustomAppMarketItem | null>(null);
  // 本地測試 APP 的"編輯"目標：儲存時按它的執行時 id 原地替換（資料保留，僅本地）
  const [localEditTarget, setLocalEditTarget] = useState<InstalledCustomApp | null>(null);
  // 本地測試「換包」目標：點按鈕直接彈系統檔案選擇器（與已釋出換包一致），選完即原地替換（僅本地，不影響市場版）
  const [repackTarget, setRepackTarget] = useState<InstalledCustomApp | null>(null);
  // 本地測試「釋出」來源：置位時檢查彈窗只有 取消+釋出/提交更新 兩鍵（內容已在本機，無需再選本機測試）
  const [localPublishSource, setLocalPublishSource] = useState<InstalledCustomApp | null>(null);
  const [confirmMarketDelete, setConfirmMarketDelete] = useState<CustomAppMarketItem | null>(null);
  const [publishVersion, setPublishVersion] = useState("");
  const [publishChangelog, setPublishChangelog] = useState("");
  const [manualFiles, setManualFiles] = useState<ManualUploadFiles>(EMPTY_MANUAL_FILES);
  const [manualFileInputKey, setManualFileInputKey] = useState(0);
  const [manualExistingApp, setManualExistingApp] = useState<InstalledCustomApp | null>(null);
  const [manualExistingLoading, setManualExistingLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [marketBusy, setMarketBusy] = useState(false);
  const [reportTarget, setReportTarget] = useState<CustomAppMarketItem | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportedMarketAppIds, setReportedMarketAppIds] = useState<Record<string, boolean>>({});
  const [marketRefreshing, setMarketRefreshing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [updatingInstalledId, setUpdatingInstalledId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [errorDialog, setErrorDialog] = useState<{ title: string; message: string } | null>(null);
  const [marketError, setMarketError] = useState("");
  const [installedActionError, setInstalledActionError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<InstalledCustomApp | null>(null);
  const [creatorGuideOpen, setCreatorGuideOpen] = useState(false);
  const [manualBuilderOpen, setManualBuilderOpen] = useState(false);
  const marketRefreshCountRef = useRef(0);

  const installedById = useMemo(() => new Map(apps.map(app => [app.id, app])), [apps]);
  const marketItemByAppId = useMemo(
    () => buildMarketItemByAppId(marketApps, myMarketApps),
    [marketApps, myMarketApps],
  );
  // 歸類與"自己條目"匹配邏輯統一收攏在 lib/custom-app-ownership（小坊版權護欄共用同一實現）
  function linkedMarketItemFor(app: InstalledCustomApp): CustomAppMarketItem | null {
    return linkedOwnMarketItem(app, myMarketApps);
  }

  // "本地測試"= 創作者的工作副本：純本地匯入的 APP（未上架），加上和自己市場釋出關聯的副本（已上架，
  // 含從市場安裝回來的自己的 APP）。別人釋出、從市場安裝的絕不進來——不能對他人內容提供編輯/換包/釋出。
  const localTestEntries = useMemo(() => {
    // 市場資料沒到位前不歸類:此時無法排除老版安裝的別人 APP,寧可先空著
    if (!marketReady) return [];
    const entries: Array<{ app: InstalledCustomApp; linkedItem: CustomAppMarketItem | null }> = [];
    for (const app of apps) {
      // others（別人釋出、從市場安裝的副本）絕不進本地測試——不能對他人內容提供編輯/換包/釋出
      if (classifyInstalledApp(app, { myItems: myMarketApps, itemByAppId: marketItemByAppId }) === "others") continue;
      entries.push({ app, linkedItem: linkedMarketItemFor(app) });
    }
    return entries;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apps, myMarketApps, marketItemByAppId, marketReady]);

  // 老版安裝的市場 APP 沒有 marketItemId 標記,每次進場都得等市場資料才能歸類。
  // 首輪市場資料到位後把能對上號的安裝記錄回填標記,一次持久化,之後進場瞬間
  // 就能本地判定(也順帶讓老安裝吃到市場更新檢查)。
  useEffect(() => {
    if (!marketReady || marketItemByAppId.size === 0) return;
    const current = loadInstalledCustomApps();
    let changed = false;
    const next = current.map(app => {
      if (app.marketItemId) return app;
      const item = marketItemByAppId.get(app.id);
      if (!item) return app;
      changed = true;
      return { ...app, marketItemId: item.id };
    });
    if (changed) {
      saveInstalledCustomApps(next);
      refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketReady, marketItemByAppId]);
  const filteredMarketApps = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return marketApps;
    return marketApps.filter(item => [
      item.name,
      item.authorName,
      item.description ?? "",
      item.appId,
    ].some(value => value.toLowerCase().includes(keyword)));
  }, [marketApps, query]);

  const refresh = () => setApps(loadInstalledCustomApps());

  function showErrorDialog(message: unknown, title = "操作失敗") {
    const text = message instanceof Error ? message.message : String(message || "請稍後再試。");
    setErrorDialog({ title, message: text });
  }

  function refreshCurrentView() {
    refresh();
    void refreshMarket(600);
  }

  async function refreshMarket(minSpinMs = 0) {
    marketRefreshCountRef.current += 1;
    setMarketRefreshing(true);
    const startedAt = Date.now();
    setMarketBusy(true);
    setMarketError("");
    try {
      const [publicApps, ownApps] = await Promise.all([
        fetchCustomAppMarketItems(),
        fetchMyCustomAppMarketItems(),
      ]);
      setMarketApps(publicApps);
      setMyMarketApps(ownApps);
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : String(err));
    } finally {
      // 手動重新整理太快回來時轉圈一閃即逝，看起來像沒反應：至少轉一下
      const wait = minSpinMs - (Date.now() - startedAt);
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      setMarketBusy(false);
      marketRefreshCountRef.current = Math.max(0, marketRefreshCountRef.current - 1);
      if (marketRefreshCountRef.current === 0) setMarketRefreshing(false);
      // 失敗也放行(回到舊行為),否則離線時創作者的本地測試區會被永遠鎖空
      setMarketReady(true);
    }
  }

  useEffect(() => {
    const handler = () => refresh();
    window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
    return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
  }, []);

  useEffect(() => {
    void refreshMarket();
  }, []);

  // 雲端市場同步失敗改為一次性彈窗（同一條錯誤本次只彈一次），不再常駐橫幅——自部署無雲端時介面保持乾淨
  const dismissedMarketErrorRef = useRef("");
  useEffect(() => {
    if (marketError && dismissedMarketErrorRef.current !== marketError) {
      dismissedMarketErrorRef.current = marketError;
      setErrorDialog({ title: "雲端市場同步失敗", message: marketError });
    }
  }, [marketError]);

  useEffect(() => {
    setInstalledActionError("");
  }, [selectedInstalledApp?.id]);

  // 桌面圖示樣式編輯（詳情彈窗圖示下方入口）
  const [iconStyleEditorOpen, setIconStyleEditorOpen] = useState(false);
  const [selectedIconStyle, setSelectedIconStyle] = useState<CustomAppIconStyle>("cover");
  useEffect(() => {
    setIconStyleEditorOpen(false);
    if (selectedInstalledApp) setSelectedIconStyle(getCustomAppIconStyle(selectedInstalledApp.id));
  }, [selectedInstalledApp?.id]);

  function chooseIconStyle(style: CustomAppIconStyle) {
    if (!selectedInstalledApp) return;
    setCustomAppIconStyle(selectedInstalledApp.id, style);
    setSelectedIconStyle(style);
    setIconStyleEditorOpen(false);
    onNotice?.(style === "global" ? "桌面圖示已改為跟隨全域樣式" : "桌面圖示已恢復為上傳圖示");
  }

  useEffect(() => {
    const targetId = typeof launchContext?.selectedInstalledAppId === "string"
      ? launchContext.selectedInstalledAppId.trim()
      : "";
    if (!targetId) {
      consumedLaunchTargetRef.current = "";
      return;
    }
    if (consumedLaunchTargetRef.current === targetId) return;
    const installed = apps.find(app => app.id === targetId);
    if (!installed) return;
    consumedLaunchTargetRef.current = targetId;
    setTab("installed");
    setSelectedInstalledApp(installed);
  }, [apps, launchContext?.selectedInstalledAppId]);

  function openImporter() {
    setMarketEditTarget(null);
    setLocalEditTarget(null);
    setTab("create");
    fileRef.current?.click();
  }

  async function copyCreatorGuide() {
    try {
      await navigator.clipboard.writeText(CUSTOM_APP_CREATOR_GUIDE_MD);
      onNotice?.("製作說明已複製");
    } catch {
      onNotice?.("複製失敗，請手動選擇文本複製");
    }
  }

  function updateManualFile(field: keyof ManualUploadFiles, files: FileList | null) {
    if (field === "assets") {
      setManualFiles(current => ({ ...current, assets: files ? Array.from(files) : [] }));
      return;
    }
    setManualFiles(current => ({ ...current, [field]: files?.[0] ?? null }));
  }

  function resetManualFiles() {
    setManualFiles(EMPTY_MANUAL_FILES);
    setManualFileInputKey(current => current + 1);
  }

  function closeManualBuilder() {
    if (busy) return;
    manualLoadSeqRef.current += 1;
    setManualBuilderOpen(false);
    setManualExistingApp(null);
    setManualExistingLoading(false);
  }

  // 匯出本地 APP 為市場同款 zip 包（blob 下載，不觸發頁面重新整理），可發給別人從市場「上傳匯入」
  async function exportLocalApp(app: InstalledCustomApp) {
    try {
      const file = await createCustomAppPackageFile(app);
      await downloadFile(file, file.name);
      onNotice?.(`已匯出「${app.name}」安裝包`);
    } catch (err) {
      showErrorDialog(err, "匯出失敗");
    }
  }

  // 已釋出 APP 直接匯出安裝包：拉線上包還原後打包下載，不經過編輯器
  async function exportMarketApp(item: CustomAppMarketItem) {
    setBusy(true);
    try {
      const app = await loadCustomAppMarketPackageApp(item);
      const file = await createCustomAppPackageFile(app);
      await downloadFile(file, file.name);
      onNotice?.(`已匯出「${item.name}」安裝包`);
    } catch (err) {
      showErrorDialog(err, "匯出失敗");
    } finally {
      setBusy(false);
    }
  }

  // 編輯本地測試 APP：直接以本機安裝的包為底稿開啟單檔案編輯器，不用下載線上包
  function openLocalManualBuilder(app: InstalledCustomApp) {
    manualLoadSeqRef.current += 1;
    setLocalEditTarget(app);
    setMarketEditTarget(null);
    setPendingApp(null);
    setSourceFile(null);
    setManualFiles(EMPTY_MANUAL_FILES);
    setManualExistingApp(app);
    setManualExistingLoading(false);
    setPublishVersion(app.version);
    setPublishChangelog("");
    setManualBuilderOpen(true);
    setManualFileInputKey(current => current + 1);
  }

  function openManualBuilder(item?: CustomAppMarketItem) {
    const loadSeq = manualLoadSeqRef.current + 1;
    manualLoadSeqRef.current = loadSeq;
    setMarketEditTarget(item ?? null);
    setLocalEditTarget(null);
    setPendingApp(null);
    setSourceFile(null);
    setManualFiles(EMPTY_MANUAL_FILES);
    setManualExistingApp(null);
    setManualExistingLoading(Boolean(item));
    setPublishVersion(item?.version ?? "");
    setPublishChangelog(item?.changelog ?? "");
    setManualBuilderOpen(true);
    setManualFileInputKey(current => current + 1);
    if (item) {
      void loadCustomAppMarketPackageApp(item)
        .then(app => {
          if (manualLoadSeqRef.current !== loadSeq) return;
          setManualExistingApp(app);
        })
        .catch(err => {
          if (manualLoadSeqRef.current !== loadSeq) return;
          showErrorDialog(err instanceof Error ? `讀取線上包失敗：${err.message}` : `讀取線上包失敗：${String(err)}`);
        })
        .finally(() => {
          if (manualLoadSeqRef.current === loadSeq) setManualExistingLoading(false);
        });
    }
  }

  function startMarketPackageUpdate(item: CustomAppMarketItem) {
    setMarketEditTarget(item);
    setLocalEditTarget(null);
    setPendingApp(null);
    setSourceFile(null);
    setPublishVersion(item.version);
    setPublishChangelog("");
    setManualFiles(EMPTY_MANUAL_FILES);
    setTab("create");
    fileRef.current?.click();
  }

  function cancelMarketUpdate() {
    setMarketEditTarget(null);
    setLocalPublishSource(null);
    setPendingApp(null);
    setSourceFile(null);
    setPublishVersion("");
    setPublishChangelog("");
  }

  function suggestNextVersion(version: string): string {
    const match = version.trim().match(/^(.*?)(\d+)$/);
    if (!match) return version;
    return `${match[1]}${Number(match[2]) + 1}`;
  }

  // 本地測試「釋出」：無關聯市場版 → 首次釋出；有關聯 → 提交更新（版本號自動 +1，可改）。
  // 兩種情況共用同一個檢查彈窗，內容直接取本機副本，不用重新上傳包。
  function startLocalPublish(app: InstalledCustomApp, linkedItem: CustomAppMarketItem | null) {
    setMarketEditTarget(linkedItem);
    setLocalEditTarget(null);
    setSourceFile(null);
    setManualFiles(EMPTY_MANUAL_FILES);
    setPublishChangelog("");
    setPublishVersion(linkedItem ? suggestNextVersion(linkedItem.version) : app.version);
    setLocalPublishSource(app);
    setPendingApp(app);
  }

  // 本地測試「換包」：與已釋出換包一致，點按鈕直接彈系統檔案選擇器，選完即按原
  // 執行時 id 原地替換（資料、桌面圖示都在，僅本地）——不走"新安裝"那套 id 邏輯，
  // 避免誤替換別的同名 APP。
  function startRepack(app: InstalledCustomApp) {
    setRepackTarget(app);
    repackInputRef.current?.click();
  }

  async function confirmRepack(target: InstalledCustomApp, file: File) {
    setBusy(true);
    try {
      const lower = file.name.toLowerCase();
      const loaded = lower.endsWith(".html") || lower.endsWith(".htm")
        ? await loadSingleHtmlCustomApp(file)
        : await loadCustomAppPackage(file);
      const linked = linkedMarketItemFor(target);
      const replaced: InstalledCustomApp = {
        ...loaded,
        id: target.id,
        installedAt: target.installedAt,
        marketItemId: linked?.id ?? target.marketItemId,
        hasUnpublishedChanges: linked ? true : undefined,
      };
      const installed = await installApp(replaced);
      if (installed) {
        setSelectedInstalledApp(current => (current && current.id === installed.id ? installed : current));
      }
    } catch (err) {
      showErrorDialog(err, "換包失敗");
    } finally {
      setRepackTarget(null);
      setBusy(false);
    }
  }

  async function buildManualPackage() {
    setBusy(true);
    try {
      const baseApp = manualExistingApp ?? (marketEditTarget ? await loadCustomAppMarketPackageApp(marketEditTarget) : null);
      if (!manualFiles.entry && !baseApp) throw new Error("請選擇入口 HTML 檔案。");
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      let manifestRecord: Record<string, unknown> = baseApp ? { ...baseApp.manifest } : {};
      if (manualFiles.manifest) {
        const parsed = JSON.parse(await manualFiles.manifest.text()) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("manifest.json 必須是 JSON 物件。");
        manifestRecord = { ...manifestRecord, ...parsed as Record<string, unknown> };
      }
      const fallbackEntryPath = normalizePackagePath(baseApp?.manifest.entry || "index.html", "index.html");
      const entryPath = normalizePackagePath(
        manualFiles.entry?.name || String(manifestRecord.entry ?? fallbackEntryPath),
        fallbackEntryPath,
      );
      zip.file(entryPath, manualFiles.entry ? await manualFiles.entry.arrayBuffer() : baseApp?.entryHtml ?? "");

      let iconPath = typeof manifestRecord.icon === "string" ? normalizePackagePath(manifestRecord.icon, "icon.png") : "";
      const declarationSlots = [
        { file: manualFiles.presets, path: "presets.json", key: "presets" as const },
        { file: manualFiles.regex, path: "regex.json", key: "regexes" as const },
        { file: manualFiles.worldBooks, path: "worldbooks.json", key: "worldBooks" as const },
        { file: manualFiles.bindings, path: "bindings.json", key: "bindings" as const },
      ];
      const selectedAssetPaths = manualFiles.assets.map(file => normalizePackagePath(file.name, file.name));
      const resources = normalizeManualResources(manifestRecord.resources);
      const replacedPaths = new Set([
        "manifest.json",
        entryPath,
        ...selectedAssetPaths,
        ...declarationSlots.filter(slot => slot.file).map(slot => slot.path),
        ...declarationSlots.flatMap(slot => slot.file ? resourcePathsForKey(resources, slot.key) : []),
      ].filter(Boolean));
      if (manualFiles.icon) {
        iconPath = normalizePackagePath(manualFiles.icon.name, "icon.png");
        zip.file(iconPath, await manualFiles.icon.arrayBuffer());
        replacedPaths.add(iconPath);
      }

      if (baseApp) {
        for (const asset of Object.values(baseApp.assets)) {
          const path = normalizePackagePath(asset.path, asset.path);
          if (!path || replacedPaths.has(path)) continue;
          zip.file(path, bytesFromDataUrl(asset.dataUrl));
        }
      }

      const usedPaths = new Set(["manifest.json", entryPath, iconPath].filter(Boolean));
      for (const slot of declarationSlots) {
        if (!slot.file) continue;
        usedPaths.add(slot.path);
        zip.file(slot.path, await slot.file.arrayBuffer());
        replaceResourcePath(resources, slot.key, slot.path);
      }
      for (const file of manualFiles.assets) {
        const path = normalizePackagePath(file.name, file.name);
        if (!path || usedPaths.has(path)) continue;
        usedPaths.add(path);
        zip.file(path, await file.arrayBuffer());
        const key = resourceKeyForPath(path);
        if (key) appendResourcePath(resources, key, path);
        appendResourcePath(resources, "assets", path);
      }

      const name = String(manifestRecord.name ?? baseApp?.name ?? "").trim() || appNameFromEntryPath(entryPath);
      if (!name) throw new Error("manifest.json 需要 name 欄位。");
      const version = String(manifestRecord.version ?? baseApp?.version ?? "").trim() || "1.0.0";
      const permissions = Array.isArray(manifestRecord.permissions)
        ? manifestRecord.permissions as CustomAppPermission[]
        : baseApp?.permissions ?? [];
      const manifest: CustomAppManifest = {
        ...manifestRecord,
        id: normalizeCustomAppManifestId(manifestRecord.id, name),
        name,
        version,
        author: String(manifestRecord.author ?? baseApp?.author ?? "").trim() || undefined,
        description: String(manifestRecord.description ?? baseApp?.description ?? "").trim() || undefined,
        icon: iconPath || (typeof manifestRecord.icon === "string" ? manifestRecord.icon : undefined),
        entry: entryPath,
        permissions,
        resources,
      };
      zip.file("manifest.json", JSON.stringify(manifest, null, 2));
      const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" });
      const packageFile = new File([blob], `${manifest.id}-${version}.zip`, { type: "application/zip" });
      if (localEditTarget) {
        // 本地測試編輯：儲存即原地更新本機副本（沿用執行時 id，資料保留，僅本地不發市場）
        const loaded = await loadCustomAppPackage(packageFile);
        const linked = linkedMarketItemFor(localEditTarget);
        const replaced: InstalledCustomApp = {
          ...loaded,
          id: localEditTarget.id,
          installedAt: localEditTarget.installedAt,
          marketItemId: linked?.id ?? localEditTarget.marketItemId,
          hasUnpublishedChanges: linked ? true : undefined,
        };
        const installed = await installApp(replaced);
        if (installed) {
          setManualBuilderOpen(false);
          setLocalEditTarget(null);
          setManualExistingApp(null);
        }
        return;
      }
      setPublishVersion(version);
      const parsed = await handleFile(packageFile);
      if (parsed) setManualBuilderOpen(false);
    } catch (err) {
      showErrorDialog(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(file: File | null | undefined): Promise<boolean> {
    if (!file) return false;
    setBusy(true);
    setSourceFile(file);
    setTab("create");
    try {
      const lower = file.name.toLowerCase();
      const app = lower.endsWith(".html") || lower.endsWith(".htm")
        ? await loadSingleHtmlCustomApp(file)
        : await loadCustomAppPackage(file);
      setPendingApp(app);
      setPublishVersion(app.version);
      return true;
    } catch (err) {
      setSourceFile(null);
      showErrorDialog(err, "匯入失敗");
      return false;
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function installApp(app: InstalledCustomApp, options: { silent?: boolean } = {}) {
    try {
      const wasInstalled = loadInstalledCustomApps().some(item => item.id === app.id);
      const installed = await installCustomAppAsync(app);
      const registration = await applyCustomAppRegistrationsAsync(installed);
      const registrationText = formatCustomAppRegistrationSummary(registration);
      onInstallToDesktop(installed);
      refresh();
      if (!options.silent) {
        const head = wasInstalled ? `已更新「${installed.name}」（換包成功，原有資料保留）` : `已安裝「${installed.name}」`;
        onNotice?.(registrationText ? `${head}，${registrationText}` : head);
      }
      return installed;
    } catch (err) {
      showErrorDialog(err);
      return null;
    }
  }

  async function confirmInstall() {
    if (!pendingApp) return;
    setBusy(true);
    const base = appWithVersion(pendingApp, publishVersion);
    // 編輯本地測試 APP 後的"本機測試"是原地替換：沿用原執行時 id 和 installedAt，資料保留
    const app = localEditTarget ? { ...base, id: localEditTarget.id, installedAt: localEditTarget.installedAt } : base;
    const installed = await installApp(app);
    if (installed) {
      setLocalEditTarget(null);
      setPendingApp(null);
      setSourceFile(null);
      setTab(localEditTarget ? "create" : "installed");
    }
    setBusy(false);
  }

  async function confirmPublish() {
    if (!pendingApp) return;
    setPublishing(true);
    try {
      const app = appWithVersion(pendingApp, publishVersion);
      await validateCustomAppMarketItem({ id: marketEditTarget?.id, app, version: app.version });
      const packageFile = await createPackageFileFromApp(app);
      const asset = await uploadCustomAppPackageAsset({ file: packageFile, filename: packageFile.name });
      const published = marketEditTarget ? await updateCustomAppMarketItem({
        id: marketEditTarget.id,
        app,
        packageUrl: asset.url,
        packagePath: asset.path,
        packageKind: asset.kind,
        packageSize: asset.size,
        version: app.version,
        changelog: publishChangelog,
      }) : await publishCustomAppMarketItem({
        app,
        packageUrl: asset.url,
        packagePath: asset.path,
        packageKind: asset.kind,
        packageSize: asset.size,
        version: app.version,
        changelog: publishChangelog,
      });
      // 顯式關聯：釋出/更新來源若是本機副本（執行時 id 相同），回寫 marketItemId + 版本號並
      // 清掉「未釋出改動」，之後歸類與更新判定都走顯式標記，不再靠名字猜
      const installedNow = loadInstalledCustomApps();
      if (installedNow.some(installed => installed.id === app.id)) {
        saveInstalledCustomApps(installedNow.map(installed =>
          installed.id === app.id
            ? {
                ...installed,
                marketItemId: published.id,
                version: app.version,
                manifest: { ...installed.manifest, version: app.version },
                hasUnpublishedChanges: undefined,
                updatedAt: new Date().toISOString(),
              }
            : installed,
        ));
        refresh();
      }
      setPendingApp(null);
      setSourceFile(null);
      setMarketEditTarget(null);
      setLocalPublishSource(null);
      setPublishChangelog("");
      setPublishVersion("");
      await refreshMarket();
      setTab(marketEditTarget || localPublishSource ? "create" : "discover");
      onNotice?.(published.reviewStatus === "approved"
        ? marketEditTarget ? `已更新「${published.name}」` : `已發布「${published.name}」`
        : marketEditTarget ? `已提交「${published.name}」更新，等待上架` : `已提交「${published.name}」，等待上架`);
    } catch (err) {
      showErrorDialog(err, marketEditTarget ? "提交更新失敗" : "發布失敗");
    } finally {
      setPublishing(false);
    }
  }

  async function deleteMarketItem(item: CustomAppMarketItem) {
    setPublishing(true);
    try {
      await deleteCustomAppMarketItem({ id: item.id });
      if (marketEditTarget?.id === item.id) cancelMarketUpdate();
      setConfirmMarketDelete(null);
      setSelectedMarketApp(current => current?.id === item.id ? null : current);
      await refreshMarket();
      onNotice?.(`已刪除「${item.name}」的市場發布`);
    } catch (err) {
      showErrorDialog(err, "刪除失敗");
    } finally {
      setPublishing(false);
    }
  }

  async function submitMarketAppReport() {
    if (!reportTarget || reportSubmitting) return;
    setReportSubmitting(true);
    try {
      await submitContentReport({
        contentType: "market_app",
        contentId: reportTarget.id,
        reason: reportReason.trim().slice(0, 200),
        preview: `${reportTarget.name} — ${reportTarget.description || ""}`.slice(0, 200),
        ownerId: reportTarget.authorId || "",
        ownerName: reportTarget.authorName || "",
      });
      setReportedMarketAppIds(current => ({ ...current, [reportTarget.id]: true }));
      setReportTarget(null);
      setReportReason("");
      onNotice?.("已舉報，管理員會盡快處理");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : "舉報失敗");
    } finally {
      setReportSubmitting(false);
    }
  }

  async function installMarketApp(item: CustomAppMarketItem) {
    setMarketBusy(true);
    setMarketError("");
    try {
      const app = await loadCustomAppMarketPackageApp(item);
      const installed = await installApp(app);
      if (installed) {
        await recordCustomAppInstall(item.id);
        await refreshMarket();
        setSelectedMarketApp(null);
      }
    } catch (err) {
      setMarketError(err instanceof Error ? err.message : String(err));
    } finally {
      setMarketBusy(false);
    }
  }

  async function resolveMarketItemForInstalled(appId: string): Promise<CustomAppMarketItem | null> {
    const cached = marketItemByAppId.get(appId);
    if (cached) return cached;
    const [publicApps, ownApps] = await Promise.all([
      fetchCustomAppMarketItems(),
      fetchMyCustomAppMarketItems(),
    ]);
    setMarketApps(publicApps);
    setMyMarketApps(ownApps);
    return newestCustomAppMarketItem([...publicApps, ...ownApps], appId);
  }

  // 從清單或市場詳情按更新時，不跳出管理頁，失敗用錯誤視窗說明
  async function updateInstalledAppFromMarket(app: InstalledCustomApp, fromList = false) {
    setUpdatingInstalledId(app.id);
    setInstalledActionError("");
    try {
      const result = await updateInstalledCustomAppFromMarketPackage(app, {
        resolveMarketItem: resolveMarketItemForInstalled,
      });
      if (!fromList) setSelectedInstalledApp(result.installed);
      refresh();
      onNotice?.(result.previousVersion === result.installed.version
        ? `已同步「${result.installed.name}」`
        : `已更新「${result.installed.name}」到 v${result.installed.version}`);
    } catch (err) {
      const message = connectionErrorText(err) ?? (err instanceof Error ? err.message : String(err));
      if (fromList) showErrorDialog(message, "更新失敗");
      else setInstalledActionError(message);
    } finally {
      setUpdatingInstalledId(current => current === app.id ? null : current);
    }
  }

  function closePendingSheet() {
    if (publishing) return;
    setPendingApp(null);
    setSourceFile(null);
    setMarketEditTarget(null);
    setLocalEditTarget(null);
    setLocalPublishSource(null);
    setPublishVersion("");
    setPublishChangelog("");
  }

  async function deleteApp(app: InstalledCustomApp, deleteData: boolean) {
    setBusy(true);
    try {
      const removal = await removeCustomAppRegistrationsAsync(app.id, { deleteResources: deleteData });
      const removalText = formatCustomAppRegistrationRemovalSummary(removal);
      await uninstallCustomAppAsync(app.id, { deleteData });
      setConfirmDelete(null);
      setSelectedInstalledApp(null);
      refresh();
      const base = deleteData ? `已解除安裝「${app.name}」並刪除資料` : `已解除安裝「${app.name}」`;
      onNotice?.(removalText ? `${base}，${removalText}` : base);
    } catch (err) {
      showErrorDialog(err, "解除安裝失敗");
    } finally {
      setBusy(false);
    }
  }

  function installedForMarketItem(item: CustomAppMarketItem): InstalledCustomApp | null {
    return installedById.get(item.appId) ?? null;
  }

  /** 市場有比較新的版本才回傳那一筆 */
  function newerMarketItemFor(app: InstalledCustomApp): CustomAppMarketItem | null {
    const item = marketItemByAppId.get(app.id);
    return item && isCustomAppMarketItemNewerThanInstalled(app, item) ? item : null;
  }

  const titleHint = tab === "discover" ? "探索新的可能" : tab === "installed" ? "我的應用" : "創作與發布";
  const manualFileCount = [
    manualFiles.manifest,
    manualFiles.entry,
    manualFiles.icon,
    manualFiles.presets,
    manualFiles.regex,
    manualFiles.worldBooks,
    manualFiles.bindings,
    ...manualFiles.assets,
  ].filter(Boolean).length;
  const manualExistingManifest = manualExistingApp?.manifest ?? marketEditTarget?.manifest;
  const manualExistingEntryPath = manualExistingManifest ? normalizePackagePath(manualExistingManifest.entry || "index.html", "index.html") : "";
  const manualExistingIconPath = manualExistingManifest?.icon
    ? normalizePackagePath(manualExistingManifest.icon, "icon.png")
    : manualExistingApp?.iconDataUrl || marketEditTarget?.iconDataUrl ? "icon.png" : "";
  const manualExistingPresetsPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "presets", "presets.json");
  const manualExistingRegexPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "regexes", "regex.json");
  const manualExistingWorldBooksPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "worldBooks", "worldbooks.json");
  const manualExistingBindingsPath = existingDeclarationPath(manualExistingApp, manualExistingManifest, "bindings", "bindings.json");
  const manualExistingAssetPaths = existingOtherAssetPaths(manualExistingApp, manualExistingManifest);
  const selectedInstalledMarketItem = selectedInstalledApp ? marketItemByAppId.get(selectedInstalledApp.id) ?? null : null;
  const selectedInstalledUpdating = Boolean(selectedInstalledApp && updatingInstalledId === selectedInstalledApp.id);

  return (
    <div className="app-market-app">
      <header className="app-market-header">
        <button type="button" className="app-market-icon-btn" onClick={onClose} aria-label="返回桌面">
          <ChevronLeft size={25} />
        </button>
        <div className="app-market-title">
          <strong>應用市場</strong>
        </div>
        <button
          type="button"
          className="app-market-icon-btn"
          onClick={refreshCurrentView}
          disabled={marketBusy}
          aria-label={marketRefreshing ? "正在重新整理應用市場" : "重新整理應用市場"}
          aria-busy={marketRefreshing}
        >
          <RefreshCw size={20} className={marketRefreshing ? "am-spin" : undefined} />
        </button>
      </header>

      <div className="app-market-tabbar">
        <div className="app-market-tabs" role="tablist" aria-label="應用市場檢視">
          <button type="button" role="tab" aria-selected={tab === "discover"} className="app-market-tab" data-active={tab === "discover"} onClick={() => setTab("discover")}>
            <Store aria-hidden="true" size={16} /><span>發現</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === "installed"} className="app-market-tab" data-active={tab === "installed"} onClick={() => setTab("installed")}>
            <HardDrive aria-hidden="true" size={16} /><span>已安裝</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === "create"} className="app-market-tab" data-active={tab === "create"} onClick={() => setTab("create")}>
            <Pencil aria-hidden="true" size={16} /><span>創作</span>
          </button>
        </div>
      </div>

      <main className="app-market-body">
        <div className="am-collection">
          <h1>{titleHint}</h1>
          <span role="status">
            {tab === "installed" ? `已安裝 ${apps.length} 個`
              : marketRefreshing ? "同步中…"
              : marketError ? "市場未同步"
              : tab === "discover" ? `${filteredMarketApps.length} 個應用`
              : `我的發布 ${myMarketApps.length} 個 · 本地測試 ${localTestEntries.length} 個`}
          </span>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,.html,.htm,.floatapp,application/zip,application/x-zip-compressed,text/html"
          className="app-market-hidden-input"
          onChange={event => void handleFile(event.target.files?.[0])}
        />
        <input
          ref={repackInputRef}
          type="file"
          accept=".zip,.html,.htm,.floatapp,application/zip,application/x-zip-compressed,text/html"
          className="app-market-hidden-input"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file && repackTarget) void confirmRepack(repackTarget, file);
          }}
        />

        {tab === "discover" ? (
          <>
            <label className="app-market-search">
              <Search size={16} />
              <input aria-label="搜尋 APP" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜尋應用或作者" />
            </label>

            <section className="app-market-section">
              {filteredMarketApps.length === 0 ? (
                <div className="app-market-empty">
                  <Store size={26} />
                  <p>{marketBusy ? "正在載入…" : query ? "暫時沒有找到匹配的應用" : "還沒有上架的應用，來發布第一個吧"}</p>
                </div>
              ) : (
                <div className="am-store-list motion-stack">
                  {filteredMarketApps.map(item => {
                    const installed = installedForMarketItem(item);
                    return (
                      <article className="am-list-row" key={item.id}>
                        <button type="button" className="am-list-icon-btn" onClick={() => setSelectedMarketApp(item)} aria-label={`${item.name} 詳情`}>
                          <AppIcon iconDataUrl={item.iconDataUrl} seed={item.name} className="list" />
                        </button>
                        <div className="am-list-col">
                          <button type="button" className="am-list-text" onClick={() => setSelectedMarketApp(item)}>
                            <span className="am-list-summary">
                              <span className="am-list-name-row">
                                <strong>{item.name}</strong>
                                <span className="am-list-author">{item.authorName}</span>
                              </span>
                              <span className="am-list-facts">
                                {installed && <span>已安裝</span>}
                                <span>v{item.version}</span>
                                <span>{formatPackageSize(item.packageSize)}</span>
                              </span>
                            </span>
                            {item.description ? <em>{item.description}</em> : null}
                          </button>
                          <div className="am-list-action">
                            <button
                              type="button"
                              className={installed ? "am-pill am-pill-open" : "am-pill am-pill-get"}
                              disabled={marketBusy || (!!installed && updatingInstalledId === installed.id)}
                              onClick={() => !installed ? setSelectedMarketApp(item) // 先看它能用哪些能力，按「安裝」才裝
                                : newerMarketItemFor(installed) ? void updateInstalledAppFromMarket(installed, true)
                                : onOpenCustomApp(installed.id)}
                            >
                              {!installed ? "獲取" : updatingInstalledId === installed.id ? "更新中" : newerMarketItemFor(installed) ? "更新" : "開啟"}
                            </button>
                            <small>{item.installCount} 次安裝</small>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        ) : null}

        {tab === "installed" ? (
          <>
            {apps.length === 0 ? (
              <div className="app-market-empty">
                <HardDrive size={26} />
                <p>還沒有安裝應用，去發現頁逛逛吧</p>
              </div>
            ) : (
              <section className="app-market-section">
                <div className="am-store-list motion-stack">
                  {apps.map(app => (
                    <article className="am-list-row" key={app.id}>
                      <button type="button" className="am-list-icon-btn" onClick={() => onOpenCustomApp(app.id)} aria-label={`開啟${app.name}`}>
                        <AppIcon iconDataUrl={app.iconDataUrl} seed={app.name} className="list" />
                      </button>
                      <div className="am-list-col">
                        <button type="button" className="am-list-text" onClick={() => onOpenCustomApp(app.id)}>
                          <span className="am-list-summary">
                            <span className="am-list-name-row">
                              <strong>{app.name}</strong>
                              <span className="am-list-author">{app.author || "本地作者"} · v{app.version}</span>
                            </span>
                            <span className="am-list-facts">
                              <span>已授權能力 {app.permissions.length} 項</span>
                              {updatingInstalledId === app.id ? <span>更新中</span>
                                : marketItemByAppId.has(app.id) && <span>市場版本 v{marketItemByAppId.get(app.id)?.version}</span>}
                            </span>
                          </span>
                          {app.description ? <em>{app.description}</em> : null}
                        </button>
                        <div className="am-list-action">
                          {newerMarketItemFor(app) ? (
                            <button type="button" className="am-pill am-pill-get" disabled={updatingInstalledId === app.id} onClick={() => void updateInstalledAppFromMarket(app, true)}>
                              {updatingInstalledId === app.id ? "更新中" : "更新"}
                            </button>
                          ) : (
                            <button type="button" className="am-pill am-pill-get" onClick={() => onOpenCustomApp(app.id)}>開啟</button>
                          )}
                          <button type="button" className="am-list-manage" onClick={() => setSelectedInstalledApp(app)} aria-label={`管理${app.name}`}>
                            <Info size={16} />
                            <span>管理</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : null}

        {tab === "create" ? (
          <>
            <div className="am-create-actions">
              <button type="button" className="am-create-action" onClick={openImporter} disabled={busy}>
                <span className="am-create-action-icon"><CloudUpload size={23} /></span>
                <strong>{busy ? "正在解析…" : "匯入整包"}</strong>
                <em>.zip · .html</em>
              </button>

              <button type="button" className="am-create-action" onClick={() => openManualBuilder()} disabled={busy}>
                <span className="am-create-action-icon"><PackageCheck size={23} /></span>
                <strong>單檔案逐項上傳</strong>
                <em>逐項選擇檔案</em>
              </button>
            </div>

            <button type="button" className="app-market-secondary am-guide-btn" onClick={() => setCreatorGuideOpen(true)}>
              <BookOpen size={17} />
              <span>製作說明</span>
            </button>

            {myMarketApps.length > 0 ? (
              <section className="app-market-section">
                <div className="app-market-section-head">
                  <h2>我的發布</h2>
                  <span>{myMarketApps.length} 個</span>
                </div>
                <div className="am-store-list motion-stack">
                  {myMarketApps.map(item => (
                    <article className="am-list-row" key={item.id}>
                      <span className="am-list-icon-btn">
                        <AppIcon iconDataUrl={item.iconDataUrl} seed={item.name} className="list" />
                      </span>
                      <div className="am-list-col">
                        <div className="am-list-text">
                          <span className="am-list-summary">
                            <span className="am-list-name-row">
                              <strong>{item.name}</strong>
                              <span className="am-list-author">v{item.version} · {formatDate(item.updatedAt)}</span>
                              <b className="am-list-status am-list-status-corner" data-status={item.reviewStatus}>{statusLabel(item.reviewStatus)}</b>
                            </span>
                          </span>
                          {item.description ? <em>{item.description}</em> : null}
                        </div>
                        <div className="am-list-action am-publish-actions">
                          <button type="button" className="am-action-chip" onClick={() => openManualBuilder(item)} aria-label={`編輯${item.name}`}>
                            <Pencil size={14} />
                            <span>編輯</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => startMarketPackageUpdate(item)} aria-label={`替換${item.name}應用包`}>
                            <Upload size={16} />
                            <span>換包</span>
                          </button>
                          <button type="button" className="am-action-chip am-remove" onClick={() => setConfirmMarketDelete(item)} aria-label={`刪除${item.name}`}>
                            <Trash2 size={16} />
                            <span>刪除</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : (
              <div className="app-market-empty compact">
                <PackageCheck size={26} />
                <p>還沒有發布過 APP。匯入整包後可以選擇本機測試或發布到市場。</p>
              </div>
            )}

            {localTestEntries.length > 0 ? (
              <section className="app-market-section">
                <div className="app-market-section-head">
                  <h2>本地測試</h2>
                  <span>{localTestEntries.length} 個</span>
                </div>
                <div className="am-store-list motion-stack">
                  {localTestEntries.map(({ app, linkedItem }) => (
                    <article className="am-list-row" key={app.id}>
                      <span className="am-list-icon-btn">
                        <AppIcon iconDataUrl={app.iconDataUrl} seed={app.name} className="list" />
                      </span>
                      <div className="am-list-col">
                        <div className="am-list-text">
                          <span className="am-list-summary">
                            <span className="am-list-name-row">
                              <strong>{app.name}</strong>
                              <span className="am-list-author">v{app.version}</span>
                              {linkedItem && app.hasUnpublishedChanges ? <i className="am-dirty-hint">有未發布改動</i> : null}
                              <b className="am-list-status am-list-status-corner" data-status={linkedItem ? "approved" : "offline"}>
                                {linkedItem ? "已上架" : "未上架"}
                              </b>
                            </span>
                          </span>
                          {app.description ? <em>{app.description}</em> : null}
                        </div>
                        <div className="am-list-action am-publish-actions">
                          <button type="button" className="am-action-chip" onClick={() => openLocalManualBuilder(app)} disabled={busy} aria-label={`編輯${app.name}`}>
                            <Pencil size={14} />
                            <span>編輯</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => startRepack(app)} disabled={busy} aria-label={`換包更新${app.name}`}>
                            <Upload size={16} />
                            <span>換包</span>
                          </button>
                          <button type="button" className="am-action-chip" onClick={() => startLocalPublish(app, linkedItem)} disabled={busy || publishing} aria-label={linkedItem ? `更新市場版${app.name}` : `發布${app.name}`}>
                            <CloudUpload size={16} />
                            <span>發布</span>
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : null}
      </main>

      {pendingApp ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={closePendingSheet}>
          <div className="app-market-sheet app-market-check-sheet" role="dialog" aria-modal="true" aria-label="發布前檢查" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>{marketEditTarget ? "更新前檢查" : "發布前檢查"}</strong>
              <button type="button" onClick={closePendingSheet} aria-label="關閉" disabled={publishing}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <AppIcon iconDataUrl={pendingApp.iconDataUrl} seed={pendingApp.name} className="large" />
                <div>
                  <strong>{pendingApp.name}</strong>
                  <p>{pendingApp.description || "本地自定義 APP"}</p>
                  <span>v{publishVersion || pendingApp.version} · {pendingApp.author || "本地作者"}</span>
                </div>
              </div>

              <div className="am-publish-fields">
                <label className="am-form-field">
                  <span>版本號</span>
                  <input value={publishVersion} onChange={event => setPublishVersion(event.target.value)} placeholder={pendingApp.version} spellCheck={false} />
                </label>
                <label className="am-form-field">
                  <span>更新日誌</span>
                  <textarea
                    value={publishChangelog}
                    onChange={event => setPublishChangelog(event.target.value)}
                    placeholder={marketEditTarget ? "這次更新改了什麼" : "首次發布說明，可選"}
                    rows={3}
                  />
                </label>
              </div>

              <div className="app-market-inspection-grid">
                <div><strong>{pendingApp.permissions.length}</strong><span>權限</span></div>
                <div><strong>{declarationCount(pendingApp)}</strong><span>宣告檔案</span></div>
                <div><strong>{sourceFile ? formatPackageSize(sourceFile.size) : "未知"}</strong><span>包大小</span></div>
              </div>

              <div className="app-market-declaration-strip">
                {DECLARATION_FILES.map(item => {
                  const Icon = item.icon;
                  const active = hasDeclaration(pendingApp, item.file);
                  return (
                    <span key={item.file} data-active={active}>
                      <Icon size={15} />
                      {item.label}
                    </span>
                  );
                })}
              </div>

              <div className="app-market-permissions">
                <span>請求權限</span>
                {pendingApp.permissions.length === 0 ? (
                  <p>未宣告特殊權限，僅作為頁面執行。</p>
                ) : (
                  <ul>
                    {pendingApp.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, pendingApp.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>

              {sourceFile ? <p className="app-market-upload-hint">檔案：{sourceFile.name}</p> : null}

              {localPublishSource ? (
                <>
                  <p className="app-market-upload-hint">
                    {marketEditTarget
                      ? `將以本機測試版為內容更新市場版（目前市場版 v${marketEditTarget.version}）。`
                      : "將以本機測試版為內容首次發布到應用廣場。"}
                  </p>
                  <div className="app-market-sheet-actions">
                    <button type="button" className="app-market-secondary" onClick={closePendingSheet} disabled={publishing}>取消</button>
                    <button type="button" className="app-market-primary" onClick={() => void confirmPublish()} disabled={publishing}>
                      {publishing ? <LoaderCircle className="am-spin" size={18} /> : <CloudUpload size={18} />}
                      <span>{publishing ? "提交中" : marketEditTarget ? "提交更新" : "發布市場"}</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="app-market-sheet-actions three">
                  <button type="button" className="app-market-secondary" onClick={closePendingSheet} disabled={publishing}>取消</button>
                  <button type="button" className="app-market-secondary" onClick={() => void confirmInstall()} disabled={publishing || busy}>
                    <HardDrive size={18} />
                    <span>本機測試</span>
                  </button>
                  <button type="button" className="app-market-primary" onClick={() => void confirmPublish()} disabled={publishing}>
                    {publishing ? <LoaderCircle className="am-spin" size={18} /> : <CloudUpload size={18} />}
                    <span>{publishing ? "提交中" : marketEditTarget ? "提交更新" : "發布市場"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {selectedMarketApp ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setSelectedMarketApp(null)}>
          <div className="app-market-sheet app-market-detail-sheet" role="dialog" aria-modal="true" aria-label="APP 詳情" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>APP 詳情</strong>
              <button type="button" onClick={() => setSelectedMarketApp(null)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <AppIcon iconDataUrl={selectedMarketApp.iconDataUrl} seed={selectedMarketApp.name} className="large" />
                <div>
                  <strong>{selectedMarketApp.name}</strong>
                  <p>{selectedMarketApp.description || "這個 APP 暫未填寫簡介。"}</p>
                  <span>{selectedMarketApp.authorName} · v{selectedMarketApp.version}</span>
                </div>
              </div>
              <div className="app-market-info-grid">
                <div><strong>{selectedMarketApp.installCount}</strong><span>安裝</span></div>
                <div><strong>{formatPackageSize(selectedMarketApp.packageSize)}</strong><span>大小</span></div>
                <div><strong>{selectedMarketApp.packageKind}</strong><span>格式</span></div>
              </div>
              {selectedMarketApp.changelog ? (
                <div className="app-market-permissions">
                  <span>更新日誌</span>
                  <p>{selectedMarketApp.changelog}</p>
                </div>
              ) : null}
              <div className="app-market-permissions">
                <span>權限說明</span>
                {selectedMarketApp.permissions.length === 0 ? (
                  <p>未宣告特殊權限。</p>
                ) : (
                  <ul>
                    {selectedMarketApp.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, selectedMarketApp.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="app-market-sheet-actions with-report">
                <button type="button" className="app-market-secondary" onClick={() => setSelectedMarketApp(null)}>關閉</button>
                {installedForMarketItem(selectedMarketApp) ? (
                  <button type="button" className="app-market-primary" onClick={() => onOpenCustomApp(installedForMarketItem(selectedMarketApp)!.id)}>
                    <ExternalLink size={18} />
                    <span>開啟</span>
                  </button>
                ) : (
                  <button type="button" className="app-market-primary" disabled={marketBusy} onClick={() => void installMarketApp(selectedMarketApp)}>
                    <Download size={18} />
                    <span>{marketBusy ? "安裝中" : "安裝"}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="app-market-danger app-market-report-btn am-report"
                  disabled={!!reportedMarketAppIds[selectedMarketApp.id]}
                  onClick={() => {
                    setReportReason("");
                    setReportTarget(selectedMarketApp);
                  }}
                >
                  {reportedMarketAppIds[selectedMarketApp.id] ? "已舉報" : "舉報"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {reportTarget ? (
        <div
          className="app-market-overlay app-market-drawer-overlay"
          role="presentation"
          onClick={() => { if (!reportSubmitting) setReportTarget(null); }}
        >
          <div className="app-market-sheet app-market-report-sheet" role="dialog" aria-modal="true" aria-label="舉報 APP" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>舉報「{reportTarget.name}」</strong>
              <button type="button" onClick={() => setReportTarget(null)} aria-label="關閉" disabled={reportSubmitting}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <label className="am-form-field">
                <span>舉報理由（選填，最多 200 字）</span>
                <textarea
                  value={reportReason}
                  onChange={event => setReportReason(event.target.value.slice(0, 200))}
                  placeholder="說明這個 APP 存在的問題，幫助管理員更快處理"
                  rows={4}
                />
              </label>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => setReportTarget(null)} disabled={reportSubmitting}>取消</button>
                <button type="button" className="app-market-danger am-report" onClick={() => void submitMarketAppReport()} disabled={reportSubmitting}>
                  {reportSubmitting ? <LoaderCircle className="am-spin" size={18} /> : null}
                  <span>{reportSubmitting ? "提交中" : "提交舉報"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {selectedInstalledApp ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setSelectedInstalledApp(null)}>
          <div className="app-market-sheet app-market-detail-sheet" role="dialog" aria-modal="true" aria-label="已安裝 APP 詳情" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>已安裝 APP</strong>
              <button type="button" onClick={() => setSelectedInstalledApp(null)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <div className="app-market-preview-row">
                <div className="am-installed-icon-col">
                  <AppIcon
                    iconDataUrl={selectedIconStyle === "global" ? undefined : selectedInstalledApp.iconDataUrl}
                    seed={selectedInstalledApp.name}
                    className="large"
                  />
                  {selectedInstalledApp.iconDataUrl ? (
                    <button type="button" className="am-icon-style-edit" onClick={() => setIconStyleEditorOpen(true)}>
                      <Pencil size={11} />
                      圖示樣式
                    </button>
                  ) : null}
                </div>
                <div>
                  <strong>{selectedInstalledApp.name}</strong>
                  <p>{selectedInstalledApp.description || "本地自定義 APP"}</p>
                  <span>{selectedInstalledApp.author || "本地作者"} · v{selectedInstalledApp.version}</span>
                </div>
              </div>
              <div className="app-market-declaration-strip">
                {DECLARATION_FILES.map(item => {
                  const Icon = item.icon;
                  const active = hasDeclaration(selectedInstalledApp, item.file);
                  return (
                    <span key={item.file} data-active={active}>
                      <Icon size={15} />
                      {item.label}
                    </span>
                  );
                })}
              </div>
              <div className="app-market-permissions">
                <span>已授權能力</span>
                {selectedInstalledApp.permissions.length === 0 ? (
                  <p>未宣告特殊權限。</p>
                ) : (
                  <ul>
                    {selectedInstalledApp.permissions.map(permission => (
                      <li key={permission}>{permissionLabelWithContext(permission, selectedInstalledApp.manifest)}</li>
                    ))}
                  </ul>
                )}
              </div>
              {installedActionError ? <div className="app-market-error" role="alert">{installedActionError}</div> : null}
              <div className="app-market-sheet-actions three">
                <button
                  type="button"
                  className="app-market-secondary"
                  onClick={() => void updateInstalledAppFromMarket(selectedInstalledApp)}
                  disabled={selectedInstalledUpdating}
                  title={selectedInstalledMarketItem ? `市場版本 v${selectedInstalledMarketItem.version}` : "點選後會重新整理市場並查詢更新"}
                >
                  {selectedInstalledUpdating ? <LoaderCircle className="am-spin" size={18} /> : <RefreshCw size={18} />}
                  <span>{selectedInstalledUpdating ? "更新中" : "更新"}</span>
                </button>
                <button type="button" className="app-market-danger am-remove" onClick={() => setConfirmDelete(selectedInstalledApp)} disabled={selectedInstalledUpdating}>
                  <Trash2 size={18} />
                  <span>解除安裝</span>
                </button>
                <button type="button" className="app-market-primary" onClick={() => onOpenCustomApp(selectedInstalledApp.id)} disabled={selectedInstalledUpdating}>
                  <ExternalLink size={18} />
                  <span>開啟</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {manualBuilderOpen ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={closeManualBuilder}>
          <div className="app-market-sheet app-market-manual-sheet" role="dialog" aria-modal="true" aria-label="單檔案逐項上傳" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>{marketEditTarget ? `編輯「${marketEditTarget.name}」` : localEditTarget ? `編輯「${localEditTarget.name}」（本地）` : "單檔案逐項上傳"}</strong>
              {localEditTarget ? (
                <button type="button" onClick={() => void exportLocalApp(localEditTarget)} aria-label={`匯出${localEditTarget.name}安裝包`} title="匯出安裝包（zip，可發給別人匯入）" disabled={busy}>
                  <Download size={18} />
                </button>
              ) : null}
              {marketEditTarget ? (
                <button
                  type="button"
                  onClick={() => manualExistingApp ? void exportLocalApp(manualExistingApp) : void exportMarketApp(marketEditTarget)}
                  aria-label={`匯出${marketEditTarget.name}安裝包`}
                  title="匯出安裝包（zip，可發給別人匯入）"
                  disabled={busy || manualExistingLoading}
                >
                  <Download size={18} />
                </button>
              ) : null}
              <button type="button" onClick={closeManualBuilder} aria-label="關閉" disabled={busy}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              {marketEditTarget ? (
                <p className="app-market-upload-hint">{manualExistingLoading ? "正在讀取目前線上包…" : "下方會顯示目前線上包裡的檔案；只選擇需要替換的檔案，未選擇的內容會沿用原檔案。"}</p>
              ) : localEditTarget ? (
                <p className="app-market-upload-hint">下方是本機安裝包裡的檔案；只選擇需要替換的檔案，未選擇的沿用原檔案。儲存後原地更新本機版，資料保留（僅本地，不會發市場）。</p>
              ) : (
                <p className="app-market-upload-hint">基礎資訊從 manifest.json 讀取；入口、圖示、預設、正則、世界書、綁定和資源都用檔案上傳。</p>
              )}
              {marketEditTarget ? (
                <label className="am-form-field">
                  <span>更新日誌</span>
                  <textarea
                    value={publishChangelog}
                    onChange={event => setPublishChangelog(event.target.value)}
                    rows={2}
                    placeholder="寫給使用者看的更新說明"
                  />
                </label>
              ) : null}
              <div className="am-manual-file-stack" key={manualFileInputKey}>
                <div className="am-file-section">
                  <div className="am-file-section-head">
                    <strong>基礎檔案</strong>
                    {manualFileCount > 0 ? (
                      <button type="button" onClick={resetManualFiles} disabled={busy}>清空已選</button>
                    ) : null}
                  </div>
                  <div className="am-file-grid">
                    <label className="am-file-pick" data-active={Boolean(manualFiles.manifest || marketEditTarget)}>
                      <FileJson size={18} />
                      <span>manifest.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("manifest", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.manifest, marketEditTarget ? "manifest.json" : "", "建議必選", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.entry || manualExistingEntryPath)}>
                      <FileCode2 size={18} />
                      <span>入口 HTML</span>
                      <input type="file" accept=".html,.htm,text/html" onChange={event => updateManualFile("entry", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.entry, manualExistingEntryPath, "選擇 index.html", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.icon || manualExistingIconPath)}>
                      <ImageIcon size={18} />
                      <span>圖示檔案</span>
                      <input type="file" accept="image/*" onChange={event => updateManualFile("icon", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.icon, manualExistingIconPath, "可選上傳", manualExistingLoading)}</em>
                    </label>
                  </div>
                </div>
                <div className="am-file-section">
                  <div className="am-file-section-head">
                    <strong>宣告檔案</strong>
                    <span>按槽位上傳，不需要手寫</span>
                  </div>
                  <div className="am-file-grid">
                    <label className="am-file-pick" data-active={Boolean(manualFiles.presets || manualExistingPresetsPath)}>
                      <Layers size={18} />
                      <span>presets.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("presets", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.presets, manualExistingPresetsPath, "預設條目", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.regex || manualExistingRegexPath)}>
                      <Sparkles size={18} />
                      <span>regex.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("regex", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.regex, manualExistingRegexPath, "正則美化", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.worldBooks || manualExistingWorldBooksPath)}>
                      <FileJson size={18} />
                      <span>worldbooks.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("worldBooks", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.worldBooks, manualExistingWorldBooksPath, "世界書資料", manualExistingLoading)}</em>
                    </label>
                    <label className="am-file-pick" data-active={Boolean(manualFiles.bindings || manualExistingBindingsPath)}>
                      <CheckCircle2 size={18} />
                      <span>bindings.json</span>
                      <input type="file" accept=".json,application/json" onChange={event => updateManualFile("bindings", event.target.files)} />
                      <em>{fileSlotLabel(manualFiles.bindings, manualExistingBindingsPath, "預設綁定", manualExistingLoading)}</em>
                    </label>
                  </div>
                </div>
                <div className="am-file-section">
                  <div className="am-file-section-head">
                    <strong>其他資源</strong>
                    <span>圖片、指令碼、樣式、字型等</span>
                  </div>
                  <label className="am-file-pick am-file-pick-wide" data-active={manualFiles.assets.length > 0 || manualExistingAssetPaths.length > 0}>
                    <Upload size={18} />
                    <span>資源檔案</span>
                    <input type="file" multiple accept=".json,.js,.css,.png,.jpg,.jpeg,.webp,.svg,.woff,.woff2,text/*,image/*,application/json" onChange={event => updateManualFile("assets", event.target.files)} />
                    <em>{assetSlotLabel(manualFiles.assets, manualExistingAssetPaths, "可多選，不包含上面的專用槽位", manualExistingLoading)}</em>
                  </label>
                </div>
              </div>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={closeManualBuilder} disabled={busy}>取消</button>
                <button type="button" className="app-market-primary" onClick={() => void buildManualPackage()} disabled={busy}>
                  {busy ? <LoaderCircle className="am-spin" size={18} /> : <PackageCheck size={18} />}
                  <span>{busy ? (localEditTarget ? "儲存中" : "組包中") : localEditTarget ? "儲存" : marketEditTarget ? "儲存並檢查" : "生成並檢查"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="app-market-overlay" role="presentation" onClick={() => setConfirmDelete(null)}>
          <div className="app-market-sheet" role="dialog" aria-modal="true" aria-label="解除安裝 APP" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>解除安裝「{confirmDelete.name}」？</strong>
              <button type="button" onClick={() => setConfirmDelete(null)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">
                將移除桌面圖示、權限授權和執行檔案。聊天記錄裡的 APP 卡片會保留。
              </p>
              <div className="app-market-sheet-actions stacked">
                <button type="button" className="app-market-secondary" onClick={() => void deleteApp(confirmDelete, false)} disabled={busy}>
                  解除安裝並保留資料
                </button>
                <button type="button" className="app-market-danger" onClick={() => void deleteApp(confirmDelete, true)} disabled={busy}>
                  解除安裝並刪除資料
                </button>
                <button type="button" className="app-market-secondary" onClick={() => setConfirmDelete(null)}>
                  取消
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {iconStyleEditorOpen && selectedInstalledApp ? (
        <div className="app-market-overlay app-market-center-overlay" role="presentation" onClick={() => setIconStyleEditorOpen(false)}>
          <div className="app-market-sheet app-market-confirm-sheet am-icon-style-sheet" role="dialog" aria-modal="true" aria-label="桌面圖示樣式" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>桌面圖示樣式</strong>
              <button type="button" onClick={() => setIconStyleEditorOpen(false)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-upload-hint">選擇「{selectedInstalledApp.name}」在桌面上的圖示顯示方式，隨時可以改回來。</p>
              <div className="am-icon-style-options">
                <button
                  type="button"
                  data-active={selectedIconStyle === "cover" ? "true" : undefined}
                  onClick={() => chooseIconStyle("cover")}
                >
                  <AppIcon iconDataUrl={selectedInstalledApp.iconDataUrl} seed={selectedInstalledApp.name} className="large" />
                  <strong>使用目前圖示</strong>
                  <span>上傳的圖示鋪滿圖示格</span>
                </button>
                <button
                  type="button"
                  data-active={selectedIconStyle === "global" ? "true" : undefined}
                  onClick={() => chooseIconStyle("global")}
                >
                  <AppIcon seed={selectedInstalledApp.name} className="large" />
                  <strong>跟隨全域圖示</strong>
                  <span>生成字形，套用全域圖示效果（毛玻璃等）</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {errorDialog ? (
        <div className="app-market-overlay app-market-center-overlay" role="presentation" onClick={() => setErrorDialog(null)}>
          <div className="app-market-sheet app-market-confirm-sheet app-market-error-dialog" role="alertdialog" aria-modal="true" aria-label={errorDialog.title} onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>{errorDialog.title}</strong>
              <button type="button" onClick={() => setErrorDialog(null)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">{errorDialog.message}</p>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-primary" onClick={() => setErrorDialog(null)}>知道了</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {confirmMarketDelete ? (
        <div className="app-market-overlay app-market-center-overlay" role="presentation" onClick={() => setConfirmMarketDelete(null)}>
          <div className="app-market-sheet app-market-confirm-sheet" role="dialog" aria-modal="true" aria-label="刪除市場發布" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>刪除「{confirmMarketDelete.name}」的市場發布？</strong>
              <button type="button" onClick={() => setConfirmMarketDelete(null)} aria-label="關閉" disabled={publishing}>
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-delete-copy">
                刪除後它會從應用廣場下架，已經安裝到使用者手機裡的本地副本不會被自動移除。
              </p>
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => setConfirmMarketDelete(null)} disabled={publishing}>取消</button>
                <button type="button" className="app-market-danger" onClick={() => void deleteMarketItem(confirmMarketDelete)} disabled={publishing}>
                  <Trash2 size={18} />
                  <span>{publishing ? "刪除中" : "刪除發布"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {creatorGuideOpen ? (
        <div className="app-market-overlay app-market-drawer-overlay" role="presentation" onClick={() => setCreatorGuideOpen(false)}>
          <div className="app-market-sheet app-market-guide-sheet" role="dialog" aria-modal="true" aria-label="自定義 APP 製作說明" onClick={event => event.stopPropagation()}>
            <div className="app-market-sheet-head">
              <strong>自定義 APP 製作說明</strong>
              <button type="button" onClick={() => setCreatorGuideOpen(false)} aria-label="關閉">
                <X size={20} />
              </button>
            </div>
            <div className="app-market-sheet-body">
              <p className="app-market-guide-copy">
                把這份說明和你的 APP 想法一起發給創作助手，讓它按小手機目前 SDK 生成應用包檔案。
              </p>
              <textarea
                className="app-market-guide-text"
                value={CUSTOM_APP_CREATOR_GUIDE_MD}
                rows={18}
                readOnly
                spellCheck={false}
                aria-label="自定義 APP 製作說明全文"
              />
              <div className="app-market-sheet-actions">
                <button type="button" className="app-market-secondary" onClick={() => setCreatorGuideOpen(false)}>關閉</button>
                <button type="button" className="app-market-primary" onClick={() => void copyCreatorGuide()}>
                  <Copy size={18} />
                  <span>複製全文</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
