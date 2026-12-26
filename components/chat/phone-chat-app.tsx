"use client";

import { memo, useCallback, useState, useEffect, useRef } from "react";
import { ChatMessageList } from "./chat-message-list";
import { ChatContactsList } from "./chat-contacts-list";
import { MomentsFeed } from "./moments-feed";
import { ChatRoom } from "./chat-room";
import { MascotChatRoom } from "./mascot-chat-room";
import { UserProfilePanel } from "./user-profile-panel";
import { useChatSky, useModalSky } from "./use-chat-sky";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { TabContactsIcon, TabHomeIcon, TabMessageIcon, TabMomentsIcon } from "./chat-art-icons";
import { CHAT_MESSAGE_PUSHED_EVENT, ChatSession, loadChatContacts, loadChatSessions, pushChatMessage, hydrateChatStorage, isChatStorageHydrated, markChatSessionRead, setActiveChatSessionId } from "@/lib/chat-storage";
import { notifyMascotPageContext } from "@/lib/mascot-events";
import { loadCharacters } from "@/lib/character-storage";
import { OwnCSS, useOwnCSS, useOwnInk, useOwnText, usePluginCSS, type InkSpot } from "@/components/ui/own-css";
import { kvGet } from "@/lib/kv-db";
import { formatXiaohongshuShareForPrompt, type ChatSharePayload } from "@/lib/chat-share";
import { CHAT_OPEN_SESSION_EVENT, CHAT_OPEN_ADD_CONTACT_EVENT } from "@/lib/chat-notification-events";
import { CHAT_SESSIONS_MERGED_EVENT, type ChatSessionsMergedDetail } from "@/lib/chat-session-merge";
import { getMascotSettingsSnapshot } from "@/lib/mascot-settings";

type TabKey = "messages" | "contacts" | "feeds" | "me";

const TABS: { key: TabKey; label: string; Icon: () => React.JSX.Element }[] = [
    { key: "messages", label: "訊息", Icon: TabMessageIcon },
    { key: "contacts", label: "聯絡人", Icon: TabContactsIcon },
    { key: "feeds", label: "朋友圈", Icon: TabMomentsIcon },
    { key: "me", label: "主頁", Icon: TabHomeIcon },
];

// 使用者替這幾塊鋪了底、沒改字色時，要自己選深字或淺字（顏色怎麼用寫在各自的樣式檔）
const INK_SPOTS: Record<string, InkSpot> = {
    dock: { at: [".chat-tab-bar"] },
    docktab: { at: [".chat-tab-active"], words: true },
    list: { at: [".chat-list-page .page-shell", ".chat-list-page"] },
    listbody: { at: [".chat-list-page .page-shell > .page-body"] },
    listhead: { at: [".chat-list-page .page-shell > .page-header"] },
    rows: { at: [".chat-inbox-rows .minimal-list-item", ".chat-inbox-rows"], paint: "card" },
    profile: { at: [".user-profile-card"], paint: "card" },
    card: { at: [".chat-list-page .menu-group"], paint: "card" },
    panel: { at: [], paint: "panel" },
    feed: { at: [".moments-feed-page > .page-body", ".moments-feed-page"] },
    feedhead: { at: [".moments-feed-page > .page-header"] },
    feedtitle: { at: [".moments-feed-page > .page-header .page-title"], words: true },
    post: { at: [".moments-card > .feed-post", ".moments-card"], paint: "card" },
};

// 聊天清單最近一次讀到的會話。新訊息和已讀都是直接改同一批物件，所以只要重新加總，不必為了數字再讀一次全部訊息
let listedSessions: ChatSession[] = [];

function countUnread(): number {
    if (!listedSessions.some(s => s.unreadCount > 0)) return 0;
    const contacts = new Set(loadChatContacts().map(c => c.characterId));
    return listedSessions.reduce((n, s) => n + (s.isGroup || contacts.has(s.contactId) ? Math.max(0, s.unreadCount || 0) : 0), 0);
}

/** 主頁和它的內頁共用的外層：天空固定在後面 */
function SkyPage({ children }: { children: React.ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useChatSky(ref);
    return <div ref={ref} className="chat-list-page chat-sky-inner relative flex-1 h-full">{children}</div>;
}

export type PhoneChatAppProps = {
    onClose: () => void;
    initialSessionId?: string | null;
    /** 從桌面「朋友圈」圖示進來時直接停在朋友圈分頁 */
    initialTab?: "messages" | "feeds";
    onSessionChange?: (session: ChatSession | null) => void;
    /** 聊天室或 AI 助手開著沒有；AI 助手的 onSessionChange 回報的是 null，分不出來 */
    onRoomOpenChange?: (open: boolean) => void;
    sharePayload?: ChatSharePayload | null;
    onShareDone?: () => void;
};

export const PhoneChatApp = memo(function PhoneChatApp({ onClose, initialSessionId, initialTab, onSessionChange, onRoomOpenChange, sharePayload, onShareDone }: PhoneChatAppProps) {
    const [activeTab, setActiveTab] = useState<TabKey>(initialTab ?? "messages");
    // 聊天資料已經讀進來時直接畫，不先空一格
    const [activeSession, setActiveSession] = useState<ChatSession | null>(() =>
        initialSessionId && isChatStorageHydrated() ? loadChatSessions().find(s => s.id === initialSessionId) ?? null : null);
    const [activeMascot, setActiveMascot] = useState(false);
    // Chat app-level custom CSS (affects all chat pages, lower priority than per-session CSS)
    const [chatAppCSS, setChatAppCSS] = useState(() =>
        typeof window !== "undefined" ? kvGet("chat-app-custom-css") || "" : ""
    );
    const roomOpen = Boolean(activeSession || activeMascot);
    useEffect(() => {
        onRoomOpenChange?.(roomOpen);
        return () => onRoomOpenChange?.(false);
    }, [roomOpen, onRoomOpenChange]);
    // Cache all visited sessions so their ChatRoom stays mounted (hidden)
    const [visitedSessions, setVisitedSessions] = useState<Map<string, ChatSession>>(new Map());
    const [dbReady, setDbReady] = useState(isChatStorageHydrated);
    const mainRef = useRef<HTMLDivElement>(null);
    useModalSky(mainRef, dbReady);
    const [hideTabBar, setHideTabBar] = useState(false);
    const [unread, setUnread] = useState(countUnread);
    const handleSessionsLoaded = useCallback((sessions: ChatSession[]) => {
        listedSessions = sessions;
        setUnread(countUnread());
    }, []);
    // 停在別的分頁時也跟著新訊息、已讀更新
    useEffect(() => {
        const events = [CHAT_MESSAGE_PUSHED_EVENT, "chat-messages-updated", "weixin-messages-updated", CHAT_SESSIONS_MERGED_EVENT];
        const sync = () => setUnread(countUnread());
        events.forEach(name => window.addEventListener(name, sync));
        return () => events.forEach(name => window.removeEventListener(name, sync));
    }, []);

    // Hydrate IndexedDB → in-memory caches on mount
    useEffect(() => {
        hydrateChatStorage().then(() => {
            setDbReady(true);
            // Resolve initial session after hydration
            if (initialSessionId) {
                const s = loadChatSessions().find(s => s.id === initialSessionId);
                if (s) setActiveSession(s);
            }
        });
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // React to external session navigation (e.g., incoming call acceptance)
    // Only fires when initialSessionId CHANGES after mount (mount case handled by hydration above)
    const prevInitSessionId = useRef(initialSessionId);
    useEffect(() => {
        if (initialSessionId === prevInitSessionId.current) return;
        prevInitSessionId.current = initialSessionId;
        if (!dbReady) return;
        if (!initialSessionId) {
            setActiveSession(null);
            return;
        }
        const s = loadChatSessions().find(s => s.id === initialSessionId);
        if (s) setActiveSession(s);
    }, [initialSessionId, dbReady]);

    // When sharePayload is set, switch to contacts tab (and close any open chat room)
    useEffect(() => {
        if (sharePayload) {
            setActiveSession(null);
            setActiveMascot(false);
            setActiveTab("contacts");
        }
    }, [sharePayload]);

    useEffect(() => {
        const handler = (e: Event) => {
            const sessionId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
            if (!sessionId) return;
            const session = loadChatSessions().find(s => s.id === sessionId);
            if (!session) return;
            setActiveMascot(false);
            setActiveSession(session);
            setActiveTab("messages");
        };
        window.addEventListener(CHAT_OPEN_SESSION_EVENT, handler);
        return () => window.removeEventListener(CHAT_OPEN_SESSION_EVENT, handler);
    }, []);

    // 重複會話被合併：被刪會話的聊天室快取一併解除安裝
    useEffect(() => {
        const handler = (e: Event) => {
            const removed = (e as CustomEvent<ChatSessionsMergedDetail>).detail?.removedSessionIds;
            if (!removed?.length) return;
            const removedSet = new Set(removed);
            setVisitedSessions(prev => {
                if (![...prev.keys()].some(id => removedSet.has(id))) return prev;
                const next = new Map(prev);
                removedSet.forEach(id => next.delete(id));
                return next;
            });
            setActiveSession(prev => (prev && removedSet.has(prev.id) ? null : prev));
        };
        window.addEventListener(CHAT_SESSIONS_MERGED_EVENT, handler);
        return () => window.removeEventListener(CHAT_SESSIONS_MERGED_EVENT, handler);
    }, []);

    // 名片點選「加好友」：關會話、切聯絡人 tab，待新增角色經 prop 交給列表開啟新增頁
    const [pendingAddContactId, setPendingAddContactId] = useState<string | null>(null);
    // 名片來源的原聊天室：新增頁按返回時回到這裡
    const addContactReturnSessionRef = useRef<string | null>(null);
    const activeSessionIdRef = useRef<string | null>(null);
    activeSessionIdRef.current = activeSession?.id ?? null;
    useEffect(() => {
        const handler = (e: Event) => {
            const characterId = (e as CustomEvent<{ characterId?: string }>).detail?.characterId;
            if (!characterId) return;
            addContactReturnSessionRef.current = activeSessionIdRef.current;
            setActiveSession(null);
            setActiveMascot(false);
            setActiveTab("contacts");
            setPendingAddContactId(characterId);
        };
        window.addEventListener(CHAT_OPEN_ADD_CONTACT_EVENT, handler);
        return () => window.removeEventListener(CHAT_OPEN_ADD_CONTACT_EVENT, handler);
    }, []);

    // Notify parent of session changes + cache visited session + push mascot context
    useEffect(() => {
        onSessionChange?.(activeSession);
        if (activeSession) {
            setActiveMascot(false);
            setVisitedSessions(prev => {
                if (prev.has(activeSession.id)) return prev;
                const next = new Map(prev);
                next.set(activeSession.id, activeSession);
                return next;
            });
            // Push session info to mascot context so 小卷 can access sessionId
            const chars = loadCharacters();
            const char = chars.find(c => c.id === activeSession.contactId);
            notifyMascotPageContext({
                page: "chat",
                mode: "chatting",
                label: `聊天 · ${(activeSession as Record<string, unknown>).alias as string || char?.name || "對話"}`,
                fields: { sessionId: activeSession.id, contactId: activeSession.contactId },
            });
        }
    }, [activeSession]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const sessionId = activeSession?.id ?? null;
        setActiveChatSessionId(sessionId);
        if (sessionId) markChatSessionRead(sessionId);
    }, [activeSession?.id]);

    useEffect(() => () => setActiveChatSessionId(null), []);

    useEffect(() => {
        const markVisibleRoomRead = () => {
            if (document.visibilityState !== "visible") return;
            const sessionId = activeSessionIdRef.current;
            if (sessionId) markChatSessionRead(sessionId);
        };
        document.addEventListener("visibilitychange", markVisibleRoomRead);
        return () => document.removeEventListener("visibilitychange", markVisibleRoomRead);
    }, []);

    useEffect(() => {
        if (!activeMascot) return;
        onSessionChange?.(null);
        notifyMascotPageContext({
            page: "chat",
            mode: "chatting",
            label: `聊天 · ${getMascotSettingsSnapshot().nickname || "AI助手"}`,
            fields: { sessionId: "mascot", contactId: "mascot" },
        });
    }, [activeMascot]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleSelectContact = (sess: ChatSession | null) => {
        if (sharePayload && sess) {
            if (sharePayload.type === "music") {
                pushChatMessage({
                    sessionId: sess.id,
                    role: "user",
                    content: "",
                    mediaType: "music_share",
                    mediaData: {
                        musicTitle: sharePayload.title,
                        musicArtist: sharePayload.artist,
                        label: `${sharePayload.title} - ${sharePayload.artist}`,
                    },
                });
            } else {
                const content = formatXiaohongshuShareForPrompt({
                    author: sharePayload.authorName,
                    title: sharePayload.title,
                    body: sharePayload.body,
                    description: sharePayload.description,
                });
                pushChatMessage({
                    sessionId: sess.id,
                    role: "user",
                    content,
                    mediaType: "xiaohongshu_note_share",
                    mediaData: {
                        xiaohongshuAuthor: sharePayload.authorName,
                        xiaohongshuTitle: sharePayload.title,
                        xiaohongshuBody: sharePayload.body,
                        xiaohongshuDescription: sharePayload.description,
                        xiaohongshuNoteType: sharePayload.noteType,
                        xiaohongshuTags: sharePayload.tags,
                        xiaohongshuImageAssetId: sharePayload.imageAssetId,
                        xiaohongshuCoverIcon: sharePayload.coverIcon,
                        xiaohongshuTone: sharePayload.tone,
                    },
                });
            }
            window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: sess.id } }));
            onShareDone?.();
        }
        setActiveMascot(false);
        setActiveSession(sess);
        setActiveTab("messages");
    };

    const handleSelectMascot = () => {
        setActiveSession(null);
        setActiveMascot(true);
        setActiveTab("messages");
    };

    // Listen for CSS updates from settings panel
    useEffect(() => {
        const onCSSUpdate = () => setChatAppCSS(kvGet("chat-app-custom-css") || "");
        window.addEventListener("chat-app-css-updated", onCSSUpdate);
        return () => window.removeEventListener("chat-app-css-updated", onCSSUpdate);
    }, []);

    // Listen for tab bar hide/show from sub-pages (e.g. CSS editor)
    useEffect(() => {
        const onHide = (e: Event) => setHideTabBar((e as CustomEvent).detail);
        window.addEventListener("chat-hide-tabbar", onHide);
        return () => window.removeEventListener("chat-hide-tabbar", onHide);
    }, []);

    // 使用者自己的外觀：主題色、全域 CSS、外掛樣式、外觀 CSS 都加權蓋在新版上面，沒設的照新版
    const appRef = useRef<HTMLDivElement>(null);
    const own = useOwnCSS();
    const plugins = usePluginCSS();
    useOwnInk(appRef, useOwnText(own, chatAppCSS, plugins), INK_SPOTS, dbReady && activeTab);

    // Wait for IndexedDB hydration before rendering
    if (!dbReady) return null;

    const tabBarHidden = Boolean(activeSession || activeMascot || hideTabBar);

    return (
        <div
            ref={appRef}
            className="chat-app absolute inset-0 flex flex-col overflow-hidden z-10"
            {...(activeSession || activeMascot ? { "data-room-active": "" } : {})}
            {...(hideTabBar ? { "data-tabbar-hidden": "" } : {})}
            data-dock=""
        >
            {/* Homepage appearance CSS is the lowest chat styling layer. */}
            <OwnCSS own={own} plugins={plugins} scope=".chat-app" css={chatAppCSS} />
            {/* The Main Content Area */}
            <div ref={mainRef} className="chat-main-content relative flex-1 flex flex-col overflow-hidden" {...(activeSession || activeMascot ? { "data-covered-by-room": "" } : {})}>
                {activeTab === "messages" && <ChatMessageList onSessionsLoaded={handleSessionsLoaded} onCloseApp={onClose} activeSession={activeSession} onSelectSession={(session) => { setActiveMascot(false); setActiveSession(session); }} onSelectMascot={handleSelectMascot} />}
                {activeTab === "contacts" && (
                    <ChatContactsList
                        onCloseApp={onClose}
                        onSelectSession={handleSelectContact}
                        onSelectMascot={handleSelectMascot}
                        pendingAddContactId={pendingAddContactId}
                        onPendingAddContactConsumed={() => setPendingAddContactId(null)}
                        onPendingAddContactBack={() => {
                            const sessionId = addContactReturnSessionRef.current;
                            addContactReturnSessionRef.current = null;
                            if (!sessionId) return;
                            const session = loadChatSessions().find(s => s.id === sessionId);
                            if (!session) return;
                            setActiveSession(session);
                            setActiveTab("messages");
                        }}
                    />
                )}
                {activeTab === "feeds" && <MomentsFeed onCloseApp={onClose} />}
                {activeTab === "me" && (
                    <SkyPage>
                        <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="chat-list-sky" />
                        <UserProfilePanel onClose={() => setActiveTab("messages")} />
                    </SkyPage>
                )}
            </div>

            {/* Bottom Navigation Bar — hide when inside a chat room */}
            <nav className="chat-tab-bar chat-bottom-glass-bar" data-ui="nav" data-over-sky="" style={{ display: tabBarHidden ? "none" : undefined }}>
                <span className="chat-tab-thumb" aria-hidden="true" style={{ transform: `translateX(${TABS.findIndex(({ key }) => key === activeTab) * 100}%)` }} />
                {TABS.map(({ key, label, Icon }) => (
                    <button
                        key={key}
                        type="button"
                        className={`chat-tab ${activeTab === key ? "chat-tab-active" : ""}`}
                        aria-current={activeTab === key ? "page" : undefined}
                        aria-label={key === "messages" && unread > 0 ? `${label}，${unread} 則未讀` : undefined}
                        onClick={() => setActiveTab(key)}
                    >
                        <span className="chat-tab-icon" data-tab={key}>
                            <Icon />
                            {key === "messages" && unread > 0 && <span className="chat-tab-badge" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}
                        </span>
                        <span className="chat-tab-label">{label}</span>
                    </button>
                ))}
            </nav>

            {/* Chat Rooms — all visited sessions stay mounted, only active one is visible */}
            {[...visitedSessions.values()].map(sess => (
                <div key={sess.id} style={{ display: activeSession?.id === sess.id ? undefined : 'none' }} className="chat-room-layer absolute inset-0">
                    <ChatRoom
                        session={sess}
                        active={activeSession?.id === sess.id}
                        onBack={() => setActiveSession(null)}
                        onDeleted={() => {
                            // 會話已刪除：把快取的聊天室一併解除安裝，避免殭屍掛載
                            setVisitedSessions(prev => {
                                const next = new Map(prev);
                                next.delete(sess.id);
                                return next;
                            });
                            setActiveSession(null);
                        }}
                    />
                </div>
            ))}
            {activeMascot && (
                <div className="chat-room-layer absolute inset-0">
                    <MascotChatRoom
                        onBack={() => setActiveMascot(false)}
                        onDeleted={() => setActiveMascot(false)}
                    />
                </div>
            )}
        </div>
    );
});
