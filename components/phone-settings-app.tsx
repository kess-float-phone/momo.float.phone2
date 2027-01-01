"use client";

import { LengthSettings } from "@/components/settings/length-settings";
import { loadLengthLimits } from "@/lib/length-limits";
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, createContext, type CSSProperties, type ReactNode } from "react";
import { Activity, BatteryMedium, Bell, Check, ChevronRight, CircleArrowUp, CloudUpload, Database, FileText, Fingerprint, Gauge, Globe, HardDrive, LetterText, Image, Info, KeyRound, Laptop, Layers, Link2, Loader2, LogOut, MapPin, MessageSquare, Mic, PanelRightClose, UserCircle, Users, Wrench, X, Zap } from "lucide-react";
import { ConfirmDialog } from "./ui/modal";
import { useAccount } from "@/lib/account-context";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";
import { changeAccountPassword } from "@/lib/account-client";
import { ApiSettings } from "./settings/api-settings";
import { VoiceSettings } from "./settings/voice-settings";
import { ImageGenerationSettings } from "./settings/image-generation-settings";
import { AutoApiPage } from "./settings/auto-api-page";
import { CharacterViewPage } from "./settings/character-view-page";
import { VIEW_APPS, hasCustomOrder, hiddenIdsIn } from "@/lib/character-view";
import { isAutoApiPaused } from "@/lib/auto-api";
import { PresetManager } from "./settings/preset-manager";
import { WorldBookManager } from "./settings/worldbook-manager";
import { RegexManager } from "./settings/regex-manager";
import { DataManagement } from "./settings/data-management";
import { UserIdentitySettings } from "./settings/user-identity";
import { AboutDeclaration } from "./settings/about-declaration";
import { UpdatePage } from "./settings/update-page";
import { checkForUpdate, currentVersion, updatePlace } from "@/lib/float-update";
import { BindingManager } from "./settings/binding-manager";
import { WeixinSettings } from "./settings/weixin-settings";
import { LineSettings } from "./settings/line-settings";
import { CloudServicesPage } from "./settings/cloud-services-setup";
import { ToolboxSettings } from "./settings/toolbox-settings";
import { NotificationSettings } from "./settings/notification-settings";
import { ModerationCenter } from "./settings/moderation-center";
import { AgentComputerSettings } from "./settings/agent-computer-settings";
import { fetchIsAdmin } from "@/lib/moderation-client";
import { PageShell } from "./ui/page-shell";
import { useHomeGlass } from "./ui/use-home-glass";
import { RealWorldApp } from "@/components/real-world/real-world-app";
import { OfflinePushSettingsPage } from "@/components/chat/user-profile-panel";
import { GlassIcon } from "./ui/glass-icon";
import { savePowerSave, usePowerSave } from "@/lib/power-save";
import { FloatBallAppearance } from "./settings/float-ball-appearance";
import { Toggle } from "./ui/form";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadRegexes, loadVoiceConfigs, loadWorldBooks, resolveUserIdentity } from "@/lib/settings-storage";
import { loadCloudBackupState } from "@/lib/cloud-backup/engine";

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
    | "autoApi"
    | "presets"
    | "worldbook"
    | "regex"
    | "data"
    | "binding"
    | "notification"
    | "realworld"
    | "length"
    | "characterView"
    | "push"
    | "identity"
    | "cloud"
    | "weixin"
    | "line"
    | "toolbox"
    | "agentComputer"
    | "moderation"
    | "update"
    | "about";

const SETTINGS_MENU = [
    { id: "api", icon: HardDrive, label: "API 設定", desc: "聊天、整理記憶、向量記憶" },
    { id: "voice", icon: Mic, label: "語音 API", desc: "語音合成" },
    { id: "imageGeneration", icon: Image, label: "影像生成 API", desc: "模型、參考圖與提示詞" },
    { id: "presets", icon: Fingerprint, label: "預設", desc: "提示詞組合" },
    { id: "worldbook", icon: Globe, label: "世界書", desc: "世界觀設定" },
    { id: "regex", icon: Database, label: "正則規則", desc: "自動替換文字" },
    { id: "length", icon: LetterText, label: "生成字數", desc: "線下、夢境、日記等一次寫多長" },
    { id: "characterView", icon: Users, label: "角色顯示", desc: "先後順序、每個 App 看得到誰" },
    { id: "data", icon: Layers, label: "資料管理", desc: "備份、匯入與清理空間" },
    { id: "autoApi", icon: Gauge, label: "主動功能", desc: "他會自己做的事，會自動用到 API" },
    { id: "binding", icon: Link2, label: "API 套用規則", desc: "哪個角色、哪個 App 用哪組 API 與預設" },
    { id: "notification", icon: Bell, label: "通知", desc: "提示音、離線推送、背景保活" },
    { id: "cloud", icon: CloudUpload, label: "雲服務部署", desc: "備份 / 微信 / 推送一站設定" },
    { id: "weixin", icon: MessageSquare, label: "微信接入", desc: "iLink Bot" },
    { id: "line", icon: MessageSquare, label: "LINE 接入", desc: "LINE Bot" },
    { id: "toolbox", icon: Wrench, label: "聊天工具箱", desc: "外部工具呼叫" },
    { id: "agentComputer", icon: Laptop, label: "角色電腦", desc: "雲端小電腦（自己架設）" },
    { id: "identity", icon: UserCircle, label: "使用者身份", desc: "個人資訊" },
    { id: "about", icon: Info, label: "關於與宣告", desc: "版本與協議" },
] as const;

const REAL_WORLD_ITEM = { id: "realworld", icon: MapPin, label: "現實世界", desc: "時間、所在地、天氣、節假日、作息" };

type SettingsStatus = Partial<Record<"api" | "voice" | "identity" | "presets" | "worldbook" | "regex" | "notification" | "cloud" | "length" | "autoApi" | "characterView", string>>;

/** 首頁各列右側的目前狀態；只讀本機，讀不到就不顯示。 */
function readSettingsStatus(): SettingsStatus {
    const read = (fn: () => string | undefined) => { try { return fn() || undefined; } catch { return undefined; } };
    const binding = loadBindingConfig().globalDefaults;
    const total = (count: number, unit: string) => (count > 0 ? `${count} ${unit}` : undefined);
    return {
        api: read(() => loadApiConfigs().find(config => config.id === binding.apiConfigId)?.name ?? "還沒選"),
        voice: read(() => loadVoiceConfigs().find(config => config.id === binding.voiceConfigId)?.name),
        identity: read(() => resolveUserIdentity()?.name),
        presets: read(() => total(loadPresets().length, "組")),
        worldbook: read(() => total(loadWorldBooks().length, "本")),
        autoApi: read(() => isAutoApiPaused() ? "暫停中" : undefined),
        regex: read(() => total(loadRegexes().length, "條")),
        length: read(() => { const own = Object.keys(loadLengthLimits()).length; return own ? `${own} 個自訂` : undefined; }),
        characterView: read(() => { const apps = VIEW_APPS.filter(app => hiddenIdsIn(app.id).length).length; return apps ? `${apps} 個 App 有隱藏` : hasCustomOrder() ? "自訂順序" : undefined; }),
        notification: read(() => typeof Notification === "undefined" ? undefined : Notification.permission === "granted" ? "已允許" : Notification.permission === "denied" ? "被擋住" : "還沒開"),
        cloud: read(() => {
            const at = Date.parse(loadCloudBackupState().lastCreatedAt ?? "");
            if (!Number.isFinite(at)) return undefined;
            // 照日曆算哪一天，不是滿幾個 24 小時；時間在之後的（手機時間調過）寫日期
            const then = new Date(at), today = new Date();
            const dayOf = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
            const days = Math.round((dayOf(today) - dayOf(then)) / 86_400_000);
            if (days < 0) return `${then.getFullYear()}/${then.getMonth() + 1}/${then.getDate()} 備份`;
            return days === 0 ? "今天備份過" : `${days} 天前備份`;
        }),
    };
}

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
    /** 一路走過的頁，返回時照這個退；每頁記住離開時捲到哪 */
    const trailRef = useRef<Array<{ page: SubPage; top: number }>>([]);
    const restoreTop = useRef(0);
    /** 主動功能點開的那一項：去離線推送再回來還開著 */
    const autoApiOpen = useRef<string | null>(null);
    const [subpageTitle, setSubpageTitle] = useState<string | null>(null);
    const [subpageRightActions, setSubpageRightActions] = useState<Record<string, ReactNode>>({});
    const [overrideBack, setOverrideBack] = useState<(() => void) | null>(null);
    const [promptViewerEnabled, setPromptViewerEnabled] = useState(false);
    const [quickActionEnabled, setQuickActionEnabled] = useState(false);
    const [floatingDockEnabled, setFloatingDockEnabled] = useState(false);
    // 從內頁回來時首頁從左邊滑回；第一次打開不播
    const leftHome = useRef(false);
    if (currentPage !== "main") leftHome.current = true;
    // 背景與玻璃；現實世界自己會掛（桌面也能直接打開），打開它時這裡先放手
    useHomeGlass(currentPage !== "realworld");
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
        : currentPage === "moderation"
            ? "管理中心"
            : currentPage === "update" ? "更新 Float"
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

    const currentPageRef = useRef(currentPage);
    currentPageRef.current = currentPage;

    /** 往下一頁走：記住現在這頁和捲動位置 */
    const openPage = useCallback((page: SubPage) => {
        const from = currentPageRef.current;
        if (page === from) return;
        trailRef.current.push({ page: from, top: pageBodyRef.current?.scrollTop ?? 0 });
        restoreTop.current = 0;
        if (page === "autoApi") autoApiOpen.current = null;
        setSubpageTitle(null);
        setOverrideBack(null);
        setCurrentPage(page);
    }, []);

    /** 回上一頁；直接從外面打開內頁的，退回設定首頁 */
    const goBack = useCallback(() => {
        const previous = trailRef.current.pop() ?? { page: "main" as SubPage, top: 0 };
        restoreTop.current = previous.top;
        setSubpageTitle(null);
        setOverrideBack(null);
        setCurrentPage(previous.page);
    }, []);

    const handleBack = () => {
        if (overrideBack) {
            overrideBack();
        } else if (currentPage !== "main") {
            goBack();
        } else {
            onClose();
        }
    };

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

    const powerSave = usePowerSave();
    const handlePowerSaveChange = (next: boolean) => {
        if (!savePowerSave(next)) { onNotice("這台裝置存不了這個設定"); return; }
        onNotice(next ? "已開啟省電模式" : "已關閉省電模式");
    };

    /** 一列入口：圖示、名稱、說明、目前狀態（讀本機資料，不連網） */
    const linkRow = (id: typeof SETTINGS_MENU[number]["id"] | "realworld", status?: string) => {
        const item = id === "realworld" ? REAL_WORLD_ITEM : SETTINGS_MENU.find(entry => entry.id === id)!;
        const Icon = item.icon;
        return (
            <button key={id} type="button" className="menu-item settings-row settings-row-link" onClick={() => openPage(id as SubPage)}>
                <span className="settings-row-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.75} /></span>
                <span className="settings-tools-menu-copy">
                    <span className="menu-label">{item.label}</span>
                    <span className="menu-desc settings-tools-menu-desc">{item.desc}</span>
                </span>
                {status ? <span className="settings-row-status">{status}</span> : null}
                <ChevronRight size={16} className="settings-account-chevron" aria-hidden="true" />
            </button>
        );
    };
    const toggleRow = (Icon: typeof Bell, label: string, desc: string, checked: boolean, onChange: (next: boolean) => void) => (
        <div className="menu-item settings-row">
            <span className="settings-row-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.75} /></span>
            <span className="settings-tools-menu-copy">
                <span className="menu-label">{label}</span>
                <span className="menu-desc settings-tools-menu-desc">{desc}</span>
            </span>
            <span className="menu-right settings-tools-menu-toggle">
                <Toggle checked={checked} onChange={onChange} className="settings-toggle-control" />
            </span>
        </div>
    );
    // 回到首頁時重讀一次：剛在內頁改過的馬上看得到
    const status = useMemo(() => (currentPage === "main" ? readSettingsStatus() : {}), [currentPage]);

    // 更新 Float：有新版移到最上面；打開首頁時才查，一天最多一次
    const [updateChecked, setUpdateChecked] = useState(0);
    const updateAt = useMemo(() => (currentPage === "main" ? updatePlace() : "hidden"), [currentPage, updateChecked]);
    useEffect(() => {
        if (currentPage !== "main") return;
        let gone = false;
        void checkForUpdate().then(() => { if (!gone) setUpdateChecked(count => count + 1); });
        return () => { gone = true; };
    }, [currentPage]);
    const updateRow = (fresh: boolean) => (
        <button type="button" className="menu-item settings-row settings-row-link" onClick={() => openPage("update")}>
            <span className="settings-row-icon" aria-hidden="true"><CircleArrowUp size={19} strokeWidth={1.75} /></span>
            <span className="settings-tools-menu-copy">
                <span className="menu-label">{fresh ? "有新版可以更新" : "更新 Float"}</span>
                <span className="menu-desc settings-tools-menu-desc">{fresh ? "看看多了什麼" : `目前是 ${currentVersion()} 版`}</span>
            </span>
            <ChevronRight size={16} className="settings-account-chevron" aria-hidden="true" />
        </button>
    );

    const renderSubPage = () => {
        switch (currentPage) {
            case "api":
                return <ApiSettings />;
            case "voice":
                return <VoiceSettings />;
            case "imageGeneration":
                return <ImageGenerationSettings />;
            case "autoApi":
                return <AutoApiPage opened={autoApiOpen.current} onOpened={id => { autoApiOpen.current = id; }} onOpenPush={() => openPage("push")} onOpenVoice={() => openPage(loadVoiceConfigs().length ? "binding" : "voice")} />;
            case "presets":
                return <PresetManager isActive />;
            case "worldbook":
                return <WorldBookManager isActive />;
            case "regex":
                return <RegexManager isActive />;
            case "characterView":
                return <CharacterViewPage />;
            case "length":
                return <LengthSettings />;
            case "data":
                return <DataManagement onNotice={onNotice} />;
            case "binding":
                return <BindingManager />;
            case "notification":
                return <NotificationSettings onNotice={onNotice} onOpenPage={openPage} />;
            case "cloud":
                return <CloudServicesPage onOpenPage={page => {
                    openPage(page);
                    // 資料管理很長：直接捲到雲端備份那段
                    if (page === "data") window.requestAnimationFrame(() => {
                        // 停在平常第一段的位置，標題才不會被頂列蓋住
                        const target = document.getElementById("data-cloud-backup"), first = target?.parentElement?.querySelector(".data-section");
                        if (target && first) pageBodyRef.current?.scrollBy({ top: target.getBoundingClientRect().top - first.getBoundingClientRect().top, behavior: "auto" });
                    });
                }} />;
            case "weixin":
                return <WeixinSettings onOpenCloudServices={() => openPage("cloud")} />;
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
            case "update":
                return <UpdatePage onOpenBackup={() => openPage("data")} />;
            case "about":
                return <AboutDeclaration />;
            default:
                return null;
        }
    };

    useLayoutEffect(() => {
        pageBodyRef.current?.scrollTo({ top: restoreTop.current, left: 0, behavior: "auto" });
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
        setPromptViewerEnabled(settings.promptViewerEnabled === true);
        setQuickActionEnabled(settings.quickActionEnabled === true);
        setFloatingDockEnabled(settings.floatingDockEnabled === true);
    }, []);

    // Listen for mascot navigation mode (e.g. jump to worldbook/regex tab)
    useEffect(() => {
        const onMode = (e: Event) => {
            const { mode } = (e as CustomEvent).detail ?? {};
            if (mode && SETTINGS_MENU.some(m => m.id === mode)) {
                // 設定已經開著、直接換頁：把「下次開到這頁」的記號清掉，不然下次打開設定會跳過首頁
                sessionStorage.removeItem("mascot-settings-mode");
                openPage(mode as SubPage);
            }
        };
        window.addEventListener("mascot-navigate-mode", onMode);
        return () => window.removeEventListener("mascot-navigate-mode", onMode);
    }, [openPage]);

    // Listen for internal settings tab navigation (e.g. mascot "修改繫結" button)
    useEffect(() => {
        const onNav = (e: Event) => {
            const { page } = (e as CustomEvent).detail ?? {};
            if (page) openPage(page as SubPage);
        };
        window.addEventListener("settings-navigate", onNav);
        return () => window.removeEventListener("settings-navigate", onNav);
    }, [openPage]);

    // 現實世界（含時間感知）在設定裡打開，返回回設定首頁；桌面 App 開的是同一頁
    if (currentPage === "push") {
        // 整頁顯示：放在設定內層的捲動區裡會被裁掉，點了像沒反應
        return <OfflinePushSettingsPage paper onBack={goBack} />;
    }
    if (currentPage === "realworld") {
        return <RealWorldApp onClose={goBack} />;
    }

    return (
        <SettingsContext.Provider value={{ setSubpageTitle, setOverrideBack, setSubpageRightAction }}>
            <PageShell className="settings-shell" title={title} onBack={handleBack} rightAction={currentPage !== "main" ? subpageRightActions[currentPage] : undefined} bodyRef={pageBodyRef}>
                {currentPage === "main" && (
                    <div className="page-menu settings-main-menu" data-back={leftHome.current ? "" : undefined}>
                        {/* 不用 section：下面幾段的顏色是照第幾個 section 排的 */}
                        {updateAt === "top" && <div className="settings-section float-update-top"><div className="menu-group settings-paper">{updateRow(true)}</div></div>}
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
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">模型與 API</h3>
                            <div className="menu-group settings-paper">
                                {linkRow("api", status.api)}
                                {linkRow("voice", status.voice)}
                                {linkRow("imageGeneration")}
                                {linkRow("binding")}
                            </div>
                        </section>
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">生成與主動</h3>
                            <div className="menu-group settings-paper">
                                {linkRow("presets", status.presets)}
                                {linkRow("worldbook", status.worldbook)}
                                {linkRow("regex", status.regex)}
                                {linkRow("length", status.length)}
                                {linkRow("autoApi", status.autoApi)}
                            </div>
                        </section>
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">角色與我</h3>
                            <div className="menu-group settings-paper">
                                {linkRow("identity", status.identity)}
                                {linkRow("realworld")}
                                {linkRow("toolbox")}
                                {linkRow("characterView", status.characterView)}
                                {linkRow("agentComputer")}
                            </div>
                        </section>
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">這台裝置</h3>
                            <div className="menu-group settings-paper">
                                {toggleRow(BatteryMedium, "省電模式", "停掉動畫和毛玻璃，保活與通知照常", powerSave, handlePowerSaveChange)}
                            </div>
                        </section>
                        {/* 微信、LINE 接入只放在「通知 › 轉到其他聊天軟體」 */}
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">通知與懸浮球</h3>
                            <div className="menu-group settings-paper">
                                {linkRow("notification", status.notification)}
                                {toggleRow(Zap, "快捷操作", "快速切換 API 與世界書", quickActionEnabled, handleQuickActionChange)}
                                {toggleRow(PanelRightClose, "貼邊半透明收攏模式", "懸浮球靠邊停靠，要用再滑出", floatingDockEnabled, handleFloatingDockChange)}
                                <FloatBallAppearance onNotice={onNotice} />
                            </div>
                        </section>
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">資料與備份</h3>
                            <div className="menu-group settings-paper">
                                {linkRow("data")}
                                {linkRow("cloud", status.cloud)}
                            </div>
                        </section>
                        <section className="settings-section">
                            <h3 className="settings-menu-section-title">進階與關於</h3>
                            <div className="menu-group settings-paper">
                                {toggleRow(FileText, "提示詞檢視器", "顯示懸浮按鈕，檢視目前提示詞", promptViewerEnabled, handlePromptViewerChange)}
                                {isAdmin ? (
                                    <button type="button" className="menu-item settings-row settings-row-link" onClick={() => openPage("moderation")}>
                                        <span className="settings-row-icon" aria-hidden="true"><Activity size={19} strokeWidth={1.75} /></span>
                                        <span className="settings-tools-menu-copy">
                                            <span className="menu-label">管理中心</span>
                                            <span className="menu-desc settings-tools-menu-desc">檢舉、App 審核與使用者停權</span>
                                        </span>
                                        <ChevronRight size={16} className="settings-account-chevron" aria-hidden="true" />
                                    </button>
                                ) : null}
                                {updateAt === "about" && updateRow(false)}
                                {linkRow("about")}
                            </div>
                        </section>
                        {accountSheetOpen && (
                            <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={() => setAccountSheetOpen(false)}>
                                <div className="modal-sheet" data-ui="modal-sheet" onClick={event => event.stopPropagation()}>
                                    <div className="modal-header" data-ui="modal-header">
                                        <button aria-label="關閉" className="modal-header-btn modal-header-btn-muted" onClick={() => setAccountSheetOpen(false)}><X size={18} /></button>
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
                                                    <button className="ui-btn ui-btn-small ui-btn-outline" style={{ whiteSpace: "nowrap" }} onClick={handleCopyUsername}>複製</button>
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
                                        <button aria-label="關閉" className="modal-header-btn modal-header-btn-muted" onClick={closePwdModal} disabled={pwdBusy}><X size={18} /></button>
                                        <h3 className="modal-title">修改密碼</h3>
                                        <button aria-label="完成" className="modal-header-btn modal-header-btn-action" onClick={() => void handleChangePassword()} disabled={pwdBusy}>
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
                    <div key={currentPage} className="settings-inner block min-h-full shrink-0 p-4 box-border" style={{ paddingBottom: "calc(32px + var(--home-bar,0px))" }}>
                        {renderSubPage()}
                    </div>
                )}
            </PageShell>
        </SettingsContext.Provider>
    );
}
