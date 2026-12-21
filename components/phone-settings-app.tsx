"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useRef, createContext, type CSSProperties, type ReactNode } from "react";
import { Activity, Check, ChevronRight, Clock, Database, FileText, Fingerprint, Globe, HardDrive, Image, Info, KeyRound, Laptop, Layers, Link2, Loader2, LogOut, MessageSquare, Mic, SlidersHorizontal, UserCircle, Wrench, X, CloudUpload } from "lucide-react";
import { ConfirmDialog } from "./ui/modal";
import { useAccount } from "@/lib/account-context";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";
import { changeAccountPassword } from "@/lib/account-client";
import { ApiSettings } from "./settings/api-settings";
import { VoiceSettings } from "./settings/voice-settings";
import { ImageGenerationSettings } from "./settings/image-generation-settings";
import { PresetManager } from "./settings/preset-manager";
import { WorldBookManager } from "./settings/worldbook-manager";
import { RegexManager } from "./settings/regex-manager";
import { DataManagement } from "./settings/data-management";
import { UserIdentitySettings } from "./settings/user-identity";
import { AboutDeclaration } from "./settings/about-declaration";
import { BindingManager } from "./settings/binding-manager";
import { WeixinSettings } from "./settings/weixin-settings";
import { LineSettings } from "./settings/line-settings";
import { CloudServicesPage } from "./settings/cloud-services-setup";
import { ToolboxSettings } from "./settings/toolbox-settings";
import { ModerationCenter } from "./settings/moderation-center";
import { AgentComputerSettings } from "./settings/agent-computer-settings";
import { fetchIsAdmin } from "@/lib/moderation-client";
import { PageShell } from "./ui/page-shell";
import { CardGrid, FeaturedCard, type CardItem, type FeaturedCardItem } from "./ui/card-grid";
import { GlassIcon } from "./ui/glass-icon";
import { Toggle } from "./ui/form";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { loadKeepAlive, saveKeepAlive } from "@/lib/weixin-storage";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";

export const SettingsContext = createContext<{
    setSubpageTitle: (title: string | null) => void;
    setOverrideBack: (action: (() => void) | null) => void;
    setSubpageRightAction: (page: string, action: ReactNode | null) => void;
}>({ setSubpageTitle: () => { }, setOverrideBack: () => { }, setSubpageRightAction: () => { } });

type SettingsPageProps = {
    onClose: () => void;
    onNotice: (msg: string) => void;
};

type SubPage =
    | "main"
    | "api"
    | "voice"
    | "imageGeneration"
    | "presets"
    | "worldbook"
    | "regex"
    | "data"
    | "binding"
    | "identity"
    | "cloud"
    | "weixin"
    | "line"
    | "toolbox"
    | "agentComputer"
    | "moderation"
    | "about";

const SETTINGS_MENU = [
    { id: "api", icon: HardDrive, label: "API 設定", desc: "大模型介面", iconColor: BINDING_ACCENTS.api , glass: "api" },
    { id: "voice", icon: Mic, label: "語音 API", desc: "語音合成", iconColor: BINDING_ACCENTS.voice , glass: "voice" },
    { id: "imageGeneration", icon: Image, label: "影像生成 API", desc: "模型、參考圖與提示詞", iconColor: CONTENT_APP_ACCENTS.moments , glass: "image-generation" },
    { id: "presets", icon: Fingerprint, label: "預設", desc: "角色預設", iconColor: BINDING_ACCENTS.preset , glass: "presets" },
    { id: "worldbook", icon: Globe, label: "世界書", desc: "世界觀設定", iconColor: BINDING_ACCENTS.worldBook , glass: "worldbook" },
    { id: "regex", icon: Database, label: "正則規則", desc: "文本替換", iconColor: BINDING_ACCENTS.regex , glass: "regex" },
    { id: "data", icon: Layers, label: "資料管理", desc: "匯入匯出", iconColor: BINDING_ACCENTS.api , glass: "data" },
    { id: "binding", icon: Link2, label: "配置繫結", desc: "管理全域性預設、角色與應用的配置繫結關係", iconColor: BINDING_ACCENTS.identity , glass: "binding" },
    { id: "cloud", icon: CloudUpload, label: "雲服務部署", desc: "備份 / 微信 / 推送一站配置", iconColor: BINDING_ACCENTS.api , glass: "" },
    { id: "weixin", icon: MessageSquare, label: "微信接入", desc: "iLink Bot", iconColor: CONTENT_APP_ACCENTS.chat , glass: "weixin" },
    { id: "line", icon: MessageSquare, label: "LINE 接入", desc: "LINE Bot", iconColor: CONTENT_APP_ACCENTS.chat , glass: "line" },
    { id: "toolbox", icon: Wrench, label: "聊天工具箱", desc: "外部工具呼叫", iconColor: BINDING_ACCENTS.voice , glass: "toolbox" },
    { id: "agentComputer", icon: Laptop, label: "角色電腦", desc: "雲端小電腦（自部署）", iconColor: BINDING_ACCENTS.memory , glass: "agent-computer" },
    { id: "identity", icon: UserCircle, label: "使用者身份", desc: "個人資訊", iconColor: BINDING_ACCENTS.identity , glass: "identity" },
    { id: "about", icon: Info, label: "關於與宣告", desc: "版本與協議", iconColor: BINDING_ACCENTS.memory , glass: "about" },
] as const;

const realtimeIconStyle = {
    "--icon-color": CONTENT_APP_ACCENTS.calendar,
} as CSSProperties;

const keepAliveIconStyle = {
    "--icon-color": CONTENT_APP_ACCENTS.chat,
} as CSSProperties;

const promptViewerIconStyle = {
    "--icon-color": BINDING_ACCENTS.preset,
} as CSSProperties;

const quickActionIconStyle = {
    "--icon-color": BINDING_ACCENTS.worldBook,
} as CSSProperties;

const accountIconStyle = {
    "--icon-color": BINDING_ACCENTS.identity,
} as CSSProperties;

const passwordIconStyle = {
    "--icon-color": BINDING_ACCENTS.api,
} as CSSProperties;

const logoutIconStyle = {
    "--icon-color": "var(--c-danger)",
} as CSSProperties;

export function PhoneSettingsApp({ onClose, onNotice }: SettingsPageProps) {
    const [currentPage, setCurrentPage] = useState<SubPage>("main");
    const [subpageTitle, setSubpageTitle] = useState<string | null>(null);
    const [subpageRightActions, setSubpageRightActions] = useState<Record<string, ReactNode>>({});
    const [overrideBack, setOverrideBack] = useState<(() => void) | null>(null);
    const [timeAware, setTimeAware] = useState(true);
    const [promptViewerEnabled, setPromptViewerEnabled] = useState(false);
    const [quickActionEnabled, setQuickActionEnabled] = useState(false);
    const [floatingDockEnabled, setFloatingDockEnabled] = useState(false);
    const [floatingDockSheetOpen, setFloatingDockSheetOpen] = useState(false);
    const [keepAlive, setKeepAlive] = useState(false);
    // 角色電腦：施工中彈窗（返回 / 仍要看看）
    const pageBodyRef = useRef<HTMLDivElement | null>(null);

    // ── 賬號：顯示當前登入 / 修改密碼 / 退出登入 ──
    const selfHostedMode = isSelfHostedModeEnabled();
    const { account, logout } = useAccount();
    const [pwdModalOpen, setPwdModalOpen] = useState(false);
    const [oldPwd, setOldPwd] = useState("");
    const [newPwd, setNewPwd] = useState("");
    const [confirmPwd, setConfirmPwd] = useState("");
    const [pwdBusy, setPwdBusy] = useState(false);
    const [pwdError, setPwdError] = useState("");
    const [confirmLogout, setConfirmLogout] = useState(false);
    const [accountSheetOpen, setAccountSheetOpen] = useState(false);

    // ── 管理中心入口：僅 role=admin 的賬號可見 ──
    const [isAdmin, setIsAdmin] = useState(false);
    useEffect(() => {
        if (selfHostedMode || !account) return;
        let cancelled = false;
        void fetchIsAdmin().then(result => { if (!cancelled) setIsAdmin(result); });
        return () => { cancelled = true; };
    }, [selfHostedMode, account]);

    const closePwdModal = () => {
        if (pwdBusy) return;
        setPwdModalOpen(false);
        setOldPwd("");
        setNewPwd("");
        setConfirmPwd("");
        setPwdError("");
    };

    const handleChangePassword = async () => {
        if (pwdBusy) return;
        if (!oldPwd || !newPwd) { setPwdError("請填寫目前密碼和新密碼。"); return; }
        if (newPwd.length < 6) { setPwdError("新密碼至少需要 6 位。"); return; }
        if (newPwd !== confirmPwd) { setPwdError("兩次輸入的新密碼不一致。"); return; }
        setPwdBusy(true);
        setPwdError("");
        try {
            const result = await changeAccountPassword({ oldPassword: oldPwd, newPassword: newPwd });
            if (!result.ok) { setPwdError(result.error || "修改失敗。"); return; }
            setPwdModalOpen(false);
            setOldPwd("");
            setNewPwd("");
            setConfirmPwd("");
            onNotice("密碼已修改");
        } finally {
            setPwdBusy(false);
        }
    };

    const handleCopyUsername = () => {
        if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(account.username).then(() => onNotice("使用者名稱已複製"));
        } else {
            onNotice(`使用者名稱：${account.username}`);
        }
    };

    const defaultTitle = currentPage === "main"
        ? "設定"
        : currentPage === "api" || currentPage === "voice" || currentPage === "imageGeneration" || currentPage === "presets" || currentPage === "worldbook" || currentPage === "regex" || currentPage === "identity"
            ? ""
            : currentPage === "moderation"
                ? "管理中心"
                : SETTINGS_MENU.find(m => m.id === currentPage)?.label || "設定";
    const title = subpageTitle || defaultTitle;

    const setSubpageRightAction = useCallback((page: string, action: ReactNode | null) => {
        setSubpageRightActions(prev => {
            if (action === null) {
                const next = { ...prev };
                delete next[page];
                return next;
            }
            return { ...prev, [page]: action };
        });
    }, []);

    const handleBack = () => {
        if (overrideBack) {
            overrideBack();
        } else if (currentPage !== "main") {
            setCurrentPage("main");
            setSubpageTitle(null);
            setOverrideBack(null);
        } else {
            onClose();
        }
    };

    const makeCardItem = (item: typeof SETTINGS_MENU[number]): CardItem => ({
        id: item.id,
        icon: item.icon,
        label: item.label,
        desc: item.desc,
        iconColor: item.iconColor,
        glassIcon: item.glass,
        onClick: () => {
            // 施工中：角色電腦先彈提示，可選擇仍要看看
            setCurrentPage(item.id as SubPage);
        },
    });

    const handleTimeAwareChange = useCallback((next: boolean) => {
        setTimeAware(next);
        saveChatAppSettings({ ...loadChatAppSettings(), timeAware: next });
        onNotice(next ? "已開啟全域性真即時間感知" : "已關閉全域性真即時間感知");
    }, [onNotice]);

    const handlePromptViewerChange = useCallback((next: boolean) => {
        setPromptViewerEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), promptViewerEnabled: next });
        onNotice(next ? "已開啟提示詞檢視器" : "已關閉提示詞檢視器");
    }, [onNotice]);

    const handleQuickActionChange = useCallback((next: boolean) => {
        setQuickActionEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), quickActionEnabled: next });
        onNotice(next ? "已開啟快捷操作" : "已關閉快捷操作");
    }, [onNotice]);

    const handleFloatingDockChange = useCallback((next: boolean) => {
        setFloatingDockEnabled(next);
        saveChatAppSettings({ ...loadChatAppSettings(), floatingDockEnabled: next });
        onNotice(next ? "已開啟懸浮球貼邊收攏" : "已關閉懸浮球貼邊收攏");
    }, [onNotice]);

    const handleKeepAliveChange = useCallback((next: boolean) => {
        setKeepAlive(next);
        saveKeepAlive(next);
        // use-weixin-bridge 監聽這個事件來起停保活（與微信 Bot 的啟用狀態無關）
        window.dispatchEvent(new CustomEvent("weixin-config-changed"));
        onNotice(next ? "已開啟後台保活" : "已關閉後台保活");
    }, [onNotice]);

    const imageGenerationItem = SETTINGS_MENU.find(i => i.id === "imageGeneration")!;
    const imageGenerationFeaturedItem: FeaturedCardItem = {
        id: imageGenerationItem.id,
        icon: imageGenerationItem.icon,
        label: imageGenerationItem.label,
        desc: imageGenerationItem.desc,
        iconColor: imageGenerationItem.iconColor,
        glassIcon: imageGenerationItem.glass,
        onClick: () => setCurrentPage("imageGeneration"),
    };

    const cloudItem = SETTINGS_MENU.find(i => i.id === "cloud")!;
    const cloudFeaturedItem: FeaturedCardItem = {
        id: cloudItem.id,
        icon: cloudItem.icon,
        label: cloudItem.label,
        desc: cloudItem.desc,
        iconColor: cloudItem.iconColor,
        onClick: () => setCurrentPage("cloud"),
    };

    const agentComputerItem = SETTINGS_MENU.find(i => i.id === "agentComputer")!;
    const agentComputerFeaturedItem: FeaturedCardItem = {
        id: agentComputerItem.id,
        icon: agentComputerItem.icon,
        label: agentComputerItem.label,
        desc: agentComputerItem.desc,
        iconColor: agentComputerItem.iconColor,
        glassIcon: agentComputerItem.glass,
        onClick: () => setCurrentPage("agentComputer"),
    };

    const bindingItem = SETTINGS_MENU.find(i => i.id === "binding")!;
    const bindingFeaturedItem: FeaturedCardItem = {
        id: bindingItem.id,
        icon: bindingItem.icon,
        label: bindingItem.label,
        desc: bindingItem.desc,
        iconColor: bindingItem.iconColor,
        glassIcon: bindingItem.glass,
        onClick: () => setCurrentPage("binding"),
    };

    const renderSubPage = () => {
        switch (currentPage) {
            case "api":
                return <ApiSettings />;
            case "voice":
                return <VoiceSettings />;
            case "imageGeneration":
                return <ImageGenerationSettings />;
            case "presets":
                return <PresetManager isActive />;
            case "worldbook":
                return <WorldBookManager isActive />;
            case "regex":
                return <RegexManager isActive />;
            case "data":
                return <DataManagement onNotice={onNotice} />;
            case "binding":
                return <BindingManager />;
            case "cloud":
                return <CloudServicesPage />;
            case "weixin":
                return <WeixinSettings onOpenCloudServices={() => setCurrentPage("cloud")} />;
            case "line":
                return <LineSettings />;
            case "toolbox":
                return <ToolboxSettings />;
            case "agentComputer":
                return <AgentComputerSettings onNotice={onNotice} />;
            case "moderation":
                return <ModerationCenter onNotice={onNotice} />;
            case "identity":
                return <UserIdentitySettings />;
            case "about":
                return <AboutDeclaration />;
            default:
                return null;
        }
    };

    useLayoutEffect(() => {
        pageBodyRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }, [currentPage]);

    // Check for pending mascot navigation mode on mount (stored by desktop-shell)
    useEffect(() => {
        const pending = sessionStorage.getItem("mascot-settings-mode");
        if (pending) {
            sessionStorage.removeItem("mascot-settings-mode");
            if (SETTINGS_MENU.some(m => m.id === pending)) {
                setCurrentPage(pending as SubPage);
            }
        }
    }, []);

    useEffect(() => {
        const settings = loadChatAppSettings();
        setTimeAware(settings.timeAware !== false);
        setPromptViewerEnabled(settings.promptViewerEnabled === true);
        setQuickActionEnabled(settings.quickActionEnabled === true);
        setFloatingDockEnabled(settings.floatingDockEnabled === true);
        setKeepAlive(loadKeepAlive());
    }, []);

    // Listen for mascot navigation mode (e.g. jump to worldbook/regex tab)
    useEffect(() => {
        const onMode = (e: Event) => {
            const { mode } = (e as CustomEvent).detail ?? {};
            if (mode && SETTINGS_MENU.some(m => m.id === mode)) {
                setCurrentPage(mode as SubPage);
            }
        };
        window.addEventListener("mascot-navigate-mode", onMode);
        return () => window.removeEventListener("mascot-navigate-mode", onMode);
    }, []);

    // Listen for internal settings tab navigation (e.g. mascot "修改繫結" button)
    useEffect(() => {
        const onNav = (e: Event) => {
            const { page } = (e as CustomEvent).detail ?? {};
            if (page) setCurrentPage(page as SubPage);
        };
        window.addEventListener("settings-navigate", onNav);
        return () => window.removeEventListener("settings-navigate", onNav);
    }, []);

    return (
        <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
            <PageShell title={title} onBack={handleBack} rightAction={currentPage !== "main" ? subpageRightActions[currentPage] : undefined} bodyRef={pageBodyRef}>
                {currentPage === "main" && (
                    <div className="page-menu settings-main-menu">
                        {!selfHostedMode && (
                            <button type="button" className="settings-account-card" onClick={() => setAccountSheetOpen(true)}>
                                <span className="settings-account-avatar"><GlassIcon name="account" /></span>
                                <span className="settings-account-copy">
                                    <span className="settings-account-name">{account.displayName || account.username}</span>
                                    <span className="settings-account-sub">帳號、密碼與登入</span>
                                </span>
                                <ChevronRight size={18} className="settings-account-chevron" />
                            </button>
                        )}
                        <CardGrid
                            label="API Config"
                            labelClassName="settings-menu-section-title"
                            items={SETTINGS_MENU.filter(item => ["api", "voice"].includes(item.id)).map(makeCardItem)}
                        />
                        <div className="settings-data-rules-section">
                            <h3 className="settings-menu-section-title">Data & Rules</h3>
                            <div className="mt-[10px] flex flex-col gap-3">
                                <CardGrid
                                    items={SETTINGS_MENU.filter(item => ["presets", "worldbook", "regex", "data"].includes(item.id)).map(makeCardItem)}
                                />
                                <FeaturedCard item={bindingFeaturedItem} />
                            </div>
                        </div>
                        <div className="settings-image-generation-section">
                            <h3 className="settings-menu-section-title">Image Generation</h3>
                            <div className="mt-[10px]">
                                <FeaturedCard item={imageGenerationFeaturedItem} />
                            </div>
                        </div>
                        <div>
                            <h3 className="settings-menu-section-title">Connections</h3>
                            <div className="mt-[10px]">
                                <FeaturedCard item={cloudFeaturedItem} />
                            </div>
                            <div className="mt-[10px]">
                                <CardGrid
                                    items={SETTINGS_MENU.filter(item => ["weixin", "line", "toolbox"].includes(item.id)).map(makeCardItem)}
                                />
                            </div>
                            <div className="mt-[10px]">
                                <FeaturedCard item={agentComputerFeaturedItem} />
                            </div>
                        </div>
                        <div className="settings-realtime-section">
                            <h3 className="settings-menu-section-title">Runtime</h3>
                            <div className="app-card card-featured settings-toggle-card">
                                <span className="card-icon card-icon-glass">
                                    <GlassIcon name="time-aware" />
                                </span>
                                <div className="card-featured-body">
                                    <div className="card-featured-label">真即時間感知</div>
                                    <div className="card-featured-desc">控制全域性歷史事件流中是否注入時間戳</div>
                                    <div className="card-featured-desc">我和角色的所在地、時區、天氣與節假日，請到桌面的「現實世界」設定。</div>
                                </div>
                                <Toggle checked={timeAware} onChange={handleTimeAwareChange} className="settings-toggle-control" />
                            </div>
                            <div className="app-card card-featured settings-toggle-card">
                                <span className="card-icon card-icon-glass">
                                    <GlassIcon name="keep-alive" />
                                </span>
                                <div className="card-featured-body">
                                    <div className="card-featured-label">後台保活</div>
                                    <div className="card-featured-desc">切到後台時儘量保持網頁執行，主動訊息與輪詢不中斷</div>
                                </div>
                                <Toggle checked={keepAlive} onChange={handleKeepAliveChange} className="settings-toggle-control" />
                            </div>
                        </div>
                        {isAdmin ? (
                            <div className="settings-moderation-section">
                                <h3 className="settings-menu-section-title">Moderation</h3>
                                <div className="app-card card-featured settings-toggle-card" role="button" tabIndex={0} style={{ cursor: "pointer" }} onClick={() => setCurrentPage("moderation")}>
                                    <span className="card-icon card-icon-glass">
                                        <GlassIcon name="moderation" />
                                    </span>
                                    <div className="card-featured-body">
                                        <div className="card-featured-label">管理中心</div>
                                        <div className="card-featured-desc">舉報佇列、應用稽核與使用者封禁</div>
                                    </div>
                                    <ChevronRight size={18} className="settings-account-chevron" />
                                </div>
                            </div>
                        ) : null}
                        <div className="settings-tools-section">
                            <div className="settings-tools-header">
                                <div className="settings-tools-title-wrap">
                                    <h3 className="settings-menu-section-title">Tools</h3>
                                    <button
                                        type="button"
                                        className="settings-tools-info-btn"
                                        onClick={() => setFloatingDockSheetOpen(true)}
                                        aria-label="懸浮球偏好設定"
                                        title="懸浮球偏好設定"
                                    >
                                        <span className="settings-tools-info-circle">
                                            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                                <path d="M15.32 18.27L15.10 19.19Q14.09 19.58 13.49 19.79Q12.89 20 12.10 20Q10.88 20 10.21 19.41Q9.53 18.81 9.53 17.90Q9.53 17.54 9.58 17.17Q9.63 16.80 9.74 16.33L10.58 13.37Q10.69 12.94 10.77 12.56Q10.84 12.18 10.84 11.86Q10.84 11.29 10.61 11.07Q10.37 10.85 9.71 10.85Q9.39 10.85 9.05 10.95Q8.71 11.05 8.46 11.14L8.69 10.23Q9.51 9.89 10.26 9.65Q11.01 9.41 11.69 9.41Q12.89 9.41 13.55 10Q14.20 10.58 14.20 11.52Q14.20 11.71 14.16 12.20Q14.11 12.69 13.99 13.09L13.16 16.05Q13.06 16.40 12.98 16.86Q12.89 17.32 12.89 17.55Q12.89 18.14 13.16 18.35Q13.42 18.57 14.07 18.57Q14.38 18.57 14.76 18.46Q15.15 18.35 15.32 18.27M15.54 5.87Q15.54 6.64 14.95 7.18Q14.37 7.73 13.54 7.73Q12.72 7.73 12.13 7.18Q11.54 6.64 11.54 5.87Q11.54 5.10 12.13 4.55Q12.72 4 13.54 4Q14.37 4 14.95 4.55Q15.54 5.10 15.54 5.87" />
                                            </svg>
                                        </span>
                                    </button>
                                </div>
                            </div>
                            <div className="menu-group settings-tools-menu">
                                <div className="menu-item settings-tools-menu-item">
                                    <span className="card-icon card-icon-glass">
                                        <GlassIcon name="prompt-viewer" />
                                    </span>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label appearance-menu-item-label">提示詞檢視器</span>
                                        <span className="menu-desc settings-tools-menu-desc">開啟後顯示懸浮按鈕，可檢視目前提示詞</span>
                                    </span>
                                    <span className="menu-right settings-tools-menu-toggle">
                                        <Toggle checked={promptViewerEnabled} onChange={handlePromptViewerChange} className="settings-toggle-control" />
                                    </span>
                                </div>
                                <div className="menu-item settings-tools-menu-item">
                                    <span className="card-icon card-icon-glass">
                                        <GlassIcon name="quick-action" />
                                    </span>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label appearance-menu-item-label">快捷操作</span>
                                        <span className="menu-desc settings-tools-menu-desc">快速切換 API 與世界書</span>
                                    </span>
                                    <span className="menu-right settings-tools-menu-toggle">
                                        <Toggle checked={quickActionEnabled} onChange={handleQuickActionChange} className="settings-toggle-control" />
                                    </span>
                                </div>
                            </div>
                        </div>
                        <CardGrid
                            label="User"
                            labelClassName="settings-menu-section-title"
                            items={SETTINGS_MENU.filter(item => ["identity", "about"].includes(item.id)).map(makeCardItem)}
                        />
                        {floatingDockSheetOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setFloatingDockSheetOpen(false)}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <span style={{ width: 44 }} />
                                        <h3 className="modal-title">懸浮球設定</h3>
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={() => setFloatingDockSheetOpen(false)} aria-label="關閉"><X size={18} /></button>
                                    </div>
                                    <div className="modal-body modal-body-tight" data-ui="modal-body">
                                        <div className="menu-group">
                                            <div className="menu-item settings-tools-menu-item">
                                                <span className="card-icon card-icon-glass">
                                                    <SlidersHorizontal size={20} strokeWidth={1.8} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label">貼邊半透明收攏模式</span>
                                                </span>
                                                <span className="menu-right settings-tools-menu-toggle">
                                                    <Toggle checked={floatingDockEnabled} onChange={handleFloatingDockChange} className="settings-toggle-control" />
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                        {accountSheetOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setAccountSheetOpen(false)}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={() => setAccountSheetOpen(false)}><X size={18} /></button>
                                        <h3 className="modal-title">帳號</h3>
                                        <span style={{ width: 44 }} />
                                    </div>
                                    <div className="modal-body modal-body-tight" data-ui="modal-body">
                                        <div className="menu-group">
                                            <div className="menu-item settings-tools-menu-item">
                                                <span className="card-icon" style={accountIconStyle}>
                                                    <UserCircle size={22} strokeWidth={1.75} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label">目前帳號</span>
                                                    <span className="menu-desc settings-tools-menu-desc">@{account.username}</span>
                                                </span>
                                                <span className="menu-right">
                                                    <button className="ui-btn ui-btn-outline py-1 px-3 ts-12" style={{ whiteSpace: "nowrap" }} onClick={handleCopyUsername}>複製</button>
                                                </span>
                                            </div>
                                            <button type="button" className="menu-item settings-tools-menu-item w-full text-left" onClick={() => { setAccountSheetOpen(false); setPwdModalOpen(true); }}>
                                                <span className="card-icon" style={passwordIconStyle}>
                                                    <KeyRound size={22} strokeWidth={1.75} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label">修改密碼</span>
                                                    <span className="menu-desc settings-tools-menu-desc">需驗證目前密碼</span>
                                                </span>
                                                <span className="menu-right"><ChevronRight size={17} className="settings-account-chevron" /></span>
                                            </button>
                                            <button type="button" className="menu-item settings-tools-menu-item w-full text-left" onClick={() => { setAccountSheetOpen(false); setConfirmLogout(true); }}>
                                                <span className="card-icon" style={logoutIconStyle}>
                                                    <LogOut size={22} strokeWidth={1.75} />
                                                </span>
                                                <span className="settings-tools-menu-copy">
                                                    <span className="menu-label appearance-menu-item-label" style={{ color: "var(--c-danger)" }}>退出登入</span>
                                                    <span className="menu-desc settings-tools-menu-desc">退出後需重新輸入使用者名稱和密碼</span>
                                                </span>
                                                <span className="menu-right"><ChevronRight size={17} className="settings-account-chevron" /></span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {pwdModalOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={closePwdModal}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button className="modal-header-btn modal-header-btn-muted" onClick={closePwdModal} disabled={pwdBusy}><X size={18} /></button>
                                        <h3 className="modal-title">修改密碼</h3>
                                        <button className="modal-header-btn modal-header-btn-action" onClick={() => void handleChangePassword()} disabled={pwdBusy}>
                                            {pwdBusy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
                                        </button>
                                    </div>
                                    <div className="modal-body" data-ui="modal-body">
                                        <div className="flex flex-col gap-3 px-1">
                                            <input type="password" className="ui-input" placeholder="目前密碼" autoComplete="current-password"
                                                value={oldPwd} onChange={event => setOldPwd(event.target.value)} />
                                            <input type="password" className="ui-input" placeholder="新密碼（至少 6 位）" autoComplete="new-password"
                                                value={newPwd} onChange={event => setNewPwd(event.target.value)} />
                                            <input type="password" className="ui-input" placeholder="確認新密碼" autoComplete="new-password"
                                                value={confirmPwd} onChange={event => setConfirmPwd(event.target.value)} />
                                            {pwdError ? <p className="ts-12" style={{ color: "var(--c-danger)" }}>{pwdError}</p> : null}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {confirmLogout && (
                            <ConfirmDialog
                                title="退出登入"
                                message={`目前帳號 @${account.username}。退出後需要重新輸入使用者名稱和密碼才能登入，密碼無法找回，請確認已牢記。`}
                                icon={LogOut}
                                variant="danger"
                                confirmLabel="退出登入"
                                onConfirm={() => { setConfirmLogout(false); void logout(); }}
                                onCancel={() => setConfirmLogout(false)}
                            />
                        )}
                    </div>
                )}

                {currentPage !== "main" && (
                    // shrink-0：page-body 是 flex 容器，包裹層預設可壓縮——內容超一屏時會被壓到
                    // 恰好一屏高、卡片從中溢位，底部 padding 落不到內容末尾，最後一張卡貼死滾動邊界
                    //（iOS 底部工具欄/安全區一蓋就"沒放下又滾不動"）。尾部留白 = 原 pb-8 + 安全區。
                    <div className="block min-h-full shrink-0 p-4 box-border" style={{ paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))" }}>
                        {renderSubPage()}
                    </div>
                )}
            </PageShell>
        </SettingsContext.Provider>
    );
}
