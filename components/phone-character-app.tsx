"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Character } from "@/lib/character-types";
import {
  createCharacter,
  exportCharacterAsJson,
  exportCharacterAsPng,
  loadCharacters,
  parseCharacterFromJson,
  parseCharacterFromPng,
  readCharacterJsonFromPng,
  saveCharacters,
  loadBackgroundItems,
  saveBackgroundItems,
  type CharacterImportData,

  CHAR_BLOCKED_FIELDS,
} from "@/lib/character-storage";
import { collectCharacterWorldBooks, readCardWorldBooks, restoreCharacterWorldBooks, type CardWorldBook } from "@/lib/character-worldbook-transfer";
import { createWorldBook } from "@/lib/settings-storage";
import { generateBriefPersonaText, isBriefPersonaStale } from "@/lib/brief-persona";
import { generateSupportingCharacters, materializeSupportingCharacter, type GeneratedSupportingCharacter } from "@/lib/npc-generator";
import {
  addCharacterWorldRelation,
  createCharacterWorldGroup,
  deleteCharacterWorldGroup,
  deleteCharacterWorldRelation,
  getCharacterWorldGroupId,
  loadCharacterWorldGroups,
  moveCharacterToWorld,
  renameCharacterWorldGroup,
  updateCharacterWorldDescription,
  CHARACTER_WORLDS_UPDATED_EVENT,
  DEFAULT_CHARACTER_WORLD_ID,
  type CharacterWorldGroup,
} from "@/lib/character-world-storage";
import { WorldTabStrip, WorldCaseSheet, NewWorldSheet } from "@/components/character/world-tabs";
import { RelationLinkDialog, RelationPairSheet } from "@/components/character/relation-dialogs";
import { loadMomentsConfig, saveMomentsConfig } from "@/lib/moments-storage";
import type { CanvasBgItem } from "@/lib/character-types";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog } from "@/components/ui/modal";
import { useBatchImportUi } from "@/components/ui/batch-import-dialogs";
import {
  createConflictResolver,
  normalizeImportName,
  uniqueCopyName,
  yieldToUi,
  type BatchResultRow,
} from "@/lib/batch-import";
import { AlertCircle, History, UsersRound, Link2, ChevronRight, Images, FileJson, Trash2 } from "lucide-react";
import {
  backupCharacterVersion,
  deleteCharacterVersion,
  getCharacterCurrentVersion,
  getCharacterNextVersion,
  loadCharacterVersions,
  overwriteCharacterVersion,
  switchCharacterVersion,
  type CharacterVersion,
} from "@/lib/character-version-storage";
import { mascotNavigate, notifyMascotPageContext } from "@/lib/mascot-events";
import { setCharacterDeepLink } from "@/lib/character-deeplink";
import { kvGet, kvSet } from "@/lib/kv-db";
import { normalizeTimeZone } from "@/lib/character-time";
import { cleanupDeletedCharacter } from "@/lib/character-delete";
import { openingBoardView, viewForNewPhoto } from "@/lib/character-board-view";
import { DeleteMemoriesOption } from "@/components/character/delete-memories-option";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { addChatContact, createOrGetSession, loadChatContacts } from "@/lib/chat-storage";
import { ErrorText } from "@/components/ui/error-text";

type ViewType = "list" | "detail";

// 畫布連線：與世界觀關係同步——同一對角色間的多條關係合併為一條線，標籤並列顯示
type CanvasRelationLine = { key: string; aId: string; bId: string; labels: string[] };

// 每個世界一張畫布：平移縮放記憶按世界分 key（預設世界沿用舊 key，存量零遷移）
const PAN_STORAGE_BASE_KEY = 'ai_phone_canvas_pan_v2';
const WORLD_TAB_KEY = 'ai_phone_character_app_world_v1';
const CHARACTER_AVATAR_MAX_BYTES = 600 * 1024;
const CHARACTER_AVATAR_COMPRESSION_FALLBACKS = [
  { maxSize: 1280, quality: 0.8 },
  { maxSize: 1024, quality: 0.8 },
  { maxSize: 1024, quality: 0.72 },
  { maxSize: 768, quality: 0.72 },
  { maxSize: 640, quality: 0.68 },
  { maxSize: 512, quality: 0.64 },
  { maxSize: 400, quality: 0.6 },
  { maxSize: 320, quality: 0.56 },
] as const;

const POLAROID_RATIOS = [
  { label: "1:1", className: "ratio-square" },
  { label: "3:4", className: "ratio-portrait" },
  { label: "4:3", className: "ratio-landscape" },
  { label: "16:9", className: "ratio-16-9" },
  { label: "9:16", className: "ratio-9-16" },
] as const;

const POLAROID_SIZE_WIDTHS = { small: 110, medium: 130, large: 150 } as const;

function clampCharacterImageValue(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function getCharacterImagePositionLimit(
  zoom: number,
  naturalWidth: number,
  naturalHeight: number,
  previewWidth: number,
  previewHeight: number,
): { x: number; y: number } {
  if (!naturalWidth || !naturalHeight || !previewWidth || !previewHeight) {
    return { x: 0, y: 0 };
  }
  const coverScale = Math.max(previewWidth / naturalWidth, previewHeight / naturalHeight) * zoom;
  const renderedWidth = naturalWidth * coverScale;
  const renderedHeight = naturalHeight * coverScale;
  return {
    x: Math.max(0, ((renderedWidth - previewWidth) / 2 / previewWidth) * 100),
    y: Math.max(0, ((renderedHeight - previewHeight) / 2 / previewHeight) * 100),
  };
}

function worldPanKey(worldId: string): string {
  return worldId === DEFAULT_CHARACTER_WORLD_ID ? PAN_STORAGE_BASE_KEY : `${PAN_STORAGE_BASE_KEY}_${worldId}`;
}

function loadWorldPan(worldId: string): { x: number; y: number; zoom: number } {
  if (typeof window === 'undefined') return { x: 0, y: 0, zoom: 1 };
  try {
    const raw = kvGet(worldPanKey(worldId));
    if (raw) {
      const parsed = JSON.parse(raw);
      return { x: parsed.x ?? 0, y: parsed.y ?? 0, zoom: parsed.zoom ?? 1 };
    }
  } catch { }
  return { x: 0, y: 0, zoom: 1 };
}

type TransitionState = {
  char: Character;
  sourceRect: DOMRect;
  phase: "start" | "fly" | "flip";
  onComplete?: () => void;
  reverse?: boolean;
};

type PinchState = { dist: number; zoom: number; midX: number; midY: number };

type PhoneCharacterAppProps = {
  onClose: () => void;
  onNotice: (text: string) => void;
};

type IntlWithTimeZoneList = typeof Intl & {
  supportedValuesOf?: (key: "timeZone") => string[];
};

const COMMON_CHARACTER_TIME_ZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "Asia/Bangkok",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Moscow",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Vancouver",
  "Australia/Sydney",
  "Pacific/Auckland",
];

const SUPPORTED_CHARACTER_TIME_ZONES = (() => {
  try {
    const intl = Intl as IntlWithTimeZoneList;
    const values = typeof intl.supportedValuesOf === "function"
      ? intl.supportedValuesOf("timeZone")
      : [];
    return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
})();

function getCharacterTimeZoneOptions(currentTimeZone = ""): string[] {
  const options: string[] = [];
  const seen = new Set<string>();
  const add = (timeZone: string) => {
    if (!timeZone || seen.has(timeZone)) return;
    seen.add(timeZone);
    options.push(timeZone);
  };

  COMMON_CHARACTER_TIME_ZONES.forEach(add);
  SUPPORTED_CHARACTER_TIME_ZONES.forEach(add);
  const normalizedCurrentTimeZone = normalizeTimeZone(currentTimeZone);
  if (normalizedCurrentTimeZone) add(normalizedCurrentTimeZone);
  return options;
}

export function PhoneCharacterApp({ onClose, onNotice }: PhoneCharacterAppProps) {
  const [view, setView] = useState<{ type: ViewType; id: string | null; isEditing?: boolean }>({ type: "list", id: null, isEditing: false });
  const [characters, setCharacters] = useState<Character[]>(() => loadCharacters());
  const [bgItems, setBgItems] = useState<CanvasBgItem[]>(() => loadBackgroundItems());
  const [transition, setTransition] = useState<TransitionState | null>(null);
  const [pendingPlacementChar, setPendingPlacementChar] = useState<Character | null>(null);
  const [pendingPolaroidStyle, setPendingPolaroidStyle] = useState<number>(0);
  // 新角色放好後提示「開始聊天」
  const [startChatChar, setStartChatChar] = useState<Character | null>(null);

  function startChatWith(char: Character) {
    if (!loadChatContacts().some(c => c.characterId === char.id)) addChatContact(char.id);
    const session = createOrGetSession(char.id);
    setStartChatChar(null);
    window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "chat", sessionId: session.id } }));
  }

  // ── 世界卷宗：分組資料 + 當前開啟的卷宗（持久記憶） ──
  const [worldGroups, setWorldGroups] = useState<CharacterWorldGroup[]>(() => loadCharacterWorldGroups());
  const [currentWorldId, setCurrentWorldId] = useState<string>(() => {
    const saved = typeof window !== "undefined" ? kvGet(WORLD_TAB_KEY) : null;
    return saved || DEFAULT_CHARACTER_WORLD_ID;
  });
  useEffect(() => {
    const reload = () => setWorldGroups(loadCharacterWorldGroups());
    window.addEventListener(CHARACTER_WORLDS_UPDATED_EVENT, reload);
    return () => window.removeEventListener(CHARACTER_WORLDS_UPDATED_EVENT, reload);
  }, []);
  // 記憶的世界可能已被刪除 → 回落預設卷宗
  const safeWorldId = worldGroups.some(g => g.id === currentWorldId) ? currentWorldId : DEFAULT_CHARACTER_WORLD_ID;
  function selectWorldId(worldId: string) {
    setCurrentWorldId(worldId);
    try { kvSet(WORLD_TAB_KEY, worldId); } catch { }
  }

  function updateChars(next: Character[]) {
    setCharacters(next);
    saveCharacters(next);
    // 角色增刪會影響世界成員歸屬（normalize），同步重新整理分組
    setWorldGroups(loadCharacterWorldGroups());
  }

  function updateBgItems(next: CanvasBgItem[]) {
    setBgItems(next);
    saveBackgroundItems(next);
  }

  // Handle clicking a polaroid
  function handleSelectChar(char: Character, e: React.MouseEvent<HTMLElement>) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || e.currentTarget.closest('[data-ui-motion="off"]')) {
      setView({ type: "detail", id: char.id });
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();

    setTransition({
      char,
      sourceRect: rect,
      phase: "start",
    });

    // Animate
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTransition((p) => p ? { ...p, phase: "fly" } : null);
        setTimeout(() => {
          setTransition((p) => p ? { ...p, phase: "flip" } : null);
          setTimeout(() => {
            setView({ type: "detail", id: char.id });
            setTransition(null);
          }, 400); // Wait for flip 0.4s
        }, 400); // Wait for fly 0.4s
      });
    });
  }

  // Handle back from detail
  function handleBackFromDetail() {
    setView({ type: "list", id: null, isEditing: false });
  }

  return (
    <>
      <div className="char-app">
        {view.type === "list" && (
          <CharListView
            characters={characters}
            bgItems={bgItems}
            worldGroups={worldGroups}
            currentWorldId={safeWorldId}
            onSelectWorld={selectWorldId}
            onUpdateChars={updateChars}
            onUpdateBgItems={updateBgItems}
            onClose={onClose}
            onSelect={handleSelectChar}
            onCreate={(style: number) => { setPendingPolaroidStyle(style); setView({ type: "detail", id: null, isEditing: true }); }}
            pendingPlacementChar={pendingPlacementChar}
            onStartCharPlacement={(char: Character) => setPendingPlacementChar(char)}
            onPlacementDone={(placed: Character) => {
              setPendingPlacementChar(null);
              setStartChatChar(placed);
              // 新建/匯入的角色放進當前開啟的卷宗（normalize 預設丟進預設世界）
              if (safeWorldId !== DEFAULT_CHARACTER_WORLD_ID) {
                moveCharacterToWorld(placed.id, safeWorldId);
              } else {
                setWorldGroups(loadCharacterWorldGroups());
              }
            }}
            onClearPendingPlacement={() => setPendingPlacementChar(null)}
            onNotice={onNotice}
          />
        )}

        {view.type === "detail" && (
          <CharArchiveView
            char={view.id ? (characters.find((c) => c.id === view.id) ?? createCharacter({ name: "", persona: "", avatar: null })) : createCharacter({ name: "", persona: "", avatar: null })}
            isEditing={view.isEditing}
            isExisting={Boolean(view.id)}
            onBack={handleBackFromDetail}
            onEdit={() => setView({ type: "detail", id: view.id, isEditing: true })}
            onCancelEdit={() => {
              if (view.id) {
                setView({ type: "detail", id: view.id, isEditing: false });
              } else {
                setView({ type: "list", id: null, isEditing: false });
              }
            }}
            onSave={(data, createVersion) => {
              const existing = view.id ? characters.find((c) => c.id === view.id) : null;
              if (existing) {
                const nextVersion = createVersion
                  ? backupCharacterVersion(existing, "manual", "手動編輯前備份")
                  : overwriteCharacterVersion(existing.id);
                const updated: Character = {
                  ...existing,
                  ...data,
                  updatedAt: new Date().toISOString(),
                };
                updateChars(characters.map((c) => (c.id === existing.id ? updated : c)));
                setView({ type: "detail", id: existing.id, isEditing: false });
                onNotice(createVersion
                  ? `已備份舊卡，當前為 V${nextVersion}`
                  : `已覆蓋舊版本，當前為 V${nextVersion}`);
              } else {
                const newChar = createCharacter(data);
                newChar.polaroidStyle = pendingPolaroidStyle;
                setPendingPlacementChar(newChar);
                setView({ type: "list", id: null, isEditing: false });
              }
            }}
            onRestoreVersion={(version) => {
              const existing = view.id ? characters.find((c) => c.id === view.id) : null;
              if (!existing) return;
              const activeVersion = switchCharacterVersion(existing, version);
              const restored: Character = {
                ...version.data,
                id: existing.id,
                createdAt: existing.createdAt,
                updatedAt: new Date().toISOString(),
              };
              updateChars(characters.map((c) => (c.id === existing.id ? restored : c)));
              setView({ type: "detail", id: existing.id, isEditing: false });
              onNotice(`已切換到 V${activeVersion}，未建立新版本`);
            }}
            onDelete={async (withMemories) => {
              const characterId = view.id;
              let removed = 0;
              if (characterId) {
                const name = characters.find((c) => c.id === characterId)?.name ?? "";
                removed = await cleanupDeletedCharacter({ id: characterId, name }, withMemories);
                updateChars(characters.filter((c) => c.id !== characterId));
              }
              setView({ type: "list", id: null, isEditing: false });
              onNotice(removed ? `已刪除檔案和 ${removed} 條記憶，記憶可在記憶庫復原` : "已刪除檔案");
            }}
            onExportJson={() => {
              const c = view.id ? characters.find(x => x.id === view.id) : null;
              if (!c) return;
              // 連同這個角色掛載的世界書一起匯出
              const worldBooks = collectCharacterWorldBooks(c.id);
              exportCharacterAsJson(c, worldBooks.length > 0 ? { worldBooks } : undefined);
              onNotice(worldBooks.length > 0 ? `匯出成功，含 ${worldBooks.length} 本世界書` : "匯出成功");
            }}
            onExportPng={async () => {
              const c = view.id ? characters.find(x => x.id === view.id) : null;
              if (c) {
                const worldBooks = collectCharacterWorldBooks(c.id);
                await exportCharacterAsPng(c, worldBooks.length > 0 ? { worldBooks } : undefined);
                onNotice(worldBooks.length > 0 ? `匯出成功，含 ${worldBooks.length} 本世界書` : "匯出成功");
              }
            }}
            onNotice={onNotice}
            onOpenRelated={(target) => {
              if (!view.id) return;
              if (target === "chatinfo") {
                const found = characters.find(c => c.id === view.id);
                if (found) startChatWith(found);
              } else if (target === "worldbook") {
                mascotNavigate("settings", "worldbook");
              } else if (target === "binding") {
                setCharacterDeepLink("binding", view.id);
                mascotNavigate("settings", "binding");
              } else {
                setCharacterDeepLink("realworld", view.id);
                mascotNavigate("realworld");
              }
            }}
          />
        )}

        {startChatChar && view.type === "list" && (
          <div
            className="absolute bottom-[100px] left-4 right-4 z-[101] flex items-center gap-3 rounded-2xl border border-[var(--c-panel-border)] bg-[var(--c-panel)] px-4 py-3"
            role="status"
          >
            <span className="ts-14 flex-1 truncate text-[var(--c-text-title)]">已建立「{startChatChar.name || "新角色"}」</span>
            <button type="button" className="ts-12 text-[var(--c-icon)]" onClick={() => setStartChatChar(null)}>稍後</button>
            <button type="button" className="ts-14 font-semibold text-[var(--c-icon-active)]" onClick={() => startChatWith(startChatChar)}>開始聊天</button>
          </div>
        )}
      </div>

      {/* Fly & Flip Transition Overlay */}
      {transition && (
        <FlipTransitionOverlay transit={transition} />
      )}
    </>
  );
}

// ── 過渡動效層 ───────────────────────────────────────

function FlipTransitionOverlay({ transit }: { transit: TransitionState }) {
  const { char, sourceRect, phase } = transit;

  // Calculate relative bounds based on parent .phone-shell
  const [shellRect, setShellRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const shell = document.querySelector(".char-app");
    if (shell) setShellRect(shell.getBoundingClientRect());
  }, []);

  if (!shellRect) return null;

  // The final target rect inside the phone shell
  // We'll occupy the full width and height of the phone shell
  const targetWidth = shellRect.width;
  const targetHeight = shellRect.height;
  const targetTop = shellRect.top;
  const targetLeft = shellRect.left;

  // Render variables
  const isStart = phase === "start";

  const currentTop = isStart ? sourceRect.top : targetTop;
  const currentLeft = isStart ? sourceRect.left : targetLeft;
  const currentWidth = isStart ? sourceRect.width : targetWidth;
  const currentHeight = isStart ? sourceRect.height : targetHeight;

  // 3D Rotation
  const isFlipped = phase === "flip";

  const duration = isStart ? "0s" : "0.4s";

  return (
    <div
      className="char-flipper-container fixed"
      style={{
        top: currentTop,
        left: currentLeft,
        width: currentWidth,
        height: currentHeight,
        transition: `all ${duration} cubic-bezier(0.25, 1, 0.5, 1)`,
      }}
    >
      <div
        className="char-flipper-inner"
        style={{
          transition: `transform ${duration} ease-in-out`,
          transform: isFlipped ? "rotateY(180deg)" : "rotateY(0deg)",
        }}
      >
        <div className="char-flipper-front" style={{ padding: isStart ? 0 : "12px" }}>
          {/* Polaroid Front */}
          <div className="char-polaroid w-full h-full border-none shadow-none" style={{
            transition: `padding ${duration} ease`
          }}>
            {isStart && <div className="char-polaroid-tape" />}
            <div className="char-polaroid-img-wrapper" style={{
              height: isStart ? "auto" : "100%",
              aspectRatio: isStart ? "1/1" : "auto",
              transition: `all ${duration} ease`
            }}>
              {char.avatar ? (
                <img src={char.avatar} className="char-polaroid-img" alt="" />
              ) : (
                <div className="w-full h-full bg-[#9b8aaa]" />
              )}
            </div>
            {isStart && <div className="char-polaroid-text">{char.name || "UNNAMED"}</div>}
          </div>
        </div>

        <div className="char-flipper-back">
          {/* Scaled down or full archive rendering so it doesn't look weird */}
          <div className="absolute top-0 left-0" style={{
            width: targetWidth, height: targetHeight,
            opacity: isFlipped ? 1 : 0.5,
            transition: `opacity ${duration} ease`
          }}>
            <CharArchiveView dummy char={char} onBack={() => { }} onEdit={() => { }} onDelete={() => { }} onExportJson={() => { }} onExportPng={async () => { }} />
          </div>
        </div>
      </div>
    </div>
  );
}


// ── 列表檢視（照片牆） ─────────────────────────────────────────

function CharListView({
  characters,
  bgItems,
  worldGroups,
  currentWorldId,
  onSelectWorld,
  onUpdateChars,
  onUpdateBgItems,
  onClose,
  onSelect,
  onCreate,
  pendingPlacementChar,
  onStartCharPlacement,
  onPlacementDone,
  onClearPendingPlacement,
  onNotice,
}: {
  characters: Character[];
  bgItems: CanvasBgItem[];
  worldGroups: CharacterWorldGroup[];
  currentWorldId: string;
  onSelectWorld: (worldId: string) => void;
  onUpdateChars: (next: Character[]) => void;
  onUpdateBgItems: (next: CanvasBgItem[]) => void;
  onClose: () => void;
  onSelect: (char: Character, e: React.MouseEvent<HTMLElement>) => void;
  onCreate: (polaroidStyle: number) => void;
  pendingPlacementChar: Character | null;
  onStartCharPlacement: (char: Character) => void;
  onPlacementDone: (char: Character) => void;
  onClearPendingPlacement: () => void;
  onNotice: (text: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [showNpcGen, setShowNpcGen] = useState(false);
  const [activeMoveChar, setActiveMoveChar] = useState<Character | null>(null);

  // ── 世界卷宗：當前世界派生資料 ──
  const currentGroup = worldGroups.find(g => g.id === currentWorldId)
    ?? worldGroups.find(g => g.id === DEFAULT_CHARACTER_WORLD_ID)
    ?? worldGroups[0];
  const memberSet = new Set(currentGroup?.memberIds ?? []);
  const worldCharacters = characters.filter(c => memberSet.has(c.id));
  const worldBgItems = (bgItems || []).filter(item => (item.worldId ?? DEFAULT_CHARACTER_WORLD_ID) === currentWorldId);
  const memberCounts = new Map(worldGroups.map(g => [g.id, g.memberIds.length]));
  const nameById = new Map(characters.map(c => [c.id, c.name || "未命名"]));
  // 連線與世界觀關係同步：同一對角色的多條關係合併為一條線
  const relationLines: CanvasRelationLine[] = (() => {
    const pairs = new Map<string, CanvasRelationLine>();
    for (const relation of currentGroup?.relations ?? []) {
      const [aId, bId] = [relation.fromCharacterId, relation.toCharacterId].sort();
      const key = `${aId}__${bId}`;
      const existing = pairs.get(key);
      if (existing) {
        if (!existing.labels.includes(relation.label)) existing.labels.push(relation.label);
      } else {
        pairs.set(key, { key, aId, bId, labels: [relation.label] });
      }
    }
    return [...pairs.values()];
  })();

  // ── 世界卷宗：彈層與互動狀態 ──
  const [showWorldEditor, setShowWorldEditor] = useState(false);
  const [showNewWorld, setShowNewWorld] = useState(false);
  const [dropTargetWorldId, setDropTargetWorldId] = useState<string | null>(null);
  // 拉線：編輯模式下點照片A→照片B
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [linkTo, setLinkTo] = useState<{ fromId: string; toId: string } | null>(null);
  const [pairSheet, setPairSheet] = useState<{ aId: string; bId: string } | null>(null);

  // 切世界/退出編輯時收起拉線狀態
  useEffect(() => { setLinkFromId(null); setLinkTo(null); setPairSheet(null); }, [currentWorldId]);

  /** 編輯模式下點拍立得：起線/落線 */
  function handleCharEditTap(charId: string) {
    if (linkFromId === charId) { setLinkFromId(null); return; }
    if (linkFromId) { setLinkTo({ fromId: linkFromId, toId: charId }); setLinkFromId(null); return; }
    setLinkFromId(charId);
  }

  /** 拖拍立得時即時檢測是否懸停在某個世界 tab 上 */
  function handleCharDragMoveAt(clientX: number, clientY: number) {
    const tabEl = typeof document !== "undefined"
      ? document.elementFromPoint(clientX, clientY)?.closest("[data-world-tab-id]")
      : null;
    const worldId = tabEl?.getAttribute("data-world-tab-id") ?? null;
    setDropTargetWorldId(worldId && worldId !== currentWorldId ? worldId : null);
  }

  /** 鬆手落在世界 tab 上：把角色歸檔進那份卷宗（清舊座標，按目標畫布視野自動放置） */
  function handleCharDropAt(charId: string, clientX: number, clientY: number): boolean {
    setDropTargetWorldId(null);
    const tabEl = typeof document !== "undefined"
      ? document.elementFromPoint(clientX, clientY)?.closest("[data-world-tab-id]")
      : null;
    const worldId = tabEl?.getAttribute("data-world-tab-id");
    if (!worldId || worldId === currentWorldId) return false;
    const targetGroup = worldGroups.find(g => g.id === worldId);
    if (!targetGroup) return false;

    // 目標世界畫布的可視區左上附近自動放置（讀它的 pan 記憶）
    let targetPan = { x: 0, y: 0, zoom: 1 };
    try {
      const raw = kvGet(worldPanKey(worldId));
      if (raw) {
        const parsed = JSON.parse(raw);
        targetPan = { x: parsed.x ?? 0, y: parsed.y ?? 0, zoom: parsed.zoom ?? 1 };
      }
    } catch { }
    const dropX = (-targetPan.x + 130) / targetPan.zoom + Math.random() * 60;
    const dropY = (-targetPan.y + 160) / targetPan.zoom + Math.random() * 60;
    onUpdateChars(characters.map(c => c.id === charId
      ? { ...c, canvasX: dropX, canvasY: dropY, canvasRot: (Math.random() * 16) - 8 }
      : c
    ));
    moveCharacterToWorld(charId, worldId);
    onNotice(`已歸入卷宗「${targetGroup.name}」`);
    return true;
  }

  /** 「生成配角」確認落庫（支援一批）：落庫邏輯與聊天名片建檔共用 lib/npc-generator 的 materialize */
  function handleNpcGenerated(results: GeneratedSupportingCharacter[], targetId: string, allowAutoPost: boolean) {
    const newChars = results.map((result, index) =>
      materializeSupportingCharacter(result, targetId, { allowAutoPost, placementIndex: index })
    );
    // materialize 直接寫儲存；這裡回讀重新整理 React 態（onUpdateChars 會再存一次同資料，無害）
    onUpdateChars(loadCharacters());
    setShowNpcGen(false);
    onNotice(`已生成配角：${newChars.map(c => `「${c.name}」`).join("")}`);
  }

  useEffect(() => {
    let changedChars = false;
    let newChars = [...characters];

    newChars = newChars.map((c, i) => {
      if (c.canvasX === undefined || c.canvasY === undefined) {
        changedChars = true;
        const row = Math.floor(i / 2);
        const col = i % 2;
        const hash = c.id.charCodeAt(0) + i * 17;
        const cx = col === 0 ? 5 + (hash % 20) : 55 + (hash % 20);
        const cy = 60 + row * 200 + (hash % 60 - 30);
        return {
          ...c,
          canvasX: (cx / 100) * (typeof window !== 'undefined' ? window.innerWidth : 400),
          canvasY: cy,
          canvasRot: (hash % 40) - 20,
          canvasZIndex: 100 + i
        };
      }
      return c;
    });

    if (changedChars) {
      onUpdateChars(newChars);
    }

    if (bgItems && bgItems.length === 0 && characters.length > 0) {
      const newBgItems = [];
      const numItems = Math.max(15, characters.length * 4);
      for (let i = 0; i < numItems; i++) {
        const hash = (i * 31) ^ 0x6a;
        const cx = (hash % 85);
        const totalHeight = 40 + Math.ceil(characters.length / 2) * 200 + 200;
        const cy = 20 + (hash * 17 % totalHeight);

        const typeMap = ['a4', 'yellow-note', 'blue-note', 'torn', 'grid', 'scrap'] as const;
        newBgItems.push({
          id: `bg_${Date.now()}_${i}`,
          type: typeMap[hash % 6],
          x: (cx / 100) * (typeof window !== 'undefined' ? window.innerWidth : 400),
          y: cy,
          rot: (hash % 60) - 30,
          zIndex: i
        });
      }
      onUpdateBgItems(newBgItems);
    }
  }, [characters.length]);

  const [pan, setPan] = useState(() => loadWorldPan(currentWorldId));
  /** 已經決定好視角的世界：沒存過視角的，一打開先把照片框進畫面（見下方 effect） */
  const viewReadyWorldRef = useRef<string | null>(null);

  /** 切換世界：先儲存當前畫布視野，再切換並載入目標畫布的視野 */
  function selectWorld(worldId: string) {
    if (worldId === currentWorldId) return;
    try { kvSet(worldPanKey(currentWorldId), JSON.stringify(panRef.current)); } catch { }
    setLinkFromId(null);
    onSelectWorld(worldId);
    setPan(loadWorldPan(worldId));
  }
  const panRef = useRef(pan);
  const isDraggingCanvasRef = useRef(false);
  const canvasPointerIdRef = useRef<number | null>(null);
  const startPanRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const pinchRef = useRef<PinchState | null>(null);
  const canvasElRef = useRef<HTMLDivElement>(null);
  const [isPropsMenuOpen, setIsPropsMenuOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  function toggleEditing() {
    if (isEditing) {
      // Exiting edit mode → persist pan + zoom position（按當前世界）
      try { kvSet(worldPanKey(currentWorldId), JSON.stringify(pan)); } catch { }
      setLinkFromId(null);
    }
    setIsEditing(!isEditing);
  }

  /** 照畫面寬度排成不互相蓋住的格子：一列放得下幾張就放幾張，往下排。回傳每張的左上角座標（畫布座標）。 */
  function gridSlots(count: number, originX: number, originY: number, visibleWidth: number, fixedCols?: number): { x: number; y: number }[] {
    // 一格放得下最大、最長的照片（寬 150、直式約 270），才不會互相蓋住
    const CELL_W = 165, CELL_H = 290;
    const cols = fixedCols ?? Math.max(2, Math.floor(visibleWidth / CELL_W));
    const stepX = Math.max(CELL_W, visibleWidth / cols);
    return Array.from({ length: count }, (_, i) => ({
      x: originX + (i % cols) * stepX + 8,
      y: originY + Math.floor(i / cols) * CELL_H + 16,
    }));
  }

  /** 從目前畫面左上往下找空格放新角色，不蓋住已經放好的；第一張在畫面外就把畫面移過去。 */
  function placeInFreeSlots(added: Character[]): Map<string, Character> {
    const rect = canvasElRef.current?.getBoundingClientRect();
    const visibleW = rect ? rect.width / pan.zoom : 400;
    const originX = rect ? -pan.x / pan.zoom : 0;
    const originY = rect ? -pan.y / pan.zoom : 0;
    const taken = worldCharacters.filter(c => c.canvasX !== undefined && c.canvasY !== undefined);
    const slots = gridSlots(added.length + taken.length * 4, originX, originY, visibleW)
      .filter(s => !taken.some(c => Math.abs(c.canvasX! - s.x) < 150 && Math.abs(c.canvasY! - s.y) < 260));
    if (rect && slots[0] && added.length > 0) {
      const others = taken.map(c => ({ x: c.canvasX!, y: c.canvasY! }));
      const saved = Boolean(kvGet(worldPanKey(currentWorldId)));
      // 沒存過視角：從「一打開的視角」算起，才不會停在原點把別人切掉
      const from = saved ? pan : openingBoardView(rect, [...others, slots[0]]);
      const next = viewForNewPhoto(rect, from, others, slots[0]);
      viewReadyWorldRef.current = currentWorldId;
      setPan(next);
      // 本來就記著視角的才更新，不然下次打開又看不到新照片
      if (saved) { try { kvSet(worldPanKey(currentWorldId), JSON.stringify(next)); } catch { } }
    }
    return new Map(added.map((c, idx) => [c.id, {
      ...c,
      canvasX: slots[idx].x,
      canvasY: slots[idx].y,
      canvasRot: (Math.random() * 20) - 10,
      canvasZIndex: 100 + characters.length + idx,
    }]));
  }

  // 新建的角色存檔後直接放上畫布：以前要再點一次畫布才會真的存下來，沒點就離開整張卡會不見
  const autoPlacedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingPlacementChar || autoPlacedIdRef.current === pendingPlacementChar.id) return;
    autoPlacedIdRef.current = pendingPlacementChar.id;
    const placed = placeInFreeSlots([pendingPlacementChar]).get(pendingPlacementChar.id)!;
    onUpdateChars([...characters, placed]);
    onPlacementDone(placed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPlacementChar]);

  // 沒存過視角（沒拖過、沒按過恢復視角）的看板：一打開就把照片框進畫面，不切在右邊外面
  useEffect(() => {
    if (viewReadyWorldRef.current === currentWorldId || pendingPlacementChar) return;
    if (worldCharacters.some(c => c.canvasX === undefined || c.canvasY === undefined)) return; // 座標還沒補好
    const rect = canvasElRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    viewReadyWorldRef.current = currentWorldId;
    if (kvGet(worldPanKey(currentWorldId))) return;
    setPan(openingBoardView(rect, worldCharacters.map(c => ({ x: c.canvasX!, y: c.canvasY! }))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentWorldId, characters]);

  /** 排整齊：把這份卷宗的角色照片照畫面寬度排成格子（保留各自的歪斜角度），再框進畫面。 */
  function tidyCharacters() {
    const rect = canvasElRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const placedIds = worldCharacters.filter(c => c.canvasX !== undefined).map(c => c.id);
    if (placedIds.length === 0) return;
    // 排整齊後會縮放框進畫面：張數多就多排幾欄，縮放才不會太小
    const slots = gridSlots(placedIds.length, 0, 0, rect.width, placedIds.length <= 4 ? 2 : placedIds.length <= 12 ? 3 : 4);
    const pos = new Map(placedIds.map((id, i) => [id, slots[i]]));
    onUpdateChars(characters.map(c => {
      const slot = pos.get(c.id);
      return slot ? { ...c, canvasX: slot.x, canvasY: slot.y } : c;
    }));
    resetViewToFit(slots, "已排整齊");
  }

  /** 恢復視角：把當前世界所有已放置的卡片/道具重新框進可視範圍（卡片被拖出畫面找不到時用） */
  function resetViewToFit(charPoints?: { x: number; y: number }[], notice = "已恢復視角") {
    const rect = canvasElRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const points: { x: number; y: number }[] = [];
    if (charPoints) points.push(...charPoints);
    else for (const c of worldCharacters) {
      if (c.canvasX !== undefined) points.push({ x: c.canvasX, y: c.canvasY || 0 });
    }
    // 排整齊時只框角色照片；底部工具列會蓋住最下面一截，高度扣掉它
    if (!charPoints) for (const b of worldBgItems) points.push({ x: b.x, y: b.y });
    let next: { x: number; y: number; zoom: number };
    if (points.length === 0) {
      next = { x: 0, y: 0, zoom: 1 };
    } else {
      // 卡片以左上角定位，按最大卡片尺寸把包圍盒補足，再留出邊距
      const ITEM_W = 170, ITEM_H = 240, PAD = 40;
      // 底部的 IMPORT／CREATE／NPC 工具列浮在畫布上，會蓋住最下面一截，框的時候扣掉
      const usableH = Math.max(200, rect.height - 96);
      const minX = Math.min(...points.map(p => p.x)) - PAD;
      const minY = Math.min(...points.map(p => p.y)) - PAD;
      const maxX = Math.max(...points.map(p => p.x)) + ITEM_W + PAD;
      const maxY = Math.max(...points.map(p => p.y)) + ITEM_H + PAD;
      const zoom = Math.min(1, Math.max(0.05, Math.min(rect.width / (maxX - minX), usableH / (maxY - minY))));
      next = {
        x: rect.width / 2 - zoom * ((minX + maxX) / 2),
        y: usableH / 2 - zoom * ((minY + maxY) / 2),
        zoom,
      };
    }
    setPan(next);
    try { kvSet(worldPanKey(currentWorldId), JSON.stringify(next)); } catch { }
    onNotice(notice);
  }
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string, type: 'char' | 'bg' } | null>(null);
  const [deleteMemories, setDeleteMemories] = useState(false);
  const [deleteConfirmReady, setDeleteConfirmReady] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [isAnyDragging, setIsAnyDragging] = useState(false);
  const [overTrashBin, setOverTrashBin] = useState(false);
  // 拖拽結束（含取消）時清掉世界 tab 的歸檔高亮
  useEffect(() => { if (!isAnyDragging) setDropTargetWorldId(null); }, [isAnyDragging]);
  const trashBinRef = useRef<HTMLDivElement>(null);
  const isEditingRef = useRef(isEditing);
  isEditingRef.current = isEditing;
  panRef.current = pan;
  const [showStylePicker, setShowStylePicker] = useState(false);
  const pendingStyleRef = useRef<number>(0);
  const pendingActionRef = useRef<'import' | 'create'>('import');
  const [pendingBgType, setPendingBgType] = useState<CanvasBgItem['type'] | null>(null);
  const [ghostPos, setGhostPos] = useState<{ x: number; y: number }>({ x: -9999, y: -9999 });
  const [importError, setImportError] = useState<string | null>(null);
  const importingRef = useRef(false);
  const batchUi = useBatchImportUi("角色");
  const placementActive = !!(pendingPlacementChar || pendingBgType);

  useEffect(() => {
    if (!deleteConfirm) {
      setDeleteConfirmReady(false);
      setDeleteBusy(false);
      return;
    }
    setDeleteConfirmReady(false);
    const timer = window.setTimeout(() => setDeleteConfirmReady(true), 220);
    return () => window.clearTimeout(timer);
  }, [deleteConfirm]);

  // Escape key / right-click to cancel placement
  useEffect(() => {
    if (!placementActive) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPendingBgType(null);
        onClearPendingPlacement();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [placementActive, onClearPendingPlacement]);

  function handleCanvasPointerDown(e: React.PointerEvent) {
    if (pinchRef.current) return;
    if (placementActive) {
      const rect = canvasElRef.current?.getBoundingClientRect();
      if (!rect) return;
      const canvasX = (e.clientX - rect.left - pan.x) / pan.zoom;
      const canvasY = (e.clientY - rect.top - pan.y) / pan.zoom;
      if (pendingPlacementChar) {
        const charWithCoords: Character = {
          ...pendingPlacementChar,
          canvasX,
          canvasY,
          canvasRot: (Math.random() * 20) - 10,
          canvasZIndex: 100 + characters.length,
        };
        onUpdateChars([...characters, charWithCoords]);
        onPlacementDone(charWithCoords);
        onNotice("已放置角色");
      } else if (pendingBgType) {
        const newId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const newItem: CanvasBgItem = {
          id: newId,
          type: pendingBgType,
          x: canvasX,
          y: canvasY,
          rot: (Math.random() * 20) - 10,
          zIndex: (bgItems || []).length,
          worldId: currentWorldId,
        };
        onUpdateBgItems([...(bgItems || []), newItem]);
        setPendingBgType(null);
        onNotice("已放置道具");
      }
      return;
    }
    // 不在編輯模式也能拖空白處移動畫面（以前只有編輯模式能拖，卡片一多、被擠到螢幕外就找不到）
    if ((e.target as HTMLElement).closest('.char-polaroid-board-item') || (e.target as HTMLElement).closest('.char-bg-item')) return;
    if (isEditing && linkFromId) setLinkFromId(null); // 點空白處取消拉線
    isDraggingCanvasRef.current = true;
    canvasPointerIdRef.current = e.pointerId;
    startPanRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function handleCanvasPointerMove(e: React.PointerEvent) {
    if (pinchRef.current) return;
    if (placementActive) {
      const rect = canvasElRef.current?.getBoundingClientRect();
      if (rect) {
        setGhostPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }
      return;
    }
    if (!isDraggingCanvasRef.current) return;
    const dx = e.clientX - startPanRef.current.x;
    const dy = e.clientY - startPanRef.current.y;
    setPan(p => ({ ...p, x: startPanRef.current.panX + dx, y: startPanRef.current.panY + dy }));
  }
  function handleCanvasPointerUp(e: React.PointerEvent) {
    if (!isDraggingCanvasRef.current) return;
    isDraggingCanvasRef.current = false;
    canvasPointerIdRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  // Pinch-to-zoom uses native listeners so preventDefault is reliably non-passive.
  useEffect(() => {
    const el = canvasElRef.current;
    if (!el) return;
    const target: HTMLDivElement = el;

    function onTouchStart(e: TouchEvent) {
      if (!isEditingRef.current) return;
      if (e.touches.length === 2) {
        if (e.cancelable) e.preventDefault();
        isDraggingCanvasRef.current = false;
        const pointerId = canvasPointerIdRef.current;
        if (pointerId !== null && target.hasPointerCapture(pointerId)) {
          target.releasePointerCapture(pointerId);
        }
        canvasPointerIdRef.current = null;
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinchRef.current = { dist, zoom: panRef.current.zoom, midX, midY };
      }
    }

    function onTouchMove(e: TouchEvent) {
      if (!isEditingRef.current) return;
      if (e.touches.length !== 2 || !pinchRef.current) return;
      if (e.cancelable) e.preventDefault();

      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchRef.current.dist;
      const newZoom = Math.min(3, Math.max(0.2, pinchRef.current.zoom * ratio));
      const rect = target.getBoundingClientRect();
      const cx = pinchRef.current.midX - rect.left;
      const cy = pinchRef.current.midY - rect.top;

      setPan(p => {
        const scaleFactor = newZoom / p.zoom;
        const next = {
          x: cx - scaleFactor * (cx - p.x),
          y: cy - scaleFactor * (cy - p.y),
          zoom: newZoom,
        };
        panRef.current = next;
        return next;
      });
    }

    function onTouchEnd(e: TouchEvent) {
      if (e.touches.length < 2) {
        pinchRef.current = null;
      }
    }

    target.addEventListener("touchstart", onTouchStart, { passive: false });
    target.addEventListener("touchmove", onTouchMove, { passive: false });
    target.addEventListener("touchend", onTouchEnd);
    target.addEventListener("touchcancel", onTouchEnd);
    return () => {
      target.removeEventListener("touchstart", onTouchStart);
      target.removeEventListener("touchmove", onTouchMove);
      target.removeEventListener("touchend", onTouchEnd);
      target.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);


  // Wheel zoom (desktop) — use native event to allow preventDefault on non-passive listener
  useEffect(() => {
    const el = canvasElRef.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      if (!isEditingRef.current) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.003;
      const rect = el!.getBoundingClientRect();
      setPan(p => {
        const newZoom = Math.min(3, Math.max(0.2, p.zoom * (1 + delta)));
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const scaleFactor = newZoom / p.zoom;
        return { x: cx - scaleFactor * (cx - p.x), y: cy - scaleFactor * (cy - p.y), zoom: newZoom };
      });
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function handleDragEndChar(id: string, newX: number, newY: number) {
    onUpdateChars(characters.map(c => c.id === id ? { ...c, canvasX: newX, canvasY: newY } : c));
  }
  function handleDragEndBg(id: string, newX: number, newY: number) {
    onUpdateBgItems((bgItems || []).map(b => b.id === id ? { ...b, x: newX, y: newY } : b));
  }

  function handleAddBgItem(type: CanvasBgItem['type']) {
    setPendingBgType(type);
    setIsPropsMenuOpen(false);
    onNotice("點選畫布放置道具");
  }

  // 解析單一檔案（沿用既有的 JSON／PNG 解析）；失敗丟出帶原因的 Error。
  // 卡裡掛載的世界書另外回傳，角色寫入後再建立並綁回。
  async function parseImportFile(file: File): Promise<{ char: Character; books: CardWorldBook[] }> {
    const styleIdx = pendingStyleRef.current;
    if (file.type === "application/json" || file.name.endsWith(".json")) {
      const text = await file.text();
      const data = parseCharacterFromJson(text);
      if (!data) throw new Error("讀不懂這個檔案，要選角色卡匯出的 .json");
      const c = createCharacter(data);
      c.polaroidStyle = styleIdx;
      return { char: c, books: readCardWorldBooks(text) };
    }
    if (file.type === "image/png" || file.name.endsWith(".png")) {
      const buffer = await file.arrayBuffer();
      const data = parseCharacterFromPng(buffer);
      if (!data) throw new Error("這張圖裡沒有角色資料，要用匯出的原始 PNG；截圖或轉存過的會不見");
      let avatar = "";
      try {
        avatar = await fileToDataUrl(file);
      } catch (e) {
        console.error("Failed to read image file data", e);
      }
      if (!avatar && typeof data.avatar === "string" && data.avatar.trim() !== "") {
        avatar = data.avatar;
      }
      const c = createCharacter({ ...data, avatar });
      c.polaroidStyle = styleIdx;
      return { char: c, books: readCardWorldBooks(readCharacterJsonFromPng(buffer)) };
    }
    throw new Error("只支援 .json 或 .png");
  }

  // 批次匯入：逐檔處理並讓出主執行緒，結束後一次寫入。
  // 同名只問一次；覆蓋保留原 id、畫布位置與所屬世界，既有綁定不會斷。
  async function handleImportFiles(files: File[]) {
    if (files.length === 0 || importingRef.current) return;
    importingRef.current = true;
    batchUi.begin();
    const resolveConflict = createConflictResolver(batchUi.askConflict);
    const list = [...characters];
    const added: Character[] = [];
    const rows: BatchResultRow[] = [];
    const bookRestores: Array<{ id: string; books: CardWorldBook[] }> = [];
    let changed = false;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        batchUi.setProgress({ done: i + 1, total: files.length });
        await yieldToUi();
        try {
          const { char: parsed, books: cardBooks } = await parseImportFile(file);
          const key = normalizeImportName(parsed.name);
          const dupIdx = key ? list.findIndex(c => normalizeImportName(c.name) === key) : -1;
          if (dupIdx < 0) {
            list.push(parsed);
            added.push(parsed);
            if (cardBooks.length > 0) bookRestores.push({ id: parsed.id, books: cardBooks });
            rows.push({ file: file.name, outcome: "success", name: parsed.name });
            continue;
          }
          const choice = await resolveConflict({ fileName: file.name, itemName: parsed.name });
          if (choice === "skip") {
            rows.push({ file: file.name, outcome: "skip", name: parsed.name });
          } else if (choice === "overwrite") {
            const old = list[dupIdx];
            backupCharacterVersion(old, "manual", "批次匯入覆蓋前備份");
            list[dupIdx] = {
              ...old,
              ...parsed,
              id: old.id,
              wechatID: old.wechatID || parsed.wechatID,
              createdAt: old.createdAt,
              avatar: parsed.avatar || old.avatar,
              canvasX: old.canvasX,
              canvasY: old.canvasY,
              canvasRot: old.canvasRot,
              canvasZIndex: old.canvasZIndex,
              polaroidStyle: old.polaroidStyle ?? parsed.polaroidStyle,
              updatedAt: new Date().toISOString(),
            };
            changed = true;
            if (cardBooks.length > 0) bookRestores.push({ id: old.id, books: cardBooks });
            rows.push({ file: file.name, outcome: "overwrite", name: parsed.name });
          } else {
            const copy = { ...parsed, name: uniqueCopyName(parsed.name, list.map(c => c.name)) };
            list.push(copy);
            added.push(copy);
            if (cardBooks.length > 0) bookRestores.push({ id: copy.id, books: cardBooks });
            rows.push({ file: file.name, outcome: "copy", name: copy.name });
          }
        } catch (e) {
          const blocked = e instanceof Error && e.message === CHAR_BLOCKED_FIELDS;
          const reason = blocked
            ? "這張卡帶有開場白、場景或示例對話，這裡不收；可以按 CREATE 自己建"
            : e instanceof Error && e.message ? e.message : "無法讀取檔案";
          rows.push({ file: file.name, outcome: "fail", reason });
        }
      }
      if (added.length > 0 || changed) {
        // 新角色在目前畫面中心附近排成格狀，不需逐張點選放置
        // 照畫面寬度排成格子、從目前畫面左上開始往下排，不互相蓋住也不跑出左右邊（以前固定 4 欄、間距 220，手機上一半在螢幕外）
        const placed = placeInFreeSlots(added);
        onUpdateChars(list.map(c => placed.get(c.id) ?? c));
        if (currentWorldId !== DEFAULT_CHARACTER_WORLD_ID) {
          added.forEach(c => moveCharacterToWorld(c.id, currentWorldId));
        }
      }
      // 卡裡帶的世界書：建立（同名同內容沿用、同名不同內容另存）並綁回角色，不覆蓋既有世界書
      let booksCreated = 0;
      let booksReused = 0;
      for (const item of bookRestores) {
        try {
          const res = restoreCharacterWorldBooks(item.id, item.books, createWorldBook);
          booksCreated += res.created;
          booksReused += res.reused;
        } catch (e) {
          console.error("restore character world books failed", e);
        }
      }
      if (booksCreated + booksReused > 0) {
        onNotice(booksReused > 0
          ? `已一併匯入 ${booksCreated} 本世界書，沿用既有 ${booksReused} 本`
          : `已一併匯入 ${booksCreated} 本世界書`);
      }
    } finally {
      batchUi.setProgress(null);
      importingRef.current = false;
      batchUi.setResults(rows);
    }
  }

  function renderBgContent(item: CanvasBgItem) {
    const hash = item.id.charCodeAt(3) + item.id.charCodeAt(item.id.length - 1) * 17;
    const isBurnt = hash % 15 === 0;
    const hasCrease = hash % 7 === 0;

    let content;
    let baseClass = "";
    let extraAttrs: Record<string, string> = {};

    if (item.type === 'a4') {
      baseClass = "char-paper-a4";
      content = (
        <>
          {hasCrease && <div className="char-paper-crease" />}
          <div className="char-paper-header">
            <span>Dept of Truth</span>
            <span>REF:{hash.toString(16).toUpperCase()}</span>
          </div>
          <div className="char-barcode" />
          <div className="char-paper-paragraph">
            <strong>SUBJECT:</strong> Anomalous entity detected.
          </div>
          <div className="char-paper-paragraph relative">
            All field agents must maintain high alert.
            {hash % 4 === 0 && <div className="char-marker-circle" />}
          </div>
          {hash % 2 === 0 && <div className="char-stamp-red" style={{ top: 120, right: 10 }}>RESTRICTED</div>}
          {hash % 3 === 0 && <div className="char-handwriting red-ink" style={{ bottom: 20, right: 10 }}>* Verify ASAP *</div>}
        </>
      );
    } else if (item.type === 'yellow-note') {
      baseClass = "char-sticky-note";
      extraAttrs = { "data-color": "yellow" };
      content = (
        <>
          <div className="font-bold mb-1">REMINDER:</div>
          <ul className="char-checkbox-list">
            <li><span className="char-checkbox-box checked" /> Check logs</li>
            <li><span className="char-checkbox-box" /> Verify target</li>
          </ul>
          {hash % 5 === 0 && <div className="char-handwriting" style={{ bottom: -5, left: 10 }}>Who is this??</div>}
        </>
      );
    } else if (item.type === 'blue-note') {
      baseClass = "char-sticky-note";
      extraAttrs = { "data-color": "blue" };
      content = (
        <>
          <div className="font-bold border-b border-[#999] pb-0.5 mb-1">ROUTING SLIP</div>
          <div><strong>TO:</strong> Agent {hash % 99}</div>
          <div className="mt-2">Needs clearance.</div>
          {hash % 2 !== 0 && <div className="char-stamp-red" style={{ top: 20, right: -15, fontSize: "calc(12px*var(--app-text-scale,1))", transform: 'rotate(10deg)' }}>URGENT</div>}
        </>
      );
    } else if (item.type === 'torn') {
      baseClass = "char-paper-torn";
      content = (
        <>
          <div className="font-bold mb-1">Log Day {hash % 30}</div>
          <div className="char-paper-paragraph">
            Subject exhibited <span className="char-redacted">unusual</span> behavior.
          </div>
          {hash % 4 === 0 && <div className="char-handwriting red-ink" style={{ bottom: 5, right: -10 }}>Liar.</div>}
        </>
      );
    } else if (item.type === 'grid') {
      baseClass = "char-paper-grid";
      content = (
        <>
          {hasCrease && <div className="char-paper-crease" />}
          <div className="border-b border-[var(--c-panel-border)] mb-1"><strong>COORDINATES:</strong></div>
          <div className="ts-14 font-mono relative">
            [{hash % 90} N, {hash % 180} W]
            {hash % 3 === 0 && <div className="char-marker-circle" style={{ borderColor: '#000080' }} />}
          </div>
          <div className="char-barcode mt-2 h-4" />
        </>
      );
    } else {
      baseClass = "char-paper-scrap";
      content = (
        <>
          <strong>EVIDENCE 0X4A-{hash % 10}</strong>
          <div className="char-redacted mt-1">[EXPUNGED]</div>
        </>
      );
    }

    return (
      <div className={`char-bg-item ${baseClass} ${isBurnt ? 'char-burnt-edges' : ''}`} {...extraAttrs}>
        {content}
      </div>
    );
  }

  return (
    <>
      <PageShell
        title={<span className="char-board-title">{isEditing ? "編輯排版" : "角色"}<small>TARGET ARCHIVES</small></span>}
        leftAction={
          <button
            className="tap-44 flex items-center justify-center w-[34px] h-[34px] rounded-full bg-black/5 text-[#666] hover:bg-black/10 transition-colors"
            onClick={onClose}
            aria-label="返回桌面"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
          </button>
        }
        className="char-board [&_.page-body]:pb-0"
        rightAction={
          <div className="flex items-center gap-2">
            {isEditing && (
              <button
                className="tap-44 flex items-center justify-center w-[34px] h-[34px] rounded-full bg-black/5 text-[#666] hover:bg-black/10 transition-colors"
                onClick={() => tidyCharacters()}
                aria-label="排整齊"
                title="排整齊"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect></svg>
              </button>
            )}
            {(
              <button
                className="tap-44 flex items-center justify-center w-[34px] h-[34px] rounded-full bg-black/5 text-[#666] hover:bg-black/10 transition-colors"
                onClick={() => resetViewToFit()}
                aria-label="恢復視角"
                title="恢復視角"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"></path><path d="M21 8V5a2 2 0 0 0-2-2h-3"></path><path d="M3 16v3a2 2 0 0 0 2 2h3"></path><path d="M16 21h3a2 2 0 0 0 2-2v-3"></path><circle cx="12" cy="12" r="2.5"></circle></svg>
              </button>
            )}
            <button
              className={`tap-44 flex items-center justify-center w-[34px] h-[34px] rounded-full transition-colors ${
                isEditing
                  ? 'bg-[#111111] text-white shadow-md'
                  : 'bg-black/5 text-[#666] hover:bg-black/10'
              }`}
              onClick={() => toggleEditing()}
              aria-pressed={isEditing}
              aria-label="編輯排版"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            </button>
          </div>
        }
        footer={
          <div className="char-bottom-bar flex justify-center pb-8">
            <div className="wt-bottom-pill">
              <button className="wt-bottom-pill-btn" onClick={() => { pendingActionRef.current = 'import'; setShowStylePicker(true); }}>
                <IconImport />
                <span>IMPORT</span>
              </button>
              <button className="wt-bottom-pill-btn" onClick={() => { pendingActionRef.current = 'create'; setShowStylePicker(true); }}>
                <IconPlus />
                <span>CREATE</span>
              </button>
              {isEditing && (
                <button className="wt-bottom-pill-btn" onClick={() => setIsPropsMenuOpen(true)}>
                  <IconPlus /> <span>PROPS</span>
                </button>
              )}
              <button className="wt-bottom-pill-btn wt-bottom-pill-active" onClick={() => setShowNpcGen(true)}>
                <IconPlus />
                <span>NPC</span>
              </button>
              <input
                ref={fileRef} type="file" multiple accept=".json,.png,image/png,application/json" className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  await handleImportFiles(files);
                }}
              />
            </div>
          </div>
        }
      >
      {/* 世界卷宗標籤條：每個世界一份案卷、一張畫布 */}
      <WorldTabStrip
        groups={worldGroups}
        currentWorldId={currentWorldId}
        memberCounts={memberCounts}
        dropTargetWorldId={dropTargetWorldId}
        onSelect={selectWorld}
        onOpenEditor={() => setShowWorldEditor(true)}
        onOpenCreate={() => setShowNewWorld(true)}
      />
      <div className="char-directory">
        <div className="char-board-stats">
          <span><UsersRound size={14} />{worldCharacters.length} 位角色</span>
          <span><Link2 size={14} />{relationLines.length} 組關係</span>
        </div>
        {isEditing || placementActive ? (
          <span className="char-board-tip">
            {placementActive ? "點畫布放置" : "點照片拉線，拖到上方卷宗可轉移世界"}
          </span>
        ) : (
          <div key={currentWorldId} className="char-quick-list" role="group" aria-label="快速開啟角色卡">
            {worldCharacters.map(character => (
              <button type="button" key={character.id} onClick={event => onSelect(character, event)}>
                {character.avatar
                  ? <img src={character.avatar} alt="" loading="lazy" />
                  : <CharAvatarFallback name={character.name} size={28} />}
                <span>{character.name || "UNNAMED"}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div
        ref={canvasElRef}
        className="char-infinite-canvas w-full flex-1 min-h-0 overflow-hidden relative select-none"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onContextMenu={(e) => {
          if (placementActive) {
            e.preventDefault();
            setPendingBgType(null);
            onClearPendingPlacement();
          }
        }}
        style={{ touchAction: 'none', WebkitUserSelect: 'none', cursor: placementActive ? 'crosshair' : undefined }}
      >
        {/* 拉線進行中的提示紙條 */}
        {linkFromId && (
          <div className="wt-link-hint">
            正在從 <strong>{nameById.get(linkFromId) ?? "?"}</strong> 拉線 · 點另一張照片牽上關係，點空白處取消
          </div>
        )}
        {worldCharacters.length === 0 && worldBgItems.length === 0 ? (
          <div className="char-empty" style={{ zIndex: 100 }}>
            <div className="char-empty-icon">
              <IconCamera size={44} />
            </div>
            <p className="char-empty-text">這份卷宗還是空的</p>
            <p className="char-empty-sub">CREATE 建人 · NPC 生成配角 · 或從別的卷宗拖人進來</p>
          </div>
        ) : (
          <div className="char-infinite-container absolute w-0 h-0 origin-top-left" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${pan.zoom})` }}>
            {/* 連線原本在這裡渲染，現在移到了下方，確保它覆蓋在拍立得照片的上方 */}

            {worldBgItems.map(item => (
              <DraggableNode
                key={item.id} id={item.id} x={item.x} y={item.y} rot={item.rot} zIndex={item.zIndex}
                onDragEnd={handleDragEndBg} isEditing={isEditing}
                onDeleteIntent={(id) => setDeleteConfirm({ id, type: 'bg' })}
                trashBinRef={trashBinRef}
                onDragActiveChange={setIsAnyDragging}
                onOverTrashChange={setOverTrashBin}
                zoom={pan.zoom}
                pinchRef={pinchRef}
              >
                {renderBgContent(item)}
              </DraggableNode>
            ))}

            {worldCharacters.map((char, idx) => {
              if (char.canvasX === undefined) return null;
              const hash = char.id.charCodeAt(0) + idx * 17;
              const styleIdx = char.polaroidStyle ?? (hash % 5);

              const sizeMode = char.polaroidSize ?? "random";
              const w = sizeMode === "random"
                ? 110 + (hash % 5) * 10
                : POLAROID_SIZE_WIDTHS[sizeMode];
              const ratioClass = POLAROID_RATIOS[styleIdx % POLAROID_RATIOS.length].className;

              const tapeStyles = ["char-polaroid-tape-white", "char-polaroid-tape-red", "char-polaroid-tape-black"];
              const tapeMod = char.polaroidStyle !== undefined ? styleIdx % tapeStyles.length : hash % 3;
              const tapeWidth = tapeMod === 2 ? 30 : 44;
              const tapeRot = (hash % 10) - 5;

              return (
                <DraggableNode
                  key={char.id} id={char.id}
                  x={char.canvasX} y={char.canvasY || 0} rot={char.canvasRot || 0} zIndex={char.canvasZIndex || 100}
                  onDragEnd={handleDragEndChar}
                  onClick={isEditing ? undefined : (e) => onSelect(char, e)}
                  className={`char-polaroid char-polaroid-board-item ${ratioClass} ${linkFromId === char.id ? "wt-link-source" : ""}`}
                  w={w}
                  isEditing={isEditing}
                  onDeleteIntent={(id) => { setDeleteMemories(false); setDeleteConfirm({ id, type: 'char' }); }}
                  onEditTap={handleCharEditTap}
                  onDragMoveAt={handleCharDragMoveAt}
                  onDropAt={handleCharDropAt}
                  use2dTransform
                  trashBinRef={trashBinRef}
                  onDragActiveChange={setIsAnyDragging}
                  onOverTrashChange={setOverTrashBin}
                  zoom={pan.zoom}
                  pinchRef={pinchRef}
                >
                  <div className={`char-polaroid-tape-base ${tapeStyles[tapeMod]}`} style={{ top: -10, width: tapeWidth, transform: `translateX(-50%) rotate(${tapeRot}deg)` }} />
                  {hash % 3 === 0 && (
                    <div className="char-clue-label" style={{ top: -10, left: -6, transform: `rotate(${-(char.canvasRot || 0) - 5}deg)` }}>
                      0{idx + 1} ASSET
                    </div>
                  )}
                  <div className="char-polaroid-img-wrapper" style={{ boxShadow: "inset 0 0 10px rgba(0,0,0,0.1)" }}>
                    {char.avatar ? <img
                      src={char.avatar}
                      alt={char.name}
                      className="char-polaroid-img"
                      draggable={false}
                      style={{
                        objectPosition: `${100 - (char.polaroidImageX ?? 50)}% ${100 - (char.polaroidImageY ?? 50)}%`,
                        transform: `scale(${char.polaroidImageZoom ?? 1})`,
                      }}
                    /> : <CharAvatarFallback name={char.name} size="100%" />}
                    <button
                      className="tap-44 tap-44-lg char-polaroid-menu-btn absolute top-1 right-1 w-6 h-6 bg-black/20 text-white rounded-full flex items-center justify-center cursor-pointer hover:bg-black/40 transition-colors z-10"
                      onClick={(e) => { e.stopPropagation(); setActiveMoveChar(char); }}
                      aria-label="轉移世界"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle></svg>
                    </button>
                  </div>
                  <div className="char-polaroid-text">{char.name || "UNNAMED"}</div>
                </DraggableNode>
              );
            })}

            {/* 把拉線放在所有卡片的最後渲染，並設定超高 zIndex，使其蓋在所有照片之上 */}
            <svg className="absolute top-0 left-0 w-[10000px] h-[10000px] pointer-events-none overflow-visible" style={{ zIndex: 99999 }}>
              {relationLines.map(line => {
                const a = worldCharacters.find(c => c.id === line.aId);
                const b = worldCharacters.find(c => c.id === line.bId);
                if (!a || !b || a.canvasX === undefined || a.canvasY === undefined || b.canvasX === undefined || b.canvasY === undefined) return null;
                const x1 = a.canvasX + 60, y1 = a.canvasY + 60;
                const x2 = b.canvasX + 60, y2 = b.canvasY + 60;
                return (
                  <g key={line.key}>
                    {/* 連線陰影 (更淡的陰影) */}
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgba(0,0,0,0.04)" strokeWidth="2" transform="translate(1, 1.5)" strokeDasharray="6 3" />
                    {/* 虛線（顏色更深） */}
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--char-ink)" strokeWidth="1.8" opacity={0.9} strokeDasharray="6 3" />

                    {/* 圖釘 (Pushpins - 更深的主色，更淺的陰影) */}
                    <g transform={`translate(${x1}, ${y1})`}>
                      <circle cx="1.5" cy="2" r="4.5" fill="rgba(0,0,0,0.12)" />
                      <circle cx="0" cy="0" r="4.5" fill="#111111" />
                      <circle cx="-1.5" cy="-1.5" r="1.5" fill="#555555" opacity="0.9" />
                    </g>
                    <g transform={`translate(${x2}, ${y2})`}>
                      <circle cx="1.5" cy="2" r="4.5" fill="rgba(0,0,0,0.12)" />
                      <circle cx="0" cy="0" r="4.5" fill="#111111" />
                      <circle cx="-1.5" cy="-1.5" r="1.5" fill="#555555" opacity="0.9" />
                    </g>
                    {/* 關係標籤 */}
                    <foreignObject
                      x={(x1 + x2) / 2 - 100}
                      y={(y1 + y2) / 2 - 15}
                      width={200}
                      height={30}
                      className="overflow-visible pointer-events-none"
                    >
                      <div className="flex items-center justify-center w-full h-full pointer-events-none">
                        <span
                          className={`char-relation-tag bg-[#111111] px-2 py-0.5 text-[11px] text-white border border-[#333333] rounded-[4px] font-bold ${isEditing ? 'cursor-pointer pointer-events-auto hover:bg-[#222222] transition-colors' : 'pointer-events-none'}`}
                          style={{
                            fontFamily: '"Courier New", monospace',
                            boxShadow: '1px 2px 4px rgba(0,0,0,0.06)',
                            transform: 'rotate(-2deg)',
                          }}
                          onClick={isEditing ? () => setPairSheet({ aId: line.aId, bId: line.bId }) : undefined}
                        >
                          {line.labels.join(" / ")}
                        </span>
                      </div>
                    </foreignObject>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Ghost preview following pointer during placement */}
        {placementActive && (
          <div
            className="absolute -translate-x-1/2 -translate-y-1/2 opacity-50 pointer-events-none"
            style={{
              left: ghostPos.x,
              top: ghostPos.y,
              zIndex: 999999,
            }}
          >
            {pendingPlacementChar ? (
              <div className="char-polaroid w-[100px]" style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.2)' }}>
                <div className="char-polaroid-img-wrapper">
                  {pendingPlacementChar.avatar ? (
                    <img src={pendingPlacementChar.avatar} className="char-polaroid-img" alt="" draggable={false} />
                  ) : (
                    <CharAvatarFallback name={pendingPlacementChar.name} size="100%" />
                  )}
                </div>
                <div className="char-polaroid-text ts-10">{pendingPlacementChar.name || "UNNAMED"}</div>
              </div>
            ) : pendingBgType ? (
              <div className="scale-[0.6] origin-center">
                {renderBgContent({ id: `ghost-${pendingBgType}`, type: pendingBgType, x: 0, y: 0, rot: 0, zIndex: 0 })}
              </div>
            ) : null}
          </div>
        )}

        {/* Placement mode banner */}
        {placementActive && (
          <div className="char-placement-hint" style={{ zIndex: 999999 }}>
            <span className="char-placement-hint-finger" aria-hidden="true">👆</span>
            <span>點一下要放的位置</span>
          </div>
        )}

        {/* Trash bin: z-index between normal items and dragged item */}
        <div
          ref={trashBinRef}
          className={`char-trash-bin char-trash-bin-hitbox ${overTrashBin ? 'drag-over' : ''}`}
          style={{
            opacity: isAnyDragging ? 1 : 0,
            transform: overTrashBin ? 'translateX(-50%) translateY(-10px) scale(1.15)' : 'translateX(-50%) scale(1)',
            pointerEvents: isAnyDragging ? 'auto' : 'none',
            zIndex: 500000
          }}
        >
          <IconTrash size={32} />
        </div>

      </div>
      </PageShell>

      {deleteConfirm && (
        <div
          className="modal-overlay"
          style={{ zIndex: 8000000, backdropFilter: "blur(var(--ui-blur-light))" }}
          onClick={() => {
            if (deleteConfirmReady && !deleteBusy) setDeleteConfirm(null);
          }}
        >
          <div className="char-punched-hole-note" onClick={(e) => e.stopPropagation()}>
            <h3>銷燬確認</h3>
            <p>{deleteConfirm.type === "char"
              ? "角色檔案、聯絡人及與該角色的單聊記錄將一併刪除；角色會從群聊成員中移除，但群聊和群聊歷史會保留。此操作無法恢復。"
              : "您確定要丟棄該物件嗎？此操作將永遠無法恢復。"}</p>
            {deleteConfirm.type === "char" ? (
              <DeleteMemoriesOption key={deleteConfirm.id} characterId={deleteConfirm.id} checked={deleteMemories} disabled={deleteBusy} onChange={setDeleteMemories} />
            ) : null}
            <div className="char-punched-hole-btn-group">
              <button
                className="char-punched-hole-btn"
                disabled={!deleteConfirmReady || deleteBusy}
                onClick={() => {
                  if (deleteConfirmReady && !deleteBusy) setDeleteConfirm(null);
                }}
              >駁回申請</button>
              <button className="char-punched-hole-btn danger" disabled={!deleteConfirmReady || deleteBusy} onClick={async () => {
                if (!deleteConfirmReady || deleteBusy) return;
                const target = deleteConfirm;
                setDeleteBusy(true);
                try {
                  if (target.type === 'char') {
                    const removed = await cleanupDeletedCharacter({ id: target.id, name: characters.find(c => c.id === target.id)?.name ?? "" }, deleteMemories);
                    onUpdateChars(characters.filter(c => c.id !== target.id));
                    onNotice?.(removed ? `已銷燬調查檔案和 ${removed} 條記憶，記憶可在記憶庫復原` : "已銷燬調查檔案");
                  } else {
                    onUpdateBgItems((bgItems || []).filter(b => b.id !== target.id));
                    onNotice?.("已銷燬散落物件");
                  }
                  setDeleteConfirm(null);
                } catch (error) {
                  console.error("[Character] delete failed:", error);
                  setDeleteBusy(false);
                  onNotice?.("刪除失敗，請重試");
                }
              }}>{deleteBusy ? "銷燬中…" : "批准銷燬"}</button>
            </div>
          </div>
        </div>
      )}

      {batchUi.dialogs}
      {importError && (
        <ConfirmDialog
          title="匯入失敗"
          message={importError}
          icon={AlertCircle}
          variant="danger"
          confirmLabel="知道了"
          cancelLabel=""
          onConfirm={() => setImportError(null)}
          onCancel={() => setImportError(null)}
        />
      )}

      {/* NPC generator sheet — 目標角色限當前世界，生成的配角落在當前畫布 */}
      {showNpcGen && (
        <NpcGeneratorSheet
          characters={worldCharacters}
          onClose={() => setShowNpcGen(false)}
          onConfirm={handleNpcGenerated}
        />
      )}

      {/* 世界卷宗編輯 */}
      {showWorldEditor && currentGroup && (
        <WorldCaseSheet
          group={currentGroup}
          onRename={name => renameCharacterWorldGroup(currentGroup.id, name)}
          onUpdateDescription={description => updateCharacterWorldDescription(currentGroup.id, description)}
          onDelete={() => {
            deleteCharacterWorldGroup(currentGroup.id);
            setShowWorldEditor(false);
            selectWorld(DEFAULT_CHARACTER_WORLD_ID);
            onNotice("卷宗已刪除，角色並回預設世界");
          }}
          onClose={() => setShowWorldEditor(false)}
        />
      )}

      {/* 新建卷宗 */}
      {showNewWorld && (
        <NewWorldSheet
          onCreate={name => {
            const group = createCharacterWorldGroup(name);
            setShowNewWorld(false);
            selectWorld(group.id);
            onNotice(`已建立卷宗「${group.name}」`);
          }}
          onClose={() => setShowNewWorld(false)}
        />
      )}

      {/* 拉線：關係標籤輸入 */}
      {linkTo && currentGroup && (
        <RelationLinkDialog
          fromName={nameById.get(linkTo.fromId) ?? "?"}
          toName={nameById.get(linkTo.toId) ?? "?"}
          onConfirm={label => {
            addCharacterWorldRelation(currentGroup.id, linkTo.fromId, linkTo.toId, label);
            setLinkTo(null);
          }}
          onCancel={() => setLinkTo(null)}
        />
      )}

      {/* 關係細目：逐條剪斷 */}
      {pairSheet && currentGroup && (
        <RelationPairSheet
          relations={(currentGroup.relations ?? []).filter(r =>
            (r.fromCharacterId === pairSheet.aId && r.toCharacterId === pairSheet.bId)
            || (r.fromCharacterId === pairSheet.bId && r.toCharacterId === pairSheet.aId)
          )}
          nameById={nameById}
          onDelete={relationId => deleteCharacterWorldRelation(currentGroup.id, relationId)}
          onClose={() => setPairSheet(null)}
        />
      )}

      {/* Style picker popup */}
      {showStylePicker && (
        <div
          className="absolute inset-0 bg-black/50 flex flex-col items-center justify-end pb-[120px] px-4"
          style={{ zIndex: 9999999 }}
          onClick={() => setShowStylePicker(false)}
        >
          <div className="relative w-full max-w-[280px]" onClick={e => e.stopPropagation()}>
            {/* Back paper layer */}
            <div className="absolute rounded-[2px]" style={{
              top: 6, left: 4, right: -6, bottom: -4,
              background: 'var(--c-input)', border: '1px solid var(--ui-hairline)',
              transform: 'rotate(2.5deg)',
              boxShadow: '3px 4px 10px rgba(0,0,0,0.18)'
            }} />
            {/* Main paper */}
            <div
              className="relative w-full rounded-[2px]"
              style={{
                background: 'var(--c-panel)',
                padding: '18px 12px 14px',
                boxShadow: 'var(--ui-shadow-panel)',
                border: '1px solid var(--ui-hairline)',
                fontFamily: 'inherit',
                transform: 'rotate(-1.5deg)'
              }}
            >
              {/* tape decoration on top */}
              <div className="absolute rounded-[1px]" style={{ top: -6, left: '50%', marginLeft: -18, width: 36, height: 12, background: 'rgba(255,255,255,0.55)', transform: 'rotate(1deg)' }} />
              <div className="text-center ts-12 font-bold text-[var(--char-ink)] mb-3 tracking-[1px] uppercase">Select Format</div>
              <div className="flex gap-1.5 justify-center flex-wrap">
                {[
                  { label: '正方', cls: 'ratio-square' },
                  { label: '豎版', cls: 'ratio-portrait' },
                  { label: '橫版', cls: 'ratio-landscape' },
                  { label: '16:9', cls: 'ratio-16-9' },
                  { label: '9:16', cls: 'ratio-9-16' },
                ].map((style, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      pendingStyleRef.current = idx;
                      setShowStylePicker(false);
                      if (pendingActionRef.current === 'import') {
                        fileRef.current?.click();
                      } else {
                        onCreate(idx);
                      }
                    }}
                    className="char-format-choice"
                  >
                    <div
                      className={`char-polaroid ${style.cls} w-9 pointer-events-none relative`}
                      style={{ padding: '2px 2px 8px', boxShadow: '0 1px 2px rgba(0,0,0,0.12)' }}
                    >
                      <div className="char-polaroid-img-wrapper bg-[#ddd]" />
                    </div>
                    <div className="ts-11 text-[var(--c-text)] font-semibold" style={{ fontFamily: 'inherit' }}>{style.label}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Props picker popup */}
      {isPropsMenuOpen && (
        <div
          className="absolute inset-0 bg-black/50 flex flex-col items-center justify-end pb-[120px] px-4"
          style={{ zIndex: 9999999 }}
          onClick={() => setIsPropsMenuOpen(false)}
        >
          <div className="relative w-full max-w-[320px]" onClick={e => e.stopPropagation()}>
            {/* Back paper layer */}
            <div className="absolute rounded-[2px]" style={{
              top: 5, left: 3, right: -5, bottom: -3,
              background: 'var(--c-input)', border: '1px solid var(--ui-hairline)',
              transform: 'rotate(2deg)',
              boxShadow: '3px 4px 10px rgba(0,0,0,0.18)'
            }} />
            {/* Main paper */}
            <div
              className="relative w-full rounded-[2px]"
              style={{
                background: 'var(--c-panel)',
                padding: '18px 10px 14px',
                boxShadow: 'var(--ui-shadow-panel)',
                border: '1px solid var(--ui-hairline)',
                fontFamily: 'inherit',
                transform: 'rotate(-1deg)'
              }}
            >
              <div className="absolute rounded-[1px]" style={{ top: -6, left: '50%', marginLeft: -18, width: 36, height: 12, background: 'rgba(255,255,255,0.55)', transform: 'rotate(0.5deg)' }} />
              <div className="text-center ts-12 font-bold text-[var(--char-ink)] mb-3 tracking-[1px] uppercase">Add Props</div>
              <div className="flex gap-1.5 justify-center flex-wrap">
                {([
                  { type: 'a4' as const, label: '檔案', w: 200, h: 280, scale: 0.16 },
                  { type: 'yellow-note' as const, label: '便籤', w: 110, h: 80, scale: 0.28 },
                  { type: 'blue-note' as const, label: '傳票', w: 120, h: 90, scale: 0.26 },
                  { type: 'torn' as const, label: '碎片', w: 130, h: 70, scale: 0.24 },
                  { type: 'grid' as const, label: '網格', w: 150, h: 100, scale: 0.21 },
                  { type: 'scrap' as const, label: '燒紙', w: 140, h: 50, scale: 0.24 },
                ]).map((item) => (
                  <button
                    key={item.type}
                    onClick={() => handleAddBgItem(item.type)}
                    className="char-format-choice"
                  >
                    {/* Scaled real prop preview */}
                    <div className="overflow-hidden relative rounded-[1px]" style={{
                      width: item.w * item.scale, height: item.h * item.scale,
                    }}>
                      <div className="pointer-events-none" style={{
                        transform: `scale(${item.scale})`, transformOrigin: 'top left',
                        width: item.w, height: item.h,
                      }}>
                        <div className={`char-bg-item relative ${item.type === 'a4' ? 'char-paper-a4' :
                          (item.type === 'yellow-note' || item.type === 'blue-note') ? 'char-sticky-note' :
                              item.type === 'torn' ? 'char-paper-torn' :
                                item.type === 'grid' ? 'char-paper-grid' :
                                  'char-paper-scrap'
                          }`} {...(item.type === 'yellow-note' ? { "data-color": "yellow" } : item.type === 'blue-note' ? { "data-color": "blue" } : {})} style={{ width: item.w, height: item.h }}>
                          {renderBgContent({ id: `preview-${item.type}`, type: item.type, x: 0, y: 0, rot: 0, zIndex: 1 }).props.children}
                        </div>
                      </div>
                    </div>
                    <div className="ts-11 text-[var(--c-text)] font-semibold">{item.label}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 轉移世界 Modal */}
      {activeMoveChar && (
        <div className="modal-overlay" data-ui="modal" onPointerDown={() => setActiveMoveChar(null)}>
          <div className="modal-dialog" data-ui="modal-dialog" onPointerDown={(e) => e.stopPropagation()} style={{ padding: 0, overflow: 'hidden' }}>
            <div className="modal-header" data-ui="modal-header" style={{ padding: '20px 20px 10px' }}>
              <h3 className="modal-title" style={{ margin: 0, fontSize: '16px' }}>轉移到其他卷宗</h3>
            </div>
            <div role="listbox" style={{ maxHeight: '40dvh', padding: '10px 16px', overflowY: 'auto' }}>
              {worldGroups.filter(g => g.id !== currentWorldId).map(group => (
                <button
                  key={group.id}
                  type="button"
                  className="char-move-option"
                  onClick={() => {
                    moveCharacterToWorld(activeMoveChar.id, group.id);
                    setActiveMoveChar(null);
                  }}
                  role="option"
                >
                  {group.name}
                </button>
              ))}
              {worldGroups.filter(g => g.id !== currentWorldId).length === 0 && (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--c-text)' }}>沒有其他卷宗可供轉移</div>
              )}
            </div>
            <div className="modal-footer" data-ui="modal-footer" style={{ padding: '10px 20px 20px' }}>
              <button className="ui-btn ui-btn-outline" style={{ width: '100%' }} onClick={() => setActiveMoveChar(null)}>取消</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Draggable 元件封裝 ───────────────────────────────────

function DraggableNode({
  id, x, y, rot, zIndex, children, onDragEnd, onClick, className, w, isEditing, onDeleteIntent,
  trashBinRef, onDragActiveChange, onOverTrashChange, zoom = 1, pinchRef,
  onEditTap, onDragMoveAt, onDropAt, use2dTransform = false
}: {
  id: string; x: number; y: number; rot: number; zIndex: number;
  children: React.ReactNode;
  onDragEnd: (id: string, newX: number, newY: number) => void;
  onClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  className?: string; w?: number | string; isEditing?: boolean;
  onDeleteIntent?: (id: string) => void;
  trashBinRef?: React.RefObject<HTMLDivElement | null>;
  onDragActiveChange?: (active: boolean) => void;
  onOverTrashChange?: (over: boolean) => void;
  zoom?: number;
  pinchRef?: React.RefObject<PinchState | null>;
  /** 編輯模式下的「點按」（無位移的 tap）——用於拉線選點 */
  onEditTap?: (id: string) => void;
  /** 拖動過程中上報指標螢幕座標——用於世界 tab 懸停高亮 */
  onDragMoveAt?: (clientX: number, clientY: number) => void;
  /** 鬆手時的落點處理；返回 true 表示已被消費（如歸檔進其他世界），位置回彈 */
  onDropAt?: (id: string, clientX: number, clientY: number) => boolean;
  /** 使用二維位移，避免 3D 合成導致檔案牆圖片重取樣模糊 */
  use2dTransform?: boolean;
}) {
  const [pos, setPos] = useState({ x, y });
  const [isDragging, setIsDragging] = useState(false);
  const dragStart = useRef({ cx: 0, cy: 0, startX: 0, startY: 0, moved: false });

  useEffect(() => { setPos({ x, y }); }, [x, y]);
  useEffect(() => {
    dragStart.current.moved = false;
  }, [isEditing]);

  function handlePointerDown(e: React.PointerEvent) {
    if (pinchRef?.current) return;
    if (!isEditing && onClick) {
      // Non-edit mode: let click through for card open
      return;
    }
    if (!isEditing) return;
    if ((e.target as HTMLElement).tagName.toLowerCase() === 'button') return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { cx: e.clientX, cy: e.clientY, startX: pos.x, startY: pos.y, moved: false };
    setIsDragging(true);
    onDragActiveChange?.(true);
  }
  function isPointerOverTrash(cx: number, cy: number): boolean {
    if (!trashBinRef?.current) return false;
    const rect = trashBinRef.current.getBoundingClientRect();
    return cx >= rect.left && cx <= rect.right && cy >= rect.top && cy <= rect.bottom;
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (pinchRef?.current) {
      if (isDragging) {
        setIsDragging(false);
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        onDragActiveChange?.(false);
        onOverTrashChange?.(false);
        (e.currentTarget as HTMLElement).classList.remove('drag-over-trash');
      }
      return;
    }
    if (!isDragging) return;
    const dx = (e.clientX - dragStart.current.cx) / zoom;
    const dy = (e.clientY - dragStart.current.cy) / zoom;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      dragStart.current.moved = true;
    }
    setPos({ x: dragStart.current.startX + dx, y: dragStart.current.startY + dy });
    onDragMoveAt?.(e.clientX, e.clientY);
    if (typeof document !== 'undefined') {
      const overTrash = isPointerOverTrash(e.clientX, e.clientY);
      onOverTrashChange?.(overTrash);
      // Visual feedback on the dragged item itself
      if (overTrash) {
        (e.currentTarget as HTMLElement).classList.add('drag-over-trash');
      } else {
        (e.currentTarget as HTMLElement).classList.remove('drag-over-trash');
      }
    }
  }
  function handlePointerUp(e: React.PointerEvent) {
    if (!isDragging) return;
    setIsDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (typeof document !== 'undefined') {
      onDragActiveChange?.(false);
      onOverTrashChange?.(false);
      (e.currentTarget as HTMLElement).classList.remove('drag-over-trash');

      if (isPointerOverTrash(e.clientX, e.clientY) && onDeleteIntent) {
        onDeleteIntent(id);
        setPos({ x: dragStart.current.startX, y: dragStart.current.startY });
        return;
      }
      // 落點被外部消費（如拖到世界 tab 上歸檔）→ 位置回彈，不落座標
      if (dragStart.current.moved && onDropAt?.(id, e.clientX, e.clientY)) {
        setPos({ x: dragStart.current.startX, y: dragStart.current.startY });
        return;
      }
    }
    onDragEnd(id, pos.x, pos.y);
  }
  function handlePointerCancel(e: React.PointerEvent) {
    if (!isDragging) return;
    setIsDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (typeof document !== 'undefined') {
      onDragActiveChange?.(false);
      onOverTrashChange?.(false);
    }
    onDragEnd(id, pos.x, pos.y);
  }

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (dragStart.current.moved) {
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if ((e.target as HTMLElement).closest('.char-polaroid-menu-btn')) {
      return;
    }
    if (isEditing) {
      e.stopPropagation();
      e.preventDefault();
      // 編輯模式下無位移的點按 → 拉線選點
      if (onEditTap) onEditTap(id);
      return;
    }
    if (onClick) onClick(e);
  }

  return (
    <div
      className={`${className || ''} absolute left-0 top-0 select-none`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClickCapture={handleClick}
      style={{
        width: w,
        transform: use2dTransform
          ? `translate(${pos.x}px, ${pos.y}px) rotate(${rot}deg)`
          : `translate3d(${pos.x}px, ${pos.y}px, 0) rotate(${rot}deg)`,
        zIndex: isDragging ? 9999999 : zIndex,
        cursor: isDragging ? 'grabbing' : 'grab',
        touchAction: 'none',
        WebkitUserSelect: 'none'
      }}
    >
      {children}
    </div>
  )
}


// ── 絕密檔案檢視（詳情頁面） ─────────────────────────────────────────

function CharArchiveView({
  char,
  isEditing = false,
  isExisting = false,
  onBack,
  onEdit,
  onCancelEdit,
  onSave,
  onRestoreVersion,
  onDelete,
  onExportJson,
  onExportPng,
  onNotice = () => { },
  onOpenRelated,
  dummy,
}: {
  onOpenRelated?: (target: "realworld" | "binding" | "chatinfo" | "worldbook") => void;
  char: Character;
  isEditing?: boolean;
  isExisting?: boolean;
  onBack: () => void;
  onEdit: () => void;
  onCancelEdit?: () => void;
  onSave?: (data: CharacterImportData, createVersion: boolean) => void;
  onRestoreVersion?: (version: CharacterVersion) => void;
  onDelete: (withMemories: boolean) => void | Promise<void>;
  onExportJson: () => void;
  onExportPng: () => Promise<void>;
  onNotice?: (text: string) => void;
  dummy?: boolean;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteMemories, setDeleteMemories] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState<"back" | "cancel" | null>(null);
  const [showSaveVersionConfirm, setShowSaveVersionConfirm] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<CharacterVersion[]>([]);
  const [restoreTarget, setRestoreTarget] = useState<CharacterVersion | null>(null);
  const [deleteVersionTarget, setDeleteVersionTarget] = useState<CharacterVersion | null>(null);
  const [name, setName] = useState(char.name || "");
  const [persona, setPersona] = useState(char.persona || "");
  const [personality, setPersonality] = useState(char.personality || "");
  const [briefPersona, setBriefPersona] = useState(char.briefPersona || "");
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefError, setBriefError] = useState("");
  const [timeZone, setTimeZone] = useState(char.timeZone || "");
  // 已存在的角色：時區只在「現實世界 → 角色」改，這裡只顯示、點了過去
  const timeZoneOwnedByRealWorld = isExisting && !dummy && Boolean(onOpenRelated);
  const [tags, setTags] = useState<string[]>(char.tags || []);
  const [tagInput, setTagInput] = useState("");
  const [showTimeZonePicker, setShowTimeZonePicker] = useState(false);
  const [timeZoneSearch, setTimeZoneSearch] = useState(char.timeZone || "");
  const [avatar, setAvatar] = useState<string | null>(char.avatar || null);
  const [polaroidStyle, setPolaroidStyle] = useState(char.polaroidStyle ?? 0);
  const [polaroidSize, setPolaroidSize] = useState<Character["polaroidSize"]>(char.polaroidSize ?? "random");
  const [polaroidImageX, setPolaroidImageX] = useState(char.polaroidImageX ?? 50);
  const [polaroidImageY, setPolaroidImageY] = useState(char.polaroidImageY ?? 50);
  const [polaroidImageZoom, setPolaroidImageZoom] = useState(char.polaroidImageZoom ?? 1);
  const previewPointers = useRef(new Map<number, { x: number; y: number }>());
  const previewGesture = useRef<{ distance: number; zoom: number } | null>(null);
  const previewImageState = useRef({ x: polaroidImageX, y: polaroidImageY, zoom: polaroidImageZoom });
  const previewRef = useRef<HTMLDivElement>(null);
  const previewImageRef = useRef<HTMLImageElement>(null);
  const [previewImageNaturalSize, setPreviewImageNaturalSize] = useState({ width: 0, height: 0 });
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Ctrl+滾輪縮放：React 把 wheel 註冊成被動監聽，onWheel 裡 preventDefault 不生效，
  // 頁面會跟著一起縮放。這裡掛原生非被動監聽。
  useEffect(() => {
    const element = previewRef.current;
    if (!element) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const zoom = clampCharacterImageValue(previewImageState.current.zoom - e.deltaY * 0.005, 1, 3, 1);
      previewImageState.current.zoom = zoom;
      setPolaroidImageZoom(zoom);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [isEditing]);

  useLayoutEffect(() => {
    setPreviewImageNaturalSize({ width: 0, height: 0 });
    const image = previewImageRef.current;
    if (avatar && image?.complete && image.naturalWidth > 0 && image.naturalHeight > 0) {
      setPreviewImageNaturalSize({ width: image.naturalWidth, height: image.naturalHeight });
    }
  }, [isEditing, avatar, polaroidStyle]);

  // Send mascot page context (on mount + field changes)
  useEffect(() => {
    notifyMascotPageContext({
      page: "character",
      mode: isEditing ? "editing" : "viewing",
      label: `角色編輯 · ${name || "新角色"}`,
      fields: {
        _characterId: char.id || "",
        name,
        persona,
        personality,
        timeZone,
      },
    });
  }, [isEditing, name, persona, personality, timeZone, char.id]);

  // Listen for mascot fill events (unified)
  useEffect(() => {
    const onFill = (e: Event) => {
      const { field, value } = (e as CustomEvent).detail;
      if (field === "name") setName(value);
      else if (field === "persona") setPersona(value);
      else if (field === "personality") setPersonality(value);
      else if (field === "timeZone") {
        setTimeZone(value);
        setTimeZoneSearch(value);
      }
    };
    window.addEventListener("mascot-fill-field", onFill);
    return () => window.removeEventListener("mascot-fill-field", onFill);
  }, []);

  // Reset mascot context on unmount
  useEffect(() => {
    return () => {
      notifyMascotPageContext({ page: "desktop", mode: "idle", label: "桌面", fields: {} });
    };
  }, []);

  // Dirty check — compare current edit state vs original char
  function isDirty(): boolean {
    if (!isEditing) return false;
    if (name !== (char.name || "")) return true;
    if (persona !== (char.persona || "")) return true;
    if (personality !== (char.personality || "")) return true;
    if (briefPersona !== (char.briefPersona || "")) return true;
    if (timeZone !== (char.timeZone || "")) return true;
    if (avatar !== (char.avatar || null)) return true;
    if (polaroidStyle !== (char.polaroidStyle ?? 0)) return true;
    if (polaroidSize !== (char.polaroidSize ?? "random")) return true;
    if (polaroidImageX !== (char.polaroidImageX ?? 50)) return true;
    if (polaroidImageY !== (char.polaroidImageY ?? 50)) return true;
    if (polaroidImageZoom !== (char.polaroidImageZoom ?? 1)) return true;
    const origTags = char.tags || [];
    if (tags.length !== origTags.length || tags.some((t, i) => t !== origTags[i])) return true;
    return false;
  }

  function handleBack() {
    if (isDirty()) {
      setShowUnsavedConfirm("back");
    } else {
      onBack();
    }
  }

  useEffect(() => {
    if (!isEditing) {
      setName(char.name || "");
      setPersona(char.persona || "");
      setPersonality(char.personality || "");
      setBriefPersona(char.briefPersona || "");
      setBriefError("");
      setTimeZone(char.timeZone || "");
      setTimeZoneSearch(char.timeZone || "");
      setShowTimeZonePicker(false);
      setTags(char.tags || []);
      setAvatar(char.avatar || null);
      setPolaroidStyle(char.polaroidStyle ?? 0);
      setPolaroidSize(char.polaroidSize ?? "random");
      setPolaroidImageX(char.polaroidImageX ?? 50);
      setPolaroidImageY(char.polaroidImageY ?? 50);
      setPolaroidImageZoom(char.polaroidImageZoom ?? 1);
      previewImageState.current = {
        x: char.polaroidImageX ?? 50,
        y: char.polaroidImageY ?? 50,
        zoom: char.polaroidImageZoom ?? 1,
      };
    }
  }, [isEditing, char]);

  async function handleAvatarFile(file: File) {
    setAvatarBusy(true);
    try {
      const url = await fileToDataUrl(file, {
        maxSize: 1280,
        quality: 0.86,
        maxBytes: CHARACTER_AVATAR_MAX_BYTES,
        fallbacks: CHARACTER_AVATAR_COMPRESSION_FALLBACKS,
      });
      setAvatar(url);
    } catch (error) {
      console.error("Failed to optimize character avatar", error);
      onNotice(error instanceof Error ? error.message : "圖片處理失敗，請更換圖片");
    } finally {
      setAvatarBusy(false);
    }
  }

  function handleAvatarUrl() {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setAvatar(trimmed);
    setShowUrlInput(false);
    setUrlInput("");
  }

  function handleAddTag() {
    const t = tagInput.trim();
    if (!t) return;
    const split = t.split(/[,，]/).map(x => x.trim()).filter(Boolean);
    const newTags = Array.from(new Set([...tags, ...split]));
    setTags(newTags);
    setTagInput("");
  }

  function commitSave(createVersion: boolean) {
    // 已存在的角色時區改在「現實世界」設定，這裡存檔時沿用最新的值，不蓋回舊的
    const trimmedTimeZone = (timeZoneOwnedByRealWorld ? (loadCharacters().find(c => c.id === char.id)?.timeZone ?? "") : timeZone).trim();
    const normalizedTimeZone = trimmedTimeZone ? normalizeTimeZone(trimmedTimeZone) : undefined;
    if (onSave) {
      const trimmedBrief = briefPersona.trim();
      onSave({
        name: name.trim() || char.name || "UNNAMED",
        persona,
        personality: personality.trim() || undefined,
        briefPersona: trimmedBrief || undefined,
        // 簡介變動才重新整理時間戳；未動則保留原值（供「設定已更新」過期提示判斷）
        briefPersonaUpdatedAt: trimmedBrief
          ? (trimmedBrief !== (char.briefPersona || "").trim() ? new Date().toISOString() : char.briefPersonaUpdatedAt)
          : undefined,
        timeZone: normalizedTimeZone,
        tags,
        avatar: avatar ?? null,
        polaroidStyle,
        polaroidSize,
        polaroidImageX: clampCharacterImageValue(polaroidImageX, 0, 100, 50),
        polaroidImageY: clampCharacterImageValue(polaroidImageY, 0, 100, 50),
        polaroidImageZoom: clampCharacterImageValue(polaroidImageZoom, 1, 3, 1),
      }, createVersion);
    }
  }

  function handleSave() {
    if (!name.trim()) {
      onNotice("先幫角色取個名字");
      return;
    }
    if (isExisting) {
      setShowSaveVersionConfirm(true);
    } else {
      commitSave(false);
    }
  }

  function openVersionHistory() {
    setVersions(loadCharacterVersions(char.id));
    setShowVersions(true);
  }

  function removeVersion(version: CharacterVersion) {
    deleteCharacterVersion(char.id, version.id);
    setVersions(loadCharacterVersions(char.id));
    setDeleteVersionTarget(null);
  }

  async function handleGenerateBrief() {
    if (briefBusy) return;
    setBriefBusy(true);
    setBriefError("");
    try {
      const text = await generateBriefPersonaText({
        ...char,
        name: name.trim() || char.name || "未命名角色",
        persona,
        personality: personality.trim() || undefined,
      });
      setBriefPersona(text);
    } catch (error) {
      setBriefError(error instanceof Error ? error.message : String(error));
    } finally {
      setBriefBusy(false);
    }
  }

  // Helper limits
  const personaText = persona || "NO DATA AVAILABLE.";
  const timeZoneOptions = getCharacterTimeZoneOptions(timeZone || timeZoneSearch);
  const timeZoneQuery = timeZoneSearch.trim().toLowerCase();
  const matchedTimeZoneOptions = timeZoneQuery
    ? timeZoneOptions.filter(option => option.toLowerCase().includes(timeZoneQuery))
    : timeZoneOptions;
  const filteredTimeZoneOptions = matchedTimeZoneOptions.slice(0, 80);
  const hasMoreTimeZoneOptions = matchedTimeZoneOptions.length > filteredTimeZoneOptions.length;

  function openTimeZonePicker() {
    setTimeZoneSearch(timeZone);
    setShowTimeZonePicker(true);
  }

  function closeTimeZonePicker() {
    setShowTimeZonePicker(false);
  }

  function selectTimeZoneOption(option: string) {
    setTimeZone(option);
    setTimeZoneSearch(option);
    setShowTimeZonePicker(false);
  }

  function applyTimeZoneSearch() {
    setTimeZone(timeZoneSearch.trim());
    setShowTimeZonePicker(false);
  }

  function clearTimeZone() {
    setTimeZone("");
    setTimeZoneSearch("");
    setShowTimeZonePicker(false);
  }

  function handlePreviewPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    previewPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (previewPointers.current.size === 2) {
      const [first, second] = Array.from(previewPointers.current.values());
      previewGesture.current = {
        distance: Math.hypot(second.x - first.x, second.y - first.y),
        zoom: previewImageState.current.zoom,
      };
    }
  }

  function handlePreviewPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!previewPointers.current.has(e.pointerId)) return;
    e.preventDefault();
    const previous = previewPointers.current.get(e.pointerId);
    previewPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const points = Array.from(previewPointers.current.values());
    if (points.length >= 2 && previewGesture.current) {
      const distance = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
      if (previewGesture.current.distance > 0) {
        const zoom = clampCharacterImageValue(
          previewGesture.current.zoom * distance / previewGesture.current.distance,
          1,
          3,
          1,
        );
        previewImageState.current.zoom = zoom;
        setPolaroidImageZoom(zoom);
      }
      return;
    }
    if (points.length === 1 && previous) {
      const rect = e.currentTarget.getBoundingClientRect();
      const dx = e.clientX - previous.x;
      const dy = e.clientY - previous.y;
      const previewRect = previewRef.current?.getBoundingClientRect();
      const limit = getCharacterImagePositionLimit(
        previewImageState.current.zoom,
        previewImageNaturalSize.width,
        previewImageNaturalSize.height,
        previewRect?.width || 0,
        previewRect?.height || 0,
      );
      const x = clampCharacterImageValue(previewImageState.current.x + (dx / rect.width) * 100, 50 - limit.x, 50 + limit.x, 50);
      const y = clampCharacterImageValue(previewImageState.current.y + (dy / rect.height) * 100, 50 - limit.y, 50 + limit.y, 50);
      previewImageState.current.x = x;
      previewImageState.current.y = y;
      setPolaroidImageX(x);
      setPolaroidImageY(y);
    }
  }

  function handlePreviewPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    previewPointers.current.delete(e.pointerId);
    previewGesture.current = null;
  }

  const archiveFrame = (
      <div className="char-archive-frame" data-editing={isEditing}>
        <section className="char-profile">
          <div className="char-archive-body">
            <div className="char-archive-left">
              <div
                className="char-archive-photo relative"
                role={isEditing ? "button" : undefined}
                aria-label={isEditing ? "更換照片" : undefined}
                tabIndex={isEditing ? 0 : undefined}
                onKeyDown={event => {
                  if (isEditing && !avatarBusy && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    fileRef.current?.click();
                  }
                }}
                style={{ cursor: avatarBusy ? "wait" : isEditing ? "pointer" : "default" }}
                onClick={() => {
                  if (isEditing && !avatarBusy) {
                    fileRef.current?.click();
                  }
                }}
              >
                {avatar ? (
                  <img src={avatar} alt="Avatar" />
                ) : (
                  // 編輯時蓋著「換照片」，底下不再疊首字
                  <CharAvatarFallback name={isEditing ? " " : name || char.name} size="100%" />
                )}
                {isEditing && (
                  <div className="absolute inset-0 bg-black/30 flex flex-col items-center justify-center pointer-events-none text-white">
                    <IconCamera size={24} />
                    <span className="ts-10 mt-1">{avatarBusy ? "Optimizing..." : "Change Photo"}</span>
                  </div>
                )}
              </div>

              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                disabled={avatarBusy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) await handleAvatarFile(file);
                  e.target.value = "";
                }}
              />
              {isEditing && (
                <div className="mt-2 flex flex-col gap-1 w-full justify-center">
                  <button
                    className="char-url-toggle" aria-expanded={showUrlInput}
                    onClick={() => setShowUrlInput((v) => !v)}
                  >
                    Use IMG URL
                  </button>
                  {showUrlInput && (
                    <div className="flex gap-1 mt-1">
                      <input
                        className="flex-1 ts-10 p-1 border border-[var(--c-input-border)] rounded w-full min-w-0"
                        placeholder="Image URL..."
                        value={urlInput}
                        onChange={(e) => setUrlInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleAvatarUrl();
                        }}
                      />
                      <button
                        className="char-add-tag"
                        onClick={handleAvatarUrl}
                      >OK</button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="char-archive-right flex-1 flex flex-col">

              <div className="char-archive-name-box">
                <span className="ts-8 text-[var(--c-text)] font-mono block mb-0.5">TARGET NAME / CODENAME</span>
                {isEditing ? (
                  <input
                    className="char-archive-input ts-20 font-black w-full text-left bg-[var(--c-input)]/50 border border-dashed border-[#666] font-inherit tracking-[1px]"
                    placeholder="Name or Codename"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    style={{
                      padding: "2px 4px",
                    }}
                  />
                ) : (
                  <h2 className="whitespace-pre-wrap break-words ts-20 font-black m-0 tracking-[1px]">
                    {name || "UNNAMED"}
                  </h2>
                )}
              </div>

              <div className="char-archive-row">
                <div className="char-archive-cell char-status">
                  <span className="char-archive-label">狀態</span>
                  <span className="char-archive-val">{isEditing ? "EDITING" : "ACTIVE"}</span>
                </div>
                <div className="char-archive-cell char-account">
                  <span className="char-archive-label">帳號</span>
                  <span className="char-archive-val select-text cursor-text tracking-[-0.5px]">
                    {char.wechatID || "N/A"}
                  </span>
                </div>
                <div className="char-archive-cell">
                  <span className="char-archive-label">更新</span>
                  <span className="char-archive-val">{char.updatedAt ? new Date(char.updatedAt).toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" }) : "N/A"}</span>
                </div>
              </div>

            </div>
          </div>

          <div className="char-archive-row">
            <div className="char-archive-cell" style={{ flex: 1.8 }}>
              <span className="char-archive-label">標籤</span>
              <div className="flex flex-wrap gap-2">
                {tags.map((t, i) => (
                  <div key={i} className="char-archive-tag">
                    {t}
                    {isEditing && (
                      <button
                        onClick={() => setTags(tags.filter((_, idx) => idx !== i))}
                        aria-label={`移除標籤 ${t}`}
                        className="bg-none border-none ml-1 cursor-pointer opacity-60 ts-12 p-0"
                      >×</button>
                    )}
                  </div>
                ))}
                {tags.length === 0 && !isEditing && (
                  <span className="char-archive-val opacity-50">N/A</span>
                )}
                {isEditing && (
                  <div className="flex gap-1 w-full mt-1">
                    <input
                      className="char-archive-tag-input flex-1 min-w-0"
                      value={tagInput}
                      onChange={e => setTagInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddTag(); } }}
                      placeholder="Add tag..."
                    />
                    <button onClick={handleAddTag} className="char-add-tag">ADD</button>
                  </div>
                )}
              </div>
            </div>
            <div className="char-archive-cell" style={{ flex: 1.2 }}>
              <span className="char-archive-label">時區</span>
              {timeZoneOwnedByRealWorld ? (
                isEditing
                  ? <span className="char-archive-val">{timeZone || "SYSTEM"}</span>
                  : <button type="button" className="char-archive-val char-timezone-link" onClick={() => onOpenRelated?.("realworld")}>{timeZone || "SYSTEM"} ›</button>
              ) : isEditing ? (
                <div className="char-timezone-picker">
                  <button
                    type="button"
                    className="char-timezone-trigger"
                    onClick={openTimeZonePicker}
                  >
                    {timeZone || "SYSTEM"}
                  </button>
                </div>
              ) : (
                <span className="char-archive-val">{timeZone || "SYSTEM"}</span>
              )}
            </div>
          </div>

          <div className="char-archive-header">
            <div>
              <div className="char-archive-title">{isEditing ? "EDITING ARCHIVE" : "ARCHIVAL\nINFORMATION"}</div>
              <div className="char-archive-subtitle">THE INTELLIGENCE DATABASE</div>
            </div>
            <div className="char-file-mark">
              <div className="char-archive-stamp">CLASSIFIED</div>
              <div className="char-archive-id">ID: {char.id.slice(0, 8).toUpperCase()}</div>
            </div>
          </div>
        </section>

        {isEditing && (
          <div className="char-wall-settings">
            <div className="char-wall-settings-options">
              <div>
                <div className="char-wall-settings-label">PHOTO WALL RATIO</div>
                <div className="char-wall-settings-row">
                  {POLAROID_RATIOS.map((ratio, index) => (
                    <button
                      key={ratio.label}
                      type="button"
                      aria-pressed={polaroidStyle === index}
                      className={`char-wall-option ${polaroidStyle === index ? "is-active" : ""}`}
                      onClick={() => setPolaroidStyle(index)}
                    >
                      {ratio.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="char-wall-settings-label">CARD SIZE</div>
                <div className="char-wall-settings-row">
                  {([
                    ["random", "隨機"],
                    ["small", "小"],
                    ["medium", "中"],
                    ["large", "大"],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={polaroidSize === value}
                      className={`char-wall-option ${polaroidSize === value ? "is-active" : ""}`}
                      onClick={() => setPolaroidSize(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div
              ref={previewRef}
              className={`char-wall-preview ${POLAROID_RATIOS[polaroidStyle % POLAROID_RATIOS.length].className}`}
              onPointerDown={handlePreviewPointerDown}
              onPointerMove={handlePreviewPointerMove}
              onPointerUp={handlePreviewPointerUp}
              onPointerCancel={handlePreviewPointerUp}
              aria-label="照片牆頭像取景預覽，可拖動或雙指縮放"
            >
              {avatar ? (
                <img
                  ref={previewImageRef}
                  key={`${char.id}-${avatar}-${polaroidStyle}`}
                  src={avatar}
                  alt="照片牆頭像預覽"
                  draggable={false}
                  onLoad={(event) => {
                    setPreviewImageNaturalSize({
                      width: event.currentTarget.naturalWidth,
                      height: event.currentTarget.naturalHeight,
                    });
                  }}
                  style={{
                    position: "static",
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    objectPosition: `${100 - polaroidImageX}% ${100 - polaroidImageY}%`,
                    transform: `scale(${polaroidImageZoom})`,
                  }}
                />
              ) : (
                <CharAvatarFallback name={name || char.name} size="100%" />
              )}
            </div>
          </div>
        )}

        {/* Persona Section (Full Width) */}
        <div className="char-archive-text-section border-b-0">
          <div className="char-log-entry mb-4">
            <div className="char-log-entry-header">
              <span>PERSONA / TRAITS</span>
            </div>
            {isEditing ? (
              <AutoResizingTextarea
                value={persona}
                onChange={setPersona}
                placeholder="Describe background, personality..."
                minHeight={120}
                style={{
                  width: "100%", background: "color-mix(in srgb, var(--c-input) 50%, transparent)",
                  border: "1px dashed #666", padding: 8, fontSize: "calc(12px*var(--app-text-scale,1))", lineHeight: 1.5,
                  fontFamily: "inherit", marginTop: 8
                }}
              />
            ) : (
              <p className="char-archive-p whitespace-pre-wrap break-words">{personaText}</p>
            )}
          </div>

          {/* Personality — shown when editing or when has content */}
          {(isEditing || personality.trim()) && (
            <div className="char-log-entry mb-4 border-t border-dashed border-[#999] pt-3">
              <div className="char-log-entry-header">
                <span>PERSONALITY</span>
              </div>
              {isEditing ? (
                <AutoResizingTextarea
                  value={personality}
                  onChange={setPersonality}
                  placeholder="Character personality traits..."
                  minHeight={60}
                  style={{
                    width: "100%", background: "color-mix(in srgb, var(--c-input) 50%, transparent)",
                    border: "1px dashed #666", padding: 8, fontSize: "calc(12px*var(--app-text-scale,1))", lineHeight: 1.5,
                    fontFamily: "inherit", marginTop: 8
                  }}
                />
              ) : (
                <p className="char-archive-p whitespace-pre-wrap break-words">{personality}</p>
              )}
            </div>
          )}

          {/* 簡量人設 — 注入到同世界有關係角色的上下文，防對方 OOC */}
          {(isEditing || briefPersona.trim()) && (
            <div className="char-log-entry mb-4 border-t border-dashed border-[#999] pt-3">
              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <span className="char-log-entry-header !mb-0">BRIEF PERSONA / 簡量人設</span>
                {isEditing && (
                  <button
                    className="char-brief-action disabled:opacity-50"
                    disabled={briefBusy}
                    onClick={handleGenerateBrief}
                  >
                    {briefBusy ? "生成中…" : briefPersona.trim() ? "重新生成" : "AI 生成"}
                  </button>
                )}
              </div>
              <p className="ts-11 text-[var(--c-text)] mt-1">
                會注入給同世界與 TA 有關係的角色，幫助對方提到 TA 時不 OOC。
                {!isEditing && isBriefPersonaStale(char) ? " ⚠ 設定已更新，建議重新生成簡介。" : ""}
              </p>
              {briefError && <p className="ts-10 mt-1" style={{ color: "var(--c-danger)" }}><ErrorText text={briefError} /></p>}
              {isEditing ? (
                <AutoResizingTextarea
                  value={briefPersona}
                  onChange={setBriefPersona}
                  placeholder="點「AI 生成」自動壓縮人設，或手寫 100~200 字簡介…"
                  minHeight={60}
                  style={{
                    width: "100%", background: "color-mix(in srgb, var(--c-input) 50%, transparent)",
                    border: "1px dashed #666", padding: 8, fontSize: "calc(12px*var(--app-text-scale,1))", lineHeight: 1.5,
                    fontFamily: "inherit", marginTop: 8
                  }}
                />
              ) : (
                <p className="char-archive-p whitespace-pre-wrap break-words">{briefPersona}</p>
              )}
            </div>
          )}

        </div>

        {!dummy && !isEditing && isExisting && onOpenRelated && (
          <div className="char-related">
            <div className="char-log-entry-header">相關設定</div>
            <div className="flex flex-wrap gap-2">
              {([
                ["realworld", "現實世界"],
                ["binding", "API 套用規則"],
                ["chatinfo", "聊天資訊"],
                ["worldbook", "世界書"],
              ] as const).map(([target, label]) => (
                <button key={target} type="button" className="char-archive-btn" style={{ flex: "1 1 40%" }} onClick={() => onOpenRelated(target)}>
                  {label}<ChevronRight size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="char-archive-actions">
          {!dummy && isEditing ? (
              <>
                <button className="char-archive-btn char-archive-btn-danger" onClick={() => { if (isDirty()) { setShowUnsavedConfirm("cancel"); } else { onCancelEdit?.(); } }}>CANCEL</button>
                <button className="char-archive-btn char-save" onClick={handleSave}>SAVE</button>
              </>
            ) : !dummy && !isEditing ? (
              <>
                <button className="char-archive-btn" onClick={onExportPng}><Images size={15} />EXPORT IMG</button>
                <button className="char-archive-btn" onClick={onExportJson}><FileJson size={15} />EXPORT JSON</button>
                <button className="char-archive-btn char-archive-btn-danger" onClick={() => setConfirmDelete(true)}><Trash2 size={15} />DELETE</button>
              </>
            ) : null}
        </div>
      </div>
  );

  if (dummy) {
    return (
      <div className="char-archive-view" style={{ pointerEvents: "none" }}>
        {archiveFrame}
      </div>
    );
  }

  return (
    <PageShell
      title={isEditing ? (isExisting ? "編輯角色卡" : "新增角色卡") : "角色檔案"}
      onBack={handleBack}
      className="char-profile-page bg-[var(--c-page-body-bg)]"
      rightAction={!isEditing ? (
        <div className="flex items-center gap-2">
          {isExisting && (
            <button
              className="char-action-btn"
              onClick={openVersionHistory}
              aria-label="角色卡歷史版本"
              title="歷史版本"
            >
              <History size={19} />
            </button>
          )}
          <button className="char-action-btn" onClick={onEdit} aria-label="編輯角色卡">
            <IconEdit />
          </button>
        </div>
      ) : undefined}
    >
      {archiveFrame}

      {showSaveVersionConfirm && (
        <div className="fixed inset-0 z-[10020] flex items-center justify-center bg-black/45 px-5" role="dialog" aria-modal="true" aria-label="儲存角色卡">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--c-panel-border)] bg-[var(--c-page-body-bg)] p-5 text-[var(--c-text)] shadow-2xl">
            <div className="text-base font-bold">儲存角色卡</div>
            <p className="mt-2 ts-12 leading-relaxed opacity-75">
              當前是 V{getCharacterCurrentVersion(char.id)}。你可以先儲存修改前的舊卡，也可以覆蓋當前版本。
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                className="rounded-xl bg-[var(--c-text)] px-4 py-3 font-semibold text-[var(--c-page-body-bg)]"
                onClick={() => {
                  setShowSaveVersionConfirm(false);
                  commitSave(true);
                }}
              >
                備份舊卡並儲存為 V{getCharacterNextVersion(char.id)}
              </button>
              <button
                type="button"
                className="rounded-xl border border-[var(--c-panel-border)] px-4 py-3 font-semibold"
                onClick={() => {
                  setShowSaveVersionConfirm(false);
                  commitSave(false);
                }}
              >
                覆蓋當前版本
              </button>
              <button
                type="button"
                className="px-4 py-2 opacity-65"
                onClick={() => setShowSaveVersionConfirm(false)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {showVersions && (
        <div
          className="fixed inset-0 z-[10020] flex items-end justify-center bg-black/45 sm:items-center sm:px-5"
          role="dialog"
          aria-modal="true"
          aria-label="角色卡歷史版本"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setShowVersions(false);
          }}
        >
          <div className="max-h-[78vh] w-full max-w-md overflow-hidden rounded-t-2xl border border-[var(--c-panel-border)] bg-[var(--c-page-body-bg)] text-[var(--c-text)] shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-[var(--c-panel-border)] px-5 py-4">
              <div>
                <div className="font-bold">歷史版本</div>
                <div className="mt-0.5 ts-10 opacity-60">當前生效：V{getCharacterCurrentVersion(char.id)}</div>
              </div>
              <button type="button" className="px-2 py-1 font-semibold" onClick={() => setShowVersions(false)}>關閉</button>
            </div>
            <div className="max-h-[62vh] overflow-y-auto p-4">
              {versions.length === 0 ? (
                <div className="py-10 text-center ts-12 opacity-60">還沒有歷史版本。編輯儲存或由小卷修改後會自動生成。</div>
              ) : (
                <div className="flex flex-col gap-3">
                  {versions.map((version) => (
                    <div key={version.id} className="rounded-xl border border-[var(--c-panel-border)] p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-bold">V{version.version}</div>
                          <div className="mt-1 ts-10 opacity-65">{version.label}</div>
                          <div className="mt-1 ts-10 opacity-50">{new Date(version.createdAt).toLocaleString()}</div>
                        </div>
                        {getCharacterCurrentVersion(char.id) === version.version && (
                          <span className="shrink-0 rounded-full border border-[var(--c-panel-border)] px-2 py-1 ts-10">當前</span>
                        )}
                      </div>
                      <div className="mt-3 rounded-lg bg-black/5 p-3 ts-11 dark:bg-white/5">
                        <div className="font-semibold">{version.data.name || "未命名角色"}</div>
                        <div className="mt-1 line-clamp-3 whitespace-pre-wrap opacity-65">
                          {version.data.persona || version.data.personality || "（無角色設定）"}
                        </div>
                      </div>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          className="flex-1 rounded-lg bg-[var(--c-text)] px-3 py-2 ts-12 font-semibold text-[var(--c-page-body-bg)] disabled:opacity-40"
                          disabled={getCharacterCurrentVersion(char.id) === version.version}
                          onClick={() => {
                            setShowVersions(false);
                            setRestoreTarget(version);
                          }}
                        >
                          切換到 V{version.version}
                        </button>
                        <button
                          type="button"
                          className="rounded-lg border border-[var(--ui-hairline)] px-3 py-2 ts-12 text-[var(--c-icon)]"
                          onClick={() => setDeleteVersionTarget(version)}
                        >
                          刪除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="modal-overlay" data-ui="modal" onClick={() => { if (!deleteBusy) { setConfirmDelete(false); setDeleteMemories(false); } }}>
          <div className="modal-dialog" data-ui="modal-dialog" role="dialog" aria-modal="true" aria-label="刪除角色" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header">
              <div className="ui-icon-circle" data-variant="danger"><AlertCircle size={20} /></div>
              <h3 className="modal-title">刪除「{char.name || "未命名"}」？</h3>
            </div>
            <div className="modal-body" data-ui="modal-body">
              <p>角色檔案、聯絡人和你們的私聊紀錄會一起刪除；他會從群聊成員中移除，群聊和群聊紀錄保留。刪掉後無法復原。</p>
              <DeleteMemoriesOption characterId={char.id} checked={deleteMemories} disabled={deleteBusy} onChange={setDeleteMemories} />
            </div>
            <div className="modal-footer" data-ui="modal-footer">
              <button type="button" className="ui-btn ui-btn-ghost" disabled={deleteBusy} onClick={() => { setConfirmDelete(false); setDeleteMemories(false); }}>取消</button>
              <button type="button" className="ui-btn ui-btn-danger" disabled={deleteBusy} onClick={async () => {
                if (deleteBusy) return;
                setDeleteBusy(true);
                try {
                  await onDelete(deleteMemories);
                } catch (error) {
                  console.error("[Character] delete failed:", error);
                  setDeleteBusy(false);
                  onNotice?.("刪除失敗，請重試");
                }
              }}>{deleteBusy ? "刪除中…" : "刪除"}</button>
            </div>
          </div>
        </div>
      )}

      {restoreTarget && (
        <ConfirmDialog
          title={`切換到 V${restoreTarget.version}？`}
          message="當前角色卡會切換為該快照。切走前會同步儲存當前版本，切換本身不會建立新版本號。"
          icon={History}
          confirmLabel="確認切換"
          cancelLabel="取消"
          onConfirm={() => {
            const target = restoreTarget;
            setRestoreTarget(null);
            setShowVersions(false);
            onRestoreVersion?.(target);
          }}
          onCancel={() => setRestoreTarget(null)}
        />
      )}

      {deleteVersionTarget && (
        <ConfirmDialog
          title={`刪除 V${deleteVersionTarget.version}？`}
          message="此歷史快照刪除後無法恢復，不會刪除當前角色卡。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除版本"
          cancelLabel="取消"
          overlayClassName="!z-[10030]" // 蓋過底下的歷史版本面板（z-[10020]）
          onConfirm={() => removeVersion(deleteVersionTarget)}
          onCancel={() => setDeleteVersionTarget(null)}
        />
      )}

      {isEditing && showTimeZonePicker && (
        <div
          className="char-timezone-sheet-backdrop"
          onPointerDown={e => {
            if (e.target === e.currentTarget) closeTimeZonePicker();
          }}
        >
          <div className="char-timezone-sheet" role="dialog" aria-modal="true" aria-label="Timezone">
            <div className="char-timezone-sheet-header">
              <span>TIMEZONE</span>
              <button type="button" onClick={closeTimeZonePicker}>CLOSE</button>
            </div>
            <input
              className="char-timezone-search"
              value={timeZoneSearch}
              onChange={e => setTimeZoneSearch(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Escape") {
                  closeTimeZonePicker();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (filteredTimeZoneOptions[0]) selectTimeZoneOption(filteredTimeZoneOptions[0]);
                  else applyTimeZoneSearch();
                }
              }}
              placeholder="Asia/Shanghai"
              spellCheck={false}
              autoFocus
            />
            <div className="char-timezone-sheet-actions">
              <button type="button" onClick={clearTimeZone}>SYSTEM</button>
              <button type="button" onClick={applyTimeZoneSearch}>DONE</button>
            </div>
            <div className="char-timezone-options" role="listbox">
              {filteredTimeZoneOptions.length > 0 ? (
                <>
                  {filteredTimeZoneOptions.map(option => (
                    <button
                      key={option}
                      type="button"
                      className="char-timezone-option"
                      onClick={() => selectTimeZoneOption(option)}
                      role="option"
                      aria-selected={option === timeZone}
                    >
                      {option}
                    </button>
                  ))}
                  {hasMoreTimeZoneOptions && (
                    <div className="char-timezone-more">MORE RESULTS</div>
                  )}
                </>
              ) : (
                <div className="char-timezone-empty">NO MATCHES</div>
              )}
            </div>
          </div>
        </div>
      )}



      {/* Unsaved changes confirmation dialog */}
      {showUnsavedConfirm && (
        <ConfirmDialog
          title="確定要放棄編輯嗎？"
          message="當前編輯內容尚未儲存，離開後所有更改將丟失。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="放棄更改"
          cancelLabel="繼續編輯"
          onConfirm={() => {
            const action = showUnsavedConfirm;
            setShowUnsavedConfirm(null);
            if (action === "back") onBack();
            else onCancelEdit?.();
          }}
          onCancel={() => setShowUnsavedConfirm(null)}
        />
      )}
    </PageShell>
  );
}

// The CharEditView component has been removed as editing is now inline within CharArchiveView.

// ── 共享子元件 ───────────────────────────────────────

function CharAvatarFallback({
  name,
  size,
}: {
  name: string;
  size: number | string;
}) {
  const style: React.CSSProperties = {
    width: size,
    height: size,
    fontSize: typeof size === "number" ? Math.round(size * 0.42) : "2rem",
  };
  return (
    <div className="flex items-center justify-center shrink-0 text-white font-bold" style={{ ...style, background: "linear-gradient(135deg, #7a8088, #5a6068)", fontFamily: "var(--app-font-family)" }}>
      <span className="text-white">{(name ?? "U").charAt(0).toUpperCase() || "?"}</span>
    </div>
  );
}

function AutoResizingTextarea({
  value,
  onChange,
  placeholder,
  style,
  minHeight = 60,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  minHeight?: number;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // useLayoutEffect（繪製前同步執行）：把"塌成一行→撐回真實高度"放在同一幀、繪製之前完成，
  // 避免某些核心（如小米瀏覽器）把中間那幀的高度驟減畫出來、並因文件變矮把視口往上夾/拉。
  // 同時記錄並還原最近可滾動祖先的 scrollTop，作為對 reflow 滾動錨定的額外保護。
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    let scroller: HTMLElement | null = ta.parentElement;
    while (scroller) {
      const oy = getComputedStyle(scroller).overflowY;
      if ((oy === "auto" || oy === "scroll") && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    const prevTop = scroller ? scroller.scrollTop : window.scrollY;
    ta.style.height = "auto";
    ta.style.height = `${Math.max(minHeight, ta.scrollHeight)}px`;
    if (scroller) {
      if (scroller.scrollTop !== prevTop) scroller.scrollTop = prevTop;
    } else if (window.scrollY !== prevTop) {
      window.scrollTo(0, prevTop);
    }
  }, [value, minHeight]);

  return (
    <textarea
      ref={textareaRef}
      className="resize-none overflow-hidden"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{
        ...style,
        minHeight,
      }}
    />
  );
}

// ── 工具函式 ─────────────────────────────────────────

type ImageCompressionAttempt = { maxSize: number; quality: number };

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("讀取圖片失敗"));
    reader.readAsDataURL(file);
  });
}

function loadDataUrlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("無法解析圖片，請更換圖片"));
    img.src = dataUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error("圖片編碼失敗，請更換圖片")),
      "image/webp",
      quality,
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("讀取壓縮圖片失敗"));
    reader.readAsDataURL(blob);
  });
}

async function fileToDataUrl(
  file: File,
  options: {
    maxSize?: number;
    quality?: number;
    maxBytes?: number;
    fallbacks?: readonly ImageCompressionAttempt[];
  } = {},
): Promise<string> {
  const sourceDataUrl = await readFileAsDataUrl(file);
  const maxSize = options.maxSize ?? 400;
  const quality = options.quality ?? 0.8;

  try {
    const img = await loadDataUrlImage(sourceDataUrl);
    const attempts: ImageCompressionAttempt[] = [
      { maxSize, quality },
      ...(options.fallbacks ?? []),
    ];
    const canvas = document.createElement("canvas");

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxSize / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("當前瀏覽器無法處理圖片，請更換圖片");
      ctx.drawImage(img, 0, 0, width, height);

      const blob = await canvasToBlob(canvas, attempt.quality);
      if (!options.maxBytes || blob.size <= options.maxBytes) {
        return await blobToDataUrl(blob);
      }
    }

    throw new Error(`圖片壓縮後仍超過 ${Math.ceil((options.maxBytes ?? 0) / 1024)}KB，請更換圖片`);
  } catch (error) {
    // 舊呼叫未要求體積上限時維持原有相容兜底；角色頭像的受限鏈路絕不儲存原始大圖。
    if (!options.maxBytes) return sourceDataUrl;
    throw error;
  }
}

// ── 圖示 ─────────────────────────────────────────────

function IconBack() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function IconEdit() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function IconImport() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function IconCamera({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"></path>
      <path d="M14 2v4a2 2 0 0 0 2 2h4"></path>
      <circle cx="12" cy="14" r="3"></circle>
    </svg>
  );
}

function IconTrash({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
      <line x1="10" y1="11" x2="10" y2="17"></line>
      <line x1="14" y1="11" x2="14" y2="17"></line>
    </svg>
  );
}

// ── 元件實現 ─────────────────────────────────────────────

// ── NPC 生成器 ─────────────────────────────────────────────
// 「生成配角」彈層：選目標角色 + 可選要求 → LLM 生成完整角色卡 → 預覽可編輯 → 確認落庫。
// 生成邏輯見 lib/npc-generator.ts；落庫動作在父元件 handleNpcGenerated。
function NpcGeneratorSheet({ characters, onClose, onConfirm }: {
  characters: Character[];
  onClose: () => void;
  onConfirm: (results: GeneratedSupportingCharacter[], targetId: string, allowAutoPost: boolean) => void;
}) {
  const [targetId, setTargetId] = useState(() => pickDefaultCharacterId(characters));
  const [hint, setHint] = useState("");
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<GeneratedSupportingCharacter[] | null>(null);
  const [allowAutoPost, setAllowAutoPost] = useState(false);

  const targetName = characters.find(c => c.id === targetId)?.name ?? "";

  async function handleGenerate() {
    if (!targetId || busy) return;
    setBusy(true);
    setError("");
    try {
      const generated = await generateSupportingCharacters(targetId, hint, count);
      setResults(generated);
      if (generated.length < count) {
        setError(`本次只成功解析出 ${generated.length} 位配角，可直接使用或重新生成。`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const patchAt = (index: number, partial: Partial<GeneratedSupportingCharacter>) => {
    setResults(prev => (prev ? prev.map((item, i) => (i === index ? { ...item, ...partial } : item)) : prev));
  };
  const removeAt = (index: number) => {
    setResults(prev => {
      const next = prev ? prev.filter((_, i) => i !== index) : prev;
      return next && next.length > 0 ? next : null; // 全刪了就回到生成表單
    });
  };
  const confirmDisabled = busy
    || !results
    || results.length === 0
    || results.some(r => !r.name.trim() || !r.persona.trim());

  return (
    <div
      className="wt-modal"
      onClick={busy ? undefined : onClose}
    >
      <div
        className="wt-paper"
        onClick={e => e.stopPropagation()}
      >
        <div className="wt-paper-tape" />
        <div className="wt-paper-kicker text-center">
          {results ? "REVIEW NPC" : "GENERATE NPC"}
        </div>

        {!results ? (
          <div className="flex flex-col">
            <label className="wt-paper-label">為哪位角色生成配角</label>
            <select className="wt-paper-input" value={targetId} onChange={e => setTargetId(e.target.value)}>
              {characters.map(c => (
                <option key={c.id} value={c.id}>{c.name || "未命名角色"}</option>
              ))}
            </select>
            <label className="wt-paper-label mt-2">生成數量</label>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map(n => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={count === n}
                  className={`wt-btn flex-1 ${count === n ? "wt-btn-primary" : ""}`}
                  onClick={() => setCount(n)}
                >
                  {n}
                </button>
              ))}
            </div>
            <label className="wt-paper-label mt-2">補充要求（可選）</label>
            <textarea
              className="wt-paper-textarea"
              style={{ minHeight: 64 }}
              placeholder="例如：生成一個損友 / 她的親妹妹 / 暗戀她的學長…"
              value={hint}
              onChange={e => setHint(e.target.value)}
            />
            <p className="wt-paper-hint mt-1">會帶上 TA 的核心記憶與相關長期記憶——記憶裡提過的人是最好的配角素材。</p>
            {error && <p className="wt-paper-confirm mt-2">{error}</p>}

            <div className="wt-paper-actions mt-4">
              <button className="wt-btn flex-1" onClick={onClose} disabled={busy}>取消</button>
              <button
                className="wt-btn wt-btn-primary flex-1"
                onClick={handleGenerate}
                disabled={busy || !targetId}
              >
                {busy ? "生成中…" : "生成"}
              </button>
            </div>
            {characters.length === 0 && <p className="wt-paper-hint mt-2">還沒有角色，先建立一位主角。</p>}
          </div>
        ) : (
          <div className="flex flex-col">
            {results.map((result, index) => (
              <div key={index} className={index > 0 ? "mt-4 pt-3" : ""} style={index > 0 ? { borderTop: "1px dashed #c9b98a" } : undefined}>
                <div className="flex items-center">
                  <span className="wt-paper-kicker" style={{ marginBottom: 0 }}>NPC {index + 1} / {results.length}</span>
                  <span className="wt-paper-spacer" />
                  {results.length > 1 && (
                    <button type="button" className="wt-btn wt-btn-danger wt-btn-small" onClick={() => removeAt(index)}>
                      移除
                    </button>
                  )}
                </div>

                <label className="wt-paper-label mt-2">名字</label>
                <input className="wt-paper-input" value={result.name} onChange={e => patchAt(index, { name: e.target.value })} />

                <label className="wt-paper-label mt-2">人設（完整角色卡）</label>
                <textarea
                  className="wt-paper-textarea"
                  style={{ minHeight: 120 }}
                  value={result.persona}
                  onChange={e => patchAt(index, { persona: e.target.value })}
                />

                <label className="wt-paper-label mt-2">性格</label>
                <input className="wt-paper-input" value={result.personality} onChange={e => patchAt(index, { personality: e.target.value })} />

                <label className="wt-paper-label mt-2">簡量人設（注入給同世界角色）</label>
                <textarea
                  className="wt-paper-textarea"
                  style={{ minHeight: 64 }}
                  value={result.briefPersona}
                  onChange={e => patchAt(index, { briefPersona: e.target.value })}
                />

                <div className="flex gap-2 mt-2">
                  <div className="flex-1 flex flex-col">
                    <label className="wt-paper-label">TA 是{targetName}的</label>
                    <input className="wt-paper-input" value={result.relationLabel} onChange={e => patchAt(index, { relationLabel: e.target.value })} />
                  </div>
                  <div className="flex-1 flex flex-col">
                    <label className="wt-paper-label">{targetName}是 TA 的</label>
                    <input className="wt-paper-input" value={result.reverseRelationLabel} onChange={e => patchAt(index, { reverseRelationLabel: e.target.value })} />
                  </div>
                </div>
              </div>
            ))}

            <label className="flex items-center gap-2 mt-3 wt-paper-label" style={{ fontWeight: 'normal' }}>
              <input type="checkbox" checked={allowAutoPost} onChange={e => setAllowAutoPost(e.target.checked)} />
              加好友後允許自動發朋友圈（本批全部生效）
            </label>

            {error && <p className="wt-paper-confirm mt-2">{error}</p>}

            <div className="wt-paper-actions mt-4">
              <button className="wt-btn flex-1" onClick={handleGenerate} disabled={busy}>
                {busy ? "生成中…" : "重新生成"}
              </button>
              <button
                className="wt-btn wt-btn-primary flex-1"
                disabled={confirmDisabled}
                onClick={() => results && onConfirm(results, targetId, allowAutoPost)}
              >
                {results.length > 1 ? `確認建立 ${results.length} 位` : "確認建立"}
              </button>
            </div>

            <div className="flex mt-2">
              <button className="wt-btn flex-1" onClick={onClose} disabled={busy}>取消</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
