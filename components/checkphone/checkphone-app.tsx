"use client";

import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import {
  Check,
  ChevronLeft,
  Languages,
  LayoutGrid,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { ConfirmDialog, Toggle } from "@/components/ui";
import { CheckPhoneGlyph } from "@/components/checkphone/checkphone-glyph";
import { CharacterFace, CheckPhoneHome, LockMark, plain, zonedNow, type CheckPhoneDevice } from "@/components/checkphone/checkphone-home";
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
  type CheckPhoneMusicPayload,
  type CheckPhoneNotesPayload,
  type CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { beginCheckPhoneRefresh, endCheckPhoneRefresh, isCheckPhoneRefreshing, subscribeCheckPhoneRefresh, takeCheckPhoneFailure } from "@/lib/checkphone-refresh-tracker";
import { generateCheckPhoneAppBatch, generateCheckPhoneManifest } from "@/lib/checkphone-engine";
import {
  clearPhoneManifest,
  loadPhoneManifest,
  loadPhoneSnapshot,
  savePhoneManifest,
  savePhoneSnapshot,
  hydrateCheckPhoneStorage,
  readPhoneManifestCache,
  readPhoneSnapshotCache,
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

function buildCalendar({ date, time }: { date: string; time: string }) {
  const [year, month, today] = date.split("-").map(Number);
  const lead = new Date(year, month - 1, 1).getDay();
  const days = new Date(year, month, 0).getDate();
  return {
    time,
    month,
    today,
    weekday: "日一二三四五六"[new Date(year, month - 1, today).getDay()],
    cells: [...Array<number>(lead).fill(0), ...Array.from({ length: days }, (_, index) => index + 1)],
  };
}

export function CheckPhoneApp({ onClose }: CheckPhoneAppProps) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [activeCharId, setActiveCharId] = useState<string | null>(null);
  const [states, setStates] = useState<Record<string, ManifestState>>({});
  const [manifestsCacheMap, setManifestsCacheMap] = useState<Record<string, CheckPhoneManifest>>({});
  
  // Real Date State
  const [currentDate, setCurrentDate] = useState<Date | null>(null);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      setCurrentDate(new Date());
      timer = window.setTimeout(tick, 60_050 - (Date.now() % 60_000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, []);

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
  const [homeIndex, setHomeIndex] = useState(0);
  // 進手機時，桌面從照片裡的螢幕位置放大；放大完才收掉後面那一頁
  const [enterFrom, setEnterFrom] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchAppIds, setBatchAppIds] = useState<CheckPhoneAppId[]>([]);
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
  const calendarData = useMemo(
    () => currentDate && activeCharacter ? buildCalendar(zonedNow(activeCharacter, currentDate)) : null,
    [currentDate, activeCharacter],
  );
  // 進行中的記在畫面外面：離開再回來還看得到在寫，不會按第二次又算一次
  const [, redrawRefreshing] = useReducer((count: number) => count + 1, 0);
  useEffect(() => subscribeCheckPhoneRefresh(redrawRefreshing), []);
  const manifestLoading = !!activeCharId && isCheckPhoneRefreshing(`${activeCharId}:manifest`);
  const batchLoading = !!activeCharId && isCheckPhoneRefreshing(`${activeCharId}:batch`);
  const storedState = activeCharId ? states[activeCharId] : undefined;
  const activeState: ManifestState | undefined = storedState || manifestLoading
    ? { manifest: null, loaded: false, error: null, debugRawOutput: null, ...storedState, loading: manifestLoading }
    : undefined;
  // 寫完（不管是這個畫面按的、還是離開前按的）換上存好的那份；沒寫成就說原因
  useEffect(() => {
    if (!activeCharId || !storedState?.loaded || manifestLoading || batchLoading) return;
    const saved = readPhoneManifestCache(activeCharId);
    const failure = takeCheckPhoneFailure(`${activeCharId}:manifest`) ?? takeCheckPhoneFailure(`${activeCharId}:batch`);
    if (!failure && (!saved || saved === storedState.manifest)) return;
    setStates((prev) => ({
      ...prev,
      [activeCharId]: { ...prev[activeCharId], manifest: saved ?? prev[activeCharId].manifest, error: failure ?? prev[activeCharId].error },
    }));
  }, [activeCharId, storedState, manifestLoading, batchLoading]);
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
    // 直接從存檔改起：批次寫完時這個畫面可能已經關掉，紅點也要記下來
    const nextIds = [...new Set(update(loadCheckPhoneUnreadAppIds(characterId)))];
    saveCheckPhoneUnreadAppIds(characterId, nextIds);
    setUnreadAppIdsByCharacter((previous) => ({ ...previous, [characterId]: nextIds }));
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
    if (!activeCharId || manifestLoading) return;
    const runKey = `${activeCharId}:manifest`;
    beginCheckPhoneRefresh(runKey);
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
    } = await generateCheckPhoneManifest(activeCharId)
      .catch((err: unknown) => ({ manifest: null, error: err instanceof Error ? err.message : "生成失敗", debugRawOutput: "" }));
    if (nextManifest) {
      await savePhoneManifest(nextManifest);
      setManifestsCacheMap((prev) => ({ ...prev, [activeCharId]: nextManifest }));
    }
    endCheckPhoneRefresh(runKey, nextManifest ? undefined : error);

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
    const busyApps = batchAppIds.filter((appId) => isCheckPhoneRefreshing(`${activeCharId}:${appId}`));
    if (busyApps.length > 0) {
      setBatchStatus({ success: false, message: `${busyApps.map((appId) => checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)).join("、")}正在更新，等它好了再一起生成。` });
      return;
    }
    setBatchStatus(null);
    const batchKey = `${activeCharId}:batch`;
    // 選到的應用一起標成更新中：點進去看得到在寫，也不會再單獨送一次
    const appKeys = batchAppIds.map((appId) => `${activeCharId}:${appId}`);
    [batchKey, ...appKeys].forEach(beginCheckPhoneRefresh);
    let status: { success: boolean; message: string } = { success: false, message: "批次生成失敗，請再試一次。" };
    try {
      status = await runBatch(activeCharId, batchAppIds);
    } catch (err) {
      if (err instanceof Error) status = { success: false, message: err.message };
    } finally {
      setBatchStatus(status);
      appKeys.forEach((key) => endCheckPhoneRefresh(key));
      // 視窗還開著就看視窗裡的說明；人已經離開，回來時才在桌面上說
      endCheckPhoneRefresh(batchKey, status.success || mountedRef.current ? undefined : status.message);
    }
  }

  async function runBatch(characterId: string, appIds: CheckPhoneAppId[]): Promise<{ success: boolean; message: string }> {
    const previousSnapshots = await Promise.all(appIds.map((appId) => loadPhoneSnapshot(characterId, appId)));
    const result = await generateCheckPhoneAppBatch(characterId, appIds);
    const now = new Date().toISOString();
    let savedCount = 0;
    for (const item of result.items) {
      if (!item.payload) continue;
      const previous = previousSnapshots.find((snapshot) => snapshot?.appId === item.appId);
      const snapshot: CheckPhoneSnapshot = {
        id: `${characterId}:${item.appId}`,
        characterId,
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
    if (generatedAppIds.length > 0) updateUnreadApps(characterId, (current) => [...current, ...generatedAppIds]);
    if (result.error) return { success: false, message: result.error };
    const failures = result.items.filter((item) => !item.payload).map((item) => checkPhoneUiLabel(CHECKPHONE_APP_SPECS[item.appId].label));
    return failures.length > 0
      ? { success: savedCount > 0, message: `已更新 ${savedCount} 個；${failures.join("、")}沒有更新，已保留上次內容，可單獨重試。` }
      : { success: true, message: `已用一次 API 呼叫更新 ${savedCount} 個應用。` };
  }

  const handleBack = () => {
    if (activeCharId) {
      setActiveCharId(null);
      setSelectedAppId(null);
      setDesktopPage(0);
      setEnterFrom(null);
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

  const appButton = (appId: CheckPhoneAppId, dock = false) => {
    const label = checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].shortLabel ?? CHECKPHONE_APP_SPECS[appId].label);
    const isNew = unreadAppIds.includes(appId);
    return (
      <button key={appId} type="button" className="cpd-app" onClick={() => openApp(appId)} aria-label={isNew ? `${label}，有新內容` : label}>
        <span className="cpd-icon"><CheckPhoneGlyph appId={appId} size={dock ? 25 : 27} />{isNew && <i className="cpd-dot" />}</span>
        {!dock && <span className="cpd-label">{label}</span>}
      </button>
    );
  };

  // 小工具只放這支手機裡真的有的內容，沒有就不佔位置
  const music = activeCharId && desktopApps.includes("music") ? readPhoneSnapshotCache<CheckPhoneMusicPayload>(activeCharId, "music")?.payload : null;
  const track = music ? music.recentTracks?.find(item => item.id === music.nowPlayingTrackId) ?? music.recentTracks?.[0] : null;
  const notes = activeCharId && desktopApps.includes("notes") ? readPhoneSnapshotCache<CheckPhoneNotesPayload>(activeCharId, "notes")?.payload.notes : null;
  const note = notes?.find(item => item.pinned) ?? notes?.[0];

  const renderPhone = (activeCharacter: Character) => {
    return (
      <div className="cp-fullscreen-simulator" data-entering={enterFrom ? "" : undefined} style={enterFrom ? { "--cp-from": enterFrom } as CSSProperties : undefined}>
        <div
          className={`cp-fullscreen-inner ${!manifest ? "is-empty" : ""}`}
          data-app-open={isEmbeddedAppOpen ? "" : undefined}
          onAnimationEnd={(event) => { if (event.target === event.currentTarget) setEnterFrom(null); }}
        >
          {/* Floating Controls overhauled for real status bar */}
          {!isEmbeddedAppOpen && (
            <div className="cp-floating-controls">
              <div className="cp-floating-settings" ref={settingsPanelRef}>
                <button className="cp-float-back" onClick={handleBack} aria-label="返回">
                  <ChevronLeft size={24} strokeWidth={1.2} />
                </button>
                <button
                  className={`cp-float-settings ${settingsOpen ? "is-active" : ""}`}
                  onClick={() => setSettingsOpen((open) => !open)}
                  aria-label="查手機設定"
                  aria-expanded={settingsOpen}
                >
                  <Languages size={20} strokeWidth={1.2} />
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
                    <LayoutGrid size={20} strokeWidth={1.2} />
                  </button>
                )}
                <button className="cp-float-refresh" onClick={handleGenerate} aria-label="重新整理" disabled={!!activeState?.loading}>
                  <RefreshCw size={19} strokeWidth={1.2} className={activeState?.loading ? "cp-spin" : undefined} />
                </button>
                <button
                  className="cp-float-clear"
                  onClick={() => setConfirmClearOpen(true)}
                  aria-label="清除目前桌面"
                  disabled={!!activeState?.loading || !manifest}
                >
                  <Trash2 size={19} strokeWidth={1.2} />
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
              <LockMark open={false} />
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
              <span className="cp-loading-text">正在取得畫面</span>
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
                    <div className="cp-desktop-page">
                      <div className="cpd-clock">
                        <time>{calendarData?.time}</time>
                        <span>{calendarData && `${calendarData.month} 月 ${calendarData.today} 日　星期${calendarData.weekday}`}</span>
                      </div>
                      <div className="cpd-owner">
                        <CharacterFace character={activeCharacter} />
                        <strong>{activeCharacter.name || "沒有名字"}</strong>
                        <span>{desktopApps.length} 個應用{newApps.length > 0 && `，${newApps.length} 個有新內容`}</span>
                      </div>
                      <div className="cpd-grid">{topApps.slice(0, 8).map((appId) => appButton(appId))}</div>
                      <div className="cpd-widgets">
                        {track && (
                          <button type="button" className="cpd-widget" onClick={() => openApp("music")}>
                            <small>最近播放</small>
                            <strong>{plain(track.title)}</strong>
                            <span>{plain(track.artist)}</span>
                          </button>
                        )}
                        {note && (
                          <button type="button" className="cpd-widget" onClick={() => openApp("notes")}>
                            <small>備忘錄</small>
                            <strong>{plain(note.title)}</strong>
                            <span>{plain(note.preview)}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="cp-desktop-page">
                      {calendarData && (
                        <div className="cpd-calendar">
                          <div><strong>{calendarData.today}</strong><span>{calendarData.month} 月　星期{calendarData.weekday}</span></div>
                          <div className="cpd-month">
                            {[..."日一二三四五六"].map((day) => <b key={day}>{day}</b>)}
                            {calendarData.cells.map((day, cell) => <span key={cell} aria-current={day === calendarData.today ? "date" : undefined}>{day || ""}</span>)}
                          </div>
                        </div>
                      )}
                      <div className="cpd-grid">{topApps.slice(8).map((appId) => appButton(appId))}</div>
                    </div>
                  </div>

                  <div className="cp-page-dots">
                    <span className={desktopPage === 0 ? "active" : ""} onClick={() => setDesktopPage(0)} role="button" aria-label="第 1 頁" aria-current={desktopPage === 0 ? "page" : undefined}></span>
                    <span className={desktopPage === 1 ? "active" : ""} onClick={() => setDesktopPage(1)} role="button" aria-label="第 2 頁" aria-current={desktopPage === 1 ? "page" : undefined}></span>
                  </div>

                  <div className="cp-dock-area">
                    <div className="cp-dock-glass">
                      {dockApps.map((appId) => appButton(appId, true))}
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
                        <span className="shrink-0"><CheckPhoneGlyph appId={appId} size={19} /></span>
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
                   <CheckPhoneGlyph appId={selectedAppId} />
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
  };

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

  const devices: CheckPhoneDevice[] = characters.map(character => {
    const desktop = manifestsCacheMap[character.id];
    const apps = sanitizeCheckPhoneAppIds(desktop?.allAppIds);
    return {
      character,
      unlocked: !!desktop,
      loading: isCheckPhoneRefreshing(`${character.id}:manifest`),
      apps,
      unread: apps.filter(id => unreadAppIdsByCharacter[character.id]?.includes(id)),
    };
  });

  return (
    <>
      {(!activeCharacter || enterFrom) && (
      <CheckPhoneHome
        devices={devices}
        index={Math.min(homeIndex, Math.max(0, devices.length - 1))}
        onIndex={setHomeIndex}
        onEnter={(characterId, from) => { setEnterFrom(from); setActiveCharId(characterId); }}
        onBack={handleBack}
        onHistory={openHistory}
        resting={!!activeCharacter}
      >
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
      </CheckPhoneHome>
      )}
      {activeCharacter && renderPhone(activeCharacter)}
    </>
  );
}
