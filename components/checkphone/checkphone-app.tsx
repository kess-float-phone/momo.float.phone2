"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  BookOpenText,
  Camera,
  Compass,
  Film,
  Gamepad2,
  Images,
  Landmark,
  Mail,
  MessageCircleMore,
  MessagesSquare,
  Music4,
  NotebookPen,
  PhoneCall,
  Play,
  Radar,
  RefreshCw,
  Send,
  ShoppingBag,
  Clapperboard,
  Radio,
  Utensils,
  ScanLine,
  TvMinimalPlay,
  X,
  BatteryMedium,
  Wifi,
  Signal,
  ChevronLeft,
  Trash2,
  Shuffle,
  SkipBack,
  SkipForward,
  Pause,
  Heart,
  ChevronRight,
  Languages,
  History,
  LayoutGrid,
  LockKeyhole,
  LockKeyholeOpen,
  Check,
} from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog, Toggle } from "@/components/ui";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { CheckPhoneAssetsPage } from "@/components/checkphone/checkphone-assets-page";
import { CheckPhoneBilibiliPage } from "@/components/checkphone/checkphone-bilibili-page";
import { CheckPhoneBrowserPage } from "@/components/checkphone/checkphone-browser-page";
import { CheckPhoneChatPage } from "@/components/checkphone/checkphone-chat-page";
import { CheckPhoneDoubanPage } from "@/components/checkphone/checkphone-douban-page";
import { CheckPhoneDouyinPage } from "@/components/checkphone/checkphone-douyin-page";
import { CheckPhoneEmailPage } from "@/components/checkphone/checkphone-email-page";
import { CheckPhoneInstagramPage } from "@/components/checkphone/checkphone-instagram-page";
import { CheckPhoneMessagesPage } from "@/components/checkphone/checkphone-messages-page";
import { CheckPhoneMusicPage } from "@/components/checkphone/checkphone-music-page";
import { CheckPhoneNotesPage } from "@/components/checkphone/checkphone-notes-page";
import { CheckPhonePhonePage } from "@/components/checkphone/checkphone-phone-page";
import { CheckPhonePhotosPage } from "@/components/checkphone/checkphone-photos-page";
import { CheckPhoneReadingPage } from "@/components/checkphone/checkphone-reading-page";
import { CheckPhoneRedditPage } from "@/components/checkphone/checkphone-reddit-page";
import { CheckPhoneShoppingPage } from "@/components/checkphone/checkphone-shopping-page";
import { CheckPhoneSteamPage } from "@/components/checkphone/checkphone-steam-page";
import { CheckPhoneTelegramPage } from "@/components/checkphone/checkphone-telegram-page";
import { CheckPhoneTakeoutPage } from "@/components/checkphone/checkphone-takeout-page";
import { CheckPhoneWeiboPage } from "@/components/checkphone/checkphone-weibo-page";
import { CheckPhoneXiaohongshuPage } from "@/components/checkphone/checkphone-xiaohongshu-page";
import { CheckPhoneXPage } from "@/components/checkphone/checkphone-x-page";
import { CheckPhoneYoutubePage } from "@/components/checkphone/checkphone-youtube-page";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import {
  CHECKPHONE_APP_SPECS,
  checkPhoneUiLabel,
  isCheckPhoneAppId,
  type CheckPhoneAppId,
  type CheckPhoneManifest,
  type CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhoneAppBatch, generateCheckPhoneManifest } from "@/lib/checkphone-engine";
import {
  clearPhoneManifest,
  loadPhoneManifest,
  loadPhoneSnapshot,
  savePhoneManifest,
  savePhoneSnapshot,
  hydrateCheckPhoneStorage,
  readPhoneManifestCache,
  loadCheckPhoneUnreadAppIds,
  saveCheckPhoneUnreadAppIds,
  loadCheckPhoneProjectionEntries,
  removeCheckPhoneProjectionEntry,
  clearCheckPhoneProjectionEntries,
  setCheckPhoneViewingApp,
  type CheckPhoneProjectionEntry,
} from "@/lib/checkphone-storage";
import { ContentDialog } from "@/components/ui/modal";
import {
  loadCheckPhoneSettings,
  saveCheckPhoneSettings,
  type CheckPhoneSettings,
} from "@/lib/checkphone-settings";
import { DEFAULT_CHECKPHONE_BILINGUAL_PROMPT } from "@/lib/bilingual-prompt-defaults";

type CheckPhoneAppProps = {
  onClose: () => void;
};

type ManifestState = {
  manifest: CheckPhoneManifest | null;
  loading: boolean;
  loaded: boolean;
  error: string | null;
  debugRawOutput: string | null;
};

const CHECKPHONE_EMBEDDED_APP_IDS = [
  "chat",
  "phone",
  "notes",
  "shopping",
  "assets",
  "photos",
  "browser",
  "messages",
  "music",
  "reading",
  "weibo",
  "xiaohongshu",
  "email",
  "douyin",
  "takeout",
  "telegram",
  "steam",
  "x",
  "reddit",
  "youtube",
  "instagram",
  "bilibili",
  "douban",
] as const satisfies CheckPhoneAppId[];

function sanitizeCheckPhoneAppIds(value: unknown): CheckPhoneAppId[] {
  if (!Array.isArray(value)) return [];
  return value.filter((appId): appId is CheckPhoneAppId => typeof appId === "string" && isCheckPhoneAppId(appId));
}

const deviceIcons = {
  phone: PhoneCall,
  messages: MessagesSquare,
  browser: Compass,
  photos: Images,
  chat: MessageCircleMore,
  shopping: ShoppingBag,
  assets: Landmark,
  notes: NotebookPen,
  reading: BookOpenText,
  xiaohongshu: Heart,
  takeout: Utensils,
  weibo: Radio,
  douyin: Film,
  email: Mail,
  music: Music4,
  x: AtSign,
  reddit: MessagesSquare,
  youtube: Clapperboard,
  bilibili: TvMinimalPlay,
  instagram: Camera,
  telegram: Send,
  steam: Gamepad2,
  douban: BookOpenText,
} satisfies Record<CheckPhoneAppId, typeof PhoneCall>;

function AppGlyph({ appId, size = 26, strokeWidth = 1.5 }: { appId: CheckPhoneAppId, size?: number | string; strokeWidth?: number }) {
  const common = { size, strokeWidth };
  const Glyph = deviceIcons[appId];
  return <Glyph {...common} aria-hidden="true" />;
}

function getAppIconClass(appId: CheckPhoneAppId, isDock = false) {
  const baseClass = isDock ? "cp-app-icon cp-app-icon--dock relative" : "cp-app-icon relative";
  // Interspersed distribution to ensure grey icons don't cluster in one column
  const midGreyApps: string[] = ["photos", "weibo", "steam", "telegram", "reddit"];
  const lightGreyApps: string[] = ["messages", "bilibili", "xiaohongshu", "email", "instagram"];
  const whiteApps: string[] = ["browser", "douyin", "reading", "notes", "shopping", "assets", "youtube"];

  if (midGreyApps.includes(appId)) return `${baseClass} cp-app-icon--mid-grey`;
  if (lightGreyApps.includes(appId)) return `${baseClass} cp-app-icon--light-grey`;
  if (whiteApps.includes(appId)) return `${baseClass} cp-app-icon--white`;
  return baseClass;
}

export function CheckPhoneApp({ onClose }: CheckPhoneAppProps) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [activeCharId, setActiveCharId] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, ManifestState>>({});
  const [manifestsCacheMap, setManifestsCacheMap] = useState<Record<string, CheckPhoneManifest>>({});
  
  // Real Date State
  const [currentDate, setCurrentDate] = useState<Date | null>(null);
  useEffect(() => {
    setCurrentDate(new Date());
    const timer = setInterval(() => setCurrentDate(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const calendarData = useMemo(() => {
    if (!currentDate) return null;
    const year = currentDate.getFullYear();
    const month = currentDate.getMonth();
    const todayNum = currentDate.getDate();
    
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const monthName = monthNames[month];
    
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    
    const gridCells = [];
    for (let i = 0; i < firstDay; i++) {
      gridCells.push({ key: `empty-start-${i}`, label: "", isActive: false });
    }
    for (let i = 1; i <= daysInMonth; i++) {
      gridCells.push({ key: `day-${i}`, label: i.toString(), isActive: i === todayNum });
    }
    const totalCells = Math.ceil(gridCells.length / 7) * 7;
    const trailingEmpty = totalCells - gridCells.length;
    for (let i = 0; i < trailingEmpty; i++) {
      gridCells.push({ key: `empty-end-${i}`, label: "", isActive: false });
    }
    
    return { monthName, todayNum, gridCells };
  }, [currentDate]);

  // Desktop Swiping State
  const [desktopPage, setDesktopPage] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number>(0);

  const handleTouchStart = (e: React.TouchEvent) => setTouchStartX(e.touches[0].clientX);
  const handleTouchEnd = (e: React.TouchEvent) => {
    const diff = Math.abs(touchStartX - e.changedTouches[0].clientX);
    if (diff > 40) { // sensitivity
      if (touchStartX > e.changedTouches[0].clientX) {
        setDesktopPage(Math.min(1, desktopPage + 1));
      } else {
        setDesktopPage(Math.max(0, desktopPage - 1));
      }
    }
  };
  const [selectedAppId, setSelectedAppId] = useState<CheckPhoneAppId | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyGroups, setHistoryGroups] = useState<{ characterId: string; name: string; entries: CheckPhoneProjectionEntry[] }[]>([]);
  const [confirmClearHistoryCharId, setConfirmClearHistoryCharId] = useState<string | null>(null);
  const [confirmDeleteHistoryEntry, setConfirmDeleteHistoryEntry] = useState<{ characterId: string; entryId: string; label: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchAppIds, setBatchAppIds] = useState<CheckPhoneAppId[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchStatus, setBatchStatus] = useState<{ success: boolean; message: string } | null>(null);
  const [unreadAppIdsByCharacter, setUnreadAppIdsByCharacter] = useState<Record<string, CheckPhoneAppId[]>>({});
  const [promptEditorOpen, setPromptEditorOpen] = useState(false);
  const [promptDraft, setPromptDraft] = useState(DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
  const [checkPhoneSettings, setCheckPhoneSettings] = useState<CheckPhoneSettings>({
    bilingualTranslationEnabled: true,
    collapseBilingualTranslation: true,
    bilingualTranslationPrompt: DEFAULT_CHECKPHONE_BILINGUAL_PROMPT,
  });
  const settingsPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const all = loadCharacters();
    setCharacters(all);
    setCheckPhoneSettings(loadCheckPhoneSettings());
    setUnreadAppIdsByCharacter(Object.fromEntries(
      all.map((character) => [character.id, loadCheckPhoneUnreadAppIds(character.id)]),
    ));

    (async () => {
      await hydrateCheckPhoneStorage();
      const map: Record<string, CheckPhoneManifest> = {};
      for (const char of all) {
        const m = readPhoneManifestCache(char.id);
        if (m) {
          map[char.id] = m;
        }
      }
      setManifestsCacheMap(map);
    })();
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (settingsPanelRef.current?.contains(target)) return;
      setSettingsOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSettingsOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [settingsOpen]);

  useEffect(() => {
    if (!activeCharId) return;
    const current = states[activeCharId];
    if (current?.loaded) return;
    let cancelled = false;
    (async () => {
      const cached = await loadPhoneManifest(activeCharId);
      if (cancelled) return;
      setStates((prev) => ({
        ...prev,
        [activeCharId]: {
          manifest: cached,
          loading: false,
          loaded: true,
          error: null,
          debugRawOutput: null,
        },
      }));
    })();
    return () => { cancelled = true; };
  }, [activeCharId, states]);

  const activeCharacter = useMemo(
    () => characters.find((item) => item.id === activeCharId) ?? null,
    [characters, activeCharId],
  );
  const activeState = activeCharId ? states[activeCharId] : undefined;
  const manifest = activeState?.manifest ?? null;
  const isEmbeddedAppOpen =
    !!activeCharacter &&
    !!selectedAppId &&
    CHECKPHONE_EMBEDDED_APP_IDS.includes(selectedAppId as (typeof CHECKPHONE_EMBEDDED_APP_IDS)[number]);

  const closeSelectedApp = () => setSelectedAppId(null);

  // 偷看記錄只在真的打開某個 App 頁面時寫（批次生成、還沒點開的不算）。
  useEffect(() => {
    const viewingId = isEmbeddedAppOpen ? activeCharId : null;
    void setCheckPhoneViewingApp(viewingId, viewingId ? selectedAppId : null);
    return () => { void setCheckPhoneViewingApp(null, null); };
  }, [activeCharId, selectedAppId, isEmbeddedAppOpen]);

  function updateUnreadApps(characterId: string, update: (current: CheckPhoneAppId[]) => CheckPhoneAppId[]) {
    setUnreadAppIdsByCharacter((previous) => {
      const nextIds = [...new Set(update(previous[characterId] || []))];
      saveCheckPhoneUnreadAppIds(characterId, nextIds);
      return { ...previous, [characterId]: nextIds };
    });
  }

  function openApp(appId: CheckPhoneAppId) {
    if (activeCharId) {
      updateUnreadApps(activeCharId, (current) => current.filter((id) => id !== appId));
    }
    setSelectedAppId(appId);
  }

  function updateCheckPhoneSettings(patch: Partial<CheckPhoneSettings>) {
    const next = { ...checkPhoneSettings, ...patch };
    setCheckPhoneSettings(next);
    saveCheckPhoneSettings(next);
  }

  function openCheckPhonePromptEditor() {
    setPromptDraft(checkPhoneSettings.bilingualTranslationPrompt || DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
    setPromptEditorOpen(true);
    setSettingsOpen(false);
  }

  function saveCheckPhonePromptDraft() {
    updateCheckPhoneSettings({ bilingualTranslationPrompt: promptDraft });
    setPromptEditorOpen(false);
  }

  const activeEmbeddedAppView = useMemo(() => {
    if (!activeCharacter || !selectedAppId) return null;
    switch (selectedAppId) {
      case "chat":
        return <CheckPhoneChatPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "phone":
        return <CheckPhonePhonePage character={activeCharacter} onBack={closeSelectedApp} />;
      case "notes":
        return <CheckPhoneNotesPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "shopping":
        return <CheckPhoneShoppingPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "assets":
        return <CheckPhoneAssetsPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "photos":
        return <CheckPhonePhotosPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "browser":
        return <CheckPhoneBrowserPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "messages":
        return <CheckPhoneMessagesPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "music":
        return <CheckPhoneMusicPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "reading":
        return <CheckPhoneReadingPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "weibo":
        return <CheckPhoneWeiboPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "xiaohongshu":
        return <CheckPhoneXiaohongshuPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "email":
        return <CheckPhoneEmailPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "douyin":
        return <CheckPhoneDouyinPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "takeout":
        return <CheckPhoneTakeoutPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "telegram":
        return <CheckPhoneTelegramPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "steam":
        return <CheckPhoneSteamPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "x":
        return <CheckPhoneXPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "reddit":
        return <CheckPhoneRedditPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "youtube":
        return <CheckPhoneYoutubePage character={activeCharacter} onBack={closeSelectedApp} />;
      case "instagram":
        return <CheckPhoneInstagramPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "bilibili":
        return <CheckPhoneBilibiliPage character={activeCharacter} onBack={closeSelectedApp} />;
      case "douban":
        return <CheckPhoneDoubanPage character={activeCharacter} onBack={closeSelectedApp} />;
      default:
        return null;
    }
  }, [activeCharacter, selectedAppId]);

  async function handleGenerate() {
    if (!activeCharId || activeState?.loading) return;
    setStates((prev) => ({
      ...prev,
      [activeCharId]: {
        manifest: prev[activeCharId]?.manifest ?? null,
        loading: true,
        loaded: true,
        error: null,
        debugRawOutput: null,
      },
    }));

    const {
      manifest: nextManifest,
      error,
      debugRawOutput,
    } = await generateCheckPhoneManifest(activeCharId);
    if (nextManifest) {
      await savePhoneManifest(nextManifest);
      setManifestsCacheMap((prev) => ({ ...prev, [activeCharId]: nextManifest }));
    }

    setStates((prev) => ({
      ...prev,
      [activeCharId]: {
        manifest: nextManifest ?? prev[activeCharId]?.manifest ?? null,
        loading: false,
        loaded: true,
        error: error ?? null,
        debugRawOutput: debugRawOutput ?? null,
      },
    }));
  }

  function toggleBatchApp(appId: CheckPhoneAppId) {
    setBatchStatus(null);
    setBatchAppIds((current) => {
      if (current.includes(appId)) return current.filter((id) => id !== appId);
      if (current.length >= 4) {
        setBatchStatus({ success: false, message: "一次最多選擇 4 個應用。" });
        return current;
      }
      return [...current, appId];
    });
  }

  async function handleBatchGenerate() {
    if (!activeCharId || batchLoading || batchAppIds.length === 0) {
      if (batchAppIds.length === 0) setBatchStatus({ success: false, message: "請至少選擇一個應用。" });
      return;
    }
    setBatchLoading(true);
    setBatchStatus(null);
    const previousSnapshots = await Promise.all(batchAppIds.map((appId) => loadPhoneSnapshot(activeCharId, appId)));
    const result = await generateCheckPhoneAppBatch(activeCharId, batchAppIds);
    const now = new Date().toISOString();
    let savedCount = 0;
    for (const item of result.items) {
      if (!item.payload) continue;
      const previous = previousSnapshots.find((snapshot) => snapshot?.appId === item.appId);
      const snapshot: CheckPhoneSnapshot = {
        id: `${activeCharId}:${item.appId}`,
        characterId: activeCharId,
        appId: item.appId,
        generatedAt: previous?.generatedAt ?? now,
        updatedAt: now,
        summary: item.summary,
        payload: item.payload,
      };
      await savePhoneSnapshot(snapshot);
      savedCount += 1;
    }
    const generatedAppIds = result.items.filter((item) => item.payload).map((item) => item.appId);
    if (generatedAppIds.length > 0) {
      updateUnreadApps(activeCharId, (current) => [...current, ...generatedAppIds]);
    }
    const failures = result.items.filter((item) => !item.payload).map((item) => checkPhoneUiLabel(CHECKPHONE_APP_SPECS[item.appId].label));
    if (result.error) {
      setBatchStatus({ success: false, message: result.error });
    } else if (failures.length > 0) {
      setBatchStatus({ success: savedCount > 0, message: `已更新 ${savedCount} 個；${failures.join("、")}沒有更新，已保留上次內容，可單獨重試。` });
    } else {
      setBatchStatus({ success: true, message: `已用一次 API 呼叫更新 ${savedCount} 個應用。` });
    }
    setBatchLoading(false);
  }

  const handleBack = () => {
    if (activeCharId) {
      setActiveCharId(null);
      setSelectedAppId(null);
    } else {
      onClose();
    }
  };

  async function handleClearManifest() {
    if (!activeCharId || activeState?.loading) return;
    await clearPhoneManifest(activeCharId);
    setManifestsCacheMap((prev) => {
      const next = { ...prev };
      delete next[activeCharId];
      return next;
    });
    setStates((prev) => ({
      ...prev,
      [activeCharId]: {
        manifest: null,
        loading: false,
        loaded: true,
        error: null,
        debugRawOutput: null,
      },
    }));
    setSelectedAppId(null);
    updateUnreadApps(activeCharId, () => []);
    setConfirmClearOpen(false);
  }

  const topApps = sanitizeCheckPhoneAppIds(manifest?.topAppIds);
  const dockApps = sanitizeCheckPhoneAppIds(manifest?.dockAppIds);
  const unreadAppIds = activeCharId ? unreadAppIdsByCharacter[activeCharId] || [] : [];
  const selectedAppSpec = selectedAppId && isCheckPhoneAppId(selectedAppId) ? CHECKPHONE_APP_SPECS[selectedAppId] : null;

  const desktopApps = sanitizeCheckPhoneAppIds(manifest?.allAppIds);
  const newApps = desktopApps.filter(id => unreadAppIds.includes(id));

  // STAGE 2: PURE FULLSCREEN IMMERSIVE SIMULATOR
  if (activeCharacter) {
    const ownerHeader = (page: number) => (
      <div className="cp-owner">
        {activeCharacter.avatar && <img src={activeCharacter.avatar} alt="" />}
        <div>
          <strong>{activeCharacter.name || "Unknown"}</strong>
          <span>{desktopApps.length} 個應用{newApps.length > 0 && ` · ${newApps.length} 個有新內容`}</span>
        </div>
        <span className="cp-page-index">{page} / 2</span>
      </div>
    );

    return (
      <div className="cp-fullscreen-simulator" data-module={selectedAppId ?? undefined}>
        <div className={`cp-fullscreen-inner ${!manifest ? "is-empty" : ""}`}>
          {/* Floating Controls overhauled for real status bar */}
          {!isEmbeddedAppOpen && (
            <div className="cp-floating-controls">
              <div className="cp-floating-settings" ref={settingsPanelRef}>
                <button className="cp-float-back" onClick={handleBack} aria-label="返回">
                  <ChevronLeft size={22} strokeWidth={2.5} />
                </button>
                <button
                  className={`cp-float-settings ${settingsOpen ? "is-active" : ""}`}
                  onClick={() => setSettingsOpen((open) => !open)}
                  aria-label="查手機設定"
                  aria-expanded={settingsOpen}
                >
                  <Languages size={18} strokeWidth={2.25} />
                </button>
                {settingsOpen && (
                  <div className="cp-desktop-settings-popover" role="dialog" aria-label="查手機設定">
                    <div className="cp-desktop-settings-head">
                      <span>Settings</span>
                      <b>CHECKPHONE</b>
                    </div>
                    <div className="cp-desktop-settings-row">
                      <div>
                        <strong>雙語翻譯</strong>
                        <span>外語文本自動附中文譯文</span>
                      </div>
                      <Toggle
                        checked={checkPhoneSettings.bilingualTranslationEnabled}
                        onChange={(checked) => updateCheckPhoneSettings({ bilingualTranslationEnabled: checked })}
                        disabled={!!activeState?.loading}
                      />
                    </div>
                    <div className="cp-desktop-settings-row">
                      <div>
                        <strong>摺疊中文</strong>
                        <span>關閉後預設直接展開中文</span>
                      </div>
                      <Toggle
                        checked={checkPhoneSettings.collapseBilingualTranslation}
                        onChange={(checked) => updateCheckPhoneSettings({ collapseBilingualTranslation: checked })}
                        disabled={!!activeState?.loading}
                      />
                    </div>
                    {checkPhoneSettings.bilingualTranslationEnabled && (
                      <div className="cp-desktop-settings-action">
                        <button
                          type="button"
                          className="ui-btn ui-btn-primary cp-desktop-settings-edit-prompt"
                          onClick={openCheckPhonePromptEditor}
                          disabled={!!activeState?.loading}
                        >
                          編輯雙語提示詞
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="cp-floating-actions">
                {manifest && (
                  <button
                    className="cp-float-refresh"
                    onClick={() => {
                      setBatchAppIds([]);
                      setBatchStatus(null);
                      setBatchOpen(true);
                    }}
                    aria-label="批次生成應用"
                    disabled={!!activeState?.loading || batchLoading}
                  >
                    <LayoutGrid size={18} strokeWidth={2.25} />
                  </button>
                )}
                <button className="cp-float-refresh" onClick={handleGenerate} aria-label="重新整理" disabled={!!activeState?.loading}>
                  <RefreshCw size={18} strokeWidth={2.5} className={activeState?.loading ? "cp-spin" : undefined} />
                </button>
                <button
                  className="cp-float-clear"
                  onClick={() => setConfirmClearOpen(true)}
                  aria-label="清除目前桌面"
                  disabled={!!activeState?.loading || !manifest}
                >
                  <Trash2 size={17} strokeWidth={2.25} />
                </button>
              </div>
            </div>
          )}

          {activeState?.error ? (
            <CheckPhoneDebugErrorCard
              error={activeState.error}
              debugRawOutput={activeState.debugRawOutput}
            />
          ) : null}

          {manifest && activeState?.loading && (
            <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
              <span className="cp-refresh-indicator-text">正在重新整理桌面</span>
              <span className="cp-refresh-indicator-dots" aria-hidden="true">
                <i></i><i></i><i></i>
              </span>
            </div>
          )}

          {!manifest && !activeState?.loading && (
            <div className="cp-screen-empty">
              <div className="cp-empty-circle"><ScanLine size={64} strokeWidth={1.2} aria-hidden="true" /></div>
              <strong>{activeCharacter.name || "Unknown"}</strong>
              <p>還沒有他的手機畫面</p>
              <button className="cp-inline-btn" onClick={handleGenerate}>
                開始查看
              </button>
            </div>
          )}

          {activeState?.loading && !manifest && (
            <div className="cp-screen-loading" role="status">
              <strong>{activeCharacter.name || "Unknown"}</strong>
              <span className="cp-loading-line"></span>
              <span className="cp-loading-text">BOOTING...</span>
            </div>
          )}

          {manifest && (
             <>
              {activeEmbeddedAppView ? (
                activeEmbeddedAppView
              ) : (
                <div className="cp-desktop-view">
                  <div 
                    className="cp-page-slider" 
                    onTouchStart={handleTouchStart} 
                    onTouchEnd={handleTouchEnd}
                    style={{ transform: `translateX(-${desktopPage * 100}%)` }}
                  >
                    {/* PAGE 1 */}
                    <div className="cp-desktop-page">
                      {ownerHeader(1)}
                      <div className="cp-app-grid">
                        {/* Top Apps (slice 0 to 4) */}
                        {topApps.slice(0, 4).map((appId) => {
                          const spec = CHECKPHONE_APP_SPECS[appId];
                          return (
                            <button
                              key={appId}
                              type="button"
                              className="cp-app-btn"
                              onClick={() => openApp(appId)}
                            >
                              <div className={getAppIconClass(appId)}>
                                <AppGlyph appId={appId} size={32} strokeWidth={1.4} />
                                {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[var(--accent)] shadow-sm" aria-label="有新內容" />}
                              </div>
                              <span className="cp-app-label">{checkPhoneUiLabel(spec.shortLabel ?? spec.label)}</span>
                            </button>
                          );
                        })}

                        {/* Huge Music Widget spanning 4 columns */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span4">
                          <div className="cp-widget cp-w-music">
                            <div className="cp-w-music-info">
                              <h4>Sunflower</h4>
                              <p className="cp-artist">- Post Malone</p>
                              <div className="cp-lyrics">
                                <p>Ooh, ooh, ooh, ohh (ooh)</p>
                                <p>Needless to say, I keep a check</p>
                              </div>
                              <div className="cp-w-music-controls">
                                <Shuffle size={13} strokeWidth={2.5} className="cp-music-icon-dim" />
                                <SkipBack size={16} strokeWidth={2.5} />
                                <Pause size={18} strokeWidth={3} />
                                <SkipForward size={16} strokeWidth={2.5} />
                                <Heart size={13} strokeWidth={2.5} className="cp-music-icon-dim" />
                              </div>
                            </div>
                            <div className="cp-w-music-disc"></div>
                            <div className="cp-w-tone-arm"></div>
                          </div>
                          <span className="cp-widget-label">Widgets</span>
                        </div>
                        
                        {/* Core Vitals Widget - 2x2 */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span2">
                          <div className="cp-widget cp-w-base cp-w-core">
                            <div className="cp-w-core-top">
                              <span className="cp-w-core-title">Core Vitals</span>
                              <span className="cp-w-core-dot"></span>
                            </div>
                            <div className="cp-w-core-mid">
                              <div className="cp-w-core-ring">
                                <div className="cp-w-core-ring-inner"></div>
                              </div>
                              <div className="cp-w-core-stats">
                                <span>MEM 42%</span>
                                <span>SYS OK</span>
                              </div>
                            </div>
                          </div>
                          <span className="cp-widget-label">System</span>
                        </div>

                        {/* Resonance Widget - 2x2 */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span2">
                          <div className="cp-widget cp-w-base cp-w-resonance">
                            <div className="cp-w-res-head">
                              <span className="cp-w-res-title">Resonance</span>
                              <span className="cp-w-res-val">98.2%</span>
                            </div>
                            <div className="cp-w-res-graph">
                              <div className="cp-res-bar" style={{height: '30%'}}></div>
                              <div className="cp-res-bar cp-res-active" style={{height: '70%'}}></div>
                              <div className="cp-res-bar" style={{height: '50%'}}></div>
                              <div className="cp-res-bar" style={{height: '90%'}}></div>
                              <div className="cp-res-bar" style={{height: '40%'}}></div>
                            </div>
                            <div className="cp-w-res-footer">Status: Harmonized</div>
                          </div>
                          <span className="cp-widget-label">AI Status</span>
                        </div>

                      </div>
                    </div>

                    {/* PAGE 2 */}
                    <div className="cp-desktop-page">
                      {ownerHeader(2)}
                      <div className="cp-app-grid">
                        {/* Uplink Widget - 2x2 */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span2">
                          <div className="cp-widget cp-w-base cp-w-uplink">
                            <div className="cp-w-up-top">
                              <div className="cp-up-icon">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                              </div>
                              <div className="cp-up-speed">
                                <span className="cp-up-num">1.4</span>
                                <span className="cp-up-unit">GB/s UPLINK</span>
                              </div>
                            </div>
                            <div className="cp-w-up-bottom">
                              <div className="cp-up-stat">
                                <span className="cp-up-lbl">LATENCY</span>
                                <span className="cp-up-val">12ms</span>
                              </div>
                              <div className="cp-up-stat" style={{alignItems: 'flex-end'}}>
                                <span className="cp-up-lbl">PACKET</span>
                                <span className="cp-up-val">0.0%</span>
                              </div>
                            </div>
                          </div>
                          <span className="cp-widget-label">Network</span>
                        </div>
                        
                        {/* Top Apps (slice 4 to 8) fill row 1 and 2 to the right of the 2x2 photo widget */}
                        {topApps.slice(4, 8).map((appId, idx) => {
                          const spec = CHECKPHONE_APP_SPECS[appId];
                          // Bottom row apps are indices 2 and 3 here
                          const isBottomRow = idx >= 2;
                          return (
                            <button 
                              key={appId} 
                              type="button" 
                              className="cp-app-btn" 
                              onClick={() => openApp(appId)}
                              style={isBottomRow ? { transform: "translateY(-8px)" } : undefined}
                            >
                              <div className={getAppIconClass(appId)}>
                                <AppGlyph appId={appId} size={32} strokeWidth={1.4} />
                                {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[var(--accent)] shadow-sm" aria-label="有新內容" />}
                              </div>
                              <span className="cp-app-label">{checkPhoneUiLabel(spec.shortLabel ?? spec.label)}</span>
                            </button>
                          );
                        })}

                        {/* Calendar Widget (Wide 4 columns layout) */}
                        <div className="cp-widget-wrapper cp-widget-wrapper--span4">
                          <div className="cp-widget cp-w-calendar">
                            <div className="cp-cal-left">
                              <div className="cp-cal-month-vert">{calendarData ? calendarData.monthName : "..."}</div>
                              <span className="cp-cal-today-num">{calendarData ? calendarData.todayNum : "..."}</span>
                            </div>
                            <div className="cp-cal-right">
                              <div className="cp-cal-header-row">
                                <span>S</span><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span>
                              </div>
                              <div className="cp-cal-grid-month">
                                {calendarData ? calendarData.gridCells.map(cell => (
                                  <span key={cell.key} className={cell.isActive ? "cp-cal-active" : undefined}>
                                    {cell.label}
                                  </span>
                                )) : (
                                  Array.from({ length: 35 }).map((_, i) => <span key={i}></span>)
                                )}
                              </div>
                            </div>
                          </div>
                          <span className="cp-widget-label">iScreen</span>
                        </div>

                        {/* Top Apps (slice 8 to 12) -> Game Library, Music, Xiaohongshu, Reading */}
                        {topApps.slice(8, 12).map((appId) => {
                          const spec = CHECKPHONE_APP_SPECS[appId];
                          return (
                            <button key={appId} type="button" className="cp-app-btn" onClick={() => openApp(appId)}>
                              <div className={getAppIconClass(appId)}>
                                <AppGlyph appId={appId} size={32} strokeWidth={1.4} />
                                {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[var(--accent)] shadow-sm" aria-label="有新內容" />}
                              </div>
                              <span className="cp-app-label">{checkPhoneUiLabel(spec.shortLabel ?? spec.label)}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="cp-page-dots">
                    <span className={desktopPage === 0 ? "active" : ""} onClick={() => setDesktopPage(0)} role="button" aria-label="第 1 頁" aria-current={desktopPage === 0 ? "page" : undefined}></span>
                    <span className={desktopPage === 1 ? "active" : ""} onClick={() => setDesktopPage(1)} role="button" aria-label="第 2 頁" aria-current={desktopPage === 1 ? "page" : undefined}></span>
                  </div>

                  <div className="cp-dock-area">
                    <div className="cp-dock-glass">
                      {dockApps.map((appId) => {
                        return (
                          <button
                            key={appId}
                            type="button"
                            className="cp-app-btn cp-app-btn--dock"
                            onClick={() => openApp(appId)}
                            aria-label={checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].shortLabel ?? CHECKPHONE_APP_SPECS[appId].label)}
                          >
                            <div className={getAppIconClass(appId, true)}>
                              <AppGlyph appId={appId} />
                              {unreadAppIds.includes(appId) && <span className="pointer-events-none absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-white bg-[var(--accent)] shadow-sm" aria-label="有新內容" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
             </>
          )}

          {batchOpen && manifest && (
            <ContentDialog
              title="批次生成手機內容"
              confirmLabel={batchLoading ? "生成中…" : `生成所選（${batchAppIds.length}/4）`}
              cancelLabel="取消"
              onCancel={() => { if (!batchLoading) setBatchOpen(false); }}
              onConfirm={handleBatchGenerate}
            >
              <div className="flex flex-col gap-3">
                <p className="menu-desc">選擇 1–4 個應用，只調用一次 API 並分別儲存結果。選擇越多，模型輸出越長。</p>
                <div className="cp-batch-options">
                  {desktopApps.map((appId) => {
                    const selected = batchAppIds.includes(appId);
                    return (
                      <button
                        key={appId}
                        type="button"
                        className="cp-batch-choice"
                        aria-pressed={selected}
                        onClick={() => toggleBatchApp(appId)}
                        disabled={batchLoading}
                      >
                        <span className="shrink-0"><AppGlyph appId={appId} size={19} strokeWidth={1.8} /></span>
                        <span className="min-w-0 flex-1">{checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}</span>
                        <span className="cp-batch-mark">{selected && <Check size={14} />}</span>
                      </button>
                    );
                  })}
                </div>
                {batchStatus && (
                  <div className={`rounded-xl px-3 py-2 text-sm ${batchStatus.success ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                    {batchStatus.message}
                  </div>
                )}
              </div>
            </ContentDialog>
          )}

          {/* Temporary App Modal */}
          {selectedAppId && selectedAppSpec && !activeEmbeddedAppView && (
            <div className="cp-modal-backdrop" onClick={closeSelectedApp}>
              <div className="cp-modal-body" onClick={(e) => e.stopPropagation()}>
                 <div className="cp-modal-icon-container">
                   <AppGlyph appId={selectedAppId} />
                 </div>
                 <h3>{checkPhoneUiLabel(selectedAppSpec.label)}</h3>
                 <p>這個 App 還沒做好，之後會開放。</p>
                 <button className="cp-modal-close" onClick={closeSelectedApp}>關閉</button>
              </div>
            </div>
          )}
        </div>
        {confirmClearOpen && (
          <ConfirmDialog
            title="清空目前桌面？"
            message="確認後會清空這位角色已生成的查手機桌面快取。之後重新整理時，不會再帶入舊桌面內容。"
            variant="danger"
            confirmLabel="確認清空"
            cancelLabel="取消"
            onConfirm={handleClearManifest}
            onCancel={() => setConfirmClearOpen(false)}
          />
        )}
        {promptEditorOpen && (
          <div
            className="cp-prompt-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="編輯查手機雙語提示詞"
            onClick={() => setPromptEditorOpen(false)}
          >
            <div className="cp-prompt-modal" onClick={(event) => event.stopPropagation()}>
              <div className="cp-prompt-modal-head">
                <div>
                  <h3>編輯雙語提示詞</h3>
                  <p>僅影響查手機頁面的雙語文本生成。</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPromptDraft(DEFAULT_CHECKPHONE_BILINGUAL_PROMPT)}
                  disabled={!!activeState?.loading}
                >
                  恢復預設
                </button>
              </div>
              <textarea
                value={promptDraft}
                onChange={(event) => setPromptDraft(event.target.value)}
                disabled={!!activeState?.loading}
              />
              <div className="cp-prompt-modal-actions">
                <button type="button" onClick={() => setPromptEditorOpen(false)}>
                  取消
                </button>
                <button type="button" onClick={saveCheckPhonePromptDraft} disabled={!!activeState?.loading}>
                  儲存
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // STAGE 1: ARCHIVE ROSTER
  const refreshHistoryGroups = () => {
    setHistoryGroups(
      loadCharacters()
        .map(character => ({
          characterId: character.id,
          name: character.name || "未知角色",
          entries: loadCheckPhoneProjectionEntries(character.id),
        }))
        .filter(group => group.entries.length > 0),
    );
  };

  const openHistory = () => {
    refreshHistoryGroups();
    setHistoryOpen(true);
  };

  const handleDeleteHistoryEntry = (characterId: string, entryId: string) => {
    removeCheckPhoneProjectionEntry(characterId, entryId);
    refreshHistoryGroups();
  };

  const handleClearHistoryForChar = () => {
    if (confirmClearHistoryCharId) {
      clearCheckPhoneProjectionEntries(confirmClearHistoryCharId);
    }
    setConfirmClearHistoryCharId(null);
    refreshHistoryGroups();
  };

  const formatHistoryContent = (content: string, characterName: string) =>
    content.replace(/\{\{user\}\}/g, "你").replace(/\{\{char\}\}/g, characterName);

  const devices = characters.map(character => {
    const desktop = manifestsCacheMap[character.id];
    const apps = sanitizeCheckPhoneAppIds(desktop?.allAppIds);
    const unread = apps.filter(id => unreadAppIdsByCharacter[character.id]?.includes(id)).length;
    return { character, isDecrypted: !!desktop, apps, unread };
  });
  const unlocked = devices.filter(device => device.isDecrypted).length;
  const withUpdates = devices.filter(device => device.unread > 0).length;

  return (
    <PageShell
      title={<span className="cp-roster-title">查手機 · Access Control</span>}
      onBack={handleBack}
      className="cp-page-override cp-roster-page"
      rightAction={
        <button
          type="button"
          className="cp-history-btn"
          aria-label="查手機記錄"
          onClick={openHistory}
        >
          <History size={18} strokeWidth={1.8} />
        </button>
      }
    >
      <div className="cp-app-wrapper">
        <div className="cp-roster-view">
          <div className="cp-roster-intro">
            <div className="cp-access-summary">
              <span><strong>{devices.length}</strong>角色</span>
              <span><strong>{unlocked}</strong>已解鎖</span>
              <span><strong>{withUpdates}</strong>有新內容</span>
            </div>
            <div className="cp-access-meter" aria-hidden="true">
              <span style={{ width: devices.length ? `${100 * unlocked / devices.length}%` : 0 }} />
            </div>
          </div>
          <div className="cp-terminal-header">
            <div className="cp-terminal-title-bar">
              <span>SYSTEM: DECRYPTION NODE ACTIVE</span>
              <span className="cp-terminal-pulse-dot" />
            </div>
            <div className="cp-terminal-subtitle">
              MOBILE EVIDENCE FORENSIC WORKSTATION
            </div>
          </div>

          <div className="cp-roster-grid">
            {characters.length === 0 && (
               <div className="cp-roster-empty">還沒有角色，先到「角色」建一個</div>
            )}
            {devices.map(({ character, isDecrypted, apps, unread }) => {
              const previewApps = apps.slice(0, 5);
              return (
                <div
                  key={character.id}
                  className="cp-roster-card"
                  data-unlocked={isDecrypted}
                  onClick={() => setActiveCharId(character.id)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    setActiveCharId(character.id);
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <div className="cp-roster-avatar-hud">
                    <div className="cp-roster-avatar">
                       {character.avatar ? (
                         <img src={character.avatar} alt="" />
                       ) : (
                         <div className="cp-roster-fallback-inner" aria-hidden="true"><span>{Array.from(character.name || "?")[0]}</span></div>
                       )}
                    </div>
                  </div>

                  <div className="cp-id-line">
                    <div className="cp-name-badge">
                      {character.name || "Unknown"}
                    </div>

                    {/* Decryption status indicator */}
                    <div className={`cp-status-indicator ${isDecrypted ? 'cp-status-indicator--decrypted' : 'cp-status-indicator--encrypted'}`}>
                      {isDecrypted ? <LockKeyholeOpen className="cp-status-dot" aria-hidden="true" size={13} /> : <LockKeyhole className="cp-status-dot" aria-hidden="true" size={13} />}
                      <span>{isDecrypted ? "DECRYPTED" : "LOCKED"}</span>
                    </div>
                  </div>

                  {/* Metadata fields */}
                  <div className="cp-card-metadata">
                    <div className="cp-card-meta-row">
                      <span>SYS-ID:</span>
                      <span className="cp-card-meta-val">CP-{(character.name && character.name.substring(0, 2)) || character.id.substring(0, 4)}</span>
                    </div>
                    {character.wechatID && (
                      <div className="cp-card-meta-row">
                        <span>W-ID:</span>
                        <span className="cp-card-meta-val">{character.wechatID}</span>
                      </div>
                    )}
                  </div>

                  {/* Apps preview list */}
                  <div className="cp-card-apps-preview">
                    <span>{isDecrypted ? `${apps.length} 個應用` : "開始查看"}</span>
                    {previewApps.map((appId) => (
                      <div key={appId} className="cp-card-app-icon-mini" title={appId}>
                        <AppGlyph appId={appId} size={14} strokeWidth={2} />
                      </div>
                    ))}
                    {unread > 0 && <b>{unread} 個有新內容</b>}
                    <ChevronRight size={17} aria-hidden="true" />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Access log: 查手機記錄（注入短期記憶的條目，可逐條刪除） */}
        {historyOpen && (
          <div
            className="cp-history-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="查手機記錄"
            onClick={() => setHistoryOpen(false)}
          >
            <div className="cp-history-modal" onClick={(event) => event.stopPropagation()}>
              <div className="cp-history-head">
                <div>
                  <div className="cp-history-title-bar">
                    <span>ACCESS LOG</span>
                    <span className="cp-terminal-pulse-dot" />
                  </div>
                  <div className="cp-history-subtitle">查手機記錄 · 會注入對應角色的短期記憶</div>
                </div>
                <button
                  type="button"
                  className="cp-history-close"
                  aria-label="關閉"
                  onClick={() => setHistoryOpen(false)}
                >
                  <X size={16} strokeWidth={2} />
                </button>
              </div>
              <div className="cp-history-body">
                {historyGroups.length === 0 && (
                  <div className="cp-history-empty">NO ACCESS RECORDS</div>
                )}
                {historyGroups.map((group) => (
                  <div key={group.characterId} className="cp-history-group">
                    <div className="cp-history-group-head">
                      <span className="cp-history-group-name">{group.name}</span>
                      <span className="cp-history-group-count">{group.entries.length} 條</span>
                      <button
                        type="button"
                        className="cp-history-clear-btn"
                        onClick={() => setConfirmClearHistoryCharId(group.characterId)}
                      >
                        清空
                      </button>
                    </div>
                    {[...group.entries].reverse().map((entry) => (
                      <div key={entry.id} className="cp-history-entry">
                        <span className="cp-history-entry-text">
                          <strong>{checkPhoneUiLabel(CHECKPHONE_APP_SPECS[entry.appId].label)}</strong>
                          {formatHistoryContent(entry.content, group.name)}
                        </span>
                        <button
                          type="button"
                          className="cp-history-entry-delete"
                          aria-label="刪除該記錄"
                          onClick={() => setConfirmDeleteHistoryEntry({ characterId: group.characterId, entryId: entry.id, label: checkPhoneUiLabel(CHECKPHONE_APP_SPECS[entry.appId].label) })}
                        >
                          <Trash2 size={14} strokeWidth={1.8} />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {confirmDeleteHistoryEntry && (
          <ConfirmDialog
            title="刪除這筆查手機記錄？"
            message={`只刪這 1 筆「${confirmDeleteHistoryEntry.label}」記錄，刪除後不會再進入該角色的短期記憶，無法復原。`}
            variant="danger"
            confirmLabel="刪除"
            cancelLabel="取消"
            onConfirm={() => {
              handleDeleteHistoryEntry(confirmDeleteHistoryEntry.characterId, confirmDeleteHistoryEntry.entryId);
              setConfirmDeleteHistoryEntry(null);
            }}
            onCancel={() => setConfirmDeleteHistoryEntry(null)}
          />
        )}
        {confirmClearHistoryCharId && (
          <ConfirmDialog
            title="清空該角色的查手機記錄？"
            message="清空後這些記錄將不再注入該角色的短期記憶，無法恢復。是否繼續？"
            variant="danger"
            confirmLabel="清空"
            cancelLabel="取消"
            onConfirm={handleClearHistoryForChar}
            onCancel={() => setConfirmClearHistoryCharId(null)}
          />
        )}
      </div>
    </PageShell>
  );
}
