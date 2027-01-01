"use client";

import { clipText } from "@/lib/clip-text";
import { copyText } from "@/lib/copy-text";
import { useState, useEffect, useRef, useSyncExternalStore, useMemo, useCallback, type ReactNode, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type CSSProperties } from "react";
import { getDebugChatState, getDebugPromptSnapshot, subscribeDebugChatState, subscribeDebugPromptSnapshot, type DebugPromptSnapshot } from "@/lib/debug-store";
import { previewPromptRequestSnapshot, ChatEngineError } from "@/lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "@/lib/group-chat-engine";
import { ChevronDown, FileText, LayoutGrid, PenLine, SlidersHorizontal, UserRound, X } from "lucide-react";
import {
    getFloatingDockState,
    subscribeFloatingDockState,
    expandFloatingDock,
    collapseFloatingDock,
    setFloatingDockAnchor,
    setActiveFloatingTool,
} from "@/lib/floating-dock-store";
import {
    previewMomentsPostPrompt,
    previewMomentsCommentPrompt,
    previewMomentsNPCPrompt,
    previewMomentsReplyPrompt,
    type MomentsPreviewResult,
} from "@/lib/moments-engine";
import { previewCalendarPromptPayload } from "@/lib/calendar-engine";
import { CHAT_APP_SETTINGS_UPDATED_EVENT, hydrateChatStorage, loadChatAppSettings, loadChatContacts, loadChatMessages, loadChatSessions, type ChatSession } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import { getAllPosts } from "@/lib/moments-storage";
import type { LLMMessage } from "@/lib/llm-prompt-assembler";
import { getWeekStartIso } from "@/lib/calendar-utils";
import { loadStorySessions, loadStoryMessages } from "@/lib/story-storage";
import { previewStoryPromptPayload } from "@/lib/story-engine";
import { loadVnSessions, loadVnHistory } from "@/lib/vn-storage";
import { previewVnPromptPayload } from "@/lib/vn-engine";
import { loadChatOfflineTurns } from "@/lib/chat-offline-storage";
import { buildOfflinePromptHistory } from "@/lib/offline-prompt-builder";
import { EXTRA_PROMPT_APPS, partNames, placeText, ROLE_LABELS, type ExtraPromptAppId } from "@/components/debug-prompt-registry";
import { hasOwnColors } from "@/components/quick-action-float";
import { recallPreviewNote } from "@/lib/prompt-preview-recall";
import { loadCachedThreadsPosts, loadThreadsReplies } from "@/lib/threads-client";
import { previewThreadsReplyPrompt } from "@/lib/threads-reply-engine";
import { isUserLetter, loadFutureLetters, previewLetterPrompt } from "@/lib/future-letters";
import { previewDreamPrompt } from "@/lib/dream-theatre";
import { dreamStoryTitle, isDreamStoryEnded, loadDreamStories, previewDreamStoryPrompt } from "@/lib/dream-story";
import { previewStrategyPrompt, type StrategyPreviewKind } from "@/lib/strategy-book";
import { loadBlackMarketSceneSessions } from "@/lib/black-market-storage";
import { previewBlackMarketScenePrompt } from "@/lib/black-market-scene-engine";
import { loadMixSessions } from "@/lib/mixology/storage";
import { previewMixPrompt } from "@/lib/mixology/engine";
import { previewCheckPhonePromptPayload } from "@/lib/checkphone-engine";
import { CHECKPHONE_APP_SPECS, type CheckPhoneAppId } from "@/lib/checkphone-config";
import { hydrateReadingStorage, loadBooks, loadChapters, loadAnnotations, loadMarks } from "@/lib/reading-storage";
import { previewReadingAnnotationPrompt, previewReadingDiscussPrompt } from "@/lib/reading-engine";
import { previewDwellingPromptPayload, type DwellingRefreshMode } from "@/lib/dwelling-engine";
import { loadDiaryEntries } from "@/lib/diary-entry-storage";
import { previewDiaryEntryPromptPayload } from "@/lib/diary-entry-engine";
import { fetchNoteWall, fetchNoteWallComments } from "@/lib/notewall-client";
import { previewNoteWallPromptPayload, type NoteWallReplyCandidate } from "@/lib/notewall-engine";
import { loadXiaohongshuState } from "@/lib/xiaohongshu-storage";
import { previewXiaohongshuPromptPayload } from "@/lib/xiaohongshu-engine";
import { loadCoCreateSession } from "@/lib/cocreate-storage";
import { previewCoCreatePromptPayload } from "@/lib/cocreate-engine";
import { previewShoppingPromptPayload } from "@/lib/shopping-engine";
import { previewInterviewMagazinePromptPayload } from "@/lib/interview-magazine-engine";
import { hydrateMapStorage, loadMapWorlds, getLatestSave } from "@/lib/map-storage";
import { previewAdventureCompanionPromptPayload } from "@/lib/map-rpg-engine";
import { resolveUserIdentity } from "@/lib/settings-storage";
import type { BookChapter } from "@/lib/reading-types";
import type { CoCreateMode } from "@/lib/cocreate-types";
import type { MapWorld, GameSave } from "@/lib/map-types";


type CoreDebugMode = "chat" | "group" | "moments" | "calendar" | "story" | "vn";
type DebugMode = CoreDebugMode | ExtraPromptAppId;
/** 不會想起記憶的；在場自己在內容裡寫明省略了哪一段 */
const NO_RECALL = new Set<string>(["shopping", "mixology"]);
/** 不用另外選角色的 */
const NO_CHARACTER = new Set<ExtraPromptAppId>(["shopping", "black_market", "mixology"]);

type UnifiedMessage = {
    role: string;
    content: string | import("@/lib/llm-prompt-assembler").LLMContentPart[];
    marker?: string;
    depth?: number;
    order?: number;
};

type PromptPreviewResult = {
    messages: UnifiedMessage[];
    characterName?: string;
    model: string;
    presetName: string;
    note?: string;
    /** 預覽不連線，想起的記憶可能跟實際不同；真的送出的那份沒有這句 */
    recallNote?: string;
};

/** 各引擎回來的樣子換成這裡顯示用的 */
const shown = (result: Omit<PromptPreviewResult, "messages"> & { messages: LLMMessage[] }): PromptPreviewResult => ({
    ...result,
    messages: result.messages.map(m => ({ role: m.role, content: m.content, marker: m._debugMeta?.marker, depth: m._debugMeta?.depth, order: m._debugMeta?.order })),
});
const shownSnapshot = (snapshot: DebugPromptSnapshot): PromptPreviewResult => ({ characterName: snapshot.characterName, model: snapshot.model, presetName: snapshot.presetName ?? "", messages: snapshot.messages.map(({ role, content, marker }) => ({ role, content, marker })) });

type Choice = { id: string; label: string };

/** 跟快捷操作「角色」那列一樣：標題在上，選的在下 */
function PickRow({ label, icon, value, options, empty, onChange }: { label: string; icon?: ReactNode; value: string; options: Choice[]; empty?: string; onChange: (value: string) => void }) {
    return (
        <label className="quick-action-select-wrap">
            <span>{icon ?? <SlidersHorizontal size={15} />}{label}</span>
            <div className="quick-action-select-shell">
                <select value={value} onChange={event => onChange(event.target.value)} disabled={options.length === 0}>
                    {options.length === 0 ? <option value="">{empty ?? "沒有可以選的"}</option> : null}
                    {options.length > 0 && !options.some(option => option.id === value) ? <option value={value}>還沒選</option> : null}
                    {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
                <ChevronDown size={16} />
            </div>
        </label>
    );
}

function TextRow({ label, value, placeholder, type, onChange }: { label: string; value: string; placeholder?: string; type?: string; onChange: (value: string) => void }) {
    return (
        <label className="quick-action-select-wrap">
            <span><PenLine size={15} />{label}</span>
            <div className="quick-action-select-shell">
                <input type={type ?? "text"} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} />
            </div>
        </label>
    );
}

/** 一段：收起時整塊都能按；展開後只有標題列能收起，選字不會關掉 */
function PromptBlock({ message, open, onToggle }: { message: UnifiedMessage; open: boolean; onToggle: () => void }) {
    const text = stringifyContent(message.content);
    const long = text.length > 60 || text.split("\n", 4).length > 3;
    const about = open ? [partNames(message.marker).join("、"), placeText(message.depth)].filter(Boolean).join("・") : "";
    return (
        <div className="pv-msg" data-open={open ? "" : undefined} onClick={open ? undefined : onToggle}>
            <button type="button" className="pv-msg-header" aria-expanded={open} onClick={event => { event.stopPropagation(); onToggle(); }}>
                <span className="pv-msg-role" data-role={message.role}>{ROLE_LABELS[message.role] ?? "其他"}</span>
                <small>{text.length.toLocaleString()} 字</small>
                <ChevronDown size={16} />
            </button>
            {open ? (
                <>
                    {about ? <p className="pv-note">{about}</p> : null}
                    <div className="pv-msg-body">{text}</div>
                </>
            ) : (
                <>
                    <div className="pv-msg-clip">{(text.length > 400 ? clipText(text, 400) : text).replace(/\n\s*\n/g, "\n")}</div>
                    {long ? <span className="pv-msg-more">看全文</span> : null}
                </>
            )}
        </div>
    );
}

type FloatingPosition = {
    left: number;
    top: number;
};

type FloatingDragState = FloatingPosition & {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    maxLeft: number;
    maxTop: number;
    moved: boolean;
};

function stringifyContent(content: UnifiedMessage["content"]): string {
    if (typeof content === "string") return content;
    return content.map(p => p.type === "text" ? p.text : "[圖片]").join("\n");
}

/** 整份一起複製：每段前面標第幾段、誰的，順序跟畫面一樣 */
export const promptCopyText = (messages: readonly UnifiedMessage[]): string => messages
    .map((message, idx) => `【第 ${idx + 1} 段，共 ${messages.length} 段｜${ROLE_LABELS[message.role] ?? "其他"}】\n${stringifyContent(message.content)}`).join("\n\n");

function isExtraPromptMode(mode: DebugMode): mode is ExtraPromptAppId {
    return EXTRA_PROMPT_APPS.some(app => app.id === mode);
}

export function DebugPromptPanel() {
    const chatState = useSyncExternalStore(subscribeDebugChatState, getDebugChatState, () => null);
    const promptSnapshot = useSyncExternalStore(subscribeDebugPromptSnapshot, getDebugPromptSnapshot, () => null);
    const [collapsed, setCollapsed] = useState(true);
    const [enabled, setEnabled] = useState(false);
    const [mode, setMode] = useState<DebugMode>("chat");
    const [appListOpen, setAppListOpen] = useState(false);
    const [result, setResult] = useState<PromptPreviewResult | null>(null);
    const isChatMode = mode === "chat" || mode === "group";
    const [floatingPosition, setFloatingPosition] = useState<FloatingPosition | null>(null);
    const [draggingFloatingButton, setDraggingFloatingButton] = useState(false);
    const [floatingDockEnabled, setFloatingDockEnabled] = useState(false);
    const [quickActionEnabled, setQuickActionEnabled] = useState(false);
    const dockState = useSyncExternalStore(subscribeFloatingDockState, getFloatingDockState, getFloatingDockState);
    const floatingDragRef = useRef<FloatingDragState | null>(null);
    const suppressFloatingClickRef = useRef(false);
    const [selectedChatSessionId, setSelectedChatSessionId] = useState("");
    const [followUpMode, setFollowUpMode] = useState(false);
    const [offlinePreviewMode, setOfflinePreviewMode] = useState(false);
    const [offlinePendingText, setOfflinePendingText] = useState("");

    // Moments state
    const [momentsType, setMomentsType] = useState<"post" | "comment" | "npc" | "reply">("post");
    const [selectedCharId, setSelectedCharId] = useState<string>("");
    const [selectedPostId, setSelectedPostId] = useState<string>("");

    // Calendar state
    const [calendarOwnerId, setCalendarOwnerId] = useState<string>("");
    const [calendarWeekStart, setCalendarWeekStart] = useState<string>(() => getWeekStartIso(new Date()));

    // Story state
    const [storyCharacterId, setStoryCharacterId] = useState<string>("");

    // VN state
    const [vnCharacterId, setVnCharacterId] = useState<string>("");

    // Extra app state
    const [extraAppId, setExtraAppId] = useState<ExtraPromptAppId>("checkphone");
    const [extraCharacterId, setExtraCharacterId] = useState<string>("");
    /** 後來加的幾個 App 共用：選了哪一篇、哪一場，和她要說的話 */
    const [extraItem, setExtraItem] = useState("");
    const [extraText, setExtraText] = useState("");
    const [checkPhoneAppId, setCheckPhoneAppId] = useState<CheckPhoneAppId | "manifest">("manifest");
    const [readingBookId, setReadingBookId] = useState<string>("");
    const [readingChapterIndex, setReadingChapterIndex] = useState<string>("");
    const [readingChapters, setReadingChapters] = useState<BookChapter[]>([]);
    /** 上面那份章節是哪一本書的 */
    const [chaptersBookId, setChaptersBookId] = useState("");
    const [readingStorageVersion, setReadingStorageVersion] = useState(0);
    const [readingMode, setReadingMode] = useState<"annotate" | "discuss">("annotate");
    const [dwellingMode, setDwellingMode] = useState<DwellingRefreshMode | "explore">("full");
    const [noteWallMode, setNoteWallMode] = useState<"note" | "reply">("note");
    const [xiaohongshuMode, setXiaohongshuMode] = useState<"activity" | "reaction" | "comment" | "mention">("activity");
    const [coCreateMode, setCoCreateMode] = useState<CoCreateMode>("write");
    const [shoppingMode, setShoppingMode] = useState<"catalog" | "search">("catalog");
    const [shoppingQuery, setShoppingQuery] = useState("禮物");
    const [interviewMode, setInterviewMode] = useState<"opening" | "host" | "answer" | "article">("opening");
    const [interviewTheme, setInterviewTheme] = useState("一次關於在場的採訪");
    const [adventureWorldId, setAdventureWorldId] = useState<string>("");
    const [adventureStorageVersion, setAdventureStorageVersion] = useState(0);
    const [adventureInstructionMode, setAdventureInstructionMode] = useState<"turn" | "exit">("turn");

    // Shared
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    /** 按了「複製全部」之後短暫顯示的字 */
    const [copied, setCopied] = useState("");
    const [expandedIdx, setExpandedIdx] = useState<Set<number>>(new Set());
    const scrollRef = useRef<HTMLDivElement>(null);
    const resultsRef = useRef<HTMLDivElement>(null);
    /** 展開的一段很長、標題列已經捲到上面看不到了：哪一段 */
    const [insideIdx, setInsideIdx] = useState<number | null>(null);
    const blockAt = (idx: number) => resultsRef.current?.querySelectorAll<HTMLElement>(".pv-msg")[idx];
    function trackInside() {
        const top = scrollRef.current?.scrollTop ?? 0;
        const at = [...(resultsRef.current?.querySelectorAll<HTMLElement>(".pv-msg") ?? [])].findIndex(el => el.offsetTop + 30 < top && el.offsetTop + el.offsetHeight - 60 > top);
        setInsideIdx(at >= 0 && expandedIdx.has(at) ? at : null);
    }
    /** 從中間收起：停在那一段的標題，不會跳到別的地方 */
    function closeInside(idx: number) {
        const top = blockAt(idx)?.offsetTop ?? 0;
        toggleExpand(idx);
        setInsideIdx(null);
        requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, top); });
    }
    // 聊天儲存是非同步水合的：面板可能在水合完成前就算出空的會話列表，
    // 之後不點進聊天室依賴不變化，列表永遠是空的。這裡等水合完成後主動重新整理一次。
    const [sessionsVersion, setSessionsVersion] = useState(0);
    useEffect(() => {
        let cancelled = false;
        void hydrateChatStorage().then(() => {
            if (!cancelled) setSessionsVersion(v => v + 1);
        });
        return () => { cancelled = true; };
    }, []);
    const allChatOptions = useMemo(() => {
        if (typeof window === "undefined") return [] as { session: ChatSession; label: string }[];
        const sessions = loadChatSessions();
        const chars = loadCharacters();
        const charNameById = new Map(chars.map(c => [c.id, c.name]));
        // 不列出已刪除角色的殘留單聊，也不列出沒有任何有效角色的空群聊。
        return sessions
            .filter(session => session.isGroup
                ? (session.participantIds || []).some(id => charNameById.has(id))
                : charNameById.has(session.contactId))
            .map(session => {
                if (session.isGroup) {
                    const fallbackName = (session.participantIds || [])
                        .map(id => charNameById.get(id))
                        .filter(Boolean)
                        .slice(0, 3)
                        .join("、");
                    return {
                        session,
                        label: session.groupName || fallbackName || "未命名群聊",
                    };
                }
                return {
                    session,
                    label: charNameById.get(session.contactId) || session.alias || session.contactId,
                };
            });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, chatState?.session?.id, sessionsVersion, collapsed]);
    const chatSessionOptions = allChatOptions.filter(option => Boolean(option.session.isGroup) === (mode === "group"));
    const activeChatSession = chatSessionOptions.find(option => option.session.id === selectedChatSessionId)?.session ?? null;
    /** 這個聊天最近真的送出去的那一次；沒有就是 null */
    const lastSent = (() => {
        if (!isChatMode || !activeChatSession || !promptSnapshot || promptSnapshot.sessionId !== activeChatSession.id) return null;
        const tags = [promptSnapshot.appId, ...(promptSnapshot.appTags ?? [])];
        return tags.includes("chat") || tags.includes("group_chat") ? promptSnapshot : null;
    })();

    /** 每次換選項、每次預覽都換一號：慢回來的上一份不放進現在這一頁 */
    const previewTurnRef = useRef(0);
    const beginPreview = () => {
        const turn = ++previewTurnRef.current;
        setError(null);
        setLoading(true);
        return () => turn === previewTurnRef.current;
    };
    // 打給某個聊天的字，換聊天就清掉
    useEffect(() => { setOfflinePendingText(""); }, [activeChatSession?.id]);

    // 換了對象就清掉；聊天先放最近真的送出的那一次。
    // 只在換對象、打開時放：背景又送了別的，正在看的這份不換掉、也不跳回最上面
    useEffect(() => {
        previewTurnRef.current += 1;
        setLoading(false);
        setResult(!collapsed && lastSent ? shownSnapshot(lastSent) : null);
        setError(null);
        setExpandedIdx(new Set());
        setInsideIdx(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        activeChatSession?.id, mode, readingMode, selectedCharId, selectedPostId, momentsType, calendarOwnerId, calendarWeekStart, storyCharacterId, vnCharacterId, collapsed, followUpMode, offlinePreviewMode,
        extraCharacterId, extraItem, checkPhoneAppId, readingBookId, readingChapterIndex, dwellingMode, noteWallMode, xiaohongshuMode, coCreateMode, shoppingMode, interviewMode, adventureWorldId, adventureInstructionMode,
    ]);

    useEffect(() => {
        if (selectedChatSessionId && chatSessionOptions.some(option => option.session.id === selectedChatSessionId)) return;
        const nextSessionId = chatSessionOptions.find(option => option.session.id === chatState?.session?.id)?.session.id
            ?? chatSessionOptions[0]?.session.id
            ?? "";
        if (nextSessionId !== selectedChatSessionId) setSelectedChatSessionId(nextSessionId);
    }, [chatSessionOptions, chatState?.session?.id, selectedChatSessionId]);

    const handleClosePanel = useCallback(() => {
        setCollapsed(true);
        if (floatingDockEnabled) {
            collapseFloatingDock();
        }
    }, [floatingDockEnabled]);

    useEffect(() => {
        const syncEnabled = (event?: Event) => {
            const detail = (event as CustomEvent | undefined)?.detail;
            const settings = loadChatAppSettings();
            const nextEnabled = typeof detail?.promptViewerEnabled === "boolean"
                ? detail.promptViewerEnabled
                : settings.promptViewerEnabled === true;
            setEnabled(nextEnabled);
            setQuickActionEnabled(typeof detail?.quickActionEnabled === "boolean" ? detail.quickActionEnabled : settings.quickActionEnabled === true);
            setFloatingDockEnabled(typeof detail?.floatingDockEnabled === "boolean" ? detail.floatingDockEnabled : settings.floatingDockEnabled === true);
            if (!nextEnabled) setCollapsed(true);
        };
        syncEnabled();
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnabled);
        return () => window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnabled);
    }, []);

    useEffect(() => {
        if (collapsed) return;
        const handlePointerDown = (event: PointerEvent) => {
            const panel = document.querySelector(".pv-panel");
            const floatBtn = (event.target as HTMLElement | null)?.closest(".prompt-viewer-float-button");
            if (floatBtn) return;
            if (panel && !panel.contains(event.target as Node)) {
                handleClosePanel();
            }
        };
        document.addEventListener("pointerdown", handlePointerDown);
        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, [collapsed, handleClosePanel]);

    const displayMessages = result?.messages ?? [];

    /** 只組不送：等的時候換了頁、換了人，慢回來的不放進來 */
    async function runPreview(build: () => Promise<PromptPreviewResult>) {
        const current = beginPreview();
        try {
            const next = await build();
            if (!current()) return;
            setResult({ ...next, recallNote: NO_RECALL.has(mode) || (mode === "interview" && interviewMode !== "answer") ? "" : recallPreviewNote() });
            setExpandedIdx(new Set());
            setInsideIdx(null);
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            if (!current()) return;
            setResult(null);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (current()) setLoading(false);
        }
    }

    async function buildChat(session: ChatSession): Promise<PromptPreviewResult> {
        if (offlinePreviewMode) {
            // 線下模式：歷史來自「線下輪次」，與 chat-room 真實線下生成完全一致（appTags 帶 offline）。
            // 空歷史也允許預覽：看的就是首條線下訊息發出前的完整提示詞
            const offlineHistory = buildOfflinePromptHistory(session, loadChatOfflineTurns(session.id), offlinePendingText);
            return shownSnapshot(session.isGroup
                ? await previewGroupPromptRequestSnapshot(session, offlineHistory, { appTags: ["group_chat", "offline"], excludeOfflineSessionId: session.id, disableTools: true })
                : await previewPromptRequestSnapshot(session, offlineHistory, { appTags: ["chat", "offline"], excludeOfflineSessionId: session.id }));
        }
        const latestMessages = loadChatMessages(session.id);
        return shownSnapshot(session.isGroup
            ? await previewGroupPromptRequestSnapshot(session, latestMessages, { paceMarks: true })
            : await previewPromptRequestSnapshot(session, latestMessages, followUpMode
                ? { followUpAuto: true, appTags: ["chat", "text", "followup"], paceMarks: true }
                : { appTags: ["chat", "text"], paceMarks: true }));
    }

    async function buildStory(): Promise<PromptPreviewResult> {
        const session = loadStorySessions().find(s => s.characterId === storyCharacterId);
        const history = session ? loadStoryMessages(session.id) : [];
        return shown(await previewStoryPromptPayload(storyCharacterId, history, { sessionContextExcludedTags: session?.contextExcludedTags }));
    }

    async function buildVn(): Promise<PromptPreviewResult> {
        const session = loadVnSessions().find(s => s.characterId === vnCharacterId);
        const history = session ? loadVnHistory(session.id, session.activeChapterIndex) : [];
        return shown(await previewVnPromptPayload(vnCharacterId, history));
    }

    async function buildMoments(): Promise<PromptPreviewResult> {
        if (momentsType !== "post" && !selectedPostId) throw new Error("先選一則貼文");
        const found: MomentsPreviewResult | null = momentsType === "post" ? await previewMomentsPostPrompt(selectedCharId)
            : momentsType === "comment" ? await previewMomentsCommentPrompt(selectedCharId, selectedPostId)
                : momentsType === "npc" ? await previewMomentsNPCPrompt(selectedCharId, selectedPostId)
                    : await previewMomentsReplyPrompt(selectedCharId, selectedPostId);
        if (!found) throw new Error("看不了，檢查這個角色有沒有設定 API 和預設");
        return shown(found);
    }

    async function buildExtra(): Promise<PromptPreviewResult> {
        let result: Omit<PromptPreviewResult, "messages"> & { messages: LLMMessage[] };
        if (extraAppId === "checkphone") {
            result = await previewCheckPhonePromptPayload(extraCharacterId, checkPhoneAppId);
        } else if (extraAppId === "reading") {
            const book = loadBooks().find(item => item.id === readingBookId);
            const chapter = chaptersBookId === readingBookId ? readingChapters.find(item => String(item.index) === readingChapterIndex) : undefined;
            if (!book || !chapter) throw new Error(book && chaptersBookId !== readingBookId ? "這本書的章節還沒讀好，等一下再按" : "請先選擇書籍與章節");
            const annotations = await loadAnnotations(book.id, chapter.index);
            // 她自己劃的、寫的也會一起送，預覽才看得到一樣的
            const marks = await loadMarks(book.id);
            if (readingMode === "discuss") {
                const session = chatSessionOptions.find(option => !option.session.isGroup && option.session.contactId === extraCharacterId)?.session;
                if (!session) throw new Error("沒有找到這個角色的聊天會話，無法預覽閱讀對話");
                result = await previewReadingDiscussPrompt(session, book, {
                    chapterTitle: chapter.title,
                    chapterContent: [
                        "當前閱讀中心：整章",
                        "本次上下文範圍：整章",
                        "",
                        chapter.paragraphs.map((paragraph, index) => `[${index + 1}] ${paragraph}`).join("\n\n"),
                    ].join("\n"),
                    annotations,
                    paragraphIndexes: chapter.paragraphs.map((_, index) => index),
                    marks,
                    focusChapterIndex: chapter.index,
                }, extraCharacterId);
            } else {
                result = await previewReadingAnnotationPrompt(book, chapter, annotations, extraCharacterId, marks);
            }
        } else if (extraAppId === "dwelling") {
            result = await previewDwellingPromptPayload(extraCharacterId, dwellingMode);
        } else if (extraAppId === "diary") {
            const entries = loadDiaryEntries().filter(entry => entry.characterId === extraCharacterId);
            result = await previewDiaryEntryPromptPayload(extraCharacterId, entries);
        } else if (extraAppId === "notewall") {
            const wall = await fetchNoteWall().catch(() => ({ notes: [] }));
            const candidates: NoteWallReplyCandidate[] = noteWallMode === "reply"
                ? await Promise.all(wall.notes.slice(0, 5).map(async note => ({
                    note,
                    comments: await fetchNoteWallComments(note.id).catch(() => []),
                })))
                : [];
            result = await previewNoteWallPromptPayload(extraCharacterId, noteWallMode, wall.notes, candidates);
        } else if (extraAppId === "xiaohongshu") {
            const state = loadXiaohongshuState();
            result = await previewXiaohongshuPromptPayload(extraCharacterId, xiaohongshuMode, state.notes, state.settings);
        } else if (extraAppId === "cocreate") {
            const session = loadCoCreateSession(extraCharacterId, true);
            result = await previewCoCreatePromptPayload(session, coCreateMode);
        } else if (extraAppId === "shopping") {
            result = await previewShoppingPromptPayload(shoppingMode, { query: shoppingQuery });
        } else if (extraAppId === "interview") {
            result = await previewInterviewMagazinePromptPayload({
                theme: interviewTheme,
                characterIds: [extraCharacterId],
                mode: interviewMode,
                transcript: [],
            });
        } else if (extraAppId === "threads") {
            const post = loadCachedThreadsPosts().find(item => item.id === extraItem);
            if (!post) throw new Error("先選一篇貼文");
            result = await previewThreadsReplyPrompt(post, extraCharacterId, loadThreadsReplies());
        } else if (extraAppId === "letters") {
            const replyTo = loadFutureLetters().find(letter => letter.id === extraItem);
            result = await previewLetterPrompt(extraCharacterId, replyTo ? { replyTo } : { note: extraText });
        } else if (extraAppId === "dreams") {
            result = extraItem === "inner" || extraItem === "action"
                ? await previewDreamPrompt(extraCharacterId, extraItem)
                : await previewDreamStoryPrompt(extraCharacterId, loadDreamStories().find(story => story.id === extraItem), extraText);
        } else if (extraAppId === "strategy") {
            result = await previewStrategyPrompt(extraCharacterId, extraItem as StrategyPreviewKind, extraText);
        } else if (extraAppId === "black_market") {
            if (!extraItem) throw new Error("先選一場還沒演完的小劇場");
            result = await previewBlackMarketScenePrompt(extraItem, extraText);
        } else if (extraAppId === "mixology") {
            if (!extraItem) throw new Error("先選一局");
            result = previewMixPrompt(extraItem, extraText);
        } else {
            if (!selectedAdventureSave) throw new Error("請先選擇一個有存檔的冒險世界");
            const agent = selectedAdventureSave.agents.find(item => item.characterId === extraCharacterId);
            const sharedUserIdentity = selectedAdventureSave.agents.length > 1 ? resolveUserIdentity(undefined, "adventure") : undefined;
            result = await previewAdventureCompanionPromptPayload(
                extraCharacterId,
                selectedAdventureSave.streamLog,
                sharedUserIdentity,
                agent?.affinity,
                adventureInstructionMode === "exit"
                    ? { instruction: "{{user}}剛才決定離開當前事件，不再繼續。請以你的身份回應{{user}}的離開：你會說什麼、有什麼反應、接下來是否跟隨/挽留/沉默旁觀。" }
                    : undefined,
            );
        }
        return shown(result);
    }

    // ── Expand/Collapse ──
    function toggleExpand(idx: number) {
        setExpandedIdx(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    }
    function expandAll() { setExpandedIdx(new Set(displayMessages.map((_, i) => i))); }
    function collapseAll() { setExpandedIdx(new Set()); }
    async function copyAll() {
        const done = await copyText(promptCopyText(displayMessages));
        setCopied(done ? "已複製" : "沒複製到");
        setTimeout(() => setCopied(""), 1600);
    }
    const allMessagesExpanded = displayMessages.length > 0 && expandedIdx.size === displayMessages.length;

    function clampFloatingPosition(value: number, max: number): number {
        return Math.min(Math.max(value, 12), max);
    }

    function getFloatingButtonBounds(button: HTMLButtonElement, currentPos: FloatingPosition | null) {
        const parent = button.offsetParent instanceof HTMLElement ? button.offsetParent : null;
        const parentRect = parent?.getBoundingClientRect() ?? {
            left: 0,
            top: 0,
            width: window.innerWidth,
            height: window.innerHeight,
        };
        // 始終使用未變換的純淨佈局座標：優先使用 state 中的位置，若初始未拖拽則取 offsetLeft / offsetTop（不受 CSS transform 影響）
        const left = currentPos ? currentPos.left : button.offsetLeft;
        const top = currentPos ? currentPos.top : button.offsetTop;
        return {
            left,
            top,
            maxLeft: Math.max(12, parentRect.width - 56 - 12),
            maxTop: Math.max(12, parentRect.height - 56 - 12),
            parentWidth: parentRect.width,
            parentHeight: parentRect.height,
        };
    }

    function handleFloatingPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
        const isDual = floatingDockEnabled && quickActionEnabled && enabled;
        const isPromptPrimary = !isDual || dockState.primaryTool === "prompt-viewer";
        if (dockState.isExpanded || (isDual && !isPromptPrimary)) {
            // 雙球模式下且並非當前停靠主球，或處於展開挑選態時，不接受拖拽
            return;
        }
        event.stopPropagation();
        const button = event.currentTarget;
        const anchor = isDual ? dockState.anchorPosition : null;
        const bounds = getFloatingButtonBounds(button, (isDual && anchor) ? anchor : floatingPosition);
        // 手指拖完不會補點擊，上一次拖曳留下的「忽略下一次點擊」要在新的一次按下時清掉
        suppressFloatingClickRef.current = false;
        floatingDragRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            left: bounds.left,
            top: bounds.top,
            maxLeft: bounds.maxLeft,
            maxTop: bounds.maxTop,
            moved: false,
        };
        // 不在 pointerDown 立即 setDraggingFloatingButton(true)，避免普通點選時瞬間取消 is-docked 產生動畫抖動
        button.setPointerCapture(event.pointerId);
    }

    function handleFloatingPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
        const drag = floatingDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const deltaX = event.clientX - drag.startClientX;
        const deltaY = event.clientY - drag.startClientY;
        if (!drag.moved) {
            // 超過 3px 移動閾值才判定為拖拽，杜絕手指/滑鼠微小震顫把貼邊位移寫入 floatingPosition
            if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
                drag.moved = true;
                setDraggingFloatingButton(true);
            } else {
                return;
            }
        }
        setFloatingPosition({
            left: clampFloatingPosition(drag.left + deltaX, drag.maxLeft),
            top: clampFloatingPosition(drag.top + deltaY, drag.maxTop),
        });
    }

    function handleFloatingPointerEnd(event: ReactPointerEvent<HTMLButtonElement>) {
        const drag = floatingDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        if (drag.moved) {
            suppressFloatingClickRef.current = true;
            if (floatingDockEnabled) {
                const bounds = getFloatingButtonBounds(event.currentTarget, floatingPosition);
                const midX = bounds.parentWidth / 2;
                const currentX = drag.left + (event.clientX - drag.startClientX);
                const currentTop = drag.top + (event.clientY - drag.startClientY);
                const isLeft = currentX < midX;
                const snappedLeft = isLeft ? 18 : Math.max(18, bounds.parentWidth - 56 - 18);
                const snappedTop = clampFloatingPosition(currentTop, bounds.maxTop);
                const newPos = { left: snappedLeft, top: snappedTop };
                setFloatingPosition(newPos);
                setFloatingDockAnchor({ ...newPos, dockSide: isLeft ? "left" : "right" });
                if (collapsed) {
                    collapseFloatingDock();
                }
            }
        }

        floatingDragRef.current = null;
        setDraggingFloatingButton(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    }

    function handleFloatingButtonClick(event: ReactMouseEvent<HTMLButtonElement>) {
        event.stopPropagation();
        if (suppressFloatingClickRef.current) {
            suppressFloatingClickRef.current = false;
            return;
        }
        if (!collapsed) {
            handleClosePanel();
            return;
        }
        if (floatingDockEnabled) {
            const isDual = quickActionEnabled && enabled;
            const isPromptPrimary = !isDual || dockState.primaryTool === "prompt-viewer";
            // Dual-ball mode: if currently docked as primary and not expanded, clicking expands both balls!
            if (isDual && isPromptPrimary && dockState.isDocked && !dockState.isExpanded) {
                expandFloatingDock();
                return;
            }
            setActiveFloatingTool("prompt-viewer");
        }
        setCollapsed(false);
    }

    function handleModeChange(nextMode: DebugMode) {
        if (isExtraPromptMode(nextMode)) {
            setExtraAppId(nextMode);
            setExtraItem("");
            setExtraText("");
        }
        setMode(nextMode);
        setAppListOpen(false);
    }

    const totalChars = displayMessages.reduce((sum, m) => sum + stringifyContent(m.content).length, 0);

    const debugTabs: [DebugMode, string][] = [
        ["chat", "私聊"],
        ["group", "群聊"],
        ["moments", "朋友圈"],
        ["calendar", "日曆"],
        ["story", "劇情"],
        ["vn", "漫卷"],
        ...EXTRA_PROMPT_APPS.map(app => [app.id, app.label] as [DebugMode, string]),
    ];

    // ── Character/Post options for moments (memoized) ──
    const charOptions = useMemo(() => {
        if (typeof window === "undefined") return [];
        const contacts = loadChatContacts();
        const chars = loadCharacters();
        const map = new Map<string, string>();
        contacts.forEach(c => {
            const name = chars.find(ch => ch.id === c.characterId)?.name;
            if (name) map.set(c.characterId, name);
        });
        chars.forEach(c => map.set(c.id, c.name));
        return orderCharacters(Array.from(map.entries()).map(([id, name]) => ({ id, name })));
    }, []);

    const readingBookOptions = useMemo(() => {
        if (typeof window === "undefined") return [];
        return loadBooks().map(book => ({ id: book.id, title: book.title }));
    }, [enabled, extraAppId, readingStorageVersion]);

    const adventureWorldOptions = useMemo(() => {
        if (typeof window === "undefined") return [] as MapWorld[];
        return loadMapWorlds().filter(world => world.status !== "generating");
    }, [enabled, extraAppId, adventureStorageVersion]);
    const selectedAdventureWorld = adventureWorldOptions.find(world => world.id === adventureWorldId) ?? null;
    const selectedAdventureSave: GameSave | null = useMemo(
        () => selectedAdventureWorld ? getLatestSave(selectedAdventureWorld.id) : null,
        [selectedAdventureWorld, adventureStorageVersion],
    );

    const postOptions = useMemo(() => {
        if (typeof window === "undefined") return [];
        const posts = getAllPosts();
        const chars = loadCharacters();
        return posts.slice(0, 30).map(p => {
            const authorName = p.authorType === "user" ? "我" : (chars.find(c => c.id === p.authorId)?.name ?? "其他人");
            return { id: p.id, label: `${authorName}：${clipText(p.content.replace(/\s+/g, " "), 30)}` };
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [momentsType]);

    /** 後來加的幾個 App 可以挑的那一欄 */
    const extraItems: { label: string; empty?: string; options: Choice[] } | null = useMemo(() => {
        if (collapsed) return null;
        const short = (text: string) => clipText(text.replace(/\s+/g, " ").trim(), 24);
        if (extraAppId === "threads") return { label: "貼文", empty: "還沒有讀到貼文", options: loadCachedThreadsPosts().slice(0, 30).map(post => ({ id: post.id, label: short(post.text ?? "") || "只有圖片或影片" })) };
        if (extraAppId === "letters") return { label: "哪一種", options: [{ id: "write", label: "他寫一封信給你" }, ...loadFutureLetters().filter(letter => letter.characterId === extraCharacterId && isUserLetter(letter)).slice(-20).reverse().map(letter => ({ id: letter.id, label: `回你的信：${short(letter.body)}` }))] };
        if (extraAppId === "dreams") return { label: "哪一種", options: [{ id: "inner", label: "偷看一場夢（內心）" }, { id: "action", label: "偷看一場夢（動作）" }, { id: "new", label: "寫一場新的夢" }, ...loadDreamStories().filter(story => story.characterId === extraCharacterId && !isDreamStoryEnded(story)).slice(0, 20).map(story => ({ id: story.id, label: `接著寫：${dreamStoryTitle(story)}` }))] };
        if (extraAppId === "strategy") return { label: "哪一種", options: [{ id: "novel", label: "開一局小說" }, { id: "world", label: "開一局遊戲世界" }, { id: "quiz", label: "請他幫忙出一題" }, { id: "next", label: "接著玩最近那一局" }] };
        if (extraAppId === "black_market") return { label: "小劇場", empty: "沒有還沒演完的小劇場", options: loadBlackMarketSceneSessions().filter(session => session.status === "active").map(session => ({ id: session.id, label: `${session.title}・${session.characterName}` })) };
        if (extraAppId === "mixology") return { label: "哪一局", empty: "還沒有開過局", options: loadMixSessions().slice(0, 30).map(session => ({ id: session.id, label: `${session.recipe.name}・${session.charName}` })) };
        return null;
    }, [collapsed, extraAppId, extraCharacterId]);
    useEffect(() => {
        if (extraItems && !extraItems.options.some(option => option.id === extraItem)) setExtraItem(extraItems.options[0]?.id ?? "");
    }, [extraItems, extraItem]);

    useEffect(() => {
        const first = charOptions[0]?.id;
        if (!first) return;
        if (!calendarOwnerId) setCalendarOwnerId(first);
        if (!selectedCharId) setSelectedCharId(first);
        if (!storyCharacterId) setStoryCharacterId(first);
        if (!vnCharacterId) setVnCharacterId(first);
    }, [calendarOwnerId, selectedCharId, storyCharacterId, vnCharacterId, charOptions]);

    useEffect(() => {
        if (extraCharacterId || charOptions.length === 0) return;
        setExtraCharacterId(charOptions[0].id);
    }, [extraCharacterId, charOptions]);

    useEffect(() => {
        if (extraAppId !== "reading") return;
        let cancelled = false;
        hydrateReadingStorage().then(() => {
            if (!cancelled) setReadingStorageVersion(version => version + 1);
        }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [extraAppId]);

    useEffect(() => {
        if (readingBookId || readingBookOptions.length === 0) return;
        setReadingBookId(readingBookOptions[0].id);
    }, [readingBookId, readingBookOptions]);

    useEffect(() => {
        let cancelled = false;
        if (!readingBookId) {
            setReadingChapters([]);
            setReadingChapterIndex("");
            return;
        }
        loadChapters(readingBookId).then(chapters => {
            if (cancelled) return;
            setReadingChapters(chapters);
            setChaptersBookId(readingBookId);
            const currentExists = readingChapterIndex && chapters.some(chapter => String(chapter.index) === readingChapterIndex);
            if (!currentExists) setReadingChapterIndex(chapters[0] ? String(chapters[0].index) : "");
        }).catch(() => {
            if (cancelled) return;
            setReadingChapters([]);
            setReadingChapterIndex("");
        });
        return () => { cancelled = true; };
    }, [readingBookId, readingChapterIndex]);

    useEffect(() => {
        if (extraAppId !== "adventure") return;
        let cancelled = false;
        hydrateMapStorage().then(() => {
            if (!cancelled) setAdventureStorageVersion(version => version + 1);
        }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [extraAppId]);

    useEffect(() => {
        if (adventureWorldId || adventureWorldOptions.length === 0) return;
        setAdventureWorldId(adventureWorldOptions[0].id);
    }, [adventureWorldId, adventureWorldOptions]);

    if (!enabled) return null;

    const isPanelOpen = !collapsed;
    // 打開時不放懸浮球：會蓋到字，右上角就能關
    const showFloatingButton = collapsed;
    const isDual = floatingDockEnabled && quickActionEnabled && enabled;
    const isPromptPrimary = !isDual || dockState.primaryTool === "prompt-viewer";

    const isHiddenBehind = isDual && !isPromptPrimary && !isPanelOpen && !dockState.isExpanded;
    const isDocked = floatingDockEnabled && !isPanelOpen && (
        isPromptPrimary
            ? (dockState.isDocked && !draggingFloatingButton)
            : false
    );
    const isExpanded = floatingDockEnabled && !isPanelOpen && dockState.isExpanded;
    const isPaired = isDual && !isPromptPrimary && !isPanelOpen && dockState.isExpanded;
    const anchor = isDual ? dockState.anchorPosition : null;
    const dockSide = dockState.dockSide;

    const buttonClass = [
        "prompt-viewer-float-button",
        isHiddenBehind ? "is-hidden-behind" : "",
        isDocked ? "is-docked" : "",
        isPanelOpen ? "is-open" : "",
        isExpanded ? "is-expanded" : "",
        isPaired ? "is-paired" : "",
    ].filter(Boolean).join(" ");

    let buttonStyle: CSSProperties | undefined;
    if (draggingFloatingButton && floatingPosition) {
        buttonStyle = { left: floatingPosition.left, top: floatingPosition.top };
    } else if (isDual && anchor) {
        buttonStyle = { left: anchor.left, top: anchor.top };
    } else if (floatingPosition) {
        buttonStyle = { left: floatingPosition.left, top: floatingPosition.top };
    } else if (isDual) {
        buttonStyle = { bottom: 148, right: 18 };
    }
    if (isPanelOpen) {
        buttonStyle = { ...buttonStyle, zIndex: 100001 };
    }

    const floatingButton = showFloatingButton ? (
        <button
            type="button"
            className={buttonClass}
            aria-label={isPanelOpen ? "關閉提示詞檢視器" : "開啟提示詞檢視器"}
            data-positioned={(isDual ? !!anchor : !!floatingPosition) ? "" : undefined}
            data-dragging={draggingFloatingButton ? "" : undefined}
            data-dock-side={floatingDockEnabled ? dockSide : undefined}
            onPointerDown={handleFloatingPointerDown}
            onPointerMove={handleFloatingPointerMove}
            onPointerUp={handleFloatingPointerEnd}
            onPointerCancel={handleFloatingPointerEnd}
            onClick={handleFloatingButtonClick}
            style={buttonStyle}
        >
            <FileText size={24} strokeWidth={1.9} />
        </button>
    ) : null;

    if (collapsed) {
        return floatingButton;
    }

    const extraWarnings: Partial<Record<ExtraPromptAppId, string>> = {
        reading: "這裡用整章代替你正在看的那一段",
        dwelling: dwellingMode === "explore" ? "這裡用第一個物品代替你點的那個" : "",
        notewall: noteWallMode === "reply" ? "這裡用牆上現有的便籤代替" : "",
        xiaohongshu: "這裡用現有的筆記代替",
        cocreate: "正在打的字不算在內",
        interview: "這裡當成採訪剛開始",
        adventure: "這裡照最近一次的存檔",
    };
    const note = result?.note || (isExtraPromptMode(mode) ? extraWarnings[mode] : "");

    const people = charOptions.map(c => ({ id: c.id, label: c.name }));
    const charRow = (value: string, onChange: (v: string) => void) => (
        <PickRow label="角色" icon={<UserRound size={15} />} value={value} options={people} empty="還沒有角色" onChange={onChange} />
    );
    const row = <V extends string>(label: string, value: V, onChange: (v: V) => void, options: [V, string][]) => (
        <PickRow label={label} value={value} options={options.map(([id, text]) => ({ id, label: text }))} onChange={v => onChange(v as V)} />
    );

    /** 後來加的幾個 App 要她打字的那一欄 */
    const extraTextRow = () => {
        const field = (label: string, placeholder: string) => <TextRow label={label} placeholder={placeholder} value={extraText} onChange={setExtraText} />;
        if (extraAppId === "letters") return extraItem === "write" ? field("想跟他說", "可以不填") : null;
        if (extraAppId === "dreams") return extraItem === "inner" || extraItem === "action" ? null : field(extraItem === "new" ? "主題或開頭" : "你在夢裡", "要做什麼，可以不填");
        if (extraAppId === "strategy") return extraItem === "next" ? field("你的回應", "不填就當你選第一個") : null;
        if (extraAppId === "black_market") return field("你這一步", "要做什麼或說什麼");
        if (extraAppId === "mixology") return field("你這一句", "不填就是按「繼續」");
        return null;
    };

    const extraControls = () => (
        <>
            {!NO_CHARACTER.has(extraAppId) && charRow(extraCharacterId, setExtraCharacterId)}
            {extraItems && <PickRow label={extraItems.label} empty={extraItems.empty} value={extraItem} options={extraItems.options} onChange={setExtraItem} />}
            {extraTextRow()}
            {extraAppId === "checkphone" && row<CheckPhoneAppId | "manifest">("他手機裡的", checkPhoneAppId, setCheckPhoneAppId, [["manifest", "桌面"], ...Object.values(CHECKPHONE_APP_SPECS).map(spec => [spec.id, spec.label] as [CheckPhoneAppId, string])])}
            {extraAppId === "reading" && (
                <>
                    {row("哪一種", readingMode, setReadingMode, [["annotate", "畫線批註"], ["discuss", "一起聊"]])}
                    <PickRow label="書" value={readingBookId} empty="書架上還沒有書" options={readingBookOptions.map(book => ({ id: book.id, label: book.title }))} onChange={setReadingBookId} />
                    <PickRow label="章節" value={readingChapterIndex} options={readingChapters.map(chapter => ({ id: String(chapter.index), label: chapter.title }))} onChange={setReadingChapterIndex} />
                </>
            )}
            {extraAppId === "dwelling" && row<DwellingRefreshMode | "explore">("哪一種", dwellingMode, setDwellingMode, [["full", "整個住處"], ["items", "重新整理物品"], ["explore", "翻看物品"]])}
            {extraAppId === "notewall" && row("哪一種", noteWallMode, setNoteWallMode, [["note", "寫便籤"], ["reply", "回覆便籤"]])}
            {extraAppId === "xiaohongshu" && row("哪一種", xiaohongshuMode, setXiaohongshuMode, [["activity", "逛一逛"], ["reaction", "看你的筆記"], ["comment", "回覆評論"], ["mention", "被提到時回覆"]])}
            {extraAppId === "cocreate" && row<CoCreateMode>("哪一種", coCreateMode, setCoCreateMode, [["write", "寫作"], ["discuss", "討論"]])}
            {extraAppId === "shopping" && row("哪一種", shoppingMode, setShoppingMode, [["catalog", "首頁推薦"], ["search", "搜尋商品"]])}
            {extraAppId === "shopping" && shoppingMode === "search" && <TextRow label="搜尋什麼" value={shoppingQuery} onChange={setShoppingQuery} />}
            {extraAppId === "interview" && row("哪一種", interviewMode, setInterviewMode, [["opening", "開場提問"], ["host", "主持人追問"], ["answer", "他的回答"], ["article", "寫成專欄"]])}
            {extraAppId === "interview" && <TextRow label="採訪主題" value={interviewTheme} onChange={setInterviewTheme} />}
            {extraAppId === "adventure" && (
                <>
                    <PickRow label="世界" value={adventureWorldId} empty="還沒有冒險世界" options={adventureWorldOptions.map(world => ({ id: world.id, label: world.skeleton.world.name || "未命名世界" }))} onChange={setAdventureWorldId} />
                    {row("哪一種", adventureInstructionMode, setAdventureInstructionMode, [["turn", "他這一輪"], ["exit", "你離開時"]])}
                </>
            )}
        </>
    );

    const [ready, look]: [boolean, () => Promise<PromptPreviewResult>] = isChatMode ? [Boolean(activeChatSession), () => buildChat(activeChatSession!)]
        : mode === "moments" ? [Boolean(selectedCharId), buildMoments]
            : mode === "calendar" ? [Boolean(calendarOwnerId), async () => shown(await previewCalendarPromptPayload("character", calendarOwnerId, calendarWeekStart))]
                : mode === "story" ? [Boolean(storyCharacterId), buildStory]
                    : mode === "vn" ? [Boolean(vnCharacterId), buildVn]
                        : [NO_CHARACTER.has(extraAppId) || Boolean(extraCharacterId), buildExtra];
    const appLabel = debugTabs.find(([key]) => key === mode)?.[1] ?? "";
    const chatKind = offlinePreviewMode ? "offline" : followUpMode && mode === "chat" ? "followup" : "reply";

    return (
        <div className="pv-panel" role="dialog" aria-label="提示詞檢視器" data-own-colors={hasOwnColors() ? "" : undefined} onPointerDown={e => e.stopPropagation()}>
            <div className="quick-action-header">
                <div className="quick-action-title">
                    <span className="quick-action-title-icon"><FileText size={18} /></span>
                    <div>
                        <h3>提示詞檢視器</h3>
                        <p>{result ? [result.characterName, result.model, result.presetName].filter(Boolean).join("・") : appLabel}</p>
                    </div>
                </div>
                {insideIdx !== null ? <button type="button" className="quick-action-clear-btn pv-fold" onClick={() => closeInside(insideIdx)}>收起這段</button> : null}
                <button type="button" className="quick-action-icon-btn" aria-label="關閉" onClick={(e) => { e.stopPropagation(); handleClosePanel(); }}>
                    <X size={18} />
                </button>
            </div>

            {/* 選項和內容一起捲：小螢幕上不會只剩一小條可以看 */}
            <div ref={scrollRef} className="quick-action-body pv-body" onScroll={trackInside}>
                <div className="quick-action-section">
                    <div className="quick-action-select-wrap">
                        <span><LayoutGrid size={15} />App</span>
                        <button type="button" className="quick-action-select-shell" aria-label={`App：${appLabel}`} aria-expanded={appListOpen} onClick={() => setAppListOpen(value => !value)}>
                            <span>{appLabel}</span>
                            <ChevronDown size={16} />
                        </button>
                    </div>
                    {appListOpen ? (
                        <div className="quick-action-chip-grid">
                            {debugTabs.map(([key, label]) => (
                                <button type="button" key={key} className="quick-action-chip" data-selected={mode === key} aria-pressed={mode === key} onClick={() => handleModeChange(key)}>
                                    <span>{label}</span>
                                </button>
                            ))}
                        </div>
                    ) : null}
                </div>

                {isChatMode && (
                    <>
                        <PickRow label={mode === "group" ? "哪個群" : "跟誰聊"} icon={<UserRound size={15} />} value={activeChatSession?.id || ""} empty={mode === "group" ? "還沒有群聊" : "還沒有聊天"}
                            options={chatSessionOptions.map(option => ({ id: option.session.id, label: option.label }))} onChange={setSelectedChatSessionId} />
                        <PickRow label="哪一種" value={chatKind} onChange={kind => { setOfflinePreviewMode(kind === "offline"); setFollowUpMode(kind === "followup"); }}
                            options={[{ id: "reply", label: "平常回覆" }, ...(mode === "chat" ? [{ id: "followup", label: "你沒回，他再傳一則" }] : []), { id: "offline", label: "線下見面" }]} />
                        {offlinePreviewMode && <TextRow label="你下一句" placeholder="可以不填" value={offlinePendingText} onChange={setOfflinePendingText} />}
                    </>
                )}
                {mode === "moments" && (
                    <>
                        {charRow(selectedCharId, setSelectedCharId)}
                        {row("哪一種", momentsType, setMomentsType, [["post", "發文"], ["comment", "留言"], ["npc", "配角互動"], ["reply", "回覆留言"]])}
                        {momentsType !== "post" && <PickRow label="貼文" value={selectedPostId} empty="還沒有貼文" options={postOptions} onChange={setSelectedPostId} />}
                    </>
                )}
                {mode === "calendar" && (
                    <>
                        {charRow(calendarOwnerId, setCalendarOwnerId)}
                        <TextRow label="哪一週" type="date" value={calendarWeekStart} onChange={value => setCalendarWeekStart(value || getWeekStartIso(new Date()))} />
                    </>
                )}
                {mode === "story" && charRow(storyCharacterId, setStoryCharacterId)}
                {mode === "vn" && charRow(vnCharacterId, setVnCharacterId)}
                {isExtraPromptMode(mode) && extraControls()}

                <div className="quick-action-section-heading pv-bar">
                    <small>{result ? `${displayMessages.length} 段，共 ${totalChars.toLocaleString()} 字` : "只是看，不會送給角色"}</small>
                    <span>
                        {displayMessages.length > 0 ? <button type="button" className="quick-action-clear-btn" aria-live="polite" onClick={() => void copyAll()}>{copied || "複製全部"}</button> : null}
                        {displayMessages.length > 0 ? <button type="button" className="quick-action-clear-btn" onClick={allMessagesExpanded ? collapseAll : expandAll}>{allMessagesExpanded ? "全部收起" : "全部展開"}</button> : null}
                        <button type="button" className="quick-action-chip" data-selected="true" disabled={loading || !ready} onClick={() => runPreview(look)}>
                            <span>{loading ? "正在整理" : result ? "重新整理" : "看提示詞"}</span>
                        </button>
                    </span>
                </div>

                {error && <div className="pv-error" role="alert">{error}</div>}
                {[note, result?.recallNote].map(line => line && !error ? <p key={line} className="pv-note">{line}</p> : null)}

                {displayMessages.length > 0 ? (
                    <div ref={resultsRef} className="pv-results">
                        {displayMessages.map((message, idx) => <PromptBlock key={idx} message={message} open={expandedIdx.has(idx)} onToggle={() => toggleExpand(idx)} />)}
                    </div>
                ) : null}
            </div>
        </div>
    );
}
