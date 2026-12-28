"use client";

import { useState, useEffect, useRef, useSyncExternalStore, useMemo, useCallback, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type CSSProperties } from "react";
import { getDebugChatState, getDebugPromptSnapshot, subscribeDebugChatState, subscribeDebugPromptSnapshot, type DebugPromptSnapshot } from "@/lib/debug-store";
import { previewPromptRequestSnapshot, ChatEngineError } from "@/lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "@/lib/group-chat-engine";
import { FileText, Tags, X } from "lucide-react";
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
import { loadVnSessions, loadVnMessages } from "@/lib/vn-storage";
import { previewVnPromptPayload } from "@/lib/vn-engine";
import { loadChatOfflineTurns } from "@/lib/chat-offline-storage";
import { buildOfflinePromptHistory } from "@/lib/offline-prompt-builder";
import { EXTRA_PROMPT_APPS, type ExtraPromptAppId } from "@/components/debug-prompt-registry";
import { previewCheckPhonePromptPayload } from "@/lib/checkphone-engine";
import { CHECKPHONE_APP_SPECS, type CheckPhoneAppId } from "@/lib/checkphone-config";
import { hydrateReadingStorage, loadBooks, loadChapters, loadAnnotations } from "@/lib/reading-storage";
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


type CoreDebugMode = "chat" | "moments" | "calendar" | "story" | "vn";
type DebugMode = CoreDebugMode | ExtraPromptAppId;

type UnifiedMessage = {
    role: string;
    content: string | import("@/lib/llm-prompt-assembler").LLMContentPart[];
    marker?: string;
    depth?: number;
    order?: number;
};

type PromptPreviewResult = {
    messages: LLMMessage[];
    characterName: string;
    model: string;
    presetName: string;
};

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

function splitMarkerBadges(marker?: string): string[] {
    if (!marker) return [];
    return marker.split(" + ").map(part => part.trim()).filter(Boolean);
}

function isExtraPromptMode(mode: DebugMode): mode is ExtraPromptAppId {
    return EXTRA_PROMPT_APPS.some(app => app.id === mode);
}

export function DebugPromptPanel() {
    const chatState = useSyncExternalStore(subscribeDebugChatState, getDebugChatState, () => null);
    const promptSnapshot = useSyncExternalStore(subscribeDebugPromptSnapshot, getDebugPromptSnapshot, () => null);
    const [collapsed, setCollapsed] = useState(true);
    const [enabled, setEnabled] = useState(false);
    const [mode, setMode] = useState<DebugMode>("chat");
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
    const [momentsResult, setMomentsResult] = useState<MomentsPreviewResult | null>(null);
    const [momentsType, setMomentsType] = useState<"post" | "comment" | "npc" | "reply">("post");
    const [selectedCharId, setSelectedCharId] = useState<string>("");
    const [selectedPostId, setSelectedPostId] = useState<string>("");

    // Calendar state
    const [calendarResult, setCalendarResult] = useState<{
        messages: LLMMessage[];
        characterName: string;
        model: string;
        presetName: string;
    } | null>(null);
    const [calendarOwnerId, setCalendarOwnerId] = useState<string>("");
    const [calendarWeekStart, setCalendarWeekStart] = useState<string>(() => getWeekStartIso(new Date()));

    // Story state
    const [storyResult, setStoryResult] = useState<{
        messages: LLMMessage[];
        characterName: string;
        model: string;
        presetName: string;
    } | null>(null);
    const [storyCharacterId, setStoryCharacterId] = useState<string>("");

    // VN state
    const [vnResult, setVnResult] = useState<{
        messages: LLMMessage[];
        characterName: string;
        model: string;
        presetName: string;
    } | null>(null);
    const [vnCharacterId, setVnCharacterId] = useState<string>("");

    // Extra app state
    const [extraResult, setExtraResult] = useState<PromptPreviewResult | null>(null);
    const [extraAppId, setExtraAppId] = useState<ExtraPromptAppId>("checkphone");
    const [extraCharacterId, setExtraCharacterId] = useState<string>("");
    const [checkPhoneAppId, setCheckPhoneAppId] = useState<CheckPhoneAppId | "manifest">("manifest");
    const [readingBookId, setReadingBookId] = useState<string>("");
    const [readingChapterIndex, setReadingChapterIndex] = useState<string>("");
    const [readingChapters, setReadingChapters] = useState<BookChapter[]>([]);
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
    const [expandedIdx, setExpandedIdx] = useState<Set<number>>(new Set());
    const [badgesShownIdx, setBadgesShownIdx] = useState<Set<number>>(new Set());
    const scrollRef = useRef<HTMLDivElement>(null);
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
    const chatSessionOptions = useMemo(() => {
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
                        label: `群聊 · ${session.groupName || fallbackName || "未命名群聊"}`,
                    };
                }
                return {
                    session,
                    label: charNameById.get(session.contactId) || session.alias || session.contactId,
                };
            });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, chatState?.session?.id, sessionsVersion, collapsed]);
    const activeChatSession = chatSessionOptions.find(option => option.session.id === selectedChatSessionId)?.session
        ?? chatState?.session
        ?? null;
    const activeChatSnapshot: DebugPromptSnapshot | null = (() => {
        if (!activeChatSession) return null;
        if (!promptSnapshot) return null;
        const appTags = promptSnapshot.appTags || [];
        const isChatRequest = promptSnapshot.appId === "chat"
            || promptSnapshot.appId === "group_chat"
            || appTags.includes("chat")
            || appTags.includes("group_chat");
        if (!isChatRequest) return null;
        if (promptSnapshot.sessionId !== activeChatSession.id) return null;
        return promptSnapshot;
    })();

    // Clear on mode/session change
    useEffect(() => {
        setMomentsResult(null);
        setCalendarResult(null);
        setStoryResult(null);
        setVnResult(null);
        setExtraResult(null);
        setError(null);
        setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
    }, [activeChatSession?.id, mode, extraAppId, readingMode]);

    useEffect(() => {
        if (selectedChatSessionId && chatSessionOptions.some(option => option.session.id === selectedChatSessionId)) return;
        const nextSessionId = chatState?.session?.id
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

    useEffect(() => {
        if (mode !== "chat" || !activeChatSnapshot) return;
        setError(null);
        setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
        requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
    }, [activeChatSnapshot?.id, mode]);

    // Get unified messages for display.
    const displayMessages: UnifiedMessage[] = (() => {
        if (mode === "chat" && activeChatSnapshot) {
            return activeChatSnapshot.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m.marker,
            }));
        }
        if (mode === "moments" && momentsResult) {
            return momentsResult.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m._debugMeta?.marker,
                depth: m._debugMeta?.depth,
                order: m._debugMeta?.order,
            }));
        }
        if (mode === "calendar" && calendarResult) {
            return calendarResult.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m._debugMeta?.marker,
                depth: m._debugMeta?.depth,
                order: m._debugMeta?.order,
            }));
        }
        if (mode === "story" && storyResult) {
            return storyResult.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m._debugMeta?.marker,
                depth: m._debugMeta?.depth,
                order: m._debugMeta?.order,
            }));
        }
        if (mode === "vn" && vnResult) {
            return vnResult.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m._debugMeta?.marker,
                depth: m._debugMeta?.depth,
                order: m._debugMeta?.order,
            }));
        }
        if (isExtraPromptMode(mode) && extraResult) {
            return extraResult.messages.map(m => ({
                role: m.role,
                content: m.content,
                marker: m._debugMeta?.marker,
                depth: m._debugMeta?.depth,
                order: m._debugMeta?.order,
            }));
        }
        return [];
    })();

    const resultMeta = mode === "chat"
        ? activeChatSnapshot
        : mode === "moments"
            ? momentsResult
            : mode === "calendar"
                ? calendarResult
                : mode === "story"
                    ? storyResult
                    : mode === "vn"
                        ? vnResult
                        : extraResult;

    // ── Chat Preview ──
    async function handleChatPreview() {
        if (!activeChatSession) return;
        setError(null);
        setLoading(true);
        try {
            if (offlinePreviewMode) {
                // 線下模式：歷史來自「線下輪次」，assistant 內容為 <content>+摘要 XML，
                // 與 chat-room 真實線下生成完全一致（appTags 帶 offline）。
                // 空歷史也允許預覽：看的就是首條線下訊息發出前的完整提示詞
                const offlineTurns = loadChatOfflineTurns(activeChatSession.id);
                const offlineHistory = buildOfflinePromptHistory(activeChatSession, offlineTurns, offlinePendingText);
                if (activeChatSession.isGroup) {
                    await previewGroupPromptRequestSnapshot(activeChatSession, offlineHistory, {
                        appTags: ["group_chat", "offline"],
                        excludeOfflineSessionId: activeChatSession.id,
                        disableTools: true,
                    });
                } else {
                    await previewPromptRequestSnapshot(activeChatSession, offlineHistory, {
                        appTags: ["chat", "offline"],
                        excludeOfflineSessionId: activeChatSession.id,
                    });
                }
            } else {
                const latestMessages = loadChatMessages(activeChatSession.id);
                if (activeChatSession.isGroup) {
                    await previewGroupPromptRequestSnapshot(activeChatSession, latestMessages, { paceMarks: true });
                } else {
                    await previewPromptRequestSnapshot(
                        activeChatSession,
                        latestMessages,
                        followUpMode
                            ? { followUpAuto: true, appTags: ["chat", "text", "followup"], paceMarks: true }
                            : { appTags: ["chat", "text"], paceMarks: true }
                    );
                }
            }
            setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof ChatEngineError ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }

    // ── Calendar Preview ──
    async function handleCalendarPreview() {
        setError(null);
        setLoading(true);
        try {
            const result = await previewCalendarPromptPayload("character", calendarOwnerId, calendarWeekStart);
            setCalendarResult(result);
            setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setCalendarResult(null);
        } finally {
            setLoading(false);
        }
    }

    async function handleStoryPreview() {
        if (!storyCharacterId) return;
        setError(null);
        setLoading(true);
        try {
            const session = loadStorySessions().find(s => s.characterId === storyCharacterId);
            const history = session ? loadStoryMessages(session.id) : [];
            const result = await previewStoryPromptPayload(storyCharacterId, history, {
                sessionContextExcludedTags: session?.contextExcludedTags,
            });
            setStoryResult(result);
            setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setStoryResult(null);
        } finally {
            setLoading(false);
        }
    }

    // ── VN Preview ──
    async function handleVnPreview() {
        if (!vnCharacterId) return;
        setError(null);
        setLoading(true);
        try {
            const session = loadVnSessions().find(s => s.characterId === vnCharacterId);
            const history = session ? loadVnMessages(session.id) : [];
            const result = await previewVnPromptPayload(vnCharacterId, history);
            setVnResult(result);
            setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setVnResult(null);
        } finally {
            setLoading(false);
        }
    }

    // ── Moments Preview ──
    async function handleMomentsPreview() {
        if (!selectedCharId) return;
        setError(null);
        setLoading(true);
        try {
            let result: MomentsPreviewResult | null;
            if (momentsType === "post") {
                result = await previewMomentsPostPrompt(selectedCharId);
            } else {
                if (!selectedPostId) {
                    setError("請先選擇一條帖子");
                    setLoading(false);
                    return;
                }
                if (momentsType === "comment") {
                    result = await previewMomentsCommentPrompt(selectedCharId, selectedPostId);
                } else if (momentsType === "npc") {
                    result = await previewMomentsNPCPrompt(selectedCharId, selectedPostId);
                } else {
                    result = await previewMomentsReplyPrompt(selectedCharId, selectedPostId);
                }
            }
            if (!result) {
                setError("無法生成預覽，請檢查角色是否綁定了API和預設");
                setLoading(false);
                return;
            }
            setMomentsResult(result);
            setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setMomentsResult(null);
        } finally {
            setLoading(false);
        }
    }

    async function handleExtraPreview() {
        const requiresCharacter = extraAppId !== "shopping";
        if (requiresCharacter && !extraCharacterId) return;
        setError(null);
        setLoading(true);
        try {
            let result: PromptPreviewResult;
            if (extraAppId === "checkphone") {
                result = await previewCheckPhonePromptPayload(extraCharacterId, checkPhoneAppId);
            } else if (extraAppId === "reading") {
                const book = loadBooks().find(item => item.id === readingBookId);
                const chapter = readingChapters.find(item => String(item.index) === readingChapterIndex);
                if (!book || !chapter) throw new Error("請先選擇書籍與章節");
                const annotations = await loadAnnotations(book.id, chapter.index);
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
                    }, extraCharacterId);
                } else {
                    result = await previewReadingAnnotationPrompt(book, chapter, annotations, extraCharacterId);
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
                const session = loadCoCreateSession(extraCharacterId);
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
            setExtraResult(result);
            setExpandedIdx(new Set()); setBadgesShownIdx(new Set());
            requestAnimationFrame(() => { scrollRef.current?.scrollTo(0, 0); });
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setExtraResult(null);
        } finally {
            setLoading(false);
        }
    }

    // ── Expand/Collapse ──
    function toggleExpand(idx: number) {
        setExpandedIdx(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    }
    function toggleBadges(idx: number) {
        setBadgesShownIdx(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    }
    function expandAll() { setExpandedIdx(new Set(displayMessages.map((_, i) => i))); }
    function collapseAll() { setExpandedIdx(new Set()); setBadgesShownIdx(new Set()); }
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
        }
        setMode(nextMode);
    }

    const totalChars = displayMessages.reduce((sum, m) => sum + stringifyContent(m.content).length, 0);
    const estimatedTokens = Math.round(totalChars / 2);

    const debugTabs: [DebugMode, string][] = [
        ["chat", activeChatSession?.isGroup ? "群聊" : "聊天"],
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
            const authorName = p.authorType === "user" ? "我" : (chars.find(c => c.id === p.authorId)?.name ?? "?");
            return { id: p.id, label: `${authorName}: ${p.content.slice(0, 30)}...` };
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [momentsType]);

    useEffect(() => {
        if (calendarOwnerId || charOptions.length === 0) return;
        setCalendarOwnerId(charOptions[0].id);
    }, [calendarOwnerId, charOptions]);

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
    const showFloatingButton = collapsed || floatingDockEnabled;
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

    const renderCharSelect = (value: string, onChange: (v: string) => void) => (
        <select value={value} onChange={e => onChange(e.target.value)} className="pv-select">
            <option value="">選擇角色...</option>
            {charOptions.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
    );

    const renderPreviewBtn = (onClick: () => void, disabled: boolean) => (
        <button onClick={onClick} disabled={disabled} className="pv-btn pv-btn-primary">
            {loading ? "載入中..." : "預覽"}
        </button>
    );

    const getExtraPreviewWarning = () => {
        if (extraAppId === "reading") {
            return "實際上下文以閱讀實際場景注入，不按章節注入，此處僅為模擬";
        }
        if (extraAppId === "dwelling" && dwellingMode === "explore") {
            return "實際上下文以棲所目前點選的房間、傢俱和物品注入，此處僅用首個物品模擬";
        }
        if (extraAppId === "notewall" && noteWallMode === "reply") {
            return "實際上下文以便籤牆真實觸發的便籤和評論注入，此處僅取候選便籤模擬";
        }
        if (extraAppId === "xiaohongshu") {
            return "實際上下文以小紅書目前觸發的筆記、評論或@注入，此處僅取現有資料模擬";
        }
        if (extraAppId === "cocreate") {
            return "實際上下文以共創目前會話和剛傳送內容注入，此處僅基於已儲存會話模擬";
        }
        if (extraAppId === "interview") {
            return "實際上下文以在場採訪流程和已有轉錄注入，此處僅用空轉錄模擬";
        }
        if (extraAppId === "adventure") {
            return "實際上下文以冒險目前事件、隊伍狀態和本輪行為注入，此處僅基於最近存檔模擬";
        }
        return null;
    };

    const renderExtraPreviewWarning = () => {
        const warning = getExtraPreviewWarning();
        return warning ? <span className="pv-context-warning">{warning}</span> : null;
    };

    const renderExtraControls = () => (
        <>
            {extraAppId !== "shopping" && renderCharSelect(extraCharacterId, setExtraCharacterId)}
            {extraAppId === "checkphone" && (
                <select value={checkPhoneAppId} onChange={e => setCheckPhoneAppId(e.target.value as CheckPhoneAppId | "manifest")} className="pv-select">
                    <option value="manifest">桌面清單</option>
                    {Object.values(CHECKPHONE_APP_SPECS).map(spec => (
                        <option key={spec.id} value={spec.id}>{spec.label}</option>
                    ))}
                </select>
            )}
            {extraAppId === "reading" && (
                <>
                    <select value={readingMode} onChange={e => setReadingMode(e.target.value as "annotate" | "discuss")} className="pv-select">
                        <option value="annotate">批註</option>
                        <option value="discuss">對話</option>
                    </select>
                    <select value={readingBookId} onChange={e => setReadingBookId(e.target.value)} className="pv-select">
                        <option value="">選擇書籍...</option>
                        {readingBookOptions.map(book => <option key={book.id} value={book.id}>{book.title}</option>)}
                    </select>
                    <select value={readingChapterIndex} onChange={e => setReadingChapterIndex(e.target.value)} className="pv-select">
                        <option value="">選擇章節...</option>
                        {readingChapters.map(chapter => (
                            <option key={chapter.id} value={String(chapter.index)}>{chapter.title}</option>
                        ))}
                    </select>
                </>
            )}
            {extraAppId === "dwelling" && (
                <select value={dwellingMode} onChange={e => setDwellingMode(e.target.value as DwellingRefreshMode | "explore")} className="pv-select">
                    <option value="full">完整棲所</option>
                    <option value="items">重新整理物品</option>
                    <option value="explore">探索物品</option>
                </select>
            )}
            {extraAppId === "notewall" && (
                <select value={noteWallMode} onChange={e => setNoteWallMode(e.target.value as "note" | "reply")} className="pv-select">
                    <option value="note">生成便籤</option>
                    <option value="reply">回覆便籤</option>
                </select>
            )}
            {extraAppId === "xiaohongshu" && (
                <select value={xiaohongshuMode} onChange={e => setXiaohongshuMode(e.target.value as "activity" | "reaction" | "comment" | "mention")} className="pv-select">
                    <option value="activity">瀏覽互動</option>
                    <option value="reaction">回應使用者筆記</option>
                    <option value="comment">回覆評論</option>
                    <option value="mention">回覆@</option>
                </select>
            )}
            {extraAppId === "cocreate" && (
                <select value={coCreateMode} onChange={e => setCoCreateMode(e.target.value as CoCreateMode)} className="pv-select">
                    <option value="write">寫作</option>
                    <option value="discuss">討論</option>
                </select>
            )}
            {extraAppId === "shopping" && (
                <>
                    <select value={shoppingMode} onChange={e => setShoppingMode(e.target.value as "catalog" | "search")} className="pv-select">
                        <option value="catalog">首頁推薦</option>
                        <option value="search">搜尋結果</option>
                    </select>
                    {shoppingMode === "search" && (
                        <input value={shoppingQuery} onChange={e => setShoppingQuery(e.target.value)} className="pv-select" placeholder="搜尋詞" />
                    )}
                </>
            )}
            {extraAppId === "interview" && (
                <>
                    <select value={interviewMode} onChange={e => setInterviewMode(e.target.value as "opening" | "host" | "answer" | "article")} className="pv-select">
                        <option value="opening">開場提問</option>
                        <option value="host">主持人追問</option>
                        <option value="answer">嘉賓回答</option>
                        <option value="article">專欄成稿</option>
                    </select>
                    <input value={interviewTheme} onChange={e => setInterviewTheme(e.target.value)} className="pv-select" placeholder="在場主題" />
                </>
            )}
            {extraAppId === "adventure" && (
                <>
                    <select value={adventureWorldId} onChange={e => setAdventureWorldId(e.target.value)} className="pv-select">
                        <option value="">選擇冒險世界...</option>
                        {adventureWorldOptions.map(world => (
                            <option key={world.id} value={world.id}>{world.skeleton.world.name || "未命名世界"}</option>
                        ))}
                    </select>
                    <select value={adventureInstructionMode} onChange={e => setAdventureInstructionMode(e.target.value as "turn" | "exit")} className="pv-select">
                        <option value="turn">角色宣言</option>
                        <option value="exit">離開回應</option>
                    </select>
                </>
            )}
            {renderPreviewBtn(handleExtraPreview, loading || (extraAppId !== "shopping" && !extraCharacterId))}
            {renderExtraPreviewWarning()}
        </>
    );

    return (
        <>
            {floatingButton}
            <div className="pv-panel" onPointerDown={e => e.stopPropagation()}>
            {/* Header */}
            <div className="pv-header">
                <span className="pv-header-title">提示詞檢視器</span>
                {resultMeta && <span className="pv-header-meta">{resultMeta.characterName}</span>}
                <span style={{ flex: 1 }} />
                <button type="button" className="pv-close-btn" aria-label="關閉" onClick={(e) => { e.stopPropagation(); handleClosePanel(); }}>
                    <X size={18} strokeWidth={2} />
                </button>
            </div>

            {/* Tabs */}
            <div className="pv-tabs">
                {debugTabs.map(([key, label]) => (
                    <button key={key} className="pv-tab" onClick={() => handleModeChange(key)} {...(mode === key ? { "data-active": "" } : {})}>
                        {label}
                    </button>
                ))}
            </div>
            <div className="pv-divider" />

            {/* Toolbar */}
            <div className="pv-toolbar">
                {mode === "chat" && (
                    <>
                        <select
                            value={activeChatSession?.id || ""}
                            onChange={e => setSelectedChatSessionId(e.target.value)}
                            className="pv-select"
                        >
                            <option value="">選擇聊天...</option>
                            {chatSessionOptions.map(option => (
                                <option key={option.session.id} value={option.session.id}>{option.label}</option>
                            ))}
                        </select>
                        <button onClick={handleChatPreview} disabled={loading || !activeChatSession} className="pv-btn pv-btn-primary">
                            {loading ? "載入中..." : "預覽 Prompt"}
                        </button>
                        {activeChatSession && !activeChatSession.isGroup && (
                            <button onClick={() => setFollowUpMode(f => !f)} className="pv-toggle" {...(followUpMode ? { "data-active": "" } : {})}>
                                {followUpMode ? "追發 ON" : "追發 OFF"}
                            </button>
                        )}
                        {activeChatSession && (
                            <>
                                <button onClick={() => { setOfflinePreviewMode(v => !v); }} className="pv-toggle" {...(offlinePreviewMode ? { "data-active": "" } : {})}>
                                    {offlinePreviewMode ? "線下 ON" : "線下 OFF"}
                                </button>
                                {offlinePreviewMode && (
                                    <input
                                        value={offlinePendingText}
                                        onChange={e => setOfflinePendingText(e.target.value)}
                                        className="pv-select"
                                        placeholder="輸入下一條線下訊息（可選）"
                                    />
                                )}
                            </>
                        )}
                    </>
                )}
                {mode === "moments" && (
                    <>
                        <select value={momentsType} onChange={e => setMomentsType(e.target.value as "post" | "comment" | "npc" | "reply")} className="pv-select">
                            <option value="post">發帖</option>
                            <option value="comment">評論</option>
                            <option value="npc">NPC互動</option>
                            <option value="reply">回覆</option>
                        </select>
                        {renderCharSelect(selectedCharId, setSelectedCharId)}
                        {(momentsType !== "post") && (
                            <select value={selectedPostId} onChange={e => setSelectedPostId(e.target.value)} className="pv-select">
                                <option value="">選擇帖子...</option>
                                {postOptions.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                            </select>
                        )}
                        {renderPreviewBtn(handleMomentsPreview, !selectedCharId || loading)}
                    </>
                )}
                {mode === "calendar" && (
                    <>
                        {renderCharSelect(calendarOwnerId, setCalendarOwnerId)}
                        <input type="date" value={calendarWeekStart} onChange={e => setCalendarWeekStart(e.target.value || getWeekStartIso(new Date()))} className="pv-select" />
                        {renderPreviewBtn(handleCalendarPreview, loading || !calendarOwnerId)}
                    </>
                )}
                {mode === "story" && (
                    <>
                        {renderCharSelect(storyCharacterId, setStoryCharacterId)}
                        {renderPreviewBtn(handleStoryPreview, loading || !storyCharacterId)}
                    </>
                )}
                {mode === "vn" && (
                    <>
                        {renderCharSelect(vnCharacterId, setVnCharacterId)}
                        {renderPreviewBtn(handleVnPreview, loading || !vnCharacterId)}
                    </>
                )}
                {isExtraPromptMode(mode) && renderExtraControls()}
                {displayMessages.length > 0 && (
                    <button onClick={allMessagesExpanded ? collapseAll : expandAll} className="pv-btn pv-btn-ghost">
                        {allMessagesExpanded ? "全部摺疊" : "全部展開"}
                    </button>
                )}
                {resultMeta && (
                    <span className="pv-toolbar-meta">{resultMeta.model} · {resultMeta.presetName}</span>
                )}
            </div>
            <div className="pv-divider" />

            {/* Body */}
            <div ref={scrollRef} className="pv-body">
                {error && <div className="pv-error">{error}</div>}

                {displayMessages.map((msg, idx) => {
                    const isExpanded = expandedIdx.has(idx);
                    const textContent = stringifyContent(msg.content);
                    const preview = textContent.slice(0, 120);
                    const needsTruncation = textContent.length > 120;
                    const markerBadges = splitMarkerBadges(msg.marker);

                    const badgesVisible = badgesShownIdx.has(idx);

                    return (
                        <div key={idx} className="pv-msg">
                            <div className="pv-msg-header" onClick={() => toggleExpand(idx)}>
                                <span className="pv-msg-role" data-role={msg.role}>{msg.role}</span>
                                {markerBadges.length > 0 && (
                                    <button
                                        type="button"
                                        className="pv-msg-badge-toggle"
                                        aria-label={badgesVisible ? "收起組成標籤" : "展開組成標籤"}
                                        {...(badgesVisible ? { "data-active": "" } : {})}
                                        onClick={e => { e.stopPropagation(); toggleBadges(idx); }}
                                    >
                                        <Tags size={11} strokeWidth={2} />
                                        {markerBadges.length}
                                    </button>
                                )}
                                {msg.depth !== undefined && (
                                    <span className="pv-msg-depth">D:{msg.depth} O:{msg.order}</span>
                                )}
                                <span style={{ flex: 1 }} />
                                <span className="pv-msg-toggle">
                                    {isExpanded ? "▼" : "▶"} {textContent.length}c
                                </span>
                            </div>
                            {badgesVisible && markerBadges.length > 0 && (
                                <div className="pv-msg-badges">
                                    {markerBadges.map((badge, bi) => (
                                        <span key={`${idx}-${bi}`} className="pv-msg-badge">{badge}</span>
                                    ))}
                                </div>
                            )}
                            <div className="pv-msg-body" style={{
                                maxHeight: isExpanded ? undefined : 60,
                                overflow: isExpanded ? undefined : "hidden",
                            }}>
                                {isExpanded ? textContent : (needsTruncation ? preview + "..." : preview)}
                            </div>
                        </div>
                    );
                })}

                {displayMessages.length === 0 && !error && (
                    <div className="pv-empty">
                        {mode === "chat"
                            ? (activeChatSession
                                ? (offlinePreviewMode ? "點選「預覽 Prompt」檢視線下模式的真實提示詞（含 <content> 與摘要 XML）" : "點選「預覽 Prompt」檢視下一輪會發送的真實提示詞")
                                : "選擇聊天物件後點擊「預覽 Prompt」")
                            : mode === "moments" ? "選擇角色後點擊「預覽」檢視朋友圈 Prompt"
                            : mode === "calendar" ? "選擇角色與日期後點擊「預覽」"
                            : mode === "vn" ? "選擇角色後點擊「預覽」檢視漫卷 Prompt"
                            : mode === "story" ? "選擇角色後點擊「預覽」檢視劇情 Prompt"
                            : isExtraPromptMode(mode)
                                ? EXTRA_PROMPT_APPS.find(app => app.id === mode)?.emptyText ?? "選擇 APP 後點擊「預覽」"
                                : "選擇 APP 後點擊「預覽」"
                        }
                    </div>
                )}
            </div>

            {/* Footer */}
            {displayMessages.length > 0 && (
                <>
                    <div className="pv-divider" />
                    <div className="pv-footer">
                        <span>{displayMessages.length} 條訊息</span>
                        <span>{totalChars.toLocaleString()} 字元</span>
                        <span>~{estimatedTokens.toLocaleString()} tokens</span>
                    </div>
                </>
            )}
        </div>
        </>
    );
}
