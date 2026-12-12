"use client";

import { useState, useEffect, useRef, useContext } from "react";
import type { ChangeEvent } from "react";
import { Plus, Trash2, Search, Wrench, AlertCircle, MoreHorizontal, Upload, Download, ChevronDown, ChevronRight } from "lucide-react";
import type {
    CompositeToolConfig,
    CompositeToolPackageConfig,
    CompositeToolStep,
    RestToolConfig,
    RestToolPackageConfig,
    McpServerConfig,
    InternalCapabilityConfig,
} from "@/lib/settings-types";
import {
    loadCompositeTools, saveCompositeTools, createCompositeTool,
    loadCompositeToolPackages, saveCompositeToolPackages, createCompositeToolPackage,
    loadRestTools, saveRestTools, createRestTool,
    loadRestToolPackages, saveRestToolPackages, createRestToolPackage,
    loadMcpServers, saveMcpServers, createMcpServer,
} from "@/lib/tool-storage";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps, saveInstalledCustomAppsAsync } from "@/lib/custom-app-storage";
import { loadCustomAppChatTools, type RegisteredCustomAppExtension } from "@/lib/custom-app-sdk-registry";
import type { CustomAppToolDefinition } from "@/lib/custom-app-types";
import { downloadFile } from "@/lib/download-utils";
import {
    CALENDAR_MANAGEMENT_CAPABILITY_ID,
    AGENT_COMPUTER_CAPABILITY_ID,
    LOCAL_DATA_LIBRARY_CAPABILITY_ID,
    loadInternalCapabilities,
    saveInternalCapabilities,
    MUSIC_CONTROL_CAPABILITY_ID,
    NOTE_WALL_CAPABILITY_ID,
    TOOLBOX_MANAGEMENT_CAPABILITY_ID,
} from "@/lib/internal-capability-storage";
import { discoverMcpTools, startMcpOAuth } from "@/lib/tool-executor";
import { loginInstagram, parseManualIgCookie, sendIgChallengeEmailCode, submitIgChallengeCode, type IgChallengeState } from "@/lib/ig-login";
import { getMaxToolRounds, loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { SettingsContext } from "@/components/phone-settings-app";
import { Toggle, Input, Textarea, Select } from "@/components/ui/form";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";

type ToolExportEntry = {
    key: string;
    label: string;
    description: string;
    kind: string;
};

type ToolboxExportFile = {
    format: "ai-phone-toolbox";
    version: 1;
    exportedAt: string;
    restPackages?: RestToolPackageConfig[];
    restTools?: RestToolConfig[];
    compositePackages?: CompositeToolPackageConfig[];
    compositeTools?: CompositeToolConfig[];
    mcpServers?: McpServerConfig[];
};

type CustomAppToolEntry = RegisteredCustomAppExtension<CustomAppToolDefinition>;

function createImportedToolId(prefix: string): string {
    return `${prefix}_import_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cloneJson<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function uniqueImportedName(baseName: string, existingNames: Set<string>): string {
    const base = baseName.trim() || "匯入工具";
    if (!existingNames.has(base)) {
        existingNames.add(base);
        return base;
    }

    const first = `${base}（匯入）`;
    if (!existingNames.has(first)) {
        existingNames.add(first);
        return first;
    }

    let index = 2;
    while (existingNames.has(`${base}（匯入 ${index}）`)) {
        index += 1;
    }
    const next = `${base}（匯入 ${index}）`;
    existingNames.add(next);
    return next;
}

function customAppToolKey(tool: Pick<CustomAppToolEntry, "appId" | "id">): string {
    return `${tool.appId}:${tool.id}`;
}

function customAppToolVisibilityLabel(tool: CustomAppToolEntry): string {
    return tool.visibility === "shared" ? "共享" : "僅應用內";
}

function isCustomAppToolEnabled(tool: CustomAppToolEntry): boolean {
    return tool.enabled !== false;
}

// 社群留言按讚：IG 登入表單。密碼只存在當下 state，送出後立即清空，
// 不儲存、不回顯；成功只把 session cookie 存入工具 fixedParams。
function IgLoginForm({ cookie, onCookie }: { cookie: string; onCookie: (cookie: string) => void }) {
    const [username, setUsername] = useState("caleb613_xyz");
    const [password, setPassword] = useState("");
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState("");
    const [checkpointUrl, setCheckpointUrl] = useState("");
    const [challenge, setChallenge] = useState<IgChallengeState | null>(null);
    const [challengeStage, setChallengeStage] = useState<"send_code" | "enter_code" | "">("");
    const [verifyCode, setVerifyCode] = useState("");
    const [manualCookie, setManualCookie] = useState("");
    const [proxyUrl, setProxyUrl] = useState(() => { try { return localStorage.getItem("float_social_proxy_urls") || localStorage.getItem("float_social_proxy_url") || ""; } catch { return ""; } });
    const loggedIn = /sessionid=/.test(cookie);
    const submit = async () => {
        if (busy) return;
        setBusy(true); setCheckpointUrl(""); setChallenge(null); setChallengeStage(""); setVerifyCode("");
        setStatus("登入中…（經代理走 CAA 登入，密碼只送一次）");
        const pwd = password; setPassword("");
        try {
            try { if (proxyUrl.trim()) { localStorage.setItem("float_social_proxy_urls", proxyUrl.trim()); localStorage.setItem("float_social_proxy_url", proxyUrl.trim().split(/[\n,;\s]+/)[0]); } else { localStorage.removeItem("float_social_proxy_urls"); localStorage.removeItem("float_social_proxy_url"); } } catch { /* ignore */ }
            const result = await loginInstagram(username, pwd, proxyUrl);
            if (result.ok) { onCookie(result.cookie); setStatus(`已登入 @${result.username}，海巡限動/留言/回脆都能用了。`); }
            else {
                setStatus(result.error);
                setCheckpointUrl(result.checkpointUrl || "");
                setChallenge(result.challenge || null);
                setChallengeStage(result.challengeStage || "");
            }
        } finally { setBusy(false); }
    };
    const sendCode = async () => {
        if (busy || !challenge) return;
        setBusy(true); setStatus("寄驗證碼中…（只寄一次，不要連按）");
        try {
            const result = await sendIgChallengeEmailCode(challenge);
            if (result.ok) { onCookie(result.cookie); setChallenge(null); setChallengeStage(""); setStatus(`已登入 @${result.username}，海巡限動/留言/回脆都能用了。`); }
            else { setStatus(result.error); setChallenge(result.challenge || null); setChallengeStage(result.challengeStage || ""); }
        } finally { setBusy(false); }
    };
    const submitCode = async () => {
        if (busy || !challenge || !verifyCode.trim()) return;
        setBusy(true); setStatus("驗證中…");
        const code = verifyCode; setVerifyCode("");
        try {
            const result = await submitIgChallengeCode(challenge, code);
            if (result.ok) { onCookie(result.cookie); setChallenge(null); setChallengeStage(""); setStatus(`已登入 @${result.username}，海巡限動/留言/回脆都能用了。`); }
            else { setStatus(result.error); setChallenge(result.challenge || null); setChallengeStage(result.challengeStage || ""); }
        } finally { setBusy(false); }
    };
    return (
        <div className="flex flex-col gap-2">
            <label className="menu-desc ml-1">IG 登入（caleb613_xyz，Threads 共用）</label>
            {loggedIn ? (
                <>
                    <span className="menu-desc ml-1">目前已登入（登入態已保存）。失效時重新登入即可。</span>
                    <button className="ui-link-btn self-start" onClick={() => { onCookie(""); setStatus("已清除登入態。"); }}>清除登入態（登出）</button>
                </>
            ) : (
                <>
                    <Input value={username} placeholder="IG 帳號" onChange={e => setUsername(e.target.value)} />
                    <Input type="password" value={password} placeholder="IG 密碼（不儲存）" onChange={e => setPassword(e.target.value)} />
                    <button className="ui-link-btn self-start" disabled={busy || !password} onClick={submit}>{busy ? "處理中…" : "登入 IG（經代理）"}</button>
                    <label className="menu-desc ml-1">備用代理網址（選填，一行一個：Supabase／Netlify／Deno／Cloudflare，登入會先探測哪個沒被擋；留空用內建代理）</label>
                    <Textarea value={proxyUrl} placeholder={"https://xxx.functions.supabase.co/social-proxy\nhttps://xxx.netlify.app/.netlify/functions/social-proxy"} onChange={e => setProxyUrl(e.target.value)} />
                    <label className="menu-desc ml-1">手動 Cookie（代理被 IG 429 擋時用）</label>
                    <Textarea value={manualCookie} placeholder="sessionid=...; csrftoken=..." onChange={e => setManualCookie(e.target.value)} />
                    <button className="ui-link-btn self-start" disabled={!manualCookie.trim()} onClick={() => { const r = parseManualIgCookie(manualCookie); if (r.ok) { onCookie(r.cookie); setManualCookie(""); setStatus("已儲存手動 Cookie，登入態已保存。"); } else setStatus(r.error); }}>儲存手動 Cookie</button>
                    <span className="menu-desc ml-1">sessionid 是 HttpOnly，Safari 書籤程式讀不到，不要再找書籤了。手動值請從電腦瀏覽器：登入 instagram.com（caleb613_xyz）→ 開發者工具 → Application／儲存空間 → Cookies → 複製 sessionid 與 csrftoken，貼到上面。Cookie 等同登入憑證，不要傳給別人。</span>
                </>
            )}
            {status && <span className="menu-desc ml-1">{status}</span>}
            {challenge && challengeStage === "send_code" && !loggedIn && (
                <button className="ui-link-btn self-start" disabled={busy} onClick={sendCode}>寄驗證碼到他的 Gmail</button>
            )}
            {challenge && challengeStage === "enter_code" && !loggedIn && (
                <>
                    <Input value={verifyCode} placeholder="輸入驗證碼（Gmail／驗證器，不儲存）" inputMode="numeric" autoComplete="one-time-code" onChange={e => setVerifyCode(e.target.value)} />
                    <button className="ui-link-btn self-start" disabled={busy || !verifyCode.trim()} onClick={submitCode}>送出驗證碼</button>
                </>
            )}
            {checkpointUrl && !loggedIn && (
                <>
                    <a className="ui-link-btn self-start" href={checkpointUrl} target="_blank" rel="noopener noreferrer">開啟 IG 安全驗證</a>
                    <span className="menu-desc ml-1">在 IG 頁面完成驗證後，回到這裡重新輸入密碼再按一次登入（帳號已保留，不會自動重試）。</span>
                </>
            )}
            <span className="menu-desc ml-1">密碼只用於這次登入、不會儲存；只保存登入態供角色海巡、申請追蹤（IG _yeh.qh；Threads _yeh.qh/pai_miao/ollieeee41/ollie_xiv，未追蹤自動申請）、按讚、回覆 IG 本帳限動、回 Threads 小帳與 Threads 私訊小帳。自動化操作有被 IG 限流或封號的風險。IG 只看本帳 _yeh.qh：貼文可查看/按讚、不能留言，想聊只能在小手機聊天裡討論，限時動態可以回覆；小帳 pai_miao 只在 Threads，可按讚/回覆/Threads 私訊，本帳貼文連結可傳到 Threads 小帳私訊，已寫入護欄。若 IG 要求驗證碼/checkpoint，會在這裡經同一個代理寄碼到他的 Gmail 完成驗證，不要去 Safari 驗證（手機 IP 驗證不會白名單代理 IP）。</span>
        </div>
    );
}

export function ToolboxSettings() {
    const { setSubpageRightAction } = useContext(SettingsContext);
    const importFileRef = useRef<HTMLInputElement | null>(null);
    const [restPackages, setRestPackages] = useState<RestToolPackageConfig[]>([]);
    const [restTools, setRestTools] = useState<RestToolConfig[]>([]);
    const [compositePackages, setCompositePackages] = useState<CompositeToolPackageConfig[]>([]);
    const [compositeTools, setCompositeTools] = useState<CompositeToolConfig[]>([]);
    const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
    const [internalCapabilities, setInternalCapabilities] = useState<InternalCapabilityConfig[]>([]);
    const [customAppTools, setCustomAppTools] = useState<CustomAppToolEntry[]>([]);
    const [editRestPackageId, setEditRestPackageId] = useState<string | null>(null);
    const [editRestId, setEditRestId] = useState<string | null>(null);
    const [editCompositePackageId, setEditCompositePackageId] = useState<string | null>(null);
    const [editCompositeId, setEditCompositeId] = useState<string | null>(null);
    const [editMcpId, setEditMcpId] = useState<string | null>(null);
    const [editInternalId, setEditInternalId] = useState<string | null>(null);
    const [editCustomAppToolKey, setEditCustomAppToolKey] = useState<string | null>(null);
    // Draft for new items (not yet persisted)
    const [draftRestPackage, setDraftRestPackage] = useState<RestToolPackageConfig | null>(null);
    const [draftRest, setDraftRest] = useState<RestToolConfig | null>(null);
    const [draftCompositePackage, setDraftCompositePackage] = useState<CompositeToolPackageConfig | null>(null);
    const [draftComposite, setDraftComposite] = useState<CompositeToolConfig | null>(null);
    const [draftMcp, setDraftMcp] = useState<McpServerConfig | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmDeleteType, setConfirmDeleteType] = useState<"rest" | "restPackage" | "composite" | "compositePackage" | "mcp">("rest");
    const [isDiscovering, setIsDiscovering] = useState(false);
    const [isAuthorizing, setIsAuthorizing] = useState(false);
    // MCP 操作結果統一走一次性彈窗，不在編輯頁裡留常駐文案
    const [mcpNotice, setMcpNotice] = useState<{ title: string; message: string; error?: boolean } | null>(null);
    const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
    const [showExportDialog, setShowExportDialog] = useState(false);
    const [exportSelection, setExportSelection] = useState<string[]>([]);
    const [toolboxImportMessage, setToolboxImportMessage] = useState<string | null>(null);
    const [toolboxImportError, setToolboxImportError] = useState<string | null>(null);
    const [expandedCompositePackageIds, setExpandedCompositePackageIds] = useState<Set<string>>(() => new Set());
    const [expandedCustomAppGroupIds, setExpandedCustomAppGroupIds] = useState<Set<string>>(() => new Set());
    const [maxToolRounds, setMaxToolRounds] = useState(() => getMaxToolRounds());

    const handleMaxToolRoundsChange = (value: number) => {
        const settings = loadChatAppSettings();
        saveChatAppSettings({ ...settings, maxToolRounds: value });
        setMaxToolRounds(value);
    };

    function refreshCustomAppTools() {
        setCustomAppTools(loadCustomAppChatTools());
    }

    useEffect(() => {
        setRestTools(loadRestTools());
        setRestPackages(loadRestToolPackages());
        setCompositeTools(loadCompositeTools());
        setCompositePackages(loadCompositeToolPackages());
        setMcpServers(loadMcpServers());
        setInternalCapabilities(loadInternalCapabilities());
        refreshCustomAppTools();
    }, []);

    useEffect(() => {
        const handler = () => refreshCustomAppTools();
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
        return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
    }, []);

    function persistRestPackages(packages: RestToolPackageConfig[]) { setRestPackages(packages); saveRestToolPackages(packages); }
    function persistRest(tools: RestToolConfig[]) { setRestTools(tools); saveRestTools(tools); }
    function persistCompositePackages(packages: CompositeToolPackageConfig[]) { setCompositePackages(packages); saveCompositeToolPackages(packages); }
    function persistComposite(tools: CompositeToolConfig[]) { setCompositeTools(tools); saveCompositeTools(tools); }

    function toggleCustomAppGroupExpanded(appId: string) {
        setExpandedCustomAppGroupIds(prev => {
            const next = new Set(prev);
            if (next.has(appId)) next.delete(appId);
            else next.add(appId);
            return next;
        });
    }

    function toggleCompositePackageExpanded(id: string) {
        setExpandedCompositePackageIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }
    function persistMcp(servers: McpServerConfig[]) { setMcpServers(servers); saveMcpServers(servers); }
    function persistInternal(items: InternalCapabilityConfig[]) { setInternalCapabilities(items); saveInternalCapabilities(items); }

    function updateRestPackage(id: string, updates: Partial<RestToolPackageConfig>) {
        persistRestPackages(restPackages.map(pkg => pkg.id === id ? { ...pkg, ...updates, updatedAt: Date.now() } : pkg));
    }
    function updateRestTool(id: string, updates: Partial<RestToolConfig>) {
        persistRest(restTools.map(t => t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t));
    }
    function updateCompositePackage(id: string, updates: Partial<CompositeToolPackageConfig>) {
        persistCompositePackages(compositePackages.map(pkg => pkg.id === id ? { ...pkg, ...updates, updatedAt: Date.now() } : pkg));
    }
    function updateCompositeTool(id: string, updates: Partial<CompositeToolConfig>) {
        persistComposite(compositeTools.map(t => t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t));
    }
    function updateMcpServer(id: string, updates: Partial<McpServerConfig>) {
        persistMcp(mcpServers.map(s => s.id === id ? { ...s, ...updates, updatedAt: Date.now() } : s));
    }
    function updateInternalCapability(id: string, updates: Partial<InternalCapabilityConfig>) {
        persistInternal(internalCapabilities.map(item => item.id === id ? { ...item, ...updates, updatedAt: Date.now() } : item));
    }
    async function updateCustomAppToolEnabled(tool: CustomAppToolEntry, enabled: boolean) {
        const now = new Date().toISOString();
        const nextApps = loadInstalledCustomApps().map(app => {
            if (app.id !== tool.appId) return app;
            const updateTools = (tools: CustomAppToolDefinition[] | undefined) => (
                tools?.map(item => item.id === tool.id ? { ...item, enabled: enabled ? undefined : false } : item)
            );
            return {
                ...app,
                updatedAt: now,
                manifest: {
                    ...app.manifest,
                    extensions: {
                        ...app.manifest.extensions,
                        tools: updateTools(app.manifest.extensions?.tools),
                    },
                },
            };
        });
        await saveInstalledCustomAppsAsync(nextApps);
        refreshCustomAppTools();
    }
    async function updateCustomAppToolGroupEnabled(group: CustomAppToolEntry[], enabled: boolean) {
        const toolIdsByApp = new Map<string, Set<string>>();
        for (const tool of group) {
            const ids = toolIdsByApp.get(tool.appId) ?? new Set<string>();
            ids.add(tool.id);
            toolIdsByApp.set(tool.appId, ids);
        }
        const now = new Date().toISOString();
        const nextApps = loadInstalledCustomApps().map(app => {
            const ids = toolIdsByApp.get(app.id);
            if (!ids) return app;
            const updateTools = (tools: CustomAppToolDefinition[] | undefined) => (
                tools?.map(item => ids.has(item.id) ? { ...item, enabled: enabled ? undefined : false } : item)
            );
            return {
                ...app,
                updatedAt: now,
                manifest: {
                    ...app.manifest,
                    extensions: {
                        ...app.manifest.extensions,
                        tools: updateTools(app.manifest.extensions?.tools),
                    },
                },
            };
        });
        await saveInstalledCustomAppsAsync(nextApps);
        refreshCustomAppTools();
    }

    function defaultInternalMode(id: string): InternalCapabilityConfig["mode"] {
        return id === NOTE_WALL_CAPABILITY_ID || id === MUSIC_CONTROL_CAPABILITY_ID || id === CALENDAR_MANAGEMENT_CAPABILITY_ID || id === LOCAL_DATA_LIBRARY_CAPABILITY_ID || id === TOOLBOX_MANAGEMENT_CAPABILITY_ID ? "auto" : "confirm";
    }

    function isAutoOnlyInternalCapability(id: string): boolean {
        return id === NOTE_WALL_CAPABILITY_ID || id === MUSIC_CONTROL_CAPABILITY_ID || id === CALENDAR_MANAGEMENT_CAPABILITY_ID || id === LOCAL_DATA_LIBRARY_CAPABILITY_ID || id === TOOLBOX_MANAGEMENT_CAPABILITY_ID;
    }

    function getAutoOnlyCapabilityDetail(id: string): string {
        if (id === MUSIC_CONTROL_CAPABILITY_ID) {
            return "網易雲音樂開啟後，角色可以通過工具讀取你的本地歌單、網易雲歌單、歌單歌曲和當前播放列表，並執行加入播放列表、檢視當前歌曲、切換歌曲等播放操作。";
        }
        if (id === NOTE_WALL_CAPABILITY_ID) {
            return "便籤牆開啟後，角色可以通過工具向公共便籤牆寫入便籤，用來留下留言、記錄想法或把聊天中的內容整理成可回看的便籤。";
        }
        if (id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
            return "日曆管理開啟後，角色可以通過工具檢視當前角色的日程，並新增、修改或取消日程安排；相關操作會走工具箱能力，不再依賴舊的日程指令。";
        }
        if (id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
            return "本地資料庫開啟後，角色可以通過工具瀏覽虛擬資料目錄，並讀取或搜尋本機小手機裡的角色卡、聊天、朋友圈、記憶、工具箱、設定和應用資料。";
        }
        if (id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
            return "工具箱管理開啟後，角色可以建立和維護它自己寫入的 REST 工具、REST 套件、組合工具和組合工具套件；系統會拒絕修改使用者手動建立或內建內容。";
        }
        return "這是內建工具能力，開啟后角色可以在聊天中按需獲取並呼叫對應工具。";
    }

    function addRestPackage() {
        setDraftRestPackage(createRestToolPackage("新工具套件"));
    }
    function confirmDraftRestPackage() {
        if (!draftRestPackage) return;
        persistRestPackages([draftRestPackage, ...restPackages]);
        setDraftRestPackage(null);
    }
    function cancelDraftRestPackage() {
        setDraftRestPackage(null);
    }

    function addRestTool(packageId?: string) {
        setDraftRest(createRestTool("新工具", packageId));
    }
    function confirmDraftRest() {
        if (!draftRest) return;
        persistRest([draftRest, ...restTools]);
        setDraftRest(null);
    }
    function cancelDraftRest() {
        setDraftRest(null);
    }

    function addCompositePackage() {
        setDraftCompositePackage(createCompositeToolPackage("新組合套件"));
    }
    function confirmDraftCompositePackage() {
        if (!draftCompositePackage) return;
        persistCompositePackages([draftCompositePackage, ...compositePackages]);
        setDraftCompositePackage(null);
    }
    function cancelDraftCompositePackage() {
        setDraftCompositePackage(null);
    }

    function addCompositeTool(packageId?: string) {
        setDraftComposite(createCompositeTool("新組合工具", packageId));
    }
    function confirmDraftComposite() {
        if (!draftComposite) return;
        persistComposite([draftComposite, ...compositeTools]);
        setDraftComposite(null);
    }
    function cancelDraftComposite() {
        setDraftComposite(null);
    }

    function addMcpServer() {
        setDraftMcp(createMcpServer("新MCP伺服器", ""));
    }
    function confirmDraftMcp() {
        if (!draftMcp) return;
        persistMcp([draftMcp, ...mcpServers]);
        setDraftMcp(null);
    }
    function cancelDraftMcp() {
        setDraftMcp(null);
    }

    function handleConfirmDelete() {
        if (!confirmDeleteId) return;
        if (confirmDeleteType === "rest") {
            persistRest(restTools.filter(t => t.id !== confirmDeleteId));
            if (editRestId === confirmDeleteId) setEditRestId(null);
        } else if (confirmDeleteType === "restPackage") {
            persistRestPackages(restPackages.filter(pkg => pkg.id !== confirmDeleteId));
            persistRest(restTools.filter(t => t.packageId !== confirmDeleteId));
            if (editRestPackageId === confirmDeleteId) setEditRestPackageId(null);
            if (editRestId && restTools.find(t => t.id === editRestId)?.packageId === confirmDeleteId) setEditRestId(null);
        } else if (confirmDeleteType === "composite") {
            persistComposite(compositeTools.filter(t => t.id !== confirmDeleteId));
            if (editCompositeId === confirmDeleteId) setEditCompositeId(null);
        } else if (confirmDeleteType === "compositePackage") {
            persistCompositePackages(compositePackages.filter(pkg => pkg.id !== confirmDeleteId));
            persistComposite(compositeTools.filter(t => t.packageId !== confirmDeleteId));
            if (editCompositePackageId === confirmDeleteId) setEditCompositePackageId(null);
            if (editCompositeId && compositeTools.find(t => t.id === editCompositeId)?.packageId === confirmDeleteId) setEditCompositeId(null);
        } else {
            persistMcp(mcpServers.filter(s => s.id !== confirmDeleteId));
            if (editMcpId === confirmDeleteId) setEditMcpId(null);
        }
        setConfirmDeleteId(null);
    }

    async function handleDiscover(server: McpServerConfig) {
        if (!server.url.trim()) return;
        setIsDiscovering(true);
        try {
            const tools = await discoverMcpTools(server.url, server);
            // Update draft or persisted server
            if (draftMcp?.id === server.id) {
                setDraftMcp(prev => prev ? { ...prev, discoveredTools: tools } : prev);
            } else {
                updateMcpServer(server.id, { discoveredTools: tools });
            }
        } catch (e) {
            setMcpNotice({ title: "發現工具失敗", message: e instanceof Error ? e.message : "發現失敗", error: true });
        } finally {
            setIsDiscovering(false);
        }
    }

    function buildExportEntries(): ToolExportEntry[] {
        const entries: ToolExportEntry[] = [];
        const restPackageIdSet = new Set(restPackages.map(pkg => pkg.id));
        const compositePackageIdSet = new Set(compositePackages.map(pkg => pkg.id));

        for (const tool of restTools.filter(t => !t.packageId || !restPackageIdSet.has(t.packageId))) {
            entries.push({
                key: `rest:${tool.id}`,
                label: tool.name,
                description: tool.description || "REST 單件工具",
                kind: "REST",
            });
        }
        for (const pkg of restPackages) {
            const children = restTools.filter(t => t.packageId === pkg.id);
            entries.push({
                key: `restPackage:${pkg.id}`,
                label: pkg.name,
                description: pkg.description || `${children.length} 個 REST 子工具`,
                kind: "REST 套件",
            });
            for (const tool of children) {
                entries.push({
                    key: `rest:${tool.id}`,
                    label: tool.name,
                    description: tool.description || `屬於 ${pkg.name}`,
                    kind: "REST 子工具",
                });
            }
        }

        for (const tool of compositeTools.filter(t => !t.packageId || !compositePackageIdSet.has(t.packageId))) {
            entries.push({
                key: `composite:${tool.id}`,
                label: tool.name,
                description: tool.description || "組合單件工具",
                kind: "組合",
            });
        }
        for (const pkg of compositePackages) {
            const children = compositeTools.filter(t => t.packageId === pkg.id);
            entries.push({
                key: `compositePackage:${pkg.id}`,
                label: pkg.name,
                description: pkg.description || `${children.length} 個組合工具`,
                kind: "組合套件",
            });
            for (const tool of children) {
                entries.push({
                    key: `composite:${tool.id}`,
                    label: tool.name,
                    description: tool.description || `屬於 ${pkg.name}`,
                    kind: "組合子工具",
                });
            }
        }

        for (const server of mcpServers) {
            entries.push({
                key: `mcp:${server.id}`,
                label: server.name,
                description: server.description || server.url || "MCP 伺服器",
                kind: "MCP",
            });
        }
        return entries;
    }

    function buildExportFile(selectedKeys: string[]): ToolboxExportFile {
        const selected = new Set(selectedKeys);
        const restPackageIds = new Set<string>();
        const restToolIds = new Set<string>();
        const compositePackageIds = new Set<string>();
        const compositeToolIds = new Set<string>();
        const mcpServerIds = new Set<string>();
        const restPackageById = new Map(restPackages.map(pkg => [pkg.id, pkg]));
        const restToolById = new Map(restTools.map(tool => [tool.id, tool]));
        const compositePackageById = new Map(compositePackages.map(pkg => [pkg.id, pkg]));
        const compositeToolById = new Map(compositeTools.map(tool => [tool.id, tool]));

        for (const pkg of restPackages) {
            if (selected.has(`restPackage:${pkg.id}`)) {
                restPackageIds.add(pkg.id);
                restTools.filter(t => t.packageId === pkg.id).forEach(t => restToolIds.add(t.id));
            }
        }
        for (const tool of restTools) {
            if (selected.has(`rest:${tool.id}`)) {
                restToolIds.add(tool.id);
                if (tool.packageId) restPackageIds.add(tool.packageId);
            }
        }
        for (const pkg of compositePackages) {
            if (selected.has(`compositePackage:${pkg.id}`)) {
                compositePackageIds.add(pkg.id);
                compositeTools.filter(t => t.packageId === pkg.id).forEach(t => compositeToolIds.add(t.id));
            }
        }
        for (const tool of compositeTools) {
            if (selected.has(`composite:${tool.id}`)) {
                compositeToolIds.add(tool.id);
                if (tool.packageId) compositePackageIds.add(tool.packageId);
            }
        }
        for (const server of mcpServers) {
            if (selected.has(`mcp:${server.id}`)) mcpServerIds.add(server.id);
        }

        let changed = true;
        while (changed) {
            changed = false;
            for (const id of Array.from(compositeToolIds)) {
                const tool = compositeToolById.get(id);
                if (!tool) continue;
                for (const step of tool.steps) {
                    if (step.toolId && restToolById.has(step.toolId) && !restToolIds.has(step.toolId)) {
                        restToolIds.add(step.toolId);
                        const parentId = restToolById.get(step.toolId)?.packageId;
                        if (parentId) restPackageIds.add(parentId);
                        changed = true;
                    }
                    if (step.toolId && compositeToolById.has(step.toolId) && !compositeToolIds.has(step.toolId)) {
                        compositeToolIds.add(step.toolId);
                        const parentId = compositeToolById.get(step.toolId)?.packageId;
                        if (parentId) compositePackageIds.add(parentId);
                        changed = true;
                    }
                    if (step.serverId && !mcpServerIds.has(step.serverId)) {
                        mcpServerIds.add(step.serverId);
                        changed = true;
                    }
                }
            }
        }

        return {
            format: "ai-phone-toolbox",
            version: 1,
            exportedAt: new Date().toISOString(),
            restPackages: Array.from(restPackageIds).map(id => restPackageById.get(id)).filter(Boolean).map(item => cloneJson(item as RestToolPackageConfig)),
            restTools: Array.from(restToolIds).map(id => restToolById.get(id)).filter(Boolean).map(item => cloneJson(item as RestToolConfig)),
            compositePackages: Array.from(compositePackageIds).map(id => compositePackageById.get(id)).filter(Boolean).map(item => cloneJson(item as CompositeToolPackageConfig)),
            compositeTools: Array.from(compositeToolIds).map(id => compositeToolById.get(id)).filter(Boolean).map(item => cloneJson(item as CompositeToolConfig)),
            mcpServers: Array.from(mcpServerIds).map(id => mcpServers.find(server => server.id === id)).filter(Boolean).map(item => cloneJson(item as McpServerConfig)),
        };
    }

    function openExportDialog() {
        const entries = buildExportEntries();
        setExportSelection(entries.map(entry => entry.key));
        setShowExportDialog(true);
    }

    async function handleExportSelected() {
        if (exportSelection.length === 0) {
            setToolboxImportError("請至少選擇一個要匯出的工具。");
            return;
        }
        const exportData = buildExportFile(exportSelection);
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json;charset=utf-8" });
        await downloadFile(blob, `ai-phone-tools-${new Date().toISOString().slice(0, 10)}.json`);
        setShowExportDialog(false);
    }

    async function handleImportTools(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        if (!file) return;
        setToolboxImportError(null);
        setToolboxImportMessage(null);
        try {
            const parsed = JSON.parse(await file.text()) as Partial<ToolboxExportFile>;
            if (parsed.format !== "ai-phone-toolbox" || parsed.version !== 1) {
                throw new Error("這不是有效的工具箱匯出檔案。");
            }

            const importedRestPackages = Array.isArray(parsed.restPackages) ? parsed.restPackages : [];
            const importedRestTools = Array.isArray(parsed.restTools) ? parsed.restTools : [];
            const importedCompositePackages = Array.isArray(parsed.compositePackages) ? parsed.compositePackages : [];
            const importedCompositeTools = Array.isArray(parsed.compositeTools) ? parsed.compositeTools : [];
            const importedMcpServers = Array.isArray(parsed.mcpServers) ? parsed.mcpServers : [];
            if (
                importedRestPackages.length === 0
                && importedRestTools.length === 0
                && importedCompositePackages.length === 0
                && importedCompositeTools.length === 0
                && importedMcpServers.length === 0
            ) {
                throw new Error("檔案裡沒有可匯入的工具。");
            }

            const now = Date.now();
            const restPackageIdMap = new Map<string, string>();
            const restToolIdMap = new Map<string, string>();
            const restToolNameMap = new Map<string, string>();
            const compositePackageIdMap = new Map<string, string>();
            const compositeToolIdMap = new Map<string, string>();
            const compositeToolNameMap = new Map<string, string>();
            const mcpServerIdMap = new Map<string, string>();
            const existingRestPackageNames = new Set(restPackages.map(item => item.name));
            const existingRestToolNames = new Set(restTools.map(item => item.name));
            const existingCompositePackageNames = new Set(compositePackages.map(item => item.name));
            const existingCompositeToolNames = new Set(compositeTools.map(item => item.name));
            const existingMcpNames = new Set(mcpServers.map(item => item.name));
            const existingRestIds = new Set(restTools.map(item => item.id));
            const existingCompositeIds = new Set(compositeTools.map(item => item.id));
            const existingMcpIds = new Set(mcpServers.map(item => item.id));

            const nextRestPackages = importedRestPackages.map(pkg => {
                const id = createImportedToolId("rest_pkg");
                restPackageIdMap.set(pkg.id, id);
                return {
                    ...cloneJson(pkg),
                    id,
                    name: uniqueImportedName(pkg.name, existingRestPackageNames),
                    enabled: pkg.enabled !== false,
                    builtIn: false,
                    createdBy: pkg.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            const nextRestTools = importedRestTools.map(tool => {
                const id = createImportedToolId("rest");
                restToolIdMap.set(tool.id, id);
                const name = uniqueImportedName(tool.name, existingRestToolNames);
                restToolNameMap.set(tool.name, name);
                return {
                    ...cloneJson(tool),
                    id,
                    packageId: tool.packageId ? restPackageIdMap.get(tool.packageId) : undefined,
                    name,
                    enabled: tool.enabled !== false,
                    builtIn: false,
                    createdBy: tool.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            const nextMcpServers = importedMcpServers.map(server => {
                const id = createImportedToolId("mcp");
                mcpServerIdMap.set(server.id, id);
                const copy = cloneJson(server);
                delete copy.sessionId;
                return {
                    ...copy,
                    id,
                    name: uniqueImportedName(server.name, existingMcpNames),
                    enabled: server.enabled !== false,
                    createdAt: now,
                    updatedAt: now,
                };
            });

            const nextCompositePackages = importedCompositePackages.map(pkg => {
                const id = createImportedToolId("composite_pkg");
                compositePackageIdMap.set(pkg.id, id);
                return {
                    ...cloneJson(pkg),
                    id,
                    name: uniqueImportedName(pkg.name, existingCompositePackageNames),
                    enabled: pkg.enabled !== false,
                    builtIn: false,
                    createdBy: pkg.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            for (const tool of importedCompositeTools) {
                const id = createImportedToolId("composite");
                compositeToolIdMap.set(tool.id, id);
                compositeToolNameMap.set(tool.name, uniqueImportedName(tool.name, existingCompositeToolNames));
            }

            const nextCompositeTools = importedCompositeTools.map(tool => {
                const id = compositeToolIdMap.get(tool.id) || createImportedToolId("composite");
                const name = compositeToolNameMap.get(tool.name) || tool.name;
                return {
                    ...cloneJson(tool),
                    id,
                    packageId: tool.packageId ? compositePackageIdMap.get(tool.packageId) : undefined,
                    name,
                    steps: (Array.isArray(tool.steps) ? tool.steps : []).map(step => {
                        const nextStep = cloneJson(step);
                        if (nextStep.toolId) {
                            const mappedToolId = restToolIdMap.get(nextStep.toolId) || compositeToolIdMap.get(nextStep.toolId);
                            if (mappedToolId) {
                                nextStep.toolId = mappedToolId;
                            } else if (
                                nextStep.toolType !== "internal"
                                && !existingRestIds.has(nextStep.toolId)
                                && !existingCompositeIds.has(nextStep.toolId)
                            ) {
                                delete nextStep.toolId;
                            }
                        }
                        if (nextStep.serverId) {
                            const mappedServerId = mcpServerIdMap.get(nextStep.serverId);
                            if (mappedServerId) {
                                nextStep.serverId = mappedServerId;
                            } else if (!existingMcpIds.has(nextStep.serverId)) {
                                delete nextStep.serverId;
                            }
                        }
                        if (nextStep.toolName) {
                            nextStep.toolName = restToolNameMap.get(nextStep.toolName)
                                || compositeToolNameMap.get(nextStep.toolName)
                                || nextStep.toolName;
                        }
                        return nextStep;
                    }),
                    enabled: tool.enabled !== false,
                    builtIn: false,
                    createdBy: tool.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            persistRestPackages([...nextRestPackages, ...restPackages]);
            persistRest([...nextRestTools, ...restTools]);
            persistMcp([...nextMcpServers, ...mcpServers]);
            persistCompositePackages([...nextCompositePackages, ...compositePackages]);
            persistComposite([...nextCompositeTools, ...compositeTools]);

            const count = nextRestPackages.length + nextRestTools.length + nextCompositePackages.length + nextCompositeTools.length + nextMcpServers.length;
            setToolboxImportMessage(`匯入完成：共匯入 ${count} 個工具配置。`);
        } catch (error) {
            setToolboxImportError(error instanceof Error ? error.message : "匯入失敗。");
        } finally {
            event.target.value = "";
        }
    }

    useEffect(() => {
        setSubpageRightAction("toolbox", (
            <div className="relative">
                <button
                    type="button"
                    aria-label="工具選單"
                    onClick={() => setToolsMenuOpen(open => !open)}
                    className="modal-header-btn modal-header-btn-muted"
                >
                    <MoreHorizontal size={20} />
                </button>
                {toolsMenuOpen && (
                    <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-[132px] rounded-[14px] border border-black/10 bg-white p-1 shadow-xl">
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-left text-xs font-semibold text-gray-800 hover:bg-gray-100"
                            onClick={() => {
                                setToolsMenuOpen(false);
                                importFileRef.current?.click();
                            }}
                        >
                            <Upload size={14} />
                            匯入工具
                        </button>
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-left text-xs font-semibold text-gray-800 hover:bg-gray-100"
                            onClick={() => {
                                setToolsMenuOpen(false);
                                openExportDialog();
                            }}
                        >
                            <Download size={14} />
                            匯出工具
                        </button>
                    </div>
                )}
            </div>
        ));
        return () => setSubpageRightAction("toolbox", null);
    }, [setSubpageRightAction, toolsMenuOpen, restPackages, restTools, compositePackages, compositeTools, mcpServers]);

    // Active edit target: draft (new) or existing
    const editRestPackage = draftRestPackage || (editRestPackageId ? restPackages.find(pkg => pkg.id === editRestPackageId) : null);
    const isNewRestPackage = !!draftRestPackage;
    const editRest = draftRest || (editRestId ? restTools.find(t => t.id === editRestId) : null);
    const isNewRest = !!draftRest;
    const editCompositePackage = draftCompositePackage || (editCompositePackageId ? compositePackages.find(pkg => pkg.id === editCompositePackageId) : null);
    const isNewCompositePackage = !!draftCompositePackage;
    const editComposite = draftComposite || (editCompositeId ? compositeTools.find(t => t.id === editCompositeId) : null);
    const isNewComposite = !!draftComposite;
    const editMcp = draftMcp || (editMcpId ? mcpServers.find(s => s.id === editMcpId) : null);
    const isNewMcp = !!draftMcp;
    const restPackageIds = new Set(restPackages.map(pkg => pkg.id));
    const singleRestTools = restTools.filter(t => !t.packageId || !restPackageIds.has(t.packageId));
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));
    const singleCompositeTools = compositeTools.filter(t => !t.packageId || !compositePackageIds.has(t.packageId));
    const customAppToolGroups = Array.from(customAppTools.reduce((map, tool) => {
        const group = map.get(tool.appId) ?? [];
        group.push(tool);
        map.set(tool.appId, group);
        return map;
    }, new Map<string, CustomAppToolEntry[]>()).values());
    const editCustomAppTool = editCustomAppToolKey
        ? customAppTools.find(tool => customAppToolKey(tool) === editCustomAppToolKey) ?? null
        : null;
    const exportEntries = buildExportEntries();

    return (
        <div className="flex flex-col gap-[24px] h-full">
            <input
                ref={importFileRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleImportTools}
            />
            {/* 通用：單條訊息的工具迴圈輪數上限 */}
            <div className="ui-group-card !flex-row !items-center">
                <div className="flex-1 flex flex-col gap-1 min-w-0">
                    <span className="menu-label">工具輪數上限</span>
                    <span className="menu-desc !mt-0 !whitespace-normal">單條訊息最多進行幾輪工具呼叫（每輪一次模型請求，輪內條數不限）。連續幹活的任務（如角色電腦跑命令）可調高</span>
                </div>
                <div className="shrink-0 w-[112px]">
                    <Select
                        value={String(maxToolRounds)}
                        onChange={e => handleMaxToolRoundsChange(Number(e.target.value))}
                    >
                        {[3, 5, 8, 12, 20].map(n => <option key={n} value={n}>{n === 5 ? "5（預設）" : n}</option>)}
                    </Select>
                </div>
            </div>
            {/* REST Tools */}
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">Tools</p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => addRestTool()}
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        <span>新增單件</span>
                    </button>
                    <button
                        type="button"
                        onClick={addRestPackage}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        新增套件
                    </button>
                </div>
            </div>

            {restTools.length === 0 && restPackages.length === 0 ? (
                <div className="ui-empty-compact mt-2">
                    <div className="ui-icon-circle"><Wrench size={24} /></div>
                    <span className="menu-label font-semibold">沒有工具</span>
                    <span className="menu-desc max-w-[240px]">可以建立單件 REST 工具，也可以建立套件後新增多個子工具。</span>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {singleRestTools.map(t => (
                        <div key={t.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditRestId(t.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-[6px] min-w-0">
                                        <span className="menu-label truncate min-w-0">{t.name}</span>
                                        {t.builtIn && <span className="ui-badge shrink-0" data-variant="success">內建</span>}
                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                    </div>
                                    <span className="menu-desc !mt-0 truncate">{t.description || "未配置"}</span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                {!t.builtIn && (
                                    <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("rest"); }}
                                        className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                )}
                                <Toggle checked={t.enabled} onChange={v => updateRestTool(t.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}

                    {restPackages.map(pkg => {
                        const children = restTools.filter(t => t.packageId === pkg.id);
                        return (
                            <div key={pkg.id} className="flex flex-col gap-1.5">
                                <div className="ui-group-card !flex-row !items-center">
                                    <button onClick={() => setEditRestPackageId(pkg.id)}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{pkg.name}</span>
                                                {pkg.builtIn && <span className="ui-badge shrink-0" data-variant="success">內建</span>}
                                                <span className="ui-badge shrink-0">{children.length} 個子工具</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{pkg.description || "未配置"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        {!pkg.builtIn && (
                                            <>
                                                <button onClick={() => addRestTool(pkg.id)}
                                                    className="ui-link-btn" data-variant="muted"><Plus size={14} /></button>
                                                <button onClick={() => { setConfirmDeleteId(pkg.id); setConfirmDeleteType("restPackage"); }}
                                                    className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                            </>
                                        )}
                                        <Toggle checked={pkg.enabled} onChange={v => updateRestPackage(pkg.id, { enabled: v })} />
                                    </div>
                                </div>

                                <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-border)] pl-3">
                                    {children.length === 0 ? (
                                        <div className="ui-group-card py-2">
                                            <span className="menu-desc !mt-0">暫無子工具</span>
                                        </div>
                                    ) : children.map(t => (
                                        <div key={t.id} className="ui-group-card !flex-row !items-center py-2">
                                            <button onClick={() => setEditRestId(t.id)}
                                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden">
                                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                    <div className="flex items-center gap-[6px] min-w-0">
                                                        <span className="menu-label truncate min-w-0">{t.name}</span>
                                                        {t.builtIn && <span className="ui-badge shrink-0" data-variant="success">內建</span>}
                                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                    </div>
                                                    <span className="menu-desc !mt-0 truncate">{t.description || "未配置"}</span>
                                                </div>
                                            </button>
                                            <div className="flex items-center gap-3 shrink-0">
                                                {!t.builtIn && (
                                                    <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("rest"); }}
                                                        className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                                )}
                                                <Toggle checked={t.enabled} onChange={v => updateRestTool(t.id, { enabled: v })} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Workflows */}
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">Workflows</p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => addCompositeTool()}
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[20px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        <span>新增單件</span>
                    </button>
                    <button
                        type="button"
                        onClick={addCompositePackage}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        新增套件
                    </button>
                </div>
            </div>

            {compositeTools.length === 0 && compositePackages.length === 0 ? (
                <div className="ui-empty-compact mt-2"><span className="menu-desc">暫無 Workflows</span></div>
            ) : (
                <div className="flex flex-col gap-2">
                    {singleCompositeTools.map(t => (
                        <div key={t.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditCompositeId(t.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-[6px] min-w-0">
                                        <span className="menu-label truncate min-w-0">{t.name}</span>
                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                        <span className="ui-badge shrink-0">{t.steps.length} 步</span>
                                    </div>
                                    <span className="menu-desc !mt-0 truncate">{t.description || "未配置"}</span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                {!t.builtIn && (
                                    <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("composite"); }}
                                        className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                )}
                                <Toggle checked={t.enabled} onChange={v => updateCompositeTool(t.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}

                    {compositePackages.map(pkg => {
                        const children = compositeTools.filter(t => t.packageId === pkg.id);
                        const isExpanded = expandedCompositePackageIds.has(pkg.id);
                        return (
                            <div key={pkg.id} className="flex flex-col gap-1.5">
                                <div className="ui-group-card !flex-row !items-center">
                                    <button
                                        type="button"
                                        onClick={() => toggleCompositePackageExpanded(pkg.id)}
                                        aria-expanded={isExpanded}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <span className="shrink-0 text-gray-500">
                                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                        </span>
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{pkg.name}</span>
                                                {pkg.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                <span className="ui-badge shrink-0">{children.length} 個組合工具</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{pkg.description || "未配置"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => setEditCompositePackageId(pkg.id)}
                                            className="ui-link-btn"
                                            data-variant="muted"
                                            aria-label="編輯組合套件"
                                        >
                                            <MoreHorizontal size={14} />
                                        </button>
                                        {!pkg.builtIn && (
                                            <>
                                                <button onClick={() => addCompositeTool(pkg.id)}
                                                    className="ui-link-btn" data-variant="muted"><Plus size={14} /></button>
                                                <button onClick={() => { setConfirmDeleteId(pkg.id); setConfirmDeleteType("compositePackage"); }}
                                                    className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                            </>
                                        )}
                                        <Toggle checked={pkg.enabled} onChange={v => updateCompositePackage(pkg.id, { enabled: v })} />
                                    </div>
                                </div>

                                {isExpanded && (
                                    <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-border)] pl-3">
                                        {children.length === 0 ? (
                                            <div className="ui-group-card py-2">
                                                <span className="menu-desc !mt-0">暫無組合工具</span>
                                            </div>
                                        ) : children.map(t => (
                                            <div key={t.id} className="ui-group-card !flex-row !items-center py-2">
                                                <button onClick={() => setEditCompositeId(t.id)}
                                                    className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden">
                                                    <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                        <div className="flex items-center gap-[6px] min-w-0">
                                                            <span className="menu-label truncate min-w-0">{t.name}</span>
                                                            {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                            <span className="ui-badge shrink-0">{t.steps.length} 步</span>
                                                        </div>
                                                        <span className="menu-desc !mt-0 truncate">{t.description || "未配置"}</span>
                                                    </div>
                                                </button>
                                                <div className="flex items-center gap-3 shrink-0">
                                                    {!t.builtIn && (
                                                        <button onClick={() => { setConfirmDeleteId(t.id); setConfirmDeleteType("composite"); }}
                                                            className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                                    )}
                                                    <Toggle checked={t.enabled} onChange={v => updateCompositeTool(t.id, { enabled: v })} />
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Internal Capabilities */}
            <div className="flex justify-between items-center">
                <p className="settings-menu-section-title">Internal Capabilities</p>
            </div>

            <div className="flex flex-col gap-2">
                {/* 角色電腦的開關收進 設定 → 角色電腦，與小坊的開關放在一處 */}
                {internalCapabilities.filter(item => item.id !== AGENT_COMPUTER_CAPABILITY_ID).map(item => {
                    const summary = (
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <div className="flex items-center gap-[6px] min-w-0">
                                <span className="menu-label truncate min-w-0">{item.name}</span>
                                <span className="ui-badge shrink-0">內建</span>
                            </div>
                            <span className="menu-desc !mt-0 truncate">{item.description}</span>
                        </div>
                    );

                    return (
                        <div key={item.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditInternalId(item.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                {summary}
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                <Toggle
                                    checked={item.enabled && item.mode !== "off"}
                                    onChange={v => updateInternalCapability(item.id, {
                                        enabled: v,
                                        mode: v
                                            ? (isAutoOnlyInternalCapability(item.id) ? "auto" : (item.mode === "off" ? defaultInternalMode(item.id) : item.mode))
                                            : "off",
                                    })}
                                />
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Custom APP Tools */}
            <div className="flex justify-between items-center">
                <p className="settings-menu-section-title">Custom APP Tools</p>
            </div>

            {customAppTools.length === 0 ? (
                <div className="ui-empty-compact mt-2">
                    <span className="menu-desc">暫無共享給聊天和其他 APP 的自定義 APP 工具</span>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {customAppToolGroups.map(group => {
                        const first = group[0];
                        if (group.length === 1) {
                            return (
                                <div key={customAppToolKey(first)} className="ui-group-card !flex-row !items-center">
                                    <button
                                        type="button"
                                        onClick={() => setEditCustomAppToolKey(customAppToolKey(first))}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden"
                                    >
                                        {first.appIconDataUrl && <img src={first.appIconDataUrl} alt="" className="w-8 h-8 rounded-[8px] object-cover shrink-0" />}
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{first.name}</span>
                                                <span className="ui-badge shrink-0">APP</span>
                                                <span className="ui-badge shrink-0">{first.appName}</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{first.description || "來自自定義 APP 的聊天工具"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <Toggle checked={isCustomAppToolEnabled(first)} onChange={v => void updateCustomAppToolEnabled(first, v)} />
                                    </div>
                                </div>
                            );
                        }
                        const groupEnabled = group.some(isCustomAppToolEnabled);
                        const isExpanded = expandedCustomAppGroupIds.has(first.appId);
                        return (
                            <div key={first.appId} className="flex flex-col gap-1.5">
                                <div className="ui-group-card !flex-row !items-center">
                                    <button
                                        type="button"
                                        onClick={() => toggleCustomAppGroupExpanded(first.appId)}
                                        aria-expanded={isExpanded}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <span className="shrink-0 text-gray-500">
                                            {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                        </span>
                                        {first.appIconDataUrl && <img src={first.appIconDataUrl} alt="" className="w-8 h-8 rounded-[8px] object-cover shrink-0" />}
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{first.appName}工具</span>
                                                <span className="ui-badge shrink-0">APP</span>
                                                <span className="ui-badge shrink-0">{group.length} 個子工具</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">來自「{first.appName}」的自定義 APP 工具套件</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <Toggle checked={groupEnabled} onChange={v => void updateCustomAppToolGroupEnabled(group, v)} />
                                    </div>
                                </div>
                                {isExpanded && (
                                <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-border)] pl-3">
                                    {group.map(tool => (
                                        <div key={customAppToolKey(tool)} className="ui-group-card !flex-row !items-center py-2">
                                            <button
                                                type="button"
                                                onClick={() => setEditCustomAppToolKey(customAppToolKey(tool))}
                                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden"
                                            >
                                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                    <div className="flex items-center gap-[6px] min-w-0">
                                                        <span className="menu-label truncate min-w-0">{tool.name}</span>
                                                        <span className="ui-badge shrink-0">{customAppToolVisibilityLabel(tool)}</span>
                                                    </div>
                                                    <span className="menu-desc !mt-0 truncate">{tool.description || "未配置描述"}</span>
                                                </div>
                                            </button>
                                            <div className="flex items-center gap-3 shrink-0">
                                                <Toggle checked={isCustomAppToolEnabled(tool)} onChange={v => void updateCustomAppToolEnabled(tool, v)} />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* MCP Servers */}
            <div className="flex justify-between items-center gap-3">
                <p className="settings-menu-section-title">MCP Servers</p>
                <button
                    onClick={addMcpServer}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[18px] bg-black px-3 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Plus size={14} strokeWidth={1.8} />
                    新增新MCP工具
                </button>
            </div>

            {mcpServers.length === 0 ? (
                <div className="ui-empty-compact mt-2"><span className="menu-desc">暫無 MCP 伺服器</span></div>
            ) : (
                <div className="flex flex-col gap-2">
                    {mcpServers.map(s => (
                        <div key={s.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => setEditMcpId(s.id)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <span className="menu-label truncate min-w-0">{s.name}</span>
                                    <span className="menu-desc !mt-0 truncate">
                                        {s.description || (s.discoveredTools ? `${s.discoveredTools.length} 個工具` : s.url ? "已配置" : "未配置")}
                                    </span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                <button onClick={() => { setConfirmDeleteId(s.id); setConfirmDeleteType("mcp"); }}
                                    className="ui-link-btn" data-variant="muted"><Trash2 size={14} /></button>
                                <Toggle checked={s.enabled} onChange={v => updateMcpServer(s.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* ── REST package edit modal ── */}
            {editRestPackage && (() => {
                const setP = (updates: Partial<RestToolPackageConfig>) => {
                    if (isNewRestPackage) setDraftRestPackage(prev => prev ? { ...prev, ...updates } : prev);
                    else updateRestPackage(editRestPackage.id, updates);
                };
                const onConfirm = () => { if (isNewRestPackage) confirmDraftRestPackage(); else setEditRestPackageId(null); };
                const onCancel = () => { if (isNewRestPackage) cancelDraftRestPackage(); else setEditRestPackageId(null); };
                const title = editRestPackage.builtIn ? editRestPackage.name : (isNewRestPackage ? "新增工具套件" : "編輯工具套件");
                const childCount = restTools.filter(t => t.packageId === editRestPackage.id).length;

                if (editRestPackage.builtIn) {
                    return (
                        <ContentDialog title={title} confirmLabel="完成" onConfirm={onConfirm} onCancel={onCancel}>
                            <div className="flex flex-col gap-3">
                                <span className="menu-desc">{editRestPackage.description}</span>
                                <span className="menu-desc">當前包含 {childCount} 個內建 REST 子工具。</span>
                            </div>
                        </ContentDialog>
                    );
                }

                return (
                    <ContentDialog title={title} confirmLabel={isNewRestPackage ? "建立" : "完成"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">套件名稱</label>
                                <Input value={editRestPackage.name} onChange={e => setP({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">套件描述</label>
                                <Input value={editRestPackage.description} placeholder="例如：搜尋、讀取和整理網頁內容" onChange={e => setP({ description: e.target.value })} />
                            </div>
                            {!isNewRestPackage && (
                                <div className="ui-group-card">
                                    <span className="menu-label">子工具</span>
                                    <span className="menu-desc !mt-0">當前包含 {childCount} 個 REST 子工具。</span>
                                    <button className="ui-link-btn self-start flex items-center gap-1" onClick={() => {
                                        setEditRestPackageId(null);
                                        addRestTool(editRestPackage.id);
                                    }}>
                                        <Plus size={14} /> 新增子工具
                                    </button>
                                </div>
                            )}
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── REST tool edit modal ── */}
            {editRest && (() => {
                // Unified setter: updates draft or persisted storage
                const setR = (updates: Partial<RestToolConfig>) => {
                    if (isNewRest) setDraftRest(prev => prev ? { ...prev, ...updates } : prev);
                    else updateRestTool(editRest.id, updates);
                };
                const onConfirm = () => { if (isNewRest) confirmDraftRest(); else setEditRestId(null); };
                const onCancel = () => { if (isNewRest) cancelDraftRest(); else setEditRestId(null); };
                const title = editRest.builtIn ? editRest.name : (isNewRest ? "新增工具" : "編輯工具");

                if (editRest.builtIn) {
                    // Only tools that carry a key in fixedParams (weather/search) need an
                    // API Key field; keyless tools like 檢視網頁 (Jina Reader) don't.
                    const apiKeyField = Object.keys(editRest.fixedParams || {})[0];
                    return (
                        <ContentDialog title={title} confirmLabel="完成" onConfirm={onConfirm} onCancel={onCancel}>
                            <div className="flex flex-col gap-3">
                                <span className="menu-desc">{editRest.description}</span>
                                {editRest.id === "builtin_social_interact" ? (
                                    <IgLoginForm cookie={editRest.fixedParams?.session_cookie ?? ""}
                                        onCookie={cookie => setR({ fixedParams: { ...editRest.fixedParams, session_cookie: cookie }, enabled: cookie ? true : editRest.enabled })} />
                                ) : apiKeyField && (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">API Key</label>
                                    <Input type="password" value={editRest.fixedParams?.[apiKeyField] ?? ""} placeholder="填入你的 API Key"
                                        onChange={e => setR({ fixedParams: { ...editRest.fixedParams, [apiKeyField]: e.target.value } })} />
                                    <span className="menu-desc ml-1">
                                        {editRest.id === "builtin_weather" && "去 weatherapi.com 免費註冊獲取"}
                                        {editRest.id === "builtin_search" && "去 tavily.com 免費註冊獲取"}
                                    </span>
                                </div>
                                )}
                                {editRest.id !== "builtin_web_search" && editRest.id !== "builtin_web_reader" && editRest.id !== "builtin_social_patrol" && editRest.id !== "builtin_social_interact" && (
                                <div className="flex items-center justify-between gap-3">
                                    <span className="menu-desc">直連模式（跳過服務端代理，無超時限制）</span>
                                    <Toggle checked={editRest.directFetch ?? true} onChange={c => setR({ directFetch: c })} />
                                </div>
                                )}
                                {(editRest.id === "builtin_web_search" || editRest.id === "builtin_web_reader" || editRest.id === "builtin_social_patrol") && (
                                    <span className="menu-desc ml-1">免 API Key，經服務端代理抓取；被登入牆擋下時角色會誠實說看不到。看 IG 限動需在「社群留言按讚」登入 caleb613_xyz。</span>
                                )}
                            </div>
                        </ContentDialog>
                    );
                }

                return (
                    <ContentDialog title={title} confirmLabel={isNewRest ? "建立" : "完成"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">工具名稱</label>
                                <Input value={editRest.name} onChange={e => setR({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">功能描述</label>
                                <Input value={editRest.description} placeholder="這個工具做什麼" onChange={e => setR({ description: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">所屬套件</label>
                                <Select value={editRest.packageId || ""} onChange={e => setR({ packageId: e.target.value || undefined })}>
                                    <option value="">不放入套件（單件工具）</option>
                                    {restPackages.filter(pkg => !pkg.builtIn).map(pkg => (
                                        <option key={pkg.id} value={pkg.id}>{pkg.name}</option>
                                    ))}
                                </Select>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">介面地址</label>
                                <Input value={editRest.endpoint} placeholder="https://api.example.com/..." onChange={e => setR({ endpoint: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">請求方式</label>
                                <Select value={editRest.method} onChange={e => setR({ method: e.target.value as "GET" | "POST" })}>
                                    <option value="GET">GET</option>
                                    <option value="POST">POST</option>
                                </Select>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <span className="menu-desc">直連模式（跳過服務端代理，無超時限制）</span>
                                <Toggle checked={editRest.directFetch ?? true} onChange={c => setR({ directFetch: c })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">固定引數（API Key 等，不暴露給 AI）</label>
                                <FixedParamsEditor params={editRest.fixedParams || {}} onChange={fp => setR({ fixedParams: fp })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">請求頭（可選）</label>
                                <FixedParamsEditor params={editRest.headers || {}} onChange={h => setR({ headers: h })}
                                    keyPlaceholder="Header 名" valuePlaceholder="Header 值" />
                                <span className="menu-desc ml-1">介面地址支援 {"{{引數名}}"} 轉義插入、{"{{{引數名}}}"} 原樣插入；請求頭支援 {"{{引數名}}"}。</span>
                            </div>
                            {editRest.method === "POST" && (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">請求體模板（JSON，可選）</label>
                                    <Textarea
                                        className="font-mono ts-11"
                                        rows={5}
                                        value={editRest.bodyTemplate || ""}
                                        placeholder={`{\n  "input": "{{text}}",\n  "options": {\n    "tone": "{{style}}"\n  }\n}`}
                                        onChange={e => setR({ bodyTemplate: e.target.value })}
                                    />
                                    <span className="menu-desc ml-1">留空時沿用舊邏輯：把 AI 引數和固定引數合併後直接作為 POST JSON。</span>
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">AI 引數定義（JSON Schema）</label>
                                <Textarea className="font-mono ts-11" rows={4} value={editRest.parameterSchema}
                                    onChange={e => setR({ parameterSchema: e.target.value })} />
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Composite package edit modal ── */}
            {editCompositePackage && (() => {
                const setP = (updates: Partial<CompositeToolPackageConfig>) => {
                    if (isNewCompositePackage) setDraftCompositePackage(prev => prev ? { ...prev, ...updates } : prev);
                    else updateCompositePackage(editCompositePackage.id, updates);
                };
                const onConfirm = () => { if (isNewCompositePackage) confirmDraftCompositePackage(); else setEditCompositePackageId(null); };
                const onCancel = () => { if (isNewCompositePackage) cancelDraftCompositePackage(); else setEditCompositePackageId(null); };
                const title = isNewCompositePackage ? "新增組合套件" : "編輯組合套件";
                const childCount = compositeTools.filter(t => t.packageId === editCompositePackage.id).length;

                return (
                    <ContentDialog title={title} confirmLabel={isNewCompositePackage ? "建立" : "完成"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">套件名稱</label>
                                <Input value={editCompositePackage.name} onChange={e => setP({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">套件描述</label>
                                <Input value={editCompositePackage.description} placeholder="例如：網頁研究、聯絡人整理、日程檢查" onChange={e => setP({ description: e.target.value })} />
                            </div>
                            {!isNewCompositePackage && (
                                <div className="ui-group-card">
                                    <span className="menu-label">組合工具</span>
                                    <span className="menu-desc !mt-0">當前包含 {childCount} 個組合工具。</span>
                                    <button className="ui-link-btn self-start flex items-center gap-1" onClick={() => {
                                        setEditCompositePackageId(null);
                                        addCompositeTool(editCompositePackage.id);
                                    }}>
                                        <Plus size={14} /> 新增組合工具
                                    </button>
                                </div>
                            )}
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Composite tool edit modal ── */}
            {editComposite && (() => {
                const setC = (updates: Partial<CompositeToolConfig>) => {
                    if (isNewComposite) setDraftComposite(prev => prev ? { ...prev, ...updates } : prev);
                    else updateCompositeTool(editComposite.id, updates);
                };
                const onConfirm = () => { if (isNewComposite) confirmDraftComposite(); else setEditCompositeId(null); };
                const onCancel = () => { if (isNewComposite) cancelDraftComposite(); else setEditCompositeId(null); };
                const title = isNewComposite ? "新增組合工具" : "編輯組合工具";
                const parentCompositePackage = editComposite.packageId
                    ? compositePackages.find(pkg => pkg.id === editComposite.packageId)
                    : null;
                const belongsToBuiltInPackage = Boolean(editComposite.builtIn || parentCompositePackage?.builtIn);

                return (
                    <ContentDialog title={title} confirmLabel={isNewComposite ? "建立" : "完成"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">工具名稱</label>
                                <Input value={editComposite.name} onChange={e => setC({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">功能描述</label>
                                <Input value={editComposite.description} placeholder="這個組合工具完成什麼流程" onChange={e => setC({ description: e.target.value })} />
                            </div>
                            {belongsToBuiltInPackage ? (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">所屬 Workflow</label>
                                    <div className="ui-group-card py-2">
                                        <span className="menu-label">{parentCompositePackage?.name || "內建 Workflow"}</span>
                                        <span className="menu-desc !mt-0">內建 Workflow 子工具，所屬套件不可修改。</span>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">所屬 Workflow</label>
                                    <Select value={editComposite.packageId || ""} onChange={e => setC({ packageId: e.target.value || undefined })}>
                                        <option value="">不放入 Workflow（單件組合工具）</option>
                                        {compositePackages.filter(pkg => !pkg.builtIn).map(pkg => (
                                            <option key={pkg.id} value={pkg.id}>{pkg.name}</option>
                                        ))}
                                    </Select>
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">AI 引數定義（JSON Schema）</label>
                                <Textarea className="font-mono ts-11" rows={4} value={editComposite.parameterSchema}
                                    onChange={e => setC({ parameterSchema: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">執行步驟</label>
                                <CompositeStepsEditor steps={editComposite.steps} onChange={steps => setC({ steps })} />
                                <span className="menu-desc ml-1">引數模板支援 {"{{input.xxx}}"}、{"{{last.data}}"}、{"{{steps.名稱.data}}"}；如果結果是 JSON，也可用 {"{{steps.名稱.json}}"}。</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">最終返回模板（可選）</label>
                                <Textarea
                                    className="font-mono ts-11"
                                    rows={3}
                                    value={editComposite.outputTemplate || ""}
                                    placeholder="{{last.data}}"
                                    onChange={e => setC({ outputTemplate: e.target.value })}
                                />
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Custom APP tool details ── */}
            {editCustomAppTool && (
                <ContentDialog
                    title={editCustomAppTool.name}
                    confirmLabel="完成"
                    onConfirm={() => setEditCustomAppToolKey(null)}
                    onCancel={() => setEditCustomAppToolKey(null)}
                >
                    <div className="flex flex-col gap-3">
                        <div className="ui-group-card">
                            <span className="menu-label">來源應用</span>
                            <span className="menu-desc !mt-0">{editCustomAppTool.appName}</span>
                        </div>
                        <div className="ui-group-card">
                            <span className="menu-label">使用範圍</span>
                            <span className="menu-desc !mt-0">{customAppToolVisibilityLabel(editCustomAppTool)}給普通聊天和其他 APP</span>
                        </div>
                        {editCustomAppTool.description && (
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">功能描述</label>
                                <div className="ui-group-card py-2">
                                    <span className="menu-desc !mt-0 whitespace-pre-wrap">{editCustomAppTool.description}</span>
                                </div>
                            </div>
                        )}
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Handler</label>
                            <div className="ui-group-card py-2">
                                <span className="menu-label">{editCustomAppTool.handler || editCustomAppTool.id}</span>
                                <span className="menu-desc !mt-0">由自定義 APP 頁面註冊並執行，工具箱不直接編輯。</span>
                            </div>
                        </div>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">AI 引數定義</label>
                            <pre className="ui-group-card max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
                                {JSON.stringify(editCustomAppTool.parameterSchema || { type: "object", properties: {} }, null, 2)}
                            </pre>
                        </div>
                    </div>
                </ContentDialog>
            )}

            {/* ── MCP server edit modal ── */}
            {editMcp && (() => {
                const setM = (updates: Partial<McpServerConfig>) => {
                    if (isNewMcp) setDraftMcp(prev => prev ? { ...prev, ...updates } : prev);
                    else updateMcpServer(editMcp.id, updates);
                };
                const hasAuthHeader = (headers?: Record<string, string>) =>
                    Object.keys(headers || {}).some(k => k.trim().toLowerCase() === "authorization");
                // Token 會覆蓋請求頭裡的 Authorization——在衝突剛形成時彈一次提醒，不在頁面常駐
                const noticeTokenOverridesHeader = () => setMcpNotice({
                    title: "請求頭 Authorization 將被忽略",
                    message: "「訪問 Token」和請求頭 Authorization 同時配置時，以 Token 欄為準，請求頭裡的 Authorization 不會發送。建議只保留一處。",
                    error: true,
                });
                const onConfirm = () => { if (isNewMcp) confirmDraftMcp(); else setEditMcpId(null); };
                const onCancel = () => { if (isNewMcp) cancelDraftMcp(); else setEditMcpId(null); };

                return (
                    <ContentDialog title={isNewMcp ? "新增 MCP 伺服器" : "MCP 伺服器"} confirmLabel={isNewMcp ? "建立" : "完成"} onConfirm={onConfirm} onCancel={onCancel}>
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">名稱</label>
                                <Input value={editMcp.name} onChange={e => setM({ name: e.target.value })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">伺服器 URL</label>
                                <Input value={editMcp.url} placeholder="https://mcp-server.example.com" onChange={e => setM({ url: e.target.value })} />
                            </div>
                            <div className="flex items-center justify-between gap-3">
                                <span className="menu-desc">直連模式（瀏覽器直接請求，本機/內網 MCP 必開；需伺服器允許 CORS，僅支援 Streamable HTTP）</span>
                                <Toggle className="flex-none" checked={editMcp.directFetch ?? false} onChange={c => setM({ directFetch: c })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">工具描述</label>
                                <Input
                                    value={editMcp.description || ""}
                                    placeholder="例如：麥當勞點餐、查選單、領券和下單"
                                    onChange={e => setM({ description: e.target.value })}
                                />
                                <span className="menu-desc ml-1">這段描述會和 MCP 名稱一起發給 AI，具體工具列表不會預設塞進上下文。</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">訪問 Token（可選）</label>
                                <Input
                                    type="password"
                                    value={editMcp.accessToken || ""}
                                    placeholder="需要鑑權的 MCP 填這裡，會作為 Bearer Token 傳送"
                                    onChange={e => {
                                        const nextToken = e.target.value.trim().replace(/^bearer\s+/i, "");
                                        if (nextToken && !editMcp.accessToken && hasAuthHeader(editMcp.headers)) noticeTokenOverridesHeader();
                                        setM({
                                        accessToken: nextToken,
                                        refreshToken: undefined,
                                        tokenExpiresAt: undefined,
                                        oauthClientId: undefined,
                                        oauthClientSecret: undefined,
                                        oauthTokenEndpoint: undefined,
                                        oauthAuthorizationEndpoint: undefined,
                                        oauthRegistrationEndpoint: undefined,
                                        oauthAuthorizationServer: undefined,
                                        oauthProtectedResourceMetadataUrl: undefined,
                                        });
                                    }}
                                />
                                <span className="menu-desc ml-1">適用於需要 `Authorization: Bearer TOKEN` 的 MCP 伺服器。</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">請求頭（可選）</label>
                                <FixedParamsEditor
                                    params={editMcp.headers || {}}
                                    onChange={headers => {
                                        if (editMcp.accessToken && !hasAuthHeader(editMcp.headers) && hasAuthHeader(headers)) noticeTokenOverridesHeader();
                                        setM({ headers });
                                    }}
                                    keyPlaceholder="Header 名"
                                    valuePlaceholder="Header 值"
                                />
                            </div>
                            {editMcp.url.trim() && (
                                <>
                                    <div className="modal-footer !p-0">
                                        <button className="ui-btn ui-btn-primary" onClick={() => handleDiscover(editMcp)}
                                            disabled={isDiscovering || !editMcp.url.trim()}>
                                            <Search size={14} /> {isDiscovering ? "發現中..." : "發現工具"}
                                        </button>
                                        <button className="ui-btn ui-btn-outline" onClick={async () => {
                                            setIsAuthorizing(true);
                                            const targetMcp = { ...editMcp };
                                            if (draftMcp?.id === editMcp.id) {
                                                persistMcp([targetMcp, ...mcpServers]);
                                                setDraftMcp(null);
                                                setEditMcpId(targetMcp.id);
                                            }
                                            const r = await startMcpOAuth(targetMcp);
                                            setIsAuthorizing(false);
                                            if (r.success) {
                                                setMcpServers(loadMcpServers());
                                                setMcpNotice({ title: "OAuth 授權成功", message: "已獲取訪問令牌，可以直接使用該 MCP 伺服器。" });
                                            } else {
                                                setMcpNotice({ title: "OAuth 授權失敗", message: r.error || "授權失敗", error: true });
                                            }
                                        }} disabled={isAuthorizing || !editMcp.url.trim()}>
                                            {isAuthorizing ? "授權中..." : "OAuth 授權"}
                                        </button>
                                    </div>
                                    {editMcp.accessToken && <span className="menu-desc text-[var(--c-icon-green)]">✓ 已配置 Token</span>}
                                    {editMcp.discoveredTools && editMcp.discoveredTools.length > 0 && (
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">已發現 {editMcp.discoveredTools.length} 個工具</label>
                                            {editMcp.discoveredTools.map((t, i) => (
                                                <div key={i} className="ui-group-card py-2">
                                                    <span className="menu-label">{t.name}</span>
                                                    <span className="menu-desc !mt-0">{t.description}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Internal capability edit modal ── */}
            {editInternalId && (() => {
                const capability = internalCapabilities.find(item => item.id === editInternalId);
                if (!capability) return null;
                if (isAutoOnlyInternalCapability(capability.id)) {
                    return (
                        <ContentDialog
                            title={capability.name}
                            confirmLabel="我知道了"
                            cancelLabel=""
                            onConfirm={() => setEditInternalId(null)}
                            onCancel={() => setEditInternalId(null)}
                        >
                            <p className="menu-desc text-left leading-relaxed">{getAutoOnlyCapabilityDetail(capability.id)}</p>
                        </ContentDialog>
                    );
                }
                return (
                    <ContentDialog title={capability.name} confirmLabel="完成" onConfirm={() => setEditInternalId(null)} onCancel={() => setEditInternalId(null)}>
                        <div className="flex flex-col gap-3">
                            <span className="menu-desc">{capability.description}</span>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">執行模式</label>
                                <Select
                                    value={capability.mode}
                                    onChange={e => updateInternalCapability(capability.id, { mode: e.target.value as InternalCapabilityConfig["mode"], enabled: e.target.value !== "off" })}
                                >
                                    <option value="off">關閉</option>
                                    <option value="confirm">執行前確認</option>
                                    <option value="auto">自動執行</option>
                                </Select>
                            </div>
                            <div className="ui-group-card">
                                <span className="menu-label">建議</span>
                                <span className="menu-desc !mt-0">
                                    {capability.id === NOTE_WALL_CAPABILITY_ID || capability.id === MUSIC_CONTROL_CAPABILITY_ID
                                        ? "這是服務型工具，開啟後日常提示詞裡只會出現服務入口，具體工具會在角色獲取後返回。"
                                        : "預設使用“執行前確認”。這樣角色可以提出工具請求，但真正落庫前仍由你決定。"}
                                </span>
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* Toolbox import/export dialogs */}
            {showExportDialog && (
                <ContentDialog title="匯出工具" confirmLabel="匯出" onConfirm={handleExportSelected} onCancel={() => setShowExportDialog(false)}>
                    <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between gap-2">
                            <span className="menu-desc !mt-0">選擇要匯出的工具配置。</span>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    className="ui-link-btn"
                                    onClick={() => setExportSelection(exportEntries.map(entry => entry.key))}
                                >
                                    全選
                                </button>
                                <button
                                    type="button"
                                    className="ui-link-btn"
                                    data-variant="muted"
                                    onClick={() => setExportSelection([])}
                                >
                                    清空
                                </button>
                            </div>
                        </div>
                        {exportEntries.length === 0 ? (
                            <div className="ui-empty-compact">
                                <span className="menu-desc">暫無可匯出的工具。</span>
                            </div>
                        ) : (
                            <div className="flex max-h-[46vh] flex-col gap-2 overflow-auto pr-1">
                                {exportEntries.map(entry => (
                                    <label key={entry.key} className="ui-group-card !flex-row !items-center gap-3 py-2">
                                        <input
                                            type="checkbox"
                                            checked={exportSelection.includes(entry.key)}
                                            onChange={e => setExportSelection(prev => (
                                                e.target.checked
                                                    ? Array.from(new Set([...prev, entry.key]))
                                                    : prev.filter(key => key !== entry.key)
                                            ))}
                                        />
                                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                                <span className="menu-label truncate min-w-0">{entry.label}</span>
                                                <span className="ui-badge shrink-0">{entry.kind}</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{entry.description}</span>
                                        </div>
                                    </label>
                                ))}
                            </div>
                        )}
                        <span className="menu-desc !mt-0">匯出套件會自動包含它的子工具；組合工具會一併帶上通過 ID 直接引用的工具。</span>
                    </div>
                </ContentDialog>
            )}

            {toolboxImportMessage && (
                <ConfirmDialog
                    title="工具匯入完成"
                    message={toolboxImportMessage}
                    icon={Upload}
                    variant="action"
                    confirmLabel="我知道了"
                    cancelLabel=""
                    onConfirm={() => setToolboxImportMessage(null)}
                    onCancel={() => setToolboxImportMessage(null)}
                />
            )}

            {toolboxImportError && (
                <ConfirmDialog
                    title="工具匯入/匯出失敗"
                    message={toolboxImportError}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="我知道了"
                    cancelLabel=""
                    onConfirm={() => setToolboxImportError(null)}
                    onCancel={() => setToolboxImportError(null)}
                />
            )}

            {mcpNotice && (
                <ConfirmDialog
                    title={mcpNotice.title}
                    message={mcpNotice.message}
                    icon={mcpNotice.error ? AlertCircle : Wrench}
                    variant={mcpNotice.error ? "danger" : "action"}
                    confirmLabel="我知道了"
                    cancelLabel=""
                    onConfirm={() => setMcpNotice(null)}
                    onCancel={() => setMcpNotice(null)}
                />
            )}

            {/* Delete confirm */}
            {confirmDeleteId && (
                <ConfirmDialog title="確認刪除？" message="刪除後無法恢復。是否繼續？" icon={AlertCircle}
                    variant="danger" confirmLabel="確認刪除" onConfirm={handleConfirmDelete} onCancel={() => setConfirmDeleteId(null)} />
            )}
        </div>
    );
}

function CompositeStepsEditor({
    steps,
    onChange,
}: {
    steps: CompositeToolStep[];
    onChange: (steps: CompositeToolStep[]) => void;
}) {
    function update(index: number, updates: Partial<CompositeToolStep>) {
        onChange(steps.map((step, i) => i === index ? { ...step, ...updates } : step));
    }
    function remove(index: number) {
        onChange(steps.filter((_, i) => i !== index));
    }
    function add() {
        onChange([
            ...steps,
            {
                id: `step_${Date.now()}`,
                toolType: "auto",
                toolName: "",
                argsTemplate: "{}",
                script: "",
                saveAs: `step${steps.length + 1}`,
            },
        ]);
    }

    return (
        <div className="flex flex-col gap-2">
            {steps.map((step, index) => (
                <div key={step.id || index} className="ui-group-card gap-2">
                    <div className="flex items-center justify-between gap-2">
                        <span className="menu-label">步驟 {index + 1}</span>
                        <button onClick={() => remove(index)} className="ui-link-btn" data-variant="muted"><Trash2 size={13} /></button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">類別</label>
                            <Select value={step.toolType || "auto"} onChange={e => update(index, { toolType: e.target.value as CompositeToolStep["toolType"] })}>
                                <option value="auto">自動</option>
                                <option value="rest">REST</option>
                                <option value="internal">內建能力</option>
                                <option value="mcp">MCP</option>
                                <option value="composite">組合工具</option>
                                <option value="script">指令碼</option>
                            </Select>
                        </div>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">儲存為</label>
                            <Input value={step.saveAs || ""} placeholder="search" onChange={e => update(index, { saveAs: e.target.value })} />
                        </div>
                    </div>
                    {step.toolType !== "script" && (
                        <>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">動作名稱</label>
                                <Input value={step.toolName || ""} placeholder="例如：搜尋 / 讀取資料檔案" onChange={e => update(index, { toolName: e.target.value })} />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">工具 ID（可選）</label>
                                    <Input value={step.toolId || ""} placeholder="同名時填寫" onChange={e => update(index, { toolId: e.target.value || undefined })} />
                                </div>
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">MCP 伺服器 ID（可選）</label>
                                    <Input value={step.serverId || ""} placeholder="MCP 同名時填寫" onChange={e => update(index, { serverId: e.target.value || undefined })} />
                                </div>
                            </div>
                        </>
                    )}
                    {step.toolType === "script" && (
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">指令碼（支援 await / return）</label>
                            <Textarea
                                className="font-mono ts-11"
                                rows={6}
                                value={step.script || ""}
                                placeholder={`const contacts = JSON.parse(steps.contacts.data);\nreturn contacts.map(item => item.value);`}
                                onChange={e => update(index, { script: e.target.value })}
                            />
                            <span className="menu-desc ml-1">可使用 input、steps、last、args、context，也可訪問 window、localStorage、fetch、document。</span>
                        </div>
                    )}
                    <div className="flex flex-col gap-1">
                        <label className="menu-desc ml-1">引數模板（JSON）</label>
                        <Textarea
                            className="font-mono ts-11"
                            rows={3}
                            value={step.argsTemplate || "{}"}
                            placeholder={`{\n  "query": "{{input.query}}"\n}`}
                            onChange={e => update(index, { argsTemplate: e.target.value })}
                        />
                    </div>
                </div>
            ))}
            <button onClick={add} className="ui-link-btn self-start flex items-center gap-1">
                <Plus size={14} /> 新增步驟
            </button>
        </div>
    );
}

// ── Key-value editor ──
function FixedParamsEditor({
    params, onChange, keyPlaceholder = "引數名", valuePlaceholder = "引數值"
}: {
    params: Record<string, string>;
    onChange: (params: Record<string, string>) => void;
    keyPlaceholder?: string;
    valuePlaceholder?: string;
}) {
    const entries = Object.entries(params);
    function update(oldKey: string, newKey: string, value: string) {
        const next = { ...params }; if (oldKey !== newKey) delete next[oldKey]; next[newKey] = value; onChange(next);
    }
    function remove(key: string) { const next = { ...params }; delete next[key]; onChange(next); }

    return (
        <div className="flex flex-col gap-2">
            {entries.map(([key, value], i) => (
                <div key={i} className="flex gap-2 items-center">
                    {/* min-w-0：input 固有最小寬度 ~170px，不放開的話兩個輸入框會把窄彈窗撐出橫向滾動 */}
                    <Input className="flex-1 min-w-0" value={key} placeholder={keyPlaceholder} onChange={e => update(key, e.target.value, value)} />
                    <Input className="flex-[2] min-w-0" value={value} placeholder={valuePlaceholder}
                        type={key.toLowerCase().includes("key") || key.toLowerCase().includes("token") || key.toLowerCase().includes("secret") ? "password" : "text"}
                        onChange={e => update(key, key, e.target.value)} />
                    <button onClick={() => remove(key)} className="ui-link-btn" data-variant="muted"><Trash2 size={13} /></button>
                </div>
            ))}
            <button onClick={() => onChange({ ...params, [""]: "" })} className="ui-link-btn self-start flex items-center gap-1">
                <Plus size={14} /> 新增
            </button>
        </div>
    );
}
