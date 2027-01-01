"use client";

import { HOW_KNOWN, howKnownLabel, howKnownOf, type HowKnown } from "@/lib/memory-how-known";
import { Component, useState, useEffect, useCallback, useMemo, useRef, type CSSProperties, type MutableRefObject, type ReactNode } from "react";
import { Trash2, Zap, Clock, Users, Archive, AlertCircle, Search, Brain, FileText, MoreHorizontal, Plus, Edit3, X, Check, ChevronRight, ChevronDown, Filter, Link2, Sparkles, RotateCcw, PackageX, CheckSquare, Square, MessageSquareText, type LucideIcon } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { getMemoryEventSourceTag, MEMORY_SOURCE_TAG_ORDER, MemoryTimeline } from "./memory-timeline";
import { Toggle } from "@/components/ui/form";
import { useTabScroll } from "./use-tab-scroll";
import { loadCharacters } from "@/lib/character-storage";
import { visibleCharacters } from "@/lib/character-view";
import { useCharacterView } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import type { Character } from "@/lib/character-types";
import type { MemoryEntry, MemoryConfig } from "@/lib/memory-types";
import { DEFAULT_CORE_MEMORY_PROMPT, DEFAULT_MEMORY_CONFIG, DEFAULT_SUMMARIZATION_PROMPT, MEMORY_CATEGORIES, memoryCategoryLabel, isMemoryCategory, isShortTermSourceAllowed, type MemoryCategory } from "@/lib/memory-types";
import { splitCoreEntries, coreVersionOf } from "@/lib/core-memory-versions";
import { restoreCoreVersion } from "@/lib/core-memory-restore";
import { CORE_BLOCKED_MESSAGE, hasRetractedMark, markFromRecords } from "@/lib/core-retract-marks";
import { countByRoom, MemoryRoomGrid, MemoryRoomHead, MemoryShowAll } from "./memory-room-grid";
import { MemoryCognitionPanel } from "./memory-cognition-panel";
import { MemoryImportRow } from "./memory-import-row";
import { MemorySearchInput } from "./memory-search-input";
import { UnboxRow } from "./unbox-row";
import { ReviseRow } from "./revise-row";
import { SkippedRow } from "./skipped-row";
import { UnprovenRow } from "./unproven-row";
import { TextMergeRow } from "./text-merge-row";
import { DuplicateList, DuplicateRow } from "./duplicate-list";
import { DeleteRestoreRow } from "./delete-restore-row";
import { DeletedCharacterMemories } from "./deleted-character-memories";
import { CalibrateSheet } from "./calibrate-sheet";
import { memoryDateLabel } from "@/lib/memory-injector";
import { RescoreRow } from "./rescore-row";
import { EmbeddingSetupHint, useEmbeddingSetup } from "./embedding-api-row";
import { MemoryApiPanel } from "./memory-api-panel";
import { embeddingSetupUsable } from "@/lib/embedding-setup";
import { RememberNowRow } from "@/components/memory/remember-now-row";
import { SummaryTierRow } from "./summary-tier-row";
import { ContextRangeRow } from "./context-range-row";
import { SUMMARY_TIERS, type SummaryTierId } from "@/lib/memory-types";
import { countPendingEvents } from "@/lib/memory-pending";
import { CORE_BACKOFF_KEY, SUMMARY_BACKOFF_KEY, loadBackoff } from "@/lib/memory-backoff";
import {
    loadMemoryConfig,
    saveMemoryConfig,
    loadMemoryEntriesByType,
    saveMemoryEntry,
    deleteMemoryEntries,
    deleteMemoryEntry,
    patchMemoryEntry,
    deleteCharacterMemoriesByType,
    getAllCharacterIdsWithMemories,
    getMemoryCountByType,
    getLastSummarizedTimestamp,
    getSummaryDoneAt,
    getLastCoreSummarizedTimestamp,
} from "@/lib/memory-storage";
import { hydrateChatStorage, loadChatMessages, loadChatSessions } from "@/lib/chat-storage";
import { withOldInnerThoughts } from "@/lib/memory-timeline-text";
import { filterTimelineByAllowedSources, loadNativeTimeline, type NativeTimelineEntry } from "@/lib/short-term-assembler";
import { MIN_SUMMARY_EVENTS, buildSummaryStatus, countInPickedRange, countPendingForCore, rangeAfterTimestamp, type PickedRange, type SummarizeRange, type SummaryStatus } from "@/lib/memory-summary-status";
import { SUMMARIZE_RANGE_OPTIONS, SummarizeCard, SummarizePickSheet, SummarizeRangeSheet } from "./summarize-card";
import { runSummarizationPipeline } from "@/lib/memory-summarizer";
import { runCoreMemoryPipeline } from "@/lib/core-memory-builder";
import { CORE_VERSIONS_TO_KEEP } from "@/lib/core-memory-versions";
import { runDigest, undoLastDigest, lastDigestRun, describeDigestRun, isDigestEntry, loadDigestReports, type DigestRun, type DigestReport } from "@/lib/memory-digest";
import { MEMORY_ROOMS, HOPE_STATE_LABEL, UNRESOLVED_STATE_LABEL, hopeStateOf, isDormant, isMisanchoredLegacyPromise, isPinned, memoryRoomLabel, pinnedUntilOf, roomInEditor, roomOf, unresolvedStateOf, type MemoryRoom } from "@/lib/memory-rooms";
import { boxesEmptiedBy, boxMemberIds, isBox, withoutEmptyBoxes } from "@/lib/memory-boxes";
import { userEditMeta } from "@/lib/memory-patch";
import { compareByMemoryTime, isDateKey, memoryDateKey, memoryShortDateRange, refreshBoxTimeSpan, withMemoryDate } from "@/lib/memory-date-edit";
import { getSystemTimeZone, normalizeTimeZone } from "@/lib/character-time";
import { dismissedUndo, dismissUndo } from "@/lib/dismissed-undo";
import { deleteWithBackup, lastDeleteRecord, restoreDeleted, type DeleteRecord } from "@/lib/memory-delete-backup";
import { integrateBox } from "@/lib/memory-box-runner";
import { MEMORY_BUSY_MESSAGE, unboxBoxes } from "@/lib/memory-unbox-runner";
import { ASSOCIATION_STYLES, loadAssociationStyle, loadManualAssociationStyle, loadTemperament, saveAssociationStyle, saveManualRumination, type AssociationStyle } from "@/lib/memory-links";
import { DEFAULT_RUMINATION_TENDENCY } from "@/lib/memory-rooms";
import { loadRecallStats, FREQUENT_RECALL_DAYS } from "@/lib/memory-dynamics";
import { Avatar } from "@/components/ui/primitives";
import { resolveAuxiliaryApiConfig, resolveUserIdentity } from "@/lib/settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "@/lib/memory-embedding";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

type MemoryView = "list" | "detail" | "settings";
export type MemoryTab = "short" | "shared" | "core" | "long" | "cognition";
type MemoryBudgetKey = "shortTermTokenBudget" | "coreMemoryTokenBudget" | "longTermTokenBudget";

const MEMORY_RENDER_BATCH = 60;
const NO_CORE_SPLIT: { active: MemoryEntry[]; previous: MemoryEntry[] } = { active: [], previous: [] };
const MEMORY_TOKEN_BUDGET_MAX = 100000;
const MEMORY_TOKEN_BUDGET_MIN: Record<MemoryBudgetKey, number> = {
    shortTermTokenBudget: 1000,
    coreMemoryTokenBudget: 100,
    longTermTokenBudget: 200,
};
const MEMORY_TOKEN_BUDGET_STEP: Record<MemoryBudgetKey, number> = {
    shortTermTokenBudget: 1000,
    coreMemoryTokenBudget: 1000,
    longTermTokenBudget: 1000,
};
const MANUAL_MEMORY_CONTENT_LIMIT = 3000;
// 詳情頁時間線最多解析渲染的條數：全量歷史可能有幾萬條，
// 一次性解析+渲染會把 iOS Safari 的單頁記憶體頂爆（灰屏殺頁）
const MEMORY_TIMELINE_ENTRY_CAP = 2000;

/** 詳情頁兜底：時間線渲染拋錯時顯示提示，而不是整頁白屏 */
class MemoryDetailBoundary extends Component<{ children?: ReactNode }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() {
        if (this.state.failed) {
            return <p className="text-center ts-14 mt-10 text-secondary">這一頁加載出錯了，返回上一頁再試一次。</p>;
        }
        return this.props.children;
    }
}


type MemorySourceKey = keyof NonNullable<MemoryConfig["shortTermAllowedSources"]>;

/** 記憶來源開關：同時作用於短期上下文與長期總結。名字跟桌面上的 App 一樣，只改顯示、鍵不變 */
const MEMORY_SOURCE_OPTIONS: Array<{ key: MemorySourceKey; label: string }> = [
    { key: "chat", label: "私聊" },
    { key: "reading", label: "一起看書" },
    { key: "group_chat", label: "群聊" },
    { key: "moments", label: "朋友圈" },
    { key: "checkphone", label: "查手機" },
    { key: "diary", label: "手記" },
    { key: "xiaohongshu", label: "小紅書" },
    { key: "interview_magazine", label: "在場" },
    { key: "cocreate", label: "共創" },
    { key: "game", label: "遊戲" },
    { key: "story", label: "劇情" },
    { key: "vn", label: "漫卷" },
    { key: "adventure", label: "冒險" },
    { key: "custom_app", label: "另外安裝的 App" },
    { key: "threads", label: "脆" },
    { key: "dwelling", label: "棲所" },
    { key: "hotnews", label: "熱點" },
    { key: "music", label: "音樂" },
];

/** 沒有自己開關的 App：跟著誰，或者他本來就不會知道。只是說明，改了哪個 App 記不記得要一起改這裡 */
const MEMORY_SOURCE_NOTES: Array<{ title: string; text: string }> = [
    { title: "跟著「私聊」", text: "通話、一起聽歌、時光信、購物代付、專注、背單字、記帳回顧" },
    { title: "跟著「劇情」", text: "黑市小劇場" },
    { title: "一直都知道", text: "他的日曆、現實世界" },
    { title: "他不會記得", text: "夢境劇場、攻略本、獨家特調、包裹、築境" },
];

type MemoryEditorState = {
    type: MemoryEntry["type"];
    entry?: MemoryEntry;
    content: string;
    importanceLevel: number;
    category: MemoryCategory | "";
    /** 空字串＝依分類自動 */
    room: MemoryRoom | "";
    /** 便利貼天數，0＝不貼 */
    pinDays: number;
    /** 打開編輯時的天數：沒動過就不重算期限 */
    originalPinDays?: number;
    /** 怎麼知道的；空字串＝沒標 */
    howKnown: HowKnown | "";
    tagsText: string;
    /** 編輯既有長期記憶時：這條記的是哪一天（YYYY-MM-DD）；沒改就不寫 */
    dateKey?: string;
    originalDateKey?: string;
};

const MEMORY_TAG_LIMIT = 5;

/** 反芻傾向可選的幾檔（0～1） */
const RUMINATION_LEVELS: Array<{ value: number; label: string; hint: string }> = [
    { value: 0.1, label: "灑脫", hint: "很少想起舊事" },
    { value: 0.3, label: "一般", hint: "偶爾會想起" },
    { value: 0.6, label: "容易糾結", hint: "常想起放不下的事" },
    { value: 0.9, label: "很執著", hint: "放不下的事常常浮上來" },
];

function ruminationLabel(value: number): string {
    // 推斷出的數字落在哪一檔（取最接近的）
    return RUMINATION_LEVELS.reduce((best, level) => Math.abs(level.value - value) < Math.abs(best.value - value) ? level : best).label;
}

/** 重要度 0–1 對應 1–5 級 */
function importanceToLevel(importance: number | undefined): number {
    const value = typeof importance === "number" && Number.isFinite(importance) ? importance : 0.5;
    return Math.min(5, Math.max(1, Math.round(value * 4) + 1));
}

function parseTagsText(text: string): string[] {
    const tags: string[] = [];
    for (const raw of text.split(/[,，、]/)) {
        const tag = raw.trim();
        if (tag && !tags.includes(tag)) tags.push(tag);
        if (tags.length >= MEMORY_TAG_LIMIT) break;
    }
    return tags;
}

const MEMORY_SOURCE_LABELS: Record<string, string> = {
    ...Object.fromEntries(MEMORY_SOURCE_OPTIONS.map(option => [option.key, option.label])),
    chat: "私聊",
    group_chat: "群聊",
};

function memorySourceLabel(entry: MemoryEntry): string {
    // 自訂 App 與現實橋寫入的記憶 sourceApp 標成 chat，依寫入來源改標正確名稱（舊紀錄也適用）
    const origin = String(entry.metadata?.origin ?? "");
    if (origin === "custom_app" || entry.id.startsWith("custom_app_")) {
        const appName = String(entry.metadata?.appName ?? "").trim();
        return appName ? `自訂 App · ${appName}` : "自訂 App";
    }
    if (origin === "reality_bridge" || entry.id.startsWith("bridge_")) return "現實橋";
    return MEMORY_SOURCE_LABELS[entry.sourceApp] ?? String(entry.sourceApp ?? "");
}

// 只寫日期的（改過日期、搬家來的）照那一天顯示，不被當成 UTC 半夜而跑到前一天
const memoryDateRange = memoryShortDateRange;

const memorySettingsIconStyle = (color: string): CSSProperties => ({
    "--icon-color": color,
} as CSSProperties);

function MemorySettingsIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
    return (
        <span className="card-icon" style={memorySettingsIconStyle(color)}>
            <Icon size={22} strokeWidth={1.75} />
        </span>
    );
}

function MemorySettingsSliderItem({
    icon,
    color,
    label,
    desc,
    value,
    min,
    max,
    step,
    onChange,
}: {
    icon: LucideIcon;
    color: string;
    label: string;
    desc: string;
    value: number;
    min: number;
    max: number;
    step: number;
    onChange: (value: number) => void;
}) {
    return (
        <div className="menu-item memory-slider-item">
            <div className="memory-slider-header">
                <MemorySettingsIcon icon={icon} color={color} />
                <div className="menu-label-group">
                    <span className="menu-label">{label}</span>
                    <span className="menu-desc">{desc}</span>
                </div>
                <span className="ui-slider-value memory-slider-current">{value}</span>
            </div>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={e => onChange(Number(e.target.value))}
                className="ui-slider memory-settings-slider"
                aria-label={label}
            />
        </div>
    );
}

function relativeTime(isoStr: string): string {
    const diff = Date.now() - new Date(isoStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "剛剛";
    if (mins < 60) return `${mins}分鐘前`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}小時前`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}天前`;
    const weeks = Math.floor(days / 7);
    if (days < 30) return `${weeks}週前`;
    return `${Math.floor(days / 30)}個月前`;
}

type CharacterMemoryInfo = {
    character: Character;
    longTermCount: number;
    coreCount: number;
    shortTermCount: number;
};

type MemorySettingsPage = "home" | "run" | "style" | "old" | "repeats" | "auto" | "api" | "sources" | "context" | "advanced";
const MEMORY_SETTINGS_TITLES: Record<MemorySettingsPage, string> = {
    home: "記憶設定", run: "現在整理", style: "記憶個性", old: "整理舊記憶", repeats: "重複的記憶", auto: "自動整理", api: "記憶用的 API", sources: "哪些內容會記住", context: "聊天時帶多少", advanced: "提示詞和截斷量",
};
const formatTemperamentDay = (iso: string) => { const at = new Date(iso); return Number.isFinite(at.getTime()) ? `${at.getMonth() + 1}/${at.getDate()} ` : ""; };

type Props = {
    /** 標題列按返回時先問這個：有值就只退一層（回房間卡片、回記憶設定首頁） */
    backRef?: MutableRefObject<(() => void) | null>;
    view: MemoryView;
    selectedCharId?: string;
    /** 打開某位角色時先停在哪一頁，沒給就是短期 */
    openTab?: MemoryTab;
    onSelectChar: (charId: string) => void;
    onNotice?: (msg: string) => void;
    /** 記憶設定進到哪一頁，標題列跟著換 */
    onSettingsTitle?: (title: string) => void;
    filterOpen?: boolean;
    onFilterOpenChange?: (open: boolean) => void;
    onFilterStateChange?: (state: { visible: boolean; activeCount: number }) => void;
};

export function MemoryBankPage({
    view,
    selectedCharId,
    openTab = "short",
    onSelectChar,
    onNotice,
    filterOpen = false,
    onFilterOpenChange,
    onFilterStateChange,
    onSettingsTitle,
    backRef,
}: Props) {
    const [config, setConfig] = useState<MemoryConfig>(loadMemoryConfig);
    const embeddingSetup = useEmbeddingSetup();
    const [characters, setCharacters] = useState<CharacterMemoryInfo[]>([]);
    const [activeTab, setActiveTab] = useState<MemoryTab>("short");
    const [coreEntries, setCoreEntries] = useState<MemoryEntry[]>([]);
    // 只排畫面上的順序：使用中的在前，舊版本收在最下面
    const coreSplit = useMemo(() => coreEntries.length ? splitCoreEntries(coreEntries) : NO_CORE_SPLIT, [coreEntries]);
    const [previousCoreOpen, setPreviousCoreOpen] = useState(false);
    const [restoringCoreId, setRestoringCoreId] = useState<string | null>(null);
    const [allLongTerm, setLongTermEntries] = useState<MemoryEntry[]>([]);
    const longTermEntries = useMemo(() => withoutEmptyBoxes(allLongTerm), [allLongTerm]);
    const [shortTermEvents, setShortTermEvents] = useState<NativeTimelineEntry[]>([]);
    const [sharedEvents, setSharedEvents] = useState<NativeTimelineEntry[]>([]);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [summarizing, setSummarizing] = useState(false);
    const [rebuildingCore, setRebuildingCore] = useState(false);
    const [digesting, setDigesting] = useState(false);
    const [digestRun, setDigestRun] = useState<DigestRun | null>(null);
    const [confirmUndoDigest, setConfirmUndoDigest] = useState(false);
    const [digestReports, setDigestReports] = useState<DigestReport[]>([]);
    const [digestReportsOpen, setDigestReportsOpen] = useState(false);
    const [associationStyle, setAssociationStyle] = useState<AssociationStyle>("story");
    const [stylePickerOpen, setStylePickerOpen] = useState(false);
    const [styleManual, setStyleManual] = useState(false);
    const [rumination, setRumination] = useState<{ value: number; manual: boolean }>({ value: DEFAULT_RUMINATION_TENDENCY, manual: false });
    const [ruminationPickerOpen, setRuminationPickerOpen] = useState(false);
    /** 「長期」頁：null＝七張房間卡片，其他＝進到那間（或全部）的清單 */
    const [openRoom, setOpenRoom] = useState<MemoryRoom | "all" | null>(null);
    const roomCounts = useMemo(() => countByRoom(longTermEntries), [longTermEntries]);
    const enterRoom = (room: MemoryRoom | "all" | null) => { setOpenRoom(room); setCategoryFilter("all"); setMemorySearchQuery(""); setEntryMenuId(null); setSelectMode(false); setSelectedIds(new Set()); };
    // 標題列的返回：在房間裡先回到房間卡片
    useEffect(() => {
        if (!backRef) return;
        backRef.current = view === "settings" && settingsPage !== "home" ? () => setSettingsPage(settingsPage === "repeats" ? "old" : "home") : view === "detail" && activeTab === "long" && (openRoom !== null || memorySearchQuery) ? () => enterRoom(null) : null;
        return () => { backRef.current = null; };
    });
    useEffect(() => { setOpenRoom(null); }, [selectedCharId]);
    const [integratingBoxId, setIntegratingBoxId] = useState<string | null>(null);
    const [confirmUnboxId, setConfirmUnboxId] = useState<string | null>(null);
    const [recallDays, setRecallDays] = useState<Record<string, number>>({});
    const [editingPrompt, setEditingPrompt] = useState<string | null>(null);
    const [editingCorePrompt, setEditingCorePrompt] = useState<string | null>(null);
    const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(null);
    const [selectMode, setSelectMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
    const [lastDelete, setLastDelete] = useState<DeleteRecord | null>(null);
    /** 這次開著時收起的那筆復原提示（換角色或重新整理後再出現） */
    // 按叉收起的是哪一次：每個角色各記一份，重進也不再出現
    const [hiddenDeletes, setHiddenDeletes] = useState<Record<string, string>>({});
    const undoPlace = `memory:${selectedCharId}`;
    const hiddenDeleteId = hiddenDeletes[undoPlace] ?? dismissedUndo(undoPlace);
    const setHiddenDeleteId = (id: string) => { dismissUndo(undoPlace, id); setHiddenDeletes(prev => ({ ...prev, [undoPlace]: id })); };
    const [restoringDelete, setRestoringDelete] = useState(false);
    /** 對話校準：正在校準的那條，與上一次校準（可以復原） */
    const [calibrating, setCalibrating] = useState<MemoryEntry | null>(null);
    const [lastCalibration, setLastCalibration] = useState<{ before: MemoryEntry; after: MemoryEntry } | null>(null);
    const [confirmClearAll, setConfirmClearAll] = useState(false);
    /** 重建核心記憶前的確認：還沒提煉的長期記憶條數 */
    const [confirmRebuildCore, setConfirmRebuildCore] = useState<number | null>(null);
    const [confirmResetPrompt, setConfirmResetPrompt] = useState<"summary" | "core" | null>(null);
    const [pickedCharId, setPickedCharId] = useState<string | null>(null);
    const [entryMenuId, setEntryMenuId] = useState<string | null>(null);
    const [memoryEditor, setMemoryEditor] = useState<MemoryEditorState | null>(null);
    const [savingMemory, setSavingMemory] = useState(false);
    const savingMemoryRef = useRef(false);
    const [summarizeRangeOpen, setSummarizeRangeOpen] = useState(false);
    /** 從聊天挑起訖：打開時讀一次整理會讀到的事件 */
    const [pickEntries, setPickEntries] = useState<NativeTimelineEntry[] | null>(null);
    const [summaryStatus, setSummaryStatus] = useState<SummaryStatus | null>(null);
    /** 記憶設定：首頁只有入口，點進去才是細項 */
    const [settingsPage, setSettingsPage] = useState<MemorySettingsPage>("home");
    const settingsRef = useRef<HTMLDivElement>(null);
    const settingsHomeTop = useRef(0);
    const settingsScroller = () => { let node = settingsRef.current?.parentElement ?? null; while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement; return node; };
    const openSettingsPage = (page: MemorySettingsPage) => { settingsHomeTop.current = settingsScroller()?.scrollTop ?? 0; setSettingsPage(page); };
    useEffect(() => { setSettingsPage("home"); settingsHomeTop.current = 0; }, [view]);
    useEffect(() => { const box = settingsScroller(); if (box) box.scrollTop = settingsPage === "home" ? settingsHomeTop.current : 0; onSettingsTitle?.(MEMORY_SETTINGS_TITLES[settingsPage]); }, [settingsPage, onSettingsTitle]);
    const [activeTimelineTags, setActiveTimelineTags] = useState<Set<string>>(new Set());
    const [memorySearchQuery, setMemorySearchQuery] = useState("");
    // 記憶多時只先畫前面一批卡片，避免一次渲染數百張拖慢畫面。
    const [entryRenderLimit, setEntryRenderLimit] = useState(MEMORY_RENDER_BATCH);
    const [categoryFilter, setCategoryFilter] = useState<MemoryCategory | "all" | "none">("all");

    const disabledSourceCount = MEMORY_SOURCE_OPTIONS
        .filter(source => !isShortTermSourceAllowed(config.shortTermAllowedSources, source.key)).length;

    const characterView = useCharacterView();
    const pickable = useMemo(() => {
        const infoOf = new Map(characters.map(info => [info.character.id, info]));
        return visibleCharacters("resources", characters.map(info => info.character)).map(character => infoOf.get(character.id)!);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [characters, characterView]);

    // Resolve selected character object from ID
    const selectedChar = selectedCharId
        ? loadCharacters().find(c => c.id === selectedCharId) ?? null
        : null;

    const filterEvents = activeTab === "shared" ? sharedEvents : shortTermEvents;
    const timelineTagCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const event of filterEvents) {
            const tag = getMemoryEventSourceTag(event);
            counts.set(tag, (counts.get(tag) || 0) + 1);
        }
        return Array.from(counts.entries()).sort((a, b) =>
            MEMORY_SOURCE_TAG_ORDER.indexOf(a[0]) - MEMORY_SOURCE_TAG_ORDER.indexOf(b[0]));
    }, [filterEvents]);

    const timelineFilterVisible = view === "detail" && (activeTab === "short" || activeTab === "shared");

    useEffect(() => {
        onFilterStateChange?.({ visible: timelineFilterVisible, activeCount: activeTimelineTags.size });
    }, [activeTimelineTags.size, onFilterStateChange, timelineFilterVisible]);

    useEffect(() => {
        setActiveTimelineTags(new Set());
        onFilterOpenChange?.(false);
    }, [activeTab, onFilterOpenChange, selectedCharId]);

    const loadCharacterList = useCallback(async (isCancelled?: () => boolean) => {
        const allChars = loadCharacters();

        let charIdsWithMem: string[] = [];
        try { charIdsWithMem = await getAllCharacterIdsWithMemories(); } catch { /* DB may fail */ }

        const infos: CharacterMemoryInfo[] = [];
        const seen = new Set<string>();

        // Characters with memories first
        for (const id of charIdsWithMem) {
            const char = allChars.find(c => c.id === id);
            if (!char) continue;
            seen.add(id);
            let ltCount = 0;
            let coreCount = 0;
            try {
                [ltCount, coreCount] = await Promise.all([
                    getMemoryCountByType(id, "long_term"),
                    getMemoryCountByType(id, "core"),
                ]);
            } catch { /* ignore */ }
            infos.push({ character: char, longTermCount: ltCount, coreCount, shortTermCount: 0 });
        }

        // Remaining characters
        for (const char of allChars) {
            if (seen.has(char.id)) continue;
            infos.push({ character: char, longTermCount: 0, coreCount: 0, shortTermCount: 0 });
        }

        if (isCancelled?.()) return;
        // 沒自訂順序：有記憶的排前面（原本的樣子）
        setCharacters(infos);

        // 短期計數逐個非同步補齊：loadNativeTimeline 是全量組裝，重資料賬號
        // 在迴圈裡同步跑完會長時間卡死主執行緒、瞬時吃掉大量記憶體
        for (const info of infos) {
            await new Promise(resolve => setTimeout(resolve, 0));
            if (isCancelled?.()) return;
            let stCount = 0;
            try { stCount = loadNativeTimeline(info.character.id).length; } catch { /* ignore */ }
            if (isCancelled?.()) return;
            setCharacters(prev => prev.map(item =>
                item.character.id === info.character.id ? { ...item, shortTermCount: stCount } : item));
        }
    }, []);

    useEffect(() => {
        let cancelled = false;
        void loadCharacterList(() => cancelled);
        return () => { cancelled = true; };
    }, [loadCharacterList]);

    // 整理現況：還有幾則沒整理、各範圍會讀到幾則（套用記憶來源開關，與總結管線同一口徑）
    const refreshSummaryStatus = useCallback((charId: string, fullTimeline?: NativeTimelineEntry[]) => {
        try {
            const timeline = filterTimelineByAllowedSources(
                fullTimeline ?? loadNativeTimeline(charId),
                loadMemoryConfig().shortTermAllowedSources,
            );
            // 則數跟自動整理用同一個算法，畫面上滿了就真的會整理
            setSummaryStatus({ ...buildSummaryStatus(timeline, getLastSummarizedTimestamp(charId), SUMMARIZE_RANGE_OPTIONS.map(option => option.value)), pending: countPendingEvents(charId) });
        } catch {
            setSummaryStatus(null);
        }
    }, []);

    // Load detail data when entering detail view
    const shownCharRef = useRef(selectedCharId);
    shownCharRef.current = selectedCharId;
    const detailRequest = useRef(0);
    const loadDetailData = useCallback(async (charId: string) => {
        // 已經換到別的角色、或又重讀了一次：晚到的這份不放上畫面
        if (charId !== shownCharRef.current) return;
        const request = ++detailRequest.current;
        const outdated = () => request !== detailRequest.current || charId !== shownCharRef.current;
        setLoading(true);
        try {
            await hydrateChatStorage();
            // 以前收回過的，舊版核心先補上記號；沒存成的下次再補，換回那邊也會擋
            try { await markFromRecords(charId); } catch (error) { console.warn("[CoreMemory] 記號沒補成：", error); }
            const [core, lt] = await Promise.all([
                loadMemoryEntriesByType(charId, "core"),
                loadMemoryEntriesByType(charId, "long_term"),
            ]);
            if (outdated()) return;
            setCoreEntries(core);
            setLongTermEntries(lt);
            setLastDelete(lastDeleteRecord(charId) ?? null);
            setDigestRun(lastDigestRun(charId));
            setDigestReports(loadDigestReports(charId));
            setAssociationStyle(loadAssociationStyle(charId));
            setStyleManual(Boolean(loadManualAssociationStyle(charId)));
            const temperament = loadTemperament(charId);
            setRumination({
                value: temperament.manualRumination ?? temperament.rumination ?? DEFAULT_RUMINATION_TENDENCY,
                manual: temperament.manualRumination !== undefined,
            });
            setRecallDays(Object.fromEntries(Object.entries(loadRecallStats(charId)).map(([id, stat]) => [id, stat.days])));
        } catch {
            if (outdated()) return;
            setCoreEntries([]);
            setLongTermEntries([]);
        }
        // Native timeline is sync (localStorage) — no await needed.
        // 只取最近一段（全量可能幾萬條），防止解析+渲染把 iOS Safari 記憶體頂爆
        const fullTimeline = loadNativeTimeline(charId);
        refreshSummaryStatus(charId, fullTimeline);
        const messages = loadChatSessions()
            .filter(s => s.isGroup ? s.participantIds?.includes(charId) : s.contactId === charId)
            .flatMap(s => loadChatMessages(s.id));
        const timeline = withOldInnerThoughts(fullTimeline.slice(-MEMORY_TIMELINE_ENTRY_CAP), messages);
        setShortTermEvents(timeline.filter(e =>
            !(e.sourceApp === "moments" && e.postAuthorType === "user")
            && !(e.sourceApp === "interview_magazine" && e.sourceDetail === "interview_shared_issue")
        ));
        setSharedEvents(timeline.filter(e =>
            (e.sourceApp === "moments" && e.postAuthorType === "user") ||
            (e.sourceApp === "chat" && e.sourceDetail === "group") ||
            (e.sourceApp === "interview_magazine" && e.sourceDetail === "interview_shared_issue")
        ));
        setLoading(false);
    }, [refreshSummaryStatus]);

    // Reload detail data when view changes to detail
    useEffect(() => {
        if (view === "detail" && selectedCharId) {
            setActiveTab(openTab);
            setExpandedId(null);
            loadDetailData(selectedCharId);
        }
    }, [view, selectedCharId, openTab, loadDetailData]);

    // 設定頁的手動整理列也顯示現況；核心記憶的待提煉數要用到長期記憶
    useEffect(() => {
        if (view !== "settings" || !selectedCharId) return;
        refreshSummaryStatus(selectedCharId);
        let cancelled = false;
        void loadMemoryEntriesByType(selectedCharId, "long_term")
            .then(entries => { if (!cancelled) setLongTermEntries(entries); })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [view, selectedCharId, refreshSummaryStatus]);

    // 換角色時，上一次校準的復原不帶過去
    useEffect(() => {
        setLastCalibration(null);
        setCalibrating(null);
        setMemoryEditor(null);
    }, [selectedCharId]);

    const tabScrollRef = useTabScroll(view === "list" ? undefined : selectedCharId, activeTab, view === "detail", !loading);

    // 換分頁或換角色時離開多選
    useEffect(() => {
        setSelectMode(false);
        setSelectedIds(new Set());
        setPreviousCoreOpen(false);
    }, [activeTab, selectedCharId, view]);

    // Reset editing prompt when leaving settings
    useEffect(() => {
        if (view !== "settings") {
            setEditingPrompt(null);
            setEditingCorePrompt(null);
        }
    }, [view]);

    const handleSelectChar = (char: Character) => {
        onSelectChar(char.id);
    };

    const handleDeleteEntry = async (id: string) => {
        // 盒裡最後一條刪掉了，空的盒一起收
        const gone = new Set([id, ...boxesEmptiedBy(new Set([id]), longTermEntries).map(box => box.id)]);
        try {
            await deleteMemoryEntries([...gone]);
        } catch (error) {
            console.error("[MemoryBank] Delete failed:", error);
            showNotice("沒有刪除成功，請再試一次");
            return;
        }
        setCoreEntries(prev => prev.filter(e => e.id !== id));
        setLongTermEntries(prev => prev.filter(e => !gone.has(e.id)));
        setEntryMenuId(null);
        loadCharacterList();
    };

    // 多選刪除：先備份選到的記憶，再走單條刪除同一條路逐條刪；可從列表上方或設定復原
    const toggleSelected = (id: string) => setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    const exitSelectMode = () => {
        setSelectMode(false);
        setSelectedIds(new Set());
    };

    // 舊版本收起來（或清掉搜尋）就取消它們的選取：批次刪除只動看得到的
    useEffect(() => {
        if (activeTab !== "core" || previousCoreOpen || memorySearchQuery.trim()) return;
        const hidden = new Set(coreSplit.previous.map(entry => entry.id));
        setSelectedIds(prev => [...prev].some(id => hidden.has(id)) ? new Set([...prev].filter(id => !hidden.has(id))) : prev);
    }, [activeTab, previousCoreOpen, memorySearchQuery, coreSplit]);

    const handleRestoreCore = async (entryId: string) => {
        if (!selectedCharId || restoringCoreId) return;
        setRestoringCoreId(entryId);
        try {
            const result = await restoreCoreVersion(selectedCharId, entryId);
            if (!result.success) {
                showNotice(result.error ?? "沒有換回成功，請再試一次");
                return;
            }
            setEntryMenuId(null);
            const core = await loadMemoryEntriesByType(selectedCharId, "core");
            if (shownCharRef.current === selectedCharId) setCoreEntries(core);
            loadCharacterList();
            showNotice("已換回這版");
        } finally {
            setRestoringCoreId(null);
        }
    };

    const handleBatchDelete = async () => {
        setConfirmBatchDelete(false);
        if (!selectedCharId || selectedIds.size === 0) return;
        const picked = [...longTermEntries, ...coreEntries].filter(entry => selectedIds.has(entry.id));
        // 變空的盒一起收，也一起進備份：復原時盒接得回來
        const targets = [...picked, ...boxesEmptiedBy(new Set(picked.map(entry => entry.id)), longTermEntries)];
        try {
            await deleteWithBackup(selectedCharId, targets, { remove: deleteMemoryEntry, removeAll: deleteMemoryEntries, save: saveMemoryEntry });
            const removed = new Set(targets.map(entry => entry.id));
            setCoreEntries(prev => prev.filter(entry => !removed.has(entry.id)));
            setLongTermEntries(prev => prev.filter(entry => !removed.has(entry.id)));
            setEntryMenuId(null);
            exitSelectMode();
            setLastDelete(lastDeleteRecord(selectedCharId) ?? null);
            loadCharacterList();
            showNotice(`已刪除 ${picked.length} 條，可以復原`);
        } catch (error) {
            console.error("[MemoryBank] Batch delete failed:", error);
            showNotice("沒有刪除成功，請再試一次");
        }
    };

    const handleRestoreDeleted = async () => {
        if (!selectedCharId || restoringDelete) return;
        setRestoringDelete(true);
        try {
            const result = await restoreDeleted(selectedCharId, { remove: deleteMemoryEntry, save: saveMemoryEntry }, lastDelete?.id);
            setLastDelete(lastDeleteRecord(selectedCharId) ?? null);
            showNotice(result.restored ? `已復原 ${result.entries.filter(entry => !isBox(entry) || entry.content.trim()).length || result.restored} 條` : "沒有可以復原的刪除");
            if (result.restored) {
                void loadDetailData(selectedCharId);
                loadCharacterList();
            }
        } catch (error) {
            console.error("[MemoryBank] Restore deleted failed:", error);
            showNotice("沒有成功，請再試一次");
        } finally {
            setRestoringDelete(false);
        }
    };

    const handleCalibrated = (before: MemoryEntry, after: MemoryEntry) => {
        setCalibrating(null);
        setLongTermEntries(prev => prev.map(item => item.id === after.id ? after : item));
        setLastCalibration({ before, after });
        setExpandedId(after.id);
        showNotice("已校準，可以復原");
    };

    /** 復原上一次校準：這條之後沒再改過，才把校準前那份存回去 */
    const handleUndoCalibration = async () => {
        if (!lastCalibration) return;
        const current = longTermEntries.find(item => item.id === lastCalibration.after.id);
        if (!current || current.updatedAt !== lastCalibration.after.updatedAt) {
            setLastCalibration(null);
            showNotice("這條之後又改過或刪了，沒有復原");
            return;
        }
        try {
            // 只退回校準動過的內容；這期間搬房間、收進事件盒的照留
            const { before: original, after } = lastCalibration;
            const before = await patchMemoryEntry(original.id, entry => {
                if (entry.updatedAt !== after.updatedAt) return null;
                const metadata: Record<string, unknown> = { ...(entry.metadata ?? {}) };
                for (const key of ["origin", "editedByUser", "contentEditedAt", "calibrations"]) {
                    if (original.metadata && key in original.metadata) metadata[key] = original.metadata[key];
                    else delete metadata[key];
                }
                return { ...entry, content: original.content, embedding: original.embedding, updatedAt: original.updatedAt, metadata };
            });
            if (!before) {
                setLastCalibration(null);
                showNotice("這條之後又改過或刪了，沒有復原");
                return;
            }
            setLongTermEntries(prev => prev.map(item => item.id === before.id ? before : item));
            setLastCalibration(null);
            showNotice("已復原校準");
        } catch (error) {
            showNotice("沒有成功：" + String(error));
        }
    };

    const handleClearEntries = async (type: "core" | "long_term") => {
        if (!selectedCharId) return;
        try {
            await deleteCharacterMemoriesByType(selectedCharId, type);
        } catch {
            showNotice("清除失敗，記憶還在，請稍後再試");
            return;
        }
        if (type === "core") setCoreEntries([]);
        else setLongTermEntries([]);
        loadCharacterList();
    };

    const showNotice = (msg: string) => {
        onNotice?.(msg);
    };

    const handleManualSummarize = async (range: SummarizeRange = "auto") => {
        if (!selectedCharId || summarizing) return;
        setSummarizeRangeOpen(false);
        setSummarizing(true);
        try {
            const sinceTimestamp = typeof range === "number"
                ? rangeAfterTimestamp(range, null)
                : undefined;
            const afterTimestamp = rangeAfterTimestamp(range, getLastSummarizedTimestamp(selectedCharId));
            // 與總結管線同一口徑：被關掉的記憶來源不算
            const timelineCount = filterTimelineByAllowedSources(
                loadNativeTimeline(selectedCharId, afterTimestamp ? { afterTimestamp } : undefined),
                loadMemoryConfig().shortTermAllowedSources,
            ).length;
            if (timelineCount < MIN_SUMMARY_EVENTS) {
                showNotice(timelineCount === 0 ? "這段範圍沒有要整理的內容" : `這段範圍只有 ${timelineCount} 則，滿 ${MIN_SUMMARY_EVENTS} 則才能整理`);
                return;
            }

            const result = await runSummarizationPipeline(
                selectedCharId,
                selectedChar?.name ?? "",
                range === "all" ? { force: true } : sinceTimestamp ? { sinceTimestamp } : undefined,
            );
            if (result.success) {
                showNotice("整理好了");
                loadDetailData(selectedCharId);
                loadCharacterList();
            } else {
                showNotice(result.error || "整理失敗");
                // 可能已整理了一部分：重新讀一次
                loadDetailData(selectedCharId);
            }
        } catch (err) {
            console.error("[MemoryBank] Manual summarize failed:", err);
            showNotice("整理失敗：" + String(err));
        } finally {
            setSummarizing(false);
        }
    };

    const openPickSheet = () => {
        if (!selectedCharId) return;
        setSummarizeRangeOpen(false);
        try {
            // 與總結管線同一口徑：被關掉的記憶來源不列
            setPickEntries(filterTimelineByAllowedSources(loadNativeTimeline(selectedCharId), loadMemoryConfig().shortTermAllowedSources));
        } catch {
            showNotice("讀不到聊天紀錄");
        }
    };

    /** 從聊天挑的起訖：照原本的範圍整理（中間沒留缺口時才推進進度） */
    const handlePickedSummarize = async (range: PickedRange) => {
        if (!selectedCharId || summarizing) return;
        const count = countInPickedRange(pickEntries ?? [], range);
        if (count < MIN_SUMMARY_EVENTS) {
            showNotice(`這段只有 ${count} 則，滿 ${MIN_SUMMARY_EVENTS} 則才能整理`);
            return;
        }
        setPickEntries(null);
        setSummarizing(true);
        try {
            const result = await runSummarizationPipeline(selectedCharId, selectedChar?.name ?? "", { sinceTimestamp: range.since, untilTimestamp: range.until });
            showNotice(result.success ? "整理好了" : result.error || "整理失敗");
            loadDetailData(selectedCharId);
            if (result.success) loadCharacterList();
        } catch (err) {
            console.error("[MemoryBank] Picked summarize failed:", err);
            showNotice("整理失敗：" + String(err));
        } finally {
            setSummarizing(false);
        }
    };

    const requestRebuildCore = async () => {
        if (!selectedCharId || rebuildingCore) return;
        try {
            const lastCoreSummarizedAt = getLastCoreSummarizedTimestamp(selectedCharId);
            const longTermEntries = await loadMemoryEntriesByType(selectedCharId, "long_term");
            // 事件盒是盒裡記憶的整合，提煉時不重複算（與核心記憶管線一致）
            const pendingLongTermCount = countPendingForCore(longTermEntries.filter(entry => !isBox(entry)), lastCoreSummarizedAt);
            if (pendingLongTermCount === 0) {
                showNotice(lastCoreSummarizedAt ? "沒有新的長期記憶需要總結" : "沒有可用於總結核心記憶的長期記憶");
                return;
            }
            setConfirmRebuildCore(pendingLongTermCount);
        } catch (err) {
            console.error("[MemoryBank] Manual core rebuild check failed:", err);
            showNotice("核心記憶重建失敗: " + String(err));
        }
    };

    const handleManualRebuildCore = async () => {
        if (!selectedCharId || rebuildingCore) return;
        setRebuildingCore(true);
        try {
            const result = await runCoreMemoryPipeline(selectedCharId, selectedChar?.name ?? "");
            if (result.success) {
                showNotice(result.rebuiltCount ? `核心記憶已重建（${result.rebuiltCount}條）` : "核心記憶已重建");
                loadDetailData(selectedCharId);
                loadCharacterList();
            } else {
                showNotice(result.error || "核心記憶重建失敗");
            }
        } catch (err) {
            console.error("[MemoryBank] Manual core rebuild failed:", err);
            showNotice("核心記憶重建失敗: " + String(err));
        } finally {
            setRebuildingCore(false);
        }
    };

    const handleManualDigest = async () => {
        if (!selectedCharId || digesting) return;
        setDigesting(true);
        try {
            const result = await runDigest(selectedCharId, selectedChar?.name ?? "", { force: true });
            if (result.success) {
                const count = (result.report?.changes.length ?? 0) + (result.report?.cognition.length ?? 0);
                showNotice(count > 0 ? `消化完了：有 ${count} 處變化，可在「消化紀錄」查看` : "消化完了：這次沒有需要改變的");
                loadDetailData(selectedCharId);
            } else {
                showNotice(result.error || "認知消化失敗");
            }
        } finally {
            setDigesting(false);
        }
    };

    const handleIntegrateBox = async (boxId: string) => {
        if (!selectedCharId || integratingBoxId) return;
        setIntegratingBoxId(boxId);
        try {
            const result = await integrateBox(selectedCharId, selectedChar?.name ?? "", boxId);
            showNotice(result.success ? "已重新整合這個事件盒" : (result.error || "整合失敗"));
            if (result.success) loadDetailData(selectedCharId);
        } finally {
            setIntegratingBoxId(null);
        }
    };

    // 拆盒：先備份，盒裡的記憶拿掉 boxId 回到原本的房間，記憶不刪（見 memory-unbox）
    const handleUnboxOne = async (boxId: string) => {
        if (!selectedCharId) return;
        try {
            const result = await unboxBoxes(selectedCharId, [boxId]);
            showNotice(result.busy ? MEMORY_BUSY_MESSAGE : result.boxes ? `已拆盒，${result.members} 條記憶回到原本的房間；可在記憶設定復原` : "這個盒已經不在了");
        } catch {
            showNotice("拆盒失敗，請再試一次");
        }
        loadDetailData(selectedCharId);
    };

    const handleUndoDigest = async () => {
        if (!selectedCharId) return;
        const result = await undoLastDigest(selectedCharId);
        showNotice(result.success ? "已復原上次消化" : (result.error || "復原失敗"));
        loadDetailData(selectedCharId);
    };

    const saveBudget = (key: MemoryBudgetKey, value: number) => {
        if (!Number.isFinite(value)) return;
        const min = MEMORY_TOKEN_BUDGET_MIN[key];
        const nextValue = Math.min(MEMORY_TOKEN_BUDGET_MAX, Math.max(min, Math.round(value)));
        const next = { ...config, [key]: nextValue };
        setConfig(next);
        saveMemoryConfig(next);
    };

    const saveRecallLimit = (value: number) => {
        if (!Number.isFinite(value)) return;
        const nextValue = Math.min(50, Math.max(1, Math.round(value)));
        const next = { ...config, longTermRecallLimit: nextValue };
        setConfig(next);
        saveMemoryConfig(next);
    };

    const saveInterval = (value: number) => {
        if (!Number.isFinite(value)) return;
        const nextValue = Math.min(200, Math.max(10, Math.round(value)));
        const next = { ...config, summarizationEventInterval: nextValue };
        setConfig(next);
        saveMemoryConfig(next);
    };

    const saveSummaryTier = (id: SummaryTierId) => {
        const tier = SUMMARY_TIERS.find(item => item.id === id);
        if (!tier) return;
        const next = { ...config, summarizationEventInterval: tier.every };
        setConfig(next);
        saveMemoryConfig(next);
    };

    const saveCoreInterval = (value: number) => {
        if (!Number.isFinite(value)) return;
        const nextValue = Math.min(20, Math.max(1, Math.round(value)));
        const next = { ...config, coreSummarizationInterval: nextValue };
        setConfig(next);
        saveMemoryConfig(next);
    };

    // ── Prompt editing ──
    const handleSavePrompt = () => {
        if (editingPrompt === null) return;
        if (!editingPrompt.trim()) { showNotice("提示詞不能是空的，要用原本的請按「恢復預設」"); return; }
        const next = { ...config, summarizationPrompt: editingPrompt };
        setConfig(next);
        saveMemoryConfig(next);
        showNotice("提示詞已儲存");
    };

    const handleResetPrompt = () => {
        setEditingPrompt(DEFAULT_SUMMARIZATION_PROMPT);
        const next = { ...config, summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT };
        setConfig(next);
        saveMemoryConfig(next);
        showNotice("已恢復預設提示詞");
    };

    const handleSaveCorePrompt = () => {
        if (editingCorePrompt === null) return;
        if (!editingCorePrompt.trim()) { showNotice("提示詞不能是空的，要用原本的請按「恢復預設」"); return; }
        const next = { ...config, coreMemoryPrompt: editingCorePrompt };
        setConfig(next);
        saveMemoryConfig(next);
        showNotice("核心記憶提示詞已儲存");
    };

    const handleResetCorePrompt = () => {
        setEditingCorePrompt(DEFAULT_CORE_MEMORY_PROMPT);
        const next = { ...config, coreMemoryPrompt: DEFAULT_CORE_MEMORY_PROMPT };
        setConfig(next);
        saveMemoryConfig(next);
        showNotice("核心記憶提示詞已恢復預設");
    };

    const createManualMemoryId = (type: MemoryEntry["type"]) => (
        `mem_${type === "core" ? "core" : "lt"}_manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    );

    const isManualMemoryEntry = (entry: MemoryEntry) => {
        const origin = String(entry.metadata?.origin ?? "");
        return origin === "user_manual" || origin === "user_edited" || entry.id.includes("_manual_");
    };

    const maybeBuildManualMemoryEmbedding = async (type: MemoryEntry["type"], content: string): Promise<number[] | undefined> => {
        if (type !== "long_term" || !config.vectorRecallEnabled) return undefined;
        const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
        if (!embeddingApiConfig || !resolveEmbeddingModel(embeddingApiConfig)) return undefined;
        try {
            return await generateEmbedding(content, embeddingApiConfig) ?? undefined;
        } catch {
            return undefined;
        }
    };

    /** 記憶的日期照角色那邊的時區算（與想起時的日期標籤同一口徑） */
    const memoryTimeZone = () => normalizeTimeZone(selectedChar?.timeZone) ?? getSystemTimeZone();

    const openCreateMemoryEditor = (type: MemoryEntry["type"]) => {
        setEntryMenuId(null);
        setMemoryEditor({ type, content: "", importanceLevel: 4, category: "", room: "", pinDays: 0, howKnown: "", tagsText: "" });
    };

    const openEditMemoryEditor = (entry: MemoryEntry) => {
        setEntryMenuId(null);
        // 長期記憶（事件盒除外，盒的日期跟著盒裡的記憶走）可以改日期
        const dateKey = entry.type === "long_term" && !isBox(entry) ? memoryDateKey(entry, memoryTimeZone()) : "";
        const pinDays = isPinned(entry, Date.now()) ? Math.max(1, Math.ceil(((pinnedUntilOf(entry) ?? Date.now()) - Date.now()) / 86_400_000)) : 0;
        setMemoryEditor({
            ...(dateKey ? { dateKey, originalDateKey: dateKey } : {}),
            type: entry.type,
            entry,
            content: entry.content,
            importanceLevel: importanceToLevel(entry.importance),
            category: isMemoryCategory(entry.category) ? entry.category : "",
            // 顯示成近況的（以前自動搬進心裡的小事），選單也是近況；存了也留在近況
            room: roomInEditor(entry),
            pinDays,
            originalPinDays: pinDays,
            howKnown: howKnownOf(entry) ?? "",
            tagsText: (entry.tags ?? []).join("、"),
        });
    };

    const handleSaveManualMemory = async () => {
        // 畫面還沒換成「儲存中」時又按一次也只存一次
        if (!selectedCharId || !memoryEditor || savingMemory || savingMemoryRef.current) return;
        const content = memoryEditor.content.trim();
        if (!content) {
            showNotice("記憶內容不能為空");
            return;
        }
        // 以前整理就存得比較長的：不用先刪字，不比原本長就能存
        const limit = Math.max(MANUAL_MEMORY_CONTENT_LIMIT, memoryEditor.entry?.content.trim().length ?? 0);
        if (content.length > limit) {
            showNotice(`記憶內容過長，請控制在 ${limit} 字以內`);
            return;
        }

        if (memoryEditor.originalDateKey && !isDateKey(memoryEditor.dateKey ?? "")) {
            showNotice("日期不能空白，請選一天");
            return;
        }

        savingMemoryRef.current = true;
        setSavingMemory(true);
        try {
            const now = new Date().toISOString();
            const type = memoryEditor.type;
            const source = memoryEditor.entry;
            const contentChanged = !source || source.content.trim() !== content;
            const embedding = type === "long_term"
                ? (contentChanged ? await maybeBuildManualMemoryEmbedding(type, content) : source?.embedding)
                : undefined;
            const isLong = type === "long_term";
            const extra: Partial<MemoryEntry> = {};
            if (isLong) {
                // 編輯舊的：只寫這次有動的，沒動的照資料庫裡最新的（重要度也不會被湊成整數級）
                if (!source || memoryEditor.importanceLevel !== importanceToLevel(source.importance)) extra.importance = (Math.min(5, Math.max(1, memoryEditor.importanceLevel)) - 1) / 4;
                if (!source || memoryEditor.category !== (isMemoryCategory(source.category) ? source.category : "")) extra.category = memoryEditor.category || undefined;
                const tags = parseTagsText(memoryEditor.tagsText);
                if (!source || memoryEditor.tagsText !== (source.tags ?? []).join("、")) extra.tags = tags.length > 0 ? tags : undefined;
            }
            // 房間：選了就記下（放不下、盼著補上起始狀態）；沒選就依分類自動
            const roomMeta: Record<string, unknown> = {};
            if (isLong && memoryEditor.room) {
                roomMeta.room = memoryEditor.room;
                if (memoryEditor.room === "unresolved" && !source?.metadata?.unresolvedState) roomMeta.unresolvedState = "open";
                if (memoryEditor.room === "hopes" && !source?.metadata?.hopeState) roomMeta.hopeState = "active";
            }
            const sourceMeta = { ...(source?.metadata ?? {}) };
            if (isLong && !memoryEditor.room) { delete sourceMeta.room; delete sourceMeta.roomPicked; }
            // 她自己選的房間：整理時不會再搬
            else if (isLong && memoryEditor.room !== (source ? roomInEditor(source) : "")) roomMeta.roomPicked = true;
            if (isLong && memoryEditor.howKnown) roomMeta.howKnown = memoryEditor.howKnown;
            else if (isLong) delete sourceMeta.howKnown;
            // 便利貼：選了天數就從現在算起；選不貼就拿掉
            if (isLong && memoryEditor.pinDays !== memoryEditor.originalPinDays) {
                if (memoryEditor.pinDays > 0) {
                    roomMeta.pinnedUntil = new Date(Date.now() + memoryEditor.pinDays * 86_400_000).toISOString();
                    delete sourceMeta.pinDone;
                } else {
                    delete sourceMeta.pinnedUntil;
                    delete sourceMeta.pinDone;
                }
            }
            let entry: MemoryEntry = source
                ? {
                    ...source,
                    ...extra,
                    content,
                    embedding,
                    updatedAt: now,
                    metadata: {
                        ...sourceMeta,
                        ...roomMeta,
                        ...userEditMeta(source, contentChanged, now),
                    },
                }
                : {
                    id: createManualMemoryId(type),
                    characterId: selectedCharId,
                    sourceApp: "chat",
                    type,
                    content,
                    embedding,
                    ...extra,
                    importance: extra.importance ?? 0.95,
                    createdAt: now,
                    updatedAt: now,
                    metadata: {
                        origin: "user_manual",
                        ...roomMeta,
                    },
                };

            // 改了日期：寫進記下的時間，想起時的日期標籤與事件盒的起訖都讀它
            const dateKey = memoryEditor.dateKey ?? "";
            const dateChanged = Boolean(isLong && source && dateKey && dateKey !== memoryEditor.originalDateKey && isDateKey(dateKey));
            if (dateChanged) entry = withMemoryDate(entry, dateKey, memoryTimeZone(), now);
            if (source) {
                // 編輯器開著的時候背景可能搬過房間、收進事件盒：她這次有動的欄位用新的，其他照資料庫裡最新的
                const edited = entry;
                const before = (source.metadata ?? {}) as Record<string, unknown>;
                const after = (edited.metadata ?? {}) as Record<string, unknown>;
                const saved = await patchMemoryEntry(source.id, current => {
                    const metadata: Record<string, unknown> = { ...(current.metadata ?? {}) };
                    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
                        if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
                        if (key in after) metadata[key] = after[key];
                        else delete metadata[key];
                    }
                    const sameContent = edited.content === source.content;
                    return {
                        ...current,
                        ...extra,
                        content: sameContent ? current.content : edited.content,
                        embedding: sameContent ? current.embedding : edited.embedding,
                        createdAt: edited.createdAt === source.createdAt ? current.createdAt : edited.createdAt,
                        updatedAt: now,
                        metadata,
                    };
                });
                if (!saved) throw new Error("這條已經被刪掉了");
                entry = saved;
            } else if (!(await saveMemoryEntry(entry))) {
                throw new Error("記憶資料庫打不開");
            }
            // 在事件盒裡的：照盒裡現在的成員重算盒的起訖
            let boxUpdate: MemoryEntry | null = null;
            const boxId = String(entry.metadata?.boxId ?? "");
            const box = dateChanged && boxId ? longTermEntries.find(item => item.id === boxId) : undefined;
            if (box) {
                const members = boxMemberIds(box)
                    .map(id => id === entry.id ? entry : longTermEntries.find(item => item.id === id))
                    .filter((item): item is MemoryEntry => Boolean(item));
                boxUpdate = refreshBoxTimeSpan(box, members);
                if (boxUpdate) await saveMemoryEntry(boxUpdate);
            }
            const saved = entry;
            if (type === "core") {
                setCoreEntries(prev => source ? prev.map(item => item.id === saved.id ? saved : item) : [...prev, saved]);
            } else {
                setLongTermEntries(prev => (source ? prev.map(item => item.id === saved.id ? saved : item) : [...prev, saved])
                    .map(item => boxUpdate && item.id === boxUpdate.id ? boxUpdate : item));
            }
            setMemoryEditor(null);
            setExpandedId(entry.id);
            loadCharacterList();
            showNotice(type === "core" ? "核心記憶已儲存" : "長期記憶已儲存");
        } catch (error) {
            console.error("[MemoryBank] Save manual memory failed:", error);
            showNotice("記憶儲存失敗: " + String(error));
        } finally {
            savingMemoryRef.current = false;
            setSavingMemory(false);
        }
    };

    // 只改畫面上的順序：最近存的排最上面，剛新增或剛整理的一眼看得到
    const newestLongTermEntries = useMemo(
        () => [...longTermEntries].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)),
        [longTermEntries],
    );

    const renderMemoryEntries = (type: MemoryEntry["type"], entries: MemoryEntry[], emptyText: string) => {
        const label = type === "core" ? "核心記憶" : "長期記憶";
        const query = memorySearchQuery.trim().toLowerCase();
        // 搜尋時長期＋核心一起找，避免錯誤記憶藏在另一頁沒刪乾淨
        const activeCoreIds = type === "core" ? new Set(coreSplit.active.map(entry => entry.id)) : null;
        const previousCoreIds = new Set(coreSplit.previous.map(entry => entry.id));
        const byCategory = type === "long_term" && categoryFilter !== "all"
            ? entries.filter(entry => categoryFilter === "none" ? !isMemoryCategory(entry.category) : entry.category === categoryFilter)
            : entries;
        const baseEntries = type === "long_term" && openRoom && openRoom !== "all"
            ? byCategory.filter(entry => roomOf(entry) === openRoom)
            : byCategory;
        // 核心分頁平常只列使用中的；之前的版本展開才接在那一行下面
        const listed = type === "core" ? [...coreSplit.active, ...(previousCoreOpen ? coreSplit.previous : [])] : baseEntries;
        const visibleEntries = query
            ? [...newestLongTermEntries, ...coreSplit.active, ...coreSplit.previous].filter(entry => entry.content.toLowerCase().includes(query))
            : listed;
        /** 「之前的版本」那一行放在使用中的後面；搜尋時不分收合 */
        const previousRowAt = type === "core" && !query && coreSplit.previous.length > 0 ? coreSplit.active.length : -1;
        /** 還沒選房間：先放七張卡片，清單、分類和工具列進到房間才出現 */
        const showRooms = type === "long_term" && !query && !openRoom && entries.length > 0;
        /** 只看一間時不放「清除」：它清的是全部房間 */
        const oneRoom = type === "long_term" && !query && openRoom !== null && openRoom !== "all";
        const renderCard = (entry: MemoryEntry) => (
            <div
                key={entry.id}
                className={`g-card memory-report-card${entryMenuId === entry.id ? " is-menu-open" : ""}${selectMode && selectedIds.has(entry.id) ? " is-selected" : ""}`}
                aria-pressed={selectMode ? selectedIds.has(entry.id) : undefined}
                onClick={() => {
                    if (selectMode) {
                        toggleSelected(entry.id);
                        return;
                    }
                    if (entryMenuId) {
                        setEntryMenuId(null);
                        return;
                    }
                    setExpandedId(expandedId === entry.id ? null : entry.id);
                }}
            >
                <div className="mem-report-head">
                    {selectMode ? (
                        <span className="mem-select-mark" aria-hidden>
                            {selectedIds.has(entry.id) ? <CheckSquare size={18} strokeWidth={1.8} /> : <Square size={18} strokeWidth={1.8} />}
                        </span>
                    ) : null}
                    <span className="ts-11 text-secondary" style={{ letterSpacing: "1px" }}>{relativeTime(entry.createdAt)}</span>
                    <div className="mem-report-actions" style={selectMode ? { pointerEvents: "none", opacity: 0.4 } : undefined}>
                        {entry.type === "core" && activeCoreIds?.has(entry.id) && (
                            <span className="mem-origin-badge is-manual">使用中</span>
                        )}
                        {entry.type === "core" && coreVersionOf(entry) !== null && (
                            <span className="mem-origin-badge">第 {coreVersionOf(entry)} 版</span>
                        )}
                        {query && (
                            <span className="mem-origin-badge">
                                {entry.type === "core" ? "核心" : "長期"}
                            </span>
                        )}
                        <span className={`mem-origin-badge ${isManualMemoryEntry(entry) ? "is-manual" : ""}`}>
                            {isManualMemoryEntry(entry) ? "手動" : "自動"}
                        </span>
                        <button
                            aria-label="編輯這條記憶"
                            title="編輯"
                            onClick={(event) => { event.stopPropagation(); openEditMemoryEditor(entry); }}
                            style={{ border: "none", background: "transparent", color: "inherit", display: "flex", padding: 4 }}
                        >
                            <Edit3 size={15} />
                        </button>
                        <button
                            aria-label="刪除這條記憶"
                            title="刪除"
                            onClick={(event) => { event.stopPropagation(); setEntryMenuId(null); setConfirmDeleteEntryId(entry.id); }}
                            style={{ border: "none", background: "transparent", color: "#e5484d", display: "flex", padding: 4 }}
                        >
                            <Trash2 size={15} />
                        </button>
                        <div className="mem-entry-menu-wrap">
                            <button
                                className="mem-entry-menu-btn"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    setEntryMenuId(prev => prev === entry.id ? null : entry.id);
                                }}
                                title="更多"
                            >
                                <MoreHorizontal size={18} />
                            </button>
                            {entryMenuId === entry.id && (
                                <div className="mem-entry-menu" onClick={event => event.stopPropagation()}>
                                    <button onClick={() => openEditMemoryEditor(entry)}>
                                        <Edit3 size={13} />
                                        <span>編輯</span>
                                    </button>
                                    {entry.type === "long_term" && !isBox(entry) && (
                                        <button onClick={() => { setEntryMenuId(null); setCalibrating(entry); }}>
                                            <MessageSquareText size={13} />
                                            <span>校準</span>
                                        </button>
                                    )}
                                    <button
                                        className="is-danger"
                                        onClick={() => {
                                            setEntryMenuId(null);
                                            setConfirmDeleteEntryId(entry.id);
                                        }}
                                    >
                                        <Trash2 size={13} />
                                        <span>刪除</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
                <div className="ts-11 text-secondary" style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginBottom: 4 }}>
                    {memoryDateRange(entry) && <span>{memoryDateRange(entry)}</span>}
                    {memorySourceLabel(entry) && <span>{memorySourceLabel(entry)}</span>}
                    {entry.type === "long_term" && (
                        <>
                            <span>重要度 {importanceToLevel(entry.importance)}</span>
                            <span className="mem-origin-badge mem-room-badge">{memoryRoomLabel(roomOf(entry))}</span>
                            {roomOf(entry) === "unresolved" || entry.metadata?.unresolvedState
                                ? (roomOf(entry) === "unresolved" || unresolvedStateOf(entry) !== "open"
                                    ? <span className="mem-origin-badge">{UNRESOLVED_STATE_LABEL[unresolvedStateOf(entry)]}</span>
                                    : null)
                                : null}
                            {roomOf(entry) === "hopes" || (entry.metadata?.hopeState && !isMisanchoredLegacyPromise(entry))
                                // 房間已經寫「盼著」，還在盼就不再寫一次
                                ? (roomOf(entry) === "hopes" && hopeStateOf(entry) === "active" ? null : <span className="mem-origin-badge">{HOPE_STATE_LABEL[hopeStateOf(entry)]}</span>)
                                : null}
                            {isDormant(entry) && <span className="mem-origin-badge">沉下去了</span>}
                            {isPinned(entry, Date.now()) && (() => {
                                const until = new Date(pinnedUntilOf(entry)!);
                                return <span className="mem-origin-badge is-manual">便利貼 到 {until.getMonth() + 1}/{until.getDate()}</span>;
                            })()}
                            {howKnownOf(entry) && <span className="mem-origin-badge">{howKnownLabel(howKnownOf(entry))}</span>}
                            {isMemoryCategory(entry.category) && <span className="mem-origin-badge">{memoryCategoryLabel(entry.category)}</span>}
                            {isBox(entry) && (() => {
                                const count = boxMemberIds(entry).filter(id => longTermEntries.some(item => item.id === id)).length;
                                return <span className="mem-origin-badge is-manual">事件盒 · {count ? `${count} 條` : "只剩這段經過"}{entry.metadata?.sealed ? "（已封盒）" : ""}</span>;
                            })()}
                            {!isBox(entry) && entry.metadata?.boxId && longTermEntries.some(item => item.id === entry.metadata?.boxId) ? <span className="mem-origin-badge">在事件盒裡</span> : null}
                            {isDigestEntry(entry) && <span className="mem-origin-badge is-manual">心得</span>}
                            {entry.metadata?.digestedInto || entry.metadata?.digestedAt ? <span className="mem-origin-badge">已消化</span> : null}
                            {(recallDays[entry.id] ?? 0) >= FREQUENT_RECALL_DAYS && <span className="mem-origin-badge">常想起</span>}
                            {(entry.tags ?? []).map(tag => (
                                <span key={tag} className="mem-origin-badge">{tag}</span>
                            ))}
                        </>
                    )}
                </div>
                <div className="ts-12 leading-[1.7]">
                    {isBox(entry) && !entry.content.trim()
                        ? <span className="text-secondary">還沒整合成一段經過，盒裡滿 4 條時會自動整合</span>
                        : previousCoreIds.has(entry.id) && !entry.content.trim()
                        ? <span className="text-secondary">這一版的內容都來自收回過的訊息</span>
                        : expandedId === entry.id
                        ? entry.content
                        : entry.content.length > 100
                            ? entry.content.slice(0, 100) + "..."
                            : entry.content
                    }
                </div>
                {previousCoreIds.has(entry.id) && hasRetractedMark(entry) && <div className="ts-12 text-secondary" style={{ marginTop: 8 }}>{CORE_BLOCKED_MESSAGE}</div>}
                {previousCoreIds.has(entry.id) && !selectMode && entry.content.trim() && !hasRetractedMark(entry) && (
                <button
                    type="button"
                    className="mem-select-btn"
                    style={{ marginTop: 8 }}
                    disabled={restoringCoreId !== null}
                    onClick={(event) => { event.stopPropagation(); void handleRestoreCore(entry.id); }}
                >
                    <RotateCcw size={14} strokeWidth={1.8} />
                    <span>{restoringCoreId === entry.id ? "換回中…" : "換回這版"}</span>
                </button>
            )}
            {isBox(entry) && expandedId === entry.id && (
                    <div className="mem-box-members" onClick={event => event.stopPropagation()}>
                        {boxMemberIds(entry)
                            .map(id => longTermEntries.find(item => item.id === id))
                            .filter((item): item is MemoryEntry => Boolean(item))
                            .sort(compareByMemoryTime)
                            .map(member => (
                                <div key={member.id} className="mem-box-member ts-12">
                                    <span className="ts-11 text-secondary">{memoryShortDateRange(member)}</span>
                                    <span>{member.content}</span>
                                </div>
                            ))}
                        <div className="mem-box-actions">
                        <button
                            className="mem-box-integrate-btn ts-13"
                            disabled={integratingBoxId !== null}
                            onClick={() => handleIntegrateBox(entry.id)}
                        >
                            {integratingBoxId === entry.id ? "整合中…" : "重新整合"}
                        </button>
                        <button
                            className="mem-box-integrate-btn mem-box-unbox-btn ts-13"
                            disabled={integratingBoxId !== null}
                            onClick={() => setConfirmUnboxId(entry.id)}
                        >
                            拆盒
                        </button>
                        </div>
                    </div>
                )}
            </div>
        );
        return (
            <>
                {type === "long_term" ? (
                    <div className="mem-search-row">
                        <MemorySearchInput value={memorySearchQuery} onCommit={setMemorySearchQuery} />
                        {openRoom !== "all" && !query && entries.length > 0 ? <MemoryShowAll onClick={() => enterRoom("all")} /> : null}
                    </div>
                ) : <MemorySearchInput value={memorySearchQuery} onCommit={setMemorySearchQuery} />}
                {type === "long_term" && !query && openRoom && entries.length > 0 ? <MemoryRoomHead room={openRoom} count={openRoom === "all" ? entries.length : roomCounts[openRoom]} /> : null}
                {query && (
                    <p className="ts-12 text-secondary" style={{ padding: "2px 4px" }}>
                        找到 {visibleEntries.length} 條含「{memorySearchQuery.trim()}」的記憶（長期＋核心）
                    </p>
                )}
                {type === "long_term" && !query && !showRooms && entries.length > 0 && (
                    <div style={{ display: "flex", gap: 6, overflowX: "auto", padding: "2px 0", flexShrink: 0 }}>
                        {([
                            { id: "all" as const, label: "全部" },
                            ...MEMORY_CATEGORIES.map(category => ({ id: category.id as MemoryCategory, label: category.label })),
                            { id: "none" as const, label: "未分類" },
                        ]).map(option => (
                            <button
                                key={option.id}
                                type="button"
                                className={`mem-origin-badge${categoryFilter === option.id ? " is-manual" : ""}`}
                                style={{ border: "none", flexShrink: 0, height: 26, padding: "0 12px", fontSize: "var(--type-note)", letterSpacing: 0 }}
                                aria-pressed={categoryFilter === option.id}
                                onClick={() => setCategoryFilter(option.id)}
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>
                )}
                {type === "long_term" && lastCalibration && !selectMode && (
                    <div className="mem-undo-bar" role="status">
                        <span className="mem-undo-text">剛校準了一條</span>
                        <button type="button" className="mem-select-btn" onClick={() => void handleUndoCalibration()}>
                            <RotateCcw size={14} strokeWidth={1.8} />
                            <span>復原校準</span>
                        </button>
                        <button type="button" className="mem-undo-close" aria-label="收起" onClick={() => setLastCalibration(null)}>
                            <X size={16} />
                        </button>
                    </div>
                )}
                {lastDelete && hiddenDeleteId !== lastDelete.id && !selectMode && (
                    <div className="mem-undo-bar" role="status">
                        <span className="mem-undo-text">
                            {`${new Date(lastDelete.at).getMonth() + 1}/${new Date(lastDelete.at).getDate()} 刪了 ${lastDelete.entries.length} 條`}
                        </span>
                        <button type="button" className="mem-select-btn" disabled={restoringDelete} onClick={() => void handleRestoreDeleted()}>
                            <RotateCcw size={14} strokeWidth={1.8} />
                            <span>{restoringDelete ? "復原中…" : "復原刪除"}</span>
                        </button>
                        <button type="button" className="mem-undo-close" aria-label="收起" onClick={() => setHiddenDeleteId(lastDelete.id)}>
                            <X size={16} />
                        </button>
                    </div>
                )}
                {entries.length > 0 && !selectMode && !showRooms && (
                    <div className="mem-entry-toolbar">
                        <button
                            className="mem-entry-add-btn"
                            onClick={() => openCreateMemoryEditor(type)}
                        >
                            <Plus size={15} strokeWidth={1.8} />
                            <span>新增{label}</span>
                        </button>
                        {oneRoom ? null : <button
                            className="mem-entry-clear-btn"
                            onClick={() => setConfirmClearAll(true)}
                        >
                            <Trash2 size={15} strokeWidth={1.8} />
                            <span>清除{label}</span>
                        </button>}
                        <button
                            className="mem-select-btn"
                            onClick={() => { setEntryMenuId(null); setSelectMode(true); }}
                        >
                            <CheckSquare size={15} strokeWidth={1.8} />
                            <span>多選</span>
                        </button>
                    </div>
                )}
                {selectMode && (
                    <div className="mem-entry-toolbar mem-select-bar">
                        <span className="mem-undo-text">已選 {selectedIds.size} 條</span>
                        <button
                            className="mem-select-btn"
                            onClick={() => setSelectedIds(prev => {
                                const shown = visibleEntries.slice(0, entryRenderLimit).map(entry => entry.id);
                                return shown.every(id => prev.has(id)) ? new Set() : new Set([...prev, ...shown]);
                            })}
                        >
                            全選
                        </button>
                        <button className="mem-select-btn" onClick={exitSelectMode}>取消</button>
                        <button
                            className="mem-select-btn is-danger"
                            disabled={selectedIds.size === 0}
                            onClick={() => setConfirmBatchDelete(true)}
                        >
                            <Trash2 size={15} strokeWidth={1.8} />
                            <span>刪除</span>
                        </button>
                    </div>
                )}
                {entryMenuId && (
                    <button
                        className="mem-entry-menu-backdrop"
                        aria-label="關閉選單"
                        onClick={() => setEntryMenuId(null)}
                    />
                )}
                {showRooms ? <MemoryRoomGrid counts={roomCounts} onOpen={enterRoom} /> : visibleEntries.length === 0 ? (
                    <div className="mem-empty-card">
                        <p>{query ? `找不到含「${memorySearchQuery.trim()}」的長期或核心記憶。` : entries.length > 0 ? "這裡還沒有記憶。" : emptyText}</p>
                        {!query && (<button className="mem-empty-add-btn" onClick={() => openCreateMemoryEditor(type)}>
                            <Plus size={14} />
                            <span>新增{label}</span>
                        </button>)}
                    </div>
                ) : (
                    <>
                    {visibleEntries.slice(0, previousRowAt < 0 ? entryRenderLimit : Math.min(previousRowAt, entryRenderLimit)).map(renderCard)}
                    {previousRowAt >= 0 && (
                        <button
                            type="button"
                            className="ts-12 text-secondary"
                            style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 44, border: "none", background: "transparent", cursor: "pointer" }}
                            aria-expanded={previousCoreOpen}
                            onClick={() => setPreviousCoreOpen(open => !open)}
                        >
                            {previousCoreOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                            <span>之前的版本（{coreSplit.previous.length}）</span>
                        </button>
                    )}
                    {previousRowAt >= 0 && visibleEntries.slice(previousRowAt, entryRenderLimit).map(renderCard)}
                    {visibleEntries.length > entryRenderLimit && (
                        <button className="mem-empty-add-btn" style={{ alignSelf: "center" }} onClick={() => setEntryRenderLimit(limit => limit + MEMORY_RENDER_BATCH)}>
                            <span>顯示更多（還有 {visibleEntries.length - entryRenderLimit} 則）</span>
                        </button>
                    )}
                    </>
                )}
            </>
        );
    };


    // ── Detail View ──
    if (view === "detail" && selectedChar) {
        return (
            <div className="flex flex-col absolute inset-0 overflow-hidden" style={{ padding: "0 16px" }}>
                {/* Content */}
                <div ref={tabScrollRef} className="memory-detail-scroll flex-1 overflow-y-auto flex flex-col gap-2 min-h-0">
                    <MemoryDetailBoundary>
                    {loading ? (
                        <p className="text-center ts-14 mt-10 text-secondary">
                            載入中...
                        </p>
                    ) : activeTab === "short" ? (
                        /* ── Short-term: card view ── */
                        <>
                            <MemoryTimeline
                                events={shortTermEvents}
                                userName={resolveUserIdentity(selectedCharId!)?.name || "使用者"}
                                characterId={selectedCharId!}
                                activeTags={activeTimelineTags}
                            />
                        </>
                    ) : activeTab === "shared" ? (
                        /* ── Shared events: card view ── */
                        sharedEvents.length === 0 ? (
                            <p className="text-center ts-14 mt-10 text-secondary">
                                暫無共享事件。使用者發朋友圈或參與群聊後會自動顯示。
                            </p>
                        ) : (
                            <MemoryTimeline
                                events={sharedEvents}
                                userName={resolveUserIdentity(selectedCharId!)?.name || "使用者"}
                                characterId={selectedCharId!}
                                activeTags={activeTimelineTags}
                            />
                        )
                    ) : activeTab === "cognition" ? (
                        <MemoryCognitionPanel characterId={selectedCharId!} onNotice={showNotice} />
                    ) : activeTab === "core" ? (
                        <>
                            <SummarizeCard
                                variant="core"
                                pending={countPendingForCore(longTermEntries.filter(entry => !isBox(entry)), getLastCoreSummarizedTimestamp(selectedCharId!))}
                                lastAt={getLastCoreSummarizedTimestamp(selectedCharId!)}
                                doneAt={getSummaryDoneAt(selectedCharId!, "core")}
                                failure={loadBackoff(CORE_BACKOFF_KEY, selectedCharId!)}
                                autoOn={config.autoBuildCoreEnabled ?? true}
                                every={config.coreSummarizationInterval ?? 5}
                                busy={rebuildingCore}
                                onRun={() => void handleManualRebuildCore()}
                            />
                            {renderMemoryEntries("core", coreEntries, "還沒有核心記憶。長期記憶累積後會自動提煉，也可以點上方「立即提煉」或手動新增。")}
                        </>
                    ) : (
                        /* ── Long-term: Summarized Memories ── */
                        <>
                            <SummarizeCard
                                variant="long"
                                pending={summaryStatus ? summaryStatus.pending : null}
                                oldestPending={summaryStatus?.oldestPending}
                                lastAt={summaryStatus?.watermark ?? null}
                                doneAt={getSummaryDoneAt(selectedCharId!, "long")}
                                failure={loadBackoff(SUMMARY_BACKOFF_KEY, selectedCharId!)}
                                autoOn={config.autoSummarizeEnabled ?? true}
                                every={config.summarizationEventInterval ?? DEFAULT_MEMORY_CONFIG.summarizationEventInterval}
                                busy={summarizing}
                                onRun={() => void handleManualSummarize("auto")}
                                onPickRange={() => setSummarizeRangeOpen(true)}
                            />
                            {renderMemoryEntries("long_term", newestLongTermEntries, "還沒有長期記憶。點上方「立即整理」，或直接新增一條。")}
                        </>
                    )}
                    </MemoryDetailBoundary>
                </div>

                {/* Bottom tab bar — floating above bottom */}
                <div className="chat-tab-bar" style={{ position: "absolute", bottom: 40, left: 16, right: 16, zIndex: 10, borderRadius: 28, borderTop: "none", padding: "10px 0" }}>
                    {([
                        { key: "short" as const, icon: Clock, label: "短期" },
                        { key: "shared" as const, icon: Users, label: "共享事件" },
                        { key: "long" as const, icon: Archive, label: "長期" },
                        { key: "core" as const, icon: Archive, label: "核心" },
                        { key: "cognition" as const, icon: Brain, label: "常駐認知" },
                    ]).map(tab => (
                        <button
                            key={tab.key}
                            className={`chat-tab${activeTab === tab.key ? " chat-tab-active" : ""}`}
                            onClick={() => {
                                setActiveTab(tab.key);
                                setEntryMenuId(null);
                            }}
                        >
                            <tab.icon size={18} />
                            <span>{tab.label}</span>
                        </button>
                    ))}
                </div>

                {filterOpen && timelineFilterVisible ? (
                    <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => onFilterOpenChange?.(false)}>
                        <div className="modal-sheet memory-timeline-filter-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                            <div className="modal-header" data-ui="modal-header">
                                <span style={{ width: 28 }} />
                                <h3 className="modal-title">篩選記憶來源</h3>
                                <button className="modal-header-btn modal-header-btn-muted" onClick={() => onFilterOpenChange?.(false)} aria-label="關閉篩選">
                                    <X size={18} />
                                </button>
                            </div>
                            <div className="modal-body modal-body-tight" data-ui="modal-body">
                                <div className="memory-timeline-filter-list">
                                    <button
                                        type="button"
                                        className="memory-timeline-filter-option"
                                        data-selected={activeTimelineTags.size === 0 ? "" : undefined}
                                        onClick={() => setActiveTimelineTags(new Set())}
                                    >
                                        <span>全部</span>
                                        <span className="memory-timeline-filter-option-meta">
                                            {filterEvents.length}
                                            {activeTimelineTags.size === 0 ? <Check size={17} /> : null}
                                        </span>
                                    </button>
                                    {timelineTagCounts.map(([tag, count]) => {
                                        const selected = activeTimelineTags.has(tag);
                                        return (
                                            <button
                                                key={tag}
                                                type="button"
                                                className="memory-timeline-filter-option"
                                                data-selected={selected ? "" : undefined}
                                                aria-pressed={selected}
                                                onClick={() => setActiveTimelineTags(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(tag)) next.delete(tag);
                                                    else next.add(tag);
                                                    return next;
                                                })}
                                            >
                                                <span>{tag}</span>
                                                <span className="memory-timeline-filter-option-meta">
                                                    {count}
                                                    {selected ? <Check size={17} /> : null}
                                                </span>
                                            </button>
                                        );
                                    })}
                                    {timelineTagCounts.length === 0 ? (
                                        <p className="memory-timeline-filter-empty">目前頁面暫無可篩選的記憶事件</p>
                                    ) : null}
                                </div>
                            </div>
                        </div>
                    </div>
                ) : null}

                {calibrating && (
                    <CalibrateSheet
                        entry={calibrating}
                        characterName={selectedChar?.name ?? ""}
                        dateLabel={memoryDateLabel(calibrating, Date.now(), memoryTimeZone())}
                        buildEmbedding={content => maybeBuildManualMemoryEmbedding("long_term", content)}
                        onClose={() => setCalibrating(null)}
                        onSaved={handleCalibrated}
                        onNotice={showNotice}
                    />
                )}

                {/* Manual memory editor */}
                {memoryEditor && (() => {
                    const isCore = memoryEditor.type === "core";
                    const isEdit = Boolean(memoryEditor.entry);
                    const title = `${isEdit ? "編輯" : "新增"}${isCore ? "核心記憶" : "長期記憶"}`;
                    const placeholder = isCore
                        ? "記錄穩定、長期影響角色判斷的事實，例如關係身份、重大約定、長期設定。"
                        : "記錄一次重要事件、承諾、偏好、關係變化，後續對話會參考。";
                    const contentLength = memoryEditor.content.trim().length;
                    const contentLimit = Math.max(MANUAL_MEMORY_CONTENT_LIMIT, memoryEditor.entry?.content.trim().length ?? 0);
                    const overLimit = contentLength > contentLimit;
                    return (
                        <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => savingMemory ? undefined : setMemoryEditor(null)}>
                            <div className="modal-sheet mem-edit-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                <div className="modal-header" data-ui="modal-header">
                                    <button aria-label="關閉"
                                        className="modal-header-btn modal-header-btn-muted"
                                        onClick={() => setMemoryEditor(null)}
                                        disabled={savingMemory}
                                    >
                                        <X size={18} />
                                    </button>
                                    <h3 className="modal-title">{title}</h3>
                                    <button aria-label="完成"
                                        className="modal-header-btn modal-header-btn-action"
                                        onClick={handleSaveManualMemory}
                                        disabled={savingMemory || !contentLength || overLimit}
                                    >
                                        <Check size={18} />
                                    </button>
                                </div>
                                <div className="modal-body mem-edit-body" data-ui="modal-body">
                                    <textarea
                                        className="ui-textarea mem-edit-textarea"
                                        value={memoryEditor.content}
                                        placeholder={placeholder}
                                        disabled={savingMemory}
                                        onChange={event => setMemoryEditor(prev => prev ? { ...prev, content: event.target.value } : prev)}
                                    />
                                    {!isCore && (
                                        <div style={{ display: "flex", flexDirection: "column", gap: 8, margin: "8px 0" }}>
                                            {memoryEditor.dateKey !== undefined && (
                                                <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                    <span style={{ width: 56 }}>日期</span>
                                                    <input
                                                        type="date"
                                                        className="ui-input mem-date-input"
                                                        style={{ flex: 1, minWidth: 0 }}
                                                        value={memoryEditor.dateKey}
                                                        max="9999-12-31"
                                                        disabled={savingMemory}
                                                        onChange={event => setMemoryEditor(prev => prev ? { ...prev, dateKey: event.target.value } : prev)}
                                                    />
                                                </label>
                                            )}
                                            <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span style={{ width: 56 }}>重要度</span>
                                                <select
                                                    className="ui-select"
                                                    style={{ flex: 1 }}
                                                    value={memoryEditor.importanceLevel}
                                                    disabled={savingMemory}
                                                    onChange={event => setMemoryEditor(prev => prev ? { ...prev, importanceLevel: Number(event.target.value) } : prev)}
                                                >
                                                    {[1, 2, 3, 4, 5].map(level => <option key={level} value={level}>{level}</option>)}
                                                </select>
                                            </label>
                                            <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span style={{ width: 56 }}>分類</span>
                                                <select
                                                    className="ui-select"
                                                    style={{ flex: 1 }}
                                                    value={memoryEditor.category}
                                                    disabled={savingMemory}
                                                    onChange={event => setMemoryEditor(prev => prev ? { ...prev, category: event.target.value as MemoryCategory | "" } : prev)}
                                                >
                                                    <option value="">未分類</option>
                                                    {MEMORY_CATEGORIES.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
                                                </select>
                                            </label>
                                            <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span style={{ width: 56 }}>房間</span>
                                                <select
                                                    className="ui-select"
                                                    style={{ flex: 1 }}
                                                    value={memoryEditor.room}
                                                    disabled={savingMemory}
                                                    onChange={event => setMemoryEditor(prev => prev ? { ...prev, room: event.target.value as MemoryRoom | "" } : prev)}
                                                >
                                                    <option value="">依分類自動</option>
                                                    {MEMORY_ROOMS.map(room => <option key={room.id} value={room.id}>{room.label}</option>)}
                                                </select>
                                            </label>
                                            <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span style={{ width: 56 }}>便利貼</span>
                                                <select
                                                    className="ui-select"
                                                    style={{ flex: 1 }}
                                                    value={memoryEditor.pinDays}
                                                    disabled={savingMemory}
                                                    onChange={event => setMemoryEditor(prev => prev ? { ...prev, pinDays: Number(event.target.value) } : prev)}
                                                >
                                                    <option value={0}>不貼</option>
                                                    {Array.from(new Set([3, 7, 14, 30, memoryEditor.pinDays].filter(days => days > 0))).sort((a, b) => a - b)
                                                        .map(days => <option key={days} value={days}>記得 {days} 天</option>)}
                                                </select>
                                            </label>
                                            <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span style={{ width: 56 }}>來源</span>
                                                <select
                                                    className="ui-select"
                                                    style={{ flex: 1 }}
                                                    value={memoryEditor.howKnown}
                                                    disabled={savingMemory}
                                                    onChange={event => setMemoryEditor(prev => prev ? { ...prev, howKnown: event.target.value as HowKnown | "" } : prev)}
                                                >
                                                    <option value="">沒標</option>
                                                    {HOW_KNOWN.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
                                                </select>
                                            </label>
                                            <label className="ts-12" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                                <span style={{ width: 56 }}>標籤</span>
                                                <input
                                                    className="ui-input"
                                                    style={{ flex: 1, minWidth: 0 }}
                                                    value={memoryEditor.tagsText}
                                                    placeholder={`最多 ${MEMORY_TAG_LIMIT} 個，用頓號分隔`}
                                                    disabled={savingMemory}
                                                    onChange={event => setMemoryEditor(prev => prev ? { ...prev, tagsText: event.target.value } : prev)}
                                                />
                                            </label>
                                        </div>
                                    )}
                                    <div className={`mem-edit-footer ${overLimit ? "is-over-limit" : ""}`}>
                                        <span>{isCore ? "核心" : "長期"}</span>
                                        <span>{contentLength}/{contentLimit}</span>
                                    </div>
                                    <button
                                        className="ui-btn ui-btn-primary mem-edit-save-btn"
                                        onClick={handleSaveManualMemory}
                                        disabled={savingMemory || !contentLength || overLimit}
                                    >
                                        {savingMemory ? "儲存中..." : "儲存記憶"}
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })()}

                {summarizeRangeOpen ? (
                    <SummarizeRangeSheet
                        status={summaryStatus}
                        onClose={() => setSummarizeRangeOpen(false)}
                        onPick={range => void handleManualSummarize(range)}
                        onPickMessages={openPickSheet}
                    />
                ) : null}
                {pickEntries ? (
                    <SummarizePickSheet
                        entries={pickEntries}
                        busy={summarizing}
                        onClose={() => setPickEntries(null)}
                        onRun={range => void handlePickedSummarize(range)}
                    />
                ) : null}

                {confirmBatchDelete && (
                    <ConfirmDialog
                        title={`刪除 ${selectedIds.size} 條記憶？`}
                        message="刪之前會先備份，之後可以在記憶列表上方或設定裡「復原刪除」。"
                        icon={AlertCircle}
                        variant="danger"
                        confirmLabel="刪除"
                        onConfirm={() => void handleBatchDelete()}
                        onCancel={() => setConfirmBatchDelete(false)}
                    />
                )}

                {/* Confirm delete single entry */}
                {confirmDeleteEntryId && (
                    <ConfirmDialog
                        title="確認刪除？"
                        message="刪除記憶條目後無法恢復。是否繼續？"
                        icon={AlertCircle}
                        variant="danger"
                        confirmLabel="確認刪除"
                        onConfirm={() => {
                            handleDeleteEntry(confirmDeleteEntryId);
                            setConfirmDeleteEntryId(null);
                        }}
                        onCancel={() => setConfirmDeleteEntryId(null)}
                    />
                )}

                {confirmUnboxId && (
                    <ConfirmDialog
                        title="拆開這個事件盒？"
                        message="盒裡的記憶回到原本的房間，一條都不刪。拆之前會先備份，可以在記憶設定的「拆舊事件盒」復原（只保留最近 20 次）。"
                        icon={PackageX}
                        confirmLabel="拆盒"
                        onConfirm={() => {
                            const id = confirmUnboxId;
                            setConfirmUnboxId(null);
                            void handleUnboxOne(id);
                        }}
                        onCancel={() => setConfirmUnboxId(null)}
                    />
                )}

                {/* Confirm clear all long-term entries */}
                {confirmClearAll && (
                    <ConfirmDialog
                        title="確認清除？"
                        message={activeTab === "core" ? "將清除該角色所有核心記憶，此操作無法恢復。" : "將清除該角色所有長期記憶，此操作無法恢復。"}
                        icon={AlertCircle}
                        variant="danger"
                        confirmLabel="確認清除"
                        onConfirm={() => {
                            handleClearEntries(activeTab === "core" ? "core" : "long_term");
                            setConfirmClearAll(false);
                        }}
                        onCancel={() => setConfirmClearAll(false)}
                    />
                )}
            </div>
        );
    }

    // ── Settings View ──
    if (view === "settings") {
        const currentPrompt = editingPrompt ?? config.summarizationPrompt ?? DEFAULT_SUMMARIZATION_PROMPT;
        const currentCorePrompt = editingCorePrompt ?? config.coreMemoryPrompt ?? DEFAULT_CORE_MEMORY_PROMPT;
        const isModified = currentPrompt !== (config.summarizationPrompt ?? DEFAULT_SUMMARIZATION_PROMPT);
        const isDefault = (config.summarizationPrompt ?? DEFAULT_SUMMARIZATION_PROMPT) === DEFAULT_SUMMARIZATION_PROMPT;
        const isCoreModified = currentCorePrompt !== (config.coreMemoryPrompt ?? DEFAULT_CORE_MEMORY_PROMPT);
        const isCoreDefault = (config.coreMemoryPrompt ?? DEFAULT_CORE_MEMORY_PROMPT) === DEFAULT_CORE_MEMORY_PROMPT;

        const temperament = selectedCharId ? loadTemperament(selectedCharId) : {};
        const entryRow = (page: MemorySettingsPage, Icon: LucideIcon, label: string, desc: string, status?: string) => (
            <button key={page} type="button" className="menu-item settings-row settings-row-link" onClick={() => openSettingsPage(page)}>
                <span className="settings-row-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.75} /></span>
                <span className="settings-tools-menu-copy">
                    <span className="menu-label">{label}</span>
                    <span className="menu-desc settings-tools-menu-desc">{desc}</span>
                </span>
                {status ? <span className="settings-row-status">{status}</span> : null}
                <ChevronRight size={16} className="settings-account-chevron" aria-hidden="true" />
            </button>
        );

        return (
            <div ref={settingsRef} className="page-menu memory-settings-menu">
                {settingsPage === "home" ? (
                    <>
                        {selectedCharId ? (
                            <>
                                <div className="menu-group settings-paper">
                                    <h3 className="settings-menu-section-title mem-set-title">{selectedChar?.name ?? "這位角色"}</h3>
                                    {entryRow("run", Zap, "現在整理", "手動整理、消化和沒整理到的", summaryStatus ? (summaryStatus.pending > 0 ? `${summaryStatus.pending} 則沒整理` : "都整理好了") : undefined)}
                                    {entryRow("style", Brain, "記憶個性", "怎麼聯想、多常想起放不下的事", styleManual || rumination.manual ? "你選的" : temperament.inferredAt ? ASSOCIATION_STYLES.find(style => style.id === associationStyle)?.label : "還沒評估")}
                                    {entryRow("old", Archive, "整理舊記憶", "搬家、合併、拆盒、復原、重新評分")}
                                </div>
                            </>
                        ) : null}
                        <div className="menu-group settings-paper">
                            <h3 className="settings-menu-section-title mem-set-title">所有角色</h3>
                            {entryRow("auto", Clock, "自動整理", "哪些自動做、多久一次", (config.autoSummarizeEnabled ?? true) ? `每 ${config.summarizationEventInterval ?? DEFAULT_MEMORY_CONFIG.summarizationEventInterval} 則` : "關")}
                            {entryRow("api", Link2, "記憶用的 API", "整理、向量、重排序", (config.vectorRecallEnabled ?? true) && embeddingSetup.setup && embeddingSetupUsable(embeddingSetup.setup) ? "向量已設好" : "沒用向量")}
                            {entryRow("sources", Filter, "哪些內容會記住", "聊天、日記、劇情這些來源", disabledSourceCount === 0 ? "全部開啟" : `關 ${disabledSourceCount} 項`)}
                            {entryRow("context", Users, "聊天時帶多少", "讀幾則原文、想起幾條記憶", `最多 ${config.longTermRecallLimit} 條`)}
                        </div>
                        <div className="menu-group settings-paper">
                            <h3 className="settings-menu-section-title mem-set-title">進階</h3>
                            {entryRow("advanced", FileText, "提示詞和截斷量", "平常不用動", isDefault && isCoreDefault ? undefined : "提示詞改過")}
                        </div>
                    </>
                ) : null}

                {selectedCharId ? (
                    <>
                        {settingsPage === "run" ? (
                        <div className="menu-group">
                            <div className="menu-item">
                                <MemorySettingsIcon icon={Zap} color={BINDING_ACCENTS.memory} />
                                <div className="menu-label-group">
                                    <span className="menu-label">長期記憶手動總結</span>
                                    <span className="menu-desc">
                                        {summaryStatus
                                            ? (summaryStatus.pending > 0 ? `還有 ${summaryStatus.pending} 則沒整理` : "都整理好了")
                                            : "將新產生的事件整理為長期記憶"}
                                    </span>
                                </div>
                                <div className="menu-right">
                                    <button
                                        className="ui-btn ui-btn-small ui-btn-outline"
                                        onClick={() => setSummarizeRangeOpen(true)}
                                        disabled={summarizing}
                                    >
                                        <Zap size={12} className="mr-1" />
                                        {summarizing ? "處理中..." : "總結"}
                                    </button>
                                </div>
                            </div>
                            <div className="menu-item">
                                <MemorySettingsIcon icon={Brain} color={BINDING_ACCENTS.embedding} />
                                <div className="menu-label-group">
                                    <span className="menu-label">核心記憶手動總結</span>
                                    <span className="menu-desc">
                                        {(() => {
                                            const pendingCore = countPendingForCore(longTermEntries.filter(entry => !isBox(entry)), getLastCoreSummarizedTimestamp(selectedCharId));
                                            return pendingCore > 0 ? `有 ${pendingCore} 條長期記憶還沒提煉` : "將長期記憶整理為核心記憶";
                                        })()}
                                    </span>
                                </div>
                                <div className="menu-right">
                                    <button
                                        className="ui-btn ui-btn-small ui-btn-outline"
                                        onClick={() => void requestRebuildCore()}
                                        disabled={rebuildingCore}
                                    >
                                        <Archive size={12} className="mr-1" />
                                        {rebuildingCore ? "處理中..." : "重建"}
                                    </button>
                                </div>
                            </div>
                            <div className="menu-item memory-digest-row">
                                <MemorySettingsIcon icon={Sparkles} color={BINDING_ACCENTS.memory} />
                                <div className="menu-label-group">
                                    <span className="menu-label">認知消化</span>
                                    <span className="menu-desc">{digestRun ? describeDigestRun(digestRun) : "回頭看最近的事，想通放不下的、確認盼著的，可復原"}</span>
                                </div>
                                <div className="menu-right memory-digest-actions">
                                    {digestRun ? (
                                        <button
                                            className="ui-btn ui-btn-small ui-btn-outline"
                                            onClick={() => setConfirmUndoDigest(true)}
                                            disabled={digesting}
                                        >
                                            <RotateCcw size={12} className="mr-1" />
                                            復原
                                        </button>
                                    ) : null}
                                    <button
                                        className="ui-btn ui-btn-small ui-btn-outline"
                                        onClick={() => void handleManualDigest()}
                                        disabled={digesting}
                                    >
                                        <Sparkles size={12} className="mr-1" />
                                        {digesting ? "處理中..." : "消化"}
                                    </button>
                                </div>
                            </div>
                            {digestReports.length > 0 ? (
                                <button type="button" className="menu-item mem-digest-log-row" onClick={() => setDigestReportsOpen(true)}>
                                    <MemorySettingsIcon icon={FileText} color={BINDING_ACCENTS.memory} />
                                    <div className="menu-label-group">
                                        <span className="menu-label">消化紀錄</span>
                                        <span className="menu-desc">每次消化看了什麼、改了什麼</span>
                                    </div>
                                    <div className="menu-right">
                                        <span className="ts-13 text-secondary">{digestReports.length} 次</span>
                                        <ChevronRight size={16} />
                                    </div>
                                </button>
                            ) : null}
                            <UnprovenRow
                                characterId={selectedCharId}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                            <SkippedRow
                                characterId={selectedCharId}
                                characterName={selectedChar?.name ?? ""}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                        </div>
                        ) : null}

                        {settingsPage === "old" ? (
                        <div className="menu-group">
                            <MemoryImportRow
                                characterId={selectedCharId}
                                characterName={selectedChar?.name ?? ""}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                            />
                            <DuplicateRow onOpen={() => setSettingsPage("repeats")} />
                            <TextMergeRow
                                characterId={selectedCharId}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                            <DeleteRestoreRow
                                characterId={selectedCharId}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                            <RescoreRow
                                characterId={selectedCharId}
                                characterName={selectedChar?.name ?? ""}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                            <UnboxRow
                                characterId={selectedCharId}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                            <ReviseRow
                                characterId={selectedCharId}
                                onNotice={showNotice}
                                onChanged={() => void loadDetailData(selectedCharId)}
                                refreshKey={longTermEntries}
                            />
                        </div>
                        ) : null}

                        {settingsPage === "repeats" ? (
                            <DuplicateList characterId={selectedCharId} onNotice={showNotice} onChanged={() => void loadDetailData(selectedCharId)} />
                        ) : null}

                        {settingsPage === "style" ? (
                            <>
                                <p className="menu-group-desc mx-2 mem-temperament-note">
                                    {temperament.inferredAt
                                        ? <>{`${formatTemperamentDay(temperament.inferredAt)}照人設判斷`}{temperament.reason ? `：${temperament.reason}` : ""}</>
                                        : "還沒評估，第一次整理時會判斷。"}
                                </p>
                                <div className="menu-group mem-style-row-group">
                                    {[
                                        { label: "聯想方式", desc: "想起一件事時，順著什麼想起別的事", manual: styleManual, known: Boolean(temperament.style), value: ASSOCIATION_STYLES.find(style => style.id === associationStyle), open: () => setStylePickerOpen(true) },
                                        { label: "反芻傾向", desc: "沒聊到時，多常想起放不下的事", manual: rumination.manual, known: temperament.rumination !== undefined, value: RUMINATION_LEVELS.find(level => level.label === ruminationLabel(rumination.value)), open: () => setRuminationPickerOpen(true) },
                                    ].map(row => (
                                        <button key={row.label} type="button" className="menu-item mem-style-row" onClick={row.open}>
                                            <MemorySettingsIcon icon={Brain} color={BINDING_ACCENTS.memory} />
                                            <div className="menu-label-group">
                                                <span className="menu-label">{row.label}</span>
                                                <span className="menu-desc">{row.manual || row.known ? row.value?.hint : row.desc}</span>
                                            </div>
                                            <div className="menu-right">
                                                <span className="ts-13 text-secondary">{row.manual ? `${row.value?.label}・你選的` : row.known ? row.value?.label : "還沒評估"}</span>
                                                <ChevronRight size={16} />
                                            </div>
                                        </button>
                                    ))}
                                </div>
                                <p className="menu-group-desc mx-2">你選的優先；選「跟著個性」就照他的判斷。</p>
                            </>
                        ) : null}

                        {stylePickerOpen ? (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setStylePickerOpen(false)}>
                                <div className="modal-sheet mem-style-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setStylePickerOpen(false)}><X size={18} /></button>
                                        <h3 className="modal-title">聯想方式</h3>
                                        <span style={{ width: 28 }} />
                                    </div>
                                    <div className="menu-group" style={{ margin: "8px 16px 20px" }}>
                                        <button
                                            type="button"
                                            className="menu-item mem-style-option"
                                            aria-pressed={!styleManual}
                                            onClick={() => {
                                                if (!selectedCharId) return;
                                                saveAssociationStyle(selectedCharId, null);
                                                setAssociationStyle(loadAssociationStyle(selectedCharId));
                                                setStyleManual(false);
                                                setStylePickerOpen(false);
                                            }}
                                        >
                                            <div className="menu-label-group">
                                                <span className="menu-label">跟著個性</span>
                                                <span className="menu-desc">消化記憶時照人設判斷</span>
                                            </div>
                                            <div className="menu-right">{!styleManual ? <Check size={18} /> : null}</div>
                                        </button>
                                        {ASSOCIATION_STYLES.map(style => (
                                            <button
                                                key={style.id}
                                                type="button"
                                                className="menu-item mem-style-option"
                                                aria-pressed={styleManual && associationStyle === style.id}
                                                onClick={() => {
                                                    if (!selectedCharId) return;
                                                    saveAssociationStyle(selectedCharId, style.id);
                                                    setAssociationStyle(style.id);
                                                    setStyleManual(true);
                                                    setStylePickerOpen(false);
                                                }}
                                            >
                                                <div className="menu-label-group">
                                                    <span className="menu-label">{style.label}</span>
                                                    <span className="menu-desc">{style.hint}</span>
                                                </div>
                                                <div className="menu-right">{styleManual && associationStyle === style.id ? <Check size={18} /> : null}</div>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {ruminationPickerOpen ? (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setRuminationPickerOpen(false)}>
                                <div className="modal-sheet mem-style-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setRuminationPickerOpen(false)}><X size={18} /></button>
                                        <h3 className="modal-title">反芻傾向</h3>
                                        <span style={{ width: 28 }} />
                                    </div>
                                    <div className="menu-group" style={{ margin: "8px 16px 20px" }}>
                                        {[{ value: null, label: "跟著個性", hint: "消化記憶時照人設判斷" }, ...RUMINATION_LEVELS].map(level => {
                                            const active = level.value === null ? !rumination.manual : rumination.manual && ruminationLabel(rumination.value) === level.label;
                                            return (
                                                <button
                                                    key={level.label}
                                                    type="button"
                                                    className="menu-item mem-style-option"
                                                    aria-pressed={active}
                                                    onClick={() => {
                                                        if (!selectedCharId) return;
                                                        saveManualRumination(selectedCharId, level.value);
                                                        const temperament = loadTemperament(selectedCharId);
                                                        setRumination({
                                                            value: temperament.manualRumination ?? temperament.rumination ?? DEFAULT_RUMINATION_TENDENCY,
                                                            manual: temperament.manualRumination !== undefined,
                                                        });
                                                        setRuminationPickerOpen(false);
                                                    }}
                                                >
                                                    <div className="menu-label-group">
                                                        <span className="menu-label">{level.label}</span>
                                                        <span className="menu-desc">{level.hint}</span>
                                                    </div>
                                                    <div className="menu-right">{active ? <Check size={18} /> : null}</div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {digestReportsOpen ? (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setDigestReportsOpen(false)}>
                                <div className="modal-sheet mem-digest-reports" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setDigestReportsOpen(false)}><X size={18} /></button>
                                        <h3 className="modal-title">消化紀錄</h3>
                                        <span style={{ width: 28 }} />
                                    </div>
                                    <div style={{ padding: "4px 16px 24px", maxHeight: "65vh", overflowY: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
                                        {digestReports.map(report => {
                                            const d = new Date(report.at);
                                            return (
                                                <div key={report.runId} className="mem-digest-report-card">
                                                    <div className="ts-12 text-secondary">
                                                        {d.getMonth() + 1}/{d.getDate()} {String(d.getHours()).padStart(2, "0")}:{String(d.getMinutes()).padStart(2, "0")}
                                                        {"　"}看了 {report.reviewed.episodes} 件新的事、{report.reviewed.unresolved} 件放不下、{report.reviewed.hopes} 件盼著
                                                    </div>
                                                    {report.insight ? <div className="ts-13 mem-digest-insight">「{report.insight}」</div> : null}
                                                    {[...report.changes, ...report.cognition.map(text => `記在心上：${text}`)].map((line, i) => (
                                                        <div key={i} className="ts-13">· {line}</div>
                                                    ))}
                                                    {report.changes.length === 0 && report.cognition.length === 0 && !report.insight
                                                        ? <div className="ts-13 text-secondary">這次沒有需要改變的</div>
                                                        : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {confirmUndoDigest && digestRun ? (
                            <ConfirmDialog
                                title="復原上次消化？"
                                message={digestRun.kind === "state"
                                    ? `會刪掉那次新增的 ${digestRun.digestIds.length} 條記憶，改過的 ${digestRun.originals.length} 條記憶和常駐認知退回消化前的樣子。`
                                    : `會刪掉那次的 ${digestRun.digestIds.length} 條心得，原本的 ${digestRun.originals.length} 條記憶恢復成沒消化過。`}
                                icon={RotateCcw}
                                confirmLabel="復原"
                                onConfirm={() => {
                                    setConfirmUndoDigest(false);
                                    void handleUndoDigest();
                                }}
                                onCancel={() => setConfirmUndoDigest(false)}
                            />
                        ) : null}

                        {confirmRebuildCore !== null ? (
                            <ConfirmDialog
                                title="重建核心記憶？"
                                message={`有 ${confirmRebuildCore} 條長期記憶還沒提煉，會寫成新的一版核心記憶，並一起更新常駐認知。要呼叫模型 2 次（各 1 次）。核心記憶保留最近 ${CORE_VERSIONS_TO_KEEP} 版可以回看，常駐認知改了不能復原。`}
                                icon={AlertCircle}
                                confirmLabel="重建"
                                onConfirm={() => {
                                    setConfirmRebuildCore(null);
                                    void handleManualRebuildCore();
                                }}
                                onCancel={() => setConfirmRebuildCore(null)}
                            />
                        ) : null}

                        {summarizeRangeOpen ? (
                            <SummarizeRangeSheet
                                status={summaryStatus}
                                onClose={() => setSummarizeRangeOpen(false)}
                                onPick={range => void handleManualSummarize(range)}
                                onPickMessages={openPickSheet}
                            />
                        ) : null}
                        {pickEntries ? (
                            <SummarizePickSheet
                                entries={pickEntries}
                                busy={summarizing}
                                onClose={() => setPickEntries(null)}
                                onRun={range => void handlePickedSummarize(range)}
                            />
                        ) : null}
                    </>
                ) : null}

                {confirmResetPrompt ? (
                    <ConfirmDialog
                        title="恢復預設提示詞？"
                        message={`你改過的${confirmResetPrompt === "core" ? "核心記憶" : "長期記憶"}總結提示詞會被預設內容取代，無法復原。`}
                        icon={AlertCircle}
                        variant="danger"
                        confirmLabel="恢復預設"
                        onConfirm={() => {
                            if (confirmResetPrompt === "core") handleResetCorePrompt();
                            else handleResetPrompt();
                            setConfirmResetPrompt(null);
                        }}
                        onCancel={() => setConfirmResetPrompt(null)}
                    />
                ) : null}

                {settingsPage === "auto" ? (
                <div className="menu-group">
                    <div className="menu-item">
                        <MemorySettingsIcon icon={Clock} color={BINDING_ACCENTS.memory} />
                        <div className="menu-label-group">
                            <span className="menu-label">長期記憶自動總結</span>
                            <span className="menu-desc">每隔一定條數自動將新事件整理為長期記憶</span>
                        </div>
                        <div className="menu-right">
                            <Toggle checked={config.autoSummarizeEnabled ?? true} onChange={(v) => {
                                const next = { ...config, autoSummarizeEnabled: v };
                                setConfig(next);
                                saveMemoryConfig(next);
                            }} />
                        </div>
                    </div>
                    <SummaryTierRow config={config} onPick={saveSummaryTier} onCustom={saveInterval} />
                    <RememberNowRow />
                    <div className="menu-item">
                        <MemorySettingsIcon icon={Brain} color={BINDING_ACCENTS.embedding} />
                        <div className="menu-label-group">
                            <span className="menu-label">核心記憶自動總結</span>
                            <span className="menu-desc">每隔一定條數長期記憶，自動整理為核心記憶</span>
                        </div>
                        <div className="menu-right">
                            <Toggle checked={config.autoBuildCoreEnabled ?? true} onChange={(v) => {
                                const next = { ...config, autoBuildCoreEnabled: v };
                                setConfig(next);
                                saveMemoryConfig(next);
                            }} />
                        </div>
                    </div>
                    <MemorySettingsSliderItem
                        icon={Brain}
                        color={BINDING_ACCENTS.embedding}
                        label="核心記憶總結間隔"
                        desc="新增幾條長期記憶自動提煉一次"
                        value={config.coreSummarizationInterval ?? 5}
                        min={1}
                        max={20}
                        step={1}
                        onChange={saveCoreInterval}
                    />
                    <div className="menu-item">
                        <MemorySettingsIcon icon={Sparkles} color={BINDING_ACCENTS.memory} />
                        <div className="menu-label-group">
                            <span className="menu-label">認知消化</span>
                            <span className="menu-desc">長期總結後回頭看最近的事，推動放不下和盼著的狀態；可復原</span>
                        </div>
                        <div className="menu-right">
                            <Toggle checked={config.digestEnabled ?? true} onChange={(v) => {
                                const next = { ...config, digestEnabled: v };
                                setConfig(next);
                                saveMemoryConfig(next);
                            }} />
                        </div>
                    </div>
                </div>
                ) : null}

                {settingsPage === "api" ? (
                    <>
                        <MemoryApiPanel onChanged={embeddingSetup.refresh} />
                        <div className="menu-group">
                    <div className="menu-item">
                        <MemorySettingsIcon icon={Search} color={BINDING_ACCENTS.embedding} />
                        <div className="menu-label-group">
                            <span className="menu-label">向量召回</span>
                            <span className="menu-desc">長期記憶超出預算時，用向量依相關性找回</span>
                            {(config.vectorRecallEnabled ?? true) && embeddingSetup.setup && !embeddingSetupUsable(embeddingSetup.setup) ? (
                                <span className="mem-vector-hint">還沒有可用的向量 API，這項目前沒有作用；到上面「向量 API」設定</span>
                            ) : null}
                        </div>
                        <div className="menu-right">
                            <Toggle checked={config.vectorRecallEnabled ?? true} onChange={(v) => {
                                const next = { ...config, vectorRecallEnabled: v };
                                setConfig(next);
                                saveMemoryConfig(next);
                            }} />
                        </div>
                    </div>
                        </div>
                    </>
                ) : null}

                {settingsPage === "sources" ? (
                    <>
                        <p className="menu-group-desc mx-2">關掉後，那邊發生的事他不會記得。</p>
                        <div className="menu-group mem-source-page">
                                <div className="memory-source-list">
                                    {MEMORY_SOURCE_OPTIONS.map(source => {
                                        const allowed = config.shortTermAllowedSources ?? {};
                                        const isChecked = isShortTermSourceAllowed(allowed, source.key);
                                        return (
                                            <div key={source.key} className="memory-source-item" data-off={isChecked ? undefined : ""}>
                                                <span>{source.label}</span>
                                                <Toggle
                                                    label={source.label}
                                                    checked={isChecked}
                                                    onChange={checked => {
                                                        const next = { ...config, shortTermAllowedSources: { ...allowed, [source.key]: checked } };
                                                        setConfig(next);
                                                        saveMemoryConfig(next);
                                                    }}
                                                />
                                            </div>
                                        );
                                    })}
                                </div>
                        </div>
                        <dl className="mem-source-notes menu-group-desc mx-2">
                            {MEMORY_SOURCE_NOTES.map(note => <div key={note.title}><dt>{note.title}</dt><dd>{note.text}</dd></div>)}
                        </dl>
                    </>
                ) : null}

                {settingsPage === "context" ? (
                <div className="menu-group">
                    <ContextRangeRow config={config} onChange={next => { setConfig(next); saveMemoryConfig(next); }} />
                    <MemorySettingsSliderItem
                        icon={Archive}
                        color={BINDING_ACCENTS.memory}
                        label="長期記憶每次最多帶入條數"
                        desc="每次回覆最多參考幾條長期記憶"
                        value={config.longTermRecallLimit}
                        min={1}
                        max={50}
                        step={1}
                        onChange={saveRecallLimit}
                    />
                </div>
                ) : null}

                {settingsPage === "advanced" ? (
                <>
                {/* Summarization Prompt Editor */}
                <details className="menu-group mem-prompt-fold">
                    <summary className="menu-item"><span className="menu-label-group"><span className="menu-label">長期記憶提示詞</span><span className="menu-desc">{isDefault ? "照預設" : "你改過"}</span></span><ChevronRight size={16} /></summary>
                    <div className="menu-item">
                        <MemorySettingsIcon icon={FileText} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">長期記憶總結提示詞</span>
                            <span className="menu-desc">
                                變數：{"{{char}}"} 角色、{"{{earliest}}"} 起始時間、{"{{latest}}"} 結束時間、{"{{events}}"} 記錄集合
                            </span>
                        </div>
                        {!isDefault && (
                            <div className="menu-right">
                                <button onClick={() => setConfirmResetPrompt("summary")} className="menu-label menu-label-danger ts-12 underline">
                                    恢復預設
                                </button>
                            </div>
                        )}
                    </div>
                    <div className="px-4 pb-4 flex flex-col gap-3">
                        <textarea
                            value={currentPrompt}
                            onChange={e => setEditingPrompt(e.target.value)}
                            className="ui-textarea w-full min-h-[200px] ts-14 leading-relaxed resize-y"
                        />
                        {isModified && (
                            <button
                                onClick={handleSavePrompt}
                                className="ui-btn ui-btn-primary w-full"
                            >
                                <Zap size={14} className="mr-1.5" /> 儲存提詞設定
                            </button>
                        )}
                    </div>
                </details>

                <details className="menu-group mem-prompt-fold">
                    <summary className="menu-item"><span className="menu-label-group"><span className="menu-label">核心記憶提示詞</span><span className="menu-desc">{isCoreDefault ? "照預設" : "你改過"}</span></span><ChevronRight size={16} /></summary>
                    <div className="menu-item">
                        <MemorySettingsIcon icon={FileText} color={BINDING_ACCENTS.embedding} />
                        <div className="menu-label-group">
                            <span className="menu-label">核心記憶總結提示詞</span>
                            <span className="menu-desc">
                                變數：{"{{char}}"} 角色、{"{{earliest}}"} 起始時間、{"{{latest}}"} 結束時間、{"{{events}}"} 長期記憶集合
                            </span>
                        </div>
                        {!isCoreDefault && (
                            <div className="menu-right">
                                <button onClick={() => setConfirmResetPrompt("core")} className="menu-label menu-label-danger ts-12 underline">
                                    恢復預設
                                </button>
                            </div>
                        )}
                    </div>
                    <div className="px-4 pb-4 flex flex-col gap-3">
                        <textarea
                            value={currentCorePrompt}
                            onChange={e => setEditingCorePrompt(e.target.value)}
                            className="ui-textarea w-full min-h-[200px] ts-14 leading-relaxed resize-y"
                        />
                        {isCoreModified && (
                            <button
                                onClick={handleSaveCorePrompt}
                                className="ui-btn ui-btn-primary w-full"
                            >
                                <Archive size={14} className="mr-1.5" /> 儲存核心記憶提詞設定
                            </button>
                        )}
                    </div>
                </details>
                <p className="menu-group-desc mx-2">截斷量</p>
                <div className="menu-group">
                    <MemorySettingsSliderItem
                        icon={Users}
                        color={BINDING_ACCENTS.voice}
                        label="短期記憶+最近上下文"
                        desc="聊天歷史、朋友圈、群聊與跨應用近期事件截斷量"
                        value={config.shortTermTokenBudget}
                        min={MEMORY_TOKEN_BUDGET_MIN.shortTermTokenBudget}
                        max={MEMORY_TOKEN_BUDGET_MAX}
                        step={MEMORY_TOKEN_BUDGET_STEP.shortTermTokenBudget}
                        onChange={value => saveBudget("shortTermTokenBudget", value)}
                    />
                    <MemorySettingsSliderItem
                        icon={Archive}
                        color={BINDING_ACCENTS.memory}
                        label="長期記憶"
                        desc="總結記憶注入量"
                        value={config.longTermTokenBudget}
                        min={MEMORY_TOKEN_BUDGET_MIN.longTermTokenBudget}
                        max={MEMORY_TOKEN_BUDGET_MAX}
                        step={MEMORY_TOKEN_BUDGET_STEP.longTermTokenBudget}
                        onChange={value => saveBudget("longTermTokenBudget", value)}
                    />
                    <MemorySettingsSliderItem
                        icon={Brain}
                        color={BINDING_ACCENTS.embedding}
                        label="核心記憶"
                        desc="高優先順序里程碑注入量"
                        value={config.coreMemoryTokenBudget}
                        min={MEMORY_TOKEN_BUDGET_MIN.coreMemoryTokenBudget}
                        max={MEMORY_TOKEN_BUDGET_MAX}
                        step={MEMORY_TOKEN_BUDGET_STEP.coreMemoryTokenBudget}
                        onChange={value => saveBudget("coreMemoryTokenBudget", value)}
                    />
                </div>
                </>
                ) : null}
            </div>
        );
    }

    // ── Character List View ──
    return (
        <div className="mem-picker">
            <EmbeddingSetupHint
                setup={embeddingSetup.setup}
                apiConfigs={embeddingSetup.apiConfigs}
                vectorRecallEnabled={config.vectorRecallEnabled ?? true}
                onChanged={embeddingSetup.refresh}
            />
            <div className="mem-picker-card">
                <p className="mem-picker-cover-title">一起走過的每一刻，都會成為記憶</p>
                <div className="mem-picker-body">
                    <p className="mem-picker-prompt">
                        你想檢視誰的記憶呢？<br />
                        <span className="mem-picker-hint">點一下名字選一位</span>
                    </p>

                    <div className="mem-picker-chips">
                        {pickable.length === 0 && characters.length > 0 ? <p className="mem-picker-hint"><NoOneHere hidden /></p> : null}
                        {pickable.map(({ character }) => (
                            <button type="button"
                                key={character.id}
                                className="ui-chip"
                                {...(pickedCharId === character.id ? { "data-selected": "" } : {})}
                                aria-pressed={pickedCharId === character.id}
                                onClick={() => setPickedCharId(pickedCharId === character.id ? null : character.id)}
                            >
                                <Avatar name={character.name} src={character.avatar || undefined} />
                                <span>{character.name}</span>
                            </button>
                        ))}
                    </div>

                    <div className="mem-picker-action">
                        <button
                            className="ui-chip ui-chip-lg"
                            {...(pickedCharId ? { "data-selected": "" } : {})}
                            disabled={!pickedCharId}
                            onClick={() => {
                                const picked = loadCharacters().find(c => c.id === pickedCharId);
                                if (picked) { handleSelectChar(picked); return; }
                                // 在別處被刪掉了
                                setPickedCharId(null);
                                showNotice("這位角色已經不在了，請重新選一位");
                                void loadCharacterList();
                            }}
                        >
                            檢視TA的記憶
                        </button>
                    </div>

                    <DeletedCharacterMemories onNotice={showNotice} />

                    <div className="mem-picker-footer">
                        <span>OBSERVER · 記憶觀察員</span>
                        <span>{characters.length} 位角色 · {characters.reduce((s, c) => s + c.shortTermCount + c.coreCount + c.longTermCount, 0)} 條記憶</span>
                        <span>{new Date().toLocaleDateString("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" })}</span>
                    </div>
                </div>
            </div>
        </div>
    );
}
