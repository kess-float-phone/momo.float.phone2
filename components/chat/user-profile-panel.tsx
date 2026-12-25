"use client";

import { useState, useEffect, useMemo, useRef, type CSSProperties } from "react";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import {
    loadFollowUpConfig,
    saveFollowUpConfig,
    getDefaultFollowUpConfig,
    loadUserIdentities,
    resolveUserIdentity,
    saveUserIdentities,
    USER_IDENTITIES_UPDATED_EVENT,
} from "@/lib/settings-storage";
import { fileToUserAvatarDataUrl } from "@/lib/user-avatar-image";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import type { UserIdentity } from "@/components/settings/user-identity";
import { getApiLogs, clearApiLogs, type DebugInfo } from "@/lib/chat-engine";
import type { FollowUpConfig } from "@/lib/settings-storage";
import { PageShell } from "@/components/ui/page-shell";
import { CHAT_APP_CSS_EXAMPLE } from "@/lib/css-examples";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadCloudCapReachedToday, loadCloudDailyCap, refreshCloudCapReached, MAX_CLOUD_DAILY_CAP, MIN_CLOUD_DAILY_CAP, saveCloudDailyCap } from "@/lib/push-cloud-cap";
import { StickerManager } from "./sticker-manager";
import { ChatPluginManager } from "./chat-plugin-manager";
import { ChatPluginPageBoundary } from "./chat-plugin-page-boundary";
import { GlobalChatInfoSettings } from "./global-chat-info-settings";
import { WalletPanel } from "./wallet-panel";
import { loadMomentsConfig, saveMomentsConfig, DEFAULT_MOMENTS_CONFIG, type MomentsInteractionConfig, getAllPosts } from "@/lib/moments-storage";
import { loadChatContacts } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { triggerImmediatePost } from "@/lib/moments-engine";
import { rescheduleForAutoPostChange } from "@/lib/moments-storage";
import {
    describeFrequencyInterval,
    frequencyIntervalHours,
    getAutoPostFrequency,
    isAutoPostEnabled,
    MOMENTS_POST_FREQUENCIES,
    MOMENTS_POST_FREQUENCY_LABEL,
    setAutoPostEnabledPatch,
    type MomentsPostFrequency,
} from "@/lib/moments-autopost";
import type { Character } from "@/lib/character-types";
import { disableOfflinePush, enableOfflinePush, getOfflinePushState, isShellEnvironment, loadPushQuietHours, savePushQuietHours, sendTestOfflinePush, type OfflinePushState } from "@/lib/push-client";
import { isPersonalPushCloudActive, setPersonalPushCloudScheduled } from "@/lib/personal-push-cloud";
import { loadPushCloudScheduled, savePushCloudScheduled } from "@/lib/cloud-deploy-status";
import { armIdleReconnectBailout, armTimedWakeBailout, cancelBailoutKey, cancelBailoutPrefix } from "@/lib/push-bailout-client";
import { loadTimedWakeSchedules, makeTimedWakeId, removeTimedWakeSchedule, saveTimedWakeSchedule, type TimedWakeSchedule } from "@/lib/timed-wake-storage";
import { IDLE_RECONNECT_MAX_CONSECUTIVE, loadIdleReconnectRules, removeIdleReconnectRule, upsertIdleReconnectRule, type IdleReconnectRule } from "@/lib/idle-reconnect-storage";
import { addChatContact, createOrGetSession } from "@/lib/chat-storage";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { formatWalletAmount, getWalletBalance, loadWalletState, WALLET_UPDATED_EVENT } from "@/lib/wallet-storage";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import {
    Loader2,
    Bell,
    Camera,
    CloudUpload,
    ChevronRight,
    Clock,
    FileCode2,
    Heart,
    MessageSquare,
    MessageSquareDashed,
    Palette,
    Puzzle,
    Keyboard,
    Vibrate,
    Radio,
    RotateCcw,
    Moon,
    MoreHorizontal,
    Satellite,
    Send,
    X,
    SlidersHorizontal,
    Sticker,
    ThumbsUp,
    Trash2,
    User,
    type LucideIcon,
} from "lucide-react";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";

type UserProfilePanelProps = {
    onClose: () => void;
    className?: string;
};

const profileSettingsIconStyle = (color: string): CSSProperties => ({
    "--icon-color": color,
} as CSSProperties);

function ProfileSettingsIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
    return (
        <span className="chat-info-icon" style={profileSettingsIconStyle(color)}>
            <Icon size={22} strokeWidth={1.75} />
        </span>
    );
}

function ProfileSettingsSliderItem({
    icon,
    color,
    label,
    desc,
    value,
    valueLabel,
    min,
    max,
    step,
    onChange,
}: {
    icon: LucideIcon;
    color: string;
    label: string;
    desc?: string;
    value: number;
    valueLabel: string;
    min: number;
    max: number;
    step: number;
    onChange: (value: number) => void;
}) {
    return (
        <div className="menu-item profile-slider-item">
            <div className="profile-slider-header">
                <ProfileSettingsIcon icon={icon} color={color} />
                <div className="menu-label-group">
                    <span className="menu-label">{label}</span>
                    {desc && <span className="menu-desc">{desc}</span>}
                </div>
                <span className="profile-slider-current">{valueLabel}</span>
            </div>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={event => onChange(Number(event.target.value))}
                className="ui-slider profile-settings-slider"
            />
        </div>
    );
}

/* ══════════════════════════════════════════
   Main export
   ══════════════════════════════════════════ */
export function UserProfilePanel({ onClose, className }: UserProfilePanelProps) {
    const [showFollowUpEditor, setShowFollowUpEditor] = useState(false);
    const [showApiLog, setShowApiLog] = useState(false);
    const [showStickerManager, setShowStickerManager] = useState(false);
    const [showPluginManager, setShowPluginManager] = useState(false);
    const [showCSSEditor, setShowCSSEditor] = useState(false);
    const [showMomentsSettings, setShowMomentsSettings] = useState(false);
    const [showWalletPanel, setShowWalletPanel] = useState(false);
    const [identity, setIdentity] = useState<UserIdentity | null>(null);
    const [showPushSettings, setShowPushSettings] = useState(false);
    const [showGlobalChatInfo, setShowGlobalChatInfo] = useState(false);
    const profileAvatarInputRef = useRef<HTMLInputElement>(null);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(false);
    const [callVibrationEnabled, setCallVibrationEnabled] = useState(true);
    const [userStats, setUserStats] = useState({ chats: 0, moments: 0, visitors: 1234 });
    const [walletSummary, setWalletSummary] = useState(() => {
        const wallet = loadWalletState();
        return {
            totalLabel: formatWalletAmount(getWalletBalance(wallet)),
            cardCount: wallet.cards.length,
        };
    });

    useEffect(() => {
        setIdentity(resolveUserIdentity());
        const settings = loadChatAppSettings();
        setEnterToSendEnabled(settings.enterToSendEnabled === true);
        setCallVibrationEnabled(settings.callVibrationEnabled !== false);
        const wallet = loadWalletState();
        setWalletSummary({
            totalLabel: formatWalletAmount(getWalletBalance(wallet)),
            cardCount: wallet.cards.length,
        });

        // Fetch dynamic user stats
        try {
            const contactsCount = loadChatContacts().length;
            const userPostsCount = getAllPosts().filter(p => p.authorType === "user").length;
            setUserStats({
                chats: contactsCount,
                moments: userPostsCount,
                visitors: 1234 + contactsCount * 17 + userPostsCount * 43 // simple deterministic mock equation
            });
        } catch (e) { }
    }, []);

    useEffect(() => {
        const syncIdentity = () => setIdentity(resolveUserIdentity());
        window.addEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
        return () => window.removeEventListener(USER_IDENTITIES_UPDATED_EVENT, syncIdentity);
    }, []);

    const handleProfileAvatarChange = async (file?: File) => {
        if (!file) return;
        const currentIdentity = resolveUserIdentity();
        if (!currentIdentity) {
            window.alert("請先在設定的“使用者資訊”中建立使用者身份");
            return;
        }
        try {
            const avatarUrl = await fileToUserAvatarDataUrl(file);
            const identities = loadUserIdentities();
            saveUserIdentities(identities.map(item => (
                item.id === currentIdentity.id ? { ...item, avatarUrl } : item
            )));
        } catch (error) {
            console.error("更新使用者資料頭像失敗", error);
            window.alert("頭像讀取失敗，請換一張圖片後重試");
        }
    };

    useEffect(() => {
        const syncWallet = () => {
            const wallet = loadWalletState();
            setWalletSummary({
                totalLabel: formatWalletAmount(getWalletBalance(wallet)),
                cardCount: wallet.cards.length,
            });
        };
        window.addEventListener(WALLET_UPDATED_EVENT, syncWallet);
        return () => window.removeEventListener(WALLET_UPDATED_EVENT, syncWallet);
    }, []);

    const handleEnterToSendToggle = (enabled: boolean) => {
        setEnterToSendEnabled(enabled);
        saveChatAppSettings({ ...loadChatAppSettings(), enterToSendEnabled: enabled });
    };

    const handleCallVibrationToggle = (enabled: boolean) => {
        setCallVibrationEnabled(enabled);
        saveChatAppSettings({ ...loadChatAppSettings(), callVibrationEnabled: enabled });
    };

    if (showFollowUpEditor) {
        return <FollowUpSettingsEditor onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowFollowUpEditor(false); }} />;
    }
    if (showPushSettings) {
        return <OfflinePushSettingsPage onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowPushSettings(false); }} />;
    }
    if (showGlobalChatInfo) {
        return <GlobalChatInfoSettings onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowGlobalChatInfo(false); }} />;
    }
    if (showPluginManager) {
        return (
            <ChatPluginPageBoundary page="擴充套件外掛" onClose={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowPluginManager(false); }}>
                <ChatPluginManager onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowPluginManager(false); }} />
            </ChatPluginPageBoundary>
        );
    }
    if (showApiLog) {
        return <ApiLogViewer onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowApiLog(false); }} />;
    }
    if (showCSSEditor) {
        return <ChatCSSEditor onBack={() => { setShowCSSEditor(false); }} />;
    }
    if (showStickerManager) {
        return <StickerManager onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowStickerManager(false); }} />;
    }
    if (showMomentsSettings) {
        return <InlineMomentsSettings onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowMomentsSettings(false); }} />;
    }
    if (showWalletPanel) {
        return <WalletPanel onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); setShowWalletPanel(false); }} />;
    }

    return (
        <>
            <style>{`
                .user-profile-page-root {
                    background: var(--c-page-body-bg) !important;
                }
                .user-profile-page-root::before {
                    content: "";
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    height: 300px;
                    pointer-events: none;
                    background: linear-gradient(135deg, color-mix(in srgb, var(--c-icon-active, #246bfd) 12%, transparent) 0%, color-mix(in srgb, var(--c-success) 8%, transparent) 100%);
                    mask-image: linear-gradient(to bottom, black 50%, transparent 100%);
                    -webkit-mask-image: linear-gradient(to bottom, black 50%, transparent 100%);
                    z-index: 0;
                }
                .user-profile-page-root .page-header {
                    background: transparent !important;
                    backdrop-filter: none !important;
                    -webkit-backdrop-filter: none !important;
                    border-bottom: none !important;
                    z-index: 30;
                }
                .user-profile-page-root > .page-body {
                    position: absolute;
                    top: calc(var(--page-header-safe-top, 48px) + var(--page-header-content-height, 54px));
                    left: 0;
                    right: 0;
                    bottom: 0;
                    padding-top: 0 !important;
                    background: transparent !important;
                }
                .user-profile-page-root .page-title {
                    display: none;
                }
            `}</style>
            <PageShell title="" onBack={onClose} className={`user-profile-page-root ${className || ""}`}>
                <div className="relative z-[1] w-full max-w-2xl mx-auto flex flex-col pb-8">
                    
                    {/* User Info & Stats Block */}
                    <div className="flex items-center gap-5 px-6 pt-2 pb-4">
                        {/* Avatar */}
                        <div className="relative shrink-0">
                            <button
                                type="button"
                                className="w-[84px] h-[84px] rounded-full overflow-hidden bg-[var(--c-card)] border-2 border-white/50 shadow-sm flex items-center justify-center relative active:scale-[0.97] transition-transform"
                                style={{ boxShadow: "0 4px 20px rgba(0,0,0,0.06)" }}
                                onClick={() => profileAvatarInputRef.current?.click()}
                                aria-label="更換使用者資料頭像"
                                title="點選更換使用者資料頭像"
                            >
                                {identity?.avatarUrl ? (
                                    <img src={identity.avatarUrl} alt="User Avatar" className="w-full h-full object-cover" />
                                ) : (
                                    <User size={38} color="var(--c-icon)" />
                                )}
                            </button>
                            {/* 放在圓形按鈕外面才不會被裁掉；點它等於點頭像 */}
                            <span className="absolute right-0 bottom-0 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center border-2 border-white/80 pointer-events-none">
                                <Camera size={12} />
                            </span>
                            <input
                                ref={profileAvatarInputRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={event => {
                                    const file = event.target.files?.[0];
                                    event.target.value = "";
                                    void handleProfileAvatarChange(file);
                                }}
                            />
                        </div>

                        {/* Info & Stats */}
                        <div className="flex flex-col flex-1 justify-center gap-2">
                            {/* Top Row: Name and Identity Badge */}
                            <div className="flex items-center justify-between w-full mb-0.5">
                                <div className="ts-22 font-bold text-[var(--c-text-title)] leading-none truncate">{identity?.name || "未設定身份"}</div>
                                <div className="flex items-center gap-1.5 ts-11 font-medium bg-black/5 dark:bg-white/10 px-2 py-0.5 rounded-full shrink-0 text-[var(--c-text)] opacity-80">
                                    <span className="w-1.5 h-1.5 rounded-full bg-blue-400 inline-block" />
                                    手機線上
                                </div>
                            </div>

                            {/* Data Stats inline */}
                            <div className="flex items-center justify-between w-full ts-12 text-[var(--c-text-title)] font-medium mt-0.5">
                                <span className="opacity-80">聊天 <span className="font-bold opacity-100">{userStats.chats}</span></span>
                                <span className="opacity-20 text-[calc(10px*var(--app-text-scale,1))] transform scale-y-125">|</span>
                                <span className="opacity-80">朋友圈 <span className="font-bold opacity-100">{userStats.moments}</span></span>
                                <span className="opacity-20 text-[calc(10px*var(--app-text-scale,1))] transform scale-y-125">|</span>
                                <span className="opacity-80">訪客 <span className="font-bold opacity-100">{userStats.visitors}</span></span>
                            </div>
                        </div>
                    </div>



                    <button
                        type="button"
                        className="mx-4 mb-4 rounded-2xl overflow-hidden text-left relative min-h-[132px] p-5 flex flex-col justify-between"
                        onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowWalletPanel(true); }}
                        style={{ background: "linear-gradient(135deg, var(--c-panel), var(--c-input))", boxShadow: "0 8px 24px rgba(0,0,0,0.025)", border: "1px solid var(--c-panel-border)", color: "var(--c-text-title)" }}
                    >
                        <div className="relative flex items-start justify-between gap-4">
                            <div>
                                <div className="ts-11 font-semibold opacity-70 tracking-[0.18em] uppercase">實際餘額</div>
                                <div className="ts-30 font-semibold mt-2" style={{ fontFamily: "Georgia, serif" }}>{walletSummary.totalLabel}</div>
                            </div>
                            <span className="ts-11 font-semibold opacity-70 tracking-[0.18em] shrink-0">{walletSummary.cardCount}張銀行卡</span>
                        </div>
                        <div className="relative flex items-center justify-between gap-3">
                            <span className="ts-12 opacity-75">餘額管理 · 銀行卡與明細</span>
                            <span className="h-8 px-3 rounded-full bg-[var(--c-card)] border border-[var(--c-card-border)] ts-12 font-semibold flex items-center gap-1 text-[var(--c-text-title)]">
                                檢視
                                <ChevronRight size={14} />
                            </span>
                        </div>
                    </button>

                    {/* Quick Features Row */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl flex items-center justify-between p-4 px-6"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex flex-col items-center gap-2 flex-1" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowMomentsSettings(true); }}>
                            <div className="w-[42px] h-[42px] rounded-[14px] bg-[color-mix(in_srgb,var(--c-warning)_15%,transparent)] text-[var(--c-warning)] flex items-center justify-center">
                                <Radio size={22} strokeWidth={2} />
                            </div>
                            <span className="ts-12 font-semibold text-[var(--c-text-title)]">朋友圈互動</span>
                        </button>
                        <button className="flex flex-col items-center gap-2 flex-1" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowStickerManager(true); }}>
                            <div className="w-[42px] h-[42px] rounded-[14px] bg-[#10b981]/15 text-[#10b981] flex items-center justify-center">
                                <Sticker size={22} strokeWidth={2} />
                            </div>
                            <span className="ts-12 font-semibold text-[var(--c-text-title)]">表情包倉儲</span>
                        </button>
                        <button className="flex flex-col items-center gap-2 flex-1" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowCSSEditor(true); }}>
                            <div className="w-[42px] h-[42px] rounded-[14px] bg-[color-mix(in_srgb,var(--c-danger)_15%,transparent)] text-[var(--c-danger)] flex items-center justify-center">
                                <Palette size={22} strokeWidth={2} />
                            </div>
                            <span className="ts-12 font-semibold text-[var(--c-text-title)]">外觀CSS</span>
                        </button>
                    </div>

                    {/* 主動訊息 */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowFollowUpEditor(true); }}>
                            <Send size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">追發規則與延遲控制</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">設定角色的主動回覆頻率與時間間隔</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowPushSettings(true); }}>
                            <Satellite size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">離線推送與定時訊息</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">關掉後台也能收到推送、安靜時段、定時主動訊息</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                        <button className="flex items-center gap-3 py-3.5 w-full border-t border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowGlobalChatInfo(true); }}>
                            <SlidersHorizontal size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">全域聊天資訊</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">私聊預設頭像、狀態列、背景、CSS 與最近圖片</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                    </div>

                    {/* 輸入與提醒 */}
                    <div className="mx-4 mb-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <div className="flex items-center gap-3 py-3 w-full border-b border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]">
                            <Keyboard size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">Enter 傳送</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">開啟後 Enter 傳送，Shift+Enter 換行</span>
                            </div>
                            <Toggle checked={enterToSendEnabled} onChange={handleEnterToSendToggle} label="Enter 傳送" />
                        </div>

                        <div className="flex items-center gap-3 py-3 w-full">
                            <Vibrate size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">語音/影片來電振動</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">角色來電等待接聽時手機振動（iOS 網頁不支援振動）</span>
                            </div>
                            <Toggle checked={callVibrationEnabled} onChange={handleCallVibrationToggle} label="語音/影片來電振動" />
                        </div>

                    </div>

                    {/* 高階工具 */}
                    <div className="mx-4 bg-[var(--c-card)] rounded-2xl px-4 py-1 flex flex-col"
                         style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}>
                        <button className="flex items-center gap-3 py-3.5 w-full border-b border-[color-mix(in_srgb,var(--c-card-border)_20%,transparent)]" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowPluginManager(true); }}>
                            <Puzzle size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">擴充套件外掛</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">JS 外掛攔截聊天管線、注入提示詞、自由渲染介面</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>

                        <button className="flex items-center gap-3 py-3.5 w-full" onClick={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: true })); setShowApiLog(true); }}>
                            <FileCode2 size={18} className="text-[var(--c-icon)] opacity-70" strokeWidth={1.25}/>
                            <div className="flex flex-col flex-1 text-left gap-0.5">
                                <span className="ts-14 font-semibold text-[var(--c-text-title)]">底層呼叫大模型日誌</span>
                                <span className="ts-11 text-[var(--c-text)] opacity-70">檢視網路通訊中大模型的原始資料流</span>
                            </div>
                            <ChevronRight size={16} className="text-[var(--c-icon)] opacity-50" />
                        </button>
                    </div>
                </div>
            </PageShell>
        </>
    );
}


/* ══════════════════════════════════════════
   Chat CSS Editor (sub-page)
   ══════════════════════════════════════════ */
function ChatCSSEditor({ onBack }: { onBack: () => void }) {
    const [css, setCss] = useState(() => kvGet("chat-app-custom-css") || "");

    const handleApply = () => {
        const trimmed = css.trim();
        if (trimmed) kvSet("chat-app-custom-css", trimmed);
        else kvRemove("chat-app-custom-css");
        window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
    };

    const handleClear = () => {
        setCss("");
        kvRemove("chat-app-custom-css");
        window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
    };

    return (
        <PageShell title="自定義 CSS" onBack={() => { window.dispatchEvent(new CustomEvent("chat-hide-tabbar", { detail: false })); onBack(); }}>
            <div className="p-4 flex flex-col gap-3 flex-1">
                <div className="ts-12 text-[var(--c-text)] opacity-70">
                    在此輸入 CSS 自定義聊天頁面樣式（聯絡人列表、朋友圈、聊天室預設樣式等）。單獨聊天室的 CSS 優先順序更高。
                </div>
                <textarea
                    value={css}
                    onChange={(e) => setCss(e.target.value)}
                    placeholder="/* 輸入 CSS 自定義聊天頁面樣式... */"
                    className="ui-textarea font-mono ts-13 leading-relaxed flex-1"
                    style={{ minHeight: 280, resize: "none", scrollbarWidth: "none" }}
                />
                <div className="flex gap-2 items-center">
                    <CSSSchemeBar target="chat_app" currentCSS={css} onLoad={setCss} />
                    <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setCss(CHAT_APP_CSS_EXAMPLE)}>範例</button>
                    <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={handleClear}>清除</button>
                    <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={handleApply}>套用</button>
                </div>
            </div>
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   Follow-Up Settings Editor (sub-page)
   ══════════════════════════════════════════ */
function FollowUpSettingsEditor({ onBack }: { onBack: () => void }) {
    const defaults = getDefaultFollowUpConfig();
    const [config, setConfig] = useState<FollowUpConfig>(defaults);

    useEffect(() => {
        setConfig(loadFollowUpConfig());
    }, []);

    const updateConfig = (patch: Partial<FollowUpConfig>) => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveFollowUpConfig(next);
    };

    const [confirming, setConfirming] = useState(false);
    const handleResetDefaults = () => {
        setConfig(defaults);
        saveFollowUpConfig(defaults);
    };

    return (
        <PageShell title="追發設定" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu profile-settings-menu">
                <p className="menu-group-desc mx-2">
                    延遲計算：焦慮值={config.anxietyThreshold} → {config.anxietyMaxDelay}秒，焦慮值=100 → {config.anxietyMinDelay}秒，中間線性插值。焦慮值&lt;{config.anxietyThreshold}時不追發；他在睡覺或行程標「繁忙」時也不追發（照作息和日程）。
                </p>
                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={SlidersHorizontal} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">狀態值欄位名</span>
                            <span className="menu-desc">用於讀取角色狀態中的焦慮值</span>
                        </div>
                        <div className="menu-right">
                            <input
                                value={config.anxietyFieldName}
                                onChange={e => updateConfig({ anxietyFieldName: e.target.value })}
                                className="w-[100px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                            />
                        </div>
                    </div>
                    <ProfileSettingsSliderItem
                        icon={Heart}
                        color={CONTENT_APP_ACCENTS.moments}
                        label="焦慮閾值"
                        desc={`低於 ${config.anxietyThreshold} 時不觸發追發`}
                        value={config.anxietyThreshold}
                        valueLabel={`${config.anxietyThreshold}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => updateConfig({ anxietyThreshold: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={CONTENT_APP_ACCENTS.calendar}
                        label="最短等待"
                        desc="焦慮=100時使用"
                        value={config.anxietyMinDelay}
                        valueLabel={`${config.anxietyMinDelay}秒`}
                        min={5}
                        max={300}
                        step={5}
                        onChange={v => updateConfig({ anxietyMinDelay: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={BINDING_ACCENTS.voice}
                        label="最長等待"
                        desc="焦慮=閾值時使用"
                        value={config.anxietyMaxDelay}
                        valueLabel={`${config.anxietyMaxDelay}秒`}
                        min={15}
                        max={600}
                        step={15}
                        onChange={v => updateConfig({ anxietyMaxDelay: v })}
                    />
                </div>

                {/* Reset button */}
                <div className="menu-group">
                    <button className="menu-item" onClick={() => setConfirming(true)}>
                        <ProfileSettingsIcon icon={RotateCcw} color={BINDING_ACCENTS.regex} />
                        <div className="menu-label-group"><span className="menu-label menu-label-danger">恢復預設</span></div>
                    </button>
                </div>

            </div>
            {confirming && (
                <ConfirmDialog
                    title="恢復預設？"
                    message="目前的追發設定會換回預設值，無法復原。"
                    variant="danger"
                    confirmLabel="恢復預設"
                    onConfirm={() => { handleResetDefaults(); setConfirming(false); }}
                    onCancel={() => setConfirming(false)}
                />
            )}
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   API Log Viewer (sub-page)
   ══════════════════════════════════════════ */
function ApiLogViewer({ onBack }: { onBack: () => void }) {
    const [logs, setLogs] = useState<DebugInfo[]>([]);
    const [confirming, setConfirming] = useState(false);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    // 來源過濾：hiddenSources 裡記錄被取消勾選的來源；空集 = 全部顯示。
    // 選擇器收進右上角三點按鈕開啟的底部彈窗，列表區不再佔一塊
    const [hiddenSources, setHiddenSources] = useState<Set<string>>(new Set());
    const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

    useEffect(() => {
        setLogs([...getApiLogs()].reverse());
    }, []);

    // 從日誌裡提取所有來源（聊天角色名 / 記憶總結·角色名 等標籤）
    const allSources = useMemo(() => {
        const set = new Set<string>();
        for (const log of logs) set.add(log.characterName || "未標註來源");
        return [...set].sort();
    }, [logs]);

    const toggleSource = (source: string) => {
        setHiddenSources(prev => {
            const next = new Set(prev);
            if (next.has(source)) next.delete(source); else next.add(source);
            return next;
        });
    };

    // 全部勾選 = 清空隱藏集；全部取消 = 隱藏所有來源
    const allChecked = hiddenSources.size === 0;
    const toggleAll = () => {
        if (allChecked) setHiddenSources(new Set(allSources));
        else setHiddenSources(new Set());
    };

    const visibleLogs = useMemo(() => {
        if (hiddenSources.size === 0) return logs;
        return logs.filter(log => !hiddenSources.has(log.characterName || "未標註來源"));
    }, [logs, hiddenSources]);

    const handleClear = () => {
        clearApiLogs();
        setLogs([]);
    };

    const formatTime = (ts: string) => {
        const d = new Date(ts);
        return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
    };

    return (
        <PageShell
            title="後台記錄"
            onBack={onBack}
            className="absolute inset-0 z-[100]"
            rightAction={logs.length > 0 ? (
                <button
                    type="button"
                    className="page-back-btn"
                    onClick={() => setSourcePickerOpen(true)}
                    title="來源過濾"
                    aria-label="來源過濾"
                >
                    <MoreHorizontal size={22} strokeWidth={1.5} />
                </button>
            ) : undefined}
        >
            <div className="page-menu">
                {logs.length === 0 ? (
                    <div className="ui-empty">
                        <span className="menu-desc">還沒有 API 呼叫記錄</span>
                    </div>
                ) : (
                    <>
                        {/* 來源過濾：右上角三點開啟的底部彈窗，樣式同記憶庫的「記憶來源」 */}
                        {sourcePickerOpen ? (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setSourcePickerOpen(false)}>
                                <div className="modal-sheet memory-source-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button
                                            type="button"
                                            className="ui-bare-btn ts-12 font-semibold text-[var(--c-icon-active)]"
                                            onClick={toggleAll}
                                        >
                                            {allChecked ? "全不選" : "全選"}
                                        </button>
                                        <h3 className="modal-title">來源過濾</h3>
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={() => setSourcePickerOpen(false)}><X size={18} /></button>
                                    </div>
                                    <div className="modal-body modal-body-tight" data-ui="modal-body">
                                        <div className="memory-source-chips" style={{ "--chip-accent": "var(--c-icon-active)" } as CSSProperties}>
                                            {allSources.map(src => {
                                                const isChecked = !hiddenSources.has(src);
                                                return (
                                                    <button
                                                        key={src}
                                                        type="button"
                                                        className="memory-source-chip"
                                                        data-off={isChecked ? undefined : ""}
                                                        aria-pressed={isChecked}
                                                        title={src}
                                                        onClick={() => toggleSource(src)}
                                                    >
                                                        {src}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ) : null}

                        {visibleLogs.length === 0 ? (
                            <div className="ui-empty">
                                <span className="menu-desc">目前來源過濾下沒有呼叫記錄</span>
                            </div>
                        ) : (
                        <div className="flex flex-col gap-3">
                            {visibleLogs.map(log => {
                                const isOpen = expandedId === log.id;
                                return (
                                    <div key={log.id} className="menu-group">
                                        <button
                                            onClick={() => setExpandedId(isOpen ? null : log.id)}
                                            className="menu-item"
                                        >
                                            <div className="menu-label-group">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    {log.characterName && (
                                                        <span className="ts-11 font-semibold text-white bg-[var(--c-icon-active)] rounded-[4px] px-[6px] py-[1px] shrink-0">
                                                            {log.characterName}
                                                        </span>
                                                    )}
                                                    <span className="menu-label font-semibold">{formatTime(log.timestamp)}</span>
                                                    <span className="menu-desc">{log.messages.length} 則訊息</span>
                                                </div>
                                                <div className="menu-desc mt-1 flex gap-3 flex-wrap">
                                                    {log.model && <span>Model: {log.model}</span>}
                                                    {log.usage && (
                                                        <span>Tokens: {log.usage.prompt_tokens ?? "—"} / {log.usage.completion_tokens ?? "—"} / {log.usage.total_tokens ?? "—"}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="menu-right">
                                                <ChevronRight
                                                    size={16}
                                                    className="ui-chevron-flip"
                                                    {...(isOpen ? { "data-open": "" } : {})}
                                                />
                                            </div>
                                        </button>

                                        {isOpen && (
                                            <div className="api-log-panel">
                                                <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                                                    Prompt ({log.messages.length} 則訊息)
                                                </div>
                                                {log.messages.map((m, i) => (
                                                    <div key={i} className="api-log-entry" data-role={m.role}>
                                                        <div className="flex items-center gap-[6px] mb-1 flex-wrap">
                                                            <span className="font-bold text-[var(--log-role-color)]">
                                                                [{i}] {m.role}
                                                            </span>
                                                            {(m as any).marker && (
                                                                <span className="api-log-marker">
                                                                    {(m as any).marker}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="whitespace-pre-wrap break-all leading-[1.4]">
                                                            {m.content}
                                                        </div>
                                                    </div>
                                                ))}
                                                {log.reasoning && (
                                                    <>
                                                        <div className="font-bold px-1 pt-3 pb-2 text-[var(--c-warning)]">
                                                            思維鏈（Reasoning）
                                                        </div>
                                                        <div className="api-log-reasoning whitespace-pre-wrap break-all leading-[1.4]">
                                                            {log.reasoning}
                                                        </div>
                                                    </>
                                                )}
                                                <div className="font-bold mt-3 mb-[6px] text-[var(--c-danger)]">AI 原始回覆</div>
                                                <div className="api-log-response whitespace-pre-wrap break-all leading-[1.4]">
                                                    {log.rawResponse}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        )}

                        {/* Clear button */}
                        <div className="menu-group mt-4">
                            <button className="menu-item" onClick={() => setConfirming(true)}>
                                <div className="menu-icon"><Trash2 size={18} color="var(--c-icon)" /></div>
                                <div className="menu-label-group"><span className="menu-label menu-label-danger">清空記錄</span></div>
                            </button>
                        </div>
                    </>
                )}

            </div>
            {confirming && (
                <ConfirmDialog
                    title="清空呼叫記錄？"
                    message="全部記錄都會刪除，無法復原。"
                    variant="danger"
                    confirmLabel="清空"
                    onConfirm={() => { handleClear(); setConfirming(false); }}
                    onCancel={() => setConfirming(false)}
                />
            )}
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   Inline Moments Interaction Settings (testing)
   ══════════════════════════════════════════ */
function InlineMomentsSettings({ onBack }: { onBack: () => void }) {
    const [config, setConfig] = useState<MomentsInteractionConfig>(loadMomentsConfig);
    const [editingBilingualPrompt, setEditingBilingualPrompt] = useState(false);
    const [bilingualPromptDraft, setBilingualPromptDraft] = useState(config.bilingualTranslationPrompt);
    const [showCharPicker, setShowCharPicker] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [posting, setPosting] = useState(false);
    const [showAutoPostList, setShowAutoPostList] = useState(false);
    const [confirming, setConfirming] = useState(false);

    const contacts = loadChatContacts();
    const chars = loadCharacters();
    const enriched = contacts
        .map(c => ({ ...c, char: chars.find(ch => ch.id === c.characterId) }))
        .filter(c => c.char) as (typeof contacts[number] & { char: Character })[];

    const update = (patch: Partial<MomentsInteractionConfig>) => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveMomentsConfig(next);
    };

    // 自動發帖角色開關：預設關閉，只攔排程發帖；評論/點贊/手動立即發帖不受影響
    // 徽標只統計好友範圍內開啟的——生成配角會進名單但未必是好友
    const autoPostContactCount = enriched.filter(c => isAutoPostEnabled(config, c.characterId)).length;
    const toggleAutoPost = (characterId: string, enabled: boolean) => {
        update(setAutoPostEnabledPatch(config, characterId, enabled));
        if (enabled) rescheduleForAutoPostChange(characterId);
    };
    const setAutoPostFrequency = (characterId: string, frequency: MomentsPostFrequency) => {
        update({ autoPostFrequency: { ...config.autoPostFrequency, [characterId]: frequency } });
        rescheduleForAutoPostChange(characterId);
    };

    const openBilingualPromptEditor = () => {
        setBilingualPromptDraft(config.bilingualTranslationPrompt || DEFAULT_MOMENTS_CONFIG.bilingualTranslationPrompt);
        setEditingBilingualPrompt(true);
    };

    const saveBilingualPromptDraft = () => {
        update({ bilingualTranslationPrompt: bilingualPromptDraft });
        setEditingBilingualPrompt(false);
    };

    const toggleSelect = (charId: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(charId)) next.delete(charId); else next.add(charId);
            return next;
        });
    };

    const handleBatchPost = () => {
        if (selectedIds.size === 0 || posting) return;
        setPosting(true);
        setShowCharPicker(false);
        triggerImmediatePost([...selectedIds]);
        setSelectedIds(new Set());
    };

    useEffect(() => {
        const handler = () => setPosting(false);
        window.addEventListener("moments-immediate-post-done", handler);
        return () => window.removeEventListener("moments-immediate-post-done", handler);
    }, []);

    return (
        <PageShell title="朋友圈互動設定" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu profile-settings-menu">
                <div className="menu-group">
                    <button type="button" className="menu-item" onClick={() => setShowAutoPostList(!showAutoPostList)} aria-expanded={showAutoPostList}>
                        <ProfileSettingsIcon icon={Radio} color={CONTENT_APP_ACCENTS.moments} />
                        <div className="menu-label-group">
                            <span className="menu-label">自動發文</span>
                            <span className="menu-desc">
                                {autoPostContactCount > 0
                                    ? `${autoPostContactCount} 位角色會自動發文`
                                    : "預設關閉，重新整理朋友圈時才會發文"}
                            </span>
                        </div>
                        <div className="menu-right">
                            <ChevronRight size={16} style={showAutoPostList ? { transform: "rotate(90deg)" } : undefined} />
                        </div>
                    </button>
                    {showAutoPostList && enriched.map(c => {
                        const on = isAutoPostEnabled(config, c.characterId);
                        const freq = getAutoPostFrequency(config, c.characterId);
                        return (
                            <div key={c.characterId} className="menu-item moments-autopost-row" style={{ cursor: "default" }}>
                                <div className="chat-contact-avatar" style={{ width: 32, height: 32 }}>
                                    {c.char.avatar ? <img src={c.char.avatar} alt="" /> : <ChatFallbackAvatar />}
                                </div>
                                <div className="menu-label-group">
                                    <span className="menu-label">{c.char.name}</span>
                                    {on && <span className="menu-desc">{describeFrequencyInterval(frequencyIntervalHours(config, freq))}</span>}
                                </div>
                                <div className="menu-right">
                                    <Toggle
                                        className="moments-autopost-toggle"
                                        checked={on}
                                        onChange={checked => toggleAutoPost(c.characterId, checked)}
                                    />
                                </div>
                                {on && (
                                    <div className="moments-freq-seg" role="radiogroup" aria-label={`${c.char.name}的發文頻率`}>
                                        {MOMENTS_POST_FREQUENCIES.map(f => (
                                            <button
                                                key={f}
                                                type="button"
                                                role="radio"
                                                aria-checked={freq === f}
                                                data-selected={freq === f ? "" : undefined}
                                                onClick={() => setAutoPostFrequency(c.characterId, f)}
                                            >{MOMENTS_POST_FREQUENCY_LABEL[f]}</button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {showAutoPostList && enriched.length === 0 && (
                        <div className="menu-item" style={{ cursor: "default" }}>
                            <div className="menu-label-group"><span className="menu-desc">還沒有好友角色</span></div>
                        </div>
                    )}
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={Radio}
                        color={CONTENT_APP_ACCENTS.moments}
                        label="最短發文間隔"
                        desc={`頻率「中」：${config.postIntervalMinHours}–${config.postIntervalMaxHours} 小時`}
                        value={config.postIntervalMinHours}
                        valueLabel={`${config.postIntervalMinHours}小時`}
                        min={1}
                        max={48}
                        step={1}
                        onChange={v => update({ postIntervalMinHours: Math.min(v, config.postIntervalMaxHours) })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={BINDING_ACCENTS.voice}
                        label="最長發文間隔"
                        desc="自動發文等待時間上限"
                        value={config.postIntervalMaxHours}
                        valueLabel={`${config.postIntervalMaxHours}小時`}
                        min={1}
                        max={72}
                        step={1}
                        onChange={v => update({ postIntervalMaxHours: Math.max(v, config.postIntervalMinHours) })}
                    />
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={MessageSquare}
                        color={CONTENT_APP_ACCENTS.chat}
                        label="第一則留言延遲"
                        desc="發文後第一則留言的等待時間"
                        value={config.firstCommentDelaySec}
                        valueLabel={`${config.firstCommentDelaySec}秒`}
                        min={5}
                        max={600}
                        step={5}
                        onChange={v => update({ firstCommentDelaySec: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={MessageSquareDashed}
                        color={CONTENT_APP_ACCENTS.group_chat}
                        label="後續留言間隔"
                        desc="連續留言之間的等待時間"
                        value={config.commentGapSec}
                        valueLabel={`${config.commentGapSec}秒`}
                        min={5}
                        max={300}
                        step={5}
                        onChange={v => update({ commentGapSec: v })}
                    />
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={MessageSquare}
                        color={BINDING_ACCENTS.api}
                        label="留言機率"
                        desc="角色看到貼文後留言的機率"
                        value={Math.round(config.commentProb * 100)}
                        valueLabel={`${Math.round(config.commentProb * 100)}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => update({ commentProb: v / 100 })}
                    />
                    <ProfileSettingsSliderItem
                        icon={ThumbsUp}
                        color={CONTENT_APP_ACCENTS.shopping}
                        label="按讚機率"
                        desc="角色看到貼文後按讚的機率"
                        value={Math.round(config.likeProb * 100)}
                        valueLabel={`${Math.round(config.likeProb * 100)}%`}
                        min={0}
                        max={100}
                        step={5}
                        onChange={v => update({ likeProb: v / 100 })}
                    />
                </div>

                <div className="menu-group">
                    <ProfileSettingsSliderItem
                        icon={Clock}
                        color={CONTENT_APP_ACCENTS.calendar}
                        label="NPC互動延遲"
                        desc="NPC 對朋友圈產生互動的延遲"
                        value={config.npcReactionDelayMin}
                        valueLabel={`${config.npcReactionDelayMin}分鐘`}
                        min={1}
                        max={60}
                        step={1}
                        onChange={v => update({ npcReactionDelayMin: v })}
                    />
                    <ProfileSettingsSliderItem
                        icon={Bell}
                        color={BINDING_ACCENTS.embedding}
                        label="角色回覆 NPC 留言延遲"
                        desc="角色回覆 NPC 留言前的等待時間"
                        value={config.replyDelaySec}
                        valueLabel={`${config.replyDelaySec}秒`}
                        min={1}
                        max={30}
                        step={1}
                        onChange={v => update({ replyDelaySec: v })}
                    />
                </div>

                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.moments} />
                        <div className="menu-label-group">
                            <span className="menu-label">朋友圈雙語翻譯</span>
                            <span className="menu-desc">外語貼文、留言和回覆自動附中文譯文</span>
                        </div>
                        <div className="menu-right">
                            <Toggle
                                checked={config.bilingualTranslationEnabled}
                                onChange={checked => update({ bilingualTranslationEnabled: checked })}
                            />
                        </div>
                    </div>
                    {config.bilingualTranslationEnabled && (
                        <>
                            <div className="menu-item">
                                <ProfileSettingsIcon icon={MessageSquareDashed} color={BINDING_ACCENTS.voice} />
                                <div className="menu-label-group">
                                    <span className="menu-label">摺疊中文譯文</span>
                                    <span className="menu-desc">關閉後預設直接展開中文</span>
                                </div>
                                <div className="menu-right">
                                    <Toggle
                                        checked={config.collapseBilingualTranslation}
                                        onChange={checked => update({ collapseBilingualTranslation: checked })}
                                    />
                                </div>
                            </div>
                            <button className="menu-item" onClick={openBilingualPromptEditor}>
                                <ProfileSettingsIcon icon={FileCode2} color={BINDING_ACCENTS.api} />
                                <div className="menu-label-group">
                                    <span className="menu-label">朋友圈雙語提示詞</span>
                                </div>
                                <div className="menu-right">
                                    <span className="menu-desc mr-1">
                                        {config.bilingualTranslationPrompt === DEFAULT_MOMENTS_CONFIG.bilingualTranslationPrompt ? "預設" : "已自定義"}
                                    </span>
                                    <ChevronRight size={16} />
                                </div>
                            </button>
                        </>
                    )}
                </div>

                <div className="menu-group">
                    <div className="menu-item" onClick={() => setShowCharPicker(!showCharPicker)} style={{ cursor: "pointer" }}>
                        <ProfileSettingsIcon icon={Send} color={CONTENT_APP_ACCENTS.chat} />
                        <div className="menu-label-group">
                            <span className="menu-label">立即發文</span>
                            <span className="menu-desc">{posting ? "發文中…" : "選角色，馬上發一則朋友圈"}</span>
                        </div>
                        {showCharPicker && selectedIds.size > 0 && (
                            <button className="ui-btn ui-btn-success ts-12" style={{ padding: "4px 12px" }}
                                onClick={e => { e.stopPropagation(); handleBatchPost(); }}
                            >發文 ({selectedIds.size})</button>
                        )}
                    </div>
                    {showCharPicker && (
                        <div className="chat-contact-list">
                            {enriched.map(c => (
                                <div key={c.characterId} className="chat-contact-item" onClick={() => toggleSelect(c.characterId)}>
                                    <div className="chat-contact-avatar"
                                        style={selectedIds.has(c.characterId) ? { outline: "3px solid var(--c-success)", outlineOffset: "2px" } : undefined}
                                    >
                                        {c.char.avatar ? (
                                            <img src={c.char.avatar} alt="" />
                                        ) : (
                                            <ChatFallbackAvatar />
                                        )}
                                    </div>
                                    <span className="chat-contact-name">{c.char.name}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <div className="menu-group">
                    <button className="menu-item" onClick={() => setConfirming(true)}>
                        <ProfileSettingsIcon icon={RotateCcw} color={BINDING_ACCENTS.regex} />
                        <div className="menu-label-group"><span className="menu-label menu-label-danger">恢復預設</span></div>
                    </button>
                </div>

            </div>
            {confirming && (
                <ConfirmDialog
                    title="恢復預設？"
                    message="朋友圈設定、自動發文名單和自訂提示詞都會換回預設，無法復原。"
                    variant="danger"
                    confirmLabel="恢復預設"
                    onConfirm={() => { setConfig(DEFAULT_MOMENTS_CONFIG); saveMomentsConfig(DEFAULT_MOMENTS_CONFIG); setConfirming(false); }}
                    onCancel={() => setConfirming(false)}
                />
            )}
            {editingBilingualPrompt && (
                <div className="modal-overlay">
                    <div className="modal-dialog chat-bilingual-prompt-dialog">
                        <div className="ts-17 font-semibold text-center text-[var(--c-text)]">朋友圈雙語提示詞</div>
                        <textarea
                            className="ui-input chat-bilingual-prompt-textarea"
                            value={bilingualPromptDraft}
                            onChange={event => setBilingualPromptDraft(event.target.value)}
                        />
                        <div className="flex gap-3 w-full">
                            <button
                                onClick={() => setBilingualPromptDraft(DEFAULT_MOMENTS_CONFIG.bilingualTranslationPrompt)}
                                className="ui-btn ui-btn-outline flex-1"
                            >
                                恢復預設
                            </button>
                            <button onClick={() => setEditingBilingualPrompt(false)} className="ui-btn ui-btn-ghost flex-1">
                                取消
                            </button>
                            <button onClick={saveBilingualPromptDraft} className="ui-btn ui-btn-success flex-1">
                                儲存
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </PageShell>
    );
}

/* ══════════════════════════════════════════
   Offline Push & Timed Messages (sub-page)
   ══════════════════════════════════════════ */
export function OfflinePushSettingsPage({ onBack, paper = false }: { onBack: () => void; /** 從設定打開時用設定頁的紙卡樣式 */ paper?: boolean }) {
    const [offlinePushState, setOfflinePushState] = useState<OfflinePushState>("unsupported");
    const [isShellApp, setIsShellApp] = useState(false);
    const [offlinePushBusy, setOfflinePushBusy] = useState(false);
    const [offlinePushHint, setOfflinePushHint] = useState<string | null>(null);
    const [personalCloudActive, setPersonalCloudActive] = useState(false);
    const [pushCloudScheduled, setPushCloudScheduled] = useState(() => loadPushCloudScheduled());
    const [pushScheduleBusy, setPushScheduleBusy] = useState(false);
    const [pushScheduleHint, setPushScheduleHint] = useState("");
    const [cloudDailyCap, setCloudDailyCap] = useState(() => loadCloudDailyCap());
    const [cloudCapReached, setCloudCapReached] = useState(() => loadCloudCapReachedToday());

    const handleTogglePushCloudSchedule = async (enabled: boolean) => {
        if (pushScheduleBusy) return;
        setPushScheduleBusy(true);
        setPushScheduleHint("");
        try {
            await setPersonalPushCloudScheduled(enabled);
            savePushCloudScheduled(enabled);
            setPushCloudScheduled(enabled);
            setPushScheduleHint(enabled ? "雲端任務已開啟。" : "雲端任務已停用，零配額消耗；重新開啟即可恢復。");
        } catch (error) {
            setPushScheduleHint(error instanceof Error ? error.message : String(error));
        } finally {
            setPushScheduleBusy(false);
        }
    };
    const storedQuiet = loadPushQuietHours().match(/^(\d{1,2}):(\d{2})\s*[-~—]\s*(\d{1,2}):(\d{2})$/);
    const [quietEnabled, setQuietEnabled] = useState(Boolean(storedQuiet));
    const [quietStart, setQuietStart] = useState(storedQuiet ? `${storedQuiet[1].padStart(2, "0")}:${storedQuiet[2]}` : "23:00");
    const [quietEnd, setQuietEnd] = useState(storedQuiet ? `${storedQuiet[3].padStart(2, "0")}:${storedQuiet[4]}` : "08:00");
    const [timedSchedules, setTimedSchedules] = useState<TimedWakeSchedule[]>([]);
    const [idleRules, setIdleRules] = useState<IdleReconnectRule[]>([]);
    const [tmMode, setTmMode] = useState<"idle" | "once">("idle");
    const [tmCharId, setTmCharId] = useState("");
    const [tmValue, setTmValue] = useState("60");
    const [tmUnit, setTmUnit] = useState<"minute" | "hour" | "day">("minute");
    const [tmIdleValue, setTmIdleValue] = useState("5");
    const [tmIdleUnit, setTmIdleUnit] = useState<"minute" | "hour" | "day">("minute");
    const [tmHint, setTmHint] = useState<string | null>(null);
    const [tmBusy, setTmBusy] = useState(false);

    const refreshTimedSchedules = () => {
        setTimedSchedules(loadTimedWakeSchedules().slice().sort((a, b) => a.fireAt - b.fireAt));
        setIdleRules(loadIdleReconnectRules().slice().sort((a, b) => a.createdAt - b.createdAt));
    };

    useEffect(() => {
        setIsShellApp(isShellEnvironment());
        setPersonalCloudActive(isPersonalPushCloudActive());
        if (isPersonalPushCloudActive()) void refreshCloudCapReached().then(setCloudCapReached);
        void getOfflinePushState().then(setOfflinePushState);
        refreshTimedSchedules();
    }, []);

    const handleOfflinePushToggle = async (enabled: boolean) => {
        if (offlinePushBusy) return;
        setOfflinePushBusy(true);
        setOfflinePushHint(enabled ? "正在開啟..." : null);
        try {
            if (enabled) {
                const result = await enableOfflinePush();
                if (result.ok) {
                    setOfflinePushState("on");
                    setOfflinePushHint("已開啟。可點「測試」驗證通道是否連通。");
                } else {
                    setOfflinePushState("off");
                    setOfflinePushHint(result.error || "開啟失敗。");
                }
            } else {
                await disableOfflinePush();
                setOfflinePushState("off");
                setOfflinePushHint("已關閉，本裝置不再接收離線推送。");
            }
        } finally {
            setOfflinePushBusy(false);
        }
    };

    const handleOfflinePushTest = async () => {
        if (offlinePushBusy) return;
        setOfflinePushBusy(true);
        setOfflinePushHint("已安排測試推送：現在就殺掉後台，約 6 秒後送達。");
        try {
            const result = await sendTestOfflinePush();
            if (!result.ok) setOfflinePushHint(result.error || "傳送失敗。");
        } finally {
            setOfflinePushBusy(false);
        }
    };

    const persistQuietHours = (enabled: boolean, start: string, end: string) => {
        savePushQuietHours(enabled && start && end ? `${start}-${end}` : "");
    };

    const UNIT_MS = { minute: 60_000, hour: 3_600_000, day: 86_400_000 } as const;
    const UNIT_LABEL = { minute: "分鐘", hour: "小時", day: "天" } as const;

    const handleCreateIdleRule = async () => {
        if (tmBusy) return;
        if (!tmCharId) { setTmHint("請選擇角色。"); return; }
        const amount = Number(tmIdleValue);
        if (!Number.isFinite(amount) || amount <= 0) { setTmHint("請填寫有效的沉默時長。"); return; }
        const totalMinutes = Math.max(1, Math.round(amount * UNIT_MS[tmIdleUnit] / 60000));
        if (totalMinutes < 1) { setTmHint("沉默閾值至少 1 分鐘。"); return; }
        if (totalMinutes > 72 * 60) { setTmHint("最長 72 小時。"); return; }
        addChatContact(tmCharId);
        const session = createOrGetSession(tmCharId);
        const rule: IdleReconnectRule = {
            id: `idle_${tmCharId}_${Date.now().toString(36)}`,
            characterId: tmCharId,
            sessionId: session.id,
            intervalMinutes: totalMinutes,
            intent: "",
            consecutiveCount: 0,
            createdAt: Date.now(),
        };
        upsertIdleReconnectRule(rule);
        setTmBusy(true);
        setTmHint("已儲存本地規則，正在預約離線推送...");
        const armResult = await armIdleReconnectBailout(rule);
        setTmBusy(false);
        setTmHint(armResult.ok
            ? `已建立：超過 ${amount}${UNIT_LABEL[tmIdleUnit]}沒訊息時，TA 會主動來找你；服務端離線推送已預約。`
            : `已建立本地規則，但離線推送未預約成功：${armResult.reason}`);
        refreshTimedSchedules();
    };

    const handleDeleteIdleRule = (rule: IdleReconnectRule) => {
        removeIdleReconnectRule(rule.id);
        void cancelBailoutPrefix(`idle:${rule.id}:`);
        refreshTimedSchedules();
    };

    const handleCreateTimedMsg = async () => {
        if (tmBusy) return;
        if (!tmCharId) { setTmHint("請選擇角色。"); return; }
        const amount = Number(tmValue);
        if (!Number.isFinite(amount) || amount <= 0) { setTmHint("請填寫有效的時間間隔。"); return; }
        const delayMs = amount * UNIT_MS[tmUnit];
        if (delayMs < 60_000) { setTmHint("間隔至少 1 分鐘。"); return; }
        if (delayMs > 7 * 86_400_000) { setTmHint("間隔最長 7 天。"); return; }
        addChatContact(tmCharId);
        const session = createOrGetSession(tmCharId);
        const now = Date.now();
        const schedule: TimedWakeSchedule = {
            id: makeTimedWakeId(session.id),
            sessionId: session.id,
            characterId: tmCharId,
            createdAt: now,
            fireAt: now + delayMs,
            delayMinutes: Math.max(1, Math.round(delayMs / 60000)),
            intent: "主動聯絡",
            source: "user",
        };
        saveTimedWakeSchedule(schedule);
        setTmBusy(true);
        setTmHint("已儲存本地定時，正在預約離線推送...");
        const armResult = await armTimedWakeBailout(schedule);
        setTmBusy(false);
        setTmHint(armResult.ok
            ? `已建立：${amount}${UNIT_LABEL[tmUnit]}後 TA 會主動來找你；服務端離線推送已預約。`
            : `已建立本地定時，但離線推送未預約成功：${armResult.reason}`);
        refreshTimedSchedules();
    };

    const handleDeleteTimedMsg = (schedule: TimedWakeSchedule) => {
        removeTimedWakeSchedule(schedule.id);
        cancelBailoutKey(`timedwake:${schedule.id}`);
        refreshTimedSchedules();
    };

    const formatFireAt = (fireAt: number) => {
        const remainMinutes = Math.max(0, Math.round((fireAt - Date.now()) / 60000));
        const remain = remainMinutes >= 1440
            ? `${Math.round(remainMinutes / 1440 * 10) / 10} 天後`
            : remainMinutes >= 60
                ? `${Math.round(remainMinutes / 60 * 10) / 10} 小時後`
                : `${remainMinutes} 分鐘後`;
        const absolute = new Date(fireAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        return `${remain}（${absolute}）`;
    };

    return (
      <>
        <PageShell title="離線推送" onBack={onBack} className={`absolute inset-0 z-[100]${paper ? " settings-shell" : ""}`}>
            <div className={`page-menu profile-settings-menu${paper ? " settings-inner" : ""}`}>
                {(
                    <>
                        <p className="menu-group-desc mx-2">執行位置</p>
                        <div className="menu-group">
                            <div className="menu-item" style={{ alignItems: "stretch", flexDirection: "column", gap: 10 }}>
                                <div className="flex items-start gap-3">
                                    <ProfileSettingsIcon icon={CloudUpload} color={BINDING_ACCENTS.api} />
                                    <div className="menu-label-group">
                                        <span className="menu-label">部署到我的 Supabase</span>
                                        <span className="menu-desc">離線預約、生成和回傳使用你自己的 Supabase</span>
                                    </div>
                                </div>
                                <div className="flex items-center gap-3">
                                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${personalCloudActive ? "bg-green-500" : "bg-black/20"}`} />
                                    <span className="menu-label flex-1">{personalCloudActive ? "已部署" : "未部署"}</span>
                                    <button
                                        type="button"
                                        className="ui-btn ui-btn-outline shrink-0 whitespace-nowrap !gap-1.5 !px-3 !text-[12px]"
                                        onClick={() => {
                                            sessionStorage.setItem("mascot-settings-mode", "cloud");
                                            window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app: "settings", mode: "cloud" } }));
                                        }}
                                    >
                                        <CloudUpload size={14} /> {personalCloudActive ? "重新部署" : "去部署"}
                                    </button>
                                </div>
                                {personalCloudActive && (
                                    <div className="flex items-center gap-3">
                                        <div className="flex-1 flex flex-col">
                                            <span className="menu-label">雲端任務</span>
                                            <span className="menu-desc !mt-0">開著才會派發離線預約；關掉零配額消耗</span>
                                        </div>
                                        {pushScheduleBusy
                                            ? <Loader2 size={18} className="animate-spin shrink-0" />
                                            : (
                                                <Toggle
                                                    checked={pushCloudScheduled}
                                                    onChange={v => void handleTogglePushCloudSchedule(v)}
                                                />
                                            )}
                                    </div>
                                )}
                                {personalCloudActive && (
                                    <div className="mem-range-item" data-testid="cloud-daily-cap">
                                        <div className="flex items-center gap-3">
                                            <div className="flex-1 flex flex-col">
                                                <span className="menu-label">雲端主動訊息每天最多生成幾次</span>
                                                <span className="menu-desc !mt-0">
                                                    {cloudCapReached !== null
                                                        ? `今天已達上限（${cloudCapReached} 次），明天自動恢復`
                                                        : "失敗也算一次，到上限當天就停"}
                                                </span>
                                            </div>
                                            <span className="menu-label shrink-0">{cloudDailyCap}</span>
                                        </div>
                                        <input
                                            type="range"
                                            className="ui-slider mem-range-slider"
                                            min={MIN_CLOUD_DAILY_CAP}
                                            max={MAX_CLOUD_DAILY_CAP}
                                            step={10}
                                            value={cloudDailyCap}
                                            aria-label="雲端主動訊息每天最多生成幾次"
                                            onChange={e => setCloudDailyCap(saveCloudDailyCap(Number(e.target.value)))}
                                        />
                                        <div className="mem-range-ends">
                                            <span>{MIN_CLOUD_DAILY_CAP}</span>
                                            <span>{MAX_CLOUD_DAILY_CAP}</span>
                                        </div>
                                    </div>
                                )}
                                {pushScheduleHint && (
                                    <span className="menu-desc !mt-0">{pushScheduleHint}</span>
                                )}
                            </div>
                        </div>
                        <p className="menu-group-desc mx-2">系統推送</p>
                        <div className="menu-group">
                            <div className="menu-item">
                                <ProfileSettingsIcon icon={Satellite} color={BINDING_ACCENTS.api} />
                                <div className="menu-label-group">
                                    <span className="menu-label">離線推送</span>
                                    <span className="menu-desc">關掉後台後仍由系統推送通知（本裝置）</span>
                                </div>
                                <div className="menu-right flex items-center gap-2">
                                    {(offlinePushState === "on" || isShellApp) && (
                                        <button className="ui-btn ui-btn-outline py-1 px-2 ts-11" style={{ whiteSpace: "nowrap" }} onClick={() => void handleOfflinePushTest()} disabled={offlinePushBusy}>測試</button>
                                    )}
                                    <Toggle
                                        checked={offlinePushState === "on" || isShellApp}
                                        disabled={offlinePushBusy || isShellApp || offlinePushState === "unsupported"}
                                        onChange={enabled => void handleOfflinePushToggle(enabled)}
                                    />
                                </div>
                            </div>
                            <div className="menu-item">
                                <ProfileSettingsIcon icon={Moon} color={BINDING_ACCENTS.memory} />
                                <div className="menu-label-group">
                                    <span className="menu-label">安靜時段</span>
                                    <span className="menu-desc">時段內角色不主動推送，回覆你的訊息不受影響</span>
                                </div>
                                <Toggle
                                    checked={quietEnabled}
                                    onChange={enabled => { setQuietEnabled(enabled); persistQuietHours(enabled, quietStart, quietEnd); }}
                                />
                            </div>
                            {quietEnabled && (
                                <div className="menu-item">
                                    <div className="menu-label-group">
                                        <span className="menu-label">時段</span>
                                    </div>
                                    <div className="menu-right flex items-center gap-1">
                                        <input
                                            type="time"
                                            className="border-none outline-none bg-transparent ts-13 text-[var(--c-text)]"
                                            value={quietStart}
                                            onChange={e => { setQuietStart(e.target.value); persistQuietHours(true, e.target.value, quietEnd); }}
                                        />
                                        <span className="ts-13 opacity-60">至</span>
                                        <input
                                            type="time"
                                            className="border-none outline-none bg-transparent ts-13 text-[var(--c-text)]"
                                            value={quietEnd}
                                            onChange={e => { setQuietEnd(e.target.value); persistQuietHours(true, quietStart, e.target.value); }}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                        <p className="menu-group-desc mx-2">
                            {offlinePushHint || (isShellApp
                                ? "App 版自帶推送通道，已自動接管離線推送；保持系統通知權限開啟即可，可點「測試」驗證。"
                                : offlinePushState === "unsupported" ? "目前環境不支援。iOS 請先新增到主螢幕，從主螢幕開啟後再開啟。" : "")}
                        </p>
                    </>
                )}
                <p className="menu-group-desc mx-2">定時主動訊息</p>
                <div className="menu-group">
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={Send} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">觸發方式</span>
                        </div>
                        <div className="menu-right">
                            <select
                                className="text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                value={tmMode}
                                onChange={e => setTmMode(e.target.value as "idle" | "once")}
                            >
                                <option value="idle">長時間沒訊息時（可重複）</option>
                                <option value="once">固定時間後（一次）</option>
                            </select>
                        </div>
                    </div>
                    <div className="menu-item">
                        <ProfileSettingsIcon icon={User} color={BINDING_ACCENTS.identity} />
                        <div className="menu-label-group">
                            <span className="menu-label">角色</span>
                        </div>
                        <div className="menu-right">
                            <select
                                className="text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                value={tmCharId}
                                onChange={e => setTmCharId(e.target.value)}
                            >
                                <option value="">選擇角色...</option>
                                {loadCharacters().map(character => (
                                    <option key={character.id} value={character.id}>{character.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                    {tmMode === "once" ? (
                        <div className="menu-item">
                            <ProfileSettingsIcon icon={Clock} color={BINDING_ACCENTS.voice} />
                            <div className="menu-label-group">
                                <span className="menu-label">多久之後</span>
                            </div>
                            <div className="menu-right flex items-center gap-1">
                                <input
                                    type="number"
                                    min={1}
                                    className="w-[64px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmValue}
                                    onChange={e => setTmValue(e.target.value)}
                                />
                                <select
                                    className="border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmUnit}
                                    onChange={e => setTmUnit(e.target.value as "minute" | "hour" | "day")}
                                >
                                    <option value="minute">分鐘</option>
                                    <option value="hour">小時</option>
                                    <option value="day">天</option>
                                </select>
                            </div>
                        </div>
                    ) : (
                        <div className="menu-item">
                            <ProfileSettingsIcon icon={Clock} color={BINDING_ACCENTS.voice} />
                            <div className="menu-label-group">
                                <span className="menu-label">沉默超過</span>
                            </div>
                            <div className="menu-right flex items-center gap-1 ts-13">
                                <input
                                    type="number"
                                    min={1}
                                    className="w-[64px] text-right border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmIdleValue}
                                    onChange={e => setTmIdleValue(e.target.value)}
                                />
                                <select
                                    className="border-none outline-none ts-13 text-[var(--c-text)] bg-transparent"
                                    value={tmIdleUnit}
                                    onChange={e => setTmIdleUnit(e.target.value as "minute" | "hour" | "day")}
                                >
                                    <option value="minute">分鐘</option>
                                    <option value="hour">小時</option>
                                    <option value="day">天</option>
                                </select>
                            </div>
                        </div>
                    )}
                    <div className="menu-item" style={{ alignItems: "stretch", flexDirection: "column", gap: 8 }}>
                        <button className="ui-btn ui-btn-soft-action w-full" onClick={tmMode === "idle" ? handleCreateIdleRule : handleCreateTimedMsg} disabled={tmBusy}>
                            {tmBusy ? "建立中..." : "建立"}
                        </button>
                    </div>
                </div>
                <p className="menu-group-desc mx-2">
                    {tmHint || (tmMode === "idle"
                        ? `你長時間不發訊息時 TA 會主動來找你；不回覆最多連發 ${IDLE_RECONNECT_MAX_CONSECUTIVE} 次，回覆後重新開始計。每個角色一條規則。`
                        : "每個角色同時僅保留一條，新建會替換舊的。關掉後台由服務端接管生成並推送（需開啟離線推送）。")}
                </p>

                {(timedSchedules.length > 0 || idleRules.length > 0) && (
                    <>
                        <p className="menu-group-desc mx-2">已排期</p>
                        <div className="menu-group">
                            {idleRules.map(rule => {
                                const charName = loadCharacters().find(c => c.id === rule.characterId)?.name ?? "未知角色";
                                const hours = Math.floor(rule.intervalMinutes / 60);
                                const minutes = rule.intervalMinutes % 60;
                                const intervalLabel = `${hours ? `${hours}小時` : ""}${minutes ? `${minutes}分鐘` : hours ? "" : "0分鐘"}`;
                                return (
                                    <div key={rule.id} className="menu-item">
                                        <div className="menu-label-group" style={{ minWidth: 0, flex: 1 }}>
                                            <span className="menu-label">{charName} · 沉默超過 {intervalLabel}（連發 {rule.consecutiveCount}/{IDLE_RECONNECT_MAX_CONSECUTIVE}）</span>
                                            <span className="menu-desc" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>長時間沒訊息時主動來找你</span>
                                        </div>
                                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12" style={{ whiteSpace: "nowrap", color: "var(--c-danger)" }} onClick={() => handleDeleteIdleRule(rule)}>刪除</button>
                                    </div>
                                );
                            })}
                            {timedSchedules.map(schedule => {
                                const charName = loadCharacters().find(c => c.id === schedule.characterId)?.name ?? "未知角色";
                                return (
                                    <div key={schedule.id} className="menu-item">
                                        <div className="menu-label-group" style={{ minWidth: 0, flex: 1 }}>
                                            <span className="menu-label">{charName} · {formatFireAt(schedule.fireAt)}</span>
                                            <span className="menu-desc" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>固定時間後主動來找你</span>
                                        </div>
                                        <button className="ui-btn ui-btn-outline py-1 px-3 ts-12" style={{ whiteSpace: "nowrap", color: "var(--c-danger)" }} onClick={() => handleDeleteTimedMsg(schedule)}>刪除</button>
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>
        </PageShell>
      </>
    );
}
