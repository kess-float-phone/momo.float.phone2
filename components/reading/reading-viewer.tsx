"use client";

import { noteStep } from "@/lib/last-stop";
import { firstChar } from "@/lib/first-char";
import { ErrorText } from "@/components/ui/error-text";
import { RegenerateButton } from "@/components/ui/regenerate-button";
import { explainRequestFailure } from "@/lib/usage-log";
import { ReadingMarkMenu } from "@/components/reading/reading-mark-menu";
import { ReadingNotesPanel } from "@/components/reading/reading-notes-panel";
import { ReadingSelector } from "@/components/reading/reading-selector";
import markStyles from "@/components/reading/reading-marks.module.css";
import { ReadingAnnotationMenu, type AnnotationPress } from "@/components/reading/reading-annotation-menu";
import { plainDigits } from "@/lib/number-draft";
import { Fragment, useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from "react";
import { Bookmark, Bot, ChevronDown, ChevronRight, Languages, Menu, Minus, PenLine, Rocket, SendHorizontal, X, ZoomIn } from "lucide-react";
import {
    loadChapters,
    loadProgress,
    saveProgress,
    loadAnnotations,
    saveAnnotations,
    saveAnnotation,
    deleteAnnotation,
    removeAnnotationsForGood,
    loadBookAnnotations,
    loadNoteSkips,
    clearNoteSkips,
    loadMarks,
    saveMark,
    deleteMarks,
    saveChapters,
    loadRawFileBlob,
    updateBook,
    loadReadingInteractionConfig,
    saveReadingInteractionConfig,
    DEFAULT_READING_INTERACTION_CONFIG,
} from "@/lib/reading-storage";
import { steadyTap } from "@/lib/steady-tap";
import { clipText } from "@/lib/clip-text";
import { usePageDraft } from "@/lib/use-page-draft";
import { discussNote, generateAnnotationBatch, generateReadingChat, parseReadingDiscussResponse,
    allowedDiscussActions, type ReadingDiscussAction, type ReadingDiscussContext } from "@/lib/reading-engine";
import { loadChatMessages, pushChatMessage, deleteChatMessage, editChatMessage, loadChatContacts, createOrGetSession, isReadingDiscussMessage, hydrateChatStorage } from "@/lib/chat-storage";
import type { ChatMessage, ChatSession } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { isHiddenIn, orderByCharacter, visibleIdIn } from "@/lib/character-view";
import { useCharacterView } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { hydrateKvDb } from "@/lib/kv-db";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { MessageBubble } from "@/components/chat/message-bubble";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import { Toggle } from "@/components/ui/form";
import { PdfPageRenderer } from "./reading-pdf-viewer";
import { spotNow, useReadingTogether } from "./use-reading-together";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { cutByMarks, mergeHighlight, placeMarks, readFromPlace, type NoteItem } from "@/lib/reading-marks";
import type { PickRange } from "@/lib/reading-pick";
import { pickReadingCompanion } from "@/lib/reading-together";
import { decodeTxtArrayBuffer, parsePdfPageRange, PDF_PAGES_PER_CHAPTER, parseTxtContent, parseEpubFile } from "@/lib/reading-parser";
import type { Book, BookChapter, ChapterFootnote, ReadingAnnotation, ReadingMark, ReadingMarkColor, ReadingProgress } from "@/lib/reading-types";
import type { ReadingAppearance } from "@/lib/reading-appearance";
import { pageFromOldCount, pageOfSpot, readSpot, scrollToSpot, spotInView, spotShown, spotOfPage, type ReadingSpot } from "@/lib/reading-spot";
import { ReadingLayoutControls } from "./reading-layout-controls";
import type { Character } from "@/lib/character-types";
import { askedMessageIds, isCauseDeleted } from "@/lib/generation-runs";
import { splitBilingualText } from "@/lib/bilingual-text";
import { wrapTextToLines } from "@/lib/reading-line-wrap";

/** 書頁上的紙條：角色寫的，或她自己寫的（own） */
type Slip = ReadingAnnotation & { own?: boolean };

type TxtPageItem =
    | { kind: "line"; text: string; chapterIndex: number; paragraphIndex: number; indent?: boolean; segEnd?: boolean; charStart?: number }
    | { kind: "gap"; chapterIndex: number; paragraphIndex: number }
    | { kind: "annotation"; annotation: Slip; chapterIndex: number; paragraphIndex: number };

type ParagraphRef = {
    absoluteIndex: number;
    chapterIndex: number;
    paragraphIndex: number;
    text: string;
    pageNum?: number;
    yRatio?: number;
};

type AnnotationBatchRequest = {
    key: string;
    title: string;
    size: number;
    items: ParagraphRef[];
};

type AnnotationDialogMode = "manual" | "auto";
type AnnotationBatchMode = AnnotationDialogMode | "auto-current";

const DISCUSS_TARGET_CHARS = 1000;
const DISCUSS_MIN_CHARS = 700;
const DISCUSS_MAX_CHARS = 1600;
const DISCUSS_MAX_PARAGRAPHS = 16;
const MAX_MANUAL_PDF_PREFETCH_PAGES = 30;

/** 聊天懸浮球/懸浮條/懸浮窗的位置記憶鍵 */
const CHAT_FLOAT_POS_KEY = "reading-chat-float-pos-v1";
const CHAT_FLOAT_MARGIN = 12;
/** 斷行時代表「這裡有一個註釋小字」 */
const NOTE_MARK = "\uE000";
// 懸浮球／條／窗離螢幕底多遠（樣式會讓開手機底部橫條）
const chatFloatBase = () => {
    const float = document.querySelector(".reading-chat-launch, .reading-chat-float");
    return (float && parseFloat(getComputedStyle(float).bottom)) || CHAT_FLOAT_MARGIN;
};

/** 豎排：批註紙條改成跟著內容高低以後，長批註會多佔一行。以前存的比例照舊排法找到那一行，換算成現在的比例。 */
function spotFromFullSlips(body: HTMLElement, content: HTMLElement, saved: number): number {
    const lines = [...content.querySelectorAll<HTMLElement>(".reading-line")];
    const fromStart = (line: HTMLElement) => content.getBoundingClientRect().right - line.getBoundingClientRect().right;
    content.classList.add("reading-slips-full");
    const wanted = Math.max(0, body.scrollWidth - body.clientWidth) * saved;
    let line: HTMLElement | null = null;
    let rest = 0;
    for (const item of lines) {
        const at = fromStart(item);
        if (at > wanted) break;
        line = item;
        rest = wanted - at;
    }
    content.classList.remove("reading-slips-full");
    const range = Math.max(1, body.scrollWidth - body.clientWidth);
    return line ? Math.max(0, Math.min(1, (fromStart(line) + rest) / range)) : saved;
}

function toCanvasFont(style: CSSStyleDeclaration): string {
    return [
        style.fontStyle,
        style.fontVariant,
        style.fontWeight,
        style.fontSize,
        style.fontFamily,
    ].join(" ");
}

function formatParagraphRangeLabel(start: number, end: number): string {
    return start === end ? `第${start + 1}段` : `第${start + 1}-${end + 1}段`;
}

function getParagraphLength(text: string): number {
    return text.replace(/\s+/g, "").length || text.trim().length;
}

/** 靜默重試：生成失敗時按使用者配置的次數重試，重試間隔逐漸加大，全部失敗後丟擲最後一次錯誤 */
async function withAnnotationRetry<T>(task: () => Promise<T>, retryCount: number): Promise<T> {
    const maxAttempts = Math.max(1, retryCount + 1);
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            return await task();
        } catch (err) {
            lastError = err;
            if (attempt >= maxAttempts) break;
            await new Promise<void>((resolve) => setTimeout(resolve, Math.min(1200, 400 * attempt)));
        }
    }
    throw lastError;
}

function buildPdfChunkTitle(startPage: number, endPage: number): string {
    return `第${startPage}-${endPage}頁`;
}

function buildParagraphRefsFromChapters(chapters: BookChapter[]): ParagraphRef[] {
    const refs: ParagraphRef[] = chapters.flatMap((chapter, currentChapterIndex) =>
        chapter.paragraphs.map((text, paragraphIndex) => ({
            absoluteIndex: 0,
            chapterIndex: currentChapterIndex,
            paragraphIndex,
            text,
            pageNum: chapter.paragraphPages?.[paragraphIndex],
            yRatio: chapter.paragraphYPositions?.[paragraphIndex],
        })),
    );

    for (let i = 0; i < refs.length; i += 1) {
        refs[i].absoluteIndex = i;
    }

    return refs;
}

function trimTrailingGaps(items: TxtPageItem[]): TxtPageItem[] {
    let end = items.length;
    while (end > 0 && items[end - 1]?.kind === "gap") end -= 1;
    return items.slice(0, end);
}

function ReadingLoadingView({
    title,
    subtitle,
    compact = false,
    overlay = false,
}: {
    title: string;
    subtitle: string;
    compact?: boolean;
    overlay?: boolean;
}) {
    return (
        <div
            className={`reading-loading-view${compact ? " reading-loading-view--compact" : ""}${overlay ? " reading-loading-view--overlay" : ""}`}
            data-no-nav="true"
        >
            <div className="reading-loading-mark" aria-hidden="true">
                <span className="reading-loading-page reading-loading-page--back" />
                <span className="reading-loading-page reading-loading-page--middle" />
                <span className="reading-loading-page reading-loading-page--front" />
            </div>
            <div className="reading-loading-copy">
                <span className="reading-loading-title">
                    {title}
                    <span className="reading-loading-dots" aria-hidden="true"><i /><i /><i /></span>
                </span>
                <span className="reading-loading-subtitle">{subtitle}</span>
            </div>
            <div className="reading-loading-lines" aria-hidden="true">
                <span />
                <span />
                <span />
            </div>
        </div>
    );
}

function ReadingAnnotationContent({
    text,
    bilingualEnabled,
    expanded,
    onToggle,
}: {
    text: string;
    bilingualEnabled: boolean;
    expanded: boolean;
    onToggle: () => void;
}) {
    const bilingual = bilingualEnabled ? splitBilingualText(text) : null;
    if (!bilingual) {
        return <div className="reading-annotation-text">{text}</div>;
    }

    return (
        <div className="reading-annotation-text">
            <div>{bilingual.original}</div>
            <button
                type="button"
                className="chat-bilingual-toggle reading-annotation-bilingual-toggle"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onPointerCancel={(e) => e.stopPropagation()}
                onClick={(e) => {
                    e.stopPropagation();
                    onToggle();
                }}
                aria-expanded={expanded}
            >
                {expanded ? "收起中文" : "中文"}
            </button>
            {expanded && <div className="reading-annotation-translation">{bilingual.translated}</div>}
        </div>
    );
}

type Props = {
    book: Book;
    onBack: () => void;
    /** 現在畫面上的排版；正在調的時候是還沒存的那份 */
    appearance: ReadingAppearance;
    fontFamily: string;
    previewing: boolean;
    onPreview: (next: ReadingAppearance | null) => void;
    onSaveLayout: () => void;
};

export function ReadingViewer({ book, onBack, appearance, fontFamily, previewing, onPreview, onSaveLayout }: Props) {
    const isPdf = book.format === "pdf";
    const [readingConfig, setReadingConfig] = useState(() => loadReadingInteractionConfig());
    // 閱讀器保持掛載（返回書架不解除安裝），書架設定頁儲存後通過事件同步最新配置
    useEffect(() => {
        const reload = () => setReadingConfig(loadReadingInteractionConfig());
        window.addEventListener("reading-interaction-config-changed", reload);
        return () => window.removeEventListener("reading-interaction-config-changed", reload);
    }, []);
    const [chapters, setChapters] = useState<BookChapter[]>([]);
    const [chapterIndex, setChapterIndex] = useState(0);
    const [pdfCurrentPage, setPdfCurrentPage] = useState(1);
    const [pdfTotalPages, setPdfTotalPages] = useState(0);
    const [txtPage, setTxtPage] = useState(0);
    const [annotations, setAnnotations] = useState<ReadingAnnotation[]>([]);
    /** 她自己的劃線、批註、書籤（整本書） */
    const [marks, setMarks] = useState<ReadingMark[]>([]);
    const marksRef = useRef(marks);
    marksRef.current = marks;
    const [marksError, setMarksError] = useState("");
    /** 點到的劃線；near 是它在畫面上的範圍 */
    const [markMenu, setMarkMenu] = useState<{ id: string; near: { left: number; top: number; right: number; bottom: number } } | null>(null);
    const [compose, setCompose] = useState<{ range: PickRange; quote: string; id?: string; text: string; error?: string } | null>(null);
    const [noteDelete, setNoteDelete] = useState<{ items: Pick<NoteItem, "id" | "from">[]; what?: string } | null>(null);
    const [bookNotes, setBookNotes] = useState<ReadingAnnotation[] | null>(null);
    const [drawerTab, setDrawerTab] = useState<"chapters" | "notes">("chapters");
    /** 每一章讀到第幾段；角色寫在後面的先遮著 */
    const [readMap, setReadMap] = useState<Record<number, number>>({});
    const [scrollBookmark, setScrollBookmark] = useState<string | null>(null);
    const [generating, setGenerating] = useState(false);
    /** 這本書記著的陪讀角色；存進度只存他。他在閱讀裡隱藏時先換下一位（companionId），取消隱藏就回到他 */
    const [savedCompanionId, setCompanionId] = useState<string | null>(null);
    const [allCompanions, setAllCompanions] = useState<(ReturnType<typeof loadChatContacts>[number] & { char: Character })[]>([]);
    const characterView = useCharacterView();
    const enrichedContacts = useMemo(
        () => orderByCharacter(allCompanions, c => c.characterId).filter(c => !isHiddenIn("reading", c.characterId)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [allCompanions, characterView],
    );
    // 記著的那位已經刪掉：換清單裡第一位
    const savedGone = Boolean(savedCompanionId) && allCompanions.length > 0 && !allCompanions.some(c => c.characterId === savedCompanionId) && !loadCharacters().some(c => c.id === savedCompanionId);
    const companionId = (savedGone ? enrichedContacts[0]?.characterId : savedCompanionId && visibleIdIn("reading", savedCompanionId, allCompanions.map(c => c.char))) || null;
    const companionIdRef = useRef(companionId);
    companionIdRef.current = companionId;
    const [immersive, setImmersive] = useState(true);
    const footerRef = useRef<HTMLElement>(null);
    const [footerLift, setFooterLift] = useState(0);
    useLayoutEffect(() => {
        if (!immersive && footerRef.current) setFooterLift(footerRef.current.offsetHeight - Math.max(0, chatFloatBase() - 24));
    }, [immersive]);
    const [showCharPicker, setShowCharPicker] = useState(false);
    const [charPickerClosing, setCharPickerClosing] = useState(false);
    const closeCharPicker = useCallback(() => {
        if (!showCharPicker || charPickerClosing) return;
        setCharPickerClosing(true);
        setTimeout(() => { setShowCharPicker(false); setCharPickerClosing(false); }, 180);
    }, [showCharPicker, charPickerClosing]);
    const [showChat, setShowChat] = useState(false);
    const [chatExpanded, setChatExpanded] = useState(false);
    const [chatOffset, setChatOffset] = useState<{ x: number; y: number }>(() => {
        try {
            const raw = localStorage.getItem(CHAT_FLOAT_POS_KEY);
            if (!raw) return { x: 0, y: 0 };
            const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
            if (typeof parsed.x === "number" && typeof parsed.y === "number" && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
                return { x: parsed.x, y: parsed.y };
            }
        } catch {
            // ignore storage errors
        }
        return { x: 0, y: 0 };
    });
    const [isDragging, setIsDragging] = useState(false);
    // 回書架再打開這本書，打到一半的字還在；每本書、每個人各一份
    const [chatInput, setChatInput] = usePageDraft<string>(`reading:${book.id}:${companionId ?? ""}`, "");
    const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
    /** 正在等回覆、上次出錯的原因都跟著那個人走，換人之後不會算到別人身上 */
    const [chattingWith, setChattingWith] = useState<string[]>([]);
    const chatting = companionId !== null && chattingWith.includes(companionId);
    /** 這句沒收到回覆的原因；她的話照樣留著，按再試一次不會多存一則 */
    const [chatErrors, setChatErrors] = useState<Record<string, string>>({});
    const chatError = (companionId && chatErrors[companionId]) || "";
    /** 正在問誰、問的是哪幾句：同一瞬間按兩下只算一次；那幾句全刪掉就不等了。重試用原本那一頁的內容（askedRef） */
    const askingRef = useRef(new Map<string, { asked: string[]; controller: AbortController }>());
    const askedRef = useRef(new Map<string, { questionId?: string; context: ReadingDiscussContext }>());
    /** 自動批註失敗過的那幾批：不自己一直重送，等她重開自動批註或手動按 */
    const failedBatchesRef = useRef(new Set<string>());
    /** 讀過、確定沒有文字的 PDF 段落（掃描圖），不重複解析 */
    const emptyPdfChaptersRef = useRef(new Set<number>());
    const [autoAnnotate, setAutoAnnotate] = useState(false);
    const [annotationBatchSize, setAnnotationBatchSize] = useState(isPdf ? 5 : 50);
    const [annotationBatchInput, setAnnotationBatchInput] = useState(String(isPdf ? 5 : 50));
    const [annotationDialogMode, setAnnotationDialogMode] = useState<AnnotationDialogMode | null>(null);
    const [showReadingSettings, setShowReadingSettings] = useState(false);
    const [showBilingualPrompt, setShowBilingualPrompt] = useState(false);
    const previewingRef = useRef(previewing);
    previewingRef.current = previewing;
    const [pdfRenderDraft, setPdfRenderDraft] = useState(() => ({
        pdfZoom: readingConfig.pdfZoom ?? 1,
        pdfPreloadRadius: readingConfig.pdfPreloadRadius ?? 3,
        pdfPreloadEnabled: readingConfig.pdfPreloadEnabled !== false,
    }));
    const [showNavigationDialog, setShowNavigationDialog] = useState(false);
    const [pdfJumpPage, setPdfJumpPage] = useState<number | undefined>(undefined);
    /** PDF 手動預批註對話方塊：自定義起始頁/結束頁，確認後立即預解析並預生成該範圍批註 */
    const [pdfPrefetchDialogOpen, setPdfPrefetchDialogOpen] = useState(false);
    const [pdfPrefetchStartInput, setPdfPrefetchStartInput] = useState("");
    const [pdfPrefetchEndInput, setPdfPrefetchEndInput] = useState("");
    const [chaptersLoaded, setChaptersLoaded] = useState(false);
    const touchStartRef = useRef({ x: 0, y: 0 });
    const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
    const [readingMessageMenu, setReadingMessageMenu] = useState<{ messageId: string; x: number; y: number } | null>(null);
    const [editingDiscussMessage, setEditingDiscussMessage] = useState<ChatMessage | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<{ kind: "annotation" | "message"; id: string } | null>(null);
    const [editingDiscussContent, setEditingDiscussContent] = useState("");
    const [annotationMenu, setAnnotationMenu] = useState<AnnotationPress | null>(null);
    /** 這一次按著已經叫出選單：放開時不翻頁、也不當成點一下 */
    const annotationPressRef = useRef<{ x: number; y: number; opened: boolean } | null>(null);
    const [activeFootnote, setActiveFootnote] = useState<ChapterFootnote | null>(null);
    const [annotationTranslationOverrides, setAnnotationTranslationOverrides] = useState<Record<string, boolean>>({});
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const readingMessagePressStartRef = useRef<{ x: number; y: number } | null>(null);
    const chatDragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
    const chatMovedRef = useRef(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const chatListRef = useRef<HTMLDivElement>(null); // 共讀討論懸浮窗訊息列表（滾動容器）
    const txtMeasureLineRef = useRef<HTMLParagraphElement>(null);
    const txtMeasureGapRef = useRef<HTMLDivElement>(null);
    const txtMeasureAnnotationRef = useRef<HTMLDivElement>(null);
    const generatedBatchesRef = useRef<Set<string>>(new Set());
    /** 同步「生成中」鎖：防止 auto/prefetch 競態導致同一幀內併發發起多個批註生成任務 */
    const annotationInFlightRef = useRef(false);
    /** 正在生成中的批次 key：防止同一批在生成完成前被再次發起 */
    const inFlightBatchesRef = useRef<Set<string>>(new Set());
    const pendingTxtPageFractionRef = useRef<number | null>(null);
    const lastTxtPaginationSignatureRef = useRef("");
    // 滾動閱讀模式：連續滾動（多章視窗無縫銜接）
    const scrollFractionRef = useRef(0);
    // 豎排：上次定位時的內容寬度、離最右邊多遠、這一章有沒有自己滑過
    const verticalSpotRef = useRef({ width: 0, right: 0, touched: false });
    const initialScrollFractionRef = useRef<number | null>(null); // 開啟書時儲存的章節內比例
    const pendingScrollFractionRef = useRef<number | null>(null); // 滑塊跨章待定位比例
    const fullSlipSpotRef = useRef<number | null>(null); // 豎排：批註紙條還是整頁高時存的比例，開書時換算成現在的
    /** 正在讀的那個字。at＝記下來時的頁碼或捲動位置：沒自己翻、沒自己捲就一直用同一個字，來回拉滑桿才不會越跑越遠。
     *  firm＝從存檔或換排版找回來的，內容再變動時照字對，不照比例 */
    const spotRef = useRef<{ spot: ReadingSpot; at: number; mode: "page" | "scroll" | "vertical"; firm: boolean } | null>(null);
    const spotLayoutRef = useRef("");
    /** 舊進度只有第幾頁、共幾頁；自己翻頁或換排版前都照它 */
    const oldPageRef = useRef<{ page: number; total?: number; shown: number; layoutKey: string } | null>(null);
    const txtPageRef = useRef(0);
    /** 最新排好的那份；畫面還是上一份時先不記位置 */
    const latestPagesRef = useRef<TxtPageItem[][]>([]);
    const scrollContentRef = useRef<HTMLDivElement>(null);        // 滾動內容容器（含多章塊）
    const chapterMetricsRef = useRef<Map<number, { top: number; height: number }>>(new Map()); // 各章塊在滾動座標系中的 top/height
    const pendingScrollActionRef = useRef<{ kind: "shift-forward"; oldScrollTop: number; removedHeight: number } | { kind: "shift-backward"; oldScrollTop: number } | null>(null);
    const shiftCooldownRef = useRef(false);                      // 視窗平移後的冷卻期，防止邊界來回抖動
    const scrollPositionedKeyRef = useRef("");                   // 已做過初始定位的「書+模式」標識
    const chapterIndexRef = useRef(0);
    const chaptersLenRef = useRef(0);
    const [txtLayoutVersion, setTxtLayoutVersion] = useState(0);
    const [txtPages, setTxtPages] = useState<TxtPageItem[][]>([]);
    const [scrollFraction, setScrollFraction] = useState(0);
    const [flipAnim, setFlipAnim] = useState<{ direction: 'forward' | 'backward'; items: TxtPageItem[]; id: number } | null>(null);
    const flipIdRef = useRef(0);

    // 陪讀選角清單：storage 可能尚未 hydrate，mount 時讀到空清單不能就此定案。
    // 每次開啟 picker 前重新載入；contacts 為空時 fallback 列出全部角色。
    const refreshCompanionOptions = useCallback(async () => {
        await Promise.allSettled([hydrateKvDb(), hydrateChatStorage()]);
        const chars = loadCharacters();
        const contacts = loadChatContacts();
        let enriched = contacts
            .map(c => ({ ...c, char: chars.find(ch => ch.id === c.characterId) }))
            .filter(c => c.char) as (typeof contacts[number] & { char: Character })[];
        if (enriched.length === 0 && chars.length > 0) {
            enriched = chars.map(char => ({ characterId: char.id, char })) as typeof enriched;
        }
        setAllCompanions(enriched);
    }, []);

    useEffect(() => {
        void refreshCompanionOptions();
    }, [refreshCompanionOptions]);

    // 清單晚到（hydrate 後）時補上預設陪讀角色，避免停在「選擇陪讀角色」
    useEffect(() => {
        if (!savedCompanionId && enrichedContacts.length > 0) {
            setCompanionId(enrichedContacts[0].characterId);
        }
    }, [savedCompanionId, enrichedContacts]);

    useEffect(() => {
        const nextSize = isPdf ? 5 : 50;
        setAnnotationBatchSize(nextSize);
        setAnnotationBatchInput(String(nextSize));
        setAutoAnnotate(false);
        generatedBatchesRef.current.clear();
    }, [book.id, isPdf]);

    useEffect(() => {
        setAnnotationTranslationOverrides({});
    }, [book.id, chapterIndex, readingConfig.collapseBilingualTranslation]);

    // eslint-disable-next-line react-hooks/exhaustive-deps
    const herName = useMemo(() => resolveUserIdentity(companionId ?? undefined, "reading")?.name || "我", [companionId, characterView, marks]);
    const placedMarks = useMemo(() => placeMarks(marks, chapters), [marks, chapters]);
    /** 書頁上的紙條：角色的，加上她自己寫的，照寫的先後 */
    const slips = useMemo<Slip[]>(() => {
        const own = marks.filter((mark) => mark.kind === "text" && mark.content).map((mark): Slip => ({
            id: mark.id, bookId: mark.bookId, chapterIndex: mark.chapterIndex, paragraphIndex: mark.paragraphIndex, characterId: "", characterName: herName, content: mark.content!, createdAt: mark.createdAt, own: true,
        }));
        return own.length === 0 || isPdf ? annotations : [...annotations, ...own].sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
    }, [annotations, herName, isPdf, marks]);
    const companion = companionId ? (enrichedContacts.find(c => c.characterId === companionId)?.char || loadCharacters().find(c => c.id === companionId)) : null;
    const bilingualTranslationEnabled = readingConfig.bilingualTranslationEnabled === true;
    const defaultTranslationExpanded = readingConfig.collapseBilingualTranslation !== true;
    const isVertical = !isPdf && appearance.writingMode === "vertical";
    // 豎排走捲動渲染（分頁的逐行量測是橫排假設），橫向捲動閱讀
    const isScrollMode = !isPdf && (readingConfig.readingMode === "scroll" || isVertical);
    const spotMode = isVertical ? "vertical" : isScrollMode ? "scroll" : "page";
    const layoutKey = [fontFamily, appearance.fontSize, appearance.lineHeight, appearance.paragraphGap ?? "", appearance.pageMargin, appearance.writingMode].join("|");
    // 保持 ref 與最新狀態同步（供長生命週期滾動回撥讀取）
    chapterIndexRef.current = chapterIndex;
    chaptersLenRef.current = chapters.length;
    txtPageRef.current = txtPage;
    // 滾動模式渲染的章節視窗：上一章 + 當前章 + 下一章（無縫銜接用）
    const windowChapters = useMemo(() => {
        if (chapters.length === 0) return [] as BookChapter[];
        // 豎排只渲染當前章，避免上一章出現在右側（閱讀起點側）
        if (isVertical) return chapters[chapterIndex] ? [chapters[chapterIndex]] : [];
        const start = Math.max(0, chapterIndex - 1);
        const end = Math.min(chapters.length - 1, chapterIndex + 1);
        const out: BookChapter[] = [];
        for (let i = start; i <= end; i++) out.push(chapters[i]);
        return out;
    }, [chapters, chapterIndex, isVertical]);
    const noteSpot = useCallback((again = false) => {
        const body = scrollRef.current, content = scrollContentRef.current;
        if (!body || !content || spotMode === "page") return;
        const at = spotMode === "vertical" ? body.scrollLeft : body.scrollTop;
        const held = spotRef.current;
        // 沒捲過，或開書還沒放回上次的位置：照原來記的
        if (!again && (initialScrollFractionRef.current !== null || (held?.mode === spotMode && Math.abs(held.at - at) < 1))) return;
        const spot = spotInView(body, content, spotMode === "vertical");
        if (spot) spotRef.current = { spot, at, mode: spotMode, firm: false };
    }, [spotMode]);
    const restoreSpot = useCallback(() => {
        const body = scrollRef.current, content = scrollContentRef.current, held = spotRef.current;
        if (!body || !content || !held || spotMode === "page") return false;
        if (!scrollToSpot(body, content, spotMode === "vertical", held.spot)) return false;
        initialScrollFractionRef.current = null;
        fullSlipSpotRef.current = null;
        oldPageRef.current = null;
        let fraction = 0;
        if (spotMode === "vertical") {
            const range = body.scrollWidth - body.clientWidth;
            verticalSpotRef.current.width = body.scrollWidth;
            verticalSpotRef.current.right = range - body.scrollLeft;
            fraction = range > 0 ? 1 - body.scrollLeft / range : 0;
        } else {
            const metrics = chapterMetricsRef.current.get(chapterIndexRef.current);
            if (metrics) fraction = (body.scrollTop - metrics.top) / Math.max(1, metrics.height - body.clientHeight);
        }
        scrollFractionRef.current = Math.max(0, Math.min(1, fraction));
        setScrollFraction(scrollFractionRef.current);
        spotRef.current = { spot: held.spot, at: spotMode === "vertical" ? body.scrollLeft : body.scrollTop, mode: spotMode, firm: true };
        return true;
    }, [spotMode]);
    // 滾動模式：將「章節內比例(0-1)」換算為具體滾動位置（窗口布局下按當前章塊定位）
    const scrollToChapterFraction = useCallback((fraction: number, targetChapterIndex: number, restoring = false) => {
        const body = scrollRef.current;
        if (!body) return;
        if (!restoring) fullSlipSpotRef.current = null;
        if (isVertical) {
            // 豎排由右往左讀：最右邊是 0，最左邊是 1
            const range = Math.max(0, body.scrollWidth - body.clientWidth);
            const spot = range > 0 && fullSlipSpotRef.current !== null && scrollContentRef.current
                ? spotFromFullSlips(body, scrollContentRef.current, fullSlipSpotRef.current)
                : Math.max(0, Math.min(1, fraction));
            body.scrollLeft = range * (1 - spot);
            scrollFractionRef.current = range > 0 ? spot : 0;
            verticalSpotRef.current.width = body.scrollWidth;
            verticalSpotRef.current.right = range * spot;
            setScrollFraction(scrollFractionRef.current);
            noteSpot(true);
            return;
        }
        const metrics = chapterMetricsRef.current.get(targetChapterIndex);
        if (!metrics) return;
        const maxScroll = Math.max(0, body.scrollHeight - body.clientHeight);
        const span = Math.max(0, metrics.height - body.clientHeight);
        const target = Math.max(0, Math.min(maxScroll, metrics.top + Math.max(0, Math.min(1, fraction)) * span));
        body.scrollTop = target;
        const actual = span > 0 ? Math.min(1, Math.max(0, (target - metrics.top) / span)) : 0;
        scrollFractionRef.current = actual;
        setScrollFraction(actual);
        noteSpot(true);
    }, [isVertical, noteSpot]);
    // PDF 用捲的翻頁，「目前是哪一段」要跟著頁碼走，不然上一章、下一章和目錄都停在打開時那段
    const pdfChapterIndex = isPdf ? chapters.filter((chapter) => (chapter.pageStart ?? 1) <= pdfCurrentPage).length - 1 : -1;
    const shownChapterIndex = pdfChapterIndex >= 0 ? pdfChapterIndex : chapterIndex;
    const currentChapter = chapters[chapterIndex];
    const txtPagesChapterIndex = txtPages[0]?.find((item) => item.kind !== "gap")?.chapterIndex ?? txtPages[0]?.[0]?.chapterIndex;
    const txtPagesReadyForCurrentChapter = !isPdf && !isScrollMode && txtPages.length > 0 && txtPagesChapterIndex === chapterIndex;
    const showTxtLoading = !isPdf && (
        !chaptersLoaded ||
        (chaptersLoaded && chapters.length > 0 && Boolean(currentChapter) && !isScrollMode && !txtPagesReadyForCurrentChapter)
    );

    // 註釋上標：把段落文字依註釋錨點切開，錨點處插入可點選的上標標籤
    const renderTextWithFootnotes = (
        chapterIdx: number,
        paragraphIndex: number,
        text: string,
        baseOffset: number,
        includeEnd: boolean,
    ) => {
        const placed = placedMarks.get(`${chapterIdx}:${paragraphIndex}`);
        // 有劃線的字切開來上色；沒有的照原本
        const words = (from: number, to: number): React.ReactNode => !placed ? text.slice(from, to) : cutByMarks(baseOffset + from, baseOffset + to, placed).map((cut) => {
            const part = text.slice(cut.from - baseOffset, cut.to - baseOffset);
            return cut.mark ? <span key={`m${cut.from}`} className="reading-hl" data-mark={cut.mark.id} data-color={cut.mark.color}>{part}</span> : part;
        });
        const notes = (chapters[chapterIdx]?.footnotes ?? [])
            .filter((note) => note.paragraphIndex === paragraphIndex)
            .filter((note) => note.offset >= baseOffset && (includeEnd ? note.offset <= baseOffset + text.length : note.offset < baseOffset + text.length))
            .sort((a, b) => a.offset - b.offset);
        if (notes.length === 0) return words(0, text.length);
        const parts: React.ReactNode[] = [];
        let cursor = 0;
        notes.forEach((note, i) => {
            const at = Math.min(text.length, Math.max(cursor, note.offset - baseOffset));
            if (at > cursor) parts.push(<Fragment key={`t${cursor}`}>{words(cursor, at)}</Fragment>);
            parts.push(
                <sup
                    key={`fn-${i}-${note.offset}`}
                    className="reading-footnote-ref"
                    data-no-nav="true"
                    role="button"
                    aria-label={`註釋 ${note.label}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        setActiveFootnote(note);
                    }}
                >
                    {note.label}
                </sup>,
            );
            cursor = at;
        });
        if (cursor < text.length) parts.push(<Fragment key={`t${cursor}`}>{words(cursor, text.length)}</Fragment>);
        return parts;
    };

    const renderTxtPage = (pageIndex: number) => {
        const pageItems = txtPages[pageIndex] || [];
        if (pageItems.length === 0) return null;
        return (
            <div className="reading-page-content">
                {pageItems.map((item, i) => (
                    item.kind === "gap"
                        ? <div key={i} className="reading-line-gap" />
                        : item.kind === "annotation"
                            ? renderAnnotationItem(item.annotation)
                            : <p key={i} data-line={`${item.chapterIndex}:${item.paragraphIndex}:${item.charStart ?? 0}`} className={`reading-line${item.indent ? " reading-line-indent" : ""}${item.segEnd ? " reading-line-seg-end" : ""}`}>{renderTextWithFootnotes(item.chapterIndex, item.paragraphIndex, item.text, item.charStart ?? 0, Boolean(item.segEnd))}</p>
                ))}
            </div>
        );
    };

    // 批註塊（翻頁與滾動模式共用）：長按撥出 複製/刪除 選單
    const renderAnnotationItem = (annotation: Slip) => (
        <div
            key={annotation.id}
            className="reading-annotation reading-annotation-interactive"
            data-no-nav="true"
            data-own={annotation.own ? "" : undefined}
            data-annotation-id={annotation.id}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={(e) => {
                if (e.pointerType === "mouse" && e.button !== 0) return;
                const press = { x: e.clientX, y: e.clientY, opened: false };
                annotationPressRef.current = press;
                if (longPressTimer.current) clearTimeout(longPressTimer.current);
                longPressTimer.current = setTimeout(() => {
                    press.opened = true;
                    setActiveMessageId(null);
                    setAnnotationMenu({ id: annotation.id, x: press.x, y: press.y });
                }, 500);
            }}
            onPointerMove={(e) => {
                const press = annotationPressRef.current;
                if (press && !press.opened && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10 && longPressTimer.current) clearTimeout(longPressTimer.current);
            }}
            onPointerUp={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }}
            onPointerCancel={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }}
            onPointerLeave={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current); }}
            onClick={(e) => {
                e.stopPropagation();
                if (annotationPressRef.current?.opened) { annotationPressRef.current.opened = false; return; }
                setAnnotationMenu(null);
            }}
        >
            <span className="reading-annotation-name">{annotation.characterName}</span>
            <ReadingAnnotationContent
                text={annotation.content}
                bilingualEnabled={bilingualTranslationEnabled && !annotation.own}
                expanded={isAnnotationTranslationExpanded(annotation.id)}
                onToggle={() => handleAnnotationTranslationToggle(annotation.id)}
            />
        </div>
    );

    const renderStaticPage = (items: TxtPageItem[]) => (
        <div className="reading-page-content">
            {items.map((item, i) =>
                item.kind === "gap"
                    ? <div key={i} className="reading-line-gap" />
                    : item.kind === "annotation"
                        ? <div key={i} className="reading-annotation" data-own={item.annotation.own ? "" : undefined}>
                            <span className="reading-annotation-name">{item.annotation.characterName}</span>
                            <span className="reading-annotation-text">{item.annotation.content}</span>
                        </div>
                        : <p key={i} className={`reading-line${item.indent ? " reading-line-indent" : ""}${item.segEnd ? " reading-line-seg-end" : ""}`}>{renderTextWithFootnotes(item.chapterIndex, item.paragraphIndex, item.text, item.charStart ?? 0, Boolean(item.segEnd))}</p>
            )}
        </div>
    );

    const totalParagraphs = useMemo(
        () => chapters.reduce((sum, chapter) => sum + chapter.paragraphs.length, 0),
        [chapters],
    );
    const charPickerBottom = showChat ? (chatExpanded ? 284 : 76) : 64;
    const paragraphRefs = useMemo(() => buildParagraphRefsFromChapters(chapters), [chapters]);
    const pdfRenderAnnotations = useMemo(() => {
        if (!isPdf) return annotations;
        const absoluteIndexMap = new Map(
            paragraphRefs.map((item) => [`${item.chapterIndex}:${item.paragraphIndex}`, item.absoluteIndex] as const),
        );
        return annotations
            .map((annotation) => {
                const absoluteIndex = absoluteIndexMap.get(`${annotation.chapterIndex}:${annotation.paragraphIndex}`);
                if (absoluteIndex === undefined) return null;
                return {
                    ...annotation,
                    paragraphIndex: absoluteIndex,
                };
            })
            .filter((annotation): annotation is ReadingAnnotation => annotation !== null);
    }, [annotations, isPdf, paragraphRefs]);

    const pdfAnnotationChapter: BookChapter | undefined = useMemo(() => {
        if (!isPdf || chapters.length === 0) return undefined;
        return {
            id: `${book.id}_pdf_all`,
            bookId: book.id,
            index: 0,
            title: book.title,
            paragraphs: paragraphRefs.map((item) => item.text),
            paragraphPages: paragraphRefs.map((item) => item.pageNum ?? 1),
            paragraphYPositions: paragraphRefs.map((item) => item.yRatio ?? 0.5),
        };
    }, [book.id, book.title, chapters.length, isPdf, paragraphRefs]);

    const clampBatchSize = useCallback((value: number) => {
        const fallback = isPdf ? 5 : 50;
        if (!Number.isFinite(value)) return fallback;
        const min = 1;
        const max = isPdf ? 30 : 200;
        return Math.min(max, Math.max(min, Math.round(value)));
    }, [isPdf]);

    const isAnnotationTranslationExpanded = useCallback((annotationId: string) => {
        return annotationTranslationOverrides[annotationId] ?? defaultTranslationExpanded;
    }, [annotationTranslationOverrides, defaultTranslationExpanded]);

    const handleAnnotationTranslationToggle = useCallback((annotationId: string) => {
        setAnnotationTranslationOverrides((prev) => {
            const current = prev[annotationId] ?? defaultTranslationExpanded;
            return { ...prev, [annotationId]: !current };
        });
        if (!isPdf) {
            setTxtLayoutVersion((version) => version + 1);
        }
    }, [defaultTranslationExpanded, isPdf]);

    // Find or create chat session for companion
    const getSession = useCallback((): ChatSession | null => {
        if (!companionId) return null;
        // 找不到與角色的一對一會話時自動建立（否則傳送會靜默無響應）
        return createOrGetSession(companionId);
    }, [companionId]);


    // Load book data
    useEffect(() => {
        // 清空上一本書遺留的滾動定位狀態
        initialScrollFractionRef.current = null;
        fullSlipSpotRef.current = null;
        pendingScrollFractionRef.current = null;
        pendingScrollActionRef.current = null;
        shiftCooldownRef.current = false;
        scrollPositionedKeyRef.current = "";
        setChaptersLoaded(false);
        (async () => {
            let chs = await loadChapters(book.id);
            if (!isPdf && chs.length === 0) {
                const rawFile = await loadRawFileBlob(book.id);
                if (rawFile && rawFile.size > 0) {
                    try {
                        const parsed = book.format === "txt"
                            ? parseTxtContent(decodeTxtArrayBuffer(await rawFile.arrayBuffer(), loadReadingInteractionConfig().txtEncoding).text, book.title)
                            : await parseEpubFile(await rawFile.arrayBuffer(), book.title);
                        const rebuiltChapters: BookChapter[] = parsed.chapters.map((chapter, index) => ({
                            id: `${book.id}_ch${index}`,
                            bookId: book.id,
                            index,
                            title: chapter.title,
                            paragraphs: chapter.paragraphs,
                            footnotes: chapter.footnotes,
                        }));
                        if (rebuiltChapters.length > 0) {
                            await saveChapters(book.id, rebuiltChapters);
                            await updateBook({
                                ...book,
                                title: parsed.title || book.title,
                                author: parsed.author,
                                totalChapters: rebuiltChapters.length,
                            });
                            chs = rebuiltChapters;
                        }
                    } catch (err) {
                        console.error("[Reading] Failed to rebuild text chapters from raw file:", err);
                    }
                }
            }
            setChapters(chs);
            const progress = await loadProgress(book.id);
            const spot = isPdf ? null : readSpot(progress?.spot, chs);
            setMarks(await loadMarks(book.id).catch(() => { setMarksError("劃線和書籤讀不出來，關掉書再打開試試"); return []; }));
            // 舊進度沒有記讀到哪：照上次停的地方算
            const lastPage = isPdf ? Math.round((progress?.scrollPosition ?? 0) + 1) : 0;
            const lastChapter = chs[progress?.chapterIndex ?? 0];
            const lastParagraph = spot ? spot.paragraphIndex
                : isPdf ? Math.max(0, lastChapter?.paragraphPages?.findIndex((page) => page >= lastPage) ?? 0)
                    : Math.floor((lastChapter?.paragraphs.length ?? 0) * Math.max(0, Math.min(1, progress?.readingMode === "scroll" ? progress.scrollPosition || 0 : (progress?.scrollPosition ?? 0) / Math.max(1, progress?.progressTotal ?? 1))));
            setReadMap(progress?.read ?? (progress ? readFromPlace(chs, spot?.chapterIndex ?? progress.chapterIndex, lastParagraph) : {}));
            spotRef.current = null;
            oldPageRef.current = null;
            if (progress) {
                const safeChapterIndex = spot ? spot.chapterIndex : chs.length > 0
                    ? Math.max(0, Math.min(chs.length - 1, progress.chapterIndex))
                    : 0;
                if (spot) spotRef.current = { spot, at: progress.scrollPosition || 0, mode: progress.readingMode === "scroll" ? "scroll" : "page", firm: true };
                setChapterIndex(safeChapterIndex);
                setCompanionId(progress.companionCharacterId || null);
                if (isPdf) {
                    // PDF 恢復：scrollPosition 存的是「當前頁 - 1」。
                    // 同時設定 pdfCurrentPage（避免跳轉前儲存邏輯把它覆蓋回第 1 頁）
                    // 與 pdfJumpPage（讓 PdfPageRenderer 渲染完成後滾到該頁）。
                    const restoredPage = Math.max(1, Math.round((progress.scrollPosition ?? 0) + 1));
                    setPdfCurrentPage(restoredPage);
                    setPdfJumpPage(restoredPage);
                } else if (progress.readingMode === "scroll") {
                    // 滾動模式：scrollPosition 存的是章節內滾動比例(0-1)
                    initialScrollFractionRef.current = Math.max(0, Math.min(1, progress.scrollPosition || 0));
                    if (!progress.shortSlips && !spot) fullSlipSpotRef.current = initialScrollFractionRef.current;
                } else {
                    const page = Math.max(0, progress.scrollPosition || 0);
                    const total = progress.progressTotal;
                    setTxtPage(page);
                    if (!spot) {
                        oldPageRef.current = { page, total, shown: page, layoutKey: "" };
                        // 翻頁時存的，現在改成捲動或豎排：照頁數的比例找
                        if (total && total > 1) initialScrollFractionRef.current = Math.min(1, page / (total - 1));
                    }
                }
            }
            // Default companion: first contact
            if (!progress?.companionCharacterId && enrichedContacts.length > 0) {
                setCompanionId(enrichedContacts[0].characterId);
            }
            if (!progress && !isPdf) setTxtPage(0);
            // 進度晚一步才讀到，頁要照它再排一次
            lastTxtPaginationSignatureRef.current = "";
            setTxtLayoutVersion((v) => v + 1);
            setChaptersLoaded(true);
        })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [book.id]);

    useEffect(() => {
        if (chapters.length === 0) return;
        if (chapterIndex >= 0 && chapterIndex < chapters.length) return;
        setChapterIndex(Math.max(0, Math.min(chapters.length - 1, chapterIndex)));
    }, [chapterIndex, chapters.length]);

    useEffect(() => {
        if (!isPdf || pdfTotalPages <= 0 || chapters.length === 0) return;
        const expectedCount = Math.max(1, Math.ceil(pdfTotalPages / PDF_PAGES_PER_CHAPTER));
        const needsSkeletonRefresh =
            chapters.length !== expectedCount ||
            chapters.some((chapter, index) => {
                const startPage = index * PDF_PAGES_PER_CHAPTER + 1;
                const endPage = Math.min(startPage + PDF_PAGES_PER_CHAPTER - 1, pdfTotalPages);
                return chapter.pageStart !== startPage || chapter.pageEnd !== endPage;
            });
        if (!needsSkeletonRefresh) return;

        const nextChapters: BookChapter[] = Array.from({ length: expectedCount }, (_, index) => {
            const startPage = index * PDF_PAGES_PER_CHAPTER + 1;
            const endPage = Math.min(startPage + PDF_PAGES_PER_CHAPTER - 1, pdfTotalPages);
            const existing = chapters.find((chapter) => chapter.index === index);
            return {
                id: existing?.id || `${book.id}_ch${index}`,
                bookId: book.id,
                index,
                title: buildPdfChunkTitle(startPage, endPage),
                paragraphs: existing?.paragraphs || [],
                paragraphPages: existing?.paragraphPages,
                paragraphYPositions: existing?.paragraphYPositions,
                pageStart: startPage,
                pageEnd: endPage,
            };
        });

        void saveChapters(book.id, nextChapters).then(() => {
            setChapters(nextChapters);
            return updateBook({ ...book, totalChapters: nextChapters.length });
        }).catch((err) => {
            console.error("[Reading] PDF chapter skeleton error:", err);
        });
    }, [book.id, chapters, isPdf, pdfTotalPages]);

    // Load annotations for current scope
    useEffect(() => {
        (async () => {
            if (isPdf) {
                const groups = await Promise.all(chapters.map((chapter) => loadAnnotations(book.id, chapter.index)));
                setAnnotations(groups.flat());
                return;
            }
            // 滾動模式：載入視窗內所有章節（上一章+當前章+下一章）的批註，
            // 否則交界處批註缺失，且視窗平移時整組替換導致批註「時有時無」
            const chapterIndexes = isScrollMode
                ? [...new Set(windowChapters.map((c) => c.index))]
                : [chapterIndex];
            const groups = await Promise.all(chapterIndexes.map((idx) => loadAnnotations(book.id, idx)));
            setAnnotations(groups.flat());
        })();
    }, [book.id, isPdf, isScrollMode, windowChapters]);

    // Load reading-discuss chat messages
    const refreshChatMessages = useCallback(() => {
        const session = getSession();
        if (!session) { setChatMessages([]); return; }
        const msgs = loadChatMessages(session.id)
            .filter((message) => isReadingDiscussMessage(message) && !message.isRetracted)
            .slice(-30);
        setChatMessages(msgs);
    }, [getSession]);

    useEffect(() => { refreshChatMessages(); }, [refreshChatMessages, companionId]);

    const [annotationError, setAnnotationError] = useState<string | null>(null);
    /** 沒寫成的那一批：她按「重新生成」就照同一批再要一次 */
    const [annotationRetry, setAnnotationRetry] = useState<{ request: AnnotationBatchRequest; force: boolean; companionId: string; message: string } | null>(null);
    const loadExistingAnnotationsForItems = useCallback(async (items: ParagraphRef[]) => {
        const chapterIndexes = [...new Set(items.map((item) => item.chapterIndex))];
        const itemKeys = new Set(items.map((item) => `${item.chapterIndex}:${item.paragraphIndex}`));
        const groups = await Promise.all(chapterIndexes.map((idx) => loadAnnotations(book.id, idx)));
        return groups
            .flat()
            .filter((annotation) => itemKeys.has(`${annotation.chapterIndex}:${annotation.paragraphIndex}`));
    }, [book.id]);

    const ensurePdfPageRangeParsed = useCallback(async (startPage: number, endPage: number): Promise<BookChapter[]> => {
        if (!isPdf || chapters.length === 0) return chapters;

        const targetStart = Math.max(1, startPage);
        const targetEnd = Math.max(targetStart, endPage);
        const missing = chapters.filter((chapter) => {
            const chapterStart = chapter.pageStart ?? (chapter.index * PDF_PAGES_PER_CHAPTER + 1);
            const chapterEnd = chapter.pageEnd ?? (chapterStart + PDF_PAGES_PER_CHAPTER - 1);
            return chapter.paragraphs.length === 0 && !emptyPdfChaptersRef.current.has(chapter.index) && chapterEnd >= targetStart && chapterStart <= targetEnd;
        });
        if (missing.length === 0) return chapters;

        const rawData = await loadRawFileBlob(book.id);
        if (!rawData || rawData.size === 0) {
            throw new Error("PDF 檔案未找到或為空");
        }

        const parseStart = Math.min(...missing.map((chapter) => chapter.pageStart ?? (chapter.index * PDF_PAGES_PER_CHAPTER + 1)));
        const parseEnd = Math.max(...missing.map((chapter) => chapter.pageEnd ?? ((chapter.index + 1) * PDF_PAGES_PER_CHAPTER)));
        const parsed = await parsePdfPageRange(rawData, {
            startPage: parseStart,
            endPage: parseEnd,
            fileName: book.title,
        });

        const updates: BookChapter[] = parsed.chunks.map((chunk) => {
            const chunkIndex = Math.floor((chunk.startPage - 1) / PDF_PAGES_PER_CHAPTER);
            const existing = chapters[chunkIndex];
            return {
                id: existing?.id || `${book.id}_ch${chunkIndex}`,
                bookId: book.id,
                index: chunkIndex,
                title: chunk.title,
                paragraphs: chunk.paragraphs,
                paragraphPages: chunk.pdfMeta.map((item) => item.pageNum),
                paragraphYPositions: chunk.pdfMeta.map((item) => item.yRatio),
                pageStart: chunk.startPage,
                pageEnd: chunk.endPage,
            };
        });

        for (const update of updates) if (update.paragraphs.length === 0) emptyPdfChaptersRef.current.add(update.index);
        await saveChapters(book.id, updates);
        const merged = chapters.map((chapter) => {
            const replacement = updates.find((item) => item.index === chapter.index);
            return replacement || chapter;
        });
        setChapters(merged);
        return merged;
    }, [book.id, chapters, isPdf]);

    const buildTxtBatchRequest = useCallback((size: number, mode: AnnotationBatchMode): AnnotationBatchRequest | null => {
        let minParagraphIndex: number;
        let maxParagraphIndex: number;

        if (isScrollMode) {
            // 滾動模式沒有分頁：以當前滾動比例估算「正在閱讀」的段落視窗
            const total = currentChapter?.paragraphs.length || 0;
            if (total === 0) return null;
            const center = Math.round(Math.max(0, Math.min(1, scrollFraction)) * (total - 1));
            const half = Math.max(1, Math.ceil(size / 2));
            // 開啟自動批註時從正在讀的這一批開始，不先花一次去寫已經讀過的
            minParagraphIndex = mode === "auto-current" ? center : Math.max(0, center - half);
            maxParagraphIndex = Math.min(total - 1, center + half);
        } else {
            const pageItems = txtPages[txtPage] || [];
            const visibleParagraphIndexes = [...new Set(
                pageItems
                    .filter((item): item is Extract<TxtPageItem, { kind: "line" | "annotation" }> => item.kind === "line" || item.kind === "annotation")
                    .map((item) => item.paragraphIndex),
            )].sort((a, b) => a - b);
            if (visibleParagraphIndexes.length === 0) return null;
            minParagraphIndex = visibleParagraphIndexes[0];
            maxParagraphIndex = visibleParagraphIndexes[visibleParagraphIndexes.length - 1];
        }

        const visibleRefs = paragraphRefs.filter((item) => item.chapterIndex === chapterIndex && item.paragraphIndex >= minParagraphIndex && item.paragraphIndex <= maxParagraphIndex);
        if (visibleRefs.length === 0) return null;

        const startCandidates: number[] = [];
        if (mode === "manual") {
            startCandidates.push(visibleRefs[0].absoluteIndex);
        } else if (mode === "auto-current") {
            startCandidates.push(Math.floor(visibleRefs[0].absoluteIndex / size) * size);
        } else {
            for (let start = Math.floor(visibleRefs[0].absoluteIndex / size) * size; start <= visibleRefs[visibleRefs.length - 1].absoluteIndex; start += size) {
                if (start >= visibleRefs[0].absoluteIndex && start <= visibleRefs[visibleRefs.length - 1].absoluteIndex) {
                    startCandidates.push(start);
                    break;
                }
            }
        }

        const startAbsoluteIndex = startCandidates[0];
        if (startAbsoluteIndex === undefined) return null;
        const items = paragraphRefs.slice(startAbsoluteIndex, startAbsoluteIndex + size).filter((item) => item.text.trim());
        if (items.length === 0) return null;

        return {
            key: `txt:${startAbsoluteIndex}:${size}`,
            title: `第${items[0].absoluteIndex + 1}-${items[items.length - 1].absoluteIndex + 1}段`,
            size,
            items,
        };
    }, [chapterIndex, currentChapter, isScrollMode, paragraphRefs, scrollFraction, txtPage, txtPages]);

    const getPdfBatchWindow = useCallback((size: number, mode: AnnotationBatchMode) => {
        const chapterMaxPage = Math.max(0, ...chapters.map((chapter) => chapter.pageEnd ?? 0));
        const refMaxPage = Math.max(0, ...paragraphRefs.map((item) => item.pageNum || 0));
        const maxPage = pdfTotalPages || chapterMaxPage || refMaxPage;
        if (maxPage <= 0) return null;
        const startPage = mode === "manual" ? pdfCurrentPage : Math.floor((pdfCurrentPage - 1) / size) * size + 1;
        if (mode === "auto" && pdfCurrentPage !== startPage) return null;
        const endPage = Math.min(maxPage, startPage + size - 1);
        return {
            key: `pdf:${startPage}:${size}`,
            title: `第${startPage}-${endPage}頁`,
            size,
            startPage,
            endPage,
        };
    }, [chapters, paragraphRefs, pdfCurrentPage, pdfTotalPages]);

    const buildPdfBatchRequest = useCallback((size: number, mode: AnnotationBatchMode, refs: ParagraphRef[] = paragraphRefs): AnnotationBatchRequest | null => {
        const windowInfo = getPdfBatchWindow(size, mode);
        if (!windowInfo) return null;
        const items = refs.filter((item) => (item.pageNum || 0) >= windowInfo.startPage && (item.pageNum || 0) <= windowInfo.endPage && item.text.trim());
        if (items.length === 0) return null;

        return {
            key: windowInfo.key,
            title: windowInfo.title,
            size: windowInfo.size,
            items,
        };
    }, [getPdfBatchWindow, paragraphRefs]);

    const materializeBatchRequest = useCallback(async (size: number, mode: AnnotationBatchMode): Promise<AnnotationBatchRequest | null> => {
        if (!isPdf) return buildTxtBatchRequest(size, mode);

        const windowInfo = getPdfBatchWindow(size, mode);
        if (!windowInfo) return null;

        const mergedChapters = await ensurePdfPageRangeParsed(windowInfo.startPage, windowInfo.endPage);
        const refs = buildParagraphRefsFromChapters(mergedChapters);
        return buildPdfBatchRequest(size, mode, refs);
    }, [buildPdfBatchRequest, buildTxtBatchRequest, ensurePdfPageRangeParsed, getPdfBatchWindow, isPdf]);

    const executeBatchAnnotation = useCallback(async (request: AnnotationBatchRequest, options?: { force?: boolean }): Promise<boolean> => {
        if (!companionId) return false;
        const batchKey = `${book.id}:${companionId}:${request.key}`;
        if (!options?.force && (generatedBatchesRef.current.has(batchKey) || failedBatchesRef.current.has(batchKey))) return false;
        // 同步鎖：同一時間只允許一個批註生成任務（auto/prefetch 競態時後面的請求直接跳過，
        // 避免閉包裡的 generating 舊值放行併發請求，導致同一批被重複生成）
        if (annotationInFlightRef.current) return false;
        // 同一批已在生成中：跳過（生成完成前 generatedBatchesRef 尚未寫入，需用 in-flight 集合兜底）
        if (!options?.force && inFlightBatchesRef.current.has(batchKey)) return false;
        annotationInFlightRef.current = true;
        inFlightBatchesRef.current.add(batchKey);
        failedBatchesRef.current.delete(batchKey);
        setGenerating(true);
        setAnnotationError(null);

        try {
            // 歷史已有批註僅作為生成參考傳入（generateAnnotationBatch 接收 existingAnnotations），
            // 不用於跳過：重新開啟自動批註/重讀書籍時，使用者期望生成新的批註。
            // 「本次閱讀體驗內不重複」由 generatedBatchesRef（記憶體）保證。
            const existing = await loadExistingAnnotationsForItems(request.items);
            // 她刪過角色批註的段落，自動批註不補回來；她自己按「請他批註」才重寫
            const skip = options?.force ? undefined : await loadNoteSkips(book.id).catch(() => new Set<string>());
            if (skip && request.items.every((item) => skip.has(`${item.chapterIndex}:${item.paragraphIndex}`))) {
                generatedBatchesRef.current.add(batchKey);
                return true;
            }

            const newAnnotations = await withAnnotationRetry(
                () => generateAnnotationBatch(
                    book,
                    request.title,
                    request.items.map((item) => ({
                        chapterIndex: item.chapterIndex,
                        paragraphIndex: item.paragraphIndex,
                        text: item.text,
                    })),
                    existing,
                    companionId,
                    { marks: marksRef.current, skip },
                ),
                readingConfig.annotationRetryCount > 0 ? readingConfig.annotationRetryCount : 0,
            );

            generatedBatchesRef.current.add(batchKey);

            if (newAnnotations.length > 0) {
                // 已經寫好的先給她看；沒存進手機要說，不當成沒寫、也不重送一次
                await saveAnnotations(newAnnotations).catch(() => setAnnotationError("批註寫好了，但沒有存進手機，關掉書就會不見"));
                if (options?.force) await clearNoteSkips(book.id, newAnnotations).catch(() => {});
                setAnnotations((prev) => {
                    const merged = new Map(prev.map((annotation) => [annotation.id, annotation]));
                    for (const annotation of newAnnotations) merged.set(annotation.id, annotation);
                    return [...merged.values()];
                });
            } else {
                setAnnotationError("這幾段沒有寫批註");
                setAnnotationRetry({ request, force: Boolean(options?.force), companionId, message: "這幾段沒有寫批註" });
            }
            return true;
        } catch (err) {
            failedBatchesRef.current.add(batchKey);
            console.error("[Reading] Annotation error:", err);
            const message = `批註失敗：${explainRequestFailure(err)}`;
            setAnnotationError(message);
            setAnnotationRetry({ request, force: Boolean(options?.force), companionId, message });
            return false;
        } finally {
            inFlightBatchesRef.current.delete(batchKey);
            annotationInFlightRef.current = false;
            setGenerating(false);
        }
    }, [book, companionId, loadExistingAnnotationsForItems, readingConfig.annotationRetryCount]);

    /** 照沒成的那次再要一次：自動批註的照舊跳過她刪過的段落，她自己按的才重寫 */
    const retryAnnotationBatch = ({ request, force }: { request: AnnotationBatchRequest; force: boolean }) => {
        const batchKey = `${book.id}:${companionId}:${request.key}`;
        generatedBatchesRef.current.delete(batchKey);
        failedBatchesRef.current.delete(batchKey);
        void executeBatchAnnotation(request, { force });
    };

    const openAnnotationDialog = (mode: AnnotationDialogMode) => {
        const nextSize = annotationBatchSize || (isPdf ? 5 : 50);
        setAnnotationBatchInput(String(nextSize));
        setAnnotationDialogMode(mode);
    };

    const handleAnnotationDialogConfirm = async () => {
        if (!annotationDialogMode) return;
        // 清空了就按確定：照原本的數量，不當成 1
        const size = clampBatchSize(annotationBatchInput.trim() ? Number(annotationBatchInput) : annotationBatchSize);
        setAnnotationBatchSize(size);
        setAnnotationBatchInput(String(size));

        if (annotationDialogMode === "auto") {
            setAnnotationDialogMode(null);
            if (autoAnnotate) {
                setAutoAnnotate(false);
                return;
            }
            setAutoAnnotate(true);
            generatedBatchesRef.current.clear();
            failedBatchesRef.current.clear();
            prefetchedBatchStartRef.current = -1; // 新的閱讀體驗：預生成觸發標記一併重置
            const request = await materializeBatchRequest(size, "auto-current");
            if (request) await executeBatchAnnotation(request);
            return;
        }

        const request = await materializeBatchRequest(size, "manual");
        setAnnotationDialogMode(null);
        if (!request) return;
        generatedBatchesRef.current.delete(`${book.id}:${companionId || ""}:${request.key}`);
        await executeBatchAnnotation(request, { force: true });
    };

    /** 開啟手動預批註對話方塊：預設預生成「當前頁起一個批次」的範圍 */
    const openPdfPrefetchDialog = () => {
        const start = Math.max(1, pdfCurrentPage || 1);
        const batch = Math.max(1, annotationBatchSize || 5);
        const end = Math.min(pdfTotalPages || (start + batch - 1), start + batch - 1);
        setAnnotationError(null);
        setPdfPrefetchStartInput(String(start));
        setPdfPrefetchEndInput(String(end));
        setPdfPrefetchDialogOpen(true);
    };

    /** 手動預批註：按使用者自定義的頁碼範圍，預解析文本層並立即生成批註 */
    const handlePdfManualPrefetch = async () => {
        if (!companionId) {
            setAnnotationError("請先選擇共讀角色");
            return;
        }
        const total = Math.max(1, pdfTotalPages || 1);
        const typedStart = Number(pdfPrefetchStartInput), typedEnd = Number(pdfPrefetchEndInput);
        if (!pdfPrefetchStartInput.trim() || !pdfPrefetchEndInput.trim() || typedStart < 1 || typedEnd < typedStart || typedEnd > total) {
            setAnnotationError(`頁碼要從 1 到 ${total}，結束頁不能比開始頁前面`);
            return;
        }
        const start = Math.max(1, Math.min(total, Math.round(Number(pdfPrefetchStartInput) || 1)));
        const end = Math.max(start, Math.min(total, Math.round(Number(pdfPrefetchEndInput) || start)));
        if (end - start + 1 > MAX_MANUAL_PDF_PREFETCH_PAGES) {
            setAnnotationError(`一次最多預批註 ${MAX_MANUAL_PDF_PREFETCH_PAGES} 頁，請縮小頁碼範圍`);
            return;
        }
        setAnnotationError(null);
        setPdfPrefetchDialogOpen(false);
        try {
            // 預解析指定範圍的文本層（渲染已解耦，不會重建頁面）
            const merged = await ensurePdfPageRangeParsed(start, end);
            const refs = buildParagraphRefsFromChapters(merged);
            const items = refs.filter((item) => (item.pageNum || 0) >= start && (item.pageNum || 0) <= end && item.text.trim());
            if (items.length === 0) {
                setAnnotationError("所選範圍沒有可批註的文字");
                return;
            }
            const request: AnnotationBatchRequest = {
                key: `pdf:${start}:${end}:manual`,
                title: `第${start}-${end}頁`,
                size: end - start + 1,
                items,
            };
            await executeBatchAnnotation(request, { force: true });
        } catch (err) {
            console.error("[Reading] PDF manual prefetch error:", err);
            setAnnotationError(`預批註失敗: ${err instanceof Error ? err.message : String(err)}`);
        }
    };

    const openNavigationDialog = () => {
        setShowNavigationDialog(true);
    };

    const copyToClipboard = useCallback((text: string) => {
        const fallbackCopy = () => {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            try { document.execCommand("copy"); } catch {}
            document.body.removeChild(ta);
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).catch(fallbackCopy);
        } else {
            fallbackCopy();
        }
    }, []);

    const closeReadingMessageMenu = useCallback(() => {
        setReadingMessageMenu(null);
        setActiveMessageId(null);
    }, []);

    const cancelReadingMessageLongPress = useCallback(() => {
        readingMessagePressStartRef.current = null;
        if (longPressTimer.current) {
            clearTimeout(longPressTimer.current);
            longPressTimer.current = undefined;
        }
    }, []);

    const handleReadingMessagePointerDown = useCallback((event: React.PointerEvent<HTMLElement>, msg: ChatMessage) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        readingMessagePressStartRef.current = { x: event.clientX, y: event.clientY };
        if (longPressTimer.current) clearTimeout(longPressTimer.current);
        longPressTimer.current = setTimeout(() => {
            setAnnotationMenu(null);
            setActiveMessageId(msg.id);
            setReadingMessageMenu({ messageId: msg.id, x: event.clientX, y: event.clientY });
            longPressTimer.current = undefined;
        }, 500);
    }, []);

    const handleReadingMessagePointerMove = useCallback((event: React.PointerEvent<HTMLElement>) => {
        const start = readingMessagePressStartRef.current;
        if (!start) return;
        const dx = Math.abs(event.clientX - start.x);
        const dy = Math.abs(event.clientY - start.y);
        if (dx > 10 || dy > 10) cancelReadingMessageLongPress();
    }, [cancelReadingMessageLongPress]);

    const getReadingMessageMenuStyle = useCallback((menu: { x: number; y: number }): React.CSSProperties => {
        const margin = 12;
        const estimatedWidth = 168;
        const estimatedHeight = 42;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const left = Math.min(
            Math.max(menu.x - estimatedWidth / 2, margin),
            Math.max(margin, viewportWidth - estimatedWidth - margin),
        );
        const top = menu.y > viewportHeight - estimatedHeight - 24
            ? Math.max(margin, menu.y - estimatedHeight - 12)
            : Math.min(menu.y + 12, viewportHeight - estimatedHeight - margin);

        return {
            left,
            top,
        };
    }, []);

    const handleEditDiscussMessageStart = useCallback((msg: ChatMessage) => {
        setEditingDiscussMessage(msg);
        setEditingDiscussContent(msg.content);
        closeReadingMessageMenu();
    }, [closeReadingMessageMenu]);

    const handleSaveDiscussMessageEdit = useCallback(() => {
        if (!editingDiscussMessage) return;
        const nextContent = editingDiscussContent.trim();
        if (!nextContent) return;
        editChatMessage(editingDiscussMessage.id, nextContent);
        setChatMessages((prev) => prev.map((msg) => msg.id === editingDiscussMessage.id ? { ...msg, content: nextContent } : msg));
        setEditingDiscussMessage(null);
        setEditingDiscussContent("");
    }, [editingDiscussContent, editingDiscussMessage]);

    useEffect(() => {
        if (!showChat || !chatExpanded) {
            setReadingMessageMenu(null);
            setActiveMessageId(null);
        }
    }, [showChat, chatExpanded]);

    // 共讀討論懸浮窗展開時自動滾動到最新訊息。
    // 僅在「開啟」時滾動一次、無持續吸附——使用者隨後自由滑動即可打斷，不會被拉回。
    useEffect(() => {
        if (!showChat || !chatExpanded) return;
        if (readingConfig.chatAutoScrollOnOpen === false) return;
        const el = chatListRef.current;
        if (!el) return;
        let raf1 = 0;
        let raf2 = 0;
        // 等展開動畫與內容渲染穩定後再滾到底
        raf1 = window.requestAnimationFrame(() => {
            raf2 = window.requestAnimationFrame(() => {
                el.scrollTop = el.scrollHeight;
            });
        });
        return () => {
            window.cancelAnimationFrame(raf1);
            window.cancelAnimationFrame(raf2);
        };
    }, [showChat, chatExpanded, readingConfig.chatAutoScrollOnOpen]);

    // 自己送出時捲到最新；回覆到了，只有還停在底部才跟著捲，往上翻舊訊息時不拉回
    const chatFollowRef = useRef(false);
    useEffect(() => {
        const el = chatListRef.current;
        if (!el || !chatFollowRef.current) return;
        el.scrollTop = el.scrollHeight;
        if (!chatting) chatFollowRef.current = false;
    }, [chatMessages, chatting]);

    const handleDeleteReadingAnnotation = useCallback(async (annotationId: string) => {
        await removeAnnotationsForGood(book.id, [annotationId]);
        setAnnotations((prev) => prev.filter((annotation) => annotation.id !== annotationId));
        setBookNotes((prev) => prev && prev.filter((annotation) => annotation.id !== annotationId));
        setAnnotationMenu(null);
    }, [book.id]);

    // 批註選單的「刪除」先問過才刪
    const requestDeleteAnnotation = useCallback((annotationId: string) => {
        setAnnotationMenu(null);
        const own = marksRef.current.find((mark) => mark.id === annotationId);
        if (own) setNoteDelete({ items: [{ id: own.id, from: "mine" }] });
        else setDeleteTarget({ kind: "annotation", id: annotationId });
    }, []);

    // ── 她自己的劃線、批註、書籤 ──
    const paragraphOf = useCallback((chapter: number, paragraph: number) => chapters[chapter]?.paragraphs[paragraph] ?? "", [chapters]);
    const newMark = (over: Partial<ReadingMark> & Pick<ReadingMark, "kind" | "chapterIndex" | "paragraphIndex" | "start" | "end" | "quote">): ReadingMark =>
        ({ id: `rm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, bookId: book.id, createdAt: new Date().toISOString(), ...over });
    /** 存好才顯示；沒存成說一聲，畫面維持原樣 */
    const putMark = async (mark: ReadingMark, replaced: string[] = []): Promise<boolean> => {
        try {
            if (!await saveMark(mark, replaced)) {
                setMarksError("這本書已經從書架刪掉了，沒有存");
                return false;
            }
        } catch {
            setMarksError("沒有存進手機，再試一次");
            return false;
        }
        setMarksError("");
        setMarks((prev) => [...prev.filter((item) => item.id !== mark.id && !replaced.includes(item.id)), mark].sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
        return true;
    };
    const highlight = (range: PickRange, color: ReadingMarkColor) => {
        const text = paragraphOf(range.chapterIndex, range.paragraphIndex);
        const merged = mergeHighlight(newMark({ kind: "text", ...range, quote: text.slice(range.start, range.end), color }), placedMarks.get(`${range.chapterIndex}:${range.paragraphIndex}`) ?? [], text);
        void putMark(merged.mark, merged.replaced);
    };
    const composeSavingRef = useRef(false);
    const saveCompose = async () => {
        if (!compose || composeSavingRef.current) return;
        const content = compose.text.trim(), old = compose.id ? marksRef.current.find((mark) => mark.id === compose.id) : undefined;
        if (!content && !old?.color) { setCompose({ ...compose, error: "寫點什麼再儲存，或按取消。" }); return; }
        const mark = old ? { ...old, content: content || undefined, updatedAt: new Date().toISOString() } : newMark({ kind: "text", ...compose.range, quote: compose.quote, content });
        composeSavingRef.current = true;
        const saved = await putMark(mark);
        composeSavingRef.current = false;
        // 存的時候她可能又打了字：後來的字留在框裡，再存就是改同一則；已經換去寫別則的不動
        setCompose((now) => {
            if (now && now.range !== compose.range) return now;
            if (!saved) return { ...(now ?? compose), error: "沒有存進手機，字還在，再按一次儲存。" };
            return !now || now.text === compose.text ? null : { ...now, id: mark.id };
        });
    };
    const editMark = (mark: ReadingMark) => {
        setMarkMenu(null);
        setAnnotationMenu(null);
        setCompose({ range: { chapterIndex: mark.chapterIndex, paragraphIndex: mark.paragraphIndex, start: mark.start, end: mark.end }, quote: mark.quote, id: mark.id, text: mark.content ?? "" });
    };
    const confirmNoteDelete = async () => {
        if (!noteDelete) return;
        const his = noteDelete.items.filter((item) => item.from === "his").map((item) => item.id);
        const mine = noteDelete.items.filter((item) => item.from !== "his").map((item) => item.id);
        setNoteDelete(null);
        // 兩邊存在不同地方，各刪各的；只刪成一邊要說清楚是哪一邊
        let hisLeft = false, mineLeft = false;
        if (his.length) {
            try {
                await removeAnnotationsForGood(book.id, his);
                const gone = new Set(his);
                setAnnotations((prev) => prev.filter((item) => !gone.has(item.id)));
                setBookNotes((prev) => prev && prev.filter((item) => !gone.has(item.id)));
            } catch { hisLeft = true; }
        }
        if (mine.length) {
            try {
                await deleteMarks(mine);
                const gone = new Set(mine);
                setMarks((prev) => prev.filter((item) => !gone.has(item.id)));
            } catch { mineLeft = true; }
        }
        setMarksError(!hisLeft && !mineLeft ? ""
            : hisLeft && mine.length && !mineLeft ? `自己的 ${mine.length} 則刪掉了，角色寫的 ${his.length} 則沒有刪掉，再試一次`
            : mineLeft && his.length && !hisLeft ? `角色寫的 ${his.length} 則刪掉了，自己的 ${mine.length} 則沒有刪掉，再試一次`
            : "沒有刪掉，再試一次");
    };

    const handleConfirmDelete = () => {
        if (!deleteTarget) return;
        setDeleteTarget(null);
        if (deleteTarget.kind === "annotation") {
            void handleDeleteReadingAnnotation(deleteTarget.id);
            return;
        }
        deleteChatMessage(deleteTarget.id);
        setChatMessages((prev) => prev.filter((msg) => msg.id !== deleteTarget.id));
        // 他正要回的那句刪掉了：還沒寫完就取消，寫好的留著
        const asking = companionId ? askingRef.current.get(companionId) : undefined, session = asking && getSession();
        if (session && isCauseDeleted(asking.asked, loadChatMessages(session.id))) asking.controller.abort();
    };

    const handlePdfJumpComplete = useCallback(() => {
        setPdfJumpPage(undefined);
    }, []);

    const handleNavChapterClick = (index: number) => {
        if (isPdf) {
            const chapter = chapters[index];
            const firstPage = chapter?.pageStart ?? chapter?.paragraphPages?.[0] ?? 1;
            setChapterIndex(index);
            setPdfJumpPage(firstPage);
        } else if (isScrollMode && index === chapterIndex) {
            // 已經在這一章：沒有換章可以等，直接捲回章首
            scrollToChapterFraction(0, index);
        } else {
            goToChapter(index);
        }
        setShowNavigationDialog(false);
    };

    const handleNavPageSlider = (value: number) => {
        if (isPdf) {
            setPdfJumpPage(value);
        } else {
            if (chapters.length === 0) return;

            const maxSliderValue = chapters.length + 1;
            const boundedValue = Math.max(1, Math.min(maxSliderValue, value));
            const rawPosition = boundedValue - 1;
            const targetChapterIndex = Math.min(chapters.length - 1, Math.floor(rawPosition));
            const pageFraction = Math.max(0, Math.min(1, rawPosition - targetChapterIndex));

            if (targetChapterIndex === chapterIndex) {
                if (isScrollMode) {
                    scrollToChapterFraction(pageFraction, chapterIndex);
                } else {
                    pendingTxtPageFractionRef.current = null;
                    setTxtPage(Math.round(pageFraction * Math.max(0, txtTotalPages - 1)));
                }
            } else {
                pendingTxtPageFractionRef.current = pageFraction;
                pendingScrollFractionRef.current = pageFraction;
                spotRef.current = null;
                oldPageRef.current = null;
                setChapterIndex(targetChapterIndex);
                setTxtPage(0);
            }
        }
    };

    const handleReadingSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (target.closest("button, input, select, textarea, a, [data-no-nav='true']")) return;
        if (activeMessageId || annotationMenu || markMenu) {
            setActiveMessageId(null);
            setAnnotationMenu(null);
            setMarkMenu(null);
            return;
        }
        const marked = target.closest<HTMLElement>("[data-mark]");
        if (marked?.dataset.mark) {
            const rects = [...marked.getClientRects()], hit = rects.find((rect) => e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) ?? rects[0];
            setMarkMenu({ id: marked.dataset.mark, near: { left: hit.left, top: hit.top, right: hit.right, bottom: hit.bottom } });
            return;
        }

        if (!isPdf && !isScrollMode && currentChapter) {
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const x = e.clientX - rect.left;
            const w = rect.width;
            if (x < w * 0.3) { navigateWithFlip('backward'); return; }
            if (x > w * 0.7) { navigateWithFlip('forward'); return; }
        }

        setImmersive(prev => !prev);
    };

    useEffect(() => {
        // 自動批註：跟隨閱讀位置推進，為當前批生成批註。
        // 與開啟時的 bootstrap 併發時由 executeBatchAnnotation 的同步鎖去重；
        // 若 bootstrap 未拿到批次（書剛開啟資料未就緒），本 effect 會隨閱讀位置變化持續兜底觸發。
        if (!autoAnnotate || generating || !companionId) return;
        void (async () => {
            const request = await materializeBatchRequest(annotationBatchSize, "auto");
            if (!request) return;
            await executeBatchAnnotation(request);
        })();
    }, [annotationBatchSize, autoAnnotate, companionId, executeBatchAnnotation, generating, materializeBatchRequest]);

    // 批註預生成：當前批註批讀到使用者設定的閾值時，提前生成下一批，
    // 把生成時間差放在使用者讀上一批批註的時間裡，避免使用者讀到下一批時批註還沒生成完。不會重複批註（批次按 key 去重）。
    // TXT 按「段落」分批次（autoAnnotatePrefetch 控制）；PDF 按「頁數」分批次（autoAnnotatePrefetchPdf 控制），
    // 兩者各自獨立開關，批次大小統一跟隨自動批註的 annotationBatchSize。
    const prefetchedBatchStartRef = useRef(-1);
    useEffect(() => {
        if (!autoAnnotate) { prefetchedBatchStartRef.current = -1; return; }
        if (!companionId || generating) return;
        const size = Math.max(1, annotationBatchSize || (isPdf ? 5 : 50));
        const threshold = Math.max(0, Math.min(1, readingConfig.annotationPrefetchThreshold ?? 2 / 3));

        if (isPdf) {
            // PDF 預批註開關：關閉時不預生成
            if (!readingConfig.autoAnnotatePrefetchPdf) { prefetchedBatchStartRef.current = -1; return; }
            // PDF：按頁分批次。當前頁所在批次讀到閾值時，預解析並預生成下一批批註。
            if (pdfTotalPages <= 0) return;
            const batchStartPage = Math.floor((pdfCurrentPage - 1) / size) * size + 1;
            const offsetInBatch = pdfCurrentPage - batchStartPage; // 0-based
            if ((offsetInBatch + 1) / size < threshold) return; // 本批還沒讀到閾值
            if (prefetchedBatchStartRef.current === batchStartPage) return;
            prefetchedBatchStartRef.current = batchStartPage;

            const nextStartPage = batchStartPage + size;
            if (nextStartPage > pdfTotalPages) return;
            const nextEndPage = Math.min(nextStartPage + size - 1, pdfTotalPages);
            void (async () => {
                try {
                    // 預解析下一批文本層（解析後 setChapters，但渲染已與文本層解耦，不會重建頁面）
                    const merged = await ensurePdfPageRangeParsed(nextStartPage, nextEndPage);
                    const refs = buildParagraphRefsFromChapters(merged);
                    const items = refs.filter((item) => (item.pageNum || 0) >= nextStartPage && (item.pageNum || 0) <= nextEndPage && item.text.trim());
                    if (items.length === 0) { prefetchedBatchStartRef.current = -1; return; }
                    const request: AnnotationBatchRequest = {
                        key: `pdf:${nextStartPage}:${size}`,
                        title: `第${nextStartPage}-${nextEndPage}頁`,
                        size,
                        items,
                    };
                    // 若被跳過，重置標記讓下一輪滾動再試，避免預生成丟失
                    void executeBatchAnnotation(request).then((started) => {
                        if (!started) prefetchedBatchStartRef.current = -1;
                    });
                } catch (err) {
                    console.error("[Reading] PDF prefetch error:", err);
                    prefetchedBatchStartRef.current = -1;
                }
            })();
            return;
        }

        // TXT 預批註開關：關閉時不預生成
        if (!readingConfig.autoAnnotatePrefetch) { prefetchedBatchStartRef.current = -1; return; }

        // TXT：當前閱讀位置 → 全書記絕對段落索引
        if (paragraphRefs.length === 0) return;
        let currentAbs = -1;
        if (isScrollMode) {
            const chapterRefs = paragraphRefs.filter((item) => item.chapterIndex === chapterIndex && item.text.trim());
            if (chapterRefs.length > 0) {
                const center = Math.round(Math.max(0, Math.min(1, scrollFraction)) * (chapterRefs.length - 1));
                currentAbs = chapterRefs[center].absoluteIndex;
            }
        } else {
            const pageItems = txtPages[txtPage] || [];
            const firstLine = pageItems.find((item): item is Extract<TxtPageItem, { kind: "line" }> => item.kind === "line");
            if (firstLine) {
                const ref = paragraphRefs.find((r) => r.chapterIndex === firstLine.chapterIndex && r.paragraphIndex === firstLine.paragraphIndex);
                if (ref) currentAbs = ref.absoluteIndex;
            }
        }
        if (currentAbs < 0) return;

        const batchStart = Math.floor(currentAbs / size) * size;
        if ((currentAbs - batchStart + 1) / size < threshold) return; // 本批還沒讀到使用者設定的閾值
        if (prefetchedBatchStartRef.current === batchStart) return;       // 本批已觸發過預生成
        prefetchedBatchStartRef.current = batchStart;

        const nextStart = batchStart + size;
        if (nextStart >= paragraphRefs.length) return;
        const items = paragraphRefs.slice(nextStart, nextStart + size).filter((item) => item.text.trim());
        if (items.length === 0) return;

        const request: AnnotationBatchRequest = {
            key: `txt:${nextStart}:${size}`,
            title: `第${items[0].absoluteIndex + 1}-${items[items.length - 1].absoluteIndex + 1}段`,
            size,
            items,
        };
        // 若被跳過（自動批註正在生成/該批已生成），重置標記讓下一輪滾動再試，避免預生成丟失
        void executeBatchAnnotation(request).then((started) => {
            if (!started) prefetchedBatchStartRef.current = -1;
        });
    }, [annotationBatchSize, autoAnnotate, chapterIndex, companionId, ensurePdfPageRangeParsed, executeBatchAnnotation, generating, isPdf, isScrollMode, paragraphRefs, pdfCurrentPage, pdfTotalPages, readingConfig.autoAnnotatePrefetch, readingConfig.autoAnnotatePrefetchPdf, readingConfig.annotationPrefetchThreshold, scrollFraction, txtPage, txtPages]);

    useEffect(() => {
        // 自動批註開啟時，隨滾動把當前 5 頁的文本層預先解析好，讓批註生成請求不用臨時等待解析。
        // 手動寫批註 / 共讀討論內部會自行 ensurePdfPageRangeParsed，關閉自動批註時純閱讀不預解析。
        // 渲染已與文本層解耦：此處 setChapters 只會觸發批註釘區域性更新，不會重建頁面，無閃爍。
        if (!isPdf || !autoAnnotate || pdfCurrentPage <= 0 || chapters.length === 0) return;
        const chunkStart = Math.floor((pdfCurrentPage - 1) / PDF_PAGES_PER_CHAPTER) * PDF_PAGES_PER_CHAPTER + 1;
        const chunkEnd = Math.min(chunkStart + PDF_PAGES_PER_CHAPTER - 1, pdfTotalPages || chunkStart + PDF_PAGES_PER_CHAPTER - 1);
        void ensurePdfPageRangeParsed(chunkStart, chunkEnd).catch((err) => {
            console.error("[Reading] PDF lazy parse error:", err);
        });
    }, [autoAnnotate, chapters.length, ensurePdfPageRangeParsed, isPdf, pdfCurrentPage, pdfTotalPages]);

    // Chapter navigation
    const goToChapter = (idx: number, startFromEnd = false) => {
        if (idx < 0 || idx >= chapters.length) return;
        pendingTxtPageFractionRef.current = startFromEnd ? 1 : null;
        // 滾動模式：顯式跳章後定位到新章節的起點（0）或終點（1），而非視窗頂部（可能是上一章）
        // 實際滾動位置由渲染後的 useLayoutEffect 依據章節塊度量換算
        pendingScrollFractionRef.current = startFromEnd ? 1 : 0;
        spotRef.current = null;
        oldPageRef.current = null;
        setChapterIndex(idx);
        setTxtPage(0);
    };

    const buildDiscussContext = useCallback((sourceChapters: BookChapter[] = chapters): ReadingDiscussContext | null => {
        const sourceParagraphRefs = buildParagraphRefsFromChapters(sourceChapters);
        if (sourceParagraphRefs.length === 0) return null;

        let focusChapterIndex = chapterIndex;
        let focusParagraphIndexes: number[] = [];

        if (isPdf) {
            let focusRefs = sourceParagraphRefs.filter((item) => item.text.trim() && (item.pageNum || 0) === pdfCurrentPage);
            if (focusRefs.length === 0) {
                let nearestDistance = Number.POSITIVE_INFINITY;
                for (const item of sourceParagraphRefs) {
                    if (!item.text.trim() || !item.pageNum) continue;
                    nearestDistance = Math.min(nearestDistance, Math.abs(item.pageNum - pdfCurrentPage));
                }
                if (Number.isFinite(nearestDistance)) {
                    focusRefs = sourceParagraphRefs.filter((item) => item.text.trim() && item.pageNum && Math.abs(item.pageNum - pdfCurrentPage) === nearestDistance);
                }
            }
            if (focusRefs.length === 0) return null;

            const chapterCounts = new Map<number, number>();
            for (const item of focusRefs) {
                chapterCounts.set(item.chapterIndex, (chapterCounts.get(item.chapterIndex) || 0) + 1);
            }
            focusChapterIndex = [...chapterCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? chapterIndex;
            focusParagraphIndexes = [...new Set(
                focusRefs
                    .filter((item) => item.chapterIndex === focusChapterIndex)
                    .map((item) => item.paragraphIndex),
            )].sort((a, b) => a - b);
        } else if (isScrollMode) {
            // 滾動模式沒有分頁：以當前滾動比例估算正在閱讀的段落視窗
            const chapterRefs0 = sourceParagraphRefs.filter((item) => item.chapterIndex === focusChapterIndex && item.text.trim());
            if (chapterRefs0.length === 0) return null;
            const center = Math.round(Math.max(0, Math.min(1, scrollFraction)) * (chapterRefs0.length - 1));
            const half = Math.max(1, Math.ceil(DISCUSS_MAX_PARAGRAPHS / 3));
            focusParagraphIndexes = chapterRefs0
                .slice(Math.max(0, center - half), Math.min(chapterRefs0.length, center + half + 1))
                .map((item) => item.paragraphIndex);
        } else {
            const pageItems = txtPages[txtPage] || [];
            focusParagraphIndexes = [...new Set(
                pageItems
                    .filter((item): item is Extract<TxtPageItem, { kind: "line" | "annotation" }> => item.kind === "line" || item.kind === "annotation")
                    .map((item) => item.paragraphIndex),
            )].sort((a, b) => a - b);
        }

        if (focusParagraphIndexes.length === 0) return null;

        const chapterRefs = sourceParagraphRefs.filter((item) => item.chapterIndex === focusChapterIndex && item.text.trim());
        if (chapterRefs.length === 0) return null;

        const focusStartParagraph = focusParagraphIndexes[0];
        const focusEndParagraph = focusParagraphIndexes[focusParagraphIndexes.length - 1];
        let startPos = chapterRefs.findIndex((item) => item.paragraphIndex === focusStartParagraph);
        let endPos = chapterRefs.findIndex((item) => item.paragraphIndex === focusEndParagraph);
        if (startPos === -1 || endPos === -1) return null;

        let usedChars = chapterRefs.slice(startPos, endPos + 1).reduce((sum, item) => sum + getParagraphLength(item.text), 0);
        while ((usedChars < DISCUSS_TARGET_CHARS || usedChars < DISCUSS_MIN_CHARS) && (startPos > 0 || endPos < chapterRefs.length - 1)) {
            if (endPos - startPos + 1 >= DISCUSS_MAX_PARAGRAPHS) break;

            const prevRef = startPos > 0 ? chapterRefs[startPos - 1] : null;
            const nextRef = endPos < chapterRefs.length - 1 ? chapterRefs[endPos + 1] : null;
            if (!prevRef && !nextRef) break;

            const prevChars = prevRef ? getParagraphLength(prevRef.text) : Number.POSITIVE_INFINITY;
            const nextChars = nextRef ? getParagraphLength(nextRef.text) : Number.POSITIVE_INFINITY;
            const pickPrev = prevRef && (!nextRef || prevChars <= nextChars);
            const candidate = pickPrev ? prevRef : nextRef;
            if (!candidate) break;

            const nextUsedChars = usedChars + getParagraphLength(candidate.text);
            if (usedChars >= DISCUSS_MIN_CHARS && nextUsedChars > DISCUSS_MAX_CHARS) break;

            if (pickPrev) startPos -= 1;
            else endPos += 1;
            usedChars = nextUsedChars;
        }

        const contextRefs = chapterRefs.slice(startPos, endPos + 1);
        if (contextRefs.length === 0) return null;

        const contextStartParagraph = contextRefs[0].paragraphIndex;
        const contextEndParagraph = contextRefs[contextRefs.length - 1].paragraphIndex;
        const paragraphSet = new Set(contextRefs.map((item) => item.paragraphIndex));
        const contextAnnotations = annotations.filter(
            (annotation) => annotation.chapterIndex === focusChapterIndex && paragraphSet.has(annotation.paragraphIndex),
        );
        const chapterTitleText = chapters[focusChapterIndex]?.title || currentChapter?.title || book.title;
        const chapterContent = [
            `當前閱讀中心：${formatParagraphRangeLabel(focusStartParagraph, focusEndParagraph)}`,
            `本次上下文範圍：${formatParagraphRangeLabel(contextStartParagraph, contextEndParagraph)}`,
            "",
            contextRefs.map((item) => `[${item.paragraphIndex + 1}] ${item.text}`).join("\n\n"),
        ].join("\n");

        return {
            chapterTitle: chapterTitleText,
            chapterContent,
            annotations: contextAnnotations,
            marks,
            focusChapterIndex,
            paragraphIndexes: [...paragraphSet],
        };
    }, [annotations, marks, book.title, chapterIndex, chapters, currentChapter?.title, isPdf, isScrollMode, pdfCurrentPage, scrollFraction, txtPage, txtPages]);

    // Chat send — parse AI response like chat-room does
    const handleSend = async () => {
        if (!chatInput.trim() || !companionId || chatting || askingRef.current.has(companionId)) return;
        const text = chatInput.trim();

        const session = getSession();
        if (!session) return;

        // Save user message
        const userMsg = pushChatMessage({
            sessionId: session.id,
            role: "user",
            content: text,
            origin: "reading_discuss",
            mediaData: { readingBookTitle: book.title, readingBookId: book.id },
        });
        setChatInput(""); // 存好了才清，沒存成字還在
        chatFollowRef.current = true;
        setChatMessages(prev => [...prev, userMsg]);
        await requestReply(session);
    };

    const retryReply = () => {
        const session = getSession();
        if (!session || !companionId || chatting) return;
        chatFollowRef.current = true;
        void requestReply(session);
    };

    const requestReply = async (session: ChatSession) => {
        if (!companionId || askingRef.current.has(companionId)) return;
        // 這一輪從頭到尾都是問他；中途換人，結果照樣存給他，只是不顯示在別人的視窗
        const asked = companionId;
        const showing = () => companionIdRef.current === asked;
        const fail = (reason: string) => setChatErrors(prev => ({ ...prev, [asked]: reason }));
        const questionId = loadChatMessages(session.id).filter(isReadingDiscussMessage).at(-1)?.id;
        const controller = new AbortController();
        const askedIds = askedMessageIds(loadChatMessages(session.id).filter(isReadingDiscussMessage));
        /** 等的時候那句被刪掉了（在這裡或私聊刪的）：這次的回覆不要 */
        const unwanted = () => controller.signal.aborted || isCauseDeleted(askedIds, loadChatMessages(session.id));
        askingRef.current.set(asked, { asked: askedIds, controller });
        fail("");
        setChattingWith(prev => [...prev, asked]);
        try {
            const sourceChapters = isPdf
                ? await ensurePdfPageRangeParsed(
                    Math.floor((pdfCurrentPage - 1) / PDF_PAGES_PER_CHAPTER) * PDF_PAGES_PER_CHAPTER + 1,
                    Math.min(
                        Math.floor((pdfCurrentPage - 1) / PDF_PAGES_PER_CHAPTER) * PDF_PAGES_PER_CHAPTER + PDF_PAGES_PER_CHAPTER,
                        pdfTotalPages || Math.floor((pdfCurrentPage - 1) / PDF_PAGES_PER_CHAPTER) * PDF_PAGES_PER_CHAPTER + PDF_PAGES_PER_CHAPTER,
                    ) - 1,
                )
                : chapters;
            const before = askedRef.current.get(asked);
            // 再試一次：問的還是原本那一段，批註和劃線用現在的，這中間刪掉的不送
            const discussContext = before && before.questionId === questionId ? {
                ...before.context,
                marks: marksRef.current,
                annotations: (await loadAnnotations(book.id, before.context.focusChapterIndex ?? chapterIndex)).filter((item) => before.context.paragraphIndexes.includes(item.paragraphIndex)),
            } : buildDiscussContext(sourceChapters);
            if (!discussContext) throw new Error("這一頁的內容還沒載入好");
            askedRef.current.set(asked, { questionId, context: discussContext });
            let onlyUs = true; // 沒說就當作帶了私下的事
            const rawReply = await generateReadingChat(session, book, discussContext, companionId, (told) => { onlyUs = told; }, controller.signal);
            if (unwanted()) return;
            if (!rawReply) throw new Error("找不到這個角色，換一位再問");
            {
                const { reply, actions } = parseReadingDiscussResponse(rawReply);
                // Parse like chat: split into parts, extract inner monologue, state values, media
                if (reply) {
                    const { parts, statusPanel, innerMonologue, stateValues, freshStateValues } = parseAIResponse(reply, []);
                    const newMsgs: ChatMessage[] = [];
                    const saveParts: typeof parts = parts.length > 0 || !(statusPanel || innerMonologue) ? parts : [{ content: "" }];
                    for (let i = 0; i < saveParts.length; i++) {
                        const msg = pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: saveParts[i].content,
                            mediaType: saveParts[i].mediaType,
                            origin: "reading_discuss",
                            mediaData: { ...saveParts[i].mediaData, readingBookTitle: book.title, readingBookId: book.id },
                            statusPanel: i === 0 && statusPanel ? statusPanel : undefined,
                            innerMonologue: i === 0 && innerMonologue ? innerMonologue : undefined,
                            stateValues: i === 0 && stateValues.length > 0 ? stateValues : undefined,
                            freshStateValues: i === 0 ? freshStateValues : undefined,
                        });
                        newMsgs.push(msg);
                    }
                    const list = chatListRef.current;
                    if (showing() && list && list.scrollHeight - list.scrollTop - list.clientHeight > 80) chatFollowRef.current = false;
                    if (showing()) setChatMessages(prev => [...prev, ...newMsgs]);
                }
                const applied = actions.length > 0 ? await applyDiscussActions(actions, discussContext, onlyUs).catch(() => -1) : 0;
                if (applied === -1) setAnnotationError("他改的批註沒有存進手機");
                else if (!reply && applied === 0) throw new Error("這次沒有收到回覆");
            }
        } catch (err) {
            if (unwanted()) return;
            console.error("[Reading] Chat error:", err);
            fail(err instanceof Error && err.message ? err.message : "這次沒有收到回覆");
        } finally {
            askingRef.current.delete(asked);
            setChattingWith(prev => prev.filter(id => id !== asked));
        }
    };

    /** 回傳真的動到幾則 */
    const applyDiscussActions = useCallback(async (requested: ReadingDiscussAction[], context: ReadingDiscussContext, onlyUs: boolean): Promise<number> => {
        if (!currentChapter || !companionId || !companion) return 0;

        // 用討論時實際聚焦的章節；PDF 一頁跨兩章時，畫面上的章節不一定是模型看到的那章。
        const targetChapterIndex = context.focusChapterIndex ?? chapterIndex;
        const actions = allowedDiscussActions(requested, context, companionId);
        let applied = 0;
        // 等回覆的時候她可能刪過、改過批註：照現在存著的改，她刪掉的不寫回去
        const stored = async () => (await loadAnnotations(book.id, targetChapterIndex)).filter((annotation) => annotation.characterId === companionId);

        for (const action of actions) {
            if (action.type === "add_annotation") {
                const annotation = discussNote({
                    id: `ra_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    bookId: book.id,
                    chapterIndex: targetChapterIndex,
                    paragraphIndex: action.paragraphIndex,
                    characterId: companionId,
                    characterName: companion.name,
                    content: action.content,
                    createdAt: new Date().toISOString(),
                }, onlyUs);
                await saveAnnotation(annotation);
                setAnnotations((prev) => [...prev, annotation]);
                applied += 1;
                continue;
            }

            const target = (await stored()).find((annotation) => annotation.id === action.annotationId);
            if (!target) continue;

            if (action.type === "delete_annotation") {
                await deleteAnnotation(action.annotationId);
                setAnnotations((prev) => prev.filter((annotation) => annotation.id !== action.annotationId));
                applied += 1;
                continue;
            }

            const updated = discussNote({
                ...target,
                content: action.content,
            }, onlyUs);
            await saveAnnotation(updated);
            setAnnotations((prev) => prev.map((annotation) => annotation.id === updated.id ? updated : annotation));
            applied += 1;
        }
        return applied;
    }, [book.id, chapterIndex, companion, companionId, currentChapter]);

    const handleOpenChat = () => {
        setShowChat(true);
        setChatExpanded(false);
        closeCharPicker();
    };

    const [chatClosing, setChatClosing] = useState(false);
    const handleCloseChat = () => {
        if (chatClosing) return;
        setChatClosing(true);
        setTimeout(() => {
            setShowChat(false);
            setChatExpanded(false);
            setChatClosing(false);
        }, 200);
    };

    const shouldIgnoreChatAction = () => {
        if (!chatMovedRef.current) return false;
        chatMovedRef.current = false;
        return true;
    };

    // 工具列叫出來時，懸浮球／懸浮條停在工具列上方，不蓋住「自動批註、寫批註」；存的位置不變
    const chatFloatY = !immersive && !(showChat && chatExpanded) ? Math.min(chatOffset.y, -footerLift) : chatOffset.y;

    const handleChatDragStart = (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        // 懸浮球自身就是一個 button，點選與拖拽靠 chatMovedRef 區分，必須允許拖拽；
        // 懸浮條/窗內部的互動元素（按鈕/輸入框/正文滾動區等）不參與拖拽，避免搶佔點選。
        const target = e.target as HTMLElement;
        // 收合的聊天條整條都能拖，包含上面的按鈕：真的拖動了才接手指標，輕點照樣點得到按鈕
        const wholeBar = !!target.closest(".reading-chat-launch, .reading-chat-float-compact");
        if (!wholeBar && target.closest("button, input, textarea, select, a, .reading-chat-float-body, .reading-char-picker")) return;
        setIsDragging(true);
        chatDragRef.current = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            originX: chatOffset.x,
            originY: chatFloatY,
        };
        chatMovedRef.current = false;
        if (!target.closest(".reading-chat-float-compact")) e.currentTarget.setPointerCapture?.(e.pointerId);
    };

    const handleChatDragMove = (e: React.PointerEvent<HTMLElement>) => {
        const drag = chatDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        // 滑鼠在外面放開、沒收到放開的通知：不接著拖
        if (e.pointerType === "mouse" && e.buttons === 0) { chatDragRef.current = null; setIsDragging(false); return; }
        const nextX = drag.originX + (e.clientX - drag.startX);
        const nextY = drag.originY + (e.clientY - drag.startY);
        const dragThreshold = e.pointerType === "touch" ? 12 : 6;
        if (!chatMovedRef.current && (Math.abs(nextX - drag.originX) > dragThreshold || Math.abs(nextY - drag.originY) > dragThreshold)) {
            chatMovedRef.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
        }
        if (chatMovedRef.current) {
            // 拖拽過程中就約束在螢幕內，懸浮元素永不滑出螢幕外
            setChatOffset(clampChatOffset({ x: nextX, y: nextY }));
        }
    };

    // 懸浮元素尺寸（按當前形態估算，用於邊界約束/貼邊吸附）
    const getChatFloatSize = () => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (!showChat) return { width: 56, height: 56 };                                    // 懸浮球
        if (!chatExpanded) return { width: Math.min(280, w - CHAT_FLOAT_MARGIN * 2), height: 56 }; // 懸浮條
        return { width: Math.min(300, w - CHAT_FLOAT_MARGIN * 2), height: Math.min(380, h * 0.55) }; // 懸浮窗
    };

    // 把偏移量約束在可視範圍內。CSS 基礎位置為 left:12px / bottom:chatFloatBase()，
    // 偏移是相對該基礎位置的 translate3d，正 Y 向下。
    const clampChatOffset = (offset: { x: number; y: number }): { x: number; y: number } => {
        const { width, height } = getChatFloatSize();
        const w = window.innerWidth;
        const h = window.innerHeight;
        const maxX = w - CHAT_FLOAT_MARGIN * 2 - width;
        // 最高只到標題列：再上去會被手機狀態列蓋住，按不到也拖不回來
        const surface = scrollRef.current?.closest(".reading-app-surface");
        const top = Math.max(CHAT_FLOAT_MARGIN, surface ? parseFloat(getComputedStyle(surface).paddingTop) || 0 : 0);
        const maxY = height + top + chatFloatBase() - h;
        return {
            x: Math.max(0, Math.min(maxX, offset.x)),
            y: Math.max(maxY, Math.min(0, offset.y)),
        };
    };

    const persistChatFloatPos = (offset: { x: number; y: number }) => {
        try {
            localStorage.setItem(CHAT_FLOAT_POS_KEY, JSON.stringify(clampChatOffset(offset)));
        } catch {
            // ignore storage errors
        }
    };

    // 懸浮形態切換（球→條→窗 / 收起）後把位置約束回可視範圍，防止越界丟失
    useEffect(() => {
        setChatOffset((prev) => {
            const clamped = clampChatOffset(prev);
            return clamped.x === prev.x && clamped.y === prev.y ? prev : clamped;
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showChat, chatExpanded]);

    // 始終指向最新版本的 clampChatOffset（供一次性掛載的監聽器使用）
    const clampChatOffsetRef = useRef(clampChatOffset);
    clampChatOffsetRef.current = clampChatOffset;

    // 視窗尺寸變化（旋轉/分屏）後把懸浮元素約束回螢幕內；書架設定裡的「重置位置」事件
    useEffect(() => {
        const onResize = () => {
            setChatOffset((prev) => {
                const clamped = clampChatOffsetRef.current(prev);
                return clamped.x === prev.x && clamped.y === prev.y ? prev : clamped;
            });
        };
        const onResetPos = () => {
            setChatOffset({ x: 0, y: 0 });
            try {
                localStorage.setItem(CHAT_FLOAT_POS_KEY, JSON.stringify({ x: 0, y: 0 }));
            } catch {
                // ignore storage errors
            }
        };
        window.addEventListener("resize", onResize);
        window.addEventListener("reading-chat-float-reset", onResetPos);
        return () => {
            window.removeEventListener("resize", onResize);
            window.removeEventListener("reading-chat-float-reset", onResetPos);
        };
    }, []);

    const handleChatDragEnd = (e: React.PointerEvent<HTMLElement>) => {
        const drag = chatDragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;
        chatDragRef.current = null;
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        setIsDragging(false);

        // 純點選（沒拖動）不吸附、不改位置
        if (!chatMovedRef.current) {
            chatMovedRef.current = false;
            return;
        }
        // 放開後緊接著的那一下點按不算數，之後的照常
        setTimeout(() => { if (!chatDragRef.current) chatMovedRef.current = false; }, 50);

        let target = clampChatOffset({ x: chatOffset.x, y: chatOffset.y });
        if (!chatExpanded) {
            // 懸浮球/懸浮條：橫向吸附到最近的邊緣（貼左或貼右）
            const { width } = getChatFloatSize();
            const maxX = window.innerWidth - CHAT_FLOAT_MARGIN * 2 - width;
            const leftDist = target.x;
            const rightDist = maxX - target.x;
            target = { x: leftDist <= rightDist ? 0 : maxX, y: target.y };
        }
        setChatOffset(target);
        persistChatFloatPos(target);
    };

    const handleChatLaunchClick = () => {
        if (chatMovedRef.current) {
            chatMovedRef.current = false;
            return;
        }
        handleOpenChat();
    };

    const chatFloatingStyle = {
        transform: `translate3d(${chatOffset.x}px, ${chatFloatY}px, 0)`,
        transition: isDragging ? 'none' : 'opacity 0.2s, visibility 0.2s, transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275), width 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275), height 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275), border-radius 0.3s ease-out',
    };

    useEffect(() => {
        if (isPdf || !scrollRef.current) return;

        const body = scrollRef.current;
        const onResize = () => setTxtLayoutVersion((v) => v + 1);
        const resizeObserver = new ResizeObserver(onResize);
        resizeObserver.observe(body);

        const fontsReady = (document as Document & { fonts?: FontFaceSet }).fonts?.ready;
        fontsReady?.then(onResize).catch(() => {});

        return () => resizeObserver.disconnect();
    }, [isPdf]);

    useEffect(() => {
        if (isPdf || !currentChapter) return;
        const rafId = window.requestAnimationFrame(() => {
            setTxtLayoutVersion((v) => v + 1);
        });
        return () => window.cancelAnimationFrame(rafId);
    }, [slips, chapterIndex, currentChapter, isPdf]);

    // TXT pagination — split by actual rendered width/height so each page fits one screen.
    // 滾動模式下不參與分頁，直接渲染整章內容。
    // 畫出來之前就排好，拉滑桿時不會先閃一下沒排好的樣子。
    useLayoutEffect(() => {
        if (isPdf || isScrollMode || !currentChapter || !scrollRef.current || !txtMeasureLineRef.current || !txtMeasureGapRef.current || !txtMeasureAnnotationRef.current) {
            setTxtPages((prev) => (prev.length === 0 ? prev : []));
            lastTxtPaginationSignatureRef.current = "";
            return;
        }
        // 從捲動換過來時，畫面上那個字可能在前一章的結尾
        const held = spotRef.current;
        if (held && held.mode !== "page" && held.spot.chapterIndex !== chapterIndex) {
            setChapterIndex(held.spot.chapterIndex);
            return;
        }

        const body = scrollRef.current;
        const bodyStyle = window.getComputedStyle(body);
        const bodyPaddingX = parseFloat(bodyStyle.paddingLeft || "0") + parseFloat(bodyStyle.paddingRight || "0");
        const bodyPaddingY = parseFloat(bodyStyle.paddingTop || "0") + parseFloat(bodyStyle.paddingBottom || "0");
        const surface = body.querySelector('.reading-page-surface') as HTMLElement | null;
        const surfacePadX = surface
            ? parseFloat(getComputedStyle(surface).paddingLeft || "0") + parseFloat(getComputedStyle(surface).paddingRight || "0")
            : 0;
        const maxWidth = Math.max(1, body.clientWidth - bodyPaddingX - surfacePadX);
        const bottomOverlayReserve = 40;
        const maxHeight = Math.max(1, body.clientHeight - bodyPaddingY - bottomOverlayReserve);

        const lineStyle = window.getComputedStyle(txtMeasureLineRef.current);
        const gapStyle = window.getComputedStyle(txtMeasureGapRef.current);
        const lineHeight = parseFloat(lineStyle.lineHeight || "0") || 30.4;
        const gapHeight = parseFloat(gapStyle.height || "20");
        const fontSize = parseFloat(lineStyle.fontSize || "0") || 16;
        const indentWidth = fontSize * 2;
        const annotationMeasure = txtMeasureAnnotationRef.current;
        const annotationNameEl = annotationMeasure.querySelector(".reading-annotation-name") as HTMLElement | null;
        const annotationTextEl = annotationMeasure.querySelector(".reading-annotation-text") as HTMLElement | null;
        const annotationMeasureStyle = window.getComputedStyle(annotationMeasure);
        const annotationMarginY =
            parseFloat(annotationMeasureStyle.marginTop || "0") +
            parseFloat(annotationMeasureStyle.marginBottom || "0");
        const chapterAnnotations = slips.filter((annotation) => annotation.chapterIndex === chapterIndex);
        const annotationSignature = chapterAnnotations
            .map((annotation) => `${annotation.id}:${annotation.content}:${isAnnotationTranslationExpanded(annotation.id) ? 1 : 0}`)
            .join("|");
        const paragraphCharCount = currentChapter.paragraphs.reduce((sum, paragraph) => sum + paragraph.length, 0);
        const paginationSignature = [
            currentChapter.id,
            chapterIndex,
            currentChapter.paragraphs.length,
            paragraphCharCount,
            annotationSignature,
            bilingualTranslationEnabled ? 1 : 0,
            Math.round(maxWidth),
            Math.round(maxHeight),
            lineHeight,
            gapHeight,
            fontSize,
            lineStyle.fontFamily,
            lineStyle.fontWeight,
            lineStyle.fontStyle,
        ].join("::");

        if (lastTxtPaginationSignatureRef.current === paginationSignature) return;

        const measureAnnotationHeight = (annotation: Slip) => {
            if (!annotationNameEl || !annotationTextEl) return lineHeight * 2;
            annotationNameEl.textContent = annotation.characterName;
            const bilingual = bilingualTranslationEnabled && !annotation.own ? splitBilingualText(annotation.content) : null;
            if (!bilingual) {
                annotationTextEl.textContent = annotation.content;
            } else {
                const expanded = isAnnotationTranslationExpanded(annotation.id);
                annotationTextEl.textContent = expanded
                    ? `${bilingual.original}\n收起中文\n${bilingual.translated}`
                    : `${bilingual.original}\n中文`;
            }
            const blockHeight = annotationMeasure.offsetHeight || lineHeight * 2;
            return blockHeight + annotationMarginY;
        };

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            setTxtPages([[{ kind: "line", text: currentChapter.paragraphs.join(" "), chapterIndex, paragraphIndex: 0, indent: true }]]);
            return;
        }
        ctx.font = toCanvasFont(lineStyle);

        const tokens: TxtPageItem[] = [];
        const annotationMap = new Map<number, Slip[]>();
        for (const annotation of chapterAnnotations) {
            const list = annotationMap.get(annotation.paragraphIndex) || [];
            list.push(annotation);
            annotationMap.set(annotation.paragraphIndex, list);
        }

        currentChapter.paragraphs.forEach((paragraph, index) => {
            const segments = paragraph.split("\n");
            let segmentOffset = 0;
            segments.forEach((segment, segmentIndex) => {
                const shouldIndent = segmentIndex === 0;
                // 註釋的小字也佔寬度，斷行時要一起算，不然那一行最後幾個字會自己掉成一行
                const notes = (currentChapter.footnotes ?? []).filter((note) => note.paragraphIndex === index && note.offset >= segmentOffset && note.offset <= segmentOffset + segment.length);
                const noteWidth = Math.max(0, ...notes.map((note) => ctx.measureText(note.label).width * 0.7 + 3));
                const marked = notes.length === 0 ? segment : [...notes].sort((a, b) => b.offset - a.offset).reduce((text, note) => {
                    const at = note.offset - segmentOffset;
                    return text.slice(0, at) + NOTE_MARK + text.slice(at);
                }, segment);
                const measure = (text: string) => {
                    const plain = notes.length === 0 ? text : text.replaceAll(NOTE_MARK, "");
                    return ctx.measureText(plain).width + (text.length - plain.length) * noteWidth;
                };
                const wrappedLines = wrapTextToLines(marked, maxWidth, measure, shouldIndent ? indentWidth : 0)
                    .map((line) => line.replaceAll(NOTE_MARK, ""))
                    .filter((line, lineIndex) => line || lineIndex === 0);
                let lineOffset = segmentOffset;
                wrappedLines.forEach((line, lineIndex) => {
                    tokens.push({ kind: "line", text: line, chapterIndex, paragraphIndex: index, indent: shouldIndent && lineIndex === 0, segEnd: lineIndex === wrappedLines.length - 1, charStart: lineOffset });
                    lineOffset += line.length;
                });
                segmentOffset += segment.length + 1;
                if (segmentIndex < segments.length - 1) tokens.push({ kind: "gap", chapterIndex, paragraphIndex: index });
            });
            const paragraphAnnotations = annotationMap.get(index) || [];
            for (const annotation of paragraphAnnotations) {
                tokens.push({ kind: "annotation", annotation, chapterIndex, paragraphIndex: index });
            }
            if (index < currentChapter.paragraphs.length - 1) tokens.push({ kind: "gap", chapterIndex, paragraphIndex: index });
        });

        const pages: TxtPageItem[][] = [];
        let currentPage: TxtPageItem[] = [];
        let usedHeight = 0;

        for (const token of tokens) {
            const tokenHeight = token.kind === "gap" ? gapHeight : token.kind === "annotation" ? measureAnnotationHeight(token.annotation) : lineHeight;
            if (token.kind === "gap" && currentPage.length === 0) continue;

            if (currentPage.length > 0 && usedHeight + tokenHeight > maxHeight) {
                pages.push(trimTrailingGaps(currentPage));
                currentPage = [];
                usedHeight = 0;
                if (token.kind === "gap") continue;
            }

            currentPage.push(token);
            usedHeight += tokenHeight;
        }

        const lastPage = trimTrailingGaps(currentPage);
        if (lastPage.length > 0) pages.push(lastPage);
        if (pages.length === 0) pages.push([{ kind: "line", text: "", chapterIndex, paragraphIndex: 0 }]);

        lastTxtPaginationSignatureRef.current = paginationSignature;
        latestPagesRef.current = pages;
        setTxtPages(pages);

        // 重排以後停在原本讀的地方
        if (pendingTxtPageFractionRef.current !== null) return;
        const old = oldPageRef.current;
        if (old && !old.layoutKey) old.layoutKey = layoutKey;
        if (old && old.layoutKey === layoutKey && old.shown === txtPageRef.current) {
            old.shown = pageFromOldCount(old.page, old.total, pages.length);
            spotRef.current = null;
            setTxtPage(old.shown);
            return;
        }
        oldPageRef.current = null;
        if (held?.spot.chapterIndex !== chapterIndex) return;
        const page = pageOfSpot(pages, held.spot);
        spotRef.current = { ...held, at: page, mode: "page" };
        setTxtPage(page);
    }, [layoutKey, slips, bilingualTranslationEnabled, chapterIndex, currentChapter, isAnnotationTranslationExpanded, isPdf, isScrollMode, txtLayoutVersion]);

    const txtTotalPages = txtPagesReadyForCurrentChapter ? txtPages.length : 1;

    useReadingTogether({ book, companionId, chapters, chapterIndex: shownChapterIndex, annotations, marks, body: scrollRef, mode: isPdf ? "pdf" : isVertical ? "vertical" : isScrollMode ? "scroll" : "page", pdfPage: pdfCurrentPage, page: txtPage, pages: txtPagesReadyForCurrentChapter ? txtPages : null });

    const navigateWithFlip = useCallback((direction: 'forward' | 'backward') => {
        // 上一頁的動畫還在跑也能接著翻（新的一頁從頭播）；下一章還沒排好版時才先擋
        if (isPdf || !txtPagesReadyForCurrentChapter) return;
        const currentItems = txtPages[txtPage];
        if (!currentItems || currentItems.length === 0) return;

        const canForward = txtPage < txtTotalPages - 1 || chapterIndex < chapters.length - 1;
        const canBackward = txtPage > 0 || chapterIndex > 0;
        if (direction === 'forward' && !canForward) return;
        if (direction === 'backward' && !canBackward) return;

        noteStep("翻頁");
        setFlipAnim({ direction, items: currentItems, id: ++flipIdRef.current });

        if (direction === 'forward') {
            if (txtPage < txtTotalPages - 1) setTxtPage(p => Math.min(p + 1, txtTotalPages - 1));
            else goToChapter(chapterIndex + 1);
        } else {
            if (txtPage > 0) setTxtPage(p => p - 1);
            else goToChapter(chapterIndex - 1, true);
        }
    }, [isPdf, txtPagesReadyForCurrentChapter, txtPages, txtPage, txtTotalPages, chapterIndex, chapters.length]);

    const txtDisplayedPage = Math.min(txtPage + 1, txtTotalPages);
    const currentPageCount = isPdf ? Math.max(1, pdfTotalPages || 1) : Math.max(1, txtTotalPages);
    const txtBookSliderMax = chapters.length > 0 ? chapters.length + 1 : 1;
    const txtBookSliderValue = (() => {
        if (chapters.length === 0) return 1;
        const boundedChapterIndex = Math.max(0, Math.min(chapters.length - 1, chapterIndex));
        const pageFraction = isScrollMode
            ? Math.max(0, Math.min(1, scrollFraction))
            : (txtTotalPages > 1 ? Math.max(0, Math.min(txtPage, txtTotalPages - 1)) / (txtTotalPages - 1) : 0);
        return Math.max(1, Math.min(txtBookSliderMax, boundedChapterIndex + 1 + pageFraction));
    })();
    useEffect(() => {
        if (isPdf || isScrollMode) return;
        // 後面那個：進度是捲動時存的舊比例，現在改成翻頁
        const pendingFraction = pendingTxtPageFractionRef.current ?? (oldPageRef.current || spotRef.current?.firm ? null : initialScrollFractionRef.current);
        if (pendingFraction === null || txtPagesChapterIndex !== chapterIndex) return;
        initialScrollFractionRef.current = null;

        setTxtPage(Math.round(pendingFraction * Math.max(0, txtTotalPages - 1)));
        pendingTxtPageFractionRef.current = null;
    }, [chapterIndex, isPdf, isScrollMode, txtPages, txtPagesChapterIndex, txtTotalPages]);

    // 翻到新的一頁就記下它從哪個字開始；排版變了但沒翻頁，維持原本那個字
    useEffect(() => {
        if (!txtPagesReadyForCurrentChapter || txtPages !== latestPagesRef.current) return;
        const held = spotRef.current;
        if (held?.mode === "page" && held.at === txtPage && held.spot.chapterIndex === chapterIndex) return;
        const spot = spotOfPage(txtPages[txtPage]);
        if (!spot) return;
        spotRef.current = { spot, at: txtPage, mode: "page", firm: false };
        initialScrollFractionRef.current = null;
    }, [chapterIndex, txtPage, txtPages, txtPagesReadyForCurrentChapter]);

    useEffect(() => {
        // 還在調排版：按完成或關閉以後再存
        if (!chaptersLoaded || chapters.length === 0 || previewing) return;

        let scrollPosition: number;
        let progressFraction: number;
        let progressCurrent: number;
        let progressTotal: number;
        let progressScope: "book" | "chapter";
        if (isPdf) {
            scrollPosition = Math.max(0, pdfCurrentPage - 1);
            progressFraction = pdfTotalPages > 0 ? Math.min(1, Math.max(0, pdfCurrentPage / pdfTotalPages)) : 0;
            progressCurrent = Math.max(1, pdfCurrentPage);
            progressTotal = Math.max(1, pdfTotalPages || 1);
            progressScope = "book";
        } else if (isScrollMode) {
            const fraction = Math.max(0, Math.min(1, scrollFraction));
            scrollPosition = fraction;
            progressFraction = Math.min(1, Math.max(0, (chapterIndex + fraction) / Math.max(1, chapters.length)));
            progressCurrent = Math.max(1, Math.round(fraction * 100));
            progressTotal = 100;
            progressScope = "chapter";
        } else {
            const chapterPageCurrent = Math.max(1, txtPage + 1);
            const chapterPageTotal = Math.max(1, txtTotalPages);
            scrollPosition = txtPage;
            progressFraction = Math.min(1, Math.max(0, (chapterIndex + chapterPageCurrent / chapterPageTotal) / Math.max(1, chapters.length)));
            progressCurrent = chapterPageCurrent;
            progressTotal = chapterPageTotal;
            progressScope = "chapter";
        }

        // 舊排法存的位置還沒捲動過：照原來的數字留著，不混用兩種比例
        if (isVertical && fullSlipSpotRef.current !== null) scrollPosition = fullSlipSpotRef.current;
        const progress: ReadingProgress = {
            bookId: book.id,
            chapterIndex: isPdf ? shownChapterIndex : chapterIndex,
            scrollPosition,
            companionCharacterId: savedCompanionId || undefined,
            progressFraction,
            progressCurrent,
            progressTotal,
            progressScope,
            readingMode: isPdf ? undefined : (isScrollMode ? "scroll" : "page"),
            shortSlips: isVertical && fullSlipSpotRef.current === null ? true : undefined,
            // 還照舊比例、舊頁碼對著的，不先存字，免得字體還沒載好就定下來
            spot: (isVertical && fullSlipSpotRef.current !== null) || oldPageRef.current?.shown === txtPage && !isScrollMode ? undefined
                : isScrollMode || spotRef.current?.spot.chapterIndex === chapterIndex ? spotRef.current?.spot : undefined,
            read: readMap,
            lastReadAt: new Date().toISOString(),
        };
        saveProgress(progress);
    }, [book.id, chapterIndex, chapters.length, chaptersLoaded, savedCompanionId, isPdf, isScrollMode, isVertical, pdfCurrentPage, pdfTotalPages, previewing, readMap, scrollFraction, shownChapterIndex, txtPage, txtTotalPages]);

    useEffect(() => {
        if (!txtPagesReadyForCurrentChapter) return;
        setTxtPage((prev) => Math.min(prev, Math.max(0, txtTotalPages - 1)));
    }, [txtPagesReadyForCurrentChapter, txtTotalPages]);

    // 停在一個地方兩秒，看得到結尾的段落就算讀過
    useEffect(() => {
        if (!chaptersLoaded || previewing) return;
        const timer = setTimeout(() => {
            const seen = spotNow({ chapters, chapterIndex: shownChapterIndex, body: scrollRef, mode: isPdf ? "pdf" : spotMode, pdfPage: pdfCurrentPage, page: txtPage, pages: txtPagesReadyForCurrentChapter ? txtPages : null });
            if (!seen?.ends.length) return;
            setReadMap((prev) => {
                const next = { ...prev };
                for (const end of seen.ends) next[end.chapterIndex] = Math.max(next[end.chapterIndex] ?? -1, end.paragraphIndex);
                return Object.keys(next).some((key) => next[Number(key)] !== prev[Number(key)]) ? next : prev;
            });
        }, 2000);
        return () => clearTimeout(timer);
    }, [chapters, chaptersLoaded, isPdf, pdfCurrentPage, previewing, scrollFraction, shownChapterIndex, spotMode, txtPage, txtPages, txtPagesReadyForCurrentChapter]);

    // ── 書籤 ──
    const bookmarks = useMemo(() => marks.filter((mark) => mark.kind === "bookmark"), [marks]);
    useEffect(() => {
        const body = scrollRef.current, content = scrollContentRef.current;
        if (!isScrollMode || !body || !content || bookmarks.length === 0) { setScrollBookmark(null); return; }
        setScrollBookmark(bookmarks.find((mark) => spotShown(body, content, isVertical, { chapterIndex: mark.chapterIndex, paragraphIndex: mark.paragraphIndex, offset: mark.start }))?.id ?? null);
    }, [bookmarks, chapterIndex, isScrollMode, isVertical, layoutKey, scrollFraction, slips]);
    const bookmarkHere = isPdf ? bookmarks.find((mark) => mark.pdfPage === pdfCurrentPage)
        : isScrollMode ? bookmarks.find((mark) => mark.id === scrollBookmark)
            : txtPagesReadyForCurrentChapter ? bookmarks.find((mark) => mark.chapterIndex === chapterIndex && pageOfSpot(txtPages, { chapterIndex, paragraphIndex: mark.paragraphIndex, offset: mark.start }) === txtPage) : undefined;
    const bookmarkSavingRef = useRef(false);
    /** 存的時候又按一次不算，才不會同一頁夾兩個 */
    const toggleBookmark = async () => {
        if (bookmarkSavingRef.current) return;
        bookmarkSavingRef.current = true;
        try { await flipBookmark(); } finally { bookmarkSavingRef.current = false; }
    };
    const flipBookmark = async () => {
        if (bookmarkHere) {
            // 這個畫面上夾了不只一個時一起拿掉，圖示才會跟著變
            const here = isPdf ? bookmarks.filter((mark) => mark.pdfPage === pdfCurrentPage) : [bookmarkHere];
            try { await deleteMarks(here.map((mark) => mark.id)); setMarks((prev) => prev.filter((mark) => !here.includes(mark))); setMarksError(""); } catch { setMarksError("書籤沒有拿掉，再試一次"); }
            return;
        }
        if (isPdf) {
            const at = Math.max(1, pdfCurrentPage), chapter = chapters[shownChapterIndex], paragraph = Math.max(0, chapter?.paragraphPages?.indexOf(at) ?? 0);
            await putMark(newMark({ kind: "bookmark", chapterIndex: shownChapterIndex, paragraphIndex: paragraph, start: 0, end: 0, quote: (chapter?.paragraphPages?.[paragraph] === at ? clipText(chapter.paragraphs[paragraph], 60) : ""), pdfPage: at }));
            return;
        }
        const spot = isScrollMode ? (scrollRef.current && scrollContentRef.current ? spotInView(scrollRef.current, scrollContentRef.current, isVertical) : null) : spotOfPage(txtPages[txtPage]?.filter((item) => item.kind === "line"));
        if (!spot) return;
        await putMark(newMark({ kind: "bookmark", chapterIndex: spot.chapterIndex, paragraphIndex: spot.paragraphIndex, start: spot.offset, end: spot.offset, quote: clipText(paragraphOf(spot.chapterIndex, spot.paragraphIndex).slice(spot.offset), 60) }));
    };
    /** 從清單跳過去：跟換排版一樣照「第幾段第幾個字」找 */
    const jumpToNote = (item: NoteItem) => {
        setShowNavigationDialog(false);
        if (isPdf) {
            const page = item.pdfPage ?? chapters[item.chapterIndex]?.paragraphPages?.[item.paragraphIndex] ?? chapters[item.chapterIndex]?.pageStart;
            if (page) setPdfJumpPage(page);
            return;
        }
        const spot: ReadingSpot = { chapterIndex: item.chapterIndex, paragraphIndex: item.paragraphIndex, offset: item.offset };
        pendingTxtPageFractionRef.current = null;
        pendingScrollFractionRef.current = null;
        initialScrollFractionRef.current = null;
        oldPageRef.current = null;
        spotRef.current = { spot, at: -1, mode: "page", firm: true };
        if (item.chapterIndex !== chapterIndex) { setChapterIndex(item.chapterIndex); return; }
        if (isScrollMode) { restoreSpot(); return; }
        const page = pageOfSpot(txtPages, spot);
        spotRef.current.at = page;
        setTxtPage(page);
    };
    // 打開「筆記」那一頁才讀整本書的批註；寫了新的就重讀
    useEffect(() => {
        if (!showNavigationDialog || drawerTab !== "notes") return;
        let stale = false;
        loadBookAnnotations(book.id).then((list) => { if (!stale) setBookNotes(list); }).catch(() => { if (!stale) { setBookNotes([]); setMarksError("角色的批註讀不出來，關掉再打開試試"); } });
        return () => { stale = true; };
    }, [annotations, book.id, drawerTab, showNavigationDialog]);
    useEffect(() => { setMarkMenu(null); }, [chapterIndex, scrollFraction, txtPage, layoutKey]);

    // Scroll to top when page changes (僅翻頁模式；滾動模式的位置由 useLayoutEffect 統一管理)
    useEffect(() => {
        if (isScrollMode) return;
        scrollRef.current?.scrollTo(0, 0);
    }, [txtPage, isScrollMode]);

    // 滾動模式：監聽滾動 —— 更新章節內滾動比例；無縫銜接（多章視窗平移，保持視覺連續）
    // 前向：當前章內容讀完（章底滾到視口頂部/底部）→ 移除頂部章塊 + 補償滾動位置，自然過渡到下一章
    // 後向：滾到視窗頂部 → 頂部前插上一章塊 + 補償滾動位置，自然回到上一章（無需「上一章」按鈕）
    useEffect(() => {
        if (!isScrollMode || isVertical) return;
        const body = scrollRef.current;
        if (!body) return;
        let rafId = 0;
        const onScroll = () => {
            if (rafId) return;
            rafId = window.requestAnimationFrame(() => {
                rafId = 0;
                const ci = chapterIndexRef.current;
                const len = chaptersLenRef.current;
                const viewport = body.clientHeight;
                const maxScroll = Math.max(0, body.scrollHeight - viewport);
                const metrics = chapterMetricsRef.current.get(ci);
                let fraction = 0;
                if (metrics) {
                    const span = Math.max(1, metrics.height - viewport);
                    fraction = Math.min(1, Math.max(0, (body.scrollTop - metrics.top) / span));
                } else {
                    fraction = maxScroll > 0 ? Math.min(1, Math.max(0, body.scrollTop / maxScroll)) : 0;
                }
                scrollFractionRef.current = fraction;
                setScrollFraction(fraction);
                noteSpot();
                if (!metrics || previewingRef.current) return;

                // 離開頂部後解除平移冷卻
                if (body.scrollTop > 2) shiftCooldownRef.current = false;

                const bottom = metrics.top + metrics.height;
                // 高章節（超一屏）：章底滾到視口底部即銜接下一章，header 同步更新；
                // 矮章節（不足一屏）：等章底滾到視口頂部再銜接，避免移除頂部章塊後滾動位置為負導致跳動
                const triggerAt = metrics.height >= viewport ? bottom - viewport - 2 : bottom - 2;
                // 前向：當前章已讀完 → 移除頂部章塊，視窗後移
                if (!shiftCooldownRef.current && ci < len - 1 && body.scrollTop >= triggerAt) {
                    shiftCooldownRef.current = true;
                    const prevMetrics = chapterMetricsRef.current.get(ci - 1);
                    pendingScrollActionRef.current = {
                        kind: "shift-forward",
                        oldScrollTop: body.scrollTop,
                        removedHeight: prevMetrics ? prevMetrics.height : 0,
                    };
                    // 新的一章從頭算；不改的話會拿上一章的「讀完」去存
                    scrollFractionRef.current = 0;
                    setScrollFraction(0);
                    setChapterIndex(ci + 1);
                    return;
                }
                // 後向：已滾到視窗頂部 → 頂部前插上一章塊，視窗前移
                if (!shiftCooldownRef.current && ci > 0 && body.scrollTop <= 2) {
                    shiftCooldownRef.current = true;
                    pendingScrollActionRef.current = { kind: "shift-backward", oldScrollTop: body.scrollTop };
                    setChapterIndex(ci - 1);
                    return;
                }
            });
        };
        body.addEventListener("scroll", onScroll, { passive: true });
        return () => {
            body.removeEventListener("scroll", onScroll);
            if (rafId) window.cancelAnimationFrame(rafId);
        };
    }, [isScrollMode, isVertical, noteSpot]);

    // 豎排：記住讀到哪，進度、頁尾百分比和「繼續閱讀」才會對
    useEffect(() => {
        const body = scrollRef.current;
        if (!isVertical || !body) return;
        let rafId = 0;
        const onScroll = () => {
            if (rafId) return;
            rafId = window.requestAnimationFrame(() => {
                rafId = 0;
                const spot = verticalSpotRef.current;
                // 內容剛變寬，位置還沒補正，這次的數字不能記
                if (body.scrollWidth !== spot.width) return;
                const range = body.scrollWidth - body.clientWidth;
                spot.right = range - body.scrollLeft;
                scrollFractionRef.current = range > 0 ? Math.min(1, Math.max(0, 1 - body.scrollLeft / range)) : 0;
                setScrollFraction(scrollFractionRef.current);
                noteSpot();
            });
        };
        const onTouch = () => { verticalSpotRef.current.touched = true; fullSlipSpotRef.current = null; };
        // 字體或批註晚一步載入，內容會變寬，起點（最右邊）跟著移走，要補回來
        const observer = new ResizeObserver(() => {
            const spot = verticalSpotRef.current;
            if (body.scrollWidth === spot.width) return;
            if (spotRef.current?.firm && restoreSpot()) return;
            if (!spot.touched) {
                scrollToChapterFraction(scrollFractionRef.current, chapterIndexRef.current, true);
                return;
            }
            spot.width = body.scrollWidth;
            body.scrollLeft = body.scrollWidth - body.clientWidth - spot.right;
        });
        observer.observe(body);
        if (scrollContentRef.current) observer.observe(scrollContentRef.current);
        body.addEventListener("scroll", onScroll, { passive: true });
        body.addEventListener("pointerdown", onTouch, { passive: true });
        body.addEventListener("wheel", onTouch, { passive: true });
        return () => {
            observer.disconnect();
            body.removeEventListener("scroll", onScroll);
            body.removeEventListener("pointerdown", onTouch);
            body.removeEventListener("wheel", onTouch);
            if (rafId) window.cancelAnimationFrame(rafId);
        };
    }, [isVertical, chaptersLoaded, scrollToChapterFraction, noteSpot, restoreSpot]);

    // 豎排：打開時回到上次讀到的地方；切章/切換排版時回到閱讀起點（最右側）
    useLayoutEffect(() => {
        if (!isVertical || !chaptersLoaded || windowChapters.length === 0) return;
        const held = spotRef.current;
        if (pendingScrollFractionRef.current === null && held && (held.firm || initialScrollFractionRef.current === null)) {
            // 從橫排換過來時，畫面上那個字可能在前一章的結尾
            if (held.spot.chapterIndex !== chapterIndex) { setChapterIndex(held.spot.chapterIndex); return; }
            verticalSpotRef.current.touched = false;
            if (restoreSpot()) return;
        }
        if (pendingScrollFractionRef.current !== null || initialScrollFractionRef.current === null) fullSlipSpotRef.current = null;
        const fraction = pendingScrollFractionRef.current ?? initialScrollFractionRef.current ?? 0;
        pendingScrollFractionRef.current = null;
        initialScrollFractionRef.current = null;
        verticalSpotRef.current.touched = false;
        scrollToChapterFraction(fraction, chapterIndex, true);
    }, [isVertical, chapterIndex, chaptersLoaded, windowChapters, layoutKey, scrollToChapterFraction, restoreSpot]);

    // 滾動模式：渲染後測量各章塊位置，並應用視窗平移補償 / 顯式定位（useLayoutEffect 保證在繪製前執行，無閃跳）
    useLayoutEffect(() => {
        if (!isScrollMode || isVertical || !chaptersLoaded) return;
        const content = scrollContentRef.current;
        const body = scrollRef.current;
        if (!content || !body || windowChapters.length === 0) return;

        // 1. 測量視窗內各章塊在滾動座標系中的位置（top 與 body.scrollTop 同坐標系）
        const bodyRect = body.getBoundingClientRect();
        const metrics = new Map<number, { top: number; height: number }>();
        for (const chunk of content.querySelectorAll<HTMLElement>("[data-chapter-index]")) {
            const idx = Number(chunk.getAttribute("data-chapter-index"));
            if (!Number.isFinite(idx)) continue;
            const rect = chunk.getBoundingClientRect();
            metrics.set(idx, { top: rect.top - bodyRect.top + body.scrollTop, height: rect.height });
        }
        chapterMetricsRef.current = metrics;

        // 2. 視窗平移補償（保持視覺位置不動，實現無縫銜接）
        const action = pendingScrollActionRef.current;
        if (action) {
            pendingScrollActionRef.current = null;
            if (action.kind === "shift-forward") {
                body.scrollTop = Math.max(0, action.oldScrollTop - action.removedHeight);
            } else {
                const newPrev = metrics.get(chapterIndex - 1);
                body.scrollTop = Math.max(0, action.oldScrollTop + (newPrev ? newPrev.height : 0));
            }
            return;
        }

        // 3. 顯式跳章 / 開啟恢復 / 預設定位到當前章起點
        const positionKey = `${book.id}:${isScrollMode}`;
        const pendingFraction = pendingScrollFractionRef.current;
        const initialFraction = initialScrollFractionRef.current;
        const relaid = spotLayoutRef.current !== layoutKey || scrollPositionedKeyRef.current !== positionKey;
        spotLayoutRef.current = layoutKey;
        const held = spotRef.current;
        if (pendingFraction === null && held && (held.firm || initialFraction === null) && (relaid || initialFraction !== null || held.mode !== "scroll" || Math.abs(held.at - body.scrollTop) < 1) && restoreSpot()) {
            // 照正在讀的那個字放好了
            scrollPositionedKeyRef.current = positionKey;
        } else if (pendingFraction !== null) {
            pendingScrollFractionRef.current = null;
            scrollPositionedKeyRef.current = positionKey;
            scrollToChapterFraction(pendingFraction, chapterIndex);
        } else if (initialFraction !== null) {
            initialScrollFractionRef.current = null;
            scrollPositionedKeyRef.current = positionKey;
            scrollToChapterFraction(initialFraction, chapterIndex);
        } else if (scrollPositionedKeyRef.current !== positionKey) {
            scrollPositionedKeyRef.current = positionKey;
            scrollToChapterFraction(0, chapterIndex);
        }
    }, [isScrollMode, chapterIndex, windowChapters, chaptersLoaded, slips, txtLayoutVersion, book.id, layoutKey, restoreSpot, scrollToChapterFraction]);

    const annotationSwipeRef = useRef(false);
    useEffect(() => { if (annotationMenu) annotationSwipeRef.current = true; }, [annotationMenu]);

    // Swipe handlers for TXT
    const handleTouchStart = (e: React.TouchEvent) => {
        annotationSwipeRef.current = false;
        touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };

    const handleTouchEnd = (e: React.TouchEvent) => {
        // 長按叫出選單後手指滑開才放：不算翻頁
        if (annotationSwipeRef.current) return;
        const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
        const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            navigateWithFlip(dx < 0 ? 'forward' : 'backward');
        }
    };

    const activeReadingMenuMessage = readingMessageMenu
        ? chatMessages.find((msg) => msg.id === readingMessageMenu.messageId) || null
        : null;

    /** PDF 渲染設定先在彈窗內暫存，確認時只重建一次，避免拖動滑塊期間連續重渲染整本 PDF。 */
    const openReadingSettings = () => {
        setPdfRenderDraft({
            pdfZoom: readingConfig.pdfZoom ?? 1,
            pdfPreloadRadius: readingConfig.pdfPreloadRadius ?? 3,
            pdfPreloadEnabled: readingConfig.pdfPreloadEnabled !== false,
        });
        setShowReadingSettings(true);
        setShowBilingualPrompt(false);
    };
    const closeReadingSettings = () => {
        onPreview(null);
        setShowReadingSettings(false);
    };

    const handleReadingSettingsConfirm = () => {
        if (isPdf) {
            setReadingConfig((prev) => {
                const next = { ...prev, ...pdfRenderDraft };
                saveReadingInteractionConfig(next);
                return next;
            });
        }
        onSaveLayout();
        setShowReadingSettings(false);
    };

    const pageNumber = (
        <span className={`reading-immersive-page ${immersive ? 'opacity-35' : 'opacity-0'}`}>
            {isPdf ? `${pdfCurrentPage}/${pdfTotalPages || "?"}` : isScrollMode ? `${Math.round(Math.max(0, Math.min(1, scrollFraction)) * 100)}%` : `${txtDisplayedPage}/${txtTotalPages}`}
        </span>
    );

    return (
        <div className="reading-app-surface absolute inset-0 z-[100] flex flex-col bg-[var(--c-page-body-bg)]" data-immersive={immersive} style={{ paddingTop: "var(--page-header-safe-top, 48px)" }}>


            {/* Header — chapter name + page info */}
            <header className={`reading-header ${immersive ? "reading-header--immersive" : "reading-header--revealed"}`} data-ui="header">
                <div className="reading-header-top">
                    <button onClick={onBack} className="page-back-btn reading-header-back">
                        <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="15 18 9 12 15 6" />
                        </svg>
                    </button>
                    <span className="reading-header-title">{isPdf ? book.title : (currentChapter?.title || book.title)}</span>
                    {(isPdf || isScrollMode) && pageNumber}
                    <button type="button" className="page-back-btn reading-header-mark" aria-pressed={Boolean(bookmarkHere)} aria-label={bookmarkHere ? "拿掉書籤" : "夾書籤"} onClick={() => { void toggleBookmark(); }}>
                        <Bookmark size={18} strokeWidth={1.7} fill={bookmarkHere ? "currentColor" : "none"} />
                    </button>
                    <div className="reading-header-right-group">
                        <button
                            type="button"
                            className="page-back-btn"
                            onClick={openNavigationDialog}
                            aria-label="目錄"
                        >
                            <Menu size={18} strokeWidth={1.7} />
                        </button>
                    </div>
                </div>
                {marksError && <div className="reading-header-status" role="alert" style={{ color: "var(--c-danger)" }}>{marksError}</div>}
                {annotationError && (
                    <div className="reading-header-status" style={{ color: "var(--c-danger)" }}>
                        <ErrorText text={annotationError} comeBack />
                        {annotationRetry?.message === annotationError && annotationRetry.companionId === companionId && !generating && <RegenerateButton onClick={() => retryAnnotationBatch(annotationRetry)} />}
                    </div>
                )}
            </header>

            {generating && (
                <div className="reading-status-float" aria-live="polite">
                    {companion?.name || "AI"} 正在批註中...
                </div>
            )}

            {/* Character picker dropdown — above bottom avatar */}
            {showCharPicker && (
                <div className="absolute inset-0 z-40" onClick={closeCharPicker} />
            )}
            {showCharPicker && (
                <div
                    className={`absolute left-3 z-50 g-card reading-char-picker ${charPickerClosing ? "reading-char-picker--closing" : ""}`}
                    style={{ minWidth: 160, bottom: `calc(${charPickerBottom - CHAT_FLOAT_MARGIN}px + var(--rd-chat-foot))`, ...chatFloatingStyle, padding: "16px 16px 16px 24px" }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div className="chat-contact-list" style={{ padding: "4px 6px" }}>
                        {enrichedContacts.length === 0 && (
                            <div className="ts-13" style={{ padding: "8px 4px", color: "var(--c-icon)" }}><NoOneHere hidden={allCompanions.length > 0}>還沒有角色，請先在角色頁新增</NoOneHere></div>
                        )}
                        {enrichedContacts.map(c => (
                            <div
                                key={c.characterId}
                                className="chat-contact-item"
                                onClick={() => { setCompanionId(c.characterId); pickReadingCompanion(c.characterId, book.id); closeCharPicker(); generatedBatchesRef.current.clear(); prefetchedBatchStartRef.current = -1; }}
                            >
                                <div className="chat-contact-avatar"
                                    style={companionId === c.characterId ? { outline: "3px solid var(--c-success)", outlineOffset: "2px" } : undefined}
                                >
                                    {c.char.avatar ? <img src={c.char.avatar} alt="" /> : <span className="chat-contact-avatar-fallback">{firstChar(c.char.name)}</span>}
                                </div>
                                <span className="chat-contact-name">{c.char.name}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Reading content */}
            <div
                ref={scrollRef}
                className={`relative flex-1 min-h-0 ${isPdf ? "px-4" : "reading-page-margin"} pt-1 pb-3 ${(isPdf || isScrollMode) ? "overflow-auto" : "overflow-hidden"}${isVertical ? " reading-vertical" : ""}`}
                data-ui="body"
                onClick={handleReadingSurfaceClick}
            >
                {isPdf ? (
                    <>
                        {/* PDF native rendering */}
                        <PdfPageRenderer
                            bookId={book.id}
                            chapter={pdfAnnotationChapter}
                            annotations={pdfRenderAnnotations}
                            bilingualTranslationEnabled={bilingualTranslationEnabled}
                            collapseBilingualTranslation={readingConfig.collapseBilingualTranslation === true}
                            onTotalPages={setPdfTotalPages}
                            onCurrentPage={setPdfCurrentPage}
                            jumpToPage={pdfJumpPage}
                            onJumpComplete={handlePdfJumpComplete}
                            onAnnotationMenu={setAnnotationMenu}
                            zoom={readingConfig.pdfZoom ?? 1}
                            preloadRadius={readingConfig.pdfPreloadRadius ?? 3}
                            preloadEnabled={readingConfig.pdfPreloadEnabled !== false}
                        />
                    </>
                ) : !chaptersLoaded ? (
                    null
                ) : chapters.length === 0 ? (
                    <div className="reading-debug-card">
                        <div className="reading-debug-title">TXT 資料自檢</div>
                        <div className="reading-debug-line">本機章節數：0</div>
                        <div className="reading-debug-line">總段落數：0</div>
                        <div className="reading-debug-line">目前章節索引：{chapterIndex}</div>
                        <div className="reading-debug-line">目前頁進度：{txtPage + 1}</div>
                        <div className="reading-debug-hint">這更像是這本書在本機 IndexedDB 裡的章節資料已經空了，不是單純分頁卡住。</div>
                    </div>
                ) : !currentChapter ? (
                    <div className="reading-debug-card">
                        <div className="reading-debug-title">TXT 資料自檢</div>
                        <div className="reading-debug-line">本機章節數：{chapters.length}</div>
                        <div className="reading-debug-line">總段落數：{totalParagraphs}</div>
                        <div className="reading-debug-line">目前章節索引：{chapterIndex}</div>
                        <div className="reading-debug-line">目前頁進度：{txtPage + 1}/{txtTotalPages}</div>
                        <div className="reading-debug-hint">章節資料存在，但目前索引取不到正文。這個狀態不是“正在載入”，而是本機章節資料和進度狀態不一致。</div>
                    </div>
                ) : isScrollMode ? (
                    <div ref={scrollContentRef} className="reading-scroll-content">
                        {windowChapters.map((chapter) => (
                            <div key={chapter.id} data-chapter-index={chapter.index}>
                                {chapter.paragraphs.map((paragraph, pIndex) => {
                                    const segmentCount = paragraph.split("\n").length;
                                    const paragraphAnnotations = slips.filter(
                                        (annotation) => annotation.chapterIndex === chapter.index && annotation.paragraphIndex === pIndex
                                    );
                                    const segments = paragraph.split("\n");
                                    let segmentOffset = 0;
                                    return (
                                        <div key={pIndex} data-paragraph={pIndex} className="reading-scroll-block">
                                            {segments.map((segment, sIndex) => {
                                                const baseOffset = segmentOffset;
                                                segmentOffset += segment.length + 1;
                                                return (
                                                    <p
                                                        key={sIndex}
                                                        data-line={`${chapter.index}:${pIndex}:${baseOffset}`}
                                                        className={`reading-line reading-line-indent${sIndex === segmentCount - 1 ? " reading-line-seg-end" : ""}`}
                                                    >
                                                        {renderTextWithFootnotes(chapter.index, pIndex, segment, baseOffset, true)}
                                                    </p>
                                                );
                                            })}
                                            {paragraphAnnotations.map((annotation) => renderAnnotationItem(annotation))}
                                        </div>
                                    );
                                })}
                            </div>
                        ))}
                        <div className="h-[72px]" aria-hidden="true" />
                    </div>
                ) : (
                    <>
                        <div
                            className="reading-page-stage"
                            onTouchStart={handleTouchStart}
                            onTouchEnd={handleTouchEnd}
                        >
                            <div className="reading-page-surface">
                                {txtPagesReadyForCurrentChapter ? renderTxtPage(txtPage) : null}
                            </div>
                            {/* Page flip overlay */}
                            {flipAnim && (
                                <Fragment key={flipAnim.id}>
                                    <div
                                        className={`reading-flip-overlay reading-flip-overlay--${flipAnim.direction}`}
                                        onAnimationEnd={() => setFlipAnim(null)}
                                    >
                                        <div className="reading-flip-overlay-body">
                                            {renderStaticPage(flipAnim.items)}
                                        </div>
                                    </div>
                                    <div className={`reading-flip-shadow reading-flip-shadow--${flipAnim.direction}`} />
                                </Fragment>
                            )}
                        </div>

                        <div className="reading-page-measure" aria-hidden="true">
                            <p ref={txtMeasureLineRef} className="reading-line">測</p>
                            <div ref={txtMeasureGapRef} className="reading-line-gap" />
                            <div ref={txtMeasureAnnotationRef} className="reading-annotation">
                                <span className="reading-annotation-name">角色</span>
                                <span className="reading-annotation-text">批註內容</span>
                            </div>
                        </div>
                    </>
                )}

                {showTxtLoading && (
                    <ReadingLoadingView title="正在開啟書頁" subtitle="正在讀取並排版目前章節" overlay />
                )}

                {isPdf && <div className="h-[88px]" />}
            </div>

            {/* 沉浸時的頁碼：分頁的在頁底空白處；連續捲動的底下都是字，放在標題那一列 */}
            {!isPdf && !isScrollMode && pageNumber}
            {annotationMenu && (
                <ReadingAnnotationMenu
                    press={annotationMenu}
                    onEdit={(() => { const own = marks.find((mark) => mark.id === annotationMenu.id); return own && (() => editMark(own)); })()}
                    onCopy={() => {
                        const annotation = slips.find((item) => item.id === annotationMenu.id);
                        if (annotation) copyToClipboard(annotation.content);
                        setAnnotationMenu(null);
                    }}
                    onDelete={() => requestDeleteAnnotation(annotationMenu.id)}
                    onClose={() => setAnnotationMenu(null)}
                />
            )}

            {!isPdf && chaptersLoaded && (
                <ReadingSelector
                    bodyRef={scrollRef}
                    vertical={isVertical}
                    paragraphOf={paragraphOf}
                    onBusy={() => { annotationSwipeRef.current = true; setMarkMenu(null); setAnnotationMenu(null); }}
                    onColor={highlight}
                    onNote={(range) => setCompose({ range, quote: paragraphOf(range.chapterIndex, range.paragraphIndex).slice(range.start, range.end), text: "" })}
                    onCopy={copyToClipboard}
                />
            )}
            {markMenu && (() => {
                const mark = marks.find((item) => item.id === markMenu.id);
                return mark && (
                    <ReadingMarkMenu
                        near={markMenu.near}
                        color={mark.color}
                        onColor={(color) => { setMarkMenu(null); void putMark({ ...mark, color }); }}
                        actions={[
                            { label: mark.content ? "改批註" : "寫批註", run: () => editMark(mark) },
                            { label: "複製", run: () => { copyToClipboard(mark.quote); setMarkMenu(null); } },
                            { label: "刪除", danger: true, run: () => { setMarkMenu(null); setNoteDelete({ items: [{ id: mark.id, from: mark.content ? "mine" : "line" }] }); } },
                        ]}
                    />
                );
            })()}

            {/* 註釋浮窗：點選上標彈出，不跳頁 */}
            {activeFootnote && (
                <div
                    className="reading-footnote-overlay"
                    data-no-nav="true"
                    onClick={(e) => { e.stopPropagation(); setActiveFootnote(null); }}
                >
                    <div className="reading-footnote-popover" onClick={(e) => e.stopPropagation()}>
                        <div className="reading-footnote-popover-head">
                            <span className="reading-footnote-popover-label">註釋 {activeFootnote.label}</span>
                            <button
                                type="button"
                                className="reading-footnote-popover-close"
                                aria-label="關閉註釋"
                                onClick={() => setActiveFootnote(null)}
                            >
                                <X size={16} strokeWidth={1.8} />
                            </button>
                        </div>
                        <p className="reading-footnote-popover-text">{activeFootnote.text}</p>
                    </div>
                </div>
            )}

            {/* Bottom bar — mirrors header style */}
            <footer ref={footerRef} className="reading-footer">
                <div className="reading-footer-inner">
                    <div className="reading-footer-slider-row">
                        <button
                            className="reading-footer-text-btn"
                            onClick={() => handleNavChapterClick(Math.max(0, shownChapterIndex - 1))}
                            disabled={shownChapterIndex <= 0}
                        >
                            上一章
                        </button>
                        <div className="reading-footer-slider">
                            {(() => {
                                const currentVal = isPdf ? pdfCurrentPage : txtBookSliderValue;
                                const maxVal = isPdf ? Math.max(1, currentPageCount) : txtBookSliderMax;
                                const progressPct = maxVal > 1 ? ((currentVal - 1) / (maxVal - 1)) * 100 : 0;
                                return (
                                    <input
                                        type="range"
                                        className="reading-custom-slider"
                                        min={1}
                                        max={maxVal}
                                        step={isPdf ? 1 : 0.001}
                                        value={currentVal}
                                        onChange={(e) => handleNavPageSlider(Number(e.target.value))}
                                        aria-label={isPdf ? "跳轉頁碼" : "跳轉閱讀進度"}
                                        style={{ '--slider-progress': `${progressPct}%` } as React.CSSProperties}
                                    />
                                );
                            })()}
                        </div>
                        <button
                            className="reading-footer-text-btn"
                            onClick={() => handleNavChapterClick(Math.min(chapters.length - 1, shownChapterIndex + 1))}
                            disabled={shownChapterIndex >= chapters.length - 1}
                        >
                            下一章
                        </button>
                    </div>
                    <div className="reading-footer-actions">
                        <button
                            type="button"
                            className={`reading-footer-icon-btn ${autoAnnotate ? "is-active" : ""}`}
                            onClick={() => openAnnotationDialog("auto")}
                        >
                            <Bot size={22} strokeWidth={1.7} />
                            <span>自動批註</span>
                        </button>
                        <button
                            type="button"
                            className="reading-footer-icon-btn"
                            onClick={() => openAnnotationDialog("manual")}
                            disabled={generating || !companionId}
                        >
                            <PenLine size={22} strokeWidth={1.7} />
                            <span>請他批註</span>
                        </button>
                        {isPdf && (
                            <button
                                type="button"
                                className="reading-footer-icon-btn"
                                onClick={openPdfPrefetchDialog}
                                disabled={generating || !companionId}
                            >
                                <Rocket size={22} strokeWidth={1.7} />
                                <span>預批註</span>
                            </button>
                        )}
                        <button
                            type="button"
                            className="reading-footer-icon-btn"
                            onClick={openReadingSettings}
                        >
                            <Languages size={22} strokeWidth={1.7} />
                            <span>設定</span>
                        </button>
                    </div>
                </div>
            </footer>

            {!showChat && (
                <button
                    onClick={handleChatLaunchClick}
                    className="reading-chat-launch"
                    data-tucked={immersive && !isDragging ? "" : undefined}
                    aria-label="開啟聊天懸浮窗"
                    title="開啟聊天懸浮窗"
                    style={chatFloatingStyle}
                    onPointerDown={handleChatDragStart}
                    onPointerMove={handleChatDragMove}
                    onPointerUp={handleChatDragEnd}
                    onPointerCancel={handleChatDragEnd}
                >
                    {companion?.avatar ? (
                        <img src={companion.avatar} alt="" className="w-full h-full object-cover rounded-full" />
                    ) : (
                        <span className="ts-13">{firstChar(companion?.name) || "?"}</span>
                    )}
                </button>
            )}

            {showChat && (
                <div
                    data-tucked={immersive && !chatExpanded && !isDragging && !showCharPicker ? "" : undefined}
                    className={`reading-chat-float ${chatExpanded ? "reading-chat-float-expanded" : ""}${chatClosing ? " reading-chat-float--closing" : ""}`}
                    style={chatFloatingStyle}
                    onPointerDown={handleChatDragStart}
                    onPointerMove={handleChatDragMove}
                    onPointerUp={handleChatDragEnd}
                    onPointerCancel={handleChatDragEnd}
                >
                    {!chatExpanded ? (
                        <div className="reading-chat-float-compact">
                            <button
                                type="button"
                                onClick={() => {
                                    if (shouldIgnoreChatAction()) return;
                                    if (showCharPicker) { closeCharPicker(); return; }
                                    void refreshCompanionOptions();
                                    setShowCharPicker(true);
                                }}
                                className="reading-bottom-avatar"
                                aria-label="選擇陪讀角色"
                            >
                                {companion?.avatar ? (
                                    <img src={companion.avatar} alt="" className="w-full h-full object-cover rounded-full" />
                                ) : (
                                    <span className="ts-12">{firstChar(companion?.name) || "?"}</span>
                                )}
                            </button>
                            <button
                                type="button"
                                className="reading-chat-float-trigger"
                                onClick={() => {
                                    if (shouldIgnoreChatAction()) return;
                                    if (!companionId) {
                                        void refreshCompanionOptions();
                                        setShowCharPicker(true);
                                        return;
                                    }
                                    setChatExpanded(true);
                                    closeCharPicker();
                                }}
                            >
                                {companion ? `和${companion.name}討論該章節...` : "選擇陪讀角色"}
                                {chatMessages.length > 0 && <span className="ml-1 ts-11 text-[var(--c-icon-active)]">({chatMessages.length})</span>}
                            </button>
                            <button type="button" onClick={() => { if (shouldIgnoreChatAction()) return; handleCloseChat(); }} className="reading-chat-float-close" aria-label="關閉聊天懸浮窗"><ChevronRight size={16} strokeWidth={2} /></button>
                        </div>
                    ) : (
                        <>
                            <div className="reading-chat-float-header">
                                <div className="reading-bottom-avatar">
                                    {companion?.avatar ? (
                                        <img src={companion.avatar} alt="" className="w-full h-full object-cover rounded-full" />
                                    ) : (
                                        <span className="ts-12">{firstChar(companion?.name) || "?"}</span>
                                    )}
                                </div>
                                <div className="reading-chat-float-header-copy">
                                    <span className="reading-chat-float-title">和{companion?.name || "AI"}討論該章節</span>
                                    <span className="reading-chat-float-subtitle">按住這裡可以移動</span>
                                </div>
                                <button type="button" onClick={() => { if (shouldIgnoreChatAction()) return; setChatExpanded(false); }} className="reading-chat-float-close" aria-label="收起聊天視窗"><ChevronDown size={18} strokeWidth={2} /></button>
                                <button type="button" onClick={() => { if (shouldIgnoreChatAction()) return; handleCloseChat(); }} className="reading-chat-float-close" aria-label="關閉聊天懸浮窗"><Minus size={18} strokeWidth={2} /></button>
                            </div>
                            <div ref={chatListRef} className="reading-chat-float-body" onClick={() => {
                                if (activeMessageId || readingMessageMenu) closeReadingMessageMenu();
                                if (annotationMenu) setAnnotationMenu(null);
                            }} onScroll={() => {
                                if (readingMessageMenu) closeReadingMessageMenu();
                            }}>
                                {chatMessages.length === 0 && (
                                    <div className="text-center ts-13 text-[var(--c-icon)] py-6">和{companion?.name}聊聊這章內容吧</div>
                                )}
                                {chatMessages.map(msg => (
                                    <div key={msg.id} className="chat-msg-wrapper" data-role={msg.role}
                                        onPointerDown={(e) => { e.stopPropagation(); handleReadingMessagePointerDown(e, msg); }}
                                        onPointerUp={(e) => { e.stopPropagation(); cancelReadingMessageLongPress(); }}
                                        onPointerCancel={cancelReadingMessageLongPress}
                                        onPointerLeave={cancelReadingMessageLongPress}
                                        onPointerMove={handleReadingMessagePointerMove}
                                        onContextMenu={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            cancelReadingMessageLongPress();
                                            setAnnotationMenu(null);
                                            setActiveMessageId(msg.id);
                                            setReadingMessageMenu({ messageId: msg.id, x: e.clientX, y: e.clientY });
                                        }}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            if (readingMessageMenu && readingMessageMenu.messageId !== msg.id) closeReadingMessageMenu();
                                        }}
                                    >
                                        <div className={`chat-bubble-role-${msg.role} rounded-lg ${msg.mediaType && ["sticker", "red_packet", "transfer", "image", "location", "music_share", "xiaohongshu_note_share"].includes(msg.mediaType) ? "chat-bubble-media" : "max-w-[80%]"} break-words relative`}
                                            data-ui={msg.role === "user" ? "bubble-user" : "bubble-bot"}
                                            {...(activeMessageId === msg.id ? { "data-active": "" } : {})}>
                                            <MessageBubble
                                                msg={msg}
                                                charName={companion?.name}
                                                userName=""
                                                characterId={companionId || undefined}
                                                onUpdate={m => setChatMessages(prev => prev.map(p => p.id === m.id ? m : p))}
                                                defaultTranslationExpanded={defaultTranslationExpanded}
                                            />
                                        </div>
                                    </div>
                                ))}
                                {chatting && <div className="ts-13 text-[var(--c-icon)] py-1">{companion?.name} 正在思考...</div>}
                                {!chatting && chatError && chatMessages.at(-1)?.role === "user" && (
                                    <div className="ts-13 text-[var(--c-icon)] py-1 flex flex-wrap items-center justify-end gap-x-2" role="alert">
                                        <span>{chatError}</span>
                                        <button type="button" className="ui-bare-btn min-h-[36px] underline underline-offset-4" onClick={retryReply}>再試一次</button>
                                    </div>
                                )}
                            </div>
                            <div className="reading-chat-float-input" {...steadyTap}>
                                <input
                                    value={chatInput}
                                    onChange={e => setChatInput(e.target.value)}
                                    onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); handleSend(); } }}
                                    placeholder="輸入訊息..."
                                    className="ui-input flex-1"
                                    disabled={chatting}
                                />
                                <button
                                    onClick={handleSend}
                                    disabled={!chatInput.trim() || chatting}
                                    className="reading-chat-send-btn"
                                    aria-label="傳送"
                                ><SendHorizontal size={18} strokeWidth={1.8} /></button>
                            </div>
                        </>
                    )}
                </div>
            )}

            {activeReadingMenuMessage && readingMessageMenu && (
                <div
                    className="ctx-menu chat-floating-ctx-menu reading-chat-context-menu flex py-[6px] px-0"
                    data-role={activeReadingMenuMessage.role}
                    style={getReadingMessageMenuStyle(readingMessageMenu)}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => {
                            copyToClipboard(activeReadingMenuMessage.content);
                            closeReadingMessageMenu();
                        }}
                        className="ctx-menu-btn"
                    >複製</button>
                    <button
                        type="button"
                        onClick={() => handleEditDiscussMessageStart(activeReadingMenuMessage)}
                        className="ctx-menu-btn"
                    >編輯</button>
                    <button
                        type="button"
                        onClick={() => {
                            setDeleteTarget({ kind: "message", id: activeReadingMenuMessage.id });
                            closeReadingMessageMenu();
                        }}
                        className="ctx-menu-btn ctx-menu-btn-danger"
                    >刪除</button>
                </div>
            )}

            {deleteTarget && (
                <ConfirmDialog
                    title={deleteTarget.kind === "annotation" ? "刪除這則批註？" : "刪除這則共讀訊息？"}
                    message={deleteTarget.kind === "annotation" ? "只刪這 1 則批註，無法復原。自動批註不會再補寫這一段，想再看可以按「請他批註」。" : "只刪這 1 則訊息，無法復原。"}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={handleConfirmDelete}
                    onCancel={() => setDeleteTarget(null)}
                />
            )}

            {noteDelete && (() => {
                const total = noteDelete.items.length, his = noteDelete.items.some((item) => item.from === "his");
                const only = total === 1 ? marks.find((mark) => mark.id === noteDelete.items[0].id) : undefined;
                const thing = only?.kind === "bookmark" ? "這個書籤" : only && !only.content ? "這條劃線" : "這則批註";
                return (
                    <ConfirmDialog
                        title={total === 1 && !noteDelete.what ? `刪除${thing}？` : `刪除 ${total} 則？`}
                        message={[
                            noteDelete.what ? `${noteDelete.what} ${total} 則批註會一起刪掉，無法復原。` : total === 1 ? `只刪這 1 則${only?.color && only.content ? "，劃線也一起刪掉" : ""}，無法復原。` : `選到的 ${total} 則會一起刪掉，無法復原。`,
                            his ? "自動批註不會再補寫這幾段，想再看可以按「請他批註」。" : "",
                        ].filter(Boolean).join("")}
                        variant="danger"
                        confirmLabel="刪除"
                        cancelLabel="取消"
                        onConfirm={() => { void confirmNoteDelete(); }}
                        onCancel={() => setNoteDelete(null)}
                    />
                );
            })()}

            {compose && (
                <ContentDialog title={compose.id && marks.find((mark) => mark.id === compose.id)?.content ? "改批註" : "寫批註"} confirmLabel="儲存" cancelLabel="取消" onConfirm={() => { void saveCompose(); }} onCancel={() => setCompose(null)}>
                    <div className={markStyles.compose}>
                        <blockquote>{compose.quote}</blockquote>
                        <textarea className="ui-textarea" rows={5} aria-label="批註" placeholder="寫在書頁旁邊" value={compose.text} onChange={(event) => setCompose({ ...compose, text: event.target.value, error: undefined })} />
                        {compose.error && <p role="alert">{compose.error}</p>}
                    </div>
                </ContentDialog>
            )}

            {editingDiscussMessage && (
                <ContentDialog
                    title="編輯共讀訊息"
                    confirmLabel="儲存"
                    cancelLabel="取消"
                    onConfirm={handleSaveDiscussMessageEdit}
                    onCancel={() => {
                        setEditingDiscussMessage(null);
                        setEditingDiscussContent("");
                    }}
                >
                    <div className="reading-discuss-edit">
                        <textarea
                            className="ui-textarea reading-discuss-edit-textarea"
                            value={editingDiscussContent}
                            onChange={(event) => setEditingDiscussContent(event.target.value)}
                            rows={6}
                        />
                    </div>
                </ContentDialog>
            )}

            {annotationDialogMode && (
                <ContentDialog
                    title={annotationDialogMode === "manual" ? "請他批註" : autoAnnotate ? "關閉自動批註" : "開啟自動批註"}
                    confirmLabel={annotationDialogMode === "manual" ? "生成" : autoAnnotate ? "關閉" : "開啟"}
                    cancelLabel="取消"
                    onConfirm={() => { void handleAnnotationDialogConfirm(); }}
                    onCancel={() => setAnnotationDialogMode(null)}
                >
                    <div className="reading-settings-grid">
                        {annotationDialogMode === "auto" && autoAnnotate ? (
                            <>
                                <div className="reading-settings-inline-note">
                                    <span>目前狀態</span>
                                    <span>自動批註已開啟</span>
                                </div>
                                <div className="reading-settings-inline-note">
                                    <span>批註單位</span>
                                    <span>{annotationBatchSize}{isPdf ? " 頁" : " 段"}</span>
                                </div>
                            </>
                        ) : (
                            <>
                                <label className="reading-settings-label">
                                    <span>
                                        {annotationDialogMode === "manual"
                                            ? (isPdf
                                                ? `確認讓${companion?.name || "AI"}為接下來幾頁生成批註`
                                                : `確認讓${companion?.name || "AI"}為接下來幾個段落生成批註`)
                                            : (isPdf
                                                ? `開啟後，先生成目前頁所在批次；之後翻到新批次第一頁時自動生成批註`
                                                : `開啟後，先生成目前段落所在批次；之後翻到新批次第一頁時自動生成批註`)}
                                    </span>
                                    <input
                                        value={annotationBatchInput}
                                        onChange={(e) => setAnnotationBatchInput(plainDigits(e.target.value).replace(/[^\d]/g, ""))}
                                        className="ui-input num-field"
                                        inputMode="numeric"
                                    />
                                </label>
                                <div className="reading-settings-inline-note">
                                    <span>可填 1 到 {isPdf ? "30 頁" : "200 段"}</span>
                                    <span>預設 {isPdf ? "5 頁" : "50 段"}</span>
                                </div>
                            </>
                        )}
                    </div>
                </ContentDialog>
            )}
            {pdfPrefetchDialogOpen && (
                <ContentDialog
                    title="PDF 預批註"
                    confirmLabel="開始預批註"
                    cancelLabel="取消"
                    onConfirm={() => { void handlePdfManualPrefetch(); }}
                    onCancel={() => setPdfPrefetchDialogOpen(false)}
                >
                    <div className="reading-settings-grid">
                        <p className="reading-settings-inline-note">
                            <span>為指定頁碼範圍提前生成批註（先讀出文字再生成，翻到那裡就是現成的）。</span>
                        </p>
                        <div className="reading-settings-inline-note">
                            <span>起始頁</span>
                            <input
                                value={pdfPrefetchStartInput}
                                onChange={(e) => setPdfPrefetchStartInput(plainDigits(e.target.value).replace(/[^\d]/g, ""))}
                                className="ui-input num-field"
                                inputMode="numeric"
                            />
                        </div>
                        <div className="reading-settings-inline-note">
                            <span>結束頁</span>
                            <input
                                value={pdfPrefetchEndInput}
                                onChange={(e) => setPdfPrefetchEndInput(plainDigits(e.target.value).replace(/[^\d]/g, ""))}
                                className="ui-input num-field"
                                inputMode="numeric"
                            />
                        </div>
                        <p className="reading-settings-inline-note">
                            <span>目前第 {Math.max(1, pdfCurrentPage)} / {Math.max(1, pdfTotalPages)} 頁。一次最多 {MAX_MANUAL_PDF_PREFETCH_PAGES} 頁。</span>
                        </p>
                        {annotationError && (
                            <p className="reading-settings-inline-note" style={{ color: "var(--c-danger)" }}>
                                <span>{annotationError}</span>
                            </p>
                        )}
                    </div>
                </ContentDialog>
            )}
            {showReadingSettings && (
                <div className="modal-overlay modal-overlay-bottom reading-settings-overlay" data-ui="modal" onClick={closeReadingSettings}>
                <div className="modal-sheet" data-ui="modal-sheet" onClick={(e) => e.stopPropagation()}>
                    <div className="modal-header" data-ui="modal-header">
                        <button type="button" className="reading-settings-close" onClick={closeReadingSettings}>關閉</button>
                        <h3 className="modal-title">閱讀設定</h3>
                        <button type="button" className="reading-settings-done" onClick={handleReadingSettingsConfirm}>完成</button>
                    </div>
                    <div className="modal-body reading-settings-grid" data-ui="modal-body">
                        {!isPdf && (
                            <section className="reading-settings-group">
                                <div className="reading-settings-heading"><span>排版</span></div>
                                <ReadingLayoutControls value={appearance} scrolls={readingConfig.readingMode === "scroll"} onChange={(next) => onPreview({ ...appearance, ...next })} />
                            </section>
                        )}
                        <section className="reading-settings-group">
                        <div className="reading-settings-heading"><span>雙語翻譯</span></div>
                        <div className="reading-settings-inline-note">
                            <span>啟用閱讀雙語翻譯</span>
                            <Toggle
                                checked={bilingualTranslationEnabled}
                                onChange={(checked) => {
                                    const next = { ...readingConfig, bilingualTranslationEnabled: checked };
                                    setReadingConfig(next);
                                    saveReadingInteractionConfig(next);
                                }}
                            />
                        </div>
                        <div className="reading-settings-inline-note">
                            <span>摺疊中文譯文</span>
                            <Toggle
                                checked={readingConfig.collapseBilingualTranslation === true}
                                onChange={(checked) => {
                                    const next = { ...readingConfig, collapseBilingualTranslation: checked };
                                    setReadingConfig(next);
                                    saveReadingInteractionConfig(next);
                                }}
                            />
                        </div>
                        <div className="reading-settings-inline-note">
                            <span>說明</span>
                            <span>只翻譯 AI 討論訊息和 AI 批註，不翻書正文</span>
                        </div>
                        {bilingualTranslationEnabled && (
                            <div className="reading-settings-prompt">
                                <div className="reading-settings-prompt-head">
                                    <button type="button" className="reading-settings-fold" aria-expanded={showBilingualPrompt} onClick={() => setShowBilingualPrompt((open) => !open)}>
                                        {showBilingualPrompt ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                        <span>雙語提示詞</span>
                                    </button>
                                    {showBilingualPrompt && <button
                                        type="button"
                                        onClick={() => {
                                            const next = {
                                                ...readingConfig,
                                                bilingualTranslationPrompt: DEFAULT_READING_INTERACTION_CONFIG.bilingualTranslationPrompt,
                                            };
                                            setReadingConfig(next);
                                            saveReadingInteractionConfig(next);
                                        }}
                                    >
                                        恢復預設
                                    </button>}
                                </div>
                                {showBilingualPrompt && <textarea
                                    className="ui-input"
                                    rows={7}
                                    value={readingConfig.bilingualTranslationPrompt}
                                    onChange={(event) => {
                                        const next = { ...readingConfig, bilingualTranslationPrompt: event.target.value };
                                        setReadingConfig(next);
                                        saveReadingInteractionConfig(next);
                                    }}
                                />}
                            </div>
                        )}
                        </section>

                        {isPdf && (
                            <section className="reading-settings-group">
                                <div className="reading-settings-heading">
                                    <ZoomIn size={15} />
                                    <span>PDF 渲染</span>
                                </div>
                                <div className="reading-settings-toggle-row">
                                    <span className="reading-settings-toggle-label">預載入後續頁</span>
                                    <Toggle
                                        checked={pdfRenderDraft.pdfPreloadEnabled}
                                        onChange={(next) => setPdfRenderDraft((prev) => ({ ...prev, pdfPreloadEnabled: next }))}
                                    />
                                </div>
                                <p className="reading-settings-inline-note">
                                    <span>開啟後閱讀時會提前渲染目前頁之後的頁面，滾動更平滑；關閉則只渲染螢幕內的頁。</span>
                                </p>
                                <div className="reading-settings-inline-note">
                                    <span>頁面縮放率</span>
                                    <span>{Math.round(pdfRenderDraft.pdfZoom * 100)}%</span>
                                </div>
                                <input
                                    type="range"
                                    className="w-full my-1"
                                    min={0.5}
                                    max={2}
                                    step={0.05}
                                    value={pdfRenderDraft.pdfZoom}
                                    onChange={(e) => setPdfRenderDraft((prev) => ({ ...prev, pdfZoom: Number(e.target.value) }))}
                                />
                                <div className="reading-settings-inline-note">
                                    <span>一次渲染頁數（目前頁前後各幾頁）</span>
                                    <span>{pdfRenderDraft.pdfPreloadRadius} 頁</span>
                                </div>
                                <input
                                    type="range"
                                    className="w-full my-1"
                                    min={1}
                                    max={8}
                                    step={1}
                                    value={pdfRenderDraft.pdfPreloadRadius}
                                    onChange={(e) => setPdfRenderDraft((prev) => ({ ...prev, pdfPreloadRadius: Number(e.target.value) }))}
                                />
                                <p className="reading-settings-inline-note">
                                    <span>提示：一次渲染頁數過少時，滑動到未渲染的頁會反覆渲染，造成閃爍卡頓；調大並開啟預載入可緩解。縮放率調大後一頁更接近一屏。</span>
                                </p>
                            </section>
                        )}
                    </div>
                </div>
                </div>
            )}
            {showNavigationDialog && (
                <>
                    <div className="reading-nav-backdrop" onClick={() => setShowNavigationDialog(false)} />
                    <aside className="reading-nav-drawer">
                        <header className="reading-nav-header">
                            <div className={`${markStyles.tabs} reading-serif`} role="tablist">
                                {([["chapters", "目錄"], ["notes", "筆記"]] as const).map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={drawerTab === id} onClick={() => setDrawerTab(id)}>{label}</button>)}
                            </div>
                            <button type="button" className="reading-nav-close" onClick={() => setShowNavigationDialog(false)} aria-label="關閉">
                                <X size={18} strokeWidth={2} />
                            </button>
                        </header>
                        {drawerTab === "notes" && (
                            <ReadingNotesPanel annotations={bookNotes} marks={marks} chapters={chapters} read={readMap} isPdf={isPdf} userName={herName} onJump={jumpToNote} onDelete={(items, what) => setNoteDelete({ items, what })} />
                        )}
                        {drawerTab === "chapters" && <><div className="reading-nav-chapter-count">共{chapters.length}章</div>
                        <div
                            className="reading-nav-chapter-list"
                            ref={(list) => {
                                // 打開時停在正在讀的那一章
                                if (!list || list.dataset.placed) return;
                                list.dataset.placed = "1";
                                const now = list.querySelector<HTMLElement>(".is-active");
                                if (now) list.scrollTop += now.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 3;
                            }}
                        >
                            {chapters.map((chapter, index) => {
                                const charCount = chapter.paragraphs.reduce((sum, p) => sum + p.replace(/\s+/g, "").length, 0);
                                const pageLabel = isPdf && chapter.pageStart ? chapter.pageStart : null;
                                return (
                                    <button
                                        key={chapter.id}
                                        type="button"
                                        className={`reading-nav-chapter-item${index === shownChapterIndex ? " is-active" : ""}`}
                                        onClick={() => handleNavChapterClick(index)}
                                    >
                                        <div className="reading-nav-chapter-main">
                                            <span className="reading-nav-chapter-name">{chapter.title || `第${index + 1}章`}</span>
                                            <span className="reading-nav-chapter-meta">{charCount > 0 ? `${charCount}字` : ""}</span>
                                        </div>
                                        {pageLabel && <span className="reading-nav-chapter-page">{pageLabel}</span>}
                                    </button>
                                );
                            })}
                        </div></>}
                    </aside>
                </>
            )}
        </div>
    );
}
