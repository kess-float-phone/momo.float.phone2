"use client";

import { RowMenu } from "@/components/ui/row-menu";
import { HeaderAction } from "@/components/ui/header-action";
import { useState, useEffect, useRef, useContext } from "react";
import type { ChangeEvent } from "react";
import { Plus, Trash2, Search, Wrench, AlertCircle, MoreHorizontal, Pencil, Upload, Download, ChevronDown, ChevronRight } from "lucide-react";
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
import { fillCardNames } from "@/lib/user-macro";
import { resolveUserIdentity } from "@/lib/settings-storage";
import {
    CALENDAR_MANAGEMENT_CAPABILITY_ID,
    REALITY_BRIDGE_CAPABILITY_ID,
    MEMORY_WRITE_CAPABILITY_ID,
    SEND_FILE_CAPABILITY_ID,
    TIMED_WAKE_CAPABILITY_ID,
    canAskFirst,
    AGENT_COMPUTER_CAPABILITY_ID,
    LOCAL_DATA_LIBRARY_CAPABILITY_ID,
    loadInternalCapabilities,
    saveInternalCapabilities,
    MUSIC_CONTROL_CAPABILITY_ID,
    NOTE_WALL_CAPABILITY_ID,
    TOOLBOX_MANAGEMENT_CAPABILITY_ID,
} from "@/lib/internal-capability-storage";
import { NOTE_WALL_UI_ENABLED } from "@/lib/feature-flags";
import { discoverMcpTools, startMcpOAuth } from "@/lib/tool-executor";
import { explainMcpDiscoverError, mergeDraftIntoList, parameterSchemaProblem, pickMcpOAuthFields } from "@/lib/toolbox-draft";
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
    return tool.visibility === "shared" ? "共用" : "只在這個 App";
}

function isCustomAppToolEnabled(tool: CustomAppToolEntry): boolean {
    return tool.enabled !== false;
}

/** 畫面上的一句白話；送給模型的說明照原本的，不受影響 */
const PLAIN_TOOL_DESC: Record<string, string> = {
    builtin_web_search: "上網搜尋，不用填金鑰",
    builtin_web_reader: "打開你貼的連結，讀裡面的內容",
    [REALITY_BRIDGE_CAPABILITY_ID]: "看你手機的電量、健康資料，也能執行你登記的捷徑",
    [NOTE_WALL_CAPABILITY_ID]: "在公共便籤牆貼便籤",
    [MUSIC_CONTROL_CAPABILITY_ID]: "看你的歌單，幫你放歌、換歌",
    [CALENDAR_MANAGEMENT_CAPABILITY_ID]: "看和改他自己的行程",
    [SEND_FILE_CAPABILITY_ID]: "把網路上的圖片、音檔、影片傳給你",
    [LOCAL_DATA_LIBRARY_CAPABILITY_ID]: "讀得到小手機裡的資料，包括你跟其他角色的聊天",
    [TOOLBOX_MANAGEMENT_CAPABILITY_ID]: "自己做新工具，也能改他自己做的；你做的不會動",
    [TIMED_WAKE_CAPABILITY_ID]: "跟你說好過一會兒，時間到了主動找你",
};

export function ToolboxSettings() {
    const { setSubpageRightAction } = useContext(SettingsContext);
    const importFileRef = useRef<HTMLInputElement | null>(null);
    const [restPackages, setRestPackages] = useState<RestToolPackageConfig[]>([]);
    const [restTools, setRestTools] = useState<RestToolConfig[]>([]);
    const [compositePackages, setCompositePackages] = useState<CompositeToolPackageConfig[]>([]);
    const [compositeTools, setCompositeTools] = useState<CompositeToolConfig[]>([]);
    const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
    /** 新增途中按授權、先存起來的那一筆 */
    const newMcpAuthRef = useRef<string | null>(null);
    const [internalCapabilities, setInternalCapabilities] = useState<InternalCapabilityConfig[]>([]);
    const [customAppTools, setCustomAppTools] = useState<CustomAppToolEntry[]>([]);
    const [editRestPackageId, setEditRestPackageId] = useState<string | null>(null);
    const [editRestId, setEditRestId] = useState<string | null>(null);
    const [editCompositePackageId, setEditCompositePackageId] = useState<string | null>(null);
    const [editCompositeId, setEditCompositeId] = useState<string | null>(null);
    const [editMcpId, setEditMcpId] = useState<string | null>(null);
    const [editInternalId, setEditInternalId] = useState<string | null>(null);
    const [editCustomAppToolKey, setEditCustomAppToolKey] = useState<string | null>(null);
    // 編輯視窗一律改草稿，按「建立／完成」才寫入。有草稿、沒有 editXxxId 代表新增。
    const [draftRestPackage, setDraftRestPackage] = useState<RestToolPackageConfig | null>(null);
    const [draftRest, setDraftRest] = useState<RestToolConfig | null>(null);
    const [draftCompositePackage, setDraftCompositePackage] = useState<CompositeToolPackageConfig | null>(null);
    const [draftComposite, setDraftComposite] = useState<CompositeToolConfig | null>(null);
    const [draftMcp, setDraftMcp] = useState<McpServerConfig | null>(null);
    const [draftInternal, setDraftInternal] = useState<InternalCapabilityConfig | null>(null);
    // 打開編輯視窗當下的內容，用來分辨使用者改了哪些欄位
    const editOriginalRef = useRef<object | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmDeleteType, setConfirmDeleteType] = useState<"rest" | "restPackage" | "composite" | "compositePackage" | "mcp">("rest");
    const [isDiscovering, setIsDiscovering] = useState(false);
    const [isAuthorizing, setIsAuthorizing] = useState(false);
    // MCP 操作結果統一走一次性彈窗，不在編輯頁裡留常駐文案
    // 介面上把 {{user}}／{{char}} 換成名字；編輯欄位和存檔照舊
    const [shownUserName] = useState(() => resolveUserIdentity()?.name);
    const show = (text: string | undefined) => fillCardNames(text, "角色", shownUserName);
    const [mcpNotice, setMcpNotice] = useState<{ title: string; message: string; error?: boolean } | null>(null);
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
        persistRestPackages(loadRestToolPackages().map(pkg => pkg.id === id ? { ...pkg, ...updates, updatedAt: Date.now() } : pkg));
    }
    function updateRestTool(id: string, updates: Partial<RestToolConfig>) {
        persistRest(loadRestTools().map(t => t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t));
    }
    function updateCompositePackage(id: string, updates: Partial<CompositeToolPackageConfig>) {
        persistCompositePackages(loadCompositeToolPackages().map(pkg => pkg.id === id ? { ...pkg, ...updates, updatedAt: Date.now() } : pkg));
    }
    function updateCompositeTool(id: string, updates: Partial<CompositeToolConfig>) {
        persistComposite(loadCompositeTools().map(t => t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t));
    }
    function updateMcpServer(id: string, updates: Partial<McpServerConfig>) {
        persistMcp(loadMcpServers().map(s => s.id === id ? { ...s, ...updates, updatedAt: Date.now() } : s));
    }
    function updateInternalCapability(id: string, updates: Partial<InternalCapabilityConfig>) {
        persistInternal(loadInternalCapabilities().map(item => item.id === id ? { ...item, ...updates, updatedAt: Date.now() } : item));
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
        return canAskFirst(id) ? "confirm" : "auto";
    }

    function isAutoOnlyInternalCapability(id: string): boolean {
        return id === NOTE_WALL_CAPABILITY_ID || id === MUSIC_CONTROL_CAPABILITY_ID || id === CALENDAR_MANAGEMENT_CAPABILITY_ID || id === LOCAL_DATA_LIBRARY_CAPABILITY_ID || id === TOOLBOX_MANAGEMENT_CAPABILITY_ID;
    }

    function getAutoOnlyCapabilityDetail(id: string): string {
        if (id === MUSIC_CONTROL_CAPABILITY_ID) {
            return "打開後，他看得到你的歌單、歌單裡的歌，還有現在放哪一首，也能幫你放歌、加歌、換歌，會直接在你手機上播。\n他每用一輪，多一次 API。";
        }
        if (id === NOTE_WALL_CAPABILITY_ID) {
            return "打開後，他會看公共便籤牆，也會自己貼便籤、留言。貼上去的，其他人也看得到。\n他每用一輪，多一次 API。";
        }
        if (id === CALENDAR_MANAGEMENT_CAPABILITY_ID) {
            return "打開後，他看得到自己的行程，也能新增、修改、取消。只動他自己的，你的行程不會動。\n他每用一輪，多一次 API。";
        }
        if (id === LOCAL_DATA_LIBRARY_CAPABILITY_ID) {
            return "打開後，他需要時會自己翻小手機裡的資料。只能看，不能改。\n看得到：你跟其他角色、群組的聊天，所有角色的角色卡和記憶，朋友圈、日記、日曆、購物、經期，還有世界書和各種設定，包括你設的隱藏地點。\n看不到：API 設定裡的金鑰、圖片和聲音的內容。收回的訊息只看得到「已收回」。\n他每翻一輪，多一次 API。\n關掉這個，「查手機」還是看得到你的聊天，要另外關。";
        }
        if (id === TOOLBOX_MANAGEMENT_CAPABILITY_ID) {
            return "打開後，他可以自己做新工具，也能改、關掉、刪掉他自己做的。你做的和內建的，他動不了。\n他做的工具能連網，也能跑程式。跑程式時讀得到小手機裡的所有資料，本地資料庫關掉也擋不住。\n他每用一輪，多一次 API。";
        }
        return "打開後，他聊天時需要就會用。\n他每用一輪，多一次 API。";
    }

    function openEdit<T extends { id: string }>(item: T, setId: (id: string) => void, setDraft: (draft: T) => void) {
        editOriginalRef.current = cloneJson(item);
        setDraft(cloneJson(item));
        setId(item.id);
    }
    // 存檔時重新讀最新清單，只換掉這一筆
    function commitEdit<T extends { id: string; updatedAt?: number }>(load: () => T[], persist: (items: T[]) => void, draft: T) {
        persist(mergeDraftIntoList(load(), editOriginalRef.current as T, draft, Date.now()));
    }

    /** 內建的工作流程每次都用 App 裡的內容，改了留不住，要先說 */
    function editedText(draft: { name: string; description: string }): boolean {
        const original = editOriginalRef.current as { name: string; description: string } | null;
        return Boolean(original) && (original!.name !== draft.name || original!.description !== draft.description);
    }
    function builtInNotice() {
        setMcpNotice({ title: "內建的不能改", message: "內建工作流程只能開關，名稱和描述改了不會留下。按「取消」離開。", error: true });
    }

    function closeRestPackage(save: boolean) {
        if (save && draftRestPackage) commitEdit(loadRestToolPackages, persistRestPackages, draftRestPackage);
        setDraftRestPackage(null);
        setEditRestPackageId(null);
    }
    function closeRestTool(save: boolean) {
        if (save && draftRest) {
            if (!draftRest.builtIn && !draftRest.endpoint.trim()) {
                setMcpNotice({ title: "還沒填介面地址", message: "沒有網址的工具用不了，填好再按「完成」。", error: true });
                return;
            }
            const problem = draftRest.builtIn ? null : parameterSchemaProblem(draftRest.parameterSchema);
            if (problem) {
                setMcpNotice({ title: "還不能儲存", message: problem, error: true });
                return;
            }
            commitEdit(loadRestTools, persistRest, draftRest);
        }
        setDraftRest(null);
        setEditRestId(null);
    }
    function closeCompositePackage(save: boolean) {
        if (save && draftCompositePackage?.builtIn && editedText(draftCompositePackage)) return builtInNotice();
        if (save && draftCompositePackage) commitEdit(loadCompositeToolPackages, persistCompositePackages, draftCompositePackage);
        setDraftCompositePackage(null);
        setEditCompositePackageId(null);
    }
    function closeCompositeTool(save: boolean) {
        if (save && draftComposite) {
            if (draftComposite.builtIn && editedText(draftComposite)) return builtInNotice();
            const problem = parameterSchemaProblem(draftComposite.parameterSchema);
            if (problem) {
                setMcpNotice({ title: "還不能儲存", message: problem, error: true });
                return;
            }
            commitEdit(loadCompositeTools, persistComposite, draftComposite);
        }
        setDraftComposite(null);
        setEditCompositeId(null);
    }
    function closeMcp(save: boolean) {
        if (save && draftMcp && !draftMcp.url.trim()) {
            setMcpNotice({ title: "還沒填伺服器 URL", message: "沒有網址的 MCP 工具用不了，填好再按「完成」。", error: true });
            return;
        }
        if (save) newMcpAuthRef.current = null;
        if (save && draftMcp) commitEdit(loadMcpServers, persistMcp, draftMcp);
        else setMcpServers(loadMcpServers()); // 權杖可能在視窗開著時續期過
        setDraftMcp(null);
        setEditMcpId(null);
    }
    function closeInternal(save: boolean) {
        if (save && draftInternal) commitEdit(loadInternalCapabilities, persistInternal, draftInternal);
        setDraftInternal(null);
        setEditInternalId(null);
    }

    function addRestPackage() {
        setDraftRestPackage(createRestToolPackage("新工具套件"));
    }
    function confirmDraftRestPackage() {
        if (!draftRestPackage) return;
        persistRestPackages([draftRestPackage, ...loadRestToolPackages()]);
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
        if (!draftRest.endpoint.trim()) {
            setMcpNotice({ title: "還沒填介面地址", message: "沒有網址的工具用不了，填好再按「建立」。", error: true });
            return;
        }
        const problem = parameterSchemaProblem(draftRest.parameterSchema);
        if (problem) {
            setMcpNotice({ title: "還不能建立", message: problem, error: true });
            return;
        }
        persistRest([draftRest, ...loadRestTools()]);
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
        persistCompositePackages([draftCompositePackage, ...loadCompositeToolPackages()]);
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
        const problem = parameterSchemaProblem(draftComposite.parameterSchema);
        if (problem) {
            setMcpNotice({ title: "還不能建立", message: problem, error: true });
            return;
        }
        persistComposite([draftComposite, ...loadCompositeTools()]);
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
        if (!draftMcp.url.trim()) {
            setMcpNotice({ title: "還沒填伺服器 URL", message: "沒有網址的 MCP 工具用不了，填好再按「建立」。", error: true });
            return;
        }
        persistMcp([draftMcp, ...loadMcpServers()]);
        setDraftMcp(null);
    }
    function cancelDraftMcp() {
        setDraftMcp(null);
    }

    // 刪套件會連裡面的子工具一起刪，先說有幾個
    const deletingChildren = confirmDeleteType === "restPackage" ? restTools.filter(t => t.packageId === confirmDeleteId).length
        : confirmDeleteType === "compositePackage" ? compositeTools.filter(t => t.packageId === confirmDeleteId).length : 0;
    function handleConfirmDelete() {
        if (!confirmDeleteId) return;
        if (confirmDeleteType === "rest") {
            persistRest(loadRestTools().filter(t => t.id !== confirmDeleteId));
            if (editRestId === confirmDeleteId) setEditRestId(null);
        } else if (confirmDeleteType === "restPackage") {
            persistRestPackages(loadRestToolPackages().filter(pkg => pkg.id !== confirmDeleteId));
            persistRest(loadRestTools().filter(t => t.packageId !== confirmDeleteId));
            if (editRestPackageId === confirmDeleteId) setEditRestPackageId(null);
            if (editRestId && restTools.find(t => t.id === editRestId)?.packageId === confirmDeleteId) setEditRestId(null);
        } else if (confirmDeleteType === "composite") {
            persistComposite(loadCompositeTools().filter(t => t.id !== confirmDeleteId));
            if (editCompositeId === confirmDeleteId) setEditCompositeId(null);
        } else if (confirmDeleteType === "compositePackage") {
            persistCompositePackages(loadCompositeToolPackages().filter(pkg => pkg.id !== confirmDeleteId));
            persistComposite(loadCompositeTools().filter(t => t.packageId !== confirmDeleteId));
            if (editCompositePackageId === confirmDeleteId) setEditCompositePackageId(null);
            if (editCompositeId && compositeTools.find(t => t.id === editCompositeId)?.packageId === confirmDeleteId) setEditCompositeId(null);
        } else {
            persistMcp(loadMcpServers().filter(s => s.id !== confirmDeleteId));
            if (editMcpId === confirmDeleteId) setEditMcpId(null);
        }
        setConfirmDeleteId(null);
    }

    async function handleDiscover(server: McpServerConfig) {
        if (!server.url.trim()) return;
        setIsDiscovering(true);
        try {
            const tools = await discoverMcpTools(server.url, server);
            // 結果先放草稿，按「建立／完成」才寫入；視窗已經關掉就丟掉
            setDraftMcp(prev => prev?.id === server.id && prev.url === server.url && prev.accessToken === server.accessToken ? { ...prev, discoveredTools: tools } : prev);
        } catch (e) {
            setMcpNotice({ title: "發現工具失敗", message: e instanceof Error ? explainMcpDiscoverError(e.message) : "發現失敗", error: true });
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

            // 讀檔要一會兒：照最新存著的接，這中間改過的不蓋回去
            const restPackages = loadRestToolPackages(), restTools = loadRestTools(), compositePackages = loadCompositeToolPackages(), compositeTools = loadCompositeTools(), mcpServers = loadMcpServers();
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

            /** 每個匯入工具的新編號 → 新名字：步驟有指定編號時照編號改名 */
            const newNameById = new Map<string, string>();
            const nextRestTools = importedRestTools.map(tool => {
                const id = createImportedToolId("rest");
                if (!restToolIdMap.has(tool.id)) restToolIdMap.set(tool.id, id);
                const name = uniqueImportedName(tool.name, existingRestToolNames);
                if (!restToolNameMap.has(tool.name)) restToolNameMap.set(tool.name, name);
                newNameById.set(id, name);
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

            // 檔案裡有兩個同名或同編號的：各給各的，不共用
            const compositeSlots = importedCompositeTools.map(tool => {
                const id = createImportedToolId("composite");
                if (!compositeToolIdMap.has(tool.id)) compositeToolIdMap.set(tool.id, id);
                const name = uniqueImportedName(tool.name, existingCompositeToolNames);
                if (!compositeToolNameMap.has(tool.name)) compositeToolNameMap.set(tool.name, name);
                newNameById.set(id, name);
                return { id, name };
            });

            const nextCompositeTools = importedCompositeTools.map((tool, slot) => {
                const { id, name } = compositeSlots[slot];
                return {
                    ...cloneJson(tool),
                    id,
                    packageId: tool.packageId ? compositePackageIdMap.get(tool.packageId) : undefined,
                    name,
                    steps: (Array.isArray(tool.steps) ? tool.steps : []).map(step => {
                        const nextStep = cloneJson(step);
                        // 內建能力、MCP 的動作名稱是固定的，不跟著匯入的同名工具改
                        const kind = nextStep.toolType || "auto";
                        const named = kind === "internal" || kind === "mcp" ? undefined
                            : (nextStep.toolId ? newNameById.get(restToolIdMap.get(nextStep.toolId) || compositeToolIdMap.get(nextStep.toolId) || "") : undefined)
                                || (kind !== "composite" ? restToolNameMap.get(nextStep.toolName ?? "") : undefined)
                                || (kind !== "rest" ? compositeToolNameMap.get(nextStep.toolName ?? "") : undefined);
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
                        if (nextStep.toolName && named) nextStep.toolName = named;
                        return nextStep;
                    }),
                    enabled: tool.enabled !== false,
                    builtIn: false,
                    createdBy: tool.createdBy || "user",
                    createdAt: now,
                    updatedAt: now,
                };
            });

            if (nextRestPackages.length) persistRestPackages([...nextRestPackages, ...restPackages]);
            if (nextRestTools.length) persistRest([...nextRestTools, ...restTools]);
            if (nextMcpServers.length) persistMcp([...nextMcpServers, ...mcpServers]);
            if (nextCompositePackages.length) persistCompositePackages([...nextCompositePackages, ...compositePackages]);
            if (nextCompositeTools.length) persistComposite([...nextCompositeTools, ...compositeTools]);

            const count = nextRestPackages.length + nextRestTools.length + nextCompositePackages.length + nextCompositeTools.length + nextMcpServers.length;
            setToolboxImportMessage(`匯入完成：共匯入 ${count} 個工具設定。`);
        } catch (error) {
            if (error instanceof SyntaxError) console.warn("[Toolbox] import parse failed:", error);
            setToolboxImportError(error instanceof SyntaxError
                ? "這個檔案的 JSON 格式不完整或壞掉了，讀不出來。請重新匯出一份再匯入。"
                : error instanceof Error ? error.message : "匯入失敗。");
        } finally {
            event.target.value = "";
        }
    }

    useEffect(() => {
        setSubpageRightAction("toolbox", (
            <HeaderAction label="工具選單" icon={MoreHorizontal} items={[
                { label: "匯入工具", icon: Upload, onSelect: () => importFileRef.current?.click() },
                { label: "匯出工具", icon: Download, onSelect: openExportDialog },
            ]} />
        ));
        return () => setSubpageRightAction("toolbox", null);
    }, [setSubpageRightAction, restPackages, restTools, compositePackages, compositeTools, mcpServers]);

    const editRestPackage = draftRestPackage;
    const isNewRestPackage = !!draftRestPackage && !editRestPackageId;
    const editRest = draftRest;
    const isNewRest = !!draftRest && !editRestId;
    const editCompositePackage = draftCompositePackage;
    const isNewCompositePackage = !!draftCompositePackage && !editCompositePackageId;
    const editComposite = draftComposite;
    const isNewComposite = !!draftComposite && !editCompositeId;
    const editMcp = draftMcp;
    const isNewMcp = !!draftMcp && !editMcpId;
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
        <div className="flex flex-col gap-[14px] h-full">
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
                    <span className="menu-desc !mt-0 !whitespace-normal">每則訊息最多進行幾輪工具呼叫（每輪一次模型請求，輪內次數不限）。要連續處理的任務（如角色電腦跑命令）可調高</span>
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
            <section className="settings-section">
            <div className="settings-section-head">
                <p className="settings-menu-section-title">工具</p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => addRestTool()}
                        className="settings-pill shrink-0"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        <span>新增單件</span>
                    </button>
                    <button
                        type="button"
                        onClick={addRestPackage}
                        className="settings-pill is-primary shrink-0"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        新增套件
                    </button>
                </div>
            </div>

            {restTools.length === 0 && restPackages.length === 0 ? (
                <div className="ui-empty-compact mt-2">
                    <div className="ui-icon-circle"><Wrench size={24} /></div>
                    <span className="menu-label">沒有工具</span>
                    <span className="menu-desc max-w-[240px]">可以建立單件 REST 工具，也可以建立套件後新增多個子工具。</span>
                </div>
            ) : (
                <div className="flex flex-col gap-2">
                    {singleRestTools.map(t => (
                        <div key={t.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => openEdit(t, setEditRestId, setDraftRest)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-[6px] min-w-0">
                                        <span className="menu-label truncate min-w-0">{show(t.name)}</span>
                                        {t.builtIn && <span className="ui-badge shrink-0" data-variant="success">內建</span>}
                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                    </div>
                                    <span className="menu-desc !mt-0 truncate">{PLAIN_TOOL_DESC[t.id] ?? (show(t.description) || "未設定")}</span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                {!t.builtIn && (
                                    <RowMenu title={show(t.name) || "未命名"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(t, setEditRestId, setDraftRest) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(t.id); setConfirmDeleteType("rest"); } }]} />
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
                                    <button onClick={() => openEdit(pkg, setEditRestPackageId, setDraftRestPackage)}
                                        className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                                            <div className="flex items-center gap-[6px] min-w-0">
                                                <span className="menu-label truncate min-w-0">{show(pkg.name)}</span>
                                                {pkg.builtIn && <span className="ui-badge shrink-0" data-variant="success">內建</span>}
                                                <span className="ui-badge shrink-0" aria-label={`${children.length} 個子工具`}>{children.length} 個</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{show(pkg.description) || "未設定"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        {!pkg.builtIn && <RowMenu title={show(pkg.name) || "未命名"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(pkg, setEditRestPackageId, setDraftRestPackage) }, { label: "新增子工具", icon: Plus, run: () => addRestTool(pkg.id) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(pkg.id); setConfirmDeleteType("restPackage"); } }]} />}
                                        <Toggle checked={pkg.enabled} onChange={v => updateRestPackage(pkg.id, { enabled: v })} />
                                    </div>
                                </div>

                                <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-input-border)] pl-3">
                                    {children.length === 0 ? (
                                        <div className="ui-group-card py-2">
                                            <span className="menu-desc !mt-0">還沒有子工具</span>
                                        </div>
                                    ) : children.map(t => (
                                        <div key={t.id} className="ui-group-card !flex-row !items-center py-2">
                                            <button onClick={() => openEdit(t, setEditRestId, setDraftRest)}
                                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden">
                                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                    <div className="flex items-center gap-[6px] min-w-0">
                                                        <span className="menu-label truncate min-w-0">{show(t.name)}</span>
                                                        {t.builtIn && <span className="ui-badge shrink-0" data-variant="success">內建</span>}
                                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                    </div>
                                                    <span className="menu-desc !mt-0 truncate">{PLAIN_TOOL_DESC[t.id] ?? (show(t.description) || "未設定")}</span>
                                                </div>
                                            </button>
                                            <div className="flex items-center gap-3 shrink-0">
                                                {!t.builtIn && (
                                                    <RowMenu title={show(t.name) || "未命名"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(t, setEditRestId, setDraftRest) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(t.id); setConfirmDeleteType("rest"); } }]} />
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
            </section>

            {/* Workflows */}
            <section className="settings-section">
            <div className="settings-section-head">
                <p className="settings-menu-section-title">工作流程</p>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={() => addCompositeTool()}
                        className="settings-pill shrink-0"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        <span>新增單件</span>
                    </button>
                    <button
                        type="button"
                        onClick={addCompositePackage}
                        className="settings-pill is-primary shrink-0"
                    >
                        <Plus size={15} strokeWidth={1.8} />
                        新增套件
                    </button>
                </div>
            </div>

            {compositeTools.length === 0 && compositePackages.length === 0 ? (
                <div className="ui-empty-compact mt-2"><span className="menu-desc">還沒有工作流程</span></div>
            ) : (
                <div className="flex flex-col gap-2">
                    {singleCompositeTools.map(t => (
                        <div key={t.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => openEdit(t, setEditCompositeId, setDraftComposite)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <div className="flex items-center gap-[6px] min-w-0">
                                        <span className="menu-label truncate min-w-0">{show(t.name)}</span>
                                        {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                        <span className="ui-badge shrink-0">{t.steps.length} 步</span>
                                    </div>
                                    <span className="menu-desc !mt-0 truncate">{PLAIN_TOOL_DESC[t.id] ?? (show(t.description) || "未設定")}</span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                {!t.builtIn && (
                                    <RowMenu title={show(t.name) || "未命名"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(t, setEditCompositeId, setDraftComposite) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(t.id); setConfirmDeleteType("composite"); } }]} />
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
                                                <span className="menu-label truncate min-w-0">{show(pkg.name)}</span>
                                                {pkg.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                <span className="ui-badge shrink-0" aria-label={`${children.length} 個組合工具`}>{children.length} 個</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{show(pkg.description) || "未設定"}</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        {pkg.builtIn
                                            ? <button type="button" onClick={() => openEdit(pkg, setEditCompositePackageId, setDraftCompositePackage)} className="ui-row-menu" data-variant="muted" aria-label="編輯組合套件"><Pencil size={17} strokeWidth={1.6} /></button>
                                            : <RowMenu title={show(pkg.name) || "未命名"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(pkg, setEditCompositePackageId, setDraftCompositePackage) }, { label: "新增組合工具", icon: Plus, run: () => addCompositeTool(pkg.id) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(pkg.id); setConfirmDeleteType("compositePackage"); } }]} />}
                                        <Toggle checked={pkg.enabled} onChange={v => updateCompositePackage(pkg.id, { enabled: v })} />
                                    </div>
                                </div>

                                {isExpanded && (
                                    <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-input-border)] pl-3">
                                        {children.length === 0 ? (
                                            <div className="ui-group-card py-2">
                                                <span className="menu-desc !mt-0">還沒有組合工具</span>
                                            </div>
                                        ) : children.map(t => (
                                            <div key={t.id} className="ui-group-card !flex-row !items-center py-2">
                                                <button onClick={() => openEdit(t, setEditCompositeId, setDraftComposite)}
                                                    className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden">
                                                    <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                        <div className="flex items-center gap-[6px] min-w-0">
                                                            <span className="menu-label truncate min-w-0">{show(t.name)}</span>
                                                            {t.createdBy === "ai" && <span className="ui-badge shrink-0">AI</span>}
                                                            <span className="ui-badge shrink-0">{t.steps.length} 步</span>
                                                        </div>
                                                        <span className="menu-desc !mt-0 truncate">{PLAIN_TOOL_DESC[t.id] ?? (show(t.description) || "未設定")}</span>
                                                    </div>
                                                </button>
                                                <div className="flex items-center gap-3 shrink-0">
                                                    {!t.builtIn && (
                                                        <RowMenu title={show(t.name) || "未命名"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(t, setEditCompositeId, setDraftComposite) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(t.id); setConfirmDeleteType("composite"); } }]} />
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
            </section>

            {/* Internal Capabilities */}
            <section className="settings-section">
            <div className="settings-section-head">
                <p className="settings-menu-section-title">內建能力</p>
            </div>
            <span className="menu-desc">開著不會多花；他真的用到工具的那則回覆，每用一輪多一次 API。</span>

            <div className="flex flex-col gap-2">
                {/* 角色電腦的開關收進 設定 → 角色電腦，與小坊的開關放在一處 */}
                {/* 寫入記憶搬到 記憶設定 → 自動整理（聊天時當場記住） */}
                {internalCapabilities.filter(item => item.id !== AGENT_COMPUTER_CAPABILITY_ID && item.id !== MEMORY_WRITE_CAPABILITY_ID && (NOTE_WALL_UI_ENABLED || item.id !== NOTE_WALL_CAPABILITY_ID)).map(item => {
                    const summary = (
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <div className="flex items-center gap-[6px] min-w-0">
                                <span className="menu-label truncate min-w-0">{show(item.name)}</span>
                                <span className="ui-badge shrink-0">內建</span>
                            </div>
                            <span className="menu-desc !mt-0 !whitespace-normal">{PLAIN_TOOL_DESC[item.id] ?? show(item.description)}</span>
                        </div>
                    );

                    return (
                        <div key={item.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => openEdit(item, setEditInternalId, setDraftInternal)}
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
            </section>

            {/* Custom APP Tools */}
            <section className="settings-section">
            <div className="settings-section-head">
                <p className="settings-menu-section-title">自訂 App 工具</p>
            </div>

            {customAppTools.length === 0 ? (
                <div className="ui-empty-compact mt-2">
                    <span className="menu-desc">還沒有共用給聊天和其他 App 的自訂 App 工具</span>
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
                                                <span className="menu-label truncate min-w-0">{show(first.name)}</span>
                                                <span className="ui-badge shrink-0">App</span>
                                                <span className="ui-badge shrink-0">{first.appName}</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{show(first.description) || "來自自訂 App 的聊天工具"}</span>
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
                                                <span className="ui-badge shrink-0">App</span>
                                                <span className="ui-badge shrink-0" aria-label={`${group.length} 個子工具`}>{group.length} 個</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">來自「{first.appName}」的自訂 App 工具套件</span>
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-3 shrink-0">
                                        <Toggle checked={groupEnabled} onChange={v => void updateCustomAppToolGroupEnabled(group, v)} />
                                    </div>
                                </div>
                                {isExpanded && (
                                <div className="ml-3 flex flex-col gap-1.5 border-l border-[var(--c-input-border)] pl-3">
                                    {group.map(tool => (
                                        <div key={customAppToolKey(tool)} className="ui-group-card !flex-row !items-center py-2">
                                            <button
                                                type="button"
                                                onClick={() => setEditCustomAppToolKey(customAppToolKey(tool))}
                                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-1 px-0 text-left flex items-center gap-2 overflow-hidden"
                                            >
                                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                                    <div className="flex items-center gap-[6px] min-w-0">
                                                        <span className="menu-label truncate min-w-0">{show(tool.name)}</span>
                                                        <span className="ui-badge shrink-0">{customAppToolVisibilityLabel(tool)}</span>
                                                    </div>
                                                    <span className="menu-desc !mt-0 truncate">{show(tool.description) || "未設定描述"}</span>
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
            </section>

            {/* MCP Servers */}
            <section className="settings-section">
            <div className="settings-section-head">
                <p className="settings-menu-section-title">MCP 伺服器</p>
                <button
                    onClick={addMcpServer}
                    className="settings-pill is-primary shrink-0"
                >
                    <Plus size={15} strokeWidth={1.8} />
                    新增 MCP 工具
                </button>
            </div>

            {mcpServers.length === 0 ? (
                <div className="ui-empty-compact mt-2"><span className="menu-desc">還沒有 MCP 伺服器</span></div>
            ) : (
                <div className="flex flex-col gap-2">
                    {mcpServers.map(s => (
                        <div key={s.id} className="ui-group-card !flex-row !items-center">
                            <button onClick={() => openEdit(s, setEditMcpId, setDraftMcp)}
                                className="flex-1 min-w-0 bg-none border-none cursor-pointer py-2 px-0 text-left flex items-center gap-2 overflow-hidden">
                                <div className="flex-1 flex flex-col gap-1 min-w-0">
                                    <span className="menu-label truncate min-w-0">{s.name}</span>
                                    <span className="menu-desc !mt-0 truncate">
                                        {s.description || (s.discoveredTools ? `${s.discoveredTools.length} 個工具` : s.url ? "已設定" : "未設定")}
                                    </span>
                                </div>
                            </button>
                            <div className="flex items-center gap-3 shrink-0">
                                <RowMenu title={s.name || "MCP 伺服器"} items={[{ label: "編輯", icon: Pencil, run: () => openEdit(s, setEditMcpId, setDraftMcp) }, { label: "刪除", icon: Trash2, run: () => { setConfirmDeleteId(s.id); setConfirmDeleteType("mcp"); } }]} />
                                <Toggle checked={s.enabled} onChange={v => updateMcpServer(s.id, { enabled: v })} />
                            </div>
                        </div>
                    ))}
                </div>
            )}
            </section>

            {/* ── REST package edit modal ── */}
            {editRestPackage && (() => {
                const setP = (updates: Partial<RestToolPackageConfig>) => {
                    setDraftRestPackage(prev => prev ? { ...prev, ...updates } : prev);
                };
                const onConfirm = () => { if (isNewRestPackage) confirmDraftRestPackage(); else closeRestPackage(true); };
                const onCancel = () => { if (isNewRestPackage) cancelDraftRestPackage(); else closeRestPackage(false); };
                const title = editRestPackage.builtIn ? show(editRestPackage.name) : (isNewRestPackage ? "新增工具套件" : "編輯工具套件");
                const childCount = restTools.filter(t => t.packageId === editRestPackage.id).length;

                if (editRestPackage.builtIn) {
                    return (
                        <ContentDialog title={title} confirmLabel="完成" onConfirm={onConfirm} onCancel={onCancel}>
                            <div className="flex flex-col gap-3">
                                <span className="menu-desc">{show(editRestPackage.description)}</span>
                                <span className="menu-desc">目前包含 {childCount} 個內建 REST 子工具。</span>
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
                                <Input value={editRestPackage.description} placeholder="例：搜尋、讀取和整理網頁內容" onChange={e => setP({ description: e.target.value })} />
                            </div>
                            {!isNewRestPackage && (
                                <div className="ui-group-card">
                                    <span className="menu-label">子工具</span>
                                    <span className="menu-desc !mt-0">目前包含 {childCount} 個 REST 子工具。</span>
                                    <button className="ui-link-btn self-start flex items-center gap-1" onClick={() => {
                                        closeRestPackage(true);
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
                // 只改草稿
                const setR = (updates: Partial<RestToolConfig>) => {
                    setDraftRest(prev => prev ? { ...prev, ...updates } : prev);
                };
                const onConfirm = () => { if (isNewRest) confirmDraftRest(); else closeRestTool(true); };
                const onCancel = () => { if (isNewRest) cancelDraftRest(); else closeRestTool(false); };
                const title = editRest.builtIn ? show(editRest.name) : (isNewRest ? "新增工具" : "編輯工具");

                if (editRest.builtIn) {
                    // Only tools that carry a key in fixedParams (weather/search) need an
                    // API Key field; keyless tools like 檢視網頁 (Jina Reader) don't.
                    const apiKeyField = Object.keys(editRest.fixedParams || {})[0];
                    return (
                        <ContentDialog title={title} confirmLabel="完成" onConfirm={onConfirm} onCancel={onCancel}>
                            <div className="flex flex-col gap-3">
                                <span className="menu-desc">{PLAIN_TOOL_DESC[editRest.id] ?? show(editRest.description)}</span>
                                {apiKeyField && (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">API Key</label>
                                    <Input type="password" value={editRest.fixedParams?.[apiKeyField] ?? ""} placeholder="填入你的 API Key"
                                        onChange={e => setR({ fixedParams: { ...editRest.fixedParams, [apiKeyField]: e.target.value } })} />
                                </div>
                                )}
                                {editRest.id !== "builtin_web_search" && editRest.id !== "builtin_web_reader" && (
                                <div className="flex items-center justify-between gap-3">
                                    <span className="menu-desc">直連模式（跳過伺服器代理，無超時限制）</span>
                                    <Toggle checked={editRest.directFetch ?? true} onChange={c => setR({ directFetch: c })} />
                                </div>
                                )}
                                {(editRest.id === "builtin_web_search" || editRest.id === "builtin_web_reader") && (
                                    <span className="menu-desc ml-1">免 API Key，經伺服器代理抓取；被登入牆擋下時角色會誠實說看不到。</span>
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
                                <span className="menu-desc">直連模式（跳過伺服器代理，無超時限制）</span>
                                <Toggle checked={editRest.directFetch ?? true} onChange={c => setR({ directFetch: c })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">固定參數（API Key 等，不暴露給 AI）</label>
                                <FixedParamsEditor params={editRest.fixedParams || {}} onChange={fp => setR({ fixedParams: fp })} />
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">標頭（可選）</label>
                                <FixedParamsEditor params={editRest.headers || {}} onChange={h => setR({ headers: h })}
                                    keyPlaceholder="Header 名" valuePlaceholder="Header 值" />
                                <span className="menu-desc ml-1">介面地址支援 {"{{參數名}}"} 轉義插入、{"{{{參數名}}}"} 原樣插入；標頭支援 {"{{參數名}}"}。</span>
                            </div>
                            {editRest.method === "POST" && (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">請求內容範本（JSON，可選）</label>
                                    <Textarea
                                        className="font-mono ts-11"
                                        rows={5}
                                        value={editRest.bodyTemplate || ""}
                                        placeholder={`{\n  "input": "{{text}}",\n  "options": {\n    "tone": "{{style}}"\n  }\n}`}
                                        onChange={e => setR({ bodyTemplate: e.target.value })}
                                    />
                                    <span className="menu-desc ml-1">留空時沿用舊邏輯：把 AI 參數和固定參數合併後直接作為 POST JSON。</span>
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">AI 參數定義（JSON Schema）</label>
                                <Textarea className="font-mono ts-11" rows={4} value={editRest.parameterSchema}
                                    onChange={e => setR({ parameterSchema: e.target.value })} />
                                {parameterSchemaProblem(editRest.parameterSchema) && (
                                    <span className="menu-desc ml-1 text-[var(--c-danger)]">{parameterSchemaProblem(editRest.parameterSchema)}</span>
                                )}
                            </div>
                        </div>
                    </ContentDialog>
                );
            })()}

            {/* ── Composite package edit modal ── */}
            {editCompositePackage && (() => {
                const setP = (updates: Partial<CompositeToolPackageConfig>) => {
                    setDraftCompositePackage(prev => prev ? { ...prev, ...updates } : prev);
                };
                const onConfirm = () => { if (isNewCompositePackage) confirmDraftCompositePackage(); else closeCompositePackage(true); };
                const onCancel = () => { if (isNewCompositePackage) cancelDraftCompositePackage(); else closeCompositePackage(false); };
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
                                <Input value={editCompositePackage.description} placeholder="例：網頁研究、聯絡人整理、日程檢查" onChange={e => setP({ description: e.target.value })} />
                            </div>
                            {!isNewCompositePackage && (
                                <div className="ui-group-card">
                                    <span className="menu-label">組合工具</span>
                                    <span className="menu-desc !mt-0">目前包含 {childCount} 個組合工具。</span>
                                    <button className="ui-link-btn self-start flex items-center gap-1" onClick={() => {
                                        closeCompositePackage(true);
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
                    setDraftComposite(prev => prev ? { ...prev, ...updates } : prev);
                };
                const onConfirm = () => { if (isNewComposite) confirmDraftComposite(); else closeCompositeTool(true); };
                const onCancel = () => { if (isNewComposite) cancelDraftComposite(); else closeCompositeTool(false); };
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
                                    <label className="menu-desc ml-1">所屬工作流程</label>
                                    <div className="ui-group-card py-2">
                                        <span className="menu-label">{parentCompositePackage?.name || "內建工作流程"}</span>
                                        <span className="menu-desc !mt-0">內建工作流程的子工具，所屬套件不可修改。</span>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-1">
                                    <label className="menu-desc ml-1">所屬工作流程</label>
                                    <Select value={editComposite.packageId || ""} onChange={e => setC({ packageId: e.target.value || undefined })}>
                                        <option value="">不放入工作流程（單件組合工具）</option>
                                        {compositePackages.filter(pkg => !pkg.builtIn).map(pkg => (
                                            <option key={pkg.id} value={pkg.id}>{pkg.name}</option>
                                        ))}
                                    </Select>
                                </div>
                            )}
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">AI 參數定義（JSON Schema）</label>
                                <Textarea className="font-mono ts-11" rows={4} value={editComposite.parameterSchema}
                                    onChange={e => setC({ parameterSchema: e.target.value })} />
                                {parameterSchemaProblem(editComposite.parameterSchema) && (
                                    <span className="menu-desc ml-1 text-[var(--c-danger)]">{parameterSchemaProblem(editComposite.parameterSchema)}</span>
                                )}
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">執行步驟</label>
                                <CompositeStepsEditor steps={editComposite.steps} onChange={steps => setC({ steps })} />
                                <span className="menu-desc ml-1">參數範本支援 {"{{input.xxx}}"}、{"{{last.data}}"}、{"{{steps.名稱.data}}"}；如果結果是 JSON，也可用 {"{{steps.名稱.json}}"}。</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">最後回傳的範本（可選）</label>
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
                    title={show(editCustomAppTool.name)}
                    confirmLabel="完成"
                    onConfirm={() => setEditCustomAppToolKey(null)}
                    onCancel={() => setEditCustomAppToolKey(null)}
                >
                    <div className="flex flex-col gap-3">
                        <div className="ui-group-card">
                            <span className="menu-label">來源 App</span>
                            <span className="menu-desc !mt-0">{editCustomAppTool.appName}</span>
                        </div>
                        <div className="ui-group-card">
                            <span className="menu-label">使用範圍</span>
                            <span className="menu-desc !mt-0">{customAppToolVisibilityLabel(editCustomAppTool)}給普通聊天和其他 App</span>
                        </div>
                        {editCustomAppTool.description && (
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">功能描述</label>
                                <div className="ui-group-card py-2">
                                    <span className="menu-desc !mt-0 whitespace-pre-wrap">{show(editCustomAppTool.description)}</span>
                                </div>
                            </div>
                        )}
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">執行代號</label>
                            <div className="ui-group-card py-2">
                                <span className="menu-label">{editCustomAppTool.handler || editCustomAppTool.id}</span>
                                <span className="menu-desc !mt-0">由自訂 App 頁面註冊並執行，工具箱不直接編輯。</span>
                            </div>
                        </div>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">AI 參數定義</label>
                            <pre className="ui-group-card max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-[length:var(--type-note)] leading-relaxed">
                                {JSON.stringify(editCustomAppTool.parameterSchema || { type: "object", properties: {} }, null, 2)}
                            </pre>
                        </div>
                    </div>
                </ContentDialog>
            )}

            {/* ── MCP server edit modal ── */}
            {editMcp && (() => {
                const setM = (updates: Partial<McpServerConfig>) => {
                    setDraftMcp(prev => prev ? { ...prev, ...updates } : prev);
                };
                const hasAuthHeader = (headers?: Record<string, string>) =>
                    Object.keys(headers || {}).some(k => k.trim().toLowerCase() === "authorization");
                // Token 會覆蓋請求頭裡的 Authorization——在衝突剛形成時彈一次提醒，不在頁面常駐
                const noticeTokenOverridesHeader = () => setMcpNotice({
                    title: "標頭 Authorization 將被忽略",
                    message: "「存取 Token」和標頭 Authorization 同時設定時，以 Token 欄為準，標頭裡的 Authorization 不會發送。建議只保留一處。",
                    error: true,
                });
                const onConfirm = () => { if (isNewMcp) confirmDraftMcp(); else closeMcp(true); };
                const onCancel = () => { if (isNewMcp) cancelDraftMcp(); else closeMcp(false); };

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
                                    placeholder="例：查天氣、找餐廳、排行程"
                                    onChange={e => setM({ description: e.target.value })}
                                />
                                <span className="menu-desc ml-1">這段描述會和 MCP 名稱一起發給 AI，具體工具列表不會預先塞進對話內容。</span>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">存取 Token（可選）</label>
                                <Input
                                    type="password"
                                    value={editMcp.accessToken || ""}
                                    placeholder="需要驗證的 MCP 填這裡，會作為 Bearer Token 傳送"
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
                                <label className="menu-desc ml-1">標頭（可選）</label>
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
                                    <div className="modal-footer !p-0 mt-3">
                                        <button className="ui-btn ui-btn-outline" onClick={async () => {
                                            setIsAuthorizing(true);
                                            const targetMcp = cloneJson(editMcp);
                                            if (isNewMcp) {
                                                persistMcp([targetMcp, ...loadMcpServers()]);
                                                newMcpAuthRef.current = targetMcp.id;
                                                editOriginalRef.current = cloneJson(targetMcp);
                                                setEditMcpId(targetMcp.id);
                                            }
                                            const tokenBefore = targetMcp.accessToken;
                                            const r = await startMcpOAuth(targetMcp);
                                            setIsAuthorizing(false);
                                            if (r.success && targetMcp.accessToken !== tokenBefore) {
                                                // 授權結果不能等「完成」：權杖已經寫入，對應的網址一起存
                                                persistMcp(loadMcpServers().map(s => s.id === targetMcp.id ? { ...s, url: targetMcp.url } : s));
                                                const authorized = pickMcpOAuthFields(targetMcp);
                                                const original = editOriginalRef.current as McpServerConfig | null;
                                                if (original?.id === targetMcp.id) {
                                                    editOriginalRef.current = { ...original, ...authorized, url: targetMcp.url };
                                                }
                                                setDraftMcp(prev => prev?.id === targetMcp.id ? { ...prev, ...authorized } : prev);
                                            } else if (!r.success && newMcpAuthRef.current === targetMcp.id) {
                                                // 還沒按「建立」就先存的那筆：授權沒成功就收回，視窗裡填的留著
                                                persistMcp(loadMcpServers().filter(s => s.id !== targetMcp.id));
                                                setEditMcpId(null);
                                            } else {
                                                setMcpServers(loadMcpServers());
                                            }
                                            newMcpAuthRef.current = null;
                                            if (r.success) {
                                                setMcpNotice({ title: "OAuth 授權成功", message: "已取得存取權杖，可以直接使用該 MCP 伺服器。" });
                                            } else {
                                                setMcpNotice({ title: "OAuth 授權失敗", message: r.error || "授權失敗", error: true });
                                            }
                                        }} disabled={isAuthorizing || !editMcp.url.trim()}>
                                            {isAuthorizing ? "授權中…" : "OAuth 授權"}
                                        </button>
                                        <button className="ui-btn ui-btn-primary" onClick={() => handleDiscover(editMcp)}
                                            disabled={isDiscovering || !editMcp.url.trim()}>
                                            <Search size={14} /> {isDiscovering ? "發現中…" : "發現工具"}
                                        </button>
                                    </div>
                                    {editMcp.accessToken && <span className="menu-desc text-[var(--c-icon-green)]">✓ 已設定 Token</span>}
                                    {editMcp.discoveredTools && editMcp.discoveredTools.length > 0 && (
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">已發現 {editMcp.discoveredTools.length} 個工具</label>
                                            {editMcp.discoveredTools.map((t, i) => (
                                                <div key={i} className="ui-group-card py-2">
                                                    <span className="menu-label">{show(t.name)}</span>
                                                    <span className="menu-desc !mt-0">{show(t.description)}</span>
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
                const capability = draftInternal;
                if (!capability) return null;
                if (isAutoOnlyInternalCapability(capability.id)) {
                    return (
                        <ContentDialog
                            title={show(capability.name)}
                            confirmLabel="我知道了"
                            cancelLabel=""
                            onConfirm={() => closeInternal(false)}
                            onCancel={() => closeInternal(false)}
                        >
                            {getAutoOnlyCapabilityDetail(capability.id).split("\n").map((line, index) => <p key={index} className={`menu-desc text-left leading-relaxed${index ? " !mt-2" : ""}`}>{line}</p>)}
                        </ContentDialog>
                    );
                }
                return (
                    <ContentDialog title={show(capability.name)} confirmLabel="完成" onConfirm={() => closeInternal(true)} onCancel={() => closeInternal(false)}>
                        <div className="flex flex-col gap-3">
                            <span className="menu-desc">{PLAIN_TOOL_DESC[capability.id] ?? show(capability.description)}</span>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">執行模式</label>
                                <Select
                                    value={capability.enabled ? capability.mode : "off"}
                                    onChange={e => setDraftInternal({ ...capability, mode: e.target.value as InternalCapabilityConfig["mode"], enabled: e.target.value !== "off" })}
                                >
                                    <option value="off">關閉</option>
                                    {canAskFirst(capability.id) && <option value="confirm">執行前確認</option>}
                                    <option value="auto">自動執行</option>
                                </Select>
                            </div>
                            <div className="ui-group-card">
                                <span className="menu-label">建議</span>
                                <span className="menu-desc !mt-0">
                                    {!canAskFirst(capability.id)
                                        ? "開啟後，他需要時會直接做，不會先問你。不想讓他用就選「關閉」。"
                                        : "預設使用「執行前確認」。這樣角色可以提出工具請求，但真正落庫前仍由你決定。"}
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
                            <span className="menu-desc !mt-0">選擇要匯出的工具設定。</span>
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
                                <span className="menu-desc">還沒有可匯出的工具。</span>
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
                                                <span className="menu-label truncate min-w-0">{show(entry.label)}</span>
                                                <span className="ui-badge shrink-0">{entry.kind}</span>
                                            </div>
                                            <span className="menu-desc !mt-0 truncate">{show(entry.description)}</span>
                                        </div>
                                    </label>
                                ))}
                            </div>
                        )}
                        <span className="menu-desc !mt-0">匯出套件會自動包含它的子工具；組合工具會一併帶上透過 ID 直接引用的工具。</span>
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
                <ConfirmDialog title="確認刪除？" icon={AlertCircle}
                    message={`${deletingChildren ? `裡面的 ${deletingChildren} 個子工具會一起刪掉。` : ""}刪除後無法恢復。是否繼續？`}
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
        // 刪過中間的步驟後，照數量取名會跟現有的撞在一起
        let number = steps.length + 1;
        while (steps.some(step => step.saveAs === `step${number}`)) number += 1;
        onChange([
            ...steps,
            {
                id: `step_${Date.now()}`,
                toolType: "auto",
                toolName: "",
                argsTemplate: "{}",
                script: "",
                saveAs: `step${number}`,
            },
        ]);
    }

    return (
        <div className="flex flex-col gap-2">
            {steps.map((step, index) => (
                <div key={step.id || index} className="ui-group-card gap-2">
                    <div className="flex items-center justify-between gap-2">
                        <span className="menu-label">步驟 {index + 1}</span>
                        <button onClick={() => remove(index)} className="ui-link-btn toolbox-tap" data-variant="muted" aria-label="刪除"><Trash2 size={13} /></button>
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
                                <option value="script">腳本</option>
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
                                <Input value={step.toolName || ""} placeholder="例：搜尋 / 讀取資料檔案" onChange={e => update(index, { toolName: e.target.value })} />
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
                            <label className="menu-desc ml-1">腳本（支援 await / return）</label>
                            <Textarea
                                className="font-mono ts-11"
                                rows={6}
                                value={step.script || ""}
                                placeholder={`const contacts = JSON.parse(steps.contacts.data);\nreturn contacts.map(item => item.value);`}
                                onChange={e => update(index, { script: e.target.value })}
                            />
                            <span className="menu-desc ml-1">可使用 input、steps、last、args、context，也可以存取 window、localStorage、fetch、document。</span>
                        </div>
                    )}
                    <div className="flex flex-col gap-1">
                        <label className="menu-desc ml-1">參數範本（JSON）</label>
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
    params, onChange, keyPlaceholder = "參數名", valuePlaceholder = "參數值"
}: {
    params: Record<string, string>;
    onChange: (params: Record<string, string>) => void;
    keyPlaceholder?: string;
    valuePlaceholder?: string;
}) {
    // 一列一列記著：兩列名稱打到一樣時，先留在畫面上，不讓其中一列的值不見
    const [{ rows, last }, setRows] = useState<{ rows: [string, string][]; last: number }>(() => ({ rows: Object.entries(params), last: -1 }));
    // 撞名時讓剛改的那列等著，原本就叫這個名字的照存
    const kept = (list: [string, string][], edited: number) => list
        .filter(([key], i) => i !== edited || !list.some((row, j) => j !== i && row[0] === key))
        .filter(([key], i, all) => all.findIndex(row => row[0] === key) === i);
    const same = (list: [string, string][]) => { const got = kept(list, last); return got.length === Object.keys(params).length && got.every(([key, value]) => params[key] === value); };
    const entries = same(rows) ? rows : Object.entries(params);
    const repeated = entries.find(([key], i) => entries.findIndex(row => row[0] === key) !== i)?.[0];
    function commit(next: [string, string][], edited = -1) { setRows({ rows: next, last: edited }); onChange(Object.fromEntries(kept(next, edited))); }
    const update = (at: number, key: string, value: string) => commit(entries.map((row, i) => i === at ? [key, value] : row), at);
    const remove = (at: number) => commit(entries.filter((_, i) => i !== at));

    return (
        <div className="flex flex-col gap-2">
            {entries.map(([key, value], i) => (
                <div key={i} className="flex gap-2 items-center">
                    {/* min-w-0：input 固有最小寬度 ~170px，不放開的話兩個輸入框會把窄彈窗撐出橫向滾動 */}
                    <Input className="flex-1 min-w-0" value={key} placeholder={keyPlaceholder} onChange={e => update(i, e.target.value, value)} />
                    <Input className="flex-[2] min-w-0" value={value} placeholder={valuePlaceholder}
                        type={key.toLowerCase().includes("key") || key.toLowerCase().includes("token") || key.toLowerCase().includes("secret") ? "password" : "text"}
                        onChange={e => update(i, key, e.target.value)} />
                    <button onClick={() => remove(i)} className="ui-link-btn toolbox-tap" data-variant="muted" aria-label="刪除"><Trash2 size={13} /></button>
                </div>
            ))}
            {repeated !== undefined && <span className="menu-desc" role="alert">{repeated ? `「${repeated}」已經有了，剛改的這一列還沒存，換個名稱` : "還有一列沒填名稱，先填好"}</span>}
            <button onClick={() => { if (!entries.some(([key]) => key === "")) commit([...entries, ["", ""]]); }} className="ui-link-btn self-start flex items-center gap-1">
                <Plus size={14} /> 新增
            </button>
        </div>
    );
}
