"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BackIcon } from "@/components/ui/back-icon";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Code, Image as ImageIcon, MessageSquare, MoreHorizontal, RotateCcw, Sparkles, Trash2, UserRound } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog } from "@/components/ui/modal";
import { useDiscardGuard } from "./use-discard-guard";
import { MediaPreviewOverlay } from "@/components/chat/media-preview-overlay";
import { Input } from "@/components/ui/form";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { CHAT_SESSION_CSS_EXAMPLE } from "@/lib/css-examples";
import {
    clearMascotToolHistoryMessages,
    createMascotSession,
    deleteMascotMessageWithLinkedTools,
    deleteMascotSession,
    generateMascotReply,
    sendMascotMessage,
    getMascotChatSnapshot,
    hasMascotToolHistoryMessages,
    hydrateMascotChat,
    renameMascotSession,
    setMascotMessages,
    stopMascotGeneration,
    subscribeMascotChat,
    switchMascotSession,
} from "@/lib/mascot-chat-store";
import type { MascotMsg } from "@/lib/mascot-engine";
import { getMascotContext, subscribeMascotContext } from "@/lib/mascot-context";
import {
    DEFAULT_MASCOT_AVATAR,
    DEFAULT_MASCOT_SETTINGS,
    getMascotSettingsSnapshot,
    resolveMascotImageRef,
    subscribeMascotSettings,
    updateMascotSettings,
} from "@/lib/mascot-settings";
import { resolveUserIdentity } from "@/lib/settings-storage";
import type { UserIdentity } from "@/components/settings/user-identity";
import { EmojiPanel } from "./emoji-panel";
import { BilingualTextBlock } from "./message-bubble";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import { CHAT_APP_SETTINGS_UPDATED_EVENT, loadChatAppSettings } from "@/lib/chat-storage";
import { shouldSendChatInputOnEnter } from "@/lib/chat-input-keyboard";
import { usePhotoTone } from "./use-photo-tone";
import { useOwnInk } from "@/components/ui/own-css";
import { ROOM_SPOTS, RoomStyleTags, useRoomBack, useRoomStyles } from "./room-own-css";
import { useChatBottomReserve } from "./use-chat-bottom-reserve";
import { CHAT_VIEWPORT_DEFAULT_MODE, resolveChatViewportMode, useChatPortalTarget, useChatViewport, type ChatViewportMode } from "./use-chat-viewport";
import { useCallViewportBoxStyle } from "./use-call-keyboard-offset";
import { ChatViewportBuildLabel } from "./chat-viewport-build-label";
import { ErrorText } from "@/components/ui/error-text";
import { muteBeautyPackChat, trackRoomWidth } from "@/lib/chat-room-art";
import { trackRoomMotion } from "@/lib/chat-room-motion";
import { ChatInfoSky } from "./chat-info-sky";
import { RoomSheet } from "./room-sheet";

type MascotChatRoomProps = {
    onBack: () => void;
    onDeleted?: () => void;
};

type ContextMenuAnchor = {
    x: number;
    y: number;
};

const MASCOT_INITIAL_VISIBLE_MESSAGE_COUNT = 20;
const MASCOT_LOAD_MORE_MESSAGE_COUNT = 20;
const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i;

function isLikelyImageFile(file: File): boolean {
    return file.type.startsWith("image/") || IMAGE_FILE_EXT_RE.test(file.name) || !file.type;
}

function fileToDataUrl(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("圖片讀取失敗"));
        reader.onload = () => resolve(String(reader.result || ""));
        reader.readAsDataURL(file);
    });
}

function isHiddenMascotPlaceholder(msg: MascotMsg): boolean {
    return msg.role === "mascot" && !!msg.displayText && /^（(呼叫工具中|無內容)/.test(msg.displayText);
}

function getMascotMessageText(msg: MascotMsg): string {
    return msg.displayText || msg.text || "";
}

function copyTextToClipboard(text: string): void {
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
}

function MascotAvatar({ src, alt }: { src: string; alt: string }) {
    return (
        <div className="chat-msg-avatar w-[40px] h-[40px] rounded-[20px] bg-white shrink-0 flex items-center justify-center overflow-hidden">
            {src ? <img src={src} className="w-full h-full object-contain p-[2px]" alt={alt} /> : <ChatFallbackAvatar />}
        </div>
    );
}

function UserAvatar({ identity }: { identity: UserIdentity | null }) {
    return (
        <div className="chat-msg-avatar w-[40px] h-[40px] rounded-[20px] bg-[var(--c-page-body-bg)] shrink-0 flex items-center justify-center overflow-hidden" data-blank={identity?.avatarUrl ? undefined : ""}>
            {identity?.avatarUrl ? (
                <img src={identity.avatarUrl} alt="Me" className="w-full h-full object-cover rounded-[20px]" />
            ) : (
                <UserRound size={20} color="var(--c-text)" />
            )}
        </div>
    );
}

function MascotInfoIcon({ children, color }: { children: ReactNode; color: string }) {
    return (
        <span className="chat-info-icon" style={{ "--icon-color": color } as CSSProperties}>
            {children}
        </span>
    );
}

function MascotInfoPanel({
    photo,
    avatarUrl,
    onClose,
    onDeleted,
}: {
    photo: string | null;
    avatarUrl: string;
    onClose: () => void;
    onDeleted?: () => void;
}) {
    const settings = useSyncExternalStore(subscribeMascotSettings, getMascotSettingsSnapshot, getMascotSettingsSnapshot);
    const [editingName, setEditingName] = useState(false);
    const [nameDraft, setNameDraft] = useState(settings.nickname);
    const [editingPersona, setEditingPersona] = useState(false);
    const [personaDraft, setPersonaDraft] = useState(settings.personaPrompt);
    const [editingCSS, setEditingCSS] = useState(false);
    const [cssDraft, setCssDraft] = useState(settings.chatCustomCSS || "");
    const personaGuard = useDiscardGuard(personaDraft !== settings.personaPrompt, () => { setPersonaDraft(settings.personaPrompt); setEditingPersona(false); });
    const cssGuard = useDiscardGuard(cssDraft !== (settings.chatCustomCSS || ""), () => { setCssDraft(settings.chatCustomCSS || ""); setEditingCSS(false); });
    const [showConfirmClearTools, setShowConfirmClearTools] = useState(false);
    const [showConfirmDelete, setShowConfirmDelete] = useState(false);
    const chat = useSyncExternalStore(subscribeMascotChat, getMascotChatSnapshot, getMascotChatSnapshot);
    const hasToolHistory = hasMascotToolHistoryMessages(chat.messages);
    const hasCustomAvatar = !!settings.avatarImage && settings.avatarImage !== DEFAULT_MASCOT_AVATAR;

    useEffect(() => {
        setNameDraft(settings.nickname);
        setPersonaDraft(settings.personaPrompt);
        setCssDraft(settings.chatCustomCSS || "");
    }, [settings.nickname, settings.personaPrompt, settings.chatCustomCSS]);

    const saveUploadedImage = async (file: File, field: "avatarImage" | "chatBackgroundImage") => {
        try {
            const { saveChatImageToIndexedDB } = await import("@/lib/chat-asset-storage");
            const id = await saveChatImageToIndexedDB(file);
            updateMascotSettings({ [field]: id });
        } catch (error) {
            console.error("[MascotInfo] save image failed:", error);
            alert("圖片儲存失敗，請重試");
        }
    };

    const handleClearToolHistory = () => {
        const result = clearMascotToolHistoryMessages(chat.messages);
        setMascotMessages(result.messages);
        setShowConfirmClearTools(false);
        window.dispatchEvent(new CustomEvent("global-notice", {
            detail: result.deletedMessages + result.cleanedMessages > 0
                ? `已清理 ${result.deletedMessages} 筆工具記錄，整理 ${result.cleanedMessages} 則訊息。`
                : "沒有可清理的工具呼叫歷史。",
        }));
    };

    return (
        <ChatInfoSky photo={photo}>
        <PageShell title="AI助手資訊" onBack={onClose} className="absolute inset-0 z-[100]">
            <div className="page-menu chat-info-menu">
                <div className="menu-group">
                    <label className="menu-item">
                        <MascotInfoIcon color="var(--c-icon-active)"><ImageIcon size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group">
                            <span className="menu-label">修改形象</span>
                            <span className="menu-desc">用於桌面小元件、懸浮窗和聊天頭像</span>
                        </div>
                        <div className="menu-right">
                            {hasCustomAvatar ? (
                                <button
                                    type="button"
                                    className="menu-desc mr-2 text-[var(--c-danger)]"
                                    onClick={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        updateMascotSettings({ avatarImage: DEFAULT_MASCOT_AVATAR });
                                    }}
                                >
                                    清除
                                </button>
                            ) : null}
                            <span className="w-9 h-9 rounded-full overflow-hidden bg-white flex items-center justify-center">
                                <img src={avatarUrl} className="w-full h-full object-contain p-[2px]" alt="" />
                            </span>
                        </div>
                        <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = "";
                                if (file) void saveUploadedImage(file, "avatarImage");
                            }}
                        />
                    </label>
                    <button className="menu-item" onClick={() => setEditingName(true)}>
                        <MascotInfoIcon color="var(--c-icon-active,#246bfd)"><MessageSquare size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group"><span className="menu-label">修改暱稱</span></div>
                        <div className="menu-right"><span className="menu-desc mr-1">{settings.nickname}</span></div>
                    </button>
                    <button className="menu-item" onClick={() => setEditingPersona(true)}>
                        <MascotInfoIcon color="var(--c-icon-active)"><UserRound size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group">
                            <span className="menu-label">主人格提示詞</span>
                            <span className="menu-desc">完整替換 AI助手的人格底層提示詞</span>
                        </div>
                    </button>
                </div>

                <div className="menu-group">
                    <label className="menu-item">
                        <MascotInfoIcon color="var(--c-icon-active,#246bfd)"><ImageIcon size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group"><span className="menu-label">聊天背景</span></div>
                        <div className="menu-right">
                            {settings.chatBackgroundImage ? (
                                <button
                                    type="button"
                                    className="menu-desc mr-1 text-[var(--c-danger)]"
                                    onClick={(event) => {
                                        event.preventDefault();
                                        updateMascotSettings({ chatBackgroundImage: "" });
                                    }}
                                >
                                    清除
                                </button>
                            ) : null}
                        </div>
                        <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(event) => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = "";
                                if (file) void saveUploadedImage(file, "chatBackgroundImage");
                            }}
                        />
                    </label>
                    <button className="menu-item" onClick={() => setEditingCSS(true)}>
                        <MascotInfoIcon color="var(--c-icon-active)"><Code size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group"><span className="menu-label">自訂 CSS 樣式</span></div>
                        <div className="menu-right">{settings.chatCustomCSS ? <span className="menu-desc mr-1">已設定</span> : null}</div>
                    </button>
                </div>

                <div className="menu-group">
                    <button
                        className="menu-item"
                        disabled={chat.isThinking || !hasToolHistory}
                        onClick={() => {
                            if (!chat.isThinking && hasToolHistory) setShowConfirmClearTools(true);
                        }}
                        style={chat.isThinking || !hasToolHistory ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                    >
                        <MascotInfoIcon color="var(--c-danger)"><Code size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group">
                            <span className="menu-label menu-label-danger">清除工具呼叫記錄</span>
                            <span className="menu-desc">
                                {chat.isThinking ? "AI助手執行中，完成後再清理" : "要換成不能用工具的 API 時，先按這個清掉"}
                            </span>
                        </div>
                    </button>
                    <button
                        className="menu-item"
                        disabled={!chat.hydrated || chat.isThinking}
                        onClick={() => {
                            const id = createMascotSession();
                            if (id) onClose();
                        }}
                        style={!chat.hydrated || chat.isThinking ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                    >
                        <MascotInfoIcon color="var(--c-icon-active)"><RotateCcw size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group">
                            <span className="menu-label">開啟新對話</span>
                            <span className="menu-desc">保留目前記錄，建立一段獨立對話</span>
                        </div>
                    </button>
                    {chat.sessions.map((session) => {
                        const active = session.id === chat.activeSessionId;
                        return (
                            <div className="menu-item" key={session.id} style={{ gap: 8 }}>
                                <MascotInfoIcon color={active ? "var(--c-icon-active)" : "var(--c-icon)"}>
                                    <MessageSquare size={21} strokeWidth={1.75} />
                                </MascotInfoIcon>
                                <button
                                    type="button"
                                    className="menu-label-group min-w-0 flex-1 text-left"
                                    disabled={chat.isThinking || active}
                                    onClick={() => {
                                        if (switchMascotSession(session.id)) onClose();
                                    }}
                                    style={{ opacity: chat.isThinking ? 0.55 : 1 }}
                                >
                                    <span className="menu-label truncate">{session.title}{active ? "（目前）" : ""}</span>
                                    <span className="menu-desc">{new Date(session.updatedAt).toLocaleString("zh-TW")}</span>
                                </button>
                                <button
                                    type="button"
                                    className="menu-desc shrink-0"
                                    disabled={chat.isThinking}
                                    onClick={() => {
                                        const title = window.prompt("重新命名對話", session.title);
                                        if (title !== null) renameMascotSession(session.id, title);
                                    }}
                                >改名</button>
                                <button
                                    type="button"
                                    className="menu-desc shrink-0 text-[var(--c-danger)]"
                                    disabled={chat.isThinking}
                                    onClick={() => {
                                        if (window.confirm(`確定刪除對話「${session.title}」嗎？此操作不會刪除角色卡，但無法恢復這段聊天記錄。`)) {
                                            deleteMascotSession(session.id);
                                        }
                                    }}
                                >刪除</button>
                            </div>
                        );
                    })}
                    <button className="menu-item" onClick={() => setShowConfirmDelete(true)}>
                        <MascotInfoIcon color="var(--c-danger)"><Trash2 size={22} strokeWidth={1.75} /></MascotInfoIcon>
                        <div className="menu-label-group">
                            <span className="menu-label menu-label-danger">從聊天中刪除 AI助手</span>
                            <span className="menu-desc">刪除後可在新增好友裡重新新增，不會觸發打招呼</span>
                        </div>
                    </button>
                </div>
            </div>

            {editingName && (
                <div className="modal-overlay">
                    <div className="modal-dialog">
                        <div className="ts-17 text-center text-[var(--c-text)]">修改暱稱</div>
                        <Input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} placeholder="AI助手" />
                        <div className="flex gap-3 w-full">
                            <button className="ui-btn ui-btn-ghost flex-1" onClick={() => { setNameDraft(settings.nickname); setEditingName(false); }}>取消</button>
                            <button
                                className="ui-btn ui-btn-success flex-1"
                                onClick={() => {
                                    updateMascotSettings({ nickname: nameDraft.trim() || "AI助手" });
                                    setEditingName(false);
                                }}
                            >
                                儲存
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {editingPersona && (
                <div className="chat-info-sub" style={{ position: "absolute", inset: 0, zIndex: 9999, background: "#ffffff" }}>
                <div style={{ position: "absolute", inset: 0, background: "var(--c-page-body-bg)" }}>
                    <PageShell title="主人格提示詞" onBack={personaGuard.back}>
                        {personaGuard.dialog}
                        <div className="theme-section-page">
                            <textarea
                                className="ui-textarea font-mono ts-13 leading-relaxed flex-1"
                                style={{ minHeight: 420, resize: "none", scrollbarWidth: "none" }}
                                value={personaDraft}
                                onChange={(event) => setPersonaDraft(event.target.value)}
                                spellCheck={false}
                            />
                            <div className="flex gap-2 mt-3">
                                <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setPersonaDraft(DEFAULT_MASCOT_SETTINGS.personaPrompt)}>預設</button>
                                <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setPersonaDraft("")}>清空</button>
                                <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={() => { updateMascotSettings({ personaPrompt: personaDraft }); setEditingPersona(false); }}>儲存</button>
                            </div>
                        </div>
                    </PageShell>
                </div>
                </div>
            )}

            {editingCSS && (
                <div className="chat-info-sub" style={{ position: "absolute", inset: 0, zIndex: 9999, background: "#ffffff" }}>
                <div style={{ position: "absolute", inset: 0, background: "var(--c-page-body-bg)" }}>
                    <PageShell title="自訂 CSS" onBack={cssGuard.back}>
                        {cssGuard.dialog}
                        <div className="theme-section-page">
                            <p className="ts-13 text-[var(--c-text)] mb-3 leading-relaxed">
                                支援 :root 變數和選擇器，僅作用於 AI助手聊天室。CSS 方案與普通聊天室共用。
                            </p>
                            <textarea
                                className="ui-textarea font-mono ts-13 leading-relaxed flex-1"
                                style={{ minHeight: 280, resize: "none", scrollbarWidth: "none" }}
                                placeholder={`:root {\n  --c-bubble-self: #95ec69;\n}\n\n.chat-bubble-role-user {\n  border-radius: 6px;\n}\n\n.chat-html-inline-frame {\n  max-height: min(36vh, 340px);\n}`}
                                value={cssDraft}
                                onChange={(event) => setCssDraft(event.target.value)}
                                spellCheck={false}
                            />
                            <div className="flex gap-2 mt-3 items-center">
                                <CSSSchemeBar target="chat_session" overlayHost=".chat-info-sky, .chat-settings-layer" currentCSS={cssDraft} onLoad={setCssDraft} />
                                <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setCssDraft(CHAT_SESSION_CSS_EXAMPLE)}>範例</button>
                                <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setCssDraft("")}>清除</button>
                                <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={() => { updateMascotSettings({ chatCustomCSS: cssDraft }); setEditingCSS(false); }}>套用</button>
                            </div>
                        </div>
                    </PageShell>
                </div>
                </div>
            )}

            {showConfirmClearTools && (
                <ConfirmDialog
                    title="清理工具呼叫歷史？"
                    message="將移除 AI助手對話中的工具呼叫記錄、工具結果記錄，並清除助手訊息裡的原生工具呼叫後設資料。普通對話內容不會刪除。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="清理"
                    cancelLabel="取消"
                    onConfirm={handleClearToolHistory}
                    onCancel={() => setShowConfirmClearTools(false)}
                />
            )}

            {showConfirmDelete && (
                <ConfirmDialog
                    title="從聊天中刪除 AI助手？"
                    message="刪除後它不會出現在聊天列表和聯絡人中。之後可在新增好友頁面重新新增，不會觸發打招呼或自動回覆。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        updateMascotSettings({ chatEnabled: false });
                        setShowConfirmDelete(false);
                        onDeleted?.();
                    }}
                    onCancel={() => setShowConfirmDelete(false)}
                />
            )}
        </PageShell>
        </ChatInfoSky>
    );
}

export function MascotChatRoom({ onBack, onDeleted }: MascotChatRoomProps) {
    const chat = useSyncExternalStore(subscribeMascotChat, getMascotChatSnapshot, getMascotChatSnapshot);
    const settings = useSyncExternalStore(subscribeMascotSettings, getMascotSettingsSnapshot, getMascotSettingsSnapshot);
    const context = useSyncExternalStore(subscribeMascotContext, getMascotContext, getMascotContext);
    const [avatarUrl, setAvatarUrl] = useState(settings.avatarImage || DEFAULT_MASCOT_AVATAR);
    // null：圖還在讀；空字串：沒放或找不到
    const [backgroundUrl, setBackgroundUrl] = useState<string | null>(settings.chatBackgroundImage ? null : "");
    const [inputText, setInputText] = useState("");
    const [pendingImages, setPendingImages] = useState<string[]>([]);
    const pendingImagesRef = useRef(pendingImages);
    pendingImagesRef.current = pendingImages;
    const draftSessionRef = useRef(chat.activeSessionId);
    const draftsRef = useRef(new Map<string, { text: string; images: string[] }>());
    const [imagePreviewCache, setImagePreviewCache] = useState<Record<string, string>>({});
    const [showEmojiPanel, setShowEmojiPanel] = useState(false);
    const [showInfo, setShowInfo] = useState(false);
    const [initialScrollReady, setInitialScrollReady] = useState(false);
    const [visibleMascotMessageCount, setVisibleMascotMessageCount] = useState(MASCOT_INITIAL_VISIBLE_MESSAGE_COUNT);
    const [activeMascotMessageIndex, setActiveMascotMessageIndex] = useState<number | null>(null);
    const [deleteMessageTarget, setDeleteMessageTarget] = useState<MascotMsg | null>(null);
    const [contextMenuAnchor, setContextMenuAnchor] = useState<ContextMenuAnchor | null>(null);
    const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(() => loadChatAppSettings().enterToSendEnabled === true);
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    // Fix D：非受控 textarea（inputText 只剩鏡像，見 handleSend／appendEmoji）。
    const composingRef = useRef(false);
    const pendingAppendRef = useRef<string[]>([]);
    const bottomScrollTimersRef = useRef<number[]>([]);
    const loadMoreRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const stickToBottomRef = useRef(true);
    const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressStartRef = useRef<ContextMenuAnchor | null>(null);
    const longPressTriggeredRef = useRef(false);
    const identity = useMemo(() => resolveUserIdentity(), []);
    useChatBottomReserve(wrapperRef, scrollRef, `${showEmojiPanel}:${pendingImages.length}`);
    // Fix E（deploy #31）：聊天室 portal 到 document.body，容器本身就是 visual viewport。
    // 模式 B 預設（完整 vv hook）；模式 A 由 ?kbd=a 或 localStorage 切回。
    // Mascot 聊天室只在 activeMascot 時掛載，不需要 active prop。
    const [chatViewportMode, setChatViewportMode] = useState<ChatViewportMode>(CHAT_VIEWPORT_DEFAULT_MODE);
    useEffect(() => { setChatViewportMode(resolveChatViewportMode()); }, []);
    const chatPortalTarget = useChatPortalTarget();
    // 天空底；放了背景圖就用使用者的圖，其他照天空版。使用者自己的樣式加權蓋在上面。跟一般聊天室同一套
    const roomStyles = useRoomStyles([settings.chatCustomCSS || ""]);
    const ownPhoto = !!settings.chatBackgroundImage && backgroundUrl !== "";
    const cssPhoto = useRoomBack(wrapperRef, roomStyles.text, ownPhoto, chatPortalTarget);
    const roomPhoto = ownPhoto || !!cssPhoto;
    const roomArt = !roomPhoto;
    useOwnInk(wrapperRef, roomStyles.text, ROOM_SPOTS, `${Boolean(chatPortalTarget)}${chat.messages.length > 0}`);
    useLayoutEffect(() => muteBeautyPackChat(), []);
    usePhotoTone(wrapperRef, ownPhoto ? backgroundUrl : cssPhoto, ":scope > .chat-wallpaper", chatPortalTarget);
    useLayoutEffect(() => {
        if (!roomArt || !wrapperRef.current) return;
        return trackRoomWidth(wrapperRef.current);
    }, [roomArt, chatPortalTarget]);
    useEffect(() => {
        if (!wrapperRef.current) return;
        return trackRoomMotion(wrapperRef.current);
    }, [chatPortalTarget]);
    useChatViewport(wrapperRef, scrollRef, { mode: chatViewportMode, portalReady: chatPortalTarget });
    // 聊天資訊層跟通話 overlay 是同一個問題（#36）：absolute inset-0 經 portal
    // 掛到 document.body 時，高度取 initial containing block＝layout viewport；
    // 她 iOS PWA 的 layout viewport 只有 812 CSS px（innerHeight 在鍵盤收起後
    // 沒恢復），可視螢幕／100lvh 是 874。資訊層只蓋到 812，底部 62px 透出後面
    // 聊天室的桌布（設定開啟時房間主面板 visibility:hidden、wrapper 背景透明，
    // 只剩 100lvh 的 .chat-wallpaper）。直接跟 visual viewport 走（鍵盤關：
    // top 0／height 874；鍵盤開：top 340／height 472）。桌機時 hook 回
    // undefined，維持 inset-0 填殼不動。hook 本身是 #36 已驗證的
    // useCallViewportBoxStyle，不改名（通話那邊還在用），避免動到已驗證的路徑。
    const settingsViewportStyle = useCallViewportBoxStyle();

    const allVisibleMessageEntries = useMemo(() => (
        chat.messages
            .map((msg, rawIndex) => ({ msg, rawIndex }))
            .filter(({ msg }) => !msg.hidden && !isHiddenMascotPlaceholder(msg))
    ), [chat.messages]);
    const visibleMessageEntries = useMemo(() => (
        allVisibleMessageEntries.slice(-visibleMascotMessageCount)
    ), [allVisibleMessageEntries, visibleMascotMessageCount]);
    const hasMoreMascotMessages = allVisibleMessageEntries.length > visibleMessageEntries.length;
    const latestVisibleChatMessage = [...chat.messages].reverse().find((msg) => !msg.hidden && msg.role !== "tool");
    const canGenerateReply = !chat.isThinking && latestVisibleChatMessage?.role === "user";
    const scrollSignature = useMemo(() => {
        const last = visibleMessageEntries[visibleMessageEntries.length - 1]?.msg;
        const lastText = last ? getMascotMessageText(last) : "";
        return [
            visibleMessageEntries.length,
            chat.isThinking ? 1 : 0,
            last?.role || "",
            lastText.length,
            last?.images?.length || 0,
        ].join(":");
    }, [chat.isThinking, visibleMessageEntries]);
    const imageLoadSignature = useMemo(() => {
        const refs: string[] = [];
        for (const { msg } of visibleMessageEntries) {
            refs.push(...(msg.images || []));
        }
        const loaded = refs.filter((ref) => ref.startsWith("data:") || !!imagePreviewCache[ref]).length;
        return `${refs.length}:${loaded}`;
    }, [imagePreviewCache, visibleMessageEntries]);

    useEffect(() => {
        const syncEnterToSend = () => {
            setEnterToSendEnabled(loadChatAppSettings().enterToSendEnabled === true);
        };
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
        return () => window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
    }, []);

    useEffect(() => {
        void hydrateMascotChat();
    }, []);

    useEffect(() => {
        let cancelled = false;
        resolveMascotImageRef(settings.avatarImage).then((url) => {
            if (!cancelled) setAvatarUrl(url);
        });
        return () => { cancelled = true; };
    }, [settings.avatarImage]);

    useEffect(() => {
        let cancelled = false;
        resolveMascotImageRef(settings.chatBackgroundImage, "").then((url) => {
            if (!cancelled) setBackgroundUrl(url);
        });
        return () => { cancelled = true; };
    }, [settings.chatBackgroundImage]);

    useEffect(() => {
        const refs = new Set<string>();
        for (const msg of chat.messages) {
            for (const ref of msg.images || []) refs.add(ref);
        }
        for (const ref of pendingImages) refs.add(ref);
        const missing = [...refs].filter((ref) => !imagePreviewCache[ref]);
        if (missing.length === 0) return;
        let cancelled = false;
        (async () => {
            const { loadMediaObjectUrl } = await import("@/lib/media-cache-storage");
            const updates: Record<string, string> = {};
            for (const ref of missing) {
                if (ref.startsWith("data:")) {
                    updates[ref] = ref;
                    continue;
                }
                const url = await loadMediaObjectUrl(ref);
                if (cancelled) return;
                if (url) updates[ref] = url;
            }
            if (!cancelled && Object.keys(updates).length > 0) {
                setImagePreviewCache((prev) => ({ ...prev, ...updates }));
            }
        })();
        return () => { cancelled = true; };
    }, [chat.messages, pendingImages, imagePreviewCache]);

    const scrollMascotChatToBottom = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        el.scrollTop = el.scrollHeight;
        stickToBottomRef.current = true;
    }, []);

    const updateMascotStickToBottom = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    }, []);

    const scheduleMascotBottomScroll = useCallback((revealAfterScroll = false) => {
        const run = () => scrollMascotChatToBottom();
        if (typeof window !== "undefined") {
            for (const timer of bottomScrollTimersRef.current) window.clearTimeout(timer);
            bottomScrollTimersRef.current = [];
        }
        run();
        requestAnimationFrame(() => {
            run();
            requestAnimationFrame(() => {
                run();
                if (revealAfterScroll) setInitialScrollReady(true);
            });
        });
        if (typeof window !== "undefined") {
            const timers = bottomScrollTimersRef.current;
            timers.push(window.setTimeout(run, 80));
            timers.push(window.setTimeout(run, 220));
        }
    }, [scrollMascotChatToBottom]);

    const handleMascotImageLoad = useCallback(() => {
        if (!stickToBottomRef.current) return;
        scheduleMascotBottomScroll();
    }, [scheduleMascotBottomScroll]);

    useLayoutEffect(() => {
        if (!chat.hydrated) return;
        const restore = loadMoreRestoreRef.current;
        if (restore) {
            const el = scrollRef.current;
            if (el) {
                el.scrollTop = restore.scrollTop + (el.scrollHeight - restore.scrollHeight);
            }
            loadMoreRestoreRef.current = null;
            return;
        }
        scheduleMascotBottomScroll(!initialScrollReady);
    }, [chat.hydrated, imageLoadSignature, initialScrollReady, scheduleMascotBottomScroll, scrollSignature, visibleMascotMessageCount]);

    useEffect(() => () => {
        for (const timer of bottomScrollTimersRef.current) window.clearTimeout(timer);
        bottomScrollTimersRef.current = [];
    }, []);

    useEffect(() => {
        if (activeMascotMessageIndex === null) return;
        if (!chat.messages[activeMascotMessageIndex]) {
            setActiveMascotMessageIndex(null);
            setContextMenuAnchor(null);
        }
    }, [activeMascotMessageIndex, chat.messages]);

    useEffect(() => {
        if (!chat.isThinking) return;
        setActiveMascotMessageIndex(null);
        setContextMenuAnchor(null);
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    }, [chat.isThinking]);

    const handlePickImages = useCallback(async (files: File[] | FileList | null) => {
        if (!files || files.length === 0) return;
        const sessionId = draftSessionRef.current;
        const refs: string[] = [];
        const previews: Record<string, string> = {};
        for (const file of Array.from(files)) {
            if (!isLikelyImageFile(file)) continue;
            try {
                const ref = await fileToDataUrl(file);
                refs.push(ref);
                previews[ref] = ref;
            } catch (error) {
                console.warn("[MascotChatRoom] image read failed:", error);
            }
        }
        if (refs.length > 0) {
            setImagePreviewCache((prev) => ({ ...prev, ...previews }));
            // 讀圖途中換了對話：放回選圖時的那一段
            if (sessionId !== draftSessionRef.current) {
                const draft = draftsRef.current.get(sessionId ?? "") ?? { text: "", images: [] };
                draftsRef.current.set(sessionId ?? "", { ...draft, images: [...draft.images, ...refs].slice(0, 4) });
                return;
            }
            setPendingImages((prev) => [...prev, ...refs].slice(0, 4));
        }
    }, []);

    // 換對話：沒送出的字和圖留在原本那段（只留在記憶體），不帶過去
    useEffect(() => {
        const from = draftSessionRef.current;
        const to = chat.activeSessionId;
        if (from === to) return;
        draftSessionRef.current = to;
        if (!from || !to) return;
        const ta = textareaRef.current;
        draftsRef.current.set(from, { text: ta?.value ?? "", images: pendingImagesRef.current });
        const next = draftsRef.current.get(to);
        if (ta) ta.value = next?.text ?? "";
        setInputText(next?.text ?? "");
        setPendingImages(next?.images ?? []);
    }, [chat.activeSessionId]);

    const resizeTextarea = () => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.style.height = "auto";
        ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
    };

    const flushPendingAppend = () => {
        const ta = textareaRef.current;
        if (!ta || pendingAppendRef.current.length === 0) return;
        const text = pendingAppendRef.current.join("");
        pendingAppendRef.current = [];
        ta.value = ta.value + text;
        setInputText(ta.value);
        resizeTextarea();
    };
    const appendEmoji = (emoji: string) => {
        const ta = textareaRef.current;
        if (!ta) return;
        // 組字期間絕對不指派 .value：先排隊，等組字結束再補上。
        if (composingRef.current) {
            pendingAppendRef.current.push(emoji);
            return;
        }
        ta.value = ta.value + emoji;
        setInputText(ta.value);
        requestAnimationFrame(() => {
            resizeTextarea();
            textareaRef.current?.focus();
        });
    };

    const handleSend = async () => {
        if (chat.isThinking) {
            stopMascotGeneration();
            return;
        }
        const text = (textareaRef.current?.value ?? inputText).trim();
        if (!text && pendingImages.length === 0) return;
        if (textareaRef.current) textareaRef.current.value = "";
        setInputText("");
        textareaRef.current?.style.setProperty("height", "auto");
        const images = pendingImages;
        setPendingImages([]);
        setShowEmojiPanel(false);
        await sendMascotMessage({ text, images, context });
    };

    const handleGenerateReply = async () => {
        if (!canGenerateReply) return;
        setShowEmojiPanel(false);
        await generateMascotReply({ context });
    };

    const closeMascotContextMenu = useCallback(() => {
        setActiveMascotMessageIndex(null);
        setContextMenuAnchor(null);
    }, []);

    const handleLoadMoreMascotMessages = useCallback(() => {
        if (!hasMoreMascotMessages) return;
        const el = scrollRef.current;
        if (el) {
            loadMoreRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        stickToBottomRef.current = false;
        closeMascotContextMenu();
        setVisibleMascotMessageCount((prev) => Math.min(
            prev + MASCOT_LOAD_MORE_MESSAGE_COUNT,
            allVisibleMessageEntries.length,
        ));
    }, [allVisibleMessageEntries.length, closeMascotContextMenu, hasMoreMascotMessages]);

    const openMascotContextMenu = useCallback((rawIndex: number, anchor: ContextMenuAnchor) => {
        if (chat.isThinking) return;
        setContextMenuAnchor(anchor);
        setActiveMascotMessageIndex(rawIndex);
    }, [chat.isThinking]);

    const cancelMascotLongPress = useCallback(() => {
        longPressStartRef.current = null;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    }, []);

    const handleMascotMessagePointerDown = useCallback((event: ReactPointerEvent, rawIndex: number) => {
        if (chat.isThinking) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const anchor = { x: event.clientX, y: event.clientY };
        longPressStartRef.current = anchor;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            longPressTriggeredRef.current = true;
            openMascotContextMenu(rawIndex, anchor);
            longPressTimerRef.current = null;
        }, 500);
    }, [chat.isThinking, openMascotContextMenu]);

    const handleMascotMessagePointerUp = useCallback((event: ReactPointerEvent) => {
        longPressStartRef.current = null;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
        if (longPressTriggeredRef.current) {
            event.preventDefault();
            event.stopPropagation();
            longPressTriggeredRef.current = false;
        }
    }, []);

    const handleMascotMessagePointerMove = useCallback((event: ReactPointerEvent) => {
        if (!longPressStartRef.current) return;
        const dx = Math.abs(event.clientX - longPressStartRef.current.x);
        const dy = Math.abs(event.clientY - longPressStartRef.current.y);
        if (dx > 10 || dy > 10) cancelMascotLongPress();
    }, [cancelMascotLongPress]);

    const getContextMenuInitialStyle = useCallback((): CSSProperties => {
        if (!contextMenuAnchor) return { left: 0, top: 0 };
        return { left: contextMenuAnchor.x, top: Math.max(8, contextMenuAnchor.y - 70) };
    }, [contextMenuAnchor]);

    const positionFloatingContextMenu = useCallback((el: HTMLDivElement | null) => {
        if (!el || !contextMenuAnchor) return;
        const margin = 8;
        const gap = 12;
        const menuW = el.offsetWidth;
        const menuH = el.offsetHeight;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        let left = contextMenuAnchor.x - menuW / 2;
        left = Math.max(margin, Math.min(left, viewportW - menuW - margin));
        const placeBelow = contextMenuAnchor.y - menuH - gap < margin;
        let top = placeBelow ? contextMenuAnchor.y + gap : contextMenuAnchor.y - menuH - gap;
        top = Math.max(margin, Math.min(top, viewportH - menuH - margin));
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        const tri = el.querySelector("[data-menu-triangle]") as HTMLElement | null;
        if (!tri) return;
        const triLeft = Math.max(14, Math.min(contextMenuAnchor.x - left, menuW - 14));
        tri.style.left = `${triLeft}px`;
        tri.style.right = "auto";
        tri.style.transform = "translateX(-50%)";
        if (placeBelow) {
            tri.style.top = "-6px";
            tri.style.bottom = "auto";
            tri.style.borderTop = "none";
            tri.style.borderBottom = "6px solid var(--ctx-menu-bg, #2c2c2c)";
        } else {
            tri.style.top = "auto";
            tri.style.bottom = "-6px";
            tri.style.borderBottom = "none";
            tri.style.borderTop = "6px solid var(--ctx-menu-bg, #2c2c2c)";
        }
    }, [contextMenuAnchor]);

    const handleCopyMascotMessage = useCallback((rawIndex: number) => {
        const msg = chat.messages[rawIndex];
        if (!msg) return;
        const text = getMascotMessageText(msg).trim() || (msg.images?.length ? "[圖片]" : "");
        if (text) copyTextToClipboard(text);
        closeMascotContextMenu();
    }, [chat.messages, closeMascotContextMenu]);

    const requestDeleteMascotMessage = useCallback((rawIndex: number) => {
        if (chat.isThinking) {
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "AI助手正在回覆，完成後再刪除訊息。" }));
            closeMascotContextMenu();
            return;
        }
        closeMascotContextMenu();
        setDeleteMessageTarget(chat.messages[rawIndex] ?? null);
    }, [chat.isThinking, chat.messages, closeMascotContextMenu]);

    const handleDeleteMascotMessage = useCallback(() => {
        const rawIndex = deleteMessageTarget ? chat.messages.indexOf(deleteMessageTarget) : -1;
        setDeleteMessageTarget(null);
        if (rawIndex < 0) return;
        const result = deleteMascotMessageWithLinkedTools(chat.messages, rawIndex);
        if (result.deletedMessages > 0 || result.cleanedMessages > 0) {
            setMascotMessages(result.messages);
        }
    }, [chat.messages, deleteMessageTarget]);

    const renderMascotContextMenu = (rawIndex: number, role: MascotMsg["role"]) => {
        if (activeMascotMessageIndex !== rawIndex) return null;
        const menu = (
            <div
                onPointerDown={(event) => event.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
                data-role={role === "user" ? "user" : "assistant"}
            >
                <button type="button" onClick={() => handleCopyMascotMessage(rawIndex)} className="ctx-menu-btn">複製</button>
                <button type="button" onClick={() => requestDeleteMascotMessage(rawIndex)} className="ctx-menu-btn ctx-menu-btn-danger">刪除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const chatRoomBackgroundStyle = backgroundUrl ? {
        backgroundColor: "#fff",
        backgroundImage: roomPhoto ? `var(--photo-url, url(${backgroundUrl}))` : `url(${backgroundUrl})`,
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundRepeat: "no-repeat",
    } : undefined;

    const renderImages = (msg: MascotMsg) => {
        if (!msg.images?.length) return null;
        return (
            <div className="mascot-inline-images">
                {msg.images.map((ref, idx) => {
                    const url = imagePreviewCache[ref] || (ref.startsWith("data:") ? ref : "");
                    if (!url) return <span key={idx} className="mascot-inline-image-loading" />;
                    return (
                        <img
                            key={idx}
                            src={url}
                            alt=""
                            style={{ cursor: "pointer" }}
                            onLoad={handleMascotImageLoad}
                            onClick={e => { e.stopPropagation(); setPreviewImageUrl(url); }}
                        />
                    );
                })}
            </div>
        );
    };

    const viewportNode = (
        <div
            ref={wrapperRef}
            className="mascot-chat-session chat-room-wrapper chat-viewport page-shell inset-0 flex flex-col z-20"
            data-kbd-mode={chatViewportMode}
            data-room-art={roomPhoto ? "photo" : ""}
            {...(cssPhoto ? { "data-room-image": "" } : {})}
            {...(roomStyles.text ? { "data-room-own": "" } : {})}
            {...(chatPortalTarget ? { "data-portal": "" } : {})}
            {...(backgroundUrl ? { "data-has-bg-image": "" } : {})}
            {...(showInfo ? { "data-settings-open": "" } : {})}
            {...(!initialScrollReady ? { "data-initial-scroll-pending": "" } : {})}
        >
            {/* Fix D：桌布與互動版面分離。桌布貼 baseline 高度（100lvh），鍵盤開合時位置不動。 */}
            <div className="chat-wallpaper" style={chatRoomBackgroundStyle} aria-hidden="true" />
            <RoomStyleTags styles={roomStyles} scope=".mascot-chat-session" />
            <style>{`
                .mascot-chat-session > .page-body {
                    overflow-y: scroll;
                    -webkit-overflow-scrolling: touch;
                    overscroll-behavior: contain;
                    transition: opacity 120ms ease;
                }
                .mascot-chat-session[data-initial-scroll-pending] > .page-body {
                    opacity: 0;
                }
                .mascot-inline-images {
                    display: flex;
                    flex-wrap: wrap;
                    justify-content: flex-start;
                    align-items: flex-start;
                    gap: 6px;
                    margin-bottom: 6px;
                    width: min(230px, 100%);
                    max-width: 230px;
                }
                .mascot-inline-images img,
                .mascot-inline-image-loading {
                    width: auto;
                    max-width: 230px;
                    height: auto;
                    max-height: 260px;
                    object-fit: contain;
                    border-radius: 8px;
                    background: color-mix(in srgb, var(--c-text) 8%, transparent);
                }
                .mascot-inline-image-loading {
                    width: 120px;
                    height: 120px;
                }
                .mascot-tool-result-card {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    gap: 7px;
                    max-width: min(86%, 260px);
                    position: relative;
                    cursor: pointer;
                    -webkit-user-select: none;
                    user-select: none;
                }
                .mascot-tool-result-card[data-active] {
                    overflow: visible;
                }
                .mascot-tool-result-card .chat-sys-msg {
                    max-width: 100%;
                }
                .mascot-tool-result-card .mascot-inline-images {
                    justify-content: center;
                    margin-bottom: 0;
                }
                .mascot-tool-result-card .mascot-inline-images img,
                .mascot-tool-result-card .mascot-inline-image-loading {
                    max-height: 220px;
                }
                .mascot-pending-strip {
                    display: flex;
                    gap: 8px;
                    padding: 8px 12px 0;
                    overflow-x: auto;
                }
                .mascot-pending-thumb {
                    width: 52px;
                    height: 52px;
                    border-radius: 10px;
                    overflow: hidden;
                    position: relative;
                    background: var(--c-input);
                    flex: 0 0 auto;
                }
                .mascot-pending-thumb img {
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                }
                .mascot-pending-thumb button {
                    position: absolute;
                    top: 2px;
                    right: 2px;
                    width: 18px;
                    height: 18px;
                    border: none;
                    border-radius: 9px;
                    background: rgba(0,0,0,0.45);
                    color: #fff;
                    font-size: 12px;
                }
            `}</style>

            <header className="page-header chat-room-main-pane" data-ui="header">
                <div className="page-header-safe-area" />
                <div className="page-header-content">
                    <button className="page-back-btn" type="button" onClick={onBack} aria-label="返回">
                        <BackIcon />
                    </button>
                    <span className="page-title" style={{ position: "relative" }}>
                        {settings.nickname || "AI助手"}
                        {chat.isThinking && (
                            <span className="chat-typing-indicator">
                                正在思考<span className="chat-typing-dots"><i/><i/><i/></span>
                            </span>
                        )}
                    </span>
                    <span className="page-header-right">
                        <ChatViewportBuildLabel viewportRef={wrapperRef} mode={chatViewportMode} />
                        <button className="page-back-btn" type="button" onClick={() => setShowInfo(true)} aria-label="更多">
                            <MoreHorizontal size={22} strokeWidth={1.5} />
                        </button>
                    </span>
                </div>
            </header>

            <div
                ref={scrollRef}
                className="page-body chat-room-main-pane flex flex-col gap-4 chat-scroll-anchored"
                onScroll={updateMascotStickToBottom}
                onPointerDown={() => {
                    if (showEmojiPanel) setShowEmojiPanel(false);
                    if (activeMascotMessageIndex !== null) closeMascotContextMenu();
                }}
            >
                {hasMoreMascotMessages && (
                    <button
                        type="button"
                        className="chat-sys-msg chat-load-more-button"
                        onClick={handleLoadMoreMascotMessages}
                    >
                        <span>檢視更多訊息</span>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="18 15 12 9 6 15" />
                        </svg>
                    </button>
                )}
                {visibleMessageEntries.map(({ msg, rawIndex }) => {
                    if (msg.role === "tool") {
                        const label = msg.displayText || msg.text || msg.toolDisplayName || msg.toolName || "工具";
                        const shownName = msg.toolDisplayName || msg.toolName || "工具";
                        const running = msg.toolSuccess === undefined;
                        const toolSummary = running
                            ? `正在呼叫 ${shownName}…`
                            : `${shownName}${label && label !== shownName ? `：${label.slice(0, 80)}${label.length > 80 ? "…" : ""}` : ""}`;
                        return (
                            <div key={`${rawIndex}-${msg.createdAt || ""}`} className="chat-msg-wrapper" data-role="system">
                                <div
                                    className="mascot-tool-result-card"
                                    onPointerDown={(event) => handleMascotMessagePointerDown(event, rawIndex)}
                                    onPointerUp={handleMascotMessagePointerUp}
                                    onPointerCancel={cancelMascotLongPress}
                                    onPointerLeave={cancelMascotLongPress}
                                    onPointerMove={handleMascotMessagePointerMove}
                                    onContextMenu={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        openMascotContextMenu(rawIndex, { x: event.clientX, y: event.clientY });
                                    }}
                                    {...(activeMascotMessageIndex === rawIndex ? { "data-active": "" } : {})}
                                >
                                    {renderMascotContextMenu(rawIndex, msg.role)}
                                    <div className="chat-sys-msg relative truncate" title={label}>
                                        {toolSummary}
                                    </div>
                                    {renderImages(msg)}
                                </div>
                            </div>
                        );
                    }
                    const isUser = msg.role === "user";
                    return (
                        <div key={`${rawIndex}-${msg.createdAt || ""}`} className="chat-msg-wrapper" data-role={isUser ? "user" : "assistant"}>
                            {!isUser && <MascotAvatar src={avatarUrl} alt={settings.nickname || "AI助手"} />}
                            <div className="chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%]">
                                <div
                                    className={`${isUser ? "chat-bubble-role-user" : "chat-bubble-role-assistant chat-bubble-role-mascot"} rounded-md break-words relative cursor-pointer select-none`}
                                    data-ui={isUser ? "bubble-user" : "bubble-bot"}
                                    onPointerDown={(event) => handleMascotMessagePointerDown(event, rawIndex)}
                                    onPointerUp={handleMascotMessagePointerUp}
                                    onPointerCancel={cancelMascotLongPress}
                                    onPointerLeave={cancelMascotLongPress}
                                    onPointerMove={handleMascotMessagePointerMove}
                                    onContextMenu={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        openMascotContextMenu(rawIndex, { x: event.clientX, y: event.clientY });
                                    }}
                                    {...(activeMascotMessageIndex === rawIndex ? { "data-active": "" } : {})}
                                >
                                    {renderMascotContextMenu(rawIndex, msg.role)}
                                    {renderImages(msg)}
                                    {getMascotMessageText(msg) ? (
                                        msg.role === "mascot" && msg.text?.startsWith("出錯了...")
                                            ? <ErrorText text={getMascotMessageText(msg)} />
                                            : <BilingualTextBlock text={getMascotMessageText(msg)} mode="markdown" defaultExpanded />
                                    ) : null}
                                </div>
                            </div>
                            {isUser && <UserAvatar identity={identity} />}
                        </div>
                    );
                })}
                {chat.isThinking && (
                    <div className="chat-msg-wrapper" data-role="assistant">
                        <MascotAvatar src={avatarUrl} alt={settings.nickname || "AI助手"} />
                        <div className="chat-bubble-role-assistant chat-bubble-role-mascot rounded-md mascot-thinking">
                            思考中<span className="mascot-dot"></span><span className="mascot-dot"></span><span className="mascot-dot"></span>
                        </div>
                    </div>
                )}
                <div style={{ overflowAnchor: "auto", height: 1 }} />
            </div>

            <div className="chat-input-bar chat-room-main-pane flex flex-col" data-ui="input">
                {pendingImages.length > 0 && (
                    <div className="mascot-pending-strip">
                        {pendingImages.map((ref, idx) => {
                            const url = imagePreviewCache[ref];
                            return (
                                <div key={`${ref}-${idx}`} className="mascot-pending-thumb">
                                    {url ? <img src={url} alt="" /> : null}
                                    <button type="button" onClick={() => setPendingImages((prev) => prev.filter((_, i) => i !== idx))}>×</button>
                                </div>
                            );
                        })}
                    </div>
                )}
                <textarea
                    ref={textareaRef}
                    rows={1}
                    defaultValue=""
                    onChange={(event) => {
                        // 只更新鏡像（供送出按鈕用），不把 state 餵回 .value。
                        setInputText(event.target.value);
                        resizeTextarea();
                    }}
                    onCompositionStart={() => { composingRef.current = true; }}
                    onCompositionEnd={() => {
                        composingRef.current = false;
                        flushPendingAppend();
                    }}
                    onFocus={(event) => {
                        if (showEmojiPanel) {
                            event.target.blur();
                            setShowEmojiPanel(false);
                            const target = event.target;
                            requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
                        }
                    }}
                    onKeyDown={(event) => {
                        // 組字期間不送出（keyCode 229 不可單獨當組字訊號，見 lib/chat-input-keyboard.ts）。
                        if (composingRef.current || event.nativeEvent.isComposing) return;
                        if (shouldSendChatInputOnEnter(event, enterToSendEnabled)) {
                            event.preventDefault();
                            // 思考中回車吞掉：不傳送，也不能落進 handleSend 的停止分支誤停生成（停止只走按鈕）
                            if (chat.isThinking) return;
                            void handleSend();
                        }
                    }}
                    enterKeyHint={enterToSendEnabled ? "send" : "enter"}
                    className="chat-input-textarea"
                    placeholder={`跟${settings.nickname || "AI助手"}聊聊...`}
                    /* 思考中不再 disable：停用聚焦中的元素會強制失焦收鍵盤且不走正常 blur 事件序列，
                       在 iOS PWA 上與鍵盤收起的 viewport 復原競態，偶發把底部輸入欄卡在螢幕外
                       （表現為傳送後整條輸入欄消失，退出重進恢復）。對齊普通聊天室：生成中可繼續打字，
                       字留在框裡；傳送鍵在思考中仍是停止鍵。 */
                />
                <div className="chat-input-actions">
                    <label
                        className="ui-bare-btn text-[var(--c-text)]"
                        aria-disabled={chat.isThinking || pendingImages.length >= 4}
                        title={pendingImages.length >= 4 ? "最多 4 張圖" : "新增圖片"}
                        onClick={(event) => {
                            if (chat.isThinking || pendingImages.length >= 4) event.preventDefault();
                        }}
                    >
                        <ImageIcon size={24} strokeWidth={1.5} />
                        <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={(event) => {
                                const files = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
                                event.currentTarget.value = "";
                                void handlePickImages(files);
                            }}
                        />
                    </label>
                    <button
                        type="button"
                        onClick={() => setShowEmojiPanel((prev) => !prev)}
                        className="ui-bare-btn text-[var(--c-text)]"
                        aria-label="表情"
                    >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" /></svg>
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleSend()}
                        disabled={!chat.isThinking && !inputText.trim() && pendingImages.length === 0}
                        className="ui-bare-btn text-[var(--c-text)]"
                        aria-label={chat.isThinking ? "停止生成" : "傳送"}
                    >
                        {chat.isThinking ? (
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <circle cx="12" cy="12" r="10" />
                                <rect x="9" y="9" width="6" height="6" rx="1" />
                            </svg>
                        ) : (
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                        )}
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleGenerateReply()}
                        disabled={!canGenerateReply}
                        className="ui-bare-btn text-[var(--c-text)]"
                        aria-label="重新生成回覆"
                        title="生成回覆（傳送後未生成或刪除回覆後使用）"
                    >
                        <Sparkles size={24} strokeWidth={1.5} />
                    </button>
                </div>
                {showEmojiPanel && <EmojiPanel onSelect={appendEmoji} />}
            </div>

            {deleteMessageTarget && (
                <RoomSheet><ConfirmDialog
                    title="刪除這則訊息？"
                    message="刪除後無法復原。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={handleDeleteMascotMessage}
                    onCancel={() => setDeleteMessageTarget(null)}
                /></RoomSheet>
            )}

            {showInfo && wrapperRef.current?.parentElement && createPortal(
                <div className="chat-settings-layer absolute inset-0 z-50" style={settingsViewportStyle}>
                    <MascotInfoPanel
                        photo={ownPhoto ? backgroundUrl : null}
                        avatarUrl={avatarUrl}
                        onClose={() => setShowInfo(false)}
                        onDeleted={() => {
                            setShowInfo(false);
                            onDeleted?.();
                        }}
                    />
                </div>,
                wrapperRef.current.parentElement
            )}

            {previewImageUrl && (
                <MediaPreviewOverlay
                    imageUrl={previewImageUrl}
                    saveFilename="小卷圖片.png"
                    onClose={() => setPreviewImageUrl(null)}
                />
            )}
        </div>
    );
    // Fix D：手機版把整間聊天室 portal 到 document.body，脫離 .phone-shell-wrap 的
    // transform containing block；桌機留在殼裡不動。
    if (chatPortalTarget && typeof document !== "undefined") {
        return createPortal(viewportNode, document.body);
    }
    return viewportNode;
}
