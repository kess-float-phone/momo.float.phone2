"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canvasToSmallBlob } from "@/lib/canvas-encode";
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
  hasSavedBackgroundItems,
  saveBackgroundItems,
  type CharacterImportData,

  characterFileCode,
  generateWechatID,
  charactersCleared,
  mergeCharacterEdits,
} from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import { collectCharacterWorldBooks, countCardWorldBooks, importCardOwnBook, readCardOwnBook, readCardWorldBooks, restoreCharacterWorldBooks, type CardOwnBook, type CardWorldBook } from "@/lib/character-worldbook-transfer";
import { createWorldBook } from "@/lib/settings-storage";
import { generateBriefPersonaText, isBriefPersonaStale } from "@/lib/brief-persona";
import { noticeRoutineAfterEdit } from "@/lib/char-routine";
import { assertCastReady, asSupporting, castUndo, keepAutoPostRule, linkSupportingCast, type CastMember, type CastRelation } from "@/lib/npc-import";
import { hideNewCastInStrategy } from "@/components/character/npc-cast-view";
import { NpcImportSheet, NpcSourceTabs, type CastActions, type CastDone, type NpcSource, type PickedCast } from "@/components/character/npc-import-sheet";
import { findNpcNameClashes, generateSupportingCharacters, materializeSupportingCharacter, type GeneratedSupportingCharacter } from "@/lib/npc-generator";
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
import { SignatureField, useSignatureDraft } from "@/components/character/signature-field";
import { OwnCSS, useOwnCSS, useOwnInk, useOwnText, type InkSpot } from "@/components/ui/own-css";
import { useThemeFrost, type FrostOptions } from "@/components/ui/theme-frost";
import { LongText, SkyFile, useSkyPanels } from "@/components/character/sky-file";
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
import { AlertCircle, ArrowRightLeft, ChevronRight, Download, FileJson, History, Images, LayoutGrid, Link2, Pencil, Plus, Scan, StickyNote, Trash2, UsersRound } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { CharacterHome, CharacterSearch, Portrait, portraitStyle, SearchGlass, SheetRow, usePortraitFly, SkySheet } from "@/components/character/character-home";
import {
  backupCharacterVersion,
  deleteCharacterVersion,
  getCharacterCurrentVersion,
  getCharacterNextVersion,
  loadCharacterVersions,
  currentVersionFirst,
  overwriteCharacterVersion,
  switchCharacterVersion,
  type CharacterVersion,
} from "@/lib/character-version-storage";
import { setMascotUnsavedCard } from "@/lib/mascot-context";
import type { MascotCardFields } from "@/lib/mascot-tools";
import { mascotNavigate, notifyMascotPageContext } from "@/lib/mascot-events";
import { cardSkippedNotes } from "@/lib/character-card-notes";
import { setCharacterDeepLink } from "@/lib/character-deeplink";
import { kvGet, kvSet } from "@/lib/kv-db";
import { normalizeTimeZone } from "@/lib/character-time";
import { characterDeletedNotice, characterDeleteFailure, cleanupDeletedCharacter, type CharacterCleanup } from "@/lib/character-delete";
import { openingBoardView, viewForNewPhoto } from "@/lib/character-board-view";
import { DeleteMemoriesOption } from "@/components/character/delete-memories-option";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { addChatContact, createOrGetSession, loadChatContacts } from "@/lib/chat-storage";
import { ErrorText } from "@/components/ui/error-text";
import { AutoResizingTextarea } from "@/components/ui/auto-resizing-textarea";
import { MeetFields, WorldViewFields } from "@/components/real-world/world-view-fields";
import { isCastPackage, linkCastRelations, moveCastToWorld, readCastPackage, type CastPackage } from "@/lib/cast-package";
import { applyCardRealWorld, describeCardOverwrite, readCardRealWorld, type CardRealWorld } from "@/lib/real-world/card";
import { REAL_WORLD_UPDATED_EVENT, rebaseWorldView, saveWorldViewValue, worldViewChanges, worldViewValueOf, type WorldViewValue } from "@/lib/real-world/types";

type ViewType = "list" | "detail";

/** 讀好、問過同名，還沒存的一批卡片 */
type CardImportPlan = {
  list: Character[];
  added: Set<string>;
  overwrites: { id: string; row: BatchResultRow; before: Character; merge: (old: Character) => Character }[];
  rows: BatchResultRow[];
  items: { id: string; /** 卡上寫的名字 */ cardName: string; row: BatchResultRow; books: CardWorldBook[]; ownBook: CardOwnBook["book"]; realWorld: CardRealWorld }[];
};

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

/** 使用者鋪了底時要自己選深字或淺字的地方；樣式在 styles/character.css「使用者自己的顏色」 */
/** 設了主題色時的薄玻璃；mine：使用者自己寫 CSS 指定了底色就不套。天空的顏色量自 public/art/chat/sky-character*.webp */
const FROST: FrostOptions = {
  mine: { card: /--c-card\s*:|\.cs-(?:panel|rail|chat)[^{}]*\{[^}]*background/, panel: /--c-(?:card|panel)\s*:|\.(?:cs-sheet|wt-paper|modal-dialog)[^{}]*\{[^}]*background/ },
  day: { sky: [150, 174, 216], clouds: [66, 66, 91] },
  night: { sky: [80, 92, 110], clouds: [76, 78, 86] },
};
const INK_SPOTS: Record<string, InkSpot> = {
  page: { at: [".page-shell > .page-body", ".page-shell"] },
  head: { at: [".page-header"] },
  card: { at: [".cs-panel", ".cs-rail"], paint: "card" },
  panel: { at: [".cs-sheet", ".wt-paper", ".modal-dialog"], paint: "panel" },
};

export function PhoneCharacterApp({ onClose, onNotice }: PhoneCharacterAppProps) {
  const [view, setView] = useState<{ type: ViewType; id: string | null; isEditing?: boolean }>({ type: "list", id: null, isEditing: false });
  const [characters, setCharacters] = useState<Character[]>(() => loadCharacters());
  const [bgItems, setBgItems] = useState<CanvasBgItem[]>(() => loadBackgroundItems());
  const [pendingPlacementChar, setPendingPlacementChar] = useState<Character | null>(null);
  /** 新角色的世界觀：等角色真的存進去才寫 */
  const newWorldRef = useRef<{ id: string; patch: Partial<WorldViewValue> } | null>(null);
  const [pendingPolaroidStyle, setPendingPolaroidStyle] = useState<number>(0);
  const [boardOpen, setBoardOpen] = useState(false);
  // 首頁停在哪位：一打開是最近聊過的
  const [selectedId, setSelectedId] = useState(() => pickDefaultCharacterId(orderCharacters(characters)));
  // 新角色放好後提示「開始聊天」
  const [startChatChar, setStartChatChar] = useState<Character | null>(null);

  /** 真的匯出完才說成功；自己關掉分享面板的不用說 */
  async function exportCard(run: () => Promise<"done" | "cancelled">, bookCount: number) {
    try {
      if (await run() === "cancelled") return;
      onNotice(bookCount > 0 ? `匯出成功，含 ${bookCount} 本世界書` : "匯出成功");
    } catch (error) {
      console.error("[Character] export failed:", error);
      onNotice("匯出失敗，請再試一次");
    }
  }

  /** 新增中的那張空白卡：重畫時要是同一張 */
  const [draftChar, setDraftChar] = useState<Character | null>(null);

  function startChatWith(char: Character) {
    // 提示還開著時角色可能已經刪掉，不能再加回聯絡人
    if (!loadCharacters().some(c => c.id === char.id)) { setStartChatChar(null); onNotice("這位角色已經刪除了"); return; }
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

  /** 這位在別的地方刪掉了；清單剛好讀不出來的不算 */
  function deletedElsewhere(id: string): boolean {
    const latest = loadCharacters();
    return (latest.length > 0 || charactersCleared()) && !latest.some(c => c.id === id);
  }

  function updateChars(edited: Character[]) {
    const next = mergeCharacterEdits(characters, edited, loadCharacters(), charactersCleared());
    const before = loadCharacters().map(item => ({ ...item }));
    setCharacters(next);
    saveCharacters(next);
    noticeRoutineAfterEdit(before, next);
    // 角色增刪會影響世界成員歸屬（normalize），同步重新整理分組
    setWorldGroups(loadCharacterWorldGroups());
  }

  /** 角色存好以後才寫世界觀；沒寫進去要說，角色本身不受影響 */
  function saveWorldView(id: string, patch: Partial<WorldViewValue>): boolean {
    try {
      saveWorldViewValue(id, patch);
      return true;
    } catch (error) {
      console.error("[Character] save world view failed:", error);
      onNotice("角色存好了，世界觀沒有存進去，請再試一次");
      return false;
    }
  }

  function updateBgItems(next: CanvasBgItem[]) {
    setBgItems(next);
    saveBackgroundItems(next);
  }

  // Handle clicking a polaroid
  function handleSelectChar(char: Character) {
    setSelectedId(char.id);
    setView({ type: "detail", id: char.id });
  }

  // Handle back from detail
  function handleBackFromDetail() {
    setView({ type: "list", id: null, isEditing: false });
  }

  const appRef = useRef<HTMLDivElement>(null);
  useSkyPanels(appRef);
  // 使用者自己的主題色、全域 CSS；沒設就什麼都不做
  const own = useOwnCSS();
  useOwnInk(appRef, useOwnText(own), INK_SPOTS, `${view.type} ${boardOpen}`);
  useThemeFrost(appRef, own, FROST);

  return (
    <>
      <div ref={appRef} className="char-app">
        <OwnCSS own={own} scope=".char-app" />
        <ArtBackdrop src="/art/chat/sky-character.webp" darkSrc="/art/chat/sky-character-dark.webp" tone="#9fbae0" />
        {view.type === "list" && (
          <CharListView
            boardOpen={boardOpen}
            onBoardOpen={setBoardOpen}
            selectedId={selectedId}
            onSelectId={setSelectedId}
            onEdit={(char) => { setSelectedId(char.id); setView({ type: "detail", id: char.id, isEditing: true }); }}
            onChat={startChatWith}
            characters={characters}
            bgItems={bgItems}
            worldGroups={worldGroups}
            currentWorldId={safeWorldId}
            onSelectWorld={selectWorldId}
            onUpdateChars={updateChars}
            onUpdateBgItems={updateBgItems}
            onClose={onClose}
            onSelect={handleSelectChar}
            onCreate={(style: number) => { setPendingPolaroidStyle(style); setDraftChar(createCharacter({ name: "", persona: "", avatar: null, polaroidStyle: style })); setView({ type: "detail", id: null, isEditing: true }); }}
            pendingPlacementChar={pendingPlacementChar}
            onStartCharPlacement={(char: Character) => setPendingPlacementChar(char)}
            onPlacementDone={(placed: Character) => {
              setPendingPlacementChar(null);
              const world = newWorldRef.current;
              newWorldRef.current = null;
              if (world?.id === placed.id) saveWorldView(placed.id, world.patch);
              setSelectedId(placed.id);
              // 首頁停在新角色時就有「開始聊天」，只有照片牆需要另外提示
              if (boardOpen) setStartChatChar(placed);
              // 新建/匯入的角色放進當前開啟的卷宗（normalize 預設丟進預設世界）
              if (safeWorldId !== DEFAULT_CHARACTER_WORLD_ID) {
                moveCharacterToWorld(placed.id, safeWorldId);
              } else {
                setWorldGroups(loadCharacterWorldGroups());
              }
            }}
            onClearPendingPlacement={() => { newWorldRef.current = null; setPendingPlacementChar(null); }}
            onNotice={onNotice}
          />
        )}

        {view.type === "detail" && (
          <CharArchiveView
            char={(view.id ? characters.find((c) => c.id === view.id) : draftChar) ?? createCharacter({ name: "", persona: "", avatar: null, polaroidStyle: pendingPolaroidStyle })}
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
            onSave={(data, createVersion, world) => {
              const existing = view.id ? characters.find((c) => c.id === view.id) : null;
              if (existing && deletedElsewhere(existing.id)) {
                onNotice("這位角色已經在別的地方刪除，沒有存進去");
                return;
              }
              if (existing) {
                const nextVersion = createVersion
                  // 備份存著的最新那張：別的地方剛改過的也要在裡面
                  ? backupCharacterVersion(loadCharacters().find((c) => c.id === existing.id) ?? existing, "manual", "手動編輯前備份")
                  : overwriteCharacterVersion(existing.id);
                const updated: Character = {
                  ...existing,
                  ...data,
                  updatedAt: new Date().toISOString(),
                };
                updateChars(characters.map((c) => (c.id === existing.id ? updated : c)));
                if (!saveWorldView(existing.id, world)) return; // 留在編輯，寫的字還在
                setView({ type: "detail", id: existing.id, isEditing: false });
                onNotice(createVersion
                  ? `已備份舊卡，現在是 V${nextVersion}`
                  : `已覆蓋舊版本，現在是 V${nextVersion}`);
              } else {
                const newChar = createCharacter(data);
                newWorldRef.current = { id: newChar.id, patch: world };
                setPendingPlacementChar(newChar);
                setView({ type: "list", id: null, isEditing: false });
              }
            }}
            onRestoreVersion={(version) => {
              const existing = view.id ? characters.find((c) => c.id === view.id) : null;
              if (!existing) return;
              if (deletedElsewhere(existing.id)) {
                onNotice("這位角色已經在別的地方刪除，沒有切換");
                return;
              }
              const activeVersion = switchCharacterVersion(loadCharacters().find((c) => c.id === existing.id) ?? existing, version);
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
              let removed: CharacterCleanup = { memories: 0, phone: false };
              if (characterId) {
                const name = characters.find((c) => c.id === characterId)?.name ?? "";
                removed = await cleanupDeletedCharacter({ id: characterId, name }, withMemories);
                updateChars(characters.filter((c) => c.id !== characterId));
                if (startChatChar?.id === characterId) setStartChatChar(null);
              }
              setView({ type: "list", id: null, isEditing: false });
              onNotice(characterDeletedNotice(removed));
            }}
            onExportJson={async () => {
              const c = view.id ? characters.find(x => x.id === view.id) : null;
              if (!c) return;
              // 連同這個角色掛載的世界書一起匯出
              const worldBooks = collectCharacterWorldBooks(c.id);
              await exportCard(() => exportCharacterAsJson(c, worldBooks.length > 0 ? { worldBooks } : undefined), worldBooks.length);
            }}
            onExportPng={async () => {
              const c = view.id ? characters.find(x => x.id === view.id) : null;
              if (c) {
                const worldBooks = collectCharacterWorldBooks(c.id);
                await exportCard(() => exportCharacterAsPng(c, worldBooks.length > 0 ? { worldBooks } : undefined), worldBooks.length);
              }
            }}
            onNotice={onNotice}
            onOpenRelated={(target) => {
              if (!view.id) return;
              if (target === "chatinfo") {
                const found = characters.find(c => c.id === view.id);
                if (found) startChatWith(found);
              } else if (target === "worldbook") {
                setCharacterDeepLink("worldbook", view.id);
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

        {startChatChar && boardOpen && view.type === "list" && (
          <div className="cs-toast" role="status">
            <span>已建立「{startChatChar.name || "新角色"}」</span>
            <button type="button" onClick={() => setStartChatChar(null)}>稍後</button>
            <button type="button" onClick={() => startChatWith(startChatChar)}>開始聊天</button>
          </div>
        )}
      </div>


    </>
  );
}

// ── 首頁與照片牆（同一份資料、同一套新增和世界動作，兩種看法） ─────────────────────────────────────────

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
  boardOpen,
  onBoardOpen,
  selectedId,
  onSelectId,
  onEdit,
  onChat,
}: {
  /** 照片牆（true）或首頁 */
  boardOpen: boolean;
  onBoardOpen: (open: boolean) => void;
  selectedId: string;
  onSelectId: (id: string) => void;
  onEdit: (char: Character) => void;
  onChat: (char: Character) => void;
  characters: Character[];
  bgItems: CanvasBgItem[];
  worldGroups: CharacterWorldGroup[];
  currentWorldId: string;
  onSelectWorld: (worldId: string) => void;
  onUpdateChars: (next: Character[]) => void;
  onUpdateBgItems: (next: CanvasBgItem[]) => void;
  onClose: () => void;
  onSelect: (char: Character) => void;
  onCreate: (polaroidStyle: number) => void;
  pendingPlacementChar: Character | null;
  onStartCharPlacement: (char: Character) => void;
  onPlacementDone: (char: Character) => void;
  onClearPendingPlacement: () => void;
  onNotice: (text: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [showNpcGen, setShowNpcGen] = useState(false);
  const [homeSheet, setHomeSheet] = useState<"search" | "add" | "worlds" | null>(null);
  const [activeMoveChar, setActiveMoveChar] = useState<Character | null>(null);

  // ── 世界卷宗：當前世界派生資料 ──
  const currentGroup = worldGroups.find(g => g.id === currentWorldId)
    ?? worldGroups.find(g => g.id === DEFAULT_CHARACTER_WORLD_ID)
    ?? worldGroups[0];
  const homeWorldName = worldGroups.find(g => g.id === DEFAULT_CHARACTER_WORLD_ID)?.name ?? "預設世界";
  const memberSet = new Set(currentGroup?.memberIds ?? []);
  const worldCharacters = characters.filter(c => memberSet.has(c.id));
  /** 選單用的先後（設定 › 角色顯示）；存檔的 characters 不照它排 */
  const listedCharacters = orderCharacters(worldCharacters);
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
    onNotice(`已移到「${targetGroup.name}」`);
    return true;
  }

  /** 「生成配角」確認落庫（支援一批）：落庫邏輯與聊天名片建檔共用 lib/npc-generator 的 materialize */
  function handleNpcGenerated(results: GeneratedSupportingCharacter[], targetId: string, allowAutoPost: boolean) {
    let newChars: Character[];
    try {
      newChars = results.map((result, index) =>
        materializeSupportingCharacter(result, targetId, { allowAutoPost, placementIndex: index })
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "沒有建立成功，請再試一次");
      return;
    }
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
        // 僅初次擺放使用整理看板的格距，不重排使用者已移動的照片。
        const width = typeof window === "undefined" ? 390 : window.innerWidth;
        const slot = gridSlots(i + 1, 0, 18, width)[i];
        return {
          ...c,
          canvasX: slot.x,
          canvasY: slot.y,
          canvasRot: i % 2 ? 2 : -2,
          canvasZIndex: 100 + i
        };
      }
      return c;
    });

    if (changedChars) {
      onUpdateChars(newChars);
    }

    // 只有從沒放過道具的照片牆才幫忙佈置；自己丟光的不要再長回來
    if (bgItems && bgItems.length === 0 && characters.length > 0 && !hasSavedBackgroundItems()) {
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
    // 在首頁換世界不記視角：沒開過照片牆，記下去會變成沒框好的預設位置
    if (boardOpen) { try { kvSet(worldPanKey(currentWorldId), JSON.stringify(panRef.current)); } catch { } }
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
      setPendingBgType(null); // 選了道具還沒放就離開：不要下次回來還在等著放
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
    // 在首頁新增時照片牆還沒開：照畫面大小估同樣的畫布，之後打開照片牆才看得到新照片
    const rect = canvasElRef.current?.getBoundingClientRect() ?? { width: window.innerWidth, height: Math.max(320, window.innerHeight - 280) };
    const visibleW = rect.width / pan.zoom;
    const originX = -pan.x / pan.zoom;
    const originY = -pan.y / pan.zoom;
    const taken = worldCharacters.filter(c => c.canvasX !== undefined && c.canvasY !== undefined);
    const slots = gridSlots(added.length + taken.length * 4, originX, originY, visibleW)
      .filter(s => !taken.some(c => Math.abs(c.canvasX! - s.x) < 150 && Math.abs(c.canvasY! - s.y) < 260));
    if (slots[0] && added.length > 0) {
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
  }, [currentWorldId, characters, boardOpen]);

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
  const batchUi = useBatchImportUi("角色", {
    skip: "這張不匯入，原本的不變",
    copy: "兩位都留著，新的會多一個編號",
    overwrite: "換成新卡，舊的留在歷史版本，聊天還在",
  });
  /** 卡裡附的世界書遇到同名的書 */
  const bookUi = useBatchImportUi("世界書", {
    skip: "這本不收，也不掛給這個角色",
    copy: "兩本都留著，新的掛給這個角色",
    overwrite: "內容換成卡裡的，舊內容不會留；也掛給這個角色",
  });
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
    // 關係標籤要收得到點擊：這裡一抓住指標，點擊就會被轉給畫布
    if ((e.target as HTMLElement).closest(".char-relation-tag")) return;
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
  }, [boardOpen]);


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
  }, [boardOpen]);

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
  async function parseImportFile(file: File): Promise<{ char: Character; books: CardWorldBook[]; badBooks: number; realWorld: CardRealWorld; skipped: string[]; ownBook: CardOwnBook["book"] }> {
    const styleIdx = pendingStyleRef.current;
    const fileName = file.name.toLowerCase();
    const booksOf = (json: string | null, name: string) => {
      const books = readCardWorldBooks(json);
      const own = readCardOwnBook(json, name);
      return { books, badBooks: countCardWorldBooks(json) - books.length, realWorld: readCardRealWorld(json), skipped: [...cardSkippedNotes(json), ...own.notes], ownBook: own.book };
    };
    if (file.type === "application/json" || fileName.endsWith(".json")) {
      const text = await file.text();
      const data = parseCharacterFromJson(text);
      if (!data) throw new Error("讀不懂這個檔案，要選角色卡匯出的 .json");
      const c = createCharacter(data);
      c.polaroidStyle = styleIdx;
      return { char: c, ...booksOf(text, c.name) };
    }
    if (file.type === "image/png" || fileName.endsWith(".png")) {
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
      return { char: c, ...booksOf(readCharacterJsonFromPng(buffer), c.name) };
    }
    throw new Error("只支援 .json、.png 或角色包 .zip");
  }

  const addNote = (row: BatchResultRow, note: string) => { row.reason = row.reason ? `${row.reason}；${note}` : note; };
  const newImportPlan = (): CardImportPlan => ({ list: [...characters], added: new Set(), overwrites: [], rows: [], items: [] });

  // 逐檔讀卡、問同名，先不寫入。同名只問一次；覆蓋保留原 id、畫布位置與所屬世界，既有綁定不會斷。
  async function readCardFiles(files: File[], plan: CardImportPlan, onProgress: (done: number) => void) {
    batchUi.begin();
    const resolveConflict = createConflictResolver(batchUi.askConflict);
    const { list, added, overwrites, rows, items } = plan;
    /** 這位現在的世界觀，連同這一批前面幾張要換的 */
    const worldNow = (id: string) => items.reduce((value, item) => item.id === id ? { ...value, ...item.realWorld.patch } : value, worldViewValueOf(id));
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      onProgress(i + 1);
      await yieldToUi();
      try {
        const { char: parsed, books: cardBooks, badBooks, realWorld, skipped, ownBook } = await parseImportFile(file);
        const finish = (id: string, row: BatchResultRow) => {
          items.push({ id, cardName: parsed.name.trim(), row, books: cardBooks, ownBook, realWorld });
          for (const note of skipped) addNote(row, note);
          if (badBooks > 0) addNote(row, `卡上有 ${badBooks} 本世界書讀不懂，沒有匯入`);
          rows.push(row);
        };
        // 帳號要分得出誰是誰：已經有人用的換一個新的
        const withOwnAccount = (c: Character) => list.some(item => item.wechatID === c.wechatID) ? { ...c, wechatID: generateWechatID() } : c;
        const key = normalizeImportName(parsed.name);
        const twins = key ? list.filter(c => normalizeImportName(c.name) === key) : [];
        if (twins.length === 0) {
          list.push(withOwnAccount(parsed));
          added.add(parsed.id);
          finish(parsed.id, { file: file.name, outcome: "success", name: parsed.name });
          continue;
        }
        let targetId = twins[0].id;
        const worldOf = (id: string) => (worldGroups.find(g => g.memberIds.includes(id)) ?? worldGroups.find(g => g.id === currentWorldId))?.name ?? "預設世界";
        const willReplace = (id: string) => describeCardOverwrite(worldNow(id), realWorld);
        const choice = await resolveConflict({
          fileName: file.name,
          itemName: parsed.name,
          overwriteNote: (id = twins[0].id) => willReplace(id).text,
          askAgain: willReplace(twins[0].id).losesNote,
          ...(twins.length > 1 ? { candidates: twins.map(c => ({ id: c.id, label: `${worldOf(c.id)}・${c.name.trim()}・帳號 ${c.wechatID}` })), onPick: (id: string) => { targetId = id; } } : {}),
        });
        if (choice === "skip") {
          rows.push({ file: file.name, outcome: "skip", name: parsed.name });
        } else if (choice === "overwrite") {
          const at = list.findIndex(c => c.id === targetId), old = list[at];
          const merge = (old: Character): Character => ({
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
          });
          list[at] = merge(old);
          const row: BatchResultRow = { file: file.name, outcome: "overwrite", name: parsed.name };
          overwrites.push({ id: old.id, row, before: old, merge });
          // 簡介可能是自己寫的，不幫忙刪；但它還是照舊人設，要說一聲
          if (old.briefPersona && !parsed.briefPersona && old.persona !== parsed.persona) addNote(row, "簡量人設還是舊的，記得更新");
          finish(old.id, row);
        } else {
          const copy = withOwnAccount({ ...parsed, name: uniqueCopyName(parsed.name, list.map(c => c.name)) });
          list.push(copy);
          added.add(copy.id);
          finish(copy.id, { file: file.name, outcome: "copy", name: copy.name });
        }
      } catch (e) {
        const reason = e instanceof Error && e.message ? e.message : "無法讀取檔案";
        rows.push({ file: file.name, outcome: "fail", reason });
      }
    }
  }

  // 把讀好的一批一次寫入。cast：這批裡要當配角的，角色一存好就連關係；連不上就整批退回。
  async function saveCardImport(plan: CardImportPlan, cast?: { ids: ReadonlySet<string>; dropped: readonly string[]; link: () => void; undo: () => void }) {
    const { list, rows } = plan;
    const isDropped = (id: string) => cast?.dropped.includes(id) ?? false;
    for (const item of plan.items) if (isDropped(item.id)) Object.assign(item.row, { outcome: "skip", reason: "你在建立前移除了" });
    const added = new Set([...plan.added].filter(id => !isDropped(id)));
    const latest = loadCharacters();
    /** 讀卡之後別處新增、改過、刪掉的，都照現在的 */
    const now = latest.length > 0 || charactersCleared() ? latest : characters;
    const merged = [...now];
    const backups: Character[] = [];
    for (const { id, row, before, merge } of plan.overwrites) {
      if (isDropped(id)) continue;
      if (added.has(id)) { backups.push(before); continue; } // 蓋掉的是同一批前面那張：list 裡已經是新的
      const at = merged.findIndex(c => c.id === id);
      if (at < 0) { Object.assign(row, { outcome: "fail", reason: "要覆蓋的那位已經刪掉了，沒有匯入" }); continue; }
      backups.push(merged[at]);
      merged[at] = merge(merged[at]);
    }
    const items = plan.items.filter(item => item.row.outcome !== "fail" && item.row.outcome !== "skip");
    const bookRestores = items.filter(item => item.books.length > 0);
    const ownBooks = items.flatMap(({ id, ownBook, row }) => ownBook ? [{ id, book: ownBook, row }] : []);
    if (added.size > 0 || backups.length > 0) {
      // 新角色在目前畫面中心附近排成格狀，不需逐張點選放置
      // 照畫面寬度排成格子、從目前畫面左上開始往下排，不互相蓋住也不跑出左右邊（以前固定 4 欄、間距 220，手機上一半在螢幕外）
      const placed = placeInFreeSlots(list.filter(c => added.has(c.id)));
      const role = (c: Character) => cast?.ids.has(c.id) ? asSupporting(c) : c;
      try {
        onUpdateChars([...merged, ...list.filter(c => added.has(c.id)).map(c => placed.get(c.id) ?? c)].map(role));
        if (cast) {
          try { cast.link(); }
          catch (e) { saveCharacters(now); cast.undo(); onUpdateChars(now); throw e; }
        }
      } catch (e) {
        // 配角那邊可以再按一次，結果先不動
        if (!cast) for (const row of rows) if (row.outcome !== "skip" && row.outcome !== "fail") Object.assign(row, { outcome: "fail", reason: "沒有存進去，請再試一次" });
        throw e;
      }
      // 真的存進去了才寫世界觀、記版本
      for (const item of items) for (const note of applyCardRealWorld(item.id, item.realWorld)) addNote(item.row, note);
      for (const old of backups) backupCharacterVersion(old, "manual", "批次匯入覆蓋前備份");
      if (currentWorldId !== DEFAULT_CHARACTER_WORLD_ID) {
        added.forEach(id => moveCharacterToWorld(id, currentWorldId));
      }
    }
    // 卡裡帶的世界書：建立（同名同內容沿用、同名不同內容另存）並綁回角色，不改既有世界書；覆蓋角色時把他勾著的同名舊書換下來
    bookUi.begin();
    const resolveBookConflict = createConflictResolver(bookUi.askConflict);
    let booksCreated = 0;
    let booksReused = 0;
    /** 這一批寫進去、掛上的書：後面同名的不能不問就蓋掉 */
    const batchBooks = new Set<string>();
    for (const item of bookRestores) {
      try {
        const res = restoreCharacterWorldBooks(item.id, item.books, createWorldBook, item.row.outcome === "overwrite");
        if (res.replaced.length > 0) addNote(item.row, `換下了 ${res.replaced.length} 本舊的世界書，還留在世界書裡`);
        booksCreated += res.created;
        booksReused += res.reused;
        for (const id of res.bookIds) batchBooks.add(id);
      } catch (e) {
        console.error("restore character world books failed", e);
        addNote(item.row, `世界書${item.books.map(b => `「${b.name}」`).join("")}沒有存進去，角色有匯入`);
      }
    }
    // 外部卡附的世界書：同名的書內容不一樣就問，不自己覆蓋。進度條先收掉，不會透在詢問視窗後面
    if (ownBooks.length > 0) batchUi.setProgress(null);
    for (const item of ownBooks) {
      try {
        addNote(item.row, await importCardOwnBook(item.id, item.book, item.row.file, createWorldBook, resolveBookConflict, batchBooks));
      } catch (e) {
        console.error("import card world book failed", e);
        addNote(item.row, `附的世界書「${item.book.name}」沒有存進去，角色有匯入`);
      }
    }
    if (booksCreated + booksReused > 0) {
      onNotice(booksReused > 0
        ? `已一併匯入 ${booksCreated} 本世界書，沿用既有 ${booksReused} 本`
        : `已一併匯入 ${booksCreated} 本世界書`);
    }
  }

  /** 平常的匯入：讀完就存，最後列出結果 */
  async function handleImportFiles(files: File[]) {
    if (files.length === 0 || importingRef.current) return;
    importingRef.current = true;
    const plan = newImportPlan();
    try {
      const loose: File[] = [], packs: CastPackage[] = [];
      for (const file of files) {
        if (!isCastPackage(file)) { loose.push(file); continue; }
        try { packs.push(await readCastPackage(file)); }
        catch (e) { plan.rows.push({ file: file.name, outcome: "fail", reason: e instanceof Error && e.message ? e.message : "無法讀取檔案" }); }
      }
      const total = loose.length + packs.reduce((sum, pack) => sum + pack.cards.length, 0);
      let before = 0;
      const progress = (done: number) => batchUi.setProgress({ done: before + done, total });
      if (loose.length > 0) await readCardFiles(loose, plan, progress);
      before = loose.length;
      /** 每一包：誰叫什麼，照卡上的名字記；改名另存的也對得到 */
      const casts: { pack: CastPackage; items: CardImportPlan["items"] }[] = [];
      for (const pack of packs) {
        const from = plan.items.length;
        await readCardFiles(pack.cards, plan, progress);
        before += pack.cards.length;
        const items = plan.items.slice(from);
        for (const item of items) item.books = [...item.books, ...pack.books.filter(book => !item.books.some(own => own.name === book.name))];
        casts.push({ pack, items });
      }
      await saveCardImport(plan);
      for (const { pack, items } of casts) {
        const saved = items.filter(item => item.row.outcome !== "fail" && item.row.outcome !== "skip");
        moveCastToWorld(pack.world, saved.filter(item => plan.added.has(item.id)).map(item => item.id));
        const linked = linkCastRelations(pack.relations, new Map(saved.map(item => [item.cardName, item.id])));
        if (linked > 0) addNote(saved[0].row, `${pack.world ? `都放進「${pack.world}」，` : ""}連好 ${linked} 條同世界關係`);
      }
    } finally {
      batchUi.setProgress(null);
      importingRef.current = false;
      batchUi.setResults(plan.rows);
    }
  }

  // ── 生成配角 › 匯入角色卡、選已有的 ──
  const castActions: CastActions = {
    asking: Boolean(batchUi.asking || bookUi.asking),
    async pickCards(files, mainId) {
      if (importingRef.current) throw new Error("上一批還在讀，等一下再選");
      importingRef.current = true;
      pendingStyleRef.current = characters.find(c => c.id === mainId)?.polaroidStyle ?? 0;
      const plan = newImportPlan();
      try { await readCardFiles(files, plan, () => {}); }
      finally { importingRef.current = false; }
      const notes = plan.rows.filter(row => row.outcome === "fail").map(row => `${row.file}：${row.reason}`);
      const members: CastMember[] = [], others: string[] = [];
      for (const id of new Set(plan.items.map(item => item.id))) {
        const char = plan.list.find(c => c.id === id)!, fresh = plan.added.has(id);
        if (id === mainId) { others.push(`「${char.name}」是主角自己`); continue; }
        if (!fresh && !memberSet.has(id)) { others.push(`「${char.name}」在別的世界，要當配角得先把他移到這個世界`); continue; }
        const texts = plan.items.filter(item => item.id === id).flatMap(item => [...(item.ownBook?.entries ?? []), ...item.books.flatMap(book => book.entries)]);
        members.push({ ...char, tags: fresh ? char.tags : characters.find(c => c.id === id)?.tags ?? [], fresh, bookTexts: texts.filter(entry => !entry.disable).map(entry => entry.content) });
      }
      notes.push(...others.map(text => members.length > 0 ? `${text}，這張只會更新他的卡片` : `${text}，這張沒有匯入`));
      if (plan.rows.length > 0 && plan.rows.every(row => row.outcome === "skip")) notes.push("這幾張都略過了。想用已經有的那位，改按「選已有的」");
      return { plan, members, notes };
    },
    async confirm(mainId, picked, relations, allowAutoPost) {
      const plan = picked.plan as CardImportPlan | null;
      const { members } = picked;
      assertCastReady(mainId, members);
      let hidden: CastMember[] = [];
      const ids = new Set(members.map(m => m.id));
      const undo = castUndo();
      const link = () => { linkSupportingCast(mainId, members, relations, allowAutoPost); hidden = hideNewCastInStrategy(members); };
      if (members.some(m => !m.fresh)) keepAutoPostRule();
      if (plan) {
        if (importingRef.current) throw new Error("上一批還在存，等一下再按");
        importingRef.current = true;
        try { await saveCardImport(plan, { ids, dropped: picked.dropped ?? [], link, undo }); }
        finally { batchUi.setProgress(null); importingRef.current = false; }
      } else {
        const now = loadCharacters();
        onUpdateChars(now.map(c => ids.has(c.id) ? asSupporting(c) : c));
        try { link(); }
        catch (e) { saveCharacters(now); undo(); onUpdateChars(now); throw e; }
      }
      onUpdateChars(loadCharacters()); // 關係是存好角色才連的，這裡讓照片牆的線一起更新
      return { rows: plan?.rows ?? [], members, hidden, relations: relations.length } satisfies CastDone;
    },
  };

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
          <div className="mb-1">REMINDER:</div>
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
          <div className="border-b border-[#999] pb-0.5 mb-1">ROUTING SLIP</div>
          <div><strong>TO:</strong> Agent {hash % 99}</div>
          <div className="mt-2">Needs clearance.</div>
          {hash % 2 !== 0 && <div className="char-stamp-red" style={{ top: 20, right: -15, fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", transform: 'rotate(10deg)' }}>URGENT</div>}
        </>
      );
    } else if (item.type === 'torn') {
      baseClass = "char-paper-torn";
      content = (
        <>
          <div className="mb-1">Log Day {hash % 30}</div>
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

  const fileInput = (
    <input
      ref={fileRef} type="file" multiple accept=".json,.png,.zip,image/png,application/json,application/zip" className="hidden"
      onChange={async (e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        await handleImportFiles(files);
      }}
    />
  );
  /** 首頁的匯入／建立不先問照片牆比例，用正方，之後在編輯頁改 */
  const importFromHome = () => { setHomeSheet(null); pendingStyleRef.current = 0; fileRef.current?.click(); };
  const selected = listedCharacters.find(c => c.id === selectedId) ?? listedCharacters[0];

  return (
    <>
      {fileInput}
      {!boardOpen && (
        <PageShell
          title="角色"
          onBack={onClose}
          className="cs-home-page"
          rightAction={
            <>
              <button type="button" className="cs-head-btn" aria-label="搜尋角色" onClick={() => setHomeSheet("search")}><SearchGlass /></button>
              <button type="button" className="cs-head-btn" aria-label="新增角色" onClick={() => setHomeSheet("add")}><Plus size={29} /></button>
            </>
          }
        >
          <CharacterHome
            key={currentWorldId}
            characters={listedCharacters}
            worldName={currentGroup?.name ?? "預設世界"}
            selectedId={selected?.id ?? ""}
            onSelect={onSelectId}
            onOpen={onSelect}
            onEdit={onEdit}
            onChat={onChat}
            onOpenWorlds={() => setHomeSheet("worlds")}
            onCreate={() => onCreate(0)}
            onImport={importFromHome}
          />
        </PageShell>
      )}

      {homeSheet === "search" && (
        <CharacterSearch
          characters={orderCharacters(characters)}
          worldGroups={worldGroups}
          onClose={() => setHomeSheet(null)}
          onPick={(char, worldId) => {
            setHomeSheet(null);
            if (worldId) selectWorld(worldId);
            onSelectId(char.id);
          }}
        />
      )}
      {homeSheet === "add" && (
        <SkySheet title="新增角色" note={`會放進「${currentGroup?.name ?? "預設世界"}」`} onClose={() => setHomeSheet(null)}>
          <div className="cs-list">
            <SheetRow icon={<Plus size={18} />} label="建立角色" onClick={() => { setHomeSheet(null); onCreate(0); }} />
            <SheetRow icon={<Download size={18} />} label="匯入角色卡" hint="JSON、PNG，可多選" onClick={importFromHome} />
            <SheetRow icon={<UsersRound size={18} />} label="生成配角" hint="AI" onClick={() => { setHomeSheet(null); setShowNpcGen(true); }} />
          </div>
        </SkySheet>
      )}
      {homeSheet === "worlds" && (
        <SkySheet title="世界" onClose={() => setHomeSheet(null)}>
          <div className="cs-list">
            {worldGroups.map(group => (
              <SheetRow key={group.id} label={group.name} hint={`${group.memberIds.length} 位`} checked={group.id === currentWorldId} onClick={() => { selectWorld(group.id); setHomeSheet(null); }} />
            ))}
          </div>
          <div className="cs-list">
            <SheetRow icon={<Images size={18} />} label="照片牆與關係線" hint={`${relationLines.length} 組關係`} onClick={() => { setHomeSheet(null); onBoardOpen(true); }} />
            <SheetRow icon={<Pencil size={17} />} label="編輯這個世界" onClick={() => { setHomeSheet(null); setShowWorldEditor(true); }} />
            {selected && worldGroups.length > 1 && (
              <SheetRow icon={<ArrowRightLeft size={17} />} label={`把${selected.name || "未命名"}移到別的世界`} onClick={() => { setHomeSheet(null); setActiveMoveChar(selected); }} />
            )}
            <SheetRow icon={<Plus size={18} />} label="新建世界" onClick={() => { setHomeSheet(null); setShowNewWorld(true); }} />
          </div>
        </SkySheet>
      )}

      {boardOpen && (
      <PageShell
        title={isEditing ? "編輯排版" : "照片牆"}
        onBack={() => { if (isEditing) toggleEditing(); onBoardOpen(false); }}
        className="char-board"
        rightAction={
          <>
            {isEditing && (
              <button type="button" className="cs-head-btn" onClick={() => tidyCharacters()} aria-label="排整齊" title="排整齊"><LayoutGrid size={19} /></button>
            )}
            <button type="button" className="cs-head-btn" onClick={() => resetViewToFit()} aria-label="恢復視角" title="恢復視角"><Scan size={19} /></button>
            <button type="button" className="cs-head-btn" onClick={() => toggleEditing()} aria-pressed={isEditing} aria-label="編輯排版"><Pencil size={18} /></button>
          </>
        }
        footer={
          <div className="char-bottom-bar">
            <div className="wt-bottom-pill">
              <button type="button" className="wt-bottom-pill-btn" onClick={() => { pendingActionRef.current = 'import'; setShowStylePicker(true); }}><Download size={17} /><span>匯入</span></button>
              <button type="button" className="wt-bottom-pill-btn" onClick={() => { pendingActionRef.current = 'create'; setShowStylePicker(true); }}><Plus size={18} /><span>建立</span></button>
              {isEditing && (
                <button type="button" className="wt-bottom-pill-btn" onClick={() => setIsPropsMenuOpen(true)}><StickyNote size={17} /><span>道具</span></button>
              )}
              <button type="button" className="wt-bottom-pill-btn" onClick={() => setShowNpcGen(true)}><UsersRound size={17} /><span>配角</span></button>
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
            {placementActive ? "點畫布放置" : "點兩張照片拉關係線，拖到上方可換世界"}
          </span>
        ) : (
          <div key={currentWorldId} className="char-quick-list" role="group" aria-label="快速開啟角色卡">
            {listedCharacters.map(character => (
              <button type="button" key={character.id} onClick={() => onSelect(character)}>
                <span className="cs-thumb"><Portrait char={character} /></span>
                <span>{character.name || "未命名"}</span>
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
            從 <strong>{nameById.get(linkFromId) ?? "?"}</strong> 拉線：再點另一張照片，點空白處取消
          </div>
        )}
        {worldCharacters.length === 0 && worldBgItems.length === 0 ? (
          <div className="char-empty" style={{ zIndex: 100 }}>
            <p className="char-empty-text">這個世界還沒有人</p>
            <p className="char-empty-sub">在下面建立或匯入角色，也能從別的世界把照片拖過來</p>
          </div>
        ) : (
          <div className="char-infinite-container absolute w-0 h-0 origin-top-left" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${pan.zoom})` }}>
            {/* 連線原本在這裡渲染，現在移到了下方，確保它覆蓋在拍立得照片的上方 */}

            {worldBgItems.map(item => (
              <DraggableNode
                key={item.id} id={item.id} x={item.x} y={item.y} rot={item.rot} zIndex={Math.min(item.zIndex, 99)} // 照片從 100 起跳：角色多、道具也多時不能蓋住照片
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
                  onClick={isEditing ? undefined : () => onSelect(char)}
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
                      style={portraitStyle(char)}
                    /> : <CharAvatarFallback name={char.name} />}
                    <button
                      className="tap-44 tap-44-lg char-polaroid-menu-btn absolute top-1 right-1 w-6 h-6 bg-black/20 text-white rounded-full flex items-center justify-center cursor-pointer hover:bg-black/40 transition-colors z-10"
                      onClick={(e) => { e.stopPropagation(); setActiveMoveChar(char); }}
                      aria-label="轉移世界"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle></svg>
                    </button>
                  </div>
                  <div className="char-polaroid-text">{char.name || "未命名"}</div>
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
                    {/* 深色底襯＋淺色線，壓在照片或天空上都看得到 */}
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="rgb(9 16 38 / 45%)" strokeWidth="3.4" strokeLinecap="round" />
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--cs-line)" strokeWidth="1.4" strokeLinecap="round" />

                    <circle cx={x1} cy={y1} r="4" fill="var(--cs-line)" stroke="rgb(9 16 38 / 60%)" />
                    <circle cx={x2} cy={y2} r="4" fill="var(--cs-line)" stroke="rgb(9 16 38 / 60%)" />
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
                          className={`char-relation-tag ${isEditing ? 'cursor-pointer pointer-events-auto' : 'pointer-events-none'}`}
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
                    <CharAvatarFallback name={pendingPlacementChar.name} />
                  )}
                </div>
                <div className="char-polaroid-text ts-10">{pendingPlacementChar.name || "未命名"}</div>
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
      )}

      {deleteConfirm && (
        <div
          className="modal-overlay"
          style={{ zIndex: 8000000 }}
          onClick={() => {
            if (deleteConfirmReady && !deleteBusy) setDeleteConfirm(null);
          }}
        >
          <div className="char-punched-hole-note" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3>{deleteConfirm.type === "char" ? `刪除「${nameById.get(deleteConfirm.id) ?? "未命名"}」？` : "丟掉這個道具？"}</h3>
            <p>{deleteConfirm.type === "char"
              ? "角色檔案、聯絡人和你們的私聊紀錄會一起刪除；他會從群聊成員中移除，群聊和群聊紀錄保留。刪掉後無法復原。"
              : "只會從照片牆拿掉，丟掉後無法復原。"}</p>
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
              >取消</button>
              <button className="char-punched-hole-btn danger" disabled={!deleteConfirmReady || deleteBusy} onClick={async () => {
                if (!deleteConfirmReady || deleteBusy) return;
                const target = deleteConfirm;
                setDeleteBusy(true);
                try {
                  if (target.type === 'char') {
                    const removed = await cleanupDeletedCharacter({ id: target.id, name: characters.find(c => c.id === target.id)?.name ?? "" }, deleteMemories);
                    onUpdateChars(characters.filter(c => c.id !== target.id));
                    onNotice?.(characterDeletedNotice(removed));
                  } else {
                    onUpdateBgItems((bgItems || []).filter(b => b.id !== target.id));
                    onNotice?.("已丟掉道具");
                  }
                  setDeleteConfirm(null);
                } catch (error) {
                  console.error("[Character] delete failed:", error);
                  setDeleteBusy(false);
                  onNotice?.(characterDeleteFailure(error));
                }
              }}>{deleteBusy ? "刪除中…" : "刪除"}</button>
            </div>
          </div>
        </div>
      )}

      {batchUi.dialogs}
      {bookUi.dialogs}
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
          defaultId={boardOpen ? undefined : selected?.id}
          characters={listedCharacters}
          otherWorlds={characters.length > worldCharacters.length}
          castActions={castActions}
          onClose={() => setShowNpcGen(false)}
          onConfirm={handleNpcGenerated}
        />
      )}

      {/* 世界卷宗編輯 */}
      {showWorldEditor && currentGroup && (
        <WorldCaseSheet
          group={currentGroup}
          homeName={homeWorldName}
          onRename={name => renameCharacterWorldGroup(currentGroup.id, name)}
          onUpdateDescription={description => updateCharacterWorldDescription(currentGroup.id, description)}
          onDelete={() => {
            deleteCharacterWorldGroup(currentGroup.id);
            setShowWorldEditor(false);
            selectWorld(DEFAULT_CHARACTER_WORLD_ID);
            onNotice(`世界已刪除，角色移回「${homeWorldName}」`);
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
            onNotice(`已建立世界「${group.name}」`);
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
        <SkySheet title="照片牆上的比例" note="之後在編輯角色裡隨時能改" onClose={() => setShowStylePicker(false)}>
          <div className="cs-formats">
            {[
              { label: '正方', cls: 'ratio-square' },
              { label: '直式', cls: 'ratio-portrait' },
              { label: '橫式', cls: 'ratio-landscape' },
              { label: '16:9', cls: 'ratio-16-9' },
              { label: '9:16', cls: 'ratio-9-16' },
            ].map((style, idx) => (
              <button
                key={idx}
                type="button"
                className="char-format-choice"
                onClick={() => {
                  pendingStyleRef.current = idx;
                  setShowStylePicker(false);
                  if (pendingActionRef.current === 'import') {
                    fileRef.current?.click();
                  } else {
                    onCreate(idx);
                  }
                }}
              >
                <div className={`char-polaroid ${style.cls} w-9 pointer-events-none relative`} style={{ padding: '2px 2px 8px' }}>
                  <div className="char-polaroid-img-wrapper" />
                </div>
                <span>{style.label}</span>
              </button>
            ))}
          </div>
        </SkySheet>
      )}

      {/* Props picker popup */}
      {isPropsMenuOpen && (
        <SkySheet title="放道具" note="選一個，再點照片牆上要放的位置" onClose={() => setIsPropsMenuOpen(false)}>
        <div className="cs-formats">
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
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        </SkySheet>
      )}

      {/* 轉移世界 Modal */}
      {activeMoveChar && (
        <SkySheet title={`把${activeMoveChar.name || "未命名"}移到`} onClose={() => setActiveMoveChar(null)}>
          <div className="cs-list">
            {worldGroups.filter(g => g.id !== currentWorldId).map(group => (
              <SheetRow
                key={group.id}
                label={group.name}
                hint={`${group.memberIds.length} 位`}
                onClick={() => {
                  moveCharacterToWorld(activeMoveChar.id, group.id);
                  setActiveMoveChar(null);
                }}
              />
            ))}
            {worldGroups.length <= 1 && <p className="cs-none">還沒有其他世界可以移過去</p>}
          </div>
        </SkySheet>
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
    dragStart.current.moved = false; // 上一次拖曳留下的，不能攔到這次按的按鈕
    if (pinchRef?.current) return;
    if (!isEditing && onClick) {
      // Non-edit mode: let click through for card open
      return;
    }
    if (!isEditing) return;
    if ((e.target as HTMLElement).closest('button')) return; // 按到按鈕裡的圖示也算按鈕
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { cx: e.clientX, cy: e.clientY, startX: pos.x, startY: pos.y, moved: false };
    setIsDragging(true);
    onDragActiveChange?.(true);
  }
  /** 回到拖之前的位置，不存 */
  function putBack() {
    setPos({ x: dragStart.current.startX, y: dragStart.current.startY });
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
        onDragMoveAt?.(-1, -1); // 世界分頁的亮框一起收掉
        putBack();
      }
      return;
    }
    if (!isDragging) return;
    const dx = (e.clientX - dragStart.current.cx) / zoom;
    const dy = (e.clientY - dragStart.current.cy) / zoom;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      dragStart.current.moved = true;
    }
    if (!dragStart.current.moved) return; // 手指抖一下還算點按，照片不動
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
        putBack();
        return;
      }
      // 落點被外部消費（如拖到世界 tab 上歸檔）→ 位置回彈，不落座標
      if (dragStart.current.moved && onDropAt?.(id, e.clientX, e.clientY)) {
        putBack();
        return;
      }
    }
    if (dragStart.current.moved) onDragEnd(id, pos.x, pos.y);
  }
  /** 系統中斷了手勢（來電、返回手勢）：不是使用者放手，回原位 */
  function handlePointerCancel(e: React.PointerEvent) {
    if (!isDragging) return;
    setIsDragging(false);
    e.currentTarget.releasePointerCapture(e.pointerId);
    if (typeof document !== 'undefined') {
      onDragActiveChange?.(false);
      onOverTrashChange?.(false);
      (e.currentTarget as HTMLElement).classList.remove('drag-over-trash');
      onDragMoveAt?.(-1, -1);
    }
    putBack();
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
}: {
  onOpenRelated?: (target: "realworld" | "binding" | "chatinfo" | "worldbook") => void;
  char: Character;
  isEditing?: boolean;
  isExisting?: boolean;
  onBack: () => void;
  onEdit: () => void;
  onCancelEdit?: () => void;
  onSave?: (data: CharacterImportData, createVersion: boolean, world: Partial<WorldViewValue>) => void;
  onRestoreVersion?: (version: CharacterVersion) => void;
  onDelete: (withMemories: boolean) => void | Promise<void>;
  onExportJson: () => void;
  onExportPng: () => Promise<void>;
  onNotice?: (text: string) => void;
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
  const [exampleDialogue, setExampleDialogue] = useState(char.exampleDialogue || "");
  const [briefPersona, setBriefPersona] = useState(char.briefPersona || "");
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefError, setBriefError] = useState("");
  /** 生成時內容又被改過：先放旁邊，要不要換由使用者決定 */
  const [briefOffer, setBriefOffer] = useState("");
  const briefRequest = useRef(0);
  const live = useRef({ persona, personality, briefPersona });
  live.current = { persona, personality, briefPersona };
  /** 打字當下就記，不等重畫：剛好同時收到生成結果也認得出改過 */
  const editText = (field: keyof typeof live.current, set: (value: string) => void) => (value: string) => { live.current = { ...live.current, [field]: value }; set(value); };
  const [timeZone, setTimeZone] = useState(char.timeZone || "");
  // 已存在的角色：時區只在「現實世界 → 角色」改，這裡只顯示、點了過去
  const timeZoneOwnedByRealWorld = isExisting && Boolean(onOpenRelated);
  const [tags, setTags] = useState<string[]>(char.tags || []);
  const [tagInput, setTagInput] = useState("");
  const [showTimeZonePicker, setShowTimeZonePicker] = useState(false);
  const [timeZoneSearch, setTimeZoneSearch] = useState(char.timeZone || "");
  /** 打的不是真的時區就按了完成：在輸入框下面說，重新輸入就收掉 */
  const [timeZoneMissing, setTimeZoneMissing] = useState(false);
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
  const avatarRequest = useRef(0);
  // 世界觀跟「現實世界」是同一份，不在角色卡裡；按了儲存才寫
  const [world, setWorld] = useState(() => { const base = worldViewValueOf(char.id); return { base, now: base }; });
  useEffect(() => {
    const sync = () => setWorld((draft) => rebaseWorldView(draft, worldViewValueOf(char.id)));
    window.addEventListener(REAL_WORLD_UPDATED_EVENT, sync);
    return () => window.removeEventListener(REAL_WORLD_UPDATED_EVENT, sync);
  }, [char.id]);
  const editWorld = (patch: Partial<WorldViewValue>) => setWorld((draft) => ({ ...draft, now: { ...draft.now, ...patch } }));
  const signature = useSignatureDraft(char, isEditing);
  const heroPhotoRef = usePortraitFly(char.id, isEditing);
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
      modelLabel: `角色編輯 · ${char.name || "新角色"}`, // 還沒儲存的名字不送給模型
      fields: { _characterId: char.id || "" },
    });
  }, [isEditing, name, char.name, char.id]);

  // 有還沒儲存的改動才讓小助手出現「帶上」按鈕；只登記一次，打字不通知，內容等按了才讀
  const cardNow: MascotCardFields = { id: isExisting ? char.id : "", name, personality, briefPersona, timeZone, persona, exampleDialogue };
  const cardRef = useRef(cardNow);
  cardRef.current = cardNow;
  const cardChanged = isEditing && (["name", "personality", "briefPersona", "timeZone", "persona", "exampleDialogue"] as const).some((key) => cardNow[key] !== (char[key] || ""));
  useEffect(() => {
    if (!cardChanged) return;
    setMascotUnsavedCard({ read: () => cardRef.current });
    return () => setMascotUnsavedCard(null);
  }, [cardChanged, char.id]);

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
    if (exampleDialogue !== (char.exampleDialogue || "")) return true;
    if (briefPersona !== (char.briefPersona || "")) return true;
    if (timeZone !== (char.timeZone || "")) return true;
    if (avatar !== (char.avatar || null)) return true;
    if (signature.dirty) return true;
    if (Object.keys(worldViewChanges(world)).length > 0) return true;
    if (polaroidStyle !== (char.polaroidStyle ?? 0)) return true;
    if (polaroidSize !== (char.polaroidSize ?? "random")) return true;
    if (polaroidImageX !== (char.polaroidImageX ?? 50)) return true;
    if (polaroidImageY !== (char.polaroidImageY ?? 50)) return true;
    if (polaroidImageZoom !== (char.polaroidImageZoom ?? 1)) return true;
    const origTags = char.tags || [];
    if (tagInput.trim()) return true;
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
      // 離開編輯：還在路上的簡介和照片都不要了
      briefRequest.current++;
      avatarRequest.current++;
      setBriefBusy(false);
      setBriefOffer("");
      setAvatarBusy(false);
      setShowUrlInput(false);
      setUrlInput("");
      setName(char.name || "");
      setPersona(char.persona || "");
      setPersonality(char.personality || "");
      setExampleDialogue(char.exampleDialogue || "");
      setBriefPersona(char.briefPersona || "");
      setBriefError("");
      setTimeZone(char.timeZone || "");
      setTimeZoneSearch(char.timeZone || "");
      setShowTimeZonePicker(false);
      setTags(char.tags || []);
      setTagInput("");
      setAvatar(char.avatar || null);
      const base = worldViewValueOf(char.id);
      setWorld({ base, now: base });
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
    const request = ++avatarRequest.current;
    setAvatarBusy(true);
    try {
      const url = await fileToDataUrl(file, {
        maxSize: 1280,
        quality: 0.86,
        maxBytes: CHARACTER_AVATAR_MAX_BYTES,
        fallbacks: CHARACTER_AVATAR_COMPRESSION_FALLBACKS,
      });
      if (request === avatarRequest.current) setAvatar(url); // 等的時候又換了別的，以後來的為準
    } catch (error) {
      console.error("Failed to optimize character avatar", error);
      if (request === avatarRequest.current) onNotice(error instanceof Error ? error.message : "圖片處理失敗，請更換圖片");
    } finally {
      if (request === avatarRequest.current) setAvatarBusy(false);
    }
  }

  function handleAvatarUrl() {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (!/^(?:https?:\/\/|data:image\/)/.test(trimmed)) { onNotice("圖片網址要用 https:// 開頭"); return; }
    avatarRequest.current++;
    setAvatarBusy(false);
    setAvatar(trimmed);
    setShowUrlInput(false);
    setUrlInput("");
  }

  /** 已加入的標籤，加上輸入框裡還沒按「加入」的 */
  function tagsWithTyped(): string[] {
    return Array.from(new Set([...tags, ...tagInput.split(/[,，]/).map(x => x.trim()).filter(Boolean)]));
  }

  function handleAddTag() {
    if (!tagInput.trim()) return;
    setTags(tagsWithTyped());
    setTagInput("");
  }

  function commitSave(createVersion: boolean) {
    // 已存在的角色時區改在「現實世界」設定，這裡存檔時沿用最新的值，不蓋回舊的
    const trimmedTimeZone = (timeZoneOwnedByRealWorld ? (loadCharacters().find(c => c.id === char.id)?.timeZone ?? "") : timeZone).trim();
    const normalizedTimeZone = trimmedTimeZone ? normalizeTimeZone(trimmedTimeZone) : undefined;
    if (onSave) {
      const trimmedBrief = briefPersona.trim();
      onSave({
        name: name.trim() || char.name || "未命名",
        persona,
        personality: personality.trim() || undefined,
        exampleDialogue: exampleDialogue.trim() || undefined,
        briefPersona: trimmedBrief || undefined,
        // 簡介變動才重新整理時間戳；未動則保留原值（供「設定已更新」過期提示判斷）
        briefPersonaUpdatedAt: trimmedBrief
          ? (trimmedBrief !== (char.briefPersona || "").trim() ? new Date().toISOString() : char.briefPersonaUpdatedAt)
          : undefined,
        timeZone: normalizedTimeZone,
        tags: tagsWithTyped(),
        avatar: avatar ?? null,
        ...signature.value,
        polaroidStyle,
        polaroidSize,
        polaroidImageX: clampCharacterImageValue(polaroidImageX, 0, 100, 50),
        polaroidImageY: clampCharacterImageValue(polaroidImageY, 0, 100, 50),
        polaroidImageZoom: clampCharacterImageValue(polaroidImageZoom, 1, 3, 1),
      }, createVersion, worldViewChanges(world));
    }
  }

  function handleSave() {
    if (!name.trim()) {
      onNotice("先幫角色取個名字");
      return;
    }
    if (avatarBusy) {
      onNotice("照片還在處理，好了再按儲存");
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
    const request = ++briefRequest.current, before = live.current;
    setBriefBusy(true);
    setBriefError("");
    setBriefOffer("");
    try {
      const text = await generateBriefPersonaText({
        ...char,
        name: name.trim() || char.name || "未命名角色",
        persona,
        personality: personality.trim() || undefined,
      });
      if (request !== briefRequest.current) return;
      const now = live.current;
      if (now.briefPersona === before.briefPersona && now.persona === before.persona && now.personality === before.personality) setBriefPersona(text);
      else setBriefOffer(text);
    } catch (error) {
      if (request === briefRequest.current) setBriefError(error instanceof Error ? error.message : String(error));
    } finally {
      if (request === briefRequest.current) setBriefBusy(false);
    }
  }

  // Helper limits
  const timeZoneOptions = getCharacterTimeZoneOptions(timeZone || timeZoneSearch);
  const timeZoneQuery = timeZoneSearch.trim().toLowerCase();
  const matchedTimeZoneOptions = timeZoneQuery
    ? timeZoneOptions.filter(option => option.toLowerCase().includes(timeZoneQuery))
    : timeZoneOptions;
  const filteredTimeZoneOptions = matchedTimeZoneOptions.slice(0, 80);
  const hasMoreTimeZoneOptions = matchedTimeZoneOptions.length > filteredTimeZoneOptions.length;

  function openTimeZonePicker() {
    setTimeZoneMissing(false);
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
    const typed = timeZoneSearch.trim();
    const zone = normalizeTimeZone(typed);
    // 不是真的時區就不收：收了存檔時也會被丟掉
    if (typed && !zone) { setTimeZoneMissing(true); return; }
    setTimeZone(zone ?? "");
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
    const state = previewImageState.current;
    if (state.x === 50 && state.y === 50 && state.zoom === 1) {
      // 沒調過的照片預設偏上裁：從畫面上看到的位置接著調，不會一碰就跳到正中間
      const box = previewRef.current?.getBoundingClientRect();
      state.y += Math.min(42, getCharacterImagePositionLimit(1, previewImageNaturalSize.width, previewImageNaturalSize.height, box?.width || 0, box?.height || 0).y);
      setPolaroidImageY(state.y);
    }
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

  const basicRows = (
    <>
      <div className="cs-field">
        <span className="cs-field-label">標籤</span>
        <div className="cs-tags">
          {tags.map((t, i) => (
            <span key={i} className="cs-tag">
              {t}
              {isEditing && (
                <button type="button" onClick={() => setTags(tags.filter((_, idx) => idx !== i))} aria-label={`移除標籤 ${t}`}>×</button>
              )}
            </span>
          ))}
          {tags.length === 0 && !isEditing && <span className="cs-field-value">—</span>}
          {isEditing && (
            <span className="cs-inline">
              <input
                className="cs-input"
                value={tagInput}
                onChange={e => setTagInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); handleAddTag(); } }}
                placeholder="新增標籤"
                aria-label="新增標籤"
              />
              <button type="button" className="cs-mini" onClick={handleAddTag}>加入</button>
            </span>
          )}
        </div>
      </div>
      <div className="cs-field">
        <span className="cs-field-label">時區</span>
        {timeZoneOwnedByRealWorld ? (
          isEditing
            ? <span className="cs-field-value">{timeZone || "跟隨手機"}</span>
            : <button type="button" className="cs-field-value cs-field-link" onClick={() => onOpenRelated?.("realworld")}>{timeZone || "跟隨手機"}<ChevronRight size={15} aria-hidden="true" /></button>
        ) : isEditing ? (
          <button type="button" className="cs-field-value cs-field-link" onClick={openTimeZonePicker}>{timeZone || "跟隨手機"}<ChevronRight size={15} aria-hidden="true" /></button>
        ) : (
          <span className="cs-field-value">{timeZone || "跟隨手機"}</span>
        )}
      </div>
    </>
  );

  const archiveFrame = (
    <SkyFile editing={isEditing}>
      <section className="cs-hero">
        <button
          ref={heroPhotoRef}
          type="button"
          className="cs-portrait"
          disabled={!isEditing || avatarBusy}
          aria-label={isEditing ? "更換照片" : undefined}
          onClick={() => fileRef.current?.click()}
        >
          <Portrait large char={{ name: name || "新", avatar, polaroidImageX, polaroidImageY, polaroidImageZoom }} />
        </button>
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
        {isEditing ? (
          <div className="cs-photo-actions">
            <button type="button" className="cs-btn" disabled={avatarBusy} onClick={() => fileRef.current?.click()}>{avatarBusy ? "處理中…" : "更換照片"}</button>
            <button type="button" className="cs-btn" aria-expanded={showUrlInput} onClick={() => setShowUrlInput((v) => !v)}>貼圖片網址</button>
          </div>
        ) : (
          <h2>{name || "未命名"}</h2>
        )}
      </section>

      {isEditing && showUrlInput && (
        <section className="cs-panel cs-inline">
          <input
            className="cs-input"
            placeholder="https://"
            aria-label="圖片網址"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleAvatarUrl(); }}
          />
          <button type="button" className="cs-mini" onClick={handleAvatarUrl}>套用</button>
        </section>
      )}

      <section className="cs-panel">
        {isEditing ? (
          <>
            <label className="cs-field">
              <span className="cs-field-label">名字</span>
              <input className="cs-input" placeholder="名字或代號" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {basicRows}
          </>
        ) : (
          <>
            {basicRows}
            <div className="cs-field">
              <span className="cs-field-label">帳號</span>
              <span className="cs-field-value select-text cursor-text">{char.wechatID || "—"}</span>
            </div>
            <div className="cs-field">
              <span className="cs-field-label">更新</span>
              <span className="cs-field-value">{char.updatedAt ? new Date(char.updatedAt).toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" }) : "—"}</span>
            </div>
            <div className="cs-field">
              <span className="cs-field-label">編號</span>
              <span className="cs-field-value">{characterFileCode(char.id)}</span>
            </div>
          </>
        )}
      </section>

      {isEditing && <SignatureField className="cs-panel" name={name} value={signature.value} onChange={signature.onChange} />}

      <section className="cs-panel cs-prose">
        <h3>人設</h3>
        {isEditing
          ? <AutoResizingTextarea value={persona} onChange={editText("persona", setPersona)} placeholder="背景、個性、說話方式…" label="人設" minHeight={140} />
          : <LongText text={persona || "還沒寫人設"} />}
        {(isEditing || personality.trim()) && (
          <>
            <h3>性格</h3>
            {isEditing
              ? <AutoResizingTextarea value={personality} onChange={editText("personality", setPersonality)} placeholder="幾個字形容他的性格" label="性格" minHeight={72} />
              : <LongText text={personality} />}
          </>
        )}
        {(isEditing || exampleDialogue.trim()) && (
          <>
            <h3>範例對話</h3>
            <small>選填。只給他學說話的語氣，裡面的事不算發生過，也不會進記憶。</small>
            {isEditing
              ? <AutoResizingTextarea value={exampleDialogue} onChange={setExampleDialogue} placeholder="貼幾句他平常會怎麼說話" label="範例對話" minHeight={72} />
              : <LongText text={exampleDialogue} />}
          </>
        )}
        {/* 簡量人設 — 注入到同世界有關係角色的上下文，防對方 OOC */}
        {(isEditing || briefPersona.trim()) && (
          <>
            <div className="cs-prose-head">
              <h3>簡量人設</h3>
              {isEditing && (
                <button type="button" className="cs-mini" disabled={briefBusy} onClick={handleGenerateBrief}>
                  {briefBusy ? "生成中…" : briefPersona.trim() ? "重新生成" : "AI 生成"}
                </button>
              )}
            </div>
            <small>
              會給同世界和 TA 有關係的角色看，提到 TA 時才不會走樣。
              {!isEditing && isBriefPersonaStale(char) ? "設定已更新，建議重新生成。" : ""}
            </small>
            {briefError && <small className="cs-error"><ErrorText text={briefError} /></small>}
            {isEditing && briefOffer && (
              <>
                <small>生成的時候內容又改過，先不蓋掉。AI 寫的是：{briefOffer}</small>
                <div className="cs-inline" style={{ marginBottom: 10 }}>
                  <button type="button" className="cs-mini" onClick={() => { setBriefPersona(briefOffer); setBriefOffer(""); }}>換成這份</button>
                  <button type="button" className="cs-mini" onClick={() => setBriefOffer("")}>不用</button>
                </div>
              </>
            )}
            {isEditing
              ? <AutoResizingTextarea value={briefPersona} onChange={editText("briefPersona", setBriefPersona)} placeholder="按「AI 生成」濃縮人設，或自己寫 100～200 字" label="簡量人設" minHeight={72} />
              : <LongText text={briefPersona} />}
          </>
        )}
      </section>

      {isEditing && (
        <section className="cs-panel cs-prose">
          <WorldViewFields look="card" value={world.now} onChange={editWorld} />
          <MeetFields look="card" value={world.now} onChange={editWorld} />
        </section>
      )}

      {isEditing && (
        <section className="cs-panel cs-prose">
          <h3>照片取景</h3>
          <small>拖動或雙指縮放，首頁和照片牆都照這個取景。</small>
          <div className="cs-frame">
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
                    ...portraitStyle({ polaroidImageX, polaroidImageY, polaroidImageZoom }),
                  }}
                />
              ) : (
                <CharAvatarFallback name={name || char.name} />
              )}
            </div>
          </div>
          <h4>照片牆比例</h4>
          <div className="cs-choices">
            {POLAROID_RATIOS.map((ratio, index) => (
              <button key={ratio.label} type="button" aria-pressed={polaroidStyle === index} onClick={() => setPolaroidStyle(index)}>{ratio.label}</button>
            ))}
          </div>
          <h4>照片牆大小</h4>
          <div className="cs-choices">
            {([
              ["random", "隨機"],
              ["small", "小"],
              ["medium", "中"],
              ["large", "大"],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={polaroidSize === value} onClick={() => setPolaroidSize(value)}>{label}</button>
            ))}
          </div>
        </section>
      )}

      {!isEditing && isExisting && onOpenRelated && (
        <section className="cs-panel cs-links">
          {([
            ["chatinfo", "開始聊天"],
            ["realworld", "現實世界"],
            ["binding", "API 套用規則"],
            ["worldbook", "世界書"],
          ] as const).map(([target, label]) => (
            <SheetRow key={target} label={label} onClick={() => onOpenRelated(target)} />
          ))}
        </section>
      )}

      {isEditing ? (
        <div className="cs-actions">
          <button type="button" className="cs-btn" onClick={() => { if (isDirty()) { setShowUnsavedConfirm("cancel"); } else { onCancelEdit?.(); } }}>取消</button>
          <button type="button" className="cs-btn cs-btn-primary" onClick={handleSave}>儲存</button>
        </div>
      ) : (
        <section className="cs-panel cs-links">
          <button type="button" className="cs-row" onClick={onExportPng}><Images size={17} /><span className="cs-row-label">匯出圖片</span></button>
          <button type="button" className="cs-row" onClick={onExportJson}><FileJson size={17} /><span className="cs-row-label">匯出 JSON</span></button>
          <button type="button" className="cs-row cs-row-danger" onClick={() => setConfirmDelete(true)}><Trash2 size={17} /><span className="cs-row-label">刪除角色</span></button>
        </section>
      )}
    </SkyFile>
  );


  return (
    <PageShell
      key={isEditing ? "edit" : "view"} // 看和編輯是兩頁：各自從最上面開始，底圖的明暗也跟著重算
      title={isEditing ? (isExisting ? "編輯角色卡" : "新增角色卡") : "角色檔案"}
      onBack={handleBack}
      className="cs-file-page"
      rightAction={isEditing ? (
        <button type="button" className="cs-head-text" onClick={handleSave}>儲存</button>
      ) : (
        <>
          {isExisting && (
            <button type="button" className="cs-head-btn" onClick={openVersionHistory} aria-label="角色卡歷史版本" title="歷史版本">
              <History size={20} />
            </button>
          )}
          <button type="button" className="cs-head-btn" onClick={onEdit} aria-label="編輯角色卡">
            <Pencil size={19} />
          </button>
        </>
      )}
    >
      {archiveFrame}

      {showSaveVersionConfirm && (
        <div className="modal-overlay" data-ui="modal" onClick={() => setShowSaveVersionConfirm(false)}>
          <div className="modal-dialog" data-ui="modal-dialog" role="dialog" aria-modal="true" aria-label="儲存角色卡" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" data-ui="modal-header"><h3 className="modal-title">儲存角色卡</h3></div>
            <div className="modal-body" data-ui="modal-body">
              <p>現在是 V{getCharacterCurrentVersion(char.id)}。可以先留一份修改前的舊卡，或直接覆蓋。</p>
            </div>
            <div className="cs-stack">
              <button type="button" className="cs-btn cs-btn-primary" onClick={() => { setShowSaveVersionConfirm(false); commitSave(true); }}>
                備份舊卡並儲存為 V{getCharacterNextVersion(char.id)}
              </button>
              <button type="button" className="cs-btn" onClick={() => { setShowSaveVersionConfirm(false); commitSave(false); }}>覆蓋現在的版本</button>
              <button type="button" className="cs-btn cs-btn-plain" onClick={() => setShowSaveVersionConfirm(false)}>取消</button>
            </div>
          </div>
        </div>
      )}

      {/* 確認刪除時先收起清單：清單疊在確認視窗上面，會按不到 */}
      {showVersions && !deleteVersionTarget && (
        <SkySheet title="歷史版本" note={`目前是 V${getCharacterCurrentVersion(char.id)}`} onClose={() => setShowVersions(false)}>
          {versions.length === 0 && <p className="cs-none">還沒有歷史版本。編輯儲存或由小卷修改後會自動留一份。</p>}
          {currentVersionFirst(versions, getCharacterCurrentVersion(char.id)).map((version) => {
            const active = getCharacterCurrentVersion(char.id) === version.version;
            return (
              <article key={version.id} className="cs-version">
                <h3>V{version.version}{active && <span>目前</span>}</h3>
                <small>{version.label}・{new Date(version.createdAt).toLocaleString("zh-TW", { dateStyle: "medium", timeStyle: "short" })}</small>
                <p><b>{version.data.name || "未命名角色"}</b>{version.data.persona || version.data.personality || "（沒有角色設定）"}</p>
                <div className="cs-actions">
                  <button type="button" className="cs-btn" onClick={() => setDeleteVersionTarget(version)}>刪除</button>
                  <button type="button" className="cs-btn cs-btn-primary" disabled={active} onClick={() => { setShowVersions(false); setRestoreTarget(version); }}>切換到 V{version.version}</button>
                </div>
              </article>
            );
          })}
        </SkySheet>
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
                  onNotice?.(characterDeleteFailure(error));
                }
              }}>{deleteBusy ? "刪除中…" : "刪除"}</button>
            </div>
          </div>
        </div>
      )}

      {restoreTarget && (
        <ConfirmDialog
          title={`切換到 V${restoreTarget.version}？`}
          message="角色卡會換成這個版本。世界觀和能不能見面不在版本裡，會維持現在的設定。換之前會先存好現在的內容，不會多出新的版本號。"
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
          message="只刪掉這份舊版本，現在的角色卡不受影響。刪掉後無法復原。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除版本"
          cancelLabel="取消"
          onConfirm={() => removeVersion(deleteVersionTarget)}
          onCancel={() => setDeleteVersionTarget(null)}
        />
      )}

      {isEditing && showTimeZonePicker && (
        <SkySheet title="時區" top onClose={closeTimeZonePicker}>
          <input
            className="cs-input"
            type="search"
            value={timeZoneSearch}
            onChange={e => { setTimeZoneSearch(e.target.value); setTimeZoneMissing(false); }}
            onKeyDown={e => {
              if (e.key === "Escape") {
                closeTimeZonePicker();
              } else if (e.key === "Enter" && !e.nativeEvent?.isComposing) {
                e.preventDefault();
                if (timeZoneQuery && filteredTimeZoneOptions[0]) selectTimeZoneOption(filteredTimeZoneOptions[0]);
                else applyTimeZoneSearch();
              }
            }}
            placeholder="搜尋，例如 Taipei"
            aria-label="搜尋時區"
            spellCheck={false}
            autoFocus
          />
          {timeZoneMissing && <p className="wt-paper-confirm mt-2" role="alert">找不到這個時區{filteredTimeZoneOptions.length > 0 ? "，從下面選一個" : ""}</p>}
          <div className="cs-actions">
            <button type="button" className="cs-btn" onClick={clearTimeZone}>跟隨手機</button>
            <button type="button" className="cs-btn cs-btn-primary" onClick={applyTimeZoneSearch}>完成</button>
          </div>
          <div className="cs-found">
            {filteredTimeZoneOptions.map(option => (
              <SheetRow key={option} label={option} checked={option === timeZone} onClick={() => selectTimeZoneOption(option)} />
            ))}
            {hasMoreTimeZoneOptions && <p className="cs-none">還有更多，輸入關鍵字縮小範圍</p>}
            {filteredTimeZoneOptions.length === 0 && !timeZoneMissing && <p className="cs-none">找不到這個時區</p>}
          </div>
        </SkySheet>
      )}

      {/* Unsaved changes confirmation dialog */}
      {showUnsavedConfirm && (
        <ConfirmDialog
          title="確定要放棄編輯嗎？"
          message="改過的內容還沒儲存，離開後就沒有了。"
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

function CharAvatarFallback({ name }: { name: string }) {
  return <Portrait char={{ name, avatar: null }} />;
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

async function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  const blob = await canvasToSmallBlob(canvas, quality);
  if (!blob) throw new Error("圖片編碼失敗，請更換圖片");
  return blob;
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
      if (!ctx) throw new Error("這個瀏覽器無法處理圖片，請換一張");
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
function NpcGeneratorSheet({ characters, defaultId, otherWorlds, castActions, onClose, onConfirm }: {
  /** 首頁目前停著的角色；沒有就用最近聊過的 */
  defaultId?: string;
  characters: Character[];
  otherWorlds: boolean;
  castActions: CastActions;
  onClose: () => void;
  onConfirm: (results: GeneratedSupportingCharacter[], targetId: string, allowAutoPost: boolean) => void;
}) {
  const [targetId, setTargetId] = useState(() => defaultId || pickDefaultCharacterId(characters));
  /** 補充要求各記各的：換了主角不會把別人的要求一起送出去，換回來還在 */
  const [hints, setHints] = useState<Record<string, string>>({});
  const hint = hints[targetId] ?? "";
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<GeneratedSupportingCharacter[] | null>(null);
  /** 這批是照誰的記憶生成的，關係就建給誰 */
  const [resultsFor, setResultsFor] = useState("");
  const [allowAutoPost, setAllowAutoPost] = useState(false);
  const [source, setSource] = useState<NpcSource>("ai");

  const targetName = characters.find(c => c.id === targetId)?.name ?? "";

  async function handleGenerate() {
    if (!targetId || busy) return;
    setBusy(true);
    setError("");
    try {
      const generated = await generateSupportingCharacters(targetId, hint, count);
      setResultsFor(targetId);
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
    if (busy) return; // 重新生成會整批換掉
    setResults(prev => {
      const next = prev ? prev.filter((_, i) => i !== index) : prev;
      return next && next.length > 0 ? next : null; // 全刪了就回到生成表單
    });
  };
  // 名字一樣的話提示詞裡分不出誰是誰：提醒一聲，要留也可以
  const clashes = results ? findNpcNameClashes(results, characters) : [];
  const confirmDisabled = busy
    || !results
    || results.length === 0
    || results.some(r => !r.name.trim() || !r.persona.trim());

  if (source !== "ai") {
    return <NpcImportSheet source={source} characters={characters} otherWorlds={otherWorlds} targetId={targetId} actions={castActions} onTarget={setTargetId} onSource={setSource} onClose={onClose} />;
  }

  return (
    <div
      className="wt-modal"
      onClick={busy || results || hint.trim() ? undefined : onClose} // 生成好的、寫到一半的不因為點到外面而不見
    >
      <div
        className="wt-paper wt-paper-split"
        onClick={e => e.stopPropagation()}
      >
        <div className="wt-paper-kicker">
          {results ? "看看這幾位配角" : "生成配角"}
        </div>

        {!results ? (
          <>
          <div className="wt-paper-scroll">
            <NpcSourceTabs value={source} disabled={busy} onChange={setSource} />
            <label className="wt-paper-label">為哪位角色生成配角</label>
            <select className="wt-paper-input" value={targetId} disabled={busy} onChange={e => setTargetId(e.target.value)}>
              {characters.map(c => (
                <option key={c.id} value={c.id}>{c.name || "未命名角色"}</option>
              ))}
            </select>
            <label className="wt-paper-label mt-2">生成數量</label>
            <div className="flex gap-1">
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
              onChange={e => { const { value } = e.target; setHints(prev => ({ ...prev, [targetId]: value })); }}
            />
            <p className="wt-paper-hint mt-1">會帶上 TA 的核心記憶與相關長期記憶——記憶裡提過的人是最好的配角素材。</p>
            {error && <p className="wt-paper-confirm mt-2">{error}</p>}
            {characters.length === 0 && <p className="wt-paper-hint mt-2">還沒有角色，先建立一位主角。</p>}
          </div>

          {/* 矮的螢幕上按鈕也留在下緣 */}
          <div className="wt-paper-foot">
            <div className="wt-paper-actions">
              <button className="wt-btn flex-1" onClick={onClose} disabled={busy}>取消</button>
              <button
                className="wt-btn wt-btn-primary flex-1"
                onClick={handleGenerate}
                disabled={busy || !targetId}
              >
                {busy ? "生成中…" : "生成"}
              </button>
            </div>
          </div>
          </>
        ) : (
          <>
          <div className="wt-paper-scroll">
            {results.map((result, index) => (
              <div key={index} className={index > 0 ? "mt-4 pt-3" : ""} style={index > 0 ? { borderTop: "1px solid var(--ui-hairline)" } : undefined}>
                <div className="flex items-center">
                  <span className="wt-paper-kicker" style={{ marginBottom: 0 }}>配角 {index + 1} / {results.length}</span>
                  <span className="wt-paper-spacer" />
                  {results.length > 1 && (
                    <button type="button" className="wt-btn wt-btn-danger wt-btn-small" disabled={busy} onClick={() => removeAt(index)}>
                      移除
                    </button>
                  )}
                </div>

                <label className="wt-paper-label mt-2">名字</label>
                <input className="wt-paper-input" value={result.name} onChange={e => patchAt(index, { name: e.target.value })} />
                {clashes[index] && <p className="wt-paper-confirm mt-1">{clashes[index] === "existing" ? "這個世界已經有同名的角色，聊天時容易認錯，建議換個名字。" : "這批有同名的，聊天時容易認錯，建議改掉一個。"}</p>}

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

            <label className="wt-paper-check mt-3">
              <input type="checkbox" checked={allowAutoPost} onChange={e => setAllowAutoPost(e.target.checked)} />
              <span>加好友後允許自動發朋友圈（本批全部生效）</span>
            </label>
          </div>

          {/* 按鈕留在下緣，內容在上面捲 */}
          <div className="wt-paper-foot">
            {error && <p className="wt-paper-confirm mt-2">{error}</p>}

            <div className="wt-paper-actions">
              <button className="wt-btn flex-1" onClick={handleGenerate} disabled={busy}>
                {busy ? "生成中…" : "重新生成"}
              </button>
              <button
                className="wt-btn wt-btn-primary flex-1"
                disabled={confirmDisabled}
                onClick={() => results && onConfirm(results, resultsFor, allowAutoPost)}
              >
                {results.length > 1 ? `確認建立 ${results.length} 位` : "確認建立"}
              </button>
            </div>

            <div className="flex mt-2">
              <button className="wt-btn flex-1" onClick={onClose} disabled={busy}>取消</button>
            </div>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
