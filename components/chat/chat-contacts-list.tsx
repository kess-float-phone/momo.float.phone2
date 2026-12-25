"use client";

import React, { useState, useEffect, useCallback, useRef, useMemo, useDeferredValue, useSyncExternalStore } from "react";
import { loadChatContacts, ChatContact, createOrGetSession, ChatSession, addChatContact, pushChatMessage, loadChatMessages } from "@/lib/chat-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import { loadCharacters } from "@/lib/character-storage";
import { Character } from "@/lib/character-types";
import { loadMomentPosts } from "@/lib/moments-storage";
import {
    getPendingFriendRequests,
    clearRequestsForCharacter,
    updateFriendRequestStatus,
    dispatchFriendRequestUpdated,
    type FriendRequest,
} from "@/lib/friend-request-storage";
import { handleAcceptFriendRequest, triggerRejectReaction } from "@/lib/friend-request-engine";
import { PageShell } from "@/components/ui/page-shell";
import { pinyin } from "pinyin-pro";
import { kvSet } from "@/lib/kv-db";
import { scrollElementWithinContainer } from "@/lib/dom-scroll";
import { useChatSky } from "./use-chat-sky";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { UserPlus } from "lucide-react";
import { NameInitial } from "./name-initial";
import { SearchLineIcon } from "./chat-art-icons";
import { AddFriendCandidates } from "./add-friend-candidates";
import {
    DEFAULT_MASCOT_AVATAR,
    getMascotSettingsSnapshot,
    resolveMascotImageRef,
    subscribeMascotSettings,
    updateMascotSettings,
} from "@/lib/mascot-settings";

type ChatContactsListProps = {
    onCloseApp: () => void;
    onSelectSession: (session: ChatSession | null) => void;
    onSelectMascot: () => void;
    /** 名片點選「加好友」：切到本 tab 後待開啟新增頁的角色 id */
    pendingAddContactId?: string | null;
    onPendingAddContactConsumed?: () => void;
    /** 名片來源的新增頁按返回時回到原聊天室 */
    onPendingAddContactBack?: () => void;
};

/** 一次先畫這麼多人，捲到接近底部再補下一批；人再多，切過來的時間都一樣 */
const CONTACT_BATCH = 24;
/** 姓氏字首查過就記住：打字搜尋、重新整理時不用每個人重查拼音 */
const initialCache = new Map<string, string>();
const nameOrder = new Intl.Collator();

export function ChatContactsList({ onCloseApp, onSelectSession, onSelectMascot, pendingAddContactId, onPendingAddContactConsumed, onPendingAddContactBack }: ChatContactsListProps) {
    const [contacts, setContacts] = useState<(ChatContact & { char?: Character })[]>([]);
    const [contactFilter, setContactFilter] = useState("");
    const [latestPost, setLatestPost] = useState<Record<string, string>>({});
    const [pendingRequests, setPendingRequests] = useState<FriendRequest[]>([]);
    const [showRequestList, setShowRequestList] = useState(false);
    const [selectedRequest, setSelectedRequest] = useState<FriendRequest | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isAddFriendOpen, setIsAddFriendOpen] = useState(false);
    const [addQuery, setAddQuery] = useState("");
    const [addResult, setAddResult] = useState<Character | undefined>(undefined);
    const [isSendingAdd, setIsSendingAdd] = useState(false);
    const [greetingText, setGreetingText] = useState("");
    // 新增頁是否由名片開啟：返回時應回到原聊天室而非聯絡人列表
    const addFromCardRef = useRef(false);
    const mascotSettings = useSyncExternalStore(subscribeMascotSettings, getMascotSettingsSnapshot, getMascotSettingsSnapshot);
    const [mascotAvatarUrl, setMascotAvatarUrl] = useState(mascotSettings.avatarImage || DEFAULT_MASCOT_AVATAR);

    const identity = useMemo(() => resolveUserIdentity(), []);
    const chars = useMemo(() => loadCharacters(), []);
    const deferredContactFilter = useDeferredValue(contactFilter);
    const bodyRef = useRef<HTMLDivElement>(null);
    const pageRef = useRef<HTMLDivElement>(null);
    useChatSky(pageRef);
    const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const [shown, setShown] = useState(CONTACT_BATCH);
    const moreRef = useRef<HTMLDivElement>(null);
    const [jumpTo, setJumpTo] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        resolveMascotImageRef(mascotSettings.avatarImage).then((url) => {
            if (!cancelled) setMascotAvatarUrl(url);
        });
        return () => { cancelled = true; };
    }, [mascotSettings.avatarImage]);

    // 名片點選「新增到通訊錄」：phone-chat-app 切到本 tab 後由 prop 傳入待新增角色，
    // 開啟新增頁並預載資料（本元件僅在 tab 啟用時掛載，不能直接監聽事件）
    useEffect(() => {
        if (!pendingAddContactId) return;
        const found = loadCharacters().find(c => c.id === pendingAddContactId);
        onPendingAddContactConsumed?.();
        if (!found) return;
        addFromCardRef.current = true;
        setIsAddFriendOpen(true);
        setAddQuery(found.wechatID || found.id);
        setAddResult(found);
        setIsSendingAdd(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingAddContactId]);

    /** Get the pinyin initial letter (uppercase A-Z), fallback to # */
    function getInitial(name: string): string {
        if (!name) return "#";
        const first = name.charAt(0);
        // Already A-Z or a-z
        if (/[a-zA-Z]/.test(first)) return first.toUpperCase();
        const cached = initialCache.get(first);
        if (cached) return cached;
        // Chinese → pinyin
        let letter = "#";
        const py = pinyin(first, { toneType: "none", type: "array" });
        if (py.length > 0 && /[a-zA-Z]/.test(py[0].charAt(0))) {
            letter = py[0].charAt(0).toUpperCase();
        }
        initialCache.set(first, letter);
        return letter;
    }

    const refresh = useCallback(() => {
        const rawContacts = loadChatContacts();
        const charById = new Map(chars.map(ch => [ch.id, ch]));
        const enriched = rawContacts.map(c => ({
            ...c,
            char: charById.get(c.characterId)
        })).filter(c => c.char);
        enriched.sort((a, b) => nameOrder.compare(a.char?.name || "", b.char?.name || ""));
        setContacts(enriched);

        const posts = loadMomentPosts();
        const map: Record<string, string> = {};
        for (const p of posts) {
            if (!map[p.authorId]) map[p.authorId] = p.content;
        }
        setLatestPost(map);

        setPendingRequests(getPendingFriendRequests());
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        refresh();
        const handler = () => refresh();
        window.addEventListener("friend-requests-updated", handler);
        return () => window.removeEventListener("friend-requests-updated", handler);
    }, [refresh]);

    /** Group contacts by pinyin initial */
    const { grouped, indexLetters } = useMemo(() => {
        const keyword = deferredContactFilter.trim().toLowerCase();
        const filtered = keyword
            ? contacts.filter(c => (c.char?.name || "").toLowerCase().includes(keyword))
            : contacts;
        const map: Record<string, typeof contacts> = {};
        for (const c of filtered) {
            const letter = getInitial(c.char?.name || "");
            (map[letter] ??= []).push(c);
        }
        // Sort keys: A-Z first, then #
        const sorted = Object.keys(map).sort((a, b) => {
            if (a === "#") return 1;
            if (b === "#") return -1;
            return a.localeCompare(b);
        });
        return { grouped: map, indexLetters: sorted };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [contacts, deferredContactFilter]);

    // 每個字母從第幾個人開始；畫到 shown 為止
    const { sectionStart, total } = useMemo(() => {
        const sectionStart: Record<string, number> = {};
        let total = 0;
        for (const letter of indexLetters) { sectionStart[letter] = total; total += grouped[letter].length; }
        return { sectionStart, total };
    }, [grouped, indexLetters]);

    useEffect(() => {
        const mark = moreRef.current;
        if (!mark || shown >= total) return;
        const watcher = new IntersectionObserver(
            entries => { if (entries.some(e => e.isIntersecting)) setShown(n => n + CONTACT_BATCH); },
            { root: bodyRef.current, rootMargin: "0px 0px 900px 0px" },
        );
        watcher.observe(mark);
        return () => watcher.disconnect();
    }, [shown, total]);

    // 按右側字母：還沒畫到的先補到那一段（多一批，才捲得到頂），再捲過去
    const jumpToLetter = (letter: string) => {
        setShown(n => Math.max(n, sectionStart[letter] + CONTACT_BATCH));
        setJumpTo(letter);
    };
    useEffect(() => {
        if (!jumpTo) return;
        setJumpTo(null);
        scrollElementWithinContainer(bodyRef.current, sectionRefs.current[jumpTo], { behavior: "smooth", block: "start" });
    }, [jumpTo]);

    const handleAccept = async (req: FriendRequest) => {
        setIsProcessing(true);
        try {
            const session = await handleAcceptFriendRequest(req.characterId, req.message);
            setSelectedRequest(null);
            setShowRequestList(false);
            refresh();
            onSelectSession(session);
        } catch (err) {
            console.warn("[Contacts] Accept friend request failed:", err);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleReject = async (req: FriendRequest) => {
        setIsProcessing(true);
        try {
            updateFriendRequestStatus(req.id, "rejected");
            dispatchFriendRequestUpdated();
            setSelectedRequest(null);

            // Trigger AI's next attempt (fire-and-forget)
            triggerRejectReaction(req.characterId).catch(() => {});
            refresh();
        } finally {
            setIsProcessing(false);
        }
    };

    const getCharForRequest = (req: FriendRequest) =>
        chars.find(c => c.id === req.characterId);

    return (
        <div ref={pageRef} className="chat-list-page chat-sky-inner chat-contacts-page relative flex-1 h-full">
            <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" className="chat-list-sky" />
            <PageShell
                className="chat-inbox"
                title="聯絡人"
                onBack={onCloseApp}
                bodyRef={bodyRef}
                rightAction={
                    <button
                        className="page-back-btn"
                        type="button"
                        aria-label="新增好友"
                        onClick={() => {
                            addFromCardRef.current = false;
                            setIsAddFriendOpen(true);
                            setAddQuery("");
                            setAddResult(undefined);
                            setIsSendingAdd(false);
                            setGreetingText(identity?.name ? `我是${identity.name}` : "你好");
                        }}
                    >
                        <UserPlus size={23} strokeWidth={1.25} />
                    </button>
                }
            >
            <div className="chat-contacts-body">
                {/* Search bar */}
                <div className="chat-contacts-search">
                    <div className="chat-search-bar">
                        <SearchLineIcon />
                        <input
                            className="chat-search-input ts-15 w-full bg-transparent outline-none text-[var(--c-text-title)] placeholder:text-[var(--c-icon)]"
                            placeholder="搜尋聯絡人…"
                            value={contactFilter}
                            onChange={(e) => setContactFilter(e.target.value)}
                        />
                    </div>
                </div>

                {/* New Friends entry */}
                <div className="chat-inbox-rows">
                    <div
                        className="minimal-list-item"
                        onClick={() => setShowRequestList(true)}
                    >
                        <div className="minimal-avatar-wrapper chat-contacts-new"><UserPlus size={22} strokeWidth={1.3} /></div>
                        <div className="chat-inbox-copy flex-1 overflow-hidden flex flex-col justify-center">
                            <div className="ts-16 font-medium text-[var(--c-text-title)]">新的朋友</div>
                        </div>
                        {pendingRequests.length > 0 && (
                            <div className="minimal-unread-count ml-auto shrink-0" aria-label={`${pendingRequests.length} 則好友申請`}>{pendingRequests.length > 99 ? "99+" : pendingRequests.length}</div>
                        )}
                    </div>

                {mascotSettings.chatEnabled && (
                        <div className="minimal-list-item" onClick={onSelectMascot}>
                            <div className="minimal-avatar-wrapper bg-white">
                                <img src={mascotAvatarUrl} className="w-full h-full object-contain rounded-full p-[2px]" alt="" />
                                <span className="minimal-online-dot" />
                            </div>
                            <div className="chat-inbox-copy flex-1 overflow-hidden flex flex-col justify-center gap-1">
                                <div className="ts-16 font-medium text-[var(--c-text-title)] truncate">{mascotSettings.nickname || "AI助手"}</div>
                                <div className="ts-13 text-[var(--c-text)] opacity-80 truncate font-normal">內建創作助手</div>
                            </div>
                        </div>
                )}
                </div>

                {/* Contacts list grouped by pinyin initial */}
                {contacts.length === 0 ? (
                    <div className="ui-empty">
                        <span className="menu-desc">還沒有聯絡人，按右上角新增好友</span>
                    </div>
                ) : (
                    <div className="flex flex-col gap-1">
                        {indexLetters.length === 0 && (
                            <div className="ui-empty"><span className="menu-desc">找不到符合的聯絡人</span></div>
                        )}
                        {indexLetters.filter(letter => sectionStart[letter] < shown).map(letter => (
                            <div key={letter} ref={el => { sectionRefs.current[letter] = el; }} className="flex flex-col gap-0">
                                <div className="contact-letter-header">{letter}</div>
                                <div className="chat-inbox-rows">
                                {grouped[letter].slice(0, shown - sectionStart[letter]).map(c => {
                                    const char = c.char!;
                                    return (
                                        <div
                                            key={c.id}
                                            onClick={() => {
                                                const sess = createOrGetSession(char.id);
                                                onSelectSession(sess);
                                            }}
                                            className="minimal-list-item"
                                        >
                                            <div className="minimal-avatar-wrapper">
                                                {char.avatar ? (
                                                    <img src={char.avatar} className="w-full h-full object-cover rounded-full" alt="" />
                                                ) : (
                                                    <NameInitial name={char.name} />
                                                )}
                                            </div>
                                            <div className="chat-inbox-copy flex-1 overflow-hidden flex flex-col justify-center gap-1">
                                                <div className="ts-16 font-medium text-[var(--c-text-title)] truncate">
                                                    {char.name || "UNNAMED"}
                                                </div>
                                                <div className="ts-13 text-[var(--c-text)] opacity-80 truncate font-normal">
                                                    {latestPost[char.id] || "還沒發過朋友圈"}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                                </div>
                            </div>
                        ))}
                        {shown < total && <div ref={moreRef} aria-hidden="true" />}
                    </div>
                )}

                {/* Right-side alphabet index */}
                {indexLetters.length > 0 && (
                    <div className="contact-alpha-index">
                        {indexLetters.map(letter => (
                            <div
                                key={letter}
                                className="contact-alpha-letter"
                                onClick={() => jumpToLetter(letter)}
                            >
                                {letter}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Friend Request List Modal */}
            {showRequestList && (
                <div className="modal-overlay" onClick={() => setShowRequestList(false)}>
                    <div className="modal-dialog freq-dialog" onClick={e => e.stopPropagation()}>
                        <div className="ts-17 font-semibold text-center text-[var(--c-text-title)]">
                            新的朋友
                        </div>
                        {pendingRequests.length === 0 ? (
                            <div className="py-6 text-center text-[var(--c-text)] ts-14">
                                目前沒有新的好友申請
                            </div>
                        ) : (
                            <div className="freq-list">
                                {pendingRequests.map(req => {
                                    const char = getCharForRequest(req);
                                    return (
                                        <div
                                            key={req.id}
                                            className="freq-list-item"
                                            onClick={() => setSelectedRequest(req)}
                                        >
                                            <div className="freq-avatar">
                                                {char?.avatar ? (
                                                    <img src={char.avatar} alt="" />
                                                ) : (
                                                    <div className="freq-avatar-fallback">
                                                        {(char?.name || "?")[0]}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="flex-1 overflow-hidden">
                                                <div className="menu-label font-medium truncate">
                                                    {char?.name || "未知角色"}
                                                </div>
                                                <div className="ts-12 text-[var(--c-text)] truncate mt-[2px]">
                                                    {req.message}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        <button
                            onClick={() => setShowRequestList(false)}
                            className="ui-btn ui-btn-ghost w-full"
                        >
                            關閉
                        </button>
                    </div>
                </div>
            )}

            {/* Friend Request Detail Modal */}
            {selectedRequest && (() => {
                const char = getCharForRequest(selectedRequest);
                return (
                    <div className="modal-overlay" onClick={() => !isProcessing && setSelectedRequest(null)}>
                        <div className="modal-dialog freq-dialog" onClick={e => e.stopPropagation()}>
                            {/* Avatar */}
                            <div className="freq-detail-avatar">
                                {char?.avatar ? (
                                    <img src={char.avatar} alt="" />
                                ) : (
                                    <div className="freq-avatar-fallback" style={{ fontSize: "calc(28px*var(--app-text-scale,1))" }}>
                                        {(char?.name || "?")[0]}
                                    </div>
                                )}
                            </div>

                            {/* Name */}
                            <div className="ts-17 font-semibold text-center text-[var(--c-text)]">
                                {char?.name || "未知角色"}
                            </div>

                            {/* Message */}
                            <div className="freq-detail-msg">
                                {selectedRequest.message}
                            </div>

                            {/* Actions */}
                            <div className="flex gap-3 w-full">
                                <button
                                    onClick={() => handleReject(selectedRequest)}
                                    disabled={isProcessing}
                                    className="ui-btn ui-btn-ghost flex-1"
                                >
                                    拒絕
                                </button>
                                <button
                                    onClick={() => handleAccept(selectedRequest)}
                                    disabled={isProcessing}
                                    className="ui-btn ui-btn-success flex-1"
                                >
                                    {isProcessing ? "處理中..." : "接受"}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            </PageShell>

            {/* Add Friend Modal */}
            {isAddFriendOpen && (
                <div className="chat-list-subpage">
                <ArtBackdrop src="/art/chat/sky.webp" darkSrc="/art/chat/sky-room-dark.webp" tone="#92acd5" />
                <div className="relative z-[1] h-full">
                <PageShell title="新增好友" onBack={() => { setIsAddFriendOpen(false); if (addFromCardRef.current) { addFromCardRef.current = false; onPendingAddContactBack?.(); } }}>
                    {!addResult && (
                        <div className="page-menu">
                            <div className="menu-group">
                                <div className="menu-item">
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--c-icon)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                                    <input
                                        autoFocus
                                        placeholder="名字或帳號"
                                        value={addQuery}
                                        onChange={(e) => { setAddQuery(e.target.value); setAddResult(undefined); }}
                                        className="ui-input ui-input-inline"
                                    />
                                    {addQuery && (
                                        <button onClick={() => setAddQuery("")} className="ui-bare-btn text-[var(--c-icon)]">
                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm5 13.59L15.59 17 12 13.41 8.41 17 7 15.59 10.59 12 7 8.41 8.41 7 12 10.59 15.59 7 17 8.41 13.41 12 17 15.59z" /></svg>
                                        </button>
                                    )}
                                </div>
                            </div>
                            <AddFriendCandidates
                                characters={chars}
                                contactIds={new Set(contacts.map(c => c.characterId))}
                                query={addQuery}
                                onPick={setAddResult}
                                onOpenFriend={c => {
                                    addFromCardRef.current = false;
                                    setIsAddFriendOpen(false);
                                    onSelectSession(createOrGetSession(c.id));
                                }}
                            />
                            {!mascotSettings.chatEnabled && (
                                <div className="menu-group" style={{ marginTop: 12 }}>
                                    <div className="menu-item" style={{ pointerEvents: "none" }}>
                                        <span className="menu-desc">可新增的內建助手</span>
                                    </div>
                                    <button
                                        className="menu-item"
                                        onClick={() => {
                                            updateMascotSettings({ chatEnabled: true });
                                            addFromCardRef.current = false;
                                            setIsAddFriendOpen(false);
                                            setAddQuery("");
                                            setAddResult(undefined);
                                            setIsSendingAdd(false);
                                            onSelectMascot();
                                        }}
                                    >
                                        <div className="add-friend-avatar" style={{ width: 36, height: 36, borderRadius: 8, overflow: "hidden", flexShrink: 0, background: "#fff" }}>
                                            <img src={mascotAvatarUrl} className="w-full h-full object-contain p-[2px]" alt="" />
                                        </div>
                                        <div className="menu-label-group" style={{ minWidth: 0 }}>
                                            <span className="menu-label">AI助手</span>
                                            <span className="menu-desc">重新新增後不會自動打招呼</span>
                                        </div>
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                    {addResult && !isSendingAdd && (
                        <div className="page-menu">
                            <div className="menu-group">
                                <div className="menu-item !items-start">
                                    <div className="add-friend-avatar">
                                        {addResult.avatar ? (
                                            <img src={addResult.avatar} className="w-full h-full object-cover" alt="" />
                                        ) : (
                                            <NameInitial name={addResult.name} />
                                        )}
                                    </div>
                                    <div className="menu-label-group">
                                        <div className="ts-18 font-bold text-[var(--c-text-title)] mb-1">{addResult.name || "UNNAMED"}</div>
                                        <div className="menu-desc">帳號：{addResult.wechatID || addResult.id}</div>
                                    </div>
                                </div>
                            </div>
                            <button onClick={() => setIsSendingAdd(true)} className="ui-btn ui-btn-success w-full">加為好友</button>
                        </div>
                    )}
                    {isSendingAdd && addResult && (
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
                                        addChatContact(addResult.id);
                                        clearRequestsForCharacter(addResult.id);
                                        dispatchFriendRequestUpdated();
                                        const newSession = createOrGetSession(addResult.id);
                                        const isReAdd = loadChatMessages(newSession.id).length > 0;
                                        const charIdentity = resolveUserIdentity(addResult.id, "chat");
                                        const userName = charIdentity?.name || identity?.name || "你";
                                        if (isReAdd) {
                                            const charName = addResult.name || "使用者";
                                            pushChatMessage({ sessionId: newSession.id, role: "system", content: `${userName}向${charName}發起了好友申請\n${charName}通過了好友申請`, status: "sent" });
                                            kvSet(PENDING_REPLY_PREFIX + newSession.id, "1");
                                        } else {
                                            pushChatMessage({ sessionId: newSession.id, role: "system", content: `${userName}已添加了${addResult.name || "使用者"}，現在可以開始聊天了。`, status: "sent" });
                                        }
                                        if (greetingText.trim()) {
                                            pushChatMessage({ sessionId: newSession.id, role: "user", content: greetingText.trim(), status: "sent" });
                                        }
                                        refresh();
                                        onSelectSession(newSession);
                                        addFromCardRef.current = false;
                                        setIsAddFriendOpen(false);
                                    }}
                                    className="ui-btn ui-btn-success w-full"
                                >傳送</button>
                                <button onClick={() => setIsSendingAdd(false)} className="ui-btn ui-btn-ghost w-full">取消</button>
                            </div>
                        </div>
                    )}
                </PageShell>
                </div>
                </div>
            )}
        </div>
    );
}
