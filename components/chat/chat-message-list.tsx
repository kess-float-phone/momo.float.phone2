"use client";

import React, { useState, useEffect, useSyncExternalStore } from "react";
import { MessageCircle, Pin, UserPlus, Users, X } from "lucide-react";
import { ComposeLineIcon, SearchLineIcon } from "./chat-art-icons";
import { CHAT_MESSAGE_PUSHED_EVENT, loadChatSessions, loadChatContacts, ChatSession, createOrGetSession, createGroupSession, pushChatMessage, addChatContact, loadChatMessages, getLastVisibleSessionMessage, getChatMessagePreview } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { Character } from "@/lib/character-types";
import { resolveUserIdentity, USER_IDENTITIES_UPDATED_EVENT } from "@/lib/settings-storage";
import type { UserIdentity } from "@/components/settings/user-identity";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import { clearRequestsForCharacter, dispatchFriendRequestUpdated } from "@/lib/friend-request-storage";
import { UserProfilePanel } from "./user-profile-panel";
import { useChatEntrance } from "./use-chat-entrance";
import { useChatSky } from "./use-chat-sky";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { PageShell } from "@/components/ui/page-shell";
import { GroupCreateModal } from "./group-create-modal";
import { Toggle } from "@/components/ui/form";
import { formatChatUiTime } from "@/lib/chat-time";
import { getChatOfflineTurnPreview, getLastChatOfflineTurn } from "@/lib/chat-offline-storage";
import {
    dismissMergeSignatures,
    findPromptableDuplicateSessionGroups,
    mergeDuplicateSessionGroup,
    type DuplicateSessionGroup,
} from "@/lib/chat-session-merge";
import { kvSet } from "@/lib/kv-db";
import { NameInitial } from "./name-initial";
import { AddFriendCandidates } from "./add-friend-candidates";
import { OnboardingChecklist } from "./onboarding-checklist";
import {
    getMascotLastPreview,
    getMascotChatSnapshot,
    hydrateMascotChat,
    subscribeMascotChat,
} from "@/lib/mascot-chat-store";
import {
    DEFAULT_MASCOT_AVATAR,
    getMascotSettingsSnapshot,
    resolveMascotImageRef,
    subscribeMascotSettings,
    updateMascotSettings,
} from "@/lib/mascot-settings";

function parseTime(value?: string | null): number {
    if (!value) return 0;
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? 0 : time;
}

/** 取兩個時間裡更晚的那個（空值視為最早） */
function pickLaterTime(a?: string | null, b?: string | null): string {
    if (!a) return b || "";
    if (!b) return a;
    return parseTime(a) >= parseTime(b) ? a : b;
}

/**
 * 會話在列表裡是否有內容：線上可見訊息、線下模式記錄都算。
 * 只在線下聊過的會話（或線上記錄被清空的會話）不該從列表裡消失。
 */
function hasSessionListContent(sessionId: string): boolean {
    return Boolean(getLastVisibleSessionMessage(sessionId)) || Boolean(getLastChatOfflineTurn(sessionId));
}

/** 列表排序用的活躍時間：線上最後一條與線下最後一條裡更晚的那個 */
function getSessionListTime(session: ChatSession): string {
    const onlineTime = getLastVisibleSessionMessage(session.id)?.createdAt;
    const offlineTime = getLastChatOfflineTurn(session.id)?.createdAt;
    return pickLaterTime(onlineTime, offlineTime) || session.updatedAt;
}

/** Fallback: find last non-empty, non-system message preview when session preview is empty */
function getLastNonEmptyPreview(sessionId: string): string {
    try {
        const lastVisible = getLastVisibleSessionMessage(sessionId);
        if (lastVisible) {
            const preview = getChatMessagePreview(lastVisible) || lastVisible.content;
            if (preview.trim()) return preview;
        }
        const offlinePreview = getChatOfflineTurnPreview(getLastChatOfflineTurn(sessionId));
        if (offlinePreview.trim()) return offlinePreview;
    } catch { /* ignore */ }
    return "暫無訊息...";
}

/** 列表只放得下一小格：今天給幾點，更早只給日期（昨天、星期三、12月3日），時刻進聊天室看 */
function formatListTime(value: string): string {
    return formatChatUiTime(value).replace(/ \d\d:\d\d$/, "");
}

const NOT_LOADED: ChatSession[] = [];

type ChatMessageListProps = {
    /** 清單讀到（或重讀）會話時交給外層，底部分頁列的未讀總數沿用這一份 */
    onSessionsLoaded?: (sessions: ChatSession[]) => void;
    onCloseApp: () => void;
    activeSession: ChatSession | null;
    onSelectSession: (session: ChatSession | null) => void;
    onSelectMascot: () => void;
};

export function ChatMessageList({ onCloseApp, activeSession, onSelectSession, onSelectMascot, onSessionsLoaded }: ChatMessageListProps) {
    const pageRef = React.useRef<HTMLDivElement>(null);
    const enter = useChatEntrance("messages", pageRef);
    useChatSky(pageRef);
    // 分頁籤黏到標題列下面時才補一片天空遮住捲過去的列
    const horizonRef = React.useRef<HTMLDivElement>(null);
    useEffect(() => {
        const mark = horizonRef.current;
        if (!mark || typeof IntersectionObserver === "undefined") return;
        const observer = new IntersectionObserver(([entry]) => {
            pageRef.current?.toggleAttribute("data-tabs-stuck", !entry.isIntersecting);
        }, { root: mark.parentElement, rootMargin: "-1px 0px 0px 0px" });
        observer.observe(mark);
        return () => observer.disconnect();
    }, []);
    const [sessions, setSessions] = useState<ChatSession[]>(NOT_LOADED);
    useEffect(() => { if (sessions !== NOT_LOADED) onSessionsLoaded?.(sessions); }, [onSessionsLoaded, sessions]);
    const [listFilter, setListFilter] = useState("");
    const [isSearching, setIsSearching] = useState(false);
    const [listTab, setListTab] = useState<"all" | "private" | "group">("all");
    const [showPlusMenu, setShowPlusMenu] = useState(false);
    const plusMenuRef = React.useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!showPlusMenu) return;
        const handler = (e: PointerEvent) => {
            if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
                setShowPlusMenu(false);
            }
        };
        document.addEventListener("pointerdown", handler);
        return () => document.removeEventListener("pointerdown", handler);
    }, [showPlusMenu]);
    const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchResult, setSearchResult] = useState<Character | undefined>(undefined);
    // undefined: not searched yet, null: searched and not found, Character: found

    const [isSendingRequest, setIsSendingRequest] = useState(false);
    const [greetingText, setGreetingText] = useState("");

    const [showUserProfile, setShowUserProfile] = useState(false);
    const [showContactPicker, setShowContactPicker] = useState(false);
    const [showGroupCreate, setShowGroupCreate] = useState(false);
    // 重複會話合併彈窗：進列表時檢測一次，使用者按組勾選
    const [mergePrompt, setMergePrompt] = useState<DuplicateSessionGroup[] | null>(null);
    const [mergeSelected, setMergeSelected] = useState<Set<string>>(new Set());
    const [identity, setIdentity] = useState<UserIdentity | null>(null);
    const mascotSettings = useSyncExternalStore(subscribeMascotSettings, getMascotSettingsSnapshot, getMascotSettingsSnapshot);
    const mascotChat = useSyncExternalStore(subscribeMascotChat, getMascotChatSnapshot, getMascotChatSnapshot);
    const [mascotAvatarUrl, setMascotAvatarUrl] = useState(mascotSettings.avatarImage || DEFAULT_MASCOT_AVATAR);

    useEffect(() => {
        setIdentity(resolveUserIdentity());
        const syncIdentity = () => setIdentity(resolveUserIdentity());
        window.addEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
        return () => window.removeEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
    }, []);

    useEffect(() => {
        void hydrateMascotChat();
    }, []);

    useEffect(() => {
        let cancelled = false;
        resolveMascotImageRef(mascotSettings.avatarImage).then((url) => {
            if (!cancelled) setMascotAvatarUrl(url);
        });
        return () => { cancelled = true; };
    }, [mascotSettings.avatarImage]);

    useEffect(() => {
        if (!activeSession) {
            setSessions(loadChatSessions());
        }
    }, [activeSession]);

    useEffect(() => {
        const refreshSessions = () => setSessions([...loadChatSessions()]);
        window.addEventListener("weixin-messages-updated", refreshSessions);
        window.addEventListener("chat-messages-updated", refreshSessions);
        window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, refreshSessions);
        window.addEventListener("characters-updated", refreshSessions);
        return () => {
            window.removeEventListener("weixin-messages-updated", refreshSessions);
            window.removeEventListener("chat-messages-updated", refreshSessions);
            window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, refreshSessions);
            window.removeEventListener("characters-updated", refreshSessions);
        };
    }, []);

    // 進列表時檢測重複會話（同一角色的單聊 / 同一批成員的群聊），預設全選
    useEffect(() => {
        const groups = findPromptableDuplicateSessionGroups();
        if (groups.length === 0) return;
        setMergePrompt(groups);
        setMergeSelected(new Set(groups.map(g => g.signature)));
    }, []);

    const handleMergeConfirm = () => {
        if (!mergePrompt) return;
        for (const group of mergePrompt) {
            if (mergeSelected.has(group.signature)) mergeDuplicateSessionGroup(group);
        }
        // 沒勾的按簽名記賬：這批會話不再提醒，新出現的重複照常提示
        dismissMergeSignatures(mergePrompt.filter(g => !mergeSelected.has(g.signature)).map(g => g.signature));
        setMergePrompt(null);
        setSessions(loadChatSessions());
    };

    const openContactPicker = () => { setShowPlusMenu(false); setShowContactPicker(true); };
    const openGroupCreate = () => { setShowPlusMenu(false); setShowGroupCreate(true); };
    const openAddFriend = () => {
        setShowPlusMenu(false);
        setIsSearchModalOpen(true);
        setSearchQuery("");
        setSearchResult(undefined);
        setIsSendingRequest(false);
        setGreetingText(identity?.name ? `我是${identity.name}` : "你好");
    };

    const handleMergeDismiss = () => {
        if (!mergePrompt) return;
        dismissMergeSignatures(mergePrompt.map(g => g.signature));
        setMergePrompt(null);
    };

    return (
        <div ref={pageRef} className={`chat-list-page relative flex-1 h-full ${enter}`} data-searching={isSearching || undefined}>
            <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="chat-list-sky" />
            <PageShell
                className="chat-inbox"
                onBack={onCloseApp}
                title={isSearching ? (
                    <input
                        className="chat-search-input chat-list-search"
                        aria-label="搜尋聊天"
                        placeholder="搜尋聊天…"
                        autoFocus
                        value={listFilter}
                        onChange={(e) => setListFilter(e.target.value)}
                    />
                ) : "聊天"}
                rightAction={
                    <span className="chat-list-actions" ref={plusMenuRef}>
                        <button
                            type="button"
                            className="page-back-btn"
                            aria-label={isSearching ? "結束搜尋" : "搜尋"}
                            onClick={() => { setIsSearching(!isSearching); setListFilter(""); setShowPlusMenu(false); }}
                        >
                            {isSearching ? <X size={22} strokeWidth={1.25} /> : <SearchLineIcon />}
                        </button>
                        <button
                            onClick={() => setShowPlusMenu(!showPlusMenu)}
                            className="page-back-btn"
                            type="button"
                            aria-label="新增"
                            aria-expanded={showPlusMenu}
                        >
                            <ComposeLineIcon />
                        </button>

                        {showPlusMenu && (
                            <div className="g-dropdown chat-list-menu">
                                <div className="chat-list-me">
                                    <span className="chat-list-me-avatar">
                                        {identity?.avatarUrl ? <img src={identity.avatarUrl} alt="" /> : <NameInitial name={identity?.name || "使用者"} />}
                                    </span>
                                    <span className="chat-list-me-name">{identity?.name || "使用者"}</span>
                                    <span className="chat-list-me-status">線上</span>
                                </div>
                                <MenuOption icon={<MessageCircle size={19} strokeWidth={1.5} />} label="發起聊天" onClick={openContactPicker} />
                                <MenuOption icon={<Users size={19} strokeWidth={1.5} />} label="建立群聊" onClick={openGroupCreate} />
                                <MenuOption icon={<UserPlus size={19} strokeWidth={1.5} />} label="新增好友" onClick={openAddFriend} />
                            </div>
                        )}
                    </span>
                }
            >
                <div ref={horizonRef} className="chat-list-horizon" aria-hidden="true" />
                <div className="chat-list-tabs" role="group" aria-label="篩選聊天">
                    {(["all", "private", "group"] as const).map(tab => (
                        <button
                            key={tab}
                            type="button"
                            className={`chat-list-tab${listTab === tab ? " active" : ""}`}
                            aria-pressed={listTab === tab}
                            onClick={() => setListTab(tab)}
                        >
                            {{ all: "全部", private: "私聊", group: "群聊" }[tab]}
                        </button>
                    ))}
                </div>
                <div className="chat-inbox-results">
                    <OnboardingChecklist onOpenSession={onSelectSession} />
                    {(() => {
                            const contactIds = new Set(loadChatContacts().map(c => c.characterId));
                            const allChars = loadCharacters();
                            const keyword = listFilter.trim().toLowerCase();
                            const showMascot = mascotSettings.chatEnabled
                                && listTab !== "group"
                                && (!keyword || (mascotSettings.nickname || "AI助手").toLowerCase().includes(keyword));
                            const regularItems = [...sessions]
                            .filter(s => {
                                if (!(s.isGroup || contactIds.has(s.contactId))) return false;
                                if (!hasSessionListContent(s.id)) return false;
                                if (listTab === "private" && s.isGroup) return false;
                                if (listTab === "group" && !s.isGroup) return false;
                                if (!keyword) return true;
                                if (s.isGroup) return (s.groupName || "群聊").toLowerCase().includes(keyword);
                                const name = s.alias || allChars.find(c => c.id === s.contactId)?.name || "";
                                return name.toLowerCase().includes(keyword);
                            })
                            .sort((a, b) => {
                                if (a.isPinned && !b.isPinned) return -1;
                                if (!a.isPinned && b.isPinned) return 1;
                                const aTime = getSessionListTime(a);
                                const bTime = getSessionListTime(b);
                                return parseTime(bTime) - parseTime(aTime);
                            })
                            .map(s => (
                                <SessionItem key={s.id} session={s} onSelect={() => onSelectSession(s)} isPinned={!!s.isPinned} />
                            ));
                            if (!showMascot && regularItems.length === 0) {
                                return (
                                    <div className="chat-inbox-rows chat-list-empty">
                                        <p>{keyword ? "找不到符合的聊天" : listTab === "group" ? "還沒有群聊" : "還沒有聊天"}</p>
                                        {!keyword && (
                                            <button type="button" className="chat-list-start" onClick={listTab === "group" ? openGroupCreate : openContactPicker}>
                                                {listTab === "group" ? <Users size={17} strokeWidth={1.5} /> : <MessageCircle size={17} strokeWidth={1.5} />}
                                                {listTab === "group" ? "建立群聊" : "發起聊天"}
                                            </button>
                                        )}
                                    </div>
                                );
                            }
                            return (
                                <div className="chat-inbox-rows">
                                    {showMascot && (
                                        <MascotSessionItem
                                            name={mascotSettings.nickname || "AI助手"}
                                            avatarUrl={mascotAvatarUrl}
                                            preview={getMascotLastPreview()}
                                            isThinking={mascotChat.isThinking}
                                            onSelect={onSelectMascot}
                                        />
                                    )}
                                    {regularItems}
                                </div>
                            );
                        })()}
                </div>
            </PageShell>

            {/* Add Friend Search Modal */}
            {isSearchModalOpen && (
                <div className="chat-list-subpage">
                <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" />
                <div className="relative z-[1] h-full">
                <PageShell title="新增好友" onBack={() => {
                    // 一層一層退：申請 → 名片 → 搜尋 → 關閉
                    if (isSendingRequest) setIsSendingRequest(false);
                    else if (searchResult) setSearchResult(undefined);
                    else setIsSearchModalOpen(false);
                }}>

                    {!searchResult && (
                        <div className="page-menu">
                            <div className="menu-group">
                                <div className="menu-item">
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--c-icon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                                    <input
                                        autoFocus
                                        placeholder="名字或帳號"
                                        value={searchQuery}
                                        onChange={(e) => {
                                            setSearchQuery(e.target.value);
                                            setSearchResult(undefined);
                                        }}
                                        className="ui-input ui-input-inline"
                                    />
                                    {searchQuery && (
                                        <button onClick={() => setSearchQuery("")} className="ui-bare-btn text-[var(--c-icon)]">
                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.41 7 12 10.59 15.59 7 17 8.41 13.41 12 17 15.59z" /></svg>
                                        </button>
                                    )}
                                </div>

                            </div>

                            {/* 已有角色卡但還不在聯絡人裡的直接列出來，打字就即時篩 */}
                            <AddFriendCandidates
                                characters={loadCharacters()}
                                contactIds={new Set(loadChatContacts().map(c => c.characterId))}
                                query={searchQuery}
                                onPick={setSearchResult}
                                onOpenFriend={c => {
                                    setIsSearchModalOpen(false);
                                    setSearchQuery("");
                                    onSelectSession(createOrGetSession(c.id));
                                }}
                                assistant={mascotSettings.chatEnabled ? null : (
                                    <button
                                        type="button"
                                        className="menu-item"
                                        onClick={() => {
                                            updateMascotSettings({ chatEnabled: true });
                                            setIsSearchModalOpen(false);
                                            setSearchQuery("");
                                            setSearchResult(undefined);
                                            onSelectMascot();
                                        }}
                                    >
                                        <div className="add-friend-avatar" style={{ width: 36, height: 36, borderRadius: 8, overflow: "hidden", flexShrink: 0, background: "#fff" }}>
                                            <img src={mascotAvatarUrl} className="w-full h-full object-contain p-[2px]" alt="" />
                                        </div>
                                        <div className="menu-label-group" style={{ minWidth: 0 }}>
                                            <span className="menu-label">AI助手</span>
                                            <span className="menu-desc">內建創作助手</span>
                                        </div>
                                    </button>
                                )}
                            />
                        </div>
                    )}

                    {searchResult && !isSendingRequest && (
                        <div className="page-menu">
                            <div className="menu-group">
                                <div className="menu-item !items-start">
                                    <div className="add-friend-avatar">
                                        {searchResult.avatar ? (
                                            <img src={searchResult.avatar} className="w-full h-full object-cover" alt="" />
                                        ) : (
                                            <NameInitial name={searchResult.name} />
                                        )}
                                    </div>
                                    <div className="menu-label-group">
                                        <div className="ts-18 font-bold text-[var(--c-text-title)] mb-1">{searchResult.name || "UNNAMED"}</div>
                                        <div className="menu-desc">帳號：{searchResult.wechatID || searchResult.id}</div>
                                    </div>
                                </div>
                            </div>
                            <button
                                onClick={() => setIsSendingRequest(true)}
                                className="ui-btn ui-btn-success w-full"
                            >
                                加為好友
                            </button>
                        </div>
                    )}

                    {isSendingRequest && searchResult && (
                        <div className="page-menu">
                            <p className="menu-group-desc mx-0">傳送好友申請</p>
                            <div className="menu-group">
                                <div className="menu-item !items-start">
                                    <textarea
                                        autoFocus
                                        value={greetingText}
                                        onChange={e => setGreetingText(e.target.value)}
                                        placeholder="寫一句打招呼的話…"
                                        className="ui-textarea ui-input-inline min-h-[60px]"
                                    />
                                    <button onClick={() => setGreetingText("")} className="ui-bare-btn text-[var(--c-icon)]">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" /></svg>
                                    </button>
                                </div>
                            </div>
                            <div className="flex flex-col gap-3">
                                <button
                                    onClick={() => {
                                        // 1. Add to contacts
                                        addChatContact(searchResult.id);
                                        clearRequestsForCharacter(searchResult.id);
                                        dispatchFriendRequestUpdated();
                                        // 2. Create or get session
                                        const newSession = createOrGetSession(searchResult.id);

                                        // Check if re-adding (session already has messages)
                                        const isReAdd = loadChatMessages(newSession.id).length > 0;

                                        // Resolve character-bound user identity
                                        const charIdentity = resolveUserIdentity(searchResult.id, "chat");
                                        const userName = charIdentity?.name || identity?.name || "你";

                                        // 3. Insert system message(s)
                                        if (isReAdd) {
                                            // Re-add: single message with both lines for memory
                                            const charName = searchResult.name || "使用者";
                                            pushChatMessage({
                                                sessionId: newSession.id,
                                                role: "system",
                                                content: `${userName}向${charName}發起了好友申請\n${charName}通過了好友申請`,
                                                status: "sent"
                                            });
                                            // Set flag to trigger AI reply on chat room mount
                                            kvSet(PENDING_REPLY_PREFIX + newSession.id, "1");
                                        } else {
                                            pushChatMessage({
                                                sessionId: newSession.id,
                                                role: "system",
                                                content: `${userName}已添加了${searchResult.name || "使用者"}，現在可以開始聊天了。`,
                                                status: "sent"
                                            });
                                        }

                                        // 4. Insert user greeting message if any
                                        if (greetingText.trim()) {
                                            pushChatMessage({
                                                sessionId: newSession.id,
                                                role: "user",
                                                content: greetingText.trim(),
                                                status: "sent"
                                            });
                                        }

                                        // 6. Open Chat
                                        setSessions(loadChatSessions());
                                        onSelectSession(newSession);
                                        setIsSearchModalOpen(false);
                                        setSearchQuery("");
                                        setSearchResult(undefined);
                                        setIsSendingRequest(false);
                                    }}
                                    className="ui-btn ui-btn-success w-full"
                                >
                                    傳送
                                </button>
                                <button
                                    onClick={() => setIsSendingRequest(false)}
                                    className="ui-btn ui-btn-ghost w-full"
                                >
                                    取消
                                </button>
                            </div>
                        </div>
                    )}
                </PageShell>
                </div>
                </div>
            )}

            {/* Contact Picker */}
            {showContactPicker && (
                <ContactPicker
                    onClose={() => setShowContactPicker(false)}
                    onSelect={(charId) => {
                        const session = createOrGetSession(charId);
                        setSessions(loadChatSessions());
                        onSelectSession(session);
                        setShowContactPicker(false);
                    }}
                />
            )}

            {/* Merge Duplicate Sessions Modal */}
            {mergePrompt && (
                <div className="modal-overlay" onClick={() => setMergePrompt(null)}>
                    <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                        <span className="modal-header-title">檢測到相同角色的重複會話</span>
                        <p className="ts-13 text-[var(--c-text)] opacity-80 mb-3">
                            勾選要合併的組：聊天記錄（含線下）將併入最近活躍的會話，其餘重複會話被刪除；不勾選的組之後不再提醒。
                        </p>
                        <div className="flex flex-col gap-2 w-full max-h-[40vh] overflow-y-auto mb-3">
                            {mergePrompt.map(group => (
                                <div key={group.signature} className="flex items-center gap-3 p-2 rounded-lg bg-[var(--c-input)]">
                                    <div className="flex-1 overflow-hidden">
                                        <div className="ts-14 font-medium text-[var(--c-text-title)] truncate">
                                            {group.isGroup ? "群聊 " : "單聊 "}{group.label}
                                        </div>
                                        <div className="ts-12 text-[var(--c-icon)] truncate">
                                            {group.sessions.length} 個會話
                                            {group.isGroup ? ` · 成員：${group.memberNames.join("、")}` : ""}
                                        </div>
                                    </div>
                                    <Toggle
                                        checked={mergeSelected.has(group.signature)}
                                        onChange={(next) => {
                                            setMergeSelected(prev => {
                                                const nextSet = new Set(prev);
                                                if (next) nextSet.add(group.signature);
                                                else nextSet.delete(group.signature);
                                                return nextSet;
                                            });
                                        }}
                                    />
                                </div>
                            ))}
                        </div>
                        <div className="flex gap-2 w-full">
                            <button className="ui-btn ui-btn-ghost flex-1" onClick={handleMergeDismiss}>
                                暫不合並
                            </button>
                            <button
                                className="ui-btn ui-btn-primary flex-1"
                                disabled={mergeSelected.size === 0}
                                onClick={handleMergeConfirm}
                            >
                                合併所選
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Group Create Modal */}
            {showGroupCreate && (
                <GroupCreateModal
                    onClose={() => setShowGroupCreate(false)}
                    onCreate={(groupName, participantIds, isSpectator) => {
                        const newSession = createGroupSession(groupName, participantIds, { isSpectator });
                        const userName = resolveUserIdentity()?.name ?? "使用者";
                        const allChars = loadCharacters();
                        const memberNames = participantIds
                            .map(id => allChars.find(c => c.id === id)?.name ?? "未知")
                            .join("、");
                        pushChatMessage({
                            sessionId: newSession.id,
                            role: "system",
                            // 圍觀群：使用者不在群裡，開群訊息不能提到使用者
                            content: isSpectator
                                ? `${memberNames}加入了群聊`
                                : `${userName}邀請${memberNames}加入群聊`,
                            status: "sent",
                        });
                        setSessions(loadChatSessions());
                        onSelectSession(newSession);
                        setShowGroupCreate(false);
                    }}
                />
            )}

            {/* User Profile Panel */}
            {showUserProfile && (
                <UserProfilePanel onClose={() => { setShowUserProfile(false); setIdentity(resolveUserIdentity()); }} className="absolute inset-0 z-[100]" />
            )}
        </div>
    );
}

function MenuOption({ icon, label, onClick }: { icon: React.ReactNode, label: string, onClick?: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="menu-option-border flex items-center gap-3 px-4 py-3 ts-14 text-[var(--c-text)] cursor-pointer"
        >
            <span className="flex items-center text-[var(--c-text)]">{icon}</span>
            <span>{label}</span>
        </button>
    );
}

function MascotSessionItem({
    name,
    avatarUrl,
    preview,
    isThinking,
    onSelect,
}: {
    name: string;
    avatarUrl: string;
    preview: string;
    isThinking: boolean;
    onSelect: () => void;
}) {
    return (
        <div className="minimal-list-item" onClick={onSelect} role="button" tabIndex={0} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(); } }}>
            <div className="minimal-avatar-wrapper bg-white">
                <img src={avatarUrl} className="w-full h-full object-contain pointer-events-none rounded-full p-[2px]" alt="" />
            </div>
            <div className="chat-inbox-copy flex-1 overflow-hidden flex flex-col justify-center gap-1">
                <div className="flex justify-between items-center">
                    <span className="ts-16 font-medium text-[var(--c-text-title)] truncate">{name}</span>
                    <span className="chat-inbox-time ts-12 text-[var(--c-icon)] font-medium">AI</span>
                </div>
                <div className="flex justify-between items-center gap-2">
                    <span className="ts-13 text-[var(--c-text)] opacity-80 truncate font-normal">
                        {isThinking ? "正在思考..." : preview}
                    </span>
                </div>
            </div>
        </div>
    );
}

function ContactPicker({ onClose, onSelect }: { onClose: () => void; onSelect: (charId: string) => void }) {
    const contacts = loadChatContacts();
    const chars = loadCharacters();

    const enrichedContacts = contacts
        .map(c => ({ ...c, char: chars.find(ch => ch.id === c.characterId) }))
        .filter(c => c.char) as (typeof contacts[number] & { char: Character })[];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                <span className="modal-header-title">選擇聯絡人</span>
                {enrichedContacts.length === 0 ? (
                    <span className="menu-desc">還沒有聯絡人，先從右上角「新增」加好友</span>
                ) : (
                    <div className="chat-contact-list">
                        {enrichedContacts.map(c => (
                            <div
                                key={c.characterId}
                                className="chat-contact-item"
                                onClick={() => onSelect(c.characterId)}
                            >
                                <div className="chat-contact-avatar">
                                    {c.char.avatar ? (
                                        <img src={c.char.avatar} alt="" />
                                    ) : (
                                        <NameInitial name={c.char.name} />
                                    )}
                                </div>
                                <span className="chat-contact-name">{c.char.name}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

function SessionItem({ session, onSelect, isPinned }: { session: ChatSession, onSelect: () => void, isPinned?: boolean }) {
    const chars = loadCharacters();
    const character = chars.find(c => c.id === session.contactId);
    const lastVisibleMessage = getLastVisibleSessionMessage(session.id);
    const lastOfflineTurn = getLastChatOfflineTurn(session.id);
    // 線下記錄比線上訊息新時（含只在線下聊過的會話），列表展示線下摘要
    const offlineIsNewer = Boolean(lastOfflineTurn)
        && parseTime(lastOfflineTurn?.createdAt) > parseTime(lastVisibleMessage?.createdAt);
    const onlinePreview = lastVisibleMessage ? (getChatMessagePreview(lastVisibleMessage) || lastVisibleMessage.content) : "";
    const preview = offlineIsNewer ? getChatOfflineTurnPreview(lastOfflineTurn) : onlinePreview;
    const displayTime = pickLaterTime(lastVisibleMessage?.createdAt, lastOfflineTurn?.createdAt) || session.updatedAt;

    // Group chat: build grid of participant avatars (2×2)
    const isGroup = session.isGroup;
    const userIdentity = isGroup ? resolveUserIdentity(undefined, "group_chat") : null;
    const groupAvatarItems = isGroup
        ? [
            ...(userIdentity ? [{ id: "self", name: userIdentity.name || "我", avatar: userIdentity.avatarUrl || "" }] : []),
            ...((session.participantIds || [])
                .map(id => chars.find(c => c.id === id))
                .filter(Boolean) as Character[])
                .map(c => ({ id: c.id, name: c.name, avatar: c.avatar || "" })),
        ].slice(0, 4)
        : [];

    return (
        <div
            data-unread={session.unreadCount > 0 || undefined}
            className={`minimal-list-item${isPinned ? ' chat-pinned' : ''}`}
            onClick={onSelect}
            role="button" tabIndex={0} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onSelect(); } }}
        >
            {isGroup ? (
                <div className="minimal-avatar-wrapper chat-list-group-avatar" data-count={groupAvatarItems.length}>
                    {groupAvatarItems.length === 0 && <NameInitial name={session.groupName || "群"} />}
                    {groupAvatarItems.map((c) => c.avatar
                        ? <img key={c.id} src={c.avatar} className="pointer-events-none" alt="" />
                        : <NameInitial key={c.id} name={c.name} />)}
                </div>
            ) : (
                <div className="minimal-avatar-wrapper">
                    {character?.avatar ? (
                        <img src={character.avatar} className="w-full h-full object-cover pointer-events-none rounded-full" alt="" />
                    ) : (
                        <NameInitial name={session.alias || character?.name} />
                    )}
                </div>
            )}
            {isPinned && <span className="chat-inbox-pin"><Pin size={11} aria-label="已置頂" /></span>}
            <div className="chat-inbox-copy flex-1 overflow-hidden flex flex-col justify-center gap-1">
                <div className="flex justify-between items-center">
                    <span className="ts-16 font-medium text-[var(--c-text-title)] truncate">
                        {isGroup ? (session.groupName || "群聊") : (session.alias || character?.name || `User_${session.contactId.slice(-4)}`)}
                    </span>
                    <span className="chat-inbox-time ts-12 text-[var(--c-icon)] font-medium">
                        {formatListTime(displayTime)}
                    </span>
                </div>
                <div className="flex justify-between items-center gap-2">
                    <span className="ts-13 text-[var(--c-text)] opacity-80 truncate font-normal">
                        {preview || getLastNonEmptyPreview(session.id)}
                    </span>
                    {session.unreadCount > 0 && (
                        <span
                            className="chat-inbox-unread"
                            data-single={session.unreadCount === 1 || undefined}
                            aria-label={`${session.unreadCount} 條未讀訊息`}
                        >
                            {session.unreadCount > 99 ? "99+" : session.unreadCount}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}
