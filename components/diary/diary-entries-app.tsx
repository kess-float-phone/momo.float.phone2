"use client";

import { goAndComeBack } from "@/lib/mascot-events";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, Clock3, PencilLine, StickyNote, Trash2, WandSparkles, X } from "lucide-react";
import { BookBookmark, DotsThree } from "@phosphor-icons/react";

import { loadCharacters } from "@/lib/character-storage";
import { hiddenIdsIn, orderByCharacter, orderCharacters } from "@/lib/character-view";
import { useCharacterView, useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import type { Character } from "@/lib/character-types";
import { isCharacterGone, isCharacterGoneError } from "@/lib/gone";
import { generateDiaryEntryForCharacter } from "@/lib/diary-entry-engine";
import { useDiaryGenerating } from "@/lib/diary-generating-tracker";
import {
  DIARY_ENTRIES_UPDATED_EVENT,
  DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT,
} from "@/lib/diary-entry-timer-service";
import {
  addsDiaryTimerCalls,
  applyDiaryTimerPatch,
  describeDiaryTimerCalls,
  resolveDiaryTimerIds,
  type DiaryTimerPatch,
} from "@/lib/diary-entry-timer-plan";
import {
  createDiaryEntry,
  deleteDiaryEntry,
  loadDiaryEntries,
  loadDiaryEntryFontAssetId,
  loadDiaryEntryFontScale,
  loadDiaryEntryTimerSettings,
  saveDiaryEntryFontAssetId,
  saveDiaryEntryFontScale,
  saveDiaryEntryTimerSettings,
} from "@/lib/diary-entry-storage";
import type { DiaryEntry, DiaryEntryBlock, DiaryEntryTimerSettings, DiaryEntryTrigger } from "@/lib/diary-entry-types";
import { readableDiaryBlocks } from "@/lib/diary-entry-utils";
import { clipText } from "@/lib/clip-text";
import { getThemeAssetDataUrl, saveThemeAssetFromBlob } from "@/lib/theme-storage";
import { explainRequestFailure } from "@/lib/usage-log";
import { loadMemoryConfig } from "@/lib/memory-storage";
import { isRerankReady } from "@/lib/memory-rerank";
import { resolveAuxiliaryApiConfig, resolveRerankApiConfig } from "@/lib/settings-storage";
import { saveAppStyle, savedAppStyle } from "@/lib/app-styles";
import { StyleChoice } from "@/components/ui/style-choice";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { AuthorSignature, authorHandStyle } from "./diary-hand";
import { DiaryPhoto, DiaryPhotoMenu } from "./diary-photo";
import { motionOff, playFlip, shootSpread, useLeaveMotion, type SpreadShot } from "./diary-motion";
import { ConfirmDialog } from "@/components/ui/modal";
import { PageShell } from "@/components/ui/page-shell";

const DIARY_USER_FONT_FAMILY = "AIPhoneDiaryEntryUserFont";
const DIARY_USER_FONT_STYLE_ID = "ai-phone-diary-entry-user-font-face";

type DiaryEntriesAppProps = {
  onBack: () => void;
  onNotice?: (message: string) => void;
  /** 便籤牆開放時才有 */
  onOpenNotes?: () => void;
  /** 我的手記（她自己寫的） */
  onOpenMine: () => void;
};

type DiaryBook = {
  characterId: string;
  characterName: string;
  avatar: string;
  entries: DiaryEntry[];
};

type DiaryEntryDragState = {
  entry: DiaryEntry;
  x: number;
  y: number;
  width: number;
  height: number;
  isOverTrash: boolean;
};

type DiaryEntryDragSession = {
  entry: DiaryEntry;
  pointerId: number;
  target: HTMLButtonElement;
  startX: number;
  startY: number;
  width: number;
  height: number;
  timer: number | null;
  dragging: boolean;
};

type DiaryEntryDragScrollLock = {
  bodyOverflow: string;
  bodyTouchAction: string;
  htmlOverscrollBehavior: string;
  htmlTouchAction: string;
  main: HTMLElement | null;
  mainOverflow: string;
  mainTouchAction: string;
  mainScrollTop: number;
};

function formatEntryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "未知時間";
  return `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
}

function previewText(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > maxLength ? `${clipText(normalized, maxLength)}...` : normalized;
}

function blockPlainText(block: DiaryEntryBlock): string {
  if (block.type === "paragraph" || block.type === "quote") return block.text;
  if (block.type === "correction") return block.replacement || block.text;
  if (block.type === "image") return block.caption || block.description;
  if (block.type === "todo") return block.items.map(item => item.text).join(" / ");
  return "";
}

function getEntryMarkers(entry: DiaryEntry): string[] {
  return Array.from(new Set([
    entry.mood,
    ...entry.tags,
    entry.weather,
  ].map(item => item.trim()).filter(Boolean))).slice(0, 4);
}

const DIARY_PAGE = 60;
/** 列表最下面的記號：快捲到時多列一頁 */
function MoreEntries({ onReach }: { onReach: () => void }) {
  const mark = useRef<HTMLDivElement | null>(null);
  const reach = useRef(onReach);
  reach.current = onReach;
  useEffect(() => {
    const watcher = new IntersectionObserver(items => { if (items.some(item => item.isIntersecting)) reach.current(); }, { rootMargin: "600px" });
    if (mark.current) watcher.observe(mark.current);
    return () => watcher.disconnect();
  }, []);
  return <div ref={mark} aria-hidden="true" style={{ height: 1 }} />;
}

function DiaryWritingStatus({ label = "寫入中" }: { label?: string }) {
  return (
    <span className="diary-writing-status" aria-label={label}>
      <span>{label}</span>
      <span className="diary-writing-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

let backToWrite = false;

export function DiaryEntriesApp({ onBack, onNotice, onOpenNotes, onOpenMine }: DiaryEntriesAppProps) {
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [settings, setSettings] = useState<DiaryEntryTimerSettings>(() => loadDiaryEntryTimerSettings());
  const [timerSettingsOpen, setTimerSettingsOpen] = useState(false);
  // 去建角色之前開著「讓TA寫」：回來時直接接著選
  const [writePanelOpen, setWritePanelOpen] = useState(() => { const back = backToWrite; backToWrite = false; return back; });
  const [fontPanelOpen, setFontPanelOpen] = useState(false);
  const [activeEntry, setActiveEntry] = useState<DiaryEntry | null>(null);
  const [photoMenu, setPhotoMenu] = useState<{ entryId: string; anchor: DOMRect } | null>(null);
  const [deleteCandidateEntry, setDeleteCandidateEntry] = useState<DiaryEntry | null>(null);
  const [shelfOpen, setShelfOpen] = useState(false);
  /** 首頁攤開的是哪一本；沒選過就是最新一篇那本 */
  const [homeBookId, setHomeBookId] = useState<string | null>(null);
  const [activeCharacterId, setActiveCharacterId] = useState<string | null>(null);
  /** 一次先列幾篇；捲到底再多列一些，寫很多篇也不會卡 */
  const [listed, setListed] = useState(DIARY_PAGE);
  useEffect(() => { setListed(DIARY_PAGE); }, [activeCharacterId]);
  const [localGeneratingIds, setGeneratingCharacterIds] = useState<string[]>([]);
  const [diaryFontAssetId, setDiaryFontAssetId] = useState<string | null>(() => loadDiaryEntryFontAssetId());
  const [diaryFontDataUrl, setDiaryFontDataUrl] = useState<string | null>(null);
  const [diaryFontScale, setDiaryFontScale] = useState<number>(() => loadDiaryEntryFontScale());
  // Merge in the module-level tracker so background generation (timer, or a
  // batch started before leaving the app) is visible again after re-entry.
  const trackedGeneratingIds = useDiaryGenerating();
  const generatingCharacterIds = useMemo(
    () => Array.from(new Set([...localGeneratingIds, ...trackedGeneratingIds])),
    [localGeneratingIds, trackedGeneratingIds],
  );
  const rootRef = useRef<HTMLElement | null>(null);
  useLeaveMotion(rootRef);
  const spreadWrapRef = useRef<HTMLDivElement | null>(null);
  /** 換本子、寫好新的一篇之前留下的舊頁，內容換好就翻過去 */
  const flipFromRef = useRef<SpreadShot | null>(null);
  const [entryDrag, setEntryDrag] = useState<DiaryEntryDragState | null>(null);
  const entryMainRef = useRef<HTMLDivElement | null>(null);
  const entryTrashRef = useRef<HTMLDivElement | null>(null);
  const fontFileRef = useRef<HTMLInputElement | null>(null);
  const fontTurnRef = useRef(0);
  const entryDragRef = useRef<DiaryEntryDragSession | null>(null);
  const entryDragClickSuppressedRef = useRef(false);
  const entryDragClickSuppressTimerRef = useRef<number | null>(null);
  const entryDragScrollLockRef = useRef<DiaryEntryDragScrollLock | null>(null);
  const entryDragTouchMoveBlockerRef = useRef<((event: globalThis.TouchEvent) => void) | null>(null);

  const notify = useCallback((message: string) => {
    onNotice?.(message);
  }, [onNotice]);

  const refreshEntries = useCallback(() => {
    setEntries(loadDiaryEntries());
  }, []);

  useEffect(() => {
    if (!diaryFontAssetId) {
      setDiaryFontDataUrl(null);
      return;
    }
    let cancelled = false;
    void getThemeAssetDataUrl(diaryFontAssetId).then((dataUrl) => {
      if (cancelled) return;
      if (dataUrl) {
        setDiaryFontDataUrl(dataUrl);
        return;
      }
      saveDiaryEntryFontAssetId(null);
      setDiaryFontAssetId(null);
      setDiaryFontDataUrl(null);
      notify("日記字型資源丟失，已恢復預設字型");
    }).catch(() => {
      if (cancelled) return;
      setDiaryFontDataUrl(null);
      notify("日記字型載入失敗，暫時使用預設字型");
    });
    return () => { cancelled = true; };
  }, [diaryFontAssetId, notify]);

  useEffect(() => {
    let node = document.getElementById(DIARY_USER_FONT_STYLE_ID) as HTMLStyleElement | null;
    if (!node) {
      node = document.createElement("style");
      node.id = DIARY_USER_FONT_STYLE_ID;
      document.head.append(node);
    }
    node.textContent = diaryFontDataUrl
      ? `@font-face{font-family:"${DIARY_USER_FONT_FAMILY}";src:url("${diaryFontDataUrl}");font-display:swap;}`
      : "";
  }, [diaryFontDataUrl]);

  const handleDiaryFontUpload = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const turn = fontTurnRef.current += 1;

    try {
      const assetId = await saveThemeAssetFromBlob(file, "font");
      const dataUrl = await getThemeAssetDataUrl(assetId);
      if (!dataUrl) {
        throw new Error("字型資源沒有儲存成功");
      }
      // 等的時候又選了別的、或按了恢復預設：以最後按的為準
      if (turn !== fontTurnRef.current) return;
      saveDiaryEntryFontAssetId(assetId);
      setDiaryFontAssetId(assetId);
      setDiaryFontDataUrl(dataUrl);
      notify(`日記字型已上傳：${file.name}`);
    } catch (error) {
      if (turn !== fontTurnRef.current) return;
      notify("日記字型上傳失敗：" + String(error));
    }
  }, [notify]);

  const handleDiaryFontScaleChange = useCallback((scale: number) => {
    const normalized = Math.min(1.25, Math.max(0.85, scale));
    setDiaryFontScale(normalized);
    saveDiaryEntryFontScale(normalized);
  }, []);

  const handleDiaryFontReset = useCallback(() => {
    fontTurnRef.current += 1;
    saveDiaryEntryFontAssetId(null);
    saveDiaryEntryFontScale(1);
    setDiaryFontAssetId(null);
    setDiaryFontDataUrl(null);
    setDiaryFontScale(1);
    notify("已恢復預設日記字型");
  }, [notify]);

  const diaryEntryStyle = useMemo(() => {
    return {
      ...(diaryFontDataUrl
        ? { "--diary-user-font": `"${DIARY_USER_FONT_FAMILY}",` }
        : {}),
      "--diary-entry-font-scale": String(diaryFontScale),
    } as CSSProperties;
  }, [diaryFontDataUrl, diaryFontScale]);

  const deleteEntry = useCallback((entry: DiaryEntry) => {
    deleteDiaryEntry(entry.id);
    setActiveEntry(current => current?.id === entry.id ? null : current);
    setDeleteCandidateEntry(current => current?.id === entry.id ? null : current);
    refreshEntries();
    notify(`已刪除 ${entry.characterName} 的日記。`);
  }, [notify, refreshEntries]);

  useEffect(() => {
    setCharacters(loadCharacters());
    refreshEntries();
  }, [refreshEntries]);

  const updateTimerSettings = useCallback((patch: DiaryTimerPatch) => {
    // 以存好的那份為準，不蓋掉背景剛記下的上次時間
    const next = applyDiaryTimerPatch(loadDiaryEntryTimerSettings(), patch, loadCharacters().map(character => character.id), Date.now());
    saveDiaryEntryTimerSettings(next);
    setSettings(next);
    window.dispatchEvent(new CustomEvent(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT));
  }, []);

  useEffect(() => {
    const handleEntriesUpdated = () => {
      refreshEntries();
      setSettings(loadDiaryEntryTimerSettings());
    };
    const handleSettingsUpdated = () => setSettings(loadDiaryEntryTimerSettings());
    window.addEventListener(DIARY_ENTRIES_UPDATED_EVENT, handleEntriesUpdated);
    window.addEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    return () => {
      window.removeEventListener(DIARY_ENTRIES_UPDATED_EVENT, handleEntriesUpdated);
      window.removeEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    };
  }, [refreshEntries]);

  const resolveTargets = useCallback((characterIds: string[]): Character[] => {
    const stored = loadCharacters();
    const uniqueIds = Array.from(new Set(characterIds.filter(Boolean)));
    return uniqueIds
      .map(characterId => characters.find(item => item.id === characterId) ?? stored.find(item => item.id === characterId))
      .filter(Boolean) as Character[];
  }, [characters]);

  const generateForCharacters = useCallback(async (characterIds: string[], trigger: DiaryEntryTrigger = "manual") => {
    const targets = resolveTargets(characterIds);
    if (targets.length === 0) {
      notify("找不到角色。");
      return false;
    }

    const targetIds = targets.map(character => character.id);
    setGeneratingCharacterIds(prev => Array.from(new Set([...prev, ...targetIds])));
    try {
      const baseEntries = loadDiaryEntries();
      const results = await Promise.all(targets.map(async character => {
        try {
          const draft = await generateDiaryEntryForCharacter(character.id, baseEntries, trigger);
          if (isCharacterGone(character.id)) return null;
          // 寫好一篇就先存：別人還在寫的時候 App 被關掉也不會少
          let entry: DiaryEntry;
          try {
            entry = createDiaryEntry({
              characterId: character.id,
              characterName: character.name,
              title: draft.title,
              mood: draft.mood,
              weather: draft.weather,
              tags: draft.tags,
              body: draft.body,
              blocks: draft.blocks,
              trigger,
              cut: draft.cut,
            });
          } catch { return { status: "rejected" as const, character, reason: "" }; }
          return { status: "fulfilled" as const, character, entry };
        } catch (error) {
          if (isCharacterGoneError(error)) return null; // 等的時候他被刪了：不寫、不通知
          return { status: "rejected" as const, character, reason: explainRequestFailure(error) };
        }
      }));

      const createdEntries: DiaryEntry[] = [];
      const failedNames: string[] = [];
      let failReason = "";
      for (const result of results) {
        if (!result || isCharacterGone(result.character.id)) continue;
        if (result.status === "rejected") {
          failedNames.push(result.character.name);
          failReason ||= result.reason;
          continue;
        }
        createdEntries.push(result.entry);
      }

      if (createdEntries.length > 0) flipFromRef.current = shootSpread(spreadWrapRef.current);
      refreshEntries();
      // 寫的時候離開又回來的話，畫面上的是另一個手記：也要跟著重讀
      if (createdEntries.length > 0) window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT));
      if (createdEntries.length === 1 && failedNames.length === 0) {
        notify(createdEntries[0].cut ? `${createdEntries[0].characterName}的日記沒寫完，先留著半篇。` : `${createdEntries[0].characterName} 寫了一篇日記。`);
      } else if (createdEntries.length > 0) {
        notify(`已生成 ${createdEntries.length} 篇日記${createdEntries.some(entry => entry.cut) ? `，${createdEntries.filter(entry => entry.cut).map(entry => entry.characterName).join("、")}的沒寫完` : ""}${failedNames.length ? `，${failedNames.length} 個失敗` : ""}。`);
      } else if (failedNames.length || results.some(Boolean)) {
        notify(failedNames.length ? `${failedNames.join("、")}的日記沒寫成：${failReason || "再試一次"}` : "日記生成失敗。");
      }
      return createdEntries.length > 0;
    } finally {
      setGeneratingCharacterIds(prev => prev.filter(id => !targetIds.includes(id)));
    }
  }, [notify, refreshEntries, resolveTargets]);

  const clearEntryDragTimer = useCallback(() => {
    const timer = entryDragRef.current?.timer;
    if (timer !== null && timer !== undefined) {
      window.clearTimeout(timer);
      if (entryDragRef.current) entryDragRef.current.timer = null;
    }
  }, []);

  const suppressEntryClick = useCallback((duration = 700) => {
    if (entryDragClickSuppressTimerRef.current !== null) {
      window.clearTimeout(entryDragClickSuppressTimerRef.current);
    }
    entryDragClickSuppressedRef.current = true;
    entryDragClickSuppressTimerRef.current = window.setTimeout(() => {
      entryDragClickSuppressedRef.current = false;
      entryDragClickSuppressTimerRef.current = null;
    }, duration);
  }, []);

  const lockEntryDragScroll = useCallback(() => {
    if (entryDragScrollLockRef.current || typeof document === "undefined") return;
    const main = entryMainRef.current;
    entryDragScrollLockRef.current = {
      bodyOverflow: document.body.style.overflow,
      bodyTouchAction: document.body.style.touchAction,
      htmlOverscrollBehavior: document.documentElement.style.overscrollBehavior,
      htmlTouchAction: document.documentElement.style.touchAction,
      main,
      mainOverflow: main?.style.overflow ?? "",
      mainTouchAction: main?.style.touchAction ?? "",
      mainScrollTop: main?.scrollTop ?? 0,
    };
    document.body.style.overflow = "hidden";
    document.body.style.touchAction = "none";
    document.documentElement.style.overscrollBehavior = "none";
    document.documentElement.style.touchAction = "none";
    if (!entryDragTouchMoveBlockerRef.current) {
      entryDragTouchMoveBlockerRef.current = (event: globalThis.TouchEvent) => {
        event.preventDefault();
      };
      document.addEventListener("touchmove", entryDragTouchMoveBlockerRef.current, { capture: true, passive: false });
    }
    if (main) {
      main.style.overflow = "hidden";
      main.style.touchAction = "none";
    }
  }, []);

  const unlockEntryDragScroll = useCallback(() => {
    const lock = entryDragScrollLockRef.current;
    if (!lock || typeof document === "undefined") return;
    document.body.style.overflow = lock.bodyOverflow;
    document.body.style.touchAction = lock.bodyTouchAction;
    document.documentElement.style.overscrollBehavior = lock.htmlOverscrollBehavior;
    document.documentElement.style.touchAction = lock.htmlTouchAction;
    if (entryDragTouchMoveBlockerRef.current) {
      document.removeEventListener("touchmove", entryDragTouchMoveBlockerRef.current, { capture: true });
      entryDragTouchMoveBlockerRef.current = null;
    }
    if (lock.main) {
      lock.main.style.overflow = lock.mainOverflow;
      lock.main.style.touchAction = lock.mainTouchAction;
      lock.main.scrollTop = lock.mainScrollTop;
    }
    entryDragScrollLockRef.current = null;
  }, []);

  const isEntryOverTrash = useCallback((clientX: number, clientY: number, width: number, height: number) => {
    const trashRect = entryTrashRef.current?.getBoundingClientRect();
    if (!trashRect) return false;
    const entryRect = {
      left: clientX - width / 2,
      right: clientX + width / 2,
      top: clientY - height / 2,
      bottom: clientY + height / 2,
    };
    return entryRect.left < trashRect.right
      && entryRect.right > trashRect.left
      && entryRect.top < trashRect.bottom
      && entryRect.bottom > trashRect.top;
  }, []);

  const resetEntryDrag = useCallback(() => {
    clearEntryDragTimer();
    const session = entryDragRef.current;
    if (session?.dragging) {
      suppressEntryClick();
    }
    if (session) {
      try {
        session.target.releasePointerCapture(session.pointerId);
      } catch {
        // Pointer capture may already be gone.
      }
    }
    entryDragRef.current = null;
    setEntryDrag(null);
    unlockEntryDragScroll();
  }, [clearEntryDragTimer, suppressEntryClick, unlockEntryDragScroll]);

  const updateEntryDragPosition = useCallback((clientX: number, clientY: number) => {
    const session = entryDragRef.current;
    if (!session?.dragging) return;
    const lock = entryDragScrollLockRef.current;
    if (lock?.main) lock.main.scrollTop = lock.mainScrollTop;
    const isOverTrash = isEntryOverTrash(clientX, clientY, session.width, session.height);
    setEntryDrag({
      entry: session.entry,
      x: clientX,
      y: clientY,
      width: session.width,
      height: session.height,
      isOverTrash,
    });
  }, [isEntryOverTrash]);

  const finishEntryDrag = useCallback((clientX: number, clientY: number) => {
    const session = entryDragRef.current;
    if (!session) return;
    const shouldDelete = session.dragging && isEntryOverTrash(clientX, clientY, session.width, session.height);
    const entry = session.entry;
    resetEntryDrag();
    if (shouldDelete) setDeleteCandidateEntry(entry);
  }, [isEntryOverTrash, resetEntryDrag]);

  useEffect(() => {
    if (!entryDrag) return;
    const handleWindowPointerMove = (event: globalThis.PointerEvent) => {
      const session = entryDragRef.current;
      if (!session?.dragging || session.pointerId !== event.pointerId) return;
      event.preventDefault();
      updateEntryDragPosition(event.clientX, event.clientY);
    };
    const handleWindowPointerUp = (event: globalThis.PointerEvent) => {
      const session = entryDragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      event.preventDefault();
      finishEntryDrag(event.clientX, event.clientY);
    };
    const handleWindowPointerCancel = (event: globalThis.PointerEvent) => {
      const session = entryDragRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      resetEntryDrag();
    };
    window.addEventListener("pointermove", handleWindowPointerMove, { passive: false });
    window.addEventListener("pointerup", handleWindowPointerUp, { passive: false });
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
    };
  }, [entryDrag, finishEntryDrag, resetEntryDrag, updateEntryDragPosition]);

  useEffect(() => {
    return () => {
      resetEntryDrag();
      unlockEntryDragScroll();
      if (entryDragClickSuppressTimerRef.current !== null) {
        window.clearTimeout(entryDragClickSuppressTimerRef.current);
        entryDragClickSuppressTimerRef.current = null;
      }
    };
  }, [resetEntryDrag, unlockEntryDragScroll]);

  const handleEntryPointerDown = useCallback((event: PointerEvent<HTMLButtonElement>, entry: DiaryEntry) => {
    if (!activeCharacterId) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // 正拖著的時候第二根手指碰到：不換人，不然第一根放開時沒人收尾，整頁會捲不動
    if (entryDragRef.current?.dragging) return;
    clearEntryDragTimer();
    const rect = event.currentTarget.getBoundingClientRect();
    const target = event.currentTarget;
    entryDragRef.current = {
      entry,
      pointerId: event.pointerId,
      target,
      startX: event.clientX,
      startY: event.clientY,
      width: rect.width,
      height: rect.height,
      timer: window.setTimeout(() => {
        const session = entryDragRef.current;
        if (!session || session.pointerId !== event.pointerId || session.dragging) return;
        session.dragging = true;
        session.timer = null;
        suppressEntryClick(900);
        lockEntryDragScroll();
        try {
          session.target.setPointerCapture(session.pointerId);
        } catch {
          // Some touch browsers release capture during native gestures.
        }
        setEntryDrag({
          entry: session.entry,
          x: event.clientX,
          y: event.clientY,
          width: session.width,
          height: session.height,
          isOverTrash: isEntryOverTrash(event.clientX, event.clientY, session.width, session.height),
        });
      }, 430),
      dragging: false,
    };
  }, [activeCharacterId, clearEntryDragTimer, isEntryOverTrash, lockEntryDragScroll, suppressEntryClick]);

  const handleEntryPointerMove = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const session = entryDragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    if (!session.dragging) {
      if (Math.hypot(dx, dy) > 8) {
        clearEntryDragTimer();
        entryDragRef.current = null;
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    updateEntryDragPosition(event.clientX, event.clientY);
  }, [clearEntryDragTimer, updateEntryDragPosition]);

  const handleEntryPointerUp = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const session = entryDragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    finishEntryDrag(event.clientX, event.clientY);
  }, [finishEntryDrag]);

  const handleEntryPointerCancel = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const session = entryDragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    resetEntryDrag();
  }, [resetEntryDrag]);

  const handleEntryPointerLeave = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const session = entryDragRef.current;
    if (!session || session.pointerId !== event.pointerId || session.dragging) return;
    clearEntryDragTimer();
    entryDragRef.current = null;
  }, [clearEntryDragTimer]);

  // 查名字、排程用全部的人（characters）；選單和日記本只列看得到的
  const characterView = useCharacterView();
  const shown = useVisibleCharacters("diary", characters);
  const books = useMemo<DiaryBook[]>(() => {
    const map = new Map<string, DiaryEntry[]>();
    const hidden = new Set(hiddenIdsIn("diary"));
    for (const entry of entries) {
      if (hidden.has(entry.characterId)) continue;
      const list = map.get(entry.characterId);
      if (list) list.push(entry);
      else map.set(entry.characterId, [entry]);
    }
    return Array.from(map.entries()).map(([characterId, characterEntries]) => ({
      characterId,
      characterName: characterEntries[0].characterName,
      avatar: characters.find(character => character.id === characterId)?.avatar ?? "",
      entries: characterEntries,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, characters, characterView]);

  const activeBook = useMemo(
    () => (activeCharacterId ? books.find(book => book.characterId === activeCharacterId) ?? null : null),
    [activeCharacterId, books],
  );
  const homeBook = books.find(book => book.characterId === homeBookId) ?? books[0] ?? null;
  const homeEntry = homeBook?.entries[0] ?? null;
  const avatarOf = (entry: DiaryEntry) => characters.find(character => character.id === entry.characterId)?.avatar ?? "";
  /** 換照片之後列表會重讀，打開的那篇跟著拿新的；在別處刪掉的就收起來 */
  const openEntry = activeEntry ? entries.find(item => item.id === activeEntry.id) ?? null : null;
  const photoEntry = photoMenu ? entries.find(entry => entry.id === photoMenu.entryId) : undefined;
  const homeEntryId = homeEntry?.id;
  const flippedEntryRef = useRef(homeEntryId);
  useLayoutEffect(() => {
    const before = flipFromRef.current;
    flipFromRef.current = null;
    if (before && flippedEntryRef.current !== homeEntryId) playFlip(spreadWrapRef.current, before, 110);
    flippedEntryRef.current = homeEntryId;
  }, [entries, homeEntryId]);
  const activeBookBusy = Boolean(activeBook && generatingCharacterIds.includes(activeBook.characterId));

  const timerLabel = settings.enabled ? `每 ${settings.intervalHours} 小時` : "定時未開啟";

  return (
    <section ref={rootRef} className={`diary-app diary-entry-app ${entryDrag ? "is-entry-dragging" : ""}`} data-view={activeBook ? "list" : "home"} style={diaryEntryStyle}>
      <ArtBackdrop src={DIARY_SKY} darkSrc={DIARY_SKY_DARK} tone="#a3bbe4" />
      {generatingCharacterIds.length > 0 && (
        <div className="diary-generating-toast" role="status">
          <span className="diary-generating-toast-spinner" aria-hidden="true" />
          正在生成日記{generatingCharacterIds.length > 1 ? `（${generatingCharacterIds.length} 篇）` : ""}…
        </div>
      )}
      <input
        ref={fontFileRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2,font/*,application/font-woff,application/font-woff2"
        className="hidden"
        onChange={handleDiaryFontUpload}
      />
      <PageShell
        title={activeBook ? `${activeBook.characterName}的日記` : "手記"}
        onBack={() => (activeBook ? setActiveCharacterId(null) : onBack())}
        bodyRef={entryMainRef}
        rightAction={
          <span className="diary-head-actions">
            <button type="button" onClick={() => setFontPanelOpen(true)} aria-label="日記字型設定" title="日記字型設定">
              <span className="diary-font-upload-mark" aria-hidden="true">Aa</span>
            </button>
            <button type="button" onClick={() => setTimerSettingsOpen(true)} aria-label="日記設定">
              <DotsThree size={25} weight="bold" />
            </button>
          </span>
        }
        footer={activeBook ? (
          <div className="diary-list-foot">
            <button
              type="button"
              className="diary-write-btn"
              disabled={activeBookBusy}
              aria-busy={activeBookBusy}
              onClick={() => generateForCharacters([activeBook.characterId])}
            >
              <WandSparkles size={16} strokeWidth={1.1} />
              {activeBookBusy ? <DiaryWritingStatus /> : <span>讓TA寫</span>}
            </button>
          </div>
        ) : null}
      >
        {activeBook ? (
          <>
            <p className="diary-list-caption">共 {activeBook.entries.length} 篇手寫日常</p>
            <div className="diary-entry-list">
              {activeBook.entries.slice(0, listed).map(entry => (
                <DiaryEntryCard
                  key={entry.id}
                  entry={entry}
                  isDragSource={entryDrag?.entry.id === entry.id}
                  onPointerDown={(event) => handleEntryPointerDown(event, entry)}
                  onPointerMove={handleEntryPointerMove}
                  onPointerUp={handleEntryPointerUp}
                  onPointerCancel={handleEntryPointerCancel}
                  onPointerLeave={handleEntryPointerLeave}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (entryDragClickSuppressedRef.current) {
                      event.preventDefault();
                      return;
                    }
                    setActiveEntry(entry);
                  }}
                />
              ))}
              {activeBook.entries.length > listed && <MoreEntries key={listed} onReach={() => setListed(count => count + DIARY_PAGE)} />}
            </div>
          </>
        ) : (
          <div className="diary-home-stage">
            <div className="diary-home-sky" aria-hidden="true" />
            <div ref={spreadWrapRef} className="diary-spread-wrap">
            {homeEntry ? (
              <DiarySpread key={homeEntry.id} entry={homeEntry} avatar={avatarOf(homeEntry)} onPhoto={anchor => setPhotoMenu({ entryId: homeEntry.id, anchor })} fontKey={`${diaryFontDataUrl ? 1 : 0}/${diaryFontScale}`} onOpen={() => setActiveEntry(homeEntry)} />
            ) : (
              <div className="diary-spread">
                <div className="diary-spread-head"><time>{formatEntryTime(new Date().toISOString())}</time></div>
                <div className="diary-spread-blank">
                  <h2>還沒有日記</h2>
                  <p>{shown.length ? "讓角色先寫一篇，會從這一頁開始。" : <NoOneHere hidden={characters.length > 0}>還沒有角色，先到「角色」建一個。</NoOneHere>}</p>
                </div>
              </div>
            )}
            </div>
            <div className="diary-home-rows">
              {homeBook ? (
                <div className="diary-home-row">
                  <button type="button" className="diary-home-link" onClick={() => setShelfOpen(true)} aria-haspopup="dialog">
                    <BookBookmark size={20} weight="light" aria-hidden="true" />
                    <span>{homeBook.characterName}的日記本</span>
                    <ChevronDown size={15} strokeWidth={1.2} aria-hidden="true" />
                  </button>
                  <button type="button" className="diary-home-link diary-home-open" onClick={() => setActiveCharacterId(homeBook.characterId)}>
                    <span>翻開日記</span>
                    <ChevronDown size={15} strokeWidth={1.2} aria-hidden="true" />
                  </button>
                </div>
              ) : null}
              <div className="diary-home-row">
                <button type="button" className="diary-home-link" onClick={onOpenMine}>
                  <PencilLine size={19} strokeWidth={1.1} aria-hidden="true" />
                  <span>我的手記</span>
                  <ChevronRight size={15} strokeWidth={1.2} aria-hidden="true" />
                </button>
              </div>
              {onOpenNotes ? (
                <div className="diary-home-row">
                  <button type="button" className="diary-home-link" onClick={onOpenNotes}>
                    <StickyNote size={19} strokeWidth={1.1} aria-hidden="true" />
                    <span>便籤牆</span>
                    <ChevronRight size={15} strokeWidth={1.2} aria-hidden="true" />
                  </button>
                </div>
              ) : null}
              <div className="diary-home-row">
                <button type="button" className="diary-home-link diary-home-timer" onClick={() => setTimerSettingsOpen(true)}>
                  <Clock3 size={15.5} strokeWidth={1.2} aria-hidden="true" />
                  <span>{timerLabel}</span>
                </button>
                <button type="button" className="diary-write-btn" onClick={() => setWritePanelOpen(true)}>
                  <WandSparkles size={16} strokeWidth={1.1} />
                  <span>讓TA寫</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </PageShell>

      {shelfOpen ? (
        <DiaryShelfSheet
          books={orderByCharacter(books, book => book.characterId)}
          total={books.reduce((sum, book) => sum + book.entries.length, 0)}
          currentId={homeBook?.characterId ?? null}
          busyIds={generatingCharacterIds}
          onPick={(characterId) => { flipFromRef.current = shootSpread(spreadWrapRef.current); setHomeBookId(characterId); setShelfOpen(false); }}
          onClose={() => setShelfOpen(false)}
        />
      ) : null}

      {timerSettingsOpen ? (
        <DiaryEntryTimerSettingsPanel
          characters={characters}
          settings={settings}
          generatingCharacterIds={generatingCharacterIds}
          onChange={updateTimerSettings}
          onClose={() => setTimerSettingsOpen(false)}
        />
      ) : null}

      {writePanelOpen ? (
        <DiaryEntryWritePanel
          characters={shown}
          allHidden={shown.length === 0 && characters.length > 0}
          generatingCharacterIds={generatingCharacterIds}
          onGenerateMany={generateForCharacters}
          onClose={() => setWritePanelOpen(false)}
        />
      ) : null}

      {fontPanelOpen ? (
        <DiaryEntryFontPanel
          hasCustomFont={Boolean(diaryFontDataUrl)}
          scale={diaryFontScale}
          onUpload={() => fontFileRef.current?.click()}
          onScaleChange={handleDiaryFontScaleChange}
          onReset={handleDiaryFontReset}
          onClose={() => setFontPanelOpen(false)}
        />
      ) : null}

      {openEntry ? (
        <DiaryEntryDetail
          entry={openEntry}
          avatar={avatarOf(openEntry)}
          onPhoto={anchor => setPhotoMenu({ entryId: openEntry.id, anchor })}
          onDelete={() => setDeleteCandidateEntry(openEntry)}
          onRetry={generatingCharacterIds.includes(openEntry.characterId) ? undefined : () => { setActiveEntry(null); void generateForCharacters([openEntry.characterId]); }}
          onClose={() => setActiveEntry(null)}
        />
      ) : null}

      {photoMenu && photoEntry ? (
        <DiaryPhotoMenu entry={photoEntry} anchor={photoMenu.anchor} onClose={() => setPhotoMenu(null)} onNotice={notify} />
      ) : null}

      {deleteCandidateEntry ? (
        <ConfirmDialog
          title="刪除日記"
          message="這篇日記會被刪除，對應的短期記憶事件也會消失。"
          icon={Trash2}
          confirmLabel="刪除"
          variant="danger"
          dialogClassName="diary-mist-dialog"
          onConfirm={() => deleteEntry(deleteCandidateEntry)}
          onCancel={() => setDeleteCandidateEntry(null)}
        />
      ) : null}

      <div
        ref={entryTrashRef}
        className={`diary-entry-trash-bin ${entryDrag ? "is-visible" : ""} ${entryDrag?.isOverTrash ? "is-over" : ""}`}
        aria-hidden={!entryDrag}
      >
        <Trash2 size={26} strokeWidth={1.3} />
      </div>

      {entryDrag ? (
        <div
          className="diary-entry-card diary-entry-drag-ghost"
          data-hand=""
          style={{
            ...authorHandStyle(entryDrag.entry.characterId),
            left: entryDrag.x,
            top: entryDrag.y,
            width: entryDrag.width,
            minHeight: entryDrag.height,
          }}
        >
          <DiaryEntryCardContent entry={entryDrag.entry} />
        </div>
      ) : null}
    </section>
  );
}

const DIARY_SKY = "/art/chat/sky-diary.webp";
const DIARY_SKY_DARK = "/art/diary/sky-dark.webp";

/** 頭像；沒有就用名字第一個字 */
function DiaryFace({ avatar, name }: { avatar?: string | null; name: string }) {
  return avatar ? <img src={avatar} alt="" /> : <b aria-hidden="true">{Array.from(name.trim())[0] ?? "記"}</b>;
}

/** 首頁攤開的本子：內文分欄排成左右頁，長的往左滑翻頁，點一下讀整篇 */
function DiarySpread({ entry, avatar, fontKey, onOpen, onPhoto }: {
  entry: DiaryEntry;
  avatar: string;
  fontKey: string;
  onOpen: () => void;
  onPhoto: (anchor: DOMRect) => void;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(0);

  useEffect(() => {
    const view = viewRef.current;
    const flow = flowRef.current;
    if (!view || !flow) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(flow).columnGap) || 0;
      // 寬度有小數，留一點誤差才不會多算一頁空白
      setPages(Math.max(1, Math.ceil((flow.scrollWidth + gap) / (view.clientWidth + gap) - 0.05)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    // 字型晚到會改變字寬
    document.fonts?.addEventListener("loadingdone", measure);
    return () => { observer.disconnect(); document.fonts?.removeEventListener("loadingdone", measure); };
  }, [entry, fontKey]);

  const step = () => {
    const view = viewRef.current;
    if (!view || !flowRef.current) return view?.clientWidth ?? 1;
    return view.clientWidth + (parseFloat(getComputedStyle(flowRef.current).columnGap) || 0);
  };
  const turn = () => {
    const view = viewRef.current;
    const wrap = view?.closest<HTMLElement>(".diary-spread-wrap") ?? null;
    const before = shootSpread(wrap);
    const next = (page + 1) % pages;
    view?.scrollTo({ left: next * step(), behavior: "auto" });
    // 照片夾在第一張右頁上，翻過去就跟著那一頁走
    wrap?.querySelector(":scope > .diary-spread")?.toggleAttribute("data-turned", next > 0);
    setPage(next);
    playFlip(wrap, before);
  };

  const blocks = readableDiaryBlocks(entry);
  const sign = <span className="diary-sign"><span><AuthorSignature characterId={entry.characterId} name={entry.characterName} height={26} /></span></span>;

  return (
    <div className="diary-spread" data-hand="" data-turned={page > 0 ? "" : undefined} style={authorHandStyle(entry.characterId)}>
      <div className="diary-spread-head">
        <time dateTime={entry.createdAt}>{formatEntryTime(entry.createdAt)}</time>
      </div>
      <div
        ref={viewRef}
        className="diary-spread-view"
        role="button"
        tabIndex={0}
        aria-label={`讀整篇：${entry.title}`}
        onClick={onOpen}
        onKeyDown={event => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onOpen();
        }}
        onScroll={event => setPage(Math.min(pages - 1, Math.round(event.currentTarget.scrollLeft / step())))}
      >
        <div ref={flowRef} className="diary-spread-flow diary-lined">
          {/* 佔滿左頁高度的空位，讓下一個空位剛好落在右頁最上面：字從照片下面開始寫 */}
          <i className="diary-photo-skip" aria-hidden="true" />
          <i className="diary-photo-room" aria-hidden="true" />
          <h2>{entry.title}</h2>
          {blocks.map((block, index) => {
            const key = `${block.type}-${index}`;
            if (index < blocks.length - 1) return <DiaryBlockView key={key} block={block} />;
            // 署名跟著最後一行走，不會自己掉到空白的下一頁
            if (block.type !== "quote" && block.type !== "image") return <DiaryBlockView key={key} block={block} tail={sign} />;
            return <div key={key} className="diary-spread-last"><DiaryBlockView block={block} />{sign}</div>;
          })}
        </div>
        {Array.from({ length: pages }, (_, index) => <i key={index} style={{ "--at": index } as CSSProperties} aria-hidden="true" />)}
      </div>
      {pages > 1 ? (
        <button type="button" className="diary-spread-turn" onClick={turn} aria-label={`第 ${page + 1} 頁，共 ${pages} 頁，翻頁`}>
          {page + 1}／{pages}<ChevronRight size={12} strokeWidth={1.2} aria-hidden="true" />
        </button>
      ) : null}
      <DiaryPhoto entry={entry} avatar={avatar} onOpen={onPhoto} />
    </div>
  );
}

function DiaryShelfSheet({ books, total, currentId, busyIds, onPick, onClose }: {
  books: DiaryBook[];
  total: number;
  currentId: string | null;
  busyIds: string[];
  onPick: (characterId: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="nw-modal-backdrop diary-sheet-backdrop" role="dialog" aria-modal="true" aria-label="日記本" onClick={onClose}>
      <section className="diary-sheet" onClick={event => event.stopPropagation()}>
        <header>
          <div>
            <h2>{books.length} 本日記 · {total} 篇</h2>
            <p>每個角色一本</p>
          </div>
          <button type="button" className="diary-icon-btn" onClick={onClose} aria-label="關閉">
            <X size={18} strokeWidth={1.3} />
          </button>
        </header>
        <div className="diary-shelf">
          {books.map(book => (
            <button
              key={book.characterId}
              type="button"
              className="diary-shelf-book"
              aria-current={book.characterId === currentId ? "true" : undefined}
              onClick={() => onPick(book.characterId)}
            >
              <span className="diary-shelf-cover"><DiaryFace avatar={book.avatar} name={book.characterName} /></span>
              <span className="diary-shelf-text">
                <strong>{book.characterName}的日記本</strong>
                <span>
                  {busyIds.includes(book.characterId)
                    ? <DiaryWritingStatus />
                    : <>{book.entries.length} 篇 · <time>{formatEntryTime(book.entries[0].createdAt)}</time></>}
                </span>
              </span>
              {book.characterId === currentId ? <Check size={18} strokeWidth={1.5} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function DiaryEntryCardContent({ entry }: { entry: DiaryEntry }) {
  const preview = readableDiaryBlocks(entry).map(blockPlainText).filter(Boolean).join(" ");
  const markers = getEntryMarkers(entry);
  return (
    <>
      <time dateTime={entry.createdAt}>{formatEntryTime(entry.createdAt)}</time>
      <strong>{entry.title}</strong>
      <span className="diary-entry-card-text">{previewText(preview || entry.body, 130)}</span>
      {markers.length > 0 ? <span className="diary-entry-markers">{markers.join(" · ")}</span> : null}
    </>
  );
}

function DiaryEntryCard({
  entry,
  isDragSource,
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
}: {
  entry: DiaryEntry;
  isDragSource: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerLeave: (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className={`diary-entry-card ${isDragSource ? "is-drag-source" : ""}`}
      data-hand=""
      style={authorHandStyle(entry.characterId)}
      draggable={false}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={onPointerLeave}
      onContextMenu={event => event.preventDefault()}
      onClick={onClick}
    >
      <DiaryEntryCardContent entry={entry} />
    </button>
  );
}

function DiaryEntryFontPanel({
  hasCustomFont,
  scale,
  onUpload,
  onScaleChange,
  onReset,
  onClose,
}: {
  hasCustomFont: boolean;
  scale: number;
  onUpload: () => void;
  onScaleChange: (scale: number) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  return (
    <div className="nw-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <section className="diary-font-panel" onClick={event => event.stopPropagation()}>
        <header>
          <div>
            <h2>日記字型</h2>
            <p>{hasCustomFont ? "已使用自訂字型" : "目前使用預設手寫字型"}</p>
          </div>
          <button type="button" className="diary-icon-btn" onClick={onClose} aria-label="關閉">
            <X size={18} strokeWidth={1.3} />
          </button>
        </header>

        <button type="button" className="diary-font-upload-action" onClick={onUpload}>
          <span className="diary-font-upload-mark" aria-hidden="true">Aa</span>
          <span>上傳字型</span>
        </button>

        <label className="diary-font-size-control">
          <span>
            <strong>字號</strong>
            <em>{Math.round(scale * 100)}%</em>
          </span>
          <input
            type="range"
            min="0.85"
            max="1.25"
            step="any"
            value={scale}
            onChange={event => onScaleChange(Number(event.target.value))}
          />
        </label>

        <button type="button" className="diary-font-reset-btn" onClick={onReset}>
          恢復預設
        </button>
      </section>
    </div>
  );
}

/** 找記憶時另外會用到的 API；沒設就沒有 */
export function describeRecallApis(): string {
  const names = [
    loadMemoryConfig().vectorRecallEnabled && resolveAuxiliaryApiConfig("embeddingApiConfigId") ? "向量" : "",
    isRerankReady(resolveRerankApiConfig()) ? "重排序" : "",
  ].filter(Boolean);
  return names.length ? `每篇找記憶時，另外會用到${names.join("、")} API，各約 1 次。` : "";
}

function DiaryEntryTimerSettingsPanel({ characters, settings, generatingCharacterIds, onChange, onClose }: {
  characters: Character[];
  settings: DiaryEntryTimerSettings;
  generatingCharacterIds: string[];
  onChange: (patch: DiaryTimerPatch) => void;
  onClose: () => void;
}) {
  const busy = generatingCharacterIds.length > 0;
  const allIds = characters.map(character => character.id);
  const selectedIds = settings.enabled || settings.characterIds.length ? resolveDiaryTimerIds(settings, allIds) : [];
  const [hoursDraft, setHoursDraft] = useState(String(settings.intervalHours));
  const hours = Math.max(1, Math.min(720, Number(hoursDraft) || settings.intervalHours));
  const [hint, setHint] = useState("");
  const [pending, setPending] = useState<DiaryTimerPatch | null>(null);

  const request = (patch: DiaryTimerPatch) => {
    setHint("");
    // 照真正存著的那份比：別處可能剛改過
    if (addsDiaryTimerCalls(loadDiaryEntryTimerSettings(), patch, allIds)) setPending(patch);
    else onChange(patch);
  };

  // 不會增加呼叫的間隔直接存；開著時縮短間隔要按「套用」再確認
  const settleHours = () => {
    const saved = loadDiaryEntryTimerSettings();
    if ((settings.enabled || saved.enabled) && hours < Math.max(settings.intervalHours, saved.intervalHours)) return;
    if (hours !== settings.intervalHours) onChange({ intervalHours: hours });
    setHoursDraft(String(hours));
  };

  const toggleTimer = (enabled: boolean) => {
    if (enabled && selectedIds.length === 0) {
      setHint("先在下面選要寫日記的角色。");
      return;
    }
    request(enabled ? { enabled, intervalHours: hours, characterIds: selectedIds } : { enabled });
  };

  const toggleTimerCharacter = (characterId: string) => {
    const characterIds = selectedIds.includes(characterId)
      ? selectedIds.filter(id => id !== characterId)
      : [...selectedIds, characterId];
    if (settings.enabled && characterIds.length === 0) {
      onChange({ enabled: false, characterIds });
      setHint("沒有選角色，已關閉定時。");
      return;
    }
    request({ characterIds });
  };

  const close = () => { settleHours(); onClose(); };
  const pendingHours = pending?.intervalHours ?? settings.intervalHours;
  const pendingCount = (pending?.characterIds ?? selectedIds).length;

  return (
    <>
      <div className="nw-modal-backdrop" role="dialog" aria-modal="true" onClick={close}>
        <section className="diary-entry-settings" onClick={event => event.stopPropagation()}>
          <header>
            <div>
              <h2>定時寫日記</h2>
              <p>每位角色寫一篇會呼叫一次模型。</p>
            </div>
            <button type="button" className="diary-icon-btn" onClick={close} aria-label="關閉">
              <X size={18} strokeWidth={1.3} />
            </button>
          </header>

          <div className="diary-entry-setting-grid">
            <label className="diary-entry-toggle-row">
              <span>
                <Clock3 size={17} />
                定時寫日記
              </span>
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={event => toggleTimer(event.target.checked)}
              />
            </label>
            <label className="diary-entry-number-field">
              <span>間隔小時（1～720）</span>
              <input
                className="num-field"
                type="number"
                min={1}
                max={720}
                value={hoursDraft}
                onChange={event => setHoursDraft(event.target.value)}
                onBlur={settleHours}
              />
            </label>
          </div>
          <p role="status">
            {hint || (selectedIds.length ? `${describeDiaryTimerCalls(hours, selectedIds.length)}${settings.enabled ? "" : "，還沒開啟"}` : "還沒選角色，不會呼叫模型。")}
          </p>
          {settings.enabled && hours !== settings.intervalHours ? (
            <button type="button" className="diary-entry-confirm-btn" onClick={() => request({ intervalHours: hours })}>
              套用每 {hours} 小時（目前每 {settings.intervalHours} 小時）
            </button>
          ) : null}

          <section className="diary-entry-character-section">
            <div className="diary-entry-section-title">
              <strong>定時角色</strong>
              <span>{selectedIds.length ? `已選 ${selectedIds.length} 位` : "還沒選"}</span>
            </div>
            {/* 定時是自動的設定：在手記隱藏的人也列，才看得到、關得掉 */}
            <CharacterAvatarGrid
              characters={orderCharacters(characters)}
              selectedIds={selectedIds}
              busyIds={generatingCharacterIds}
              disabled={busy}
              onToggle={toggleTimerCharacter}
            />
          </section>
        </section>
      </div>
      {pending ? (
        <ConfirmDialog
          title={settings.enabled ? "變更定時日記？" : "開啟定時日記？"}
          message={`${describeDiaryTimerCalls(pendingHours, pendingCount)}。${describeRecallApis()}${settings.enabled ? "現在不會馬上寫，時間到了才寫。" : `現在不會馬上寫，第一篇在 ${pendingHours} 小時後。`}寫失敗不會自動重試。`}
          icon={Clock3}
          confirmLabel={settings.enabled ? "確認變更" : "確認開啟"}
          onConfirm={() => { onChange(pending); setHoursDraft(String(pendingHours)); setPending(null); }}
          onCancel={() => { setHoursDraft(String(settings.intervalHours)); setPending(null); }}
        />
      ) : null}
    </>
  );
}

function DiaryEntryWritePanel({ characters, allHidden, generatingCharacterIds, onGenerateMany, onClose }: {
  characters: Character[];
  allHidden: boolean;
  generatingCharacterIds: string[];
  onGenerateMany: (characterIds: string[], trigger?: DiaryEntryTrigger) => Promise<boolean>;
  onClose: () => void;
}) {
  const [picked, setSelectedImmediateIds] = useState<string[]>([]);
  // 選了之後被隱藏、刪掉的不算，看不到的不會被叫去寫
  const selectedImmediateIds = picked.filter(id => characters.some(character => character.id === id));
  const [confirming, setConfirming] = useState(false);
  const busy = confirming || generatingCharacterIds.length > 0;
  const [, refreshStyle] = useState(0);
  // 選了好幾位、大家不一樣就都不亮，按了才一起改
  const styles = new Set(selectedImmediateIds.map(id => savedAppStyle("diary", id).id));
  const commonStyle = styles.size === 1 ? [...styles][0] : undefined;

  const toggleImmediateCharacter = (characterId: string) => {
    setSelectedImmediateIds(prev => prev.includes(characterId)
      ? prev.filter(id => id !== characterId)
      : [...prev, characterId]);
  };

  const handleConfirm = async () => {
    if (busy || selectedImmediateIds.length === 0) return;
    setConfirming(true);
    try {
      // 有寫成就收起來，露出剛寫好的日記；全部失敗才留著給她再按
      if (await onGenerateMany(selectedImmediateIds, "manual")) onClose();
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div className="nw-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <section className="diary-entry-settings diary-entry-write-panel" onClick={event => event.stopPropagation()}>
        <header>
          <div>
            <h2>讓TA寫一篇</h2>
            {characters.length ? <p>選擇角色後確認，會並行生成日記。</p> : null}
          </div>
          <button type="button" className="diary-icon-btn" onClick={onClose} aria-label="關閉">
            <X size={18} strokeWidth={1.3} />
          </button>
        </header>

        <CharacterAvatarGrid
          characters={characters}
          allHidden={allHidden}
          selectedIds={selectedImmediateIds}
          busyIds={generatingCharacterIds}
          disabled={busy}
          onToggle={toggleImmediateCharacter}
        />
        {characters.length === 0 && !allHidden ? (
          <button type="button" className="diary-entry-confirm-btn" onClick={() => { backToWrite = true; goAndComeBack("characters"); }}>前往角色</button>
        ) : null}
        {selectedImmediateIds.length > 0 ? (
          <div className="diary-entry-style">
            <span>寫法</span>
            <StyleChoice app="diary" className="diary-entry-style-seg" value={commonStyle} onChange={id => { saveAppStyle("diary", selectedImmediateIds, id); refreshStyle(n => n + 1); }} />
          </div>
        ) : null}
        {selectedImmediateIds.length > 0 ? (
          <button
            type="button"
            className={`diary-entry-confirm-btn ${confirming ? "is-loading" : ""}`}
            disabled={busy}
            onClick={handleConfirm}
            aria-busy={confirming}
          >
            <span className="note-wall-primary-content">
              {confirming ? <span className="note-wall-primary-spinner" aria-hidden="true" /> : null}
              <span>{confirming ? <DiaryWritingStatus /> : `確認讓 ${selectedImmediateIds.length} 個角色寫日記`}</span>
            </span>
          </button>
        ) : null}
      </section>
    </div>
  );
}

function CharacterAvatarGrid({ characters, allHidden = false, selectedIds, busyIds, disabled, onToggle }: {
  characters: Character[];
  allHidden?: boolean;
  selectedIds: string[];
  busyIds: string[];
  disabled: boolean;
  onToggle: (characterId: string) => void;
}) {
  if (characters.length === 0) return <p className="diary-entry-empty-line"><NoOneHere hidden={allHidden}>還沒有角色，先到「角色」建一個</NoOneHere></p>;

  return (
    <div className="diary-entry-character-grid">
      {characters.map(character => {
        const selected = selectedIds.includes(character.id);
        const busy = busyIds.includes(character.id);
        return (
          <button
            key={character.id}
            type="button"
            className={selected ? "is-selected" : ""}
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => onToggle(character.id)}
          >
            <span>
              <DiaryFace avatar={character.avatar} name={character.name} />
            </span>
            <strong>{character.name}</strong>
            {busy ? <em><DiaryWritingStatus /></em> : null}
          </button>
        );
      })}
    </div>
  );
}

/** 讀到最後，署名才寫上去 */
function LeafSignature({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [state, setState] = useState<"waiting" | "writing" | "done">(() => (motionOff() || typeof IntersectionObserver === "undefined" ? "done" : "waiting"));
  useEffect(() => {
    const node = ref.current;
    if (!node || state !== "waiting") return;
    const observer = new IntersectionObserver(items => {
      if (items.some(item => item.isIntersecting)) setState("writing");
    }, { threshold: 0.4 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [state]);
  return <p ref={ref} className="diary-leaf-sign" data-sign={state}><span>{children}</span></p>;
}

function DiaryEntryDetail({ entry, avatar, onPhoto, onDelete, onRetry, onClose }: {
  entry: DiaryEntry;
  avatar: string;
  onPhoto: (anchor: DOMRect) => void;
  onDelete: () => void;
  onRetry?: () => void;
  onClose: () => void;
}) {
  const [scrolled, setScrolled] = useState(false);
  const markers = getEntryMarkers(entry);
  return (
    <div className="diary-reader" role="dialog" aria-modal="true" aria-label={entry.title}>
      <ArtBackdrop src={DIARY_SKY} darkSrc={DIARY_SKY_DARK} tone="#a3bbe4" />
      <PageShell
        title={`${entry.characterName}的日記`}
        onBack={onClose}
        rightAction={
          <button type="button" className="diary-icon-btn" aria-label="刪除這篇日記" onClick={onDelete}>
            <Trash2 size={21} strokeWidth={1.3} />
          </button>
        }
      >
        <article className="diary-leaf" data-hand="" style={authorHandStyle(entry.characterId)}>
          <div className="diary-leaf-scroll" onScroll={event => setScrolled(event.currentTarget.scrollTop > 1)}>
            <div className="diary-leaf-text diary-lined">
              <DiaryPhoto entry={entry} avatar={avatar} onOpen={onPhoto} />
              <p className="diary-leaf-date"><time dateTime={entry.createdAt}>{formatEntryTime(entry.createdAt)}</time></p>
              <h2>{entry.title}</h2>
              {markers.length > 0 ? <p className="diary-entry-markers">{markers.join(" · ")}</p> : null}
              <div className="diary-leaf-blocks">
                {readableDiaryBlocks(entry).map((block, index) => (
                  <DiaryBlockView key={`${block.type}-${index}`} block={block} />
                ))}
              </div>
              {entry.cut ? (
                <p className="diary-entry-markers">
                  寫到這裡就停了。
                  <button type="button" className="diary-entry-retry" onClick={onRetry} disabled={!onRetry}>{onRetry ? "再寫一篇" : "正在寫"}</button>
                </p>
              ) : null}
              <LeafSignature><AuthorSignature characterId={entry.characterId} name={entry.characterName} height={31} /></LeafSignature>
            </div>
          </div>
          {/* 迴紋針超出紙邊的那一小截，捲動時跟著照片離開 */}
          <i className="diary-leaf-clip" data-away={scrolled ? "" : undefined} aria-hidden="true" />
        </article>
      </PageShell>
    </div>
  );
}

/** tail 接在最後一行後面（首頁本子的署名） */
function DiaryBlockView({ block, tail }: { block: DiaryEntryBlock; tail?: ReactNode }) {
  if (block.type === "quote") {
    return <blockquote className="diary-entry-quote">{block.text}</blockquote>;
  }
  if (block.type === "correction") {
    return (
      <p className="diary-entry-correction">
        {block.text !== block.replacement ? <del>{block.text}</del> : null}
        {block.replacement ? <ins>{block.replacement}</ins> : null}{tail}
      </p>
    );
  }
  if (block.type === "todo") {
    return (
      <section className="diary-entry-todo">
        {block.title ? <h3>{block.title}</h3> : null}
        <ul>
          {block.items.map((item, index) => (
            <li key={`${item.text}-${index}`} data-done={item.done ? "true" : "false"}>
              <span />
              <p>{item.text}{index === block.items.length - 1 ? tail : null}</p>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  if (block.type === "image") {
    return (
      <figure className="diary-entry-image-block">
        <div>{block.description}</div>
        {block.caption ? <figcaption>{block.caption}</figcaption> : null}
      </figure>
    );
  }
  return <p className="diary-entry-paragraph">{block.text}{tail}</p>;
}
