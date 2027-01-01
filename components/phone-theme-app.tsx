"use client";
import { ColorSchemePicker } from "@/components/color-scheme-picker";
import { fontDecision } from "@/lib/theme-font";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  AppWindow,
  Bookmark,
  CheckCircle2,
  Code2,
  Download,
  LayoutGrid,
  PaintBucket,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Trash2,
  Type,
  Upload,
  Wallpaper,
} from "lucide-react";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { GlassIcon } from "@/components/ui/glass-icon";
import { normalizeThemeProfile, resolveActiveIconSkins, DEFAULT_THEME_PROFILE, type ThemeProfile } from "@/lib/theme-types";
import type { DesktopIconId, IconId } from "@/lib/desktop-config";
import { DOCK_DEFAULT, PAGE_1_DEFAULT, PAGE_2_DEFAULT, PAGE_3_DEFAULT, PAGE_4_DEFAULT, ICONS, migrateDesktopLabel } from "@/lib/desktop-config";
import type { DesktopFolderMap, DesktopIconLayout } from "@/lib/desktop-layout-storage";
import { useReturnScroll } from "@/lib/use-return-scroll";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps } from "@/lib/custom-app-storage";
import { toCustomAppIconId, type InstalledCustomApp } from "@/lib/custom-app-types";
import { PageShell } from "@/components/ui/page-shell";
import { readPwaDisplayPreference, writePwaDisplayPreference } from "@/lib/pwa-display-mode";
import {
  GRID_COLS,
  GRID_ROWS,
  WIDGET_CATALOG,
  WIDGET_SIZE_CELLS,
  type WidgetInstance,
  type WidgetType,
} from "@/lib/widget-types";
import {
  buildOccupancyGrid,
  canPlaceWidget,
  placeWidget,
  removeWidget,
  loadDIYTemplates,
  saveDIYTemplates,
} from "@/lib/widget-storage";
import { WidgetRenderer } from "@/components/widgets/widget-renderer";
import { IconGlyph } from "@/components/icon-glyph";
import { DesktopCustomizer, ResetControl, SettingRange, type AppearanceTab, type PreviewProps } from "@/components/desktop-customizer";
import { DEFAULT_GLYPH, GLYPHS, MATERIALS, numeric, surfaceSettings } from "@/lib/desktop-appearance";
import {
  saveThemeAssetFromBlob,
  deleteThemeAsset,
  getThemeAssetMap,
  describeAssetSaveError,
  readThemeProfile,
} from "@/lib/theme-storage";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import type { DIYWidgetTemplate } from "@/lib/widget-types";
import { DIYWidgetEditor } from "@/components/widgets/diy-widget-editor";
import {
  createThemePackageBlob,
  installThemePackageFile,
  resetThemePackageState,
} from "@/lib/theme-package";
import {
  deleteThemePreset,
  readThemePresets,
  saveThemePreset,
  THEME_PRESET_LIMIT,
  type ThemePreset,
} from "@/lib/theme-preset-storage";

type ThemeSection =
  | "menu"
  | "palette"
  | AppearanceTab
  | "widgets"
  | "case"
  | "css";

type ThemeMenuItemSection = Exclude<ThemeSection, "menu"> | "presets" | "transfer" | "reset";
const WALLPAPER_CONTROLS = [
  ["wallpaperOpacity", "不透明度", 0, 100, "%", 100],
  ["wallpaperBlur", "模糊度", 0, 24, "px", 1],
  ["wallpaperScale", "縮放度", 10, 200, "%", 1],
  ["wallpaperX", "X 偏移", 0, 100, "%", 1],
  ["wallpaperY", "Y 偏移", 0, 100, "%", 1],
] as const;

type PhoneThemeAppProps = PreviewProps & {
  startEditing: boolean;
  onPreviewChange: (active: boolean) => void;
  draft: ThemeProfile;
  onDraftChange: (next: ThemeProfile) => void;
  onApply: (next: ThemeProfile) => Promise<void> | void;
  onClose: () => void;
  onNotice: (text: string) => void;
  widgets: WidgetInstance[];
  onWidgetsChange: (next: WidgetInstance[]) => void;
  onDesktopThemeChange: (next: {
    widgets: WidgetInstance[];
    iconLayout: DesktopIconLayout;
    dock?: DesktopIconId[];
    folders?: DesktopFolderMap;
  }) => void;
  pageIcons: DesktopIconLayout;
  iconSkins: Record<string, string | null>;
  wallpaperStyle?: CSSProperties;
};

function IconChevronRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

function IconPalette() {
  return <PaintBucket size={22} strokeWidth={1.75} />;
}

function IconWallpaper() {
  return <Wallpaper size={22} strokeWidth={1.75} />;
}

function IconGrid() {
  return <LayoutGrid size={22} strokeWidth={1.75} />;
}

function IconWidgets() {
  return <AppWindow size={22} strokeWidth={1.75} />;
}

function IconCase() {
  return <Smartphone size={22} strokeWidth={1.75} />;
}

function IconText() {
  return <Type size={22} strokeWidth={1.75} />;
}

function IconCode() {
  return <Code2 size={22} strokeWidth={1.75} />;
}

function IconTransfer() {
  return <Download size={22} strokeWidth={1.75} />;
}

function IconPresets() {
  return <Bookmark size={22} strokeWidth={1.75} />;
}

function IconReset() {
  return <RotateCcw size={22} strokeWidth={1.75} />;
}

const APPEARANCE_SKY = "var(--ui-sky)";
const MENU_ITEMS: Array<{
  section: ThemeMenuItemSection;
  icon: () => React.JSX.Element;
  /** 選單裡用的玻璃圖示名，見 assets/glass-icons/ */
  glass: string;
  label: string;
  desc?: string;
  color?: string;
  glow?: string;
}> = [
  { section: "palette", icon: IconPalette, label: "主題色", desc: "調色盤預設", color: APPEARANCE_SKY, glow: `color-mix(in srgb, ${APPEARANCE_SKY} 35%, transparent)`, glass: "palette" },
  { section: "wallpaper", icon: IconWallpaper, label: "桌布", desc: "桌面背景", color: BINDING_ACCENTS.api, glow: `color-mix(in srgb, ${BINDING_ACCENTS.api} 35%, transparent)`, glass: "wallpaper" },
  { section: "icons", icon: IconGrid, label: "圖示", desc: "App 圖示", color: BINDING_ACCENTS.regex, glow: `color-mix(in srgb, ${BINDING_ACCENTS.regex} 35%, transparent)`, glass: "icons" },
  { section: "widgets", icon: IconWidgets, label: "桌面元件", desc: "小元件", color: APPEARANCE_SKY, glow: `color-mix(in srgb, ${APPEARANCE_SKY} 35%, transparent)`, glass: "widgets" },
  { section: "case", icon: IconCase, label: "狀態列", color: APPEARANCE_SKY, glass: "status-bar" },
  { section: "text", icon: IconText, label: "文字與介面", color: BINDING_ACCENTS.identity, glow: `color-mix(in srgb, ${BINDING_ACCENTS.identity} 35%, transparent)`, glass: "text" },
  { section: "css", icon: IconCode, label: "CSS 變數", desc: "自訂全域樣式變數", color: BINDING_ACCENTS.embedding, glow: `color-mix(in srgb, ${BINDING_ACCENTS.embedding} 35%, transparent)`, glass: "css" },
  { section: "presets", icon: IconPresets, label: "主題預設", desc: "儲存、切換與管理", color: APPEARANCE_SKY, glow: `color-mix(in srgb, ${APPEARANCE_SKY} 35%, transparent)`, glass: "theme-transfer" },
  { section: "transfer", icon: IconTransfer, label: "主題匯入 / 匯出", desc: "備份與遷移", color: BINDING_ACCENTS.api, glow: `color-mix(in srgb, ${BINDING_ACCENTS.api} 35%, transparent)`, glass: "theme-transfer" },
  { section: "reset", icon: IconReset, label: "恢復預設", desc: "重置外觀", color: BINDING_ACCENTS.regex, glow: `color-mix(in srgb, ${BINDING_ACCENTS.regex} 30%, transparent)`, glass: "theme-reset" },
];

const menuIconStyle = (color?: string): CSSProperties => ({
  "--icon-color": color ?? "var(--c-icon)",
} as CSSProperties);

const SECTION_TITLES: Record<Exclude<ThemeSection, "menu">, string> = {
  palette: "主題色",
  wallpaper: "桌布",
  icons: "圖示",
  widgets: "桌面元件",
  case: "手機殼",
  studio: "桌面裝扮",
  surfaces: "桌面材質",
  text: "文字與介面",
  css: "CSS 變數",
};

const THEME_SECTIONS = new Set<string>(["menu", "palette", "wallpaper", "icons", "widgets", "case", "text", "css"]);

function isThemeSection(value: string): value is ThemeSection {
  return THEME_SECTIONS.has(value);
}

/** 這張素材還有沒有別的地方在用（共用同一張時不能刪掉檔案） */
function themeStillUses(theme: ThemeProfile, assetId: string): boolean {
  return [
    theme.wallpaperAssetId,
    theme.fontAssetId,
    theme.dockSkinAssetId,
    ...theme.wallpaperLibrary,
    ...Object.values(theme.iconSkins),
    ...theme.iconSchemes.flatMap(scheme => Object.values(scheme.iconSkins)),
  ].includes(assetId);
}

async function releaseThemeAsset(assetId: string, theme: ThemeProfile): Promise<void> {
  if (/^https?:\/\//i.test(assetId) || themeStillUses(theme, assetId)
    || loadDIYTemplates().some(template => template.bgAssetId === assetId)) return;
  await deleteThemeAsset(assetId);
}

// 桌布的選擇次序：上傳期間使用者又選了別張，晚回來的圖只收進桌布庫
let wallpaperChoice = 0;
let fontChoice = 0;

type ApplyAppearance = (next: ThemeProfile, source?: "slider") => Promise<void> | void;

// Keep direct actions synchronous. Range inputs render from the draft and
// coalesce writes until a pause, a release or a transition out of the editor.
function useAppearanceUpdates(onDraftChange: PhoneThemeAppProps["onDraftChange"], persist: PhoneThemeAppProps["onApply"]) {
  const pending = useRef<{ save: () => void; timer: number } | null>(null);
  const clear = useCallback(() => {
    const last = pending.current;
    pending.current = null;
    if (last) window.clearTimeout(last.timer);
    return last;
  }, []);
  const flush = useCallback(() => clear()?.save(), [clear]);
  useLayoutEffect(() => {
    const onVisibility = () => { if (document.hidden) flush(); };
    const events = ["pointerup", "pointercancel", "pagehide", "blur"] as const;
    for (const event of events) window.addEventListener(event, flush, true);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      for (const event of events) window.removeEventListener(event, flush, true);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [flush]);

  const apply: ApplyAppearance = useCallback((next: ThemeProfile, source?: "slider") => {
    clear();
    if (source !== "slider") return persist(next);
    onDraftChange(next);
    pending.current = {
      save: () => { void persist(next); },
      timer: window.setTimeout(flush, 300),
    };
  }, [clear, flush, onDraftChange, persist]);
  return { apply, flush };
}

export function PhoneThemeApp({
  startEditing,
  onPreviewChange,
  pageIndex,
  pageCount,
  onPageChange,
  draft,
  onDraftChange: publishDraft,
  onApply: persist,
  onClose,
  onNotice,
  widgets,
  onWidgetsChange,
  onDesktopThemeChange,
  pageIcons,
  iconSkins,
  wallpaperStyle,
}: PhoneThemeAppProps) {
  // 上傳這類要等的工作回來時，要以「當下」的設定為底，不能用開始時那份
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const onDraftChange = useCallback((next: ThemeProfile) => {
    draftRef.current = next;
    publishDraft(next);
  }, [publishDraft]);
  // 外觀整個關掉之後，以存下來的那份為準
  const getDraft = useCallback(() => mounted.current ? draftRef.current : readThemeProfile(), []);
  const { apply: onApply, flush } = useAppearanceUpdates(onDraftChange, persist);
  const [section, setSection] = useState<ThemeSection>(() => {
    if (startEditing) return "studio";
    if (typeof window !== "undefined") {
      const pending = sessionStorage.getItem("mascot-theme-section");
      if (pending) {
        sessionStorage.removeItem("mascot-theme-section");
        return isThemeSection(pending) ? pending : "menu";
      }
    }
    return "menu";
  });
  const [showStatusBarAdjust, setShowStatusBarAdjust] = useState(false);
  const [systemBarShown, setSystemBarShown] = useState(() => typeof document !== "undefined" && readPwaDisplayPreference(document.cookie) === "standalone");
  const [showThemeTransfer, setShowThemeTransfer] = useState(false);
  const [themeTransferBusy, setThemeTransferBusy] = useState(false);
  const [showThemePresets, setShowThemePresets] = useState(false);
  const [themePresets, setThemePresets] = useState<ThemePreset[]>([]);
  const [presetName, setPresetName] = useState("");
  const [presetBusyId, setPresetBusyId] = useState<string | null>(null);
  const [presetPendingDelete, setPresetPendingDelete] = useState<ThemePreset | null>(null);
  const [confirmThemeReset, setConfirmThemeReset] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  const statusBarTop = Number(draft.cssOverrides["--status-bar-top"]?.replace("px", "") || "12");
  const islandHidden = draft.cssOverrides["--status-island-visibility"] === "hidden";

  const openThemePresets = useCallback(() => {
    setThemePresets(readThemePresets());
    setPresetName(draft.name === "預設主題" ? "" : draft.name);
    setShowThemePresets(true);
  }, [draft.name]);

  const handleSaveThemePreset = useCallback(() => {
    try {
      const saved = saveThemePreset(presetName, {
        themeProfile: draft,
        iconLayout: pageIcons,
        widgets,
      });
      setThemePresets(readThemePresets());
      setPresetName(saved.name);
      onNotice(`已儲存主題預設「${saved.name}」`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "主題預設儲存失敗");
    }
  }, [draft, onNotice, pageIcons, presetName, widgets]);

  const handleApplyThemePreset = useCallback(async (preset: ThemePreset) => {
    setPresetBusyId(preset.id);
    try {
      const nextThemeProfile = normalizeThemeProfile({
        ...preset.themeProfile,
        // 桌布庫是使用者的公共素材庫，不應因為切換預設而丟掉其他已上傳桌布。
        wallpaperLibrary: Array.from(new Set([
          ...draft.wallpaperLibrary,
          ...preset.themeProfile.wallpaperLibrary,
        ])),
      });
      onDesktopThemeChange({
        widgets: preset.widgets,
        iconLayout: preset.iconLayout,
        dock: preset.dock,
        folders: preset.folders,
      });
      await onApply(nextThemeProfile);
      onDraftChange(nextThemeProfile);
      setShowThemePresets(false);
      onNotice(`已切換到主題預設「${preset.name}」`);
    } catch (error) {
      console.error(error);
      onNotice(error instanceof Error ? error.message : "主題預設套用失敗");
    } finally {
      setPresetBusyId(null);
    }
  }, [draft.wallpaperLibrary, onApply, onDesktopThemeChange, onDraftChange, onNotice]);

  const handleDeleteThemePreset = useCallback(() => {
    if (!presetPendingDelete) return;
    deleteThemePreset(presetPendingDelete.id);
    setThemePresets(readThemePresets());
    onNotice(`已刪除主題預設「${presetPendingDelete.name}」，目前外觀不受影響`);
    setPresetPendingDelete(null);
  }, [onNotice, presetPendingDelete]);

  const handleExportTheme = useCallback(async () => {
    setThemeTransferBusy(true);
    try {
      const result = await createThemePackageBlob({
        themeProfile: draft,
        iconLayout: pageIcons,
        widgets
      });
      const { downloadFile } = await import("@/lib/download-utils");
      await downloadFile(result.blob, result.fileName);
      setShowThemeTransfer(false);
      const missing = result.missingAssetCount > 0 ? `有 ${result.missingAssetCount} 個素材找不到，沒有打包。` : "";
      onNotice(`已匯出主題包：${result.summary.assetCount} 個資源，${result.summary.widgetCount} 個桌面元件。${missing}`);
    } catch (error) {
      console.error(error);
      onNotice(error instanceof Error ? error.message : "主題匯出失敗");
    } finally {
      setThemeTransferBusy(false);
    }
  }, [draft, onNotice, pageIcons, widgets]);

  const handleImportFileChange = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    setThemeTransferBusy(true);
    try {
      const result = await installThemePackageFile(file);
      onDesktopThemeChange({ widgets: result.widgets, iconLayout: result.iconLayout, dock: result.dock, folders: result.folders });
      await onApply(result.themeProfile);
      onDraftChange(result.themeProfile);
      setShowThemeTransfer(false);
      onNotice(`已匯入主題包：${result.summary.assetCount} 個資源，${result.summary.widgetCount} 個桌面元件。`);
    } catch (error) {
      console.error(error);
      onNotice(error instanceof Error ? error.message : "主題匯入失敗");
    } finally {
      setThemeTransferBusy(false);
    }
  }, [onApply, onDesktopThemeChange, onDraftChange, onNotice]);

  const handleResetTheme = useCallback(async () => {
    setThemeTransferBusy(true);
    try {
      const result = await resetThemePackageState();
      onDesktopThemeChange({ widgets: result.widgets, iconLayout: result.iconLayout, dock: result.dock, folders: result.folders });
      await onApply(result.themeProfile);
      onDraftChange(result.themeProfile);
      setConfirmThemeReset(false);
      onNotice("已恢復預設外觀，桌布庫、自訂元件和自訂 App 已保留。");
    } catch (error) {
      console.error(error);
      onNotice(error instanceof Error ? error.message : "恢復預設失敗");
    } finally {
      setThemeTransferBusy(false);
    }
  }, [onApply, onDesktopThemeChange, onDraftChange, onNotice]);

  function handleBack() {
    flush();
    if (section === "menu") {
      onClose();
    } else {
      setSection("menu");
    }
  }

  const bodyScroll = useReturnScroll<HTMLDivElement>("menu", section !== "menu");
  const editing = section === "studio" || section === "surfaces" || section === "text" || section === "icons" || section === "wallpaper";
  useLayoutEffect(() => {
    onPreviewChange(editing);
    return () => onPreviewChange(false);
  }, [editing, onPreviewChange]);

  if (editing) {
    const controls = { draft, getDraft, onDraftChange, onApply, onNotice };
    return (
      <DesktopCustomizer tab={section} onTab={next => { flush(); setSection(next); }} draft={draft} onApply={onApply}
        pageIndex={pageIndex} pageCount={pageCount} onPageChange={onPageChange}
        onBack={handleBack} onSave={async () => {
          await onApply(draft);
          onNotice("已儲存外觀");
          onClose();
        }}>
        {section === "wallpaper" && <WallpaperPage {...controls} />}
        {section === "icons" && <IconSkinPage {...controls} />}
        {section === "text" && <TextScalePage {...controls} onIconStyle={() => setSection("studio")} />}
      </DesktopCustomizer>
    );
  }
  const glyph = draft.cssOverrides["--ui-icon-style"] as keyof typeof GLYPHS;

  const title = section === "menu" ? "外觀" : SECTION_TITLES[section];

  return (
    <PageShell title={title} onBack={handleBack} bodyRef={bodyScroll}>
        {section === "menu" ? (
          <div className="page-menu appearance-main-menu">
            <button type="button" className="ac-entry" onClick={() => setSection("studio")}>
              <span className="ac-signature">Float</span>
              <span><strong>桌面裝扮</strong><small>{GLYPHS[glyph] || GLYPHS[DEFAULT_GLYPH]} · {MATERIALS[surfaceSettings(draft.cssOverrides, "icon").material]}</small></span>
              <IconChevronRight />
            </button>
            <ColorSchemePicker onNotice={onNotice} />
            {/* Section 1: 外觀定製 — 2x2 card grid */}
            <div>
              <h3 className="appearance-menu-section-title">外觀</h3>
              <div className="card-grid mt-2.5">
                {MENU_ITEMS.filter(item => ["palette", "wallpaper", "icons", "widgets"].includes(item.section)).map((item) => (
                  <button
                    key={item.section}
                    className="app-card card-card"
                    type="button"
                    onClick={() => {
                      if (item.section !== "transfer" && item.section !== "reset" && item.section !== "presets") {
                        setSection(item.section);
                      }
                    }}
                  >
                    <span className="card-icon card-icon-glass">
                      <GlassIcon name={item.glass} className={item.color === APPEARANCE_SKY ? "ac-sky-icon" : undefined} />
                    </span>
                    <span className="card-card-body">
                      <span className="card-label">{item.label}</span>
                      <span className="card-desc">{item.desc}</span>
                    </span>
                    <span className="card-card-chevron" aria-hidden="true"><IconChevronRight /></span>
                  </button>
                ))}
              </div>
            </div>

            {/* Section 2: 系統設定 — Glass list group (has toggle) */}
            <div>
              <h3 className="appearance-menu-section-title">系統設定</h3>
              <div className="menu-group mt-2.5">
                {/* 狀態列開關 + 位置調節 */}
                {(() => {
                  const caseItem = MENU_ITEMS.find(i => i.section === "case")!;
                  return (
                    <div className="menu-item cursor-pointer" onClick={() => setShowStatusBarAdjust(true)}>
                      <span className="card-icon card-icon-glass"><GlassIcon name={caseItem.glass} className="ac-sky-icon" /></span>
                      <span className="menu-label appearance-menu-item-label">{caseItem.label}</span>
                      <label
                        className="block w-10 h-[22px] cursor-pointer relative shrink-0 after:absolute after:-inset-x-1 after:-inset-y-[11px] after:content-[''] ml-auto"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          aria-label={caseItem.label}
                          checked={!draft.hideTopBar}
                          onChange={(e) => { const next = { ...draft, hideTopBar: !e.target.checked }; onDraftChange(next); onApply(next); }}
                          className="w-full h-full rounded-[11px] m-0 outline-none"
                          style={{
                            appearance: "none",
                            backgroundColor: !draft.hideTopBar ? "var(--c-success)" : TOGGLE_OFF,
                            transition: "0.2s",
                          }}
                        />
                        <div className="absolute w-[18px] h-[18px] bg-white rounded-full top-[2px] pointer-events-none" style={{
                          left: !draft.hideTopBar ? 20 : 2,
                          transition: "0.2s",
                          boxShadow: "0 2px 4px rgba(0,0,0,0.15)",
                        }} />
                      </label>
                    </div>
                  );
                })()}
                {MENU_ITEMS.filter(item => ["text"].includes(item.section)).map((item) => (
                  <button
                    key={item.section}
                    className="menu-item"
                    type="button"
                    onClick={() => setSection("text")}
                  >
                    <span className="card-icon card-icon-glass">
                      <GlassIcon name={item.glass} />
                    </span>
                    <span className="menu-label appearance-menu-item-label">{item.label}</span>
                    <span className="menu-right">
                      <IconChevronRight />
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Section 3: 高階 — Featured card for CSS */}
            {(() => {
              const presetItem = MENU_ITEMS.find(i => i.section === "presets")!;
              return (
                <div>
                  <h3 className="appearance-menu-section-title">主題預設</h3>
                  <button
                    className="app-card card-featured mt-2.5"
                    type="button"
                    onClick={openThemePresets}
                  >
                    <span className="card-icon" style={menuIconStyle(presetItem.color)}>
                      <Bookmark size={21} strokeWidth={1.75} />
                    </span>
                    <div className="card-featured-body">
                      <div className="card-featured-label">{presetItem.label}</div>
                      <div className="card-featured-desc">{presetItem.desc}</div>
                    </div>
                    <span className="card-featured-chevron"><IconChevronRight /></span>
                  </button>
                </div>
              );
            })()}

            {/* Section 4: 高階 — Featured card for CSS */}
            {(() => {
              const cssItem = MENU_ITEMS.find(i => i.section === "css")!;
              return (
                <div>
                  <h3 className="appearance-menu-section-title">進階</h3>
                  <button
                    className="app-card card-featured mt-2.5"
                    type="button"
                    onClick={() => setSection("css")}
                  >
                    <span className="card-icon card-icon-glass">
                      <GlassIcon name={cssItem.glass} />
                    </span>
                    <div className="card-featured-body">
                      <div className="card-featured-label">{cssItem.label}</div>
                      <div className="card-featured-desc">{cssItem.desc}</div>
                    </div>
                    <span className="card-featured-chevron"><IconChevronRight /></span>
                  </button>
                </div>
              );
            })()}

            {/* Section 5: 系統 — 2-column card grid */}
            <div>
              <h3 className="appearance-menu-section-title">系統</h3>
              <div className="card-grid mt-2.5">
                {MENU_ITEMS.filter(item => ["transfer", "reset"].includes(item.section)).map((item) => (
                  <button
                    key={item.section}
                    className="app-card card-card"
                    type="button"
                    onClick={() => {
                      if (item.section === "transfer") {
                        setShowThemeTransfer(true);
                      } else {
                        setConfirmThemeReset(true);
                      }
                    }}
                  >
                    <span className="card-icon card-icon-glass">
                      <GlassIcon name={item.glass} />
                    </span>
                    <span className="card-card-body">
                      <span className="card-label">{item.label}</span>
                      {item.desc && <span className="card-desc">{item.desc}</span>}
                    </span>
                    <span className="card-card-chevron" aria-hidden="true"><IconChevronRight /></span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : section === "widgets" ? (
          <WidgetManagerPage
            widgets={widgets}
            onWidgetsChange={onWidgetsChange}
            pageIcons={pageIcons}
            iconSkins={iconSkins}
            wallpaperStyle={wallpaperStyle}
          />
        ) : section === "palette" ? (
          <PalettePresetPage draft={draft} onDraftChange={onDraftChange} onApply={onApply} onNotice={onNotice} />
        ) : section === "css" ? (
          <GlobalCSSPage draft={draft} onDraftChange={onDraftChange} onApply={onApply} onNotice={onNotice} />
        ) : (
          <div className="flex-1 overflow-y-auto items-start justify-center flex">
            <p className="ts-14 text-[var(--c-icon)]">{"\u300C"}{SECTION_TITLES[section]}{"」功能開發中…"}</p>
          </div>
        )}
      {/* 不限定 accept：.ai-theme 是自訂字尾，iOS「檔案」選擇器會把
          沒有註冊 UTI 的型別置灰導致選不中。放開後由 installThemePackageFile
          校驗包內 manifest.json，非法檔案照樣會被拒。 */}
      <input
        ref={importFileRef}
        type="file"
        className="hidden"
        onChange={handleImportFileChange}
      />
      {showThemeTransfer && createPortal(
        <ContentDialog
          title="主題匯入 / 匯出"
          confirmLabel=""
          cancelLabel="關閉"
          onConfirm={() => setShowThemeTransfer(false)}
          onCancel={() => {
            if (!themeTransferBusy) setShowThemeTransfer(false);
          }}
        >
          <div className="flex flex-col gap-4">
            <p className="ts-13 leading-relaxed text-[var(--c-text)]">
              主題包會包含主題色、目前使用的桌布、圖示、桌面元件、自訂元件，以及桌面圖示和元件位置。
            </p>
            <div className="grid grid-cols-2 gap-8 py-1">
              <button
                type="button"
                className="inline-flex min-h-[74px] flex-col items-center justify-center gap-2 bg-transparent px-2 text-xs text-[var(--c-text-title)] transition-all active:scale-95 disabled:opacity-40"
                onClick={() => importFileRef.current?.click()}
                disabled={themeTransferBusy}
              >
                <span className="card-icon" style={menuIconStyle(BINDING_ACCENTS.api)}>
                  <Upload size={20} strokeWidth={1.75} />
                </span>
                <span>匯入</span>
              </button>
              <button
                type="button"
                className="inline-flex min-h-[74px] flex-col items-center justify-center gap-2 bg-transparent px-2 text-xs text-[var(--c-text-title)] transition-all active:scale-95 disabled:opacity-40"
                onClick={handleExportTheme}
                disabled={themeTransferBusy}
              >
                <span className="card-icon" style={menuIconStyle(BINDING_ACCENTS.embedding)}>
                  <Download size={20} strokeWidth={1.75} />
                </span>
                <span>匯出</span>
              </button>
            </div>
          </div>
        </ContentDialog>,
        document.querySelector(".phone-shell") ?? document.body
      )}
      {showThemePresets && createPortal(
        <ContentDialog
          title="主題預設"
          confirmLabel=""
          cancelLabel="關閉"
          onConfirm={() => setShowThemePresets(false)}
          onCancel={() => {
            if (!presetBusyId) setShowThemePresets(false);
          }}
        >
          <div className="flex flex-col gap-4">
            <div className="flex gap-2">
              <input
                className="ui-input min-w-0 flex-1"
                value={presetName}
                maxLength={24}
                placeholder="輸入預設名稱"
                onChange={(event) => setPresetName(event.target.value)}
                onKeyDown={(event) => {
                  // 注音等輸入法選字的 Enter 不算送出
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) handleSaveThemePreset();
                }}
              />
              <button
                type="button"
                className="ui-btn ui-btn-primary shrink-0"
                onClick={handleSaveThemePreset}
              >
                <Save size={16} />
                儲存
              </button>
            </div>
            <p className="ts-11 leading-relaxed text-[var(--c-icon)]">
              儲存目前主題色、桌布、圖示、桌面元件、文字與 CSS；同名儲存會更新原預設。最多 {THEME_PRESET_LIMIT} 個。
            </p>
            <div className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-1">
              {themePresets.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--c-card-border)] px-4 py-8 text-center ts-13 text-[var(--c-icon)]">
                  還沒有儲存主題預設
                </div>
              ) : themePresets.map((preset) => (
                <div
                  key={preset.id}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--c-card-border)] bg-[var(--c-card)] px-3 py-3"
                >
                  <span
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                    style={{ ...menuIconStyle(APPEARANCE_SKY), color: APPEARANCE_SKY, background: `color-mix(in srgb, ${APPEARANCE_SKY} 12%, transparent)` }}
                  >
                    <Bookmark size={18} strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 break-words ts-14 text-[var(--c-text-title)]">{preset.name}</div>
                    <div className="mt-0.5 ts-10 text-[var(--c-icon)]">
                      {new Date(preset.updatedAt).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="inline-flex h-9 min-w-[56px] shrink-0 items-center justify-center gap-1 rounded-xl px-2 ts-11 transition active:scale-95 disabled:opacity-40"
                    style={{ background: "var(--c-icon-active)", color: "var(--c-on-active)" }}
                    disabled={Boolean(presetBusyId)}
                    onClick={() => void handleApplyThemePreset(preset)}
                  >
                    <CheckCircle2 size={15} />
                    {presetBusyId === preset.id ? "切換中" : "使用"}
                  </button>
                  <button
                    type="button"
                    aria-label={`刪除${preset.name}`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--c-danger)] transition active:scale-90 disabled:opacity-40"
                    disabled={Boolean(presetBusyId)}
                    onClick={() => setPresetPendingDelete(preset)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              ))}
            </div>
            <p className="ts-11 leading-relaxed text-[var(--c-icon)]">
              刪除預設不會刪除目前正在使用的外觀，也不會刪除桌布庫中的圖片。
            </p>
          </div>
        </ContentDialog>,
        document.querySelector(".phone-shell") ?? document.body
      )}
      {/* 跟預設視窗放同一層、排在它後面，才會疊在上面 */}
      {presetPendingDelete && createPortal(
        <ConfirmDialog
          title="刪除主題預設？"
          message={`將刪除「${presetPendingDelete.name}」，刪除後無法復原。目前正在使用的外觀不會改變。`}
          icon={Trash2}
          variant="danger"
          confirmLabel="刪除"
          cancelLabel="取消"
          onConfirm={handleDeleteThemePreset}
          onCancel={() => setPresetPendingDelete(null)}
        />,
        document.querySelector(".phone-shell") ?? document.body
      )}
      {confirmThemeReset && (
        <ConfirmDialog
          title="恢復預設外觀？"
          message="將恢復預設主題色、目前桌布、圖示、桌面元件和桌面位置；已匯入的桌布庫和自訂元件會保留，但不會繼續應用在桌面上。已安裝的自訂 App 圖示會自動排回桌面空位。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel={themeTransferBusy ? "恢復中" : "恢復預設"}
          cancelLabel="取消"
          onConfirm={themeTransferBusy ? () => {} : handleResetTheme}
          onCancel={() => {
            if (!themeTransferBusy) setConfirmThemeReset(false);
          }}
        />
      )}
      {showStatusBarAdjust && createPortal(
        <ContentDialog
          title={"狀態列"}
          confirmLabel={"確定"}
          cancelLabel={"重置"}
          onConfirm={() => setShowStatusBarAdjust(false)}
          onCancel={(event?: React.MouseEvent) => {
            // 點視窗外面也會走到這裡：只關閉，按「重置」才清掉偏移
            if (event?.currentTarget.classList.contains("modal-overlay")) {
              flush();
              setShowStatusBarAdjust(false);
              return;
            }
            const next = { ...draft, cssOverrides: { ...draft.cssOverrides } };
            delete next.cssOverrides["--status-bar-top"];
            onDraftChange(next);
            onApply(next);
            setShowStatusBarAdjust(false);
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "var(--c-text)" }}>{"顯示系統狀態列"}</span>
              <label className="block w-10 h-[22px] cursor-pointer relative shrink-0 after:absolute after:-inset-x-1 after:-inset-y-[11px] after:content-['']" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label="顯示系統狀態列"
                  checked={systemBarShown}
                  onChange={(e) => {
                    const shown = e.target.checked;
                    setSystemBarShown(shown);
                    writePwaDisplayPreference(shown ? "standalone" : "fullscreen");
                    if (shown && document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
                    onNotice(shown ? "已開啟系統狀態列，重新新增到桌面後完全生效" : "已恢復沉浸式全螢幕，重新新增到桌面後完全生效");
                  }}
                  className="w-full h-full rounded-[11px] m-0 outline-none"
                  style={{ appearance: "none", backgroundColor: systemBarShown ? "var(--c-success)" : TOGGLE_OFF, transition: "0.2s" }}
                />
                <div className="absolute w-[18px] h-[18px] bg-white rounded-full top-[2px] pointer-events-none" style={{ left: systemBarShown ? 20 : 2, transition: "0.2s", boxShadow: "0 2px 4px rgba(0,0,0,0.15)" }} />
              </label>
            </div>
            <p style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", color: "var(--c-icon)", lineHeight: 1.4 }}>
              {"顯示手機系統自己的狀態列（時間/電量/通知），退出沉浸式全螢幕，Android 不再反覆彈全螢幕提示。開啟後本頁的虛擬狀態列不再顯示；已裝到桌面的需刪除後重新「新增到主螢幕」才完全生效。"}
            </p>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "var(--c-text)" }}>{"頂部偏移"}</span>
              <span style={{ fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "var(--c-text-title)", fontWeight: "var(--float-weight, 400)" }}>{statusBarTop}px</span>
            </div>
            <input
              type="range"
              min={-40}
              max={40}
              step={1}
              value={statusBarTop}
              onChange={(e) => {
                const val = Number(e.target.value);
                const next = { ...draft, cssOverrides: { ...draft.cssOverrides, "--status-bar-top": `${val}px` } };
                onApply(next, "slider");
              }}
              className="ui-slider"
              data-ui="slider"
            />
            <p style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", color: "var(--c-icon)", lineHeight: 1.4 }}>
              {"調節狀態列文字和圖示的垂直位置，配合不同裝置。可設為負值上移（頂部空間偏大的瀏覽器如 Edge 適用）。點「重置」恢復預設值。"}
            </p>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
              <span style={{ fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "var(--c-text)" }}>{"隱藏靈動島"}</span>
              <label
                className="block w-10 h-[22px] cursor-pointer relative shrink-0 after:absolute after:-inset-x-1 after:-inset-y-[11px] after:content-['']"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="checkbox"
                  aria-label="隱藏靈動島"
                  checked={islandHidden}
                  onChange={(e) => {
                    const next = { ...draft, cssOverrides: { ...draft.cssOverrides, "--status-island-visibility": e.target.checked ? "hidden" : "visible" } };
                    onDraftChange(next);
                    onApply(next);
                  }}
                  className="w-full h-full rounded-[11px] m-0 outline-none"
                  style={{ appearance: "none", backgroundColor: islandHidden ? "var(--c-success)" : TOGGLE_OFF, transition: "0.2s" }}
                />
                <div className="absolute w-[18px] h-[18px] bg-white rounded-full top-[2px] pointer-events-none" style={{ left: islandHidden ? 20 : 2, transition: "0.2s", boxShadow: "0 2px 4px rgba(0,0,0,0.15)" }} />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
              <span style={{ fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "var(--c-text)" }}>{"狀態列佔位上移"}</span>
              <span style={{ fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", color: "var(--c-text-title)", fontWeight: "var(--float-weight, 400)" }}>{draft.statusBarDropPx ?? 0}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={120}
              step={1}
              value={draft.statusBarDropPx ?? 0}
              onChange={(e) => {
                const next = { ...draft, statusBarDropPx: Number(e.target.value) };
                onApply(next, "slider");
              }}
              className="ui-slider"
              data-ui="slider"
            />
            <p style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", color: "var(--c-icon)", lineHeight: 1.4 }}>
              {"Android 部分瀏覽器不能全螢幕（底部被真實狀態列頂出螢幕）時調大：把整塊畫面上移、裁掉頂部狀態列佔位，讓底部欄回到螢幕內。調到剛好鋪滿即可（約等於真實狀態列高度）。iOS 能正常全螢幕，保持 0。"}
            </p>
          </div>
        </ContentDialog>,
        document.querySelector(".phone-shell") ?? document.body
      )}
    </PageShell>
  );
}

/* ══════════════════════════════════════════
   Palette (Seed Color) Editor
   ══════════════════════════════════════════ */

/** 關著的開關底色：跟共用的 .ui-toggle 一樣，深淺都看得見外框 */
const TOGGLE_OFF = "color-mix(in srgb, var(--c-text-title) 52%, var(--c-panel))";

type ColorItem = { key: string; label: string; defaultValue: string };
const COLOR_ITEMS: ColorItem[] = [
  { key: "--c-header-bg", label: "標題欄", defaultValue: "#FFFFFF" },
  { key: "--c-page-body-bg", label: "內容區", defaultValue: "#F1F2F6" },
  { key: "--c-card", label: "卡片", defaultValue: "rgba(255, 255, 255, 0.7)" },
  { key: "--c-card-border", label: "卡片邊框", defaultValue: "#E0E0E0" },
  { key: "--c-panel", label: "面板", defaultValue: "#FFFFFF" },
  { key: "--c-panel-border", label: "面板邊框", defaultValue: "#D9DADB" },
  { key: "--c-input", label: "輸入框", defaultValue: "#F2F3F5" },
  { key: "--c-input-border", label: "輸入框邊框", defaultValue: "rgba(224, 226, 229, 0)" },
];

/** Parse any CSS color string into { hex, alpha } */
function parseColorAlpha(val: string): { hex: string; alpha: number } {
  const rgbaMatch = val.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*([\d.]+)(%?))?\s*\)/);
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]), g = Number(rgbaMatch[2]), b = Number(rgbaMatch[3]);
    const a = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) / (rgbaMatch[5] ? 100 : 1) : 1;
    const hex = `#${[r, g, b].map(c => c.toString(16).padStart(2, "0")).join("")}`;
    return { hex, alpha: a };
  }
  if (/^#[\da-f]{4}$/i.test(val)) return parseColorAlpha(`#${[...val.slice(1)].map(c => c + c).join("")}`);
  if (val.startsWith("#") && (val.length === 4 || val.length === 7 || val.length === 9)) {
    if (val.length === 9) {
      const a = parseInt(val.slice(7, 9), 16) / 255;
      return { hex: val.slice(0, 7), alpha: a };
    }
    return { hex: val.length === 4 ? `#${val[1]}${val[1]}${val[2]}${val[2]}${val[3]}${val[3]}` : val, alpha: 1 };
  }
  return { hex: "#000000", alpha: 1 };
}

/** 色盤看不懂的寫法（hsl、顏色名稱、oklch…）先讓瀏覽器畫出來再讀 */
function toPlainColor(value: string): string {
  if (/^(#[\da-f]{3,8}|rgba?\(\s*\d+[\s,]+\d+[\s,]+\d+\s*([,/]\s*[\d.]+%?\s*)?\))$/i.test(value.trim())) return value.trim();
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return value;
  const shell = document.querySelector(".phone-shell") ?? document.documentElement;
  const probe = document.createElement("span");
  probe.hidden = true;
  probe.style.color = value;
  if (!probe.style.color) return value;
  shell.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  if (/^rgba?\(/.test(computed)) return computed;
  context.fillStyle = computed;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
}

/** 讀出外殼目前真正用的顏色（主題或美化包給的），沒自訂過的色塊顯示這個 */
function readCurrentColors(): Record<string, string> {
  const shell = document.querySelector(".phone-shell") ?? document.documentElement;
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const computed = getComputedStyle(shell);
  const probe = document.createElement("span");
  probe.hidden = true;
  shell.appendChild(probe);
  const colors: Record<string, string> = {};
  for (const { key } of COLOR_ITEMS) {
    if (!context || !computed.getPropertyValue(key).trim()) continue;
    probe.style.color = `var(${key})`;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    // 全透明也是她設定的顏色，照樣讀回來（色相從算好的值拿，畫布上會變黑）
    if (!a) {
      const { hex, alpha } = parseColorAlpha(getComputedStyle(probe).color);
      if (alpha === 0) colors[key] = buildColor(hex, 0);
    } else colors[key] = `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
  }
  probe.remove();
  return colors;
}

/** Build CSS color string from hex + alpha */
function buildColor(hex: string, alpha: number): string {
  if (alpha >= 1) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function PalettePresetPage({
  draft,
  onDraftChange,
  onApply,
  onNotice,
}: {
  draft: ThemeProfile;
  onDraftChange: (next: ThemeProfile) => void;
  onApply: (next: ThemeProfile) => Promise<void> | void;
  onNotice: (text: string) => void;
}) {
  // 這一頁改過、還沒套用的顏色
  const pendingColors = useRef(new Map<string, { before?: string; after?: string }>());
  const latest = useRef({ draft, onDraftChange, onNotice });
  latest.current = { draft, onDraftChange, onNotice };
  // 用 layout effect：離開的當下就改回去，緊接著的下一個操作拿不到沒套用的顏色
  useLayoutEffect(() => () => {
    const { draft, onDraftChange, onNotice } = latest.current;
    const cssOverrides = { ...draft.cssOverrides };
    let restored = false;
    for (const [key, { before, after }] of pendingColors.current) {
      if (cssOverrides[key] !== after || before === after) continue;
      if (before === undefined) delete cssOverrides[key];
      else cssOverrides[key] = before;
      restored = true;
    }
    pendingColors.current.clear();
    if (!restored) return;
    onDraftChange(normalizeThemeProfile({ ...draft, cssOverrides }));
    onNotice("顏色沒有按「套用」，已改回原本的");
  }, []);

  function handleColorChange(key: string, value: string) {
    const newOverrides = { ...draft.cssOverrides };
    if (!value.trim()) {
      delete newOverrides[key];
    } else {
      newOverrides[key] = value.trim();
    }
    const next = normalizeThemeProfile({ ...draft, cssOverrides: newOverrides });
    const pending = pendingColors.current.get(key);
    pendingColors.current.set(key, { before: pending ? pending.before : draft.cssOverrides[key], after: next.cssOverrides[key] });
    onDraftChange(next);
  }

  async function handleApplyAll() {
    try {
      await onApply(draft);
    } catch (error) {
      console.error(error);
      onNotice("主題色沒有套用成功，請再試一次");
      return;
    }
    pendingColors.current.clear();
    onNotice("主題色已套用");
  }

  async function handleReset() {
    const newOverrides = { ...draft.cssOverrides };
    for (const item of COLOR_ITEMS) {
      delete newOverrides[item.key];
    }
    const next = normalizeThemeProfile({ ...draft, cssOverrides: newOverrides });
    pendingColors.current.clear();
    onDraftChange(next);
    try {
      await onApply(next);
    } catch (error) {
      console.error(error);
      onNotice("預設顏色沒有存成功，請再試一次");
      return;
    }
    onNotice("已恢復預設顏色");
  }

  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [currentColors, setCurrentColors] = useState<Record<string, string>>({});
  useLayoutEffect(() => {
    const read = () => setCurrentColors(readCurrentColors());
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-dark", "data-float-theme"] });
    return () => observer.disconnect();
  }, [draft]);
  const customCount = COLOR_ITEMS.filter(item => draft.cssOverrides[item.key]).length;

  return (
    <div className="theme-section-page" data-bottom-reserve>
      <div className="flex flex-col gap-4">
        <div>
          <div className="grid grid-cols-4 gap-2">
            {COLOR_ITEMS.map((seed) => {
              const currentValue = draft.cssOverrides[seed.key] || currentColors[seed.key] || seed.defaultValue;
              const isActive = activeKey === seed.key;
              return (
                <div key={seed.key} className="flex flex-col items-center cursor-pointer" onClick={() => setActiveKey(isActive ? null : seed.key)}>
                  <div className="relative w-full aspect-square rounded-lg overflow-hidden border-2"
                    style={{
                      backgroundImage: "conic-gradient(#ccc 25%, #fff 25% 50%, #ccc 50% 75%, #fff 75%)",
                      backgroundSize: "8px 8px",
                      borderColor: isActive ? "var(--c-icon-active)" : "var(--c-card-border)",
                    }}>
                    <div className="absolute inset-0" style={{ background: currentValue }} />
                  </div>
                  <div className="ts-10 mt-1 text-center leading-tight truncate w-full">{seed.label}</div>
                </div>
              );
            })}
          </div>
          {activeKey && (() => {
            const seed = COLOR_ITEMS.find(s => s.key === activeKey);
            if (!seed) return null;
            const currentValue = draft.cssOverrides[seed.key] || currentColors[seed.key] || seed.defaultValue;
            const { hex, alpha } = parseColorAlpha(toPlainColor(currentValue));
            return (
              <div className="mt-3 rounded-xl bg-[var(--c-card)] border border-[var(--c-card-border)] overflow-hidden">
                <label className="relative block w-full h-[120px] cursor-pointer"
                  style={{ backgroundImage: "conic-gradient(#ccc 25%, #fff 25% 50%, #ccc 50% 75%)", backgroundSize: "12px 12px" }}>
                  <div className="absolute inset-0" style={{ background: currentValue }} />
                  <input type="color" value={hex}
                    onChange={(e) => handleColorChange(seed.key, buildColor(e.target.value, alpha))}
                    className="absolute inset-0 opacity-0 cursor-pointer" />
                </label>
                <div className="px-3 py-2.5 flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <span className="ts-11 text-[var(--c-text)] flex-shrink-0">透明度</span>
                    <input type="range" min={0} max={100} step="any"
                      value={alpha * 100}
                      onChange={(e) => handleColorChange(seed.key, buildColor(hex, Number(e.target.value) / 100))}
                      className="ui-slider flex-1" />
                    <span className="ui-slider-value">{Math.round(alpha * 100)}%</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="ts-12">{seed.label}</span>
                    <span className="ts-10 text-[var(--c-text)] font-mono">{seed.key}</span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
      <div className="flex items-center gap-2 mt-4">
        <button
          type="button"
          className="ui-btn ui-btn-outline flex-1"
          onClick={() => { if (customCount) setConfirmReset(true); else handleReset(); }}
        >
          <RotateCcw size={15} strokeWidth={1.8} />
          <span>重置</span>
        </button>
        <button
          type="button"
          className="ui-btn ui-btn-primary flex-1"
          onClick={handleApplyAll}
        >
          <PaintBucket size={15} strokeWidth={1.8} />
          <span>套用</span>
        </button>
      </div>
      {confirmReset && (
        <ConfirmDialog
          title="重置主題色？"
          message={`${customCount} 個自訂顏色會清掉並馬上套用預設，無法復原。`}
          icon={AlertCircle}
          variant="danger"
          confirmLabel="重置"
          cancelLabel="取消"
          onConfirm={() => { setConfirmReset(false); handleReset(); }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   Global Custom CSS Page
   ══════════════════════════════════════════ */

const TYPE_MODES = { mixed: "混排", sans: "黑體", serif: "明體" };
const SURFACE_CONTROLS = [
  { key: "--ui-glass-transparency", label: "玻璃透明度", max: 75, initial: 16, unit: "%" },
  { key: "--ui-background-transparency", label: "背景透明度", max: 100, initial: 15, unit: "%" },
  { key: "--ui-blur", label: "玻璃模糊", max: 36, initial: 20, unit: "px" },
] as const;

function TextScalePage({
  onIconStyle,
  draft,
  getDraft,
  onDraftChange,
  onApply,
  onNotice,
}: {
  onIconStyle: () => void;
  draft: ThemeProfile;
  getDraft: () => ThemeProfile;
  onDraftChange: (next: ThemeProfile) => void;
  onApply: ApplyAppearance;
  onNotice: (text: string) => void;
}) {
  const fontFileRef = useRef<HTMLInputElement>(null);
  const [confirmFontClear, setConfirmFontClear] = useState(false);
  const scale = Number(draft.cssOverrides["--app-text-scale"] || "1");
  const pct = Math.round(scale * 100);
  const fontBy = fontDecision(Boolean(draft.fontAssetId), draft, draft.cssOverrides);
  const mode = draft.cssOverrides["--float-type-mode"] || (fontBy === "specified" ? "" : "mixed");
  const update = (key: string, value?: string, source?: "slider") => {
    const cssOverrides = { ...draft.cssOverrides };
    if (value === undefined) delete cssOverrides[key];
    else cssOverrides[key] = value;
    const next = { ...draft, cssOverrides };
    onApply(next, source);
  };
  const handleFontClear = useCallback(async () => {
    setConfirmFontClear(false);
    fontChoice += 1;
    const assetId = draft.fontAssetId;
    const { "--app-font-family": _fontOverride, ...cssOverrides } = draft.cssOverrides;
    const next = normalizeThemeProfile({ ...draft, fontAssetId: null, cssOverrides });
    let cleanupFailed = false;
    try {
      onDraftChange(next);
      await onApply(next);
      if (assetId) {
        try {
          await releaseThemeAsset(assetId, next);
        } catch (err) {
          cleanupFailed = true;
          console.warn("[Font] asset cleanup failed:", err);
        }
      }
      onNotice(cleanupFailed ? "已清除上傳字型，資源稍後可再清理" : "已清除上傳字型");
    } catch (err) {
      console.error("[Font] clear failed:", err);
      onNotice("清除失敗：" + String(err));
    }
  }, [draft, onDraftChange, onApply, onNotice]);
  const handleFontUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const choice = ++fontChoice;
    try {
      console.log("[Font] uploading:", file.name, file.size, file.type);
      const assetId = await saveThemeAssetFromBlob(file, "font");
      console.log("[Font] saved assetId:", assetId);
      const current = getDraft();
      // 上傳期間又清掉或換了字型，這個晚回來的就不套
      if (choice !== fontChoice) {
        await releaseThemeAsset(assetId, current);
        return;
      }
      const { "--app-font-family": _fontOverride, ...cssOverrides } = current.cssOverrides;
      const next = normalizeThemeProfile({ ...current, fontAssetId: assetId, cssOverrides });
      console.log("[Font] applying theme, fontAssetId:", next.fontAssetId, "fontFamily:", next.fontFamily);
      onDraftChange(next);
      await onApply(next);
      onNotice("字型已上傳：" + file.name);
    } catch (err) {
      console.error("[Font] upload failed:", err);
      onNotice("上傳失敗：" + String(err));
    }
  }, [getDraft, onDraftChange, onApply, onNotice]);
  return (
    <div className="theme-section-page theme-interface" data-bottom-reserve>
      <section className="ac-type-test">
        <span className="ac-signature">Float</span>
        <div><h3>暮色玻璃 · Dusk</h3><p>明體與黑體之間，留一點呼吸。</p></div>
      </section>
      <section className="theme-controls">
        <div className="ac-caption">字體模式<ResetControl label="字體模式" onReset={() => update("--float-type-mode")} /></div>
        <div className="ac-options">
          {Object.entries(TYPE_MODES).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mode === key}
              onClick={() => update("--float-type-mode", key)}>{label}</button>
          ))}
        </div>
        <p>{fontBy === "upload" ? "已優先使用上傳字型。清除後會套用所選模式。" : fontBy === "specified" ? "目前用主題或美化包指定的字型。選一種模式就會換掉。" : mode === "mixed" ? "明體標題 · 黑體內文" : "標題與內文使用相同字體"}</p>
        <div className="ac-options">
          {[[85, "小字"], [100, "標準"], [120, "大字"]].map(([n, label]) =>
            <button type="button" key={n} aria-pressed={n === pct} onClick={() => update("--app-text-scale", String(Number(n) / 100))}>{label}</button>
          )}
        </div>
        <SettingRange label="文字縮放" value={pct} min={75} max={150} step={5}
          onChange={v => update("--app-text-scale", String(v / 100), "slider")} onReset={() => update("--app-text-scale")} />
        {([
          ["--float-weight", "字重", 400, 400, 700, 300, ""],
          ["--float-leading", "行距", 1.5, 1.2, 2, .05, ""],
          ["--float-tracking", "字距", 0, -.03, .12, .01, "em"],
          ["--home-label-gap", "圖文間距", 1, 0, 10, 1, "px"],
        ] as const).map(([key, label, initial, min, max, step, unit]) =>
          <SettingRange key={key} label={label} min={min} max={max} step={step} unit={unit}
            value={numeric(draft.cssOverrides[key], initial, max, min)}
            onChange={v => update(key, v + unit, "slider")} onReset={() => update(key)} />
        )}
      </section>
      <section className="theme-controls">
        <button type="button" className="ac-shortcut" onClick={onIconStyle}>
          <span>App 圖示樣式</span><IconChevronRight />
        </button>
        <p>沿用自訂圖片，其他圖示套用所選樣式。</p>
      </section>
      <section className="theme-controls">
        <h3>介面材質</h3>
        {SURFACE_CONTROLS.map(({ key, label, max, initial, unit }) => {
          const stored = parseFloat(draft.cssOverrides[key]);
          const value = Number.isFinite(stored) ? Math.min(max, Math.max(0, stored)) : initial;
          return (
            <SettingRange key={key} label={label} max={max} unit={unit} value={value}
              onChange={v => update(key, v + unit, "slider")} onReset={() => update(key)} />
          );
        })}
        <p>共用卡片與背景會隨設定透色。模糊只用在小面積玻璃，桌布仍在「桌布」調整。</p>
      </section>
      <section className="theme-controls">
        <h3>文字與動效</h3>
        <label className="theme-motion">
          <span>介面動效</span>
          <input type="checkbox" checked={draft.cssOverrides["--ui-motion"] !== "off"}
            onChange={e => update("--ui-motion", e.target.checked ? "on" : "off")} />
        </label>
        <p>啟用時仍遵循系統的「減少動態效果」。</p>
      </section>

      {/* 字型選擇 */}
      <section className="theme-controls">
        <h3>字型</h3>
        {draft.fontAssetId && (
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              className="ui-btn ui-btn-outline ui-btn-small"
              onClick={() => setConfirmFontClear(true)}
              title="清除上傳字型"
            >
              <RotateCcw size={12} strokeWidth={1.8} />
              <span>清除字型</span>
            </button>
          </div>
        )}
        <div className="my-3">
          <button
            type="button"
            className="theme-font-upload"
            onClick={() => fontFileRef.current?.click()}
          >
            <Type size={15} strokeWidth={1.8} />
            <span>上傳字型</span>
          </button>
        </div>
        <input
          ref={fontFileRef}
          type="file"
          accept=".ttf,.otf,.woff,.woff2"
          className="hidden"
          onChange={handleFontUpload}
        />
        <p>支援 .ttf、.otf、.woff 和 .woff2 字型檔。文字縮放範圍為 75% 到 150%。</p>
      </section>
      {/* 這一頁在半屏面板裡，視窗掛在裡面會被面板裁掉按鈕：掛到手機外框 */}
      {confirmFontClear && createPortal(
        <ConfirmDialog
          title="清除上傳的字型？"
          message="上傳的字型檔會刪除，無法復原，要用得重新上傳。文字會改用所選的字體模式。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="清除"
          cancelLabel="取消"
          onConfirm={handleFontClear}
          onCancel={() => setConfirmFontClear(false)}
        />,
        document.querySelector(".phone-shell") ?? document.body,
      )}
    </div>
  );
}

function GlobalCSSPage({
  draft,
  onDraftChange,
  onApply,
  onNotice,
}: {
  draft: ThemeProfile;
  onDraftChange: (next: ThemeProfile) => void;
  onApply: (next: ThemeProfile) => Promise<void> | void;
  onNotice: (text: string) => void;
}) {
  const [localCSS, setLocalCSS] = useState(() => {
    // Read latest from storage in case 小卷 updated it
    try {
      // 存的是空字串代表清掉了，不能拿草稿裡的舊內容補回來
      return readThemeProfile().globalCustomCSS ?? draft.globalCustomCSS;
    } catch { return draft.globalCustomCSS; }
  });

  async function handleApply() {
    const next = normalizeThemeProfile({ ...draft, globalCustomCSS: localCSS });
    try {
      await onApply(next);
    } catch (error) {
      console.error(error);
      onNotice("自訂 CSS 沒有套用成功，內容還在，請再試一次");
      return;
    }
    onDraftChange(next);
    console.log("[GlobalCSS] Applied CSS length:", localCSS.length, "| preview:", localCSS.slice(0, 80));
    onNotice("自訂 CSS 已套用");
  }

  return (
    <div className="theme-section-page">
      <p className="ts-13 text-[var(--c-text)] mb-3 leading-relaxed">
        {"編寫自訂 CSS，覆蓋 :root 變數或為任意元素新增樣式。修改後點選「套用」生效。"}
      </p>
      <textarea
        className="ui-textarea font-mono ts-13 leading-relaxed flex-1"
        style={{ minHeight: 280, resize: "none", scrollbarWidth: "none" }}
        placeholder={'[data-ui="card"] {\n  border-radius: 14px;\n}\n\n.ui-btn {\n  border-radius: 999px;\n}'}
        value={localCSS}
        onChange={(e) => setLocalCSS(e.target.value)}
        spellCheck={false}
      />
      <div className="flex gap-2 mt-3 items-center">
        <CSSSchemeBar target="global" currentCSS={localCSS} onLoad={setLocalCSS} />
        <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setLocalCSS("")}>清除</button>
        <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={handleApply}>套用</button>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   Icon Skin Page
   ══════════════════════════════════════════ */

// 保留桌面次序，並收錄裝扮原有的全部內建圖示。
const BUILTIN_ICON_SKIN_IDS = [...new Set<IconId>([
  ...PAGE_1_DEFAULT, ...PAGE_2_DEFAULT, ...PAGE_3_DEFAULT, ...PAGE_4_DEFAULT, ...DOCK_DEFAULT,
  ...Object.keys(ICONS) as IconId[],
])];

type IconSkinItem = {
  id: DesktopIconId;
  label: string;
  builtinId: IconId | null;
  iconDataUrl?: string;
};

function updateIconSkin(draft: ThemeProfile, iconId: DesktopIconId, assetId: string | null): ThemeProfile {
  const skins = { ...draft.iconSkins };
  if (assetId) skins[iconId] = assetId; else delete skins[iconId];

  const schemes = draft.iconSchemes.map(s =>
    s.id === draft.activeIconSchemeId
      ? { ...s, iconSkins: { ...skins }, updatedAt: new Date().toISOString() }
      : s
  );

  return normalizeThemeProfile({ ...draft, iconSkins: skins, iconSchemes: schemes });
}

function IconSkinPage({
  draft,
  getDraft,
  onDraftChange,
  onApply,
  onNotice,
}: {
  draft: ThemeProfile;
  getDraft: () => ThemeProfile;
  onDraftChange: (next: ThemeProfile) => void;
  onApply: (next: ThemeProfile) => Promise<void> | void;
  onNotice: (text: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const dockFileRef = useRef<HTMLInputElement>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [dockThumbUrl, setDockThumbUrl] = useState<string | null>(null);
  const [editingIcon, setEditingIcon] = useState<string | null>(null);
  const [iconUrlDrafts, setIconUrlDrafts] = useState<Record<string, string>>(() => {
    const skins = resolveActiveIconSkins(draft);
    return Object.fromEntries(Object.entries(skins).filter((pair): pair is [string, string] => typeof pair[1] === "string" && /^https?:\/\//i.test(pair[1])));
  });
  const [uploadTarget, setUploadTarget] = useState<DesktopIconId | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<{ iconId: DesktopIconId; assetId: string } | null>(null);
  const [confirmDeleteDock, setConfirmDeleteDock] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [customApps, setCustomApps] = useState<InstalledCustomApp[]>(() => (
    typeof window === "undefined" ? [] : loadInstalledCustomApps()
  ));

  const activeSkins = resolveActiveIconSkins(draft);
  const allAssetIds = Object.values(activeSkins).filter(Boolean) as string[];
  const iconSkinItems = useMemo<IconSkinItem[]>(() => [
    ...BUILTIN_ICON_SKIN_IDS.map((id) => ({
      id,
      label: migrateDesktopLabel(ICONS[id].label),
      builtinId: id,
    })),
    ...customApps.map((app) => ({
      id: toCustomAppIconId(app.id),
      label: app.name,
      builtinId: null,
      iconDataUrl: app.iconDataUrl,
    })),
  ], [customApps]);

  useEffect(() => {
    const refreshCustomApps = () => setCustomApps(loadInstalledCustomApps());
    refreshCustomApps();
    window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
    return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
  }, []);

  useEffect(() => {
    const idsToLoad = [...allAssetIds];
    if (draft.dockSkinAssetId) idsToLoad.push(draft.dockSkinAssetId);
    if (idsToLoad.length === 0) {
      setThumbs({});
      setDockThumbUrl(null);
      return;
    }
    let cancelled = false;
    getThemeAssetMap(idsToLoad).then((map) => {
      if (cancelled) return;
      setThumbs(map);
      setDockThumbUrl(draft.dockSkinAssetId ? map[draft.dockSkinAssetId] ?? null : null);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allAssetIds.join(","), draft.dockSkinAssetId]);

  const triggerUpload = useCallback((iconId: DesktopIconId) => {
    setUploadTarget(iconId);
    fileRef.current?.click();
  }, []);

  const handleUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uploadTarget) return;
    e.target.value = "";

    const before = resolveActiveIconSkins(getDraft())[uploadTarget];
    try {
      const assetId = await saveThemeAssetFromBlob(file, "icon_skin");
      const current = getDraft();
      // 上傳期間這個圖示又被改過，保留後來那次
      if (resolveActiveIconSkins(current)[uploadTarget] !== before) {
        await releaseThemeAsset(assetId, current);
        return;
      }
      const next = updateIconSkin(current, uploadTarget, assetId);
      setIconUrlDrafts(current => ({ ...current, [uploadTarget]: "" }));
      onDraftChange(next);
      await onApply(next);
      const map = await getThemeAssetMap(
        (Object.values(resolveActiveIconSkins(next)).filter(Boolean) as string[])
      );
      setThumbs(map);
    } catch (error) {
      onNotice(describeAssetSaveError(error));
    }
    setUploadTarget(null);
  }, [getDraft, uploadTarget, onDraftChange, onApply, onNotice]);

  const handleDeleteClick = useCallback((iconId: DesktopIconId, assetId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId({ iconId, assetId });
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    if (!confirmDeleteId) return;
    const { iconId, assetId } = confirmDeleteId;
    setConfirmDeleteId(null);
    const next = updateIconSkin(getDraft(), iconId, null);
    setIconUrlDrafts(current => ({ ...current, [iconId]: "" }));
    onDraftChange(next);
    await onApply(next);
    await releaseThemeAsset(assetId, next);
    onNotice("已還原預設圖示");
  }, [confirmDeleteId, getDraft, onDraftChange, onApply, onNotice]);

  const handleApplyIconUrl = useCallback(async (iconId: DesktopIconId) => {
    const value = (iconUrlDrafts[iconId] || "").trim();
    if (value && !/^https?:\/\//i.test(value)) {
      onNotice("圖示 URL 必須以 http:// 或 https:// 開頭");
      return;
    }
    if (value) {
      try {
        new URL(value);
      } catch {
        onNotice("圖示 URL 不完整，請貼上完整的圖片網址");
        return;
      }
    } else {
      // 空白不能順手刪掉上傳的圖，那要走「還原」並確認
      const current = resolveActiveIconSkins(draft)[iconId];
      if (!current || !/^https?:\/\//i.test(current)) {
        onNotice(current ? "請先貼上網址；要換回預設圖示請按「還原」" : "請先貼上圖片網址");
        return;
      }
    }
    const next = updateIconSkin(draft, iconId, value || null);
    onDraftChange(next);
    await onApply(next);
    if (value) setThumbs(current => ({ ...current, [value]: value }));
    onNotice(value ? "已套用圖床圖示" : "已還原預設圖示");
  }, [draft, iconUrlDrafts, onDraftChange, onApply, onNotice]);

  const triggerDockUpload = useCallback(() => {
    dockFileRef.current?.click();
  }, []);

  const handleDockUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const before = getDraft().dockSkinAssetId;
    try {
      const assetId = await saveThemeAssetFromBlob(file, "dock_skin");
      const current = getDraft();
      if (current.dockSkinAssetId !== before) {
        await releaseThemeAsset(assetId, current);
        return;
      }
      const next = normalizeThemeProfile({ ...current, dockSkinAssetId: assetId });
      onDraftChange(next);
      await onApply(next);
      const map = await getThemeAssetMap([assetId]);
      setDockThumbUrl(map[assetId] ?? null);
    } catch (error) {
      onNotice(describeAssetSaveError(error));
    }
  }, [getDraft, onDraftChange, onApply, onNotice]);

  const handleDockDeleteClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteDock(true);
  }, []);

  const handleDockDeleteConfirm = useCallback(async () => {
    setConfirmDeleteDock(false);
    const current = getDraft();
    const next = normalizeThemeProfile({ ...current, dockSkinAssetId: null });
    onDraftChange(next);
    await onApply(next);
    if (current.dockSkinAssetId) await releaseThemeAsset(current.dockSkinAssetId, next);
    setDockThumbUrl(null);
    onNotice("已還原 DOCK 欄背景");
  }, [getDraft, onDraftChange, onApply, onNotice]);

  const handleResetAll = useCallback(async () => {
    setConfirmResetAll(false);
    const ids = Object.values(activeSkins).filter(Boolean) as string[];
    if (draft.dockSkinAssetId) ids.push(draft.dockSkinAssetId);
    const cleared: ThemeProfile = {
      ...draft,
      iconSkins: {},
      iconSchemes: draft.iconSchemes.map(s =>
        s.id === draft.activeIconSchemeId
          ? { ...s, iconSkins: {}, updatedAt: new Date().toISOString() }
          : s
      ),
      dockSkinAssetId: null,
    };
    const next = normalizeThemeProfile(cleared);
    onDraftChange(next);
    await onApply(next);
    await Promise.all([...new Set(ids)].map(id => releaseThemeAsset(id, next)));
    setThumbs({});
    setIconUrlDrafts({});
    setDockThumbUrl(null);
    onNotice("已還原全部圖示");
  }, [activeSkins, draft, onDraftChange, onApply, onNotice]);

  return (
    <div className="theme-section-page" data-bottom-reserve style={{ gap: 14 }}>
      <div>
        <h3 className="appearance-menu-section-title">更換圖示</h3>
        <p className="ac-hint">點選圖示後可上傳圖片或貼上網址。</p>
      </div>
      <div className="is-grid">
        {iconSkinItems.map(item => {
          const skinAssetId = activeSkins[item.id];
          const skinUrl = skinAssetId ? thumbs[skinAssetId] : null;
          const previewUrl = skinUrl ?? item.iconDataUrl ?? null;
          return (
            <div key={item.id} className="is-cell" style={{ minWidth: 0, alignSelf: "start" }}>
              <div className="is-frame" {...(previewUrl ? { "data-skinned": "" } : {})}>
                <button type="button" aria-label={`更換${item.label}圖示`} aria-expanded={editingIcon === item.id} className="ac-image" onClick={() => setEditingIcon(editingIcon === item.id ? null : item.id)}>
                  {previewUrl ? (
                    <img className="is-frame-img" src={previewUrl} alt="" />
                  ) : (
                    <IconGlyph id={item.builtinId ?? "appmarket"} className="is-frame-glyph" />
                  )}
                </button>
              </div>
              <span className="is-label">{item.label}</span>
              {editingIcon === item.id && (
                <div className="is-actions">
                  <button type="button" className="system-primary" onClick={() => triggerUpload(item.id)}>上傳圖片</button>
                  <label>貼網址
                    <input
                      type="url"
                      inputMode="url"
                      value={iconUrlDrafts[item.id] ?? (/^https?:\/\//i.test(skinAssetId || "") ? skinAssetId : "")}
                      placeholder="圖床 URL"
                      aria-label={`${item.label}圖示 URL`}
                      onChange={(event) => setIconUrlDrafts(current => ({ ...current, [item.id]: event.target.value }))}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void handleApplyIconUrl(item.id);
                        }
                      }}
                    />
                    </label>
                  <button
                    type="button"
                    onClick={() => void handleApplyIconUrl(item.id)}
                  >
                    套用 URL
                  </button>
                  {skinAssetId && (
                    <button aria-label={`還原${item.label}圖示`} className="is-restore" onClick={e => handleDeleteClick(item.id, skinAssetId, e)}>還原</button>
                  )}
                  <button type="button" onClick={() => setEditingIcon(null)}>完成</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="is-empty-hint">貼上圖床直鏈後，點「套用 URL」即可更換。</p>

      <h3 className="appearance-menu-section-title">Dock 底欄</h3>
      <div
        className="is-dock-preview"
        onClick={triggerDockUpload}
        {...(dockThumbUrl ? { "data-skinned": "" } : {})}
      >
        {dockThumbUrl ? (
          <>
            <img className="is-dock-preview-img" src={dockThumbUrl} alt="" />
            <button className="ui-card-delete" onClick={handleDockDeleteClick}>×</button>
          </>
        ) : (
          <span className="is-empty-hint">點選上傳 DOCK 欄背景</span>
        )}
      </div>

      {(Object.keys(activeSkins).length > 0 || draft.dockSkinAssetId) && (
        <button
          type="button"
          className="ui-btn ui-btn-outline w-full"
          onClick={() => setConfirmResetAll(true)}
        >
          <RotateCcw size={15} strokeWidth={1.8} />
          <span>全部還原</span>
        </button>
      )}

      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
      <input ref={dockFileRef} type="file" accept="image/*" className="hidden" onChange={handleDockUpload} />

      {confirmDeleteId && createPortal(
        <ConfirmDialog
          title="確定要還原這個圖示嗎？"
          message="將恢復為預設圖示樣式。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="還原"
          cancelLabel="取消"
          onConfirm={handleDeleteConfirm}
          onCancel={() => setConfirmDeleteId(null)}
        />,
        document.querySelector(".phone-shell") ?? document.body,
      )}

      {confirmDeleteDock && createPortal(
        <ConfirmDialog
          title="確定要還原 DOCK 欄背景嗎？"
          message="將恢復為預設毛玻璃效果。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="還原"
          cancelLabel="取消"
          onConfirm={handleDockDeleteConfirm}
          onCancel={() => setConfirmDeleteDock(false)}
        />,
        document.querySelector(".phone-shell") ?? document.body,
      )}

      {confirmResetAll && createPortal(
        <ConfirmDialog
          title="還原全部圖示？"
          message={`會移除 ${Object.keys(activeSkins).length} 個自訂圖示${draft.dockSkinAssetId ? "和 DOCK 欄背景" : ""}，上傳的圖片會一起刪除，無法復原。`}
          icon={AlertCircle}
          variant="danger"
          confirmLabel="全部還原"
          cancelLabel="取消"
          onConfirm={handleResetAll}
          onCancel={() => setConfirmResetAll(false)}
        />,
        document.querySelector(".phone-shell") ?? document.body,
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   Wallpaper Page
   ══════════════════════════════════════════ */

function WallpaperPage({
  draft,
  getDraft,
  onDraftChange,
  onApply,
  onNotice,
}: {
  draft: ThemeProfile;
  getDraft: () => ThemeProfile;
  onDraftChange: (next: ThemeProfile) => void;
  onApply: ApplyAppearance;
  onNotice: (text: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showToast = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), 1500);
  }, []);

  const library = draft.wallpaperLibrary;
  const hasWallpaper = !!draft.wallpaperAssetId;

  // Load thumbnails when library contents change (join for stable dep)
  useEffect(() => {
    if (library.length === 0) {
      setThumbs({});
      return;
    }
    let cancelled = false;
    getThemeAssetMap(library).then((map) => {
      if (!cancelled) setThumbs(map);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library.join(",")]);

  const handleUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset input so same file can be re-selected
    e.target.value = "";
    const choice = ++wallpaperChoice;
    const before = getDraft().wallpaperAssetId;

    try {
      const assetId = await saveThemeAssetFromBlob(file, "wallpaper");
      const current = getDraft();
      const stillWanted = choice === wallpaperChoice && current.wallpaperAssetId === before;
      const next = normalizeThemeProfile({
        ...current,
        wallpaperAssetId: stillWanted ? assetId : current.wallpaperAssetId,
        wallpaperLibrary: [...current.wallpaperLibrary, assetId],
      });
      onDraftChange(next);
      await onApply(next);
      // Reload thumbnails for the new asset
      const map = await getThemeAssetMap(next.wallpaperLibrary);
      setThumbs(map);
    } catch (error) {
      onNotice(describeAssetSaveError(error));
    }
  }, [getDraft, onDraftChange, onApply, onNotice]);

  const handleSelect = useCallback(async (assetId: string) => {
    wallpaperChoice += 1;
    if (draft.wallpaperAssetId === assetId) {
      const next = normalizeThemeProfile({ ...draft, wallpaperAssetId: null });
      onDraftChange(next);
      await onApply(next);
      showToast("已取消套用桌布");
      return;
    }
    const next = normalizeThemeProfile({
      ...draft,
      wallpaperAssetId: assetId,
    });
    onDraftChange(next);
    await onApply(next);
    showToast("已切換桌布");
  }, [draft, onDraftChange, onApply, showToast]);

  const handleDeleteClick = useCallback((assetId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setConfirmDeleteId(assetId);
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    if (!confirmDeleteId) return;
    const current = getDraft();
    const next = normalizeThemeProfile({
      ...current,
      wallpaperAssetId: current.wallpaperAssetId === confirmDeleteId ? null : current.wallpaperAssetId,
      wallpaperLibrary: current.wallpaperLibrary.filter((id) => id !== confirmDeleteId),
    });
    setConfirmDeleteId(null);
    onDraftChange(next);
    await onApply(next);
    await releaseThemeAsset(confirmDeleteId, next);
  }, [confirmDeleteId, getDraft, onDraftChange, onApply]);

  const handleDeleteCancel = useCallback(() => {
    setConfirmDeleteId(null);
  }, []);

  const adjustWallpaper = (field: typeof WALLPAPER_CONTROLS[number][0], value: number, source?: "slider") => {
    onApply(normalizeThemeProfile({ ...draft, [field]: value }), source);
  };

  return (
    <div className="theme-section-page" data-bottom-reserve style={{ gap: 14 }}>
      {/* Upload button */}
      <div className="flex flex-col items-center justify-center pt-2 pb-4 border-b border-black/5">
        <button
          type="button"
          className="ac-add-wallpaper"
          onClick={() => fileRef.current?.click()}
        >
          <Plus size={15} strokeWidth={1.8} />
          {"新增桌布"}
        </button>
        <p className="ac-hint">上傳並管理個性化桌面桌布</p>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleUpload}
      />

      {/* Sliders — only when a wallpaper is active */}
      {hasWallpaper && (
        <div className="ac-card">
          {WALLPAPER_CONTROLS.map(([field, label, min, max, unit, factor]) => (
            <SettingRange key={field} label={label} min={min} max={max} unit={unit} value={draft[field] * factor}
              onChange={n => adjustWallpaper(field, n / factor, "slider")}
              onReset={() => adjustWallpaper(field, DEFAULT_THEME_PROFILE[field])} />
          ))}
        </div>
      )}

      {/* Wallpaper library grid */}
      {library.length > 0 ? (
        <div className="wp-grid">
          {library.map((assetId) => {
            const isActive = draft.wallpaperAssetId === assetId;
            const src = thumbs[assetId];
            return (
              <div
                key={assetId}
                className={`wp-card${isActive ? " wp-card-active" : ""}`}
                onClick={() => handleSelect(assetId)}
                onKeyDown={(event) => {
                  // 只接卡片本身的按鍵，裡面的刪除鈕照原本的走
                  if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  void handleSelect(assetId);
                }}
                role="button"
                tabIndex={0}
              >
                {src ? (
                  <img className="wp-card-img" src={src} alt="" />
                ) : (
                  <div className="wp-card-img bg-[var(--c-page-body-bg)]" />
                )}
                {isActive && <span className="wp-card-badge">{"\u4F7F\u7528\u4E2D"}</span>}
                <button
                  type="button"
                  className="ui-card-delete"
                  onClick={(e) => handleDeleteClick(assetId, e)}
                  aria-label={"刪除"}
                >
                  {"\u00D7"}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="wp-empty">{"還沒有桌布，點一下上方新增"}</p>
      )}

      {/* Bottom toast */}
      {toast && <div className="wp-toast">{toast}</div>}

      {/* 這一頁在半屏面板裡，視窗掛在裡面會被面板裁掉按鈕：掛到手機外框 */}
      {confirmDeleteId && createPortal(
        <ConfirmDialog
          title="確定要刪除這張桌布嗎？"
          message="刪除桌布後無法恢復。是否繼續？"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除"
          cancelLabel="取消"
          onConfirm={handleDeleteConfirm}
          onCancel={handleDeleteCancel}
        />,
        document.querySelector(".phone-shell") ?? document.body,
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   Widget Manager Page
   ══════════════════════════════════════════ */

function WidgetManagerPage({
  widgets,
  onWidgetsChange,
  pageIcons,
  iconSkins,
  wallpaperStyle,
}: {
  widgets: WidgetInstance[];
  onWidgetsChange: (next: WidgetInstance[]) => void;
  pageIcons: DesktopIconLayout;
  iconSkins: Record<string, string | null>;
  wallpaperStyle?: CSSProperties;
}) {
  const [diyTemplates, setDiyTemplates] = useState<DIYWidgetTemplate[]>([]);
  const [showStudio, setShowStudio] = useState<boolean>(false);
  const [editingTemplate, setEditingTemplate] = useState<DIYWidgetTemplate | undefined>(undefined);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const deleteTemplate = () => {
    const updated = diyTemplates.filter(t => t.id !== confirmDeleteId);
    saveDIYTemplates(updated);
    setDiyTemplates(updated);
    if (editingTemplate?.id === confirmDeleteId) { setShowStudio(false); setEditingTemplate(undefined); }
    setConfirmDeleteId(null);
  };

  useEffect(() => {
    setDiyTemplates(loadDIYTemplates());
  }, []);

  const mergedCatalog = useMemo(() => {
    const diyEntries = diyTemplates.map(t => ({
      type: t.id as WidgetType,
      name: t.name || "DIY元件",
      desc: t.mode === "image" ? "圖片貼紙" : "自訂程式碼",
      size: t.size,
      track: "freestyle" as const
    }));
    return [...WIDGET_CATALOG, ...diyEntries];
  }, [diyTemplates]);

  return (
    <div className="theme-section-page flex flex-col gap-6" data-bottom-reserve style={{ padding: "16px 20px 0" }}>
      
      {/* Studio Header Toggle */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col items-center justify-center pt-2 pb-4 border-b border-black/5">
          <button
             className={`ui-btn ${(showStudio && !editingTemplate) ? 'ui-btn-outline' : 'ui-btn-primary'}`}
             onClick={() => {
               if (showStudio && !editingTemplate) {
                 setShowStudio(false);
               } else {
                 setEditingTemplate(undefined);
                 setShowStudio(true);
               }
             }}
          >
            {(showStudio && !editingTemplate) ? "收起面板" : <><Plus size={16} strokeWidth={1.6} className="inline-block align-[-3px] mr-1" aria-hidden="true" />建立新元件</>}
          </button>
          <p className="text-[length:calc(var(--type-note)*var(--app-text-scale,1))] text-[var(--c-text)] mt-3">建立和管理個性化桌面元件</p>
        </div>
        
        {/* 新建面板（頂部）。編輯已有元件改為在該元件下方就地展開。 */}
        {showStudio && !editingTemplate && (
          <div className="rounded-[32px] w-full">
             <DIYWidgetEditor
               template={undefined}
               onClose={() => setShowStudio(false)}
               onSave={(newTemplate) => {
                 const updated = [...diyTemplates, newTemplate];
                 saveDIYTemplates(updated);
                 setDiyTemplates(updated);
                 setShowStudio(false);
               }}
             />
          </div>
        )}
      </div>

      {/* Widget catalog */}
      <div className="wm-catalog" style={{ marginTop: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h3 className="wm-catalog-title" style={{ margin: 0 }}>{"元件倉庫"}</h3>
          <span className="text-[length:calc(var(--type-note)*var(--app-text-scale,1))] text-[var(--c-text)]">長按桌面上的圖示或元件，再點「新增」</span>
        </div>
        <div className="wm-catalog-list">
          {mergedCatalog.map((entry) => {
            const sizeClass = `wm-cat-size-${entry.size}`;
            const dummyWidget: WidgetInstance = {
              id: `cat-${entry.type}`,
              type: entry.type,
              size: entry.size,
              page: 1,
              row: 1,
              col: 1,
            };
            const isDIY = entry.type.startsWith("diy-");
            const isEditingThis = isDIY && showStudio && editingTemplate?.id === entry.type;
            return (
              <Fragment key={entry.type}>
              <div
                className={`wm-cat-item ${sizeClass} relative group ${isEditingThis ? "wm-cat-active" : ""}`}
                style={{ overflow: "visible" }}
              >
                {isDIY && (
                  <button
                    className="absolute top-0 right-0 translate-x-1/4 -translate-y-1/4 z-20 w-6 h-6 bg-red-500 text-white rounded-full flex items-center justify-center shadow-md border-2 border-white transition-transform active:scale-95"
                    title="刪除自製元件"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteId(entry.type);
                    }}
                  >
                   <span className="mb-[2px] leading-none text-sm">×</span>
                  </button>
                )}
                <div role="button" tabIndex={0} onClick={() => {
                    if(isDIY) {
                      if (isEditingThis) {
                        setShowStudio(false);
                        setEditingTemplate(undefined);
                      } else {
                        const template = diyTemplates.find(t => t.id === entry.type);
                        setEditingTemplate(template);
                        setShowStudio(true);
                      }
                    }
                  }} className="w-full h-full flex flex-col items-center gap-2">
                  <WidgetRenderer widget={dummyWidget} preview />
                  <span className="wm-cat-name">{entry.name}</span>
                </div>
              </div>
              {isEditingThis && (
                <div style={{ flexBasis: "100%", width: "100%" }} className="rounded-[32px]">
                  <DIYWidgetEditor
                    template={editingTemplate}
                    onClose={() => { setShowStudio(false); setEditingTemplate(undefined); }}
                    onSave={(newTemplate) => {
                      const updated = diyTemplates.map(t => t.id === newTemplate.id ? newTemplate : t);
                      saveDIYTemplates(updated);
                      setDiyTemplates(updated);
                      setShowStudio(false);
                      setEditingTemplate(undefined);
                    }}
                  />
                </div>
              )}
              </Fragment>
            );
          })}
        </div>
      </div>

      {confirmDeleteId && (
        <ConfirmDialog
          title="確定要刪除這個自製元件嗎？"
          message="桌面上已新增的相關元件可能會顯示不出來。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除"
          cancelLabel="取消"
          onConfirm={deleteTemplate}
          onCancel={() => setConfirmDeleteId(null)}
        />
      )}
    </div>
  );
}
