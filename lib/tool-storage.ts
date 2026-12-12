import type {
    CompositeToolConfig,
    CompositeToolPackageConfig,
    RestToolConfig,
    RestToolPackageConfig,
    McpServerConfig,
    McpDiscoveredTool,
} from "./settings-types";
import {
    findEnabledInternalSubToolDefinition,
    getEnabledInternalCapabilities,
    getInternalCapabilityToolDefinition,
} from "./internal-capability-storage";
import { loadCustomAppToolsForContext, type RegisteredCustomAppExtension } from "./custom-app-sdk-registry";
import type { CustomAppToolDefinition } from "./custom-app-types";
import {
    BUILTIN_PHONE_WORKFLOW_PACKAGE,
    BUILTIN_PHONE_WORKFLOW_PACKAGE_ID,
    BUILTIN_PHONE_WORKFLOWS,
} from "./builtin-phone-workflows";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const REST_TOOLS_KEY = "ai_phone_rest_tools_v1";
const REST_TOOL_PACKAGES_KEY = "ai_phone_rest_tool_packages_v1";
const COMPOSITE_TOOLS_KEY = "ai_phone_composite_tools_v1";
const COMPOSITE_TOOL_PACKAGES_KEY = "ai_phone_composite_tool_packages_v1";
const MCP_SERVERS_KEY = "ai_phone_mcp_servers_v1";
registerKvMigration(REST_TOOLS_KEY);
registerKvMigration(REST_TOOL_PACKAGES_KEY);
registerKvMigration(COMPOSITE_TOOLS_KEY);
registerKvMigration(COMPOSITE_TOOL_PACKAGES_KEY);
registerKvMigration(MCP_SERVERS_KEY);

const LEGACY_AUTO_REST_PACKAGE_IDS = new Set([
    "rest_package_user_default",
    "rest_package_builtin",
    "rest_package_ai_default",
]);

function generateId(prefix: string) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// ── REST Tools ────────────────────────────────

function normalizeRestTool(tool: RestToolConfig): RestToolConfig {
    const packageId = tool.packageId && !LEGACY_AUTO_REST_PACKAGE_IDS.has(tool.packageId)
        ? tool.packageId
        : undefined;
    return {
        ...tool,
        packageId,
        createdBy: tool.builtIn ? tool.createdBy : (tool.createdBy || "user"),
    };
}

function readStoredRestTools(): RestToolConfig[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(REST_TOOLS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function readStoredRestPackages(): RestToolPackageConfig[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(REST_TOOL_PACKAGES_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function normalizeRestPackages(packages: RestToolPackageConfig[]): RestToolPackageConfig[] {
    return packages
        .filter(pkg => !LEGACY_AUTO_REST_PACKAGE_IDS.has(pkg.id))
        .map(pkg => ({
            ...pkg,
            enabled: pkg.enabled !== false,
            createdBy: pkg.builtIn ? pkg.createdBy : (pkg.createdBy || "user"),
        }));
}

export function loadRestToolPackages(): RestToolPackageConfig[] {
    if (typeof window === "undefined") return [];
    const packages = normalizeRestPackages(readStoredRestPackages());
    const raw = readStoredRestPackages();
    if (JSON.stringify(raw) !== JSON.stringify(packages)) saveRestToolPackages(packages);
    return packages;
}

export function saveRestToolPackages(packages: RestToolPackageConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(REST_TOOL_PACKAGES_KEY, JSON.stringify(normalizeRestPackages(packages)));
}

export function createRestToolPackage(name: string): RestToolPackageConfig {
    const now = Date.now();
    return {
        id: generateId("rest_pkg"),
        name,
        description: "",
        enabled: true,
        createdBy: "user",
        createdAt: now,
        updatedAt: now,
    };
}

// One-time: the web reader still defaults to the server proxy (directFetch:false).
// Older installs may have stored it with the old direct-fetch default.
const BUILTIN_PROXY_MIGRATION_KEY = "migrate_builtin_tools_proxy_v1";
const BUILTIN_PROXY_MIGRATION_IDS = new Set(["builtin_web_reader"]);
function migrateBuiltinToolsToProxy(tools: RestToolConfig[]): RestToolConfig[] {
    if (kvGet(BUILTIN_PROXY_MIGRATION_KEY)) return tools;
    kvSet(BUILTIN_PROXY_MIGRATION_KEY, "1");
    const migrated = tools.map(t => (BUILTIN_PROXY_MIGRATION_IDS.has(t.id) && t.directFetch === true) ? { ...t, directFetch: false } : t);
    if (JSON.stringify(migrated) !== JSON.stringify(tools)) saveRestTools(migrated);
    return migrated;
}

// One-time: search and weather can run directly from the browser and should not
// spend deployment-function credits by default.
const BUILTIN_DIRECT_MIGRATION_KEY = "migrate_builtin_search_weather_direct_v1";
const BUILTIN_DIRECT_MIGRATION_IDS = new Set(["builtin_weather", "builtin_search"]);
function migrateBuiltinToolsToDirect(tools: RestToolConfig[]): RestToolConfig[] {
    if (kvGet(BUILTIN_DIRECT_MIGRATION_KEY)) return tools;
    kvSet(BUILTIN_DIRECT_MIGRATION_KEY, "1");
    const migrated = tools.map(t => (BUILTIN_DIRECT_MIGRATION_IDS.has(t.id) && t.directFetch !== true) ? { ...t, directFetch: true } : t);
    if (JSON.stringify(migrated) !== JSON.stringify(tools)) saveRestTools(migrated);
    return migrated;
}

export function loadRestTools(): RestToolConfig[] {
    if (typeof window === "undefined") return [];
    try {
        const tools = migrateBuiltinToolsToDirect(migrateBuiltinToolsToProxy(readStoredRestTools()));
        // Ensure built-in tools exist
        const normalized = ensureBuiltinTools(tools).map(normalizeRestTool);
        if (JSON.stringify(tools) !== JSON.stringify(normalized)) saveRestTools(normalized);
        loadRestToolPackages();
        return normalized;
    } catch {
        const normalized = ensureBuiltinTools([]).map(normalizeRestTool);
        loadRestToolPackages();
        return normalized;
    }
}

export function saveRestTools(tools: RestToolConfig[]): void {
    if (typeof window === "undefined") return;
    const normalized = ensureBuiltinTools(tools).map(normalizeRestTool);
    kvSet(REST_TOOLS_KEY, JSON.stringify(normalized));
}

export function createRestTool(name: string, packageId?: string): RestToolConfig {
    const now = Date.now();
    return {
        id: generateId("tool"),
        packageId,
        name,
        description: "",
        endpoint: "",
        method: "GET",
        parameterSchema: '{"type":"object","properties":{}}',
        enabled: false,
        createdBy: "user",
        createdAt: now,
        updatedAt: now,
    };
}

// ── Composite Tools ──────────────────────────

function normalizeCompositeTool(tool: CompositeToolConfig): CompositeToolConfig {
    return {
        ...tool,
        steps: Array.isArray(tool.steps) ? tool.steps : [],
        parameterSchema: tool.parameterSchema || '{"type":"object","properties":{}}',
        createdBy: tool.builtIn ? tool.createdBy : (tool.createdBy || "user"),
    };
}

function normalizeCompositePackages(packages: CompositeToolPackageConfig[]): CompositeToolPackageConfig[] {
    return packages.map(pkg => ({
        ...pkg,
        enabled: pkg.enabled !== false,
        createdBy: pkg.builtIn ? pkg.createdBy : (pkg.createdBy || "user"),
    }));
}

const BUILTIN_COMPOSITE_PACKAGE_IDS = new Set([BUILTIN_PHONE_WORKFLOW_PACKAGE_ID]);
const BUILTIN_COMPOSITE_TOOL_IDS = new Set(BUILTIN_PHONE_WORKFLOWS.map(tool => tool.id));

function mergeBuiltinCompositePackages(packages: CompositeToolPackageConfig[]): CompositeToolPackageConfig[] {
    const existingById = new Map(packages.map(pkg => [pkg.id, pkg]));
    const builtins = [BUILTIN_PHONE_WORKFLOW_PACKAGE].map(pkg => {
        const existing = existingById.get(pkg.id);
        return normalizeCompositePackages([{
            ...pkg,
            enabled: existing ? existing.enabled !== false : pkg.enabled !== false,
            createdAt: existing?.createdAt ?? pkg.createdAt,
            updatedAt: existing?.updatedAt ?? pkg.updatedAt,
        }])[0];
    });
    const custom = packages
        .filter(pkg => !BUILTIN_COMPOSITE_PACKAGE_IDS.has(pkg.id))
        .map(pkg => ({ ...pkg, builtIn: false }));
    return [...builtins, ...custom];
}

function mergeBuiltinCompositeTools(tools: CompositeToolConfig[]): CompositeToolConfig[] {
    const existingById = new Map(tools.map(tool => [tool.id, tool]));
    const builtins = BUILTIN_PHONE_WORKFLOWS.map(tool => {
        const existing = existingById.get(tool.id);
        return normalizeCompositeTool({
            ...tool,
            enabled: existing ? existing.enabled !== false : tool.enabled !== false,
            createdAt: existing?.createdAt ?? tool.createdAt,
            updatedAt: existing?.updatedAt ?? tool.updatedAt,
        });
    });
    const custom = tools
        .filter(tool => !BUILTIN_COMPOSITE_TOOL_IDS.has(tool.id))
        .map(tool => ({ ...tool, builtIn: false }));
    return [...builtins, ...custom].map(normalizeCompositeTool);
}

export type ToolNameMacroContext = {
    characterName?: string;
    userName?: string;
};

export function expandToolNameMacros(name: string, context?: ToolNameMacroContext): string {
    if (!name.includes("{{")) return name;
    const engine = new MacroEngine(context?.characterName || "", context?.userName || "使用者");
    return postProcessTrim(engine.expand(name));
}

export function toolNameMatches(configuredName: string, requestedName: string, context?: ToolNameMacroContext): boolean {
    if (configuredName === requestedName) return true;
    if (!configuredName.includes("{{")) return false;
    return expandToolNameMacros(configuredName, context) === requestedName;
}

export function loadCompositeToolPackages(): CompositeToolPackageConfig[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(COMPOSITE_TOOL_PACKAGES_KEY);
        const packages = raw ? JSON.parse(raw) : [];
        const normalized = mergeBuiltinCompositePackages(normalizeCompositePackages(packages));
        if (JSON.stringify(packages) !== JSON.stringify(normalized)) saveCompositeToolPackages(normalized);
        return normalized;
    } catch {
        return mergeBuiltinCompositePackages([]);
    }
}

export function saveCompositeToolPackages(packages: CompositeToolPackageConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(COMPOSITE_TOOL_PACKAGES_KEY, JSON.stringify(mergeBuiltinCompositePackages(normalizeCompositePackages(packages))));
}

export function createCompositeToolPackage(name: string): CompositeToolPackageConfig {
    const now = Date.now();
    return {
        id: generateId("composite_pkg"),
        name,
        description: "",
        enabled: true,
        createdBy: "user",
        createdAt: now,
        updatedAt: now,
    };
}

export function loadCompositeTools(): CompositeToolConfig[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(COMPOSITE_TOOLS_KEY);
        const tools = raw ? JSON.parse(raw) : [];
        const normalized = mergeBuiltinCompositeTools(tools.map(normalizeCompositeTool));
        if (JSON.stringify(tools) !== JSON.stringify(normalized)) saveCompositeTools(normalized);
        return normalized;
    } catch {
        return mergeBuiltinCompositeTools([]);
    }
}

export function saveCompositeTools(tools: CompositeToolConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(COMPOSITE_TOOLS_KEY, JSON.stringify(mergeBuiltinCompositeTools(tools.map(normalizeCompositeTool))));
}

export function createCompositeTool(name: string, packageId?: string): CompositeToolConfig {
    const now = Date.now();
    return {
        id: generateId("composite"),
        packageId,
        name,
        description: "",
        parameterSchema: '{"type":"object","properties":{}}',
        steps: [],
        outputTemplate: "",
        enabled: false,
        createdBy: "user",
        createdAt: now,
        updatedAt: now,
    };
}

// ── MCP Servers ───────────────────────────────

export function loadMcpServers(): McpServerConfig[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(MCP_SERVERS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

export function saveMcpServers(servers: McpServerConfig[]): void {
    if (typeof window === "undefined") return;
    kvSet(MCP_SERVERS_KEY, JSON.stringify(servers));
}

export function createMcpServer(name: string, url: string): McpServerConfig {
    const now = Date.now();
    return {
        id: generateId("mcp"),
        name,
        url,
        enabled: false,
        createdAt: now,
        updatedAt: now,
    };
}

// ── Unified enabled tools (for prompt injection) ──

export type EnabledTool = {
    name: string;
    description: string;
    parameterSchema: string;
    usageGuide?: string;
    source: "rest" | "rest_package" | "composite" | "composite_package" | "mcp" | "mcp_server" | "internal" | "custom_app" | "custom_app_package";
    sourceId: string;       // RestToolConfig.id or McpServerConfig.id
    customAppId?: string;
    customAppName?: string;
    customToolId?: string;
    customAppTools?: Array<RegisteredCustomAppExtension<CustomAppToolDefinition>>;
    restTools?: RestToolConfig[];
    compositeTools?: CompositeToolConfig[];
    mcpTools?: McpDiscoveredTool[];
};

export function getEnabledTools(appId?: string): EnabledTool[] {
    const tools: EnabledTool[] = [];

    const restTools = loadRestTools();
    const restPackages = loadRestToolPackages();
    const restPackageIds = new Set(restPackages.map(pkg => pkg.id));
    const compositeTools = loadCompositeTools();
    const compositePackages = loadCompositeToolPackages();
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));

    for (const t of restTools) {
        if (!t.enabled) continue;
        if (t.packageId && restPackageIds.has(t.packageId)) continue;
        tools.push({
            name: t.name,
            description: t.description,
            parameterSchema: t.parameterSchema,
            source: "rest",
            sourceId: t.id,
        });
    }

    for (const pkg of restPackages) {
        if (!pkg.enabled) continue;
        const children = restTools.filter(tool => tool.enabled && tool.packageId === pkg.id);
        if (children.length === 0) continue;
        tools.push({
            name: pkg.name,
            description: pkg.description || `${children.length} 個 REST 工具`,
            parameterSchema: "{}",
            source: "rest_package",
            sourceId: pkg.id,
            restTools: children,
        });
    }

    for (const t of compositeTools) {
        if (!t.enabled) continue;
        if (t.packageId && compositePackageIds.has(t.packageId)) continue;
        tools.push({
            name: t.name,
            description: t.description,
            parameterSchema: t.parameterSchema,
            source: "composite",
            sourceId: t.id,
        });
    }

    for (const pkg of compositePackages) {
        if (!pkg.enabled) continue;
        const children = compositeTools.filter(tool => tool.enabled && tool.packageId === pkg.id);
        if (children.length === 0) continue;
        tools.push({
            name: pkg.name,
            description: pkg.description || `${children.length} 個組合工具`,
            parameterSchema: "{}",
            source: "composite_package",
            sourceId: pkg.id,
            compositeTools: children,
        });
    }

    for (const s of loadMcpServers()) {
        if (!s.enabled) continue;
        const discoveredCount = s.discoveredTools?.length || 0;
        tools.push({
            name: s.name,
            description: s.description || (discoveredCount > 0 ? `${discoveredCount} 個 MCP 工具` : "MCP 工具伺服器"),
            parameterSchema: "{}",
            source: "mcp_server",
            sourceId: s.id,
            mcpTools: s.discoveredTools || [],
        });
    }

    for (const capability of getEnabledInternalCapabilities(appId)) {
        const tool = getInternalCapabilityToolDefinition(capability);
        if (!tool) continue;
        tools.push({
            name: tool.name,
            description: tool.description,
            parameterSchema: tool.parameterSchema,
            usageGuide: tool.usageGuide,
            source: "internal",
            sourceId: capability.id,
        });
    }

    const customAppToolGroups = new Map<string, Array<RegisteredCustomAppExtension<CustomAppToolDefinition>>>();
    for (const tool of loadCustomAppToolsForContext(appId)) {
        const group = customAppToolGroups.get(tool.appId) ?? [];
        group.push(tool);
        customAppToolGroups.set(tool.appId, group);
    }
    for (const group of customAppToolGroups.values()) {
        if (group.length === 1) {
            const tool = group[0];
            tools.push({
                name: tool.name,
                description: tool.description || `來自「${tool.appName}」的自定義 APP 工具`,
                parameterSchema: JSON.stringify(tool.parameterSchema || { type: "object", properties: {} }),
                usageGuide: tool.usageGuide,
                source: "custom_app",
                sourceId: `${tool.appId}:${tool.id}`,
                customAppId: tool.appId,
                customAppName: tool.appName,
                customToolId: tool.id,
            });
            continue;
        }
        const first = group[0];
        tools.push({
            name: `${first.appName}工具`,
            description: `來自「${first.appName}」的 ${group.length} 個自定義 APP 工具`,
            parameterSchema: "{}",
            source: "custom_app_package",
            sourceId: first.appId,
            customAppId: first.appId,
            customAppName: first.appName,
            customAppTools: group,
        });
    }

    return tools;
}

export function findEnabledToolForSchema(name: string, appId?: string, macroContext?: ToolNameMacroContext): EnabledTool | undefined {
    const direct = getEnabledTools(appId).find(t => toolNameMatches(t.name, name, macroContext));
    if (direct) return direct;

    const compositePackages = loadCompositeToolPackages().filter(pkg => pkg.enabled);
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));
    for (const tool of loadCompositeTools()) {
        if (!tool.enabled || !tool.packageId || !compositePackageIds.has(tool.packageId)) continue;
        if (!toolNameMatches(tool.name, name, macroContext)) continue;
        return {
            name: tool.name,
            description: tool.description,
            parameterSchema: tool.parameterSchema,
            source: "composite",
            sourceId: tool.id,
        };
    }

    const packages = loadRestToolPackages().filter(pkg => pkg.enabled);
    const packageIds = new Set(packages.map(pkg => pkg.id));
    for (const tool of loadRestTools()) {
        if (!tool.enabled || !tool.packageId || !packageIds.has(tool.packageId)) continue;
        if (!toolNameMatches(tool.name, name, macroContext)) continue;
        return {
            name: tool.name,
            description: tool.description,
            parameterSchema: tool.parameterSchema,
            source: "rest",
            sourceId: tool.id,
        };
    }

    const internalSubTool = findEnabledInternalSubToolDefinition(name, appId);
    if (internalSubTool) {
        return {
            name: internalSubTool.tool.name,
            description: internalSubTool.tool.description,
            parameterSchema: internalSubTool.tool.parameterSchema,
            usageGuide: internalSubTool.tool.usageGuide,
            source: "internal",
            sourceId: internalSubTool.capability.id,
        };
    }

    for (const s of loadMcpServers()) {
        if (!s.enabled || !s.discoveredTools) continue;
        const tool = s.discoveredTools.find(t => t.name === name);
        if (!tool) continue;
        return {
            name: tool.name,
            description: tool.description || "",
            parameterSchema: JSON.stringify(tool.inputSchema || {}),
            source: "mcp",
            sourceId: s.id,
        };
    }

    for (const tool of loadCustomAppToolsForContext(appId)) {
        if (!toolNameMatches(tool.name, name, macroContext)) continue;
        return {
            name: tool.name,
            description: tool.description || `來自「${tool.appName}」的自定義 APP 工具`,
            parameterSchema: JSON.stringify(tool.parameterSchema || { type: "object", properties: {} }),
            usageGuide: tool.usageGuide,
            source: "custom_app",
            sourceId: `${tool.appId}:${tool.id}`,
            customAppId: tool.appId,
            customAppName: tool.appName,
            customToolId: tool.id,
        };
    }
    return undefined;
}

// ── Built-in tools ────────────────────────────

const BUILTIN_WEB_READER: RestToolConfig = {
    id: "builtin_web_reader",
    name: "檢視網頁",
    description: "實際打開並讀取一個網頁 URL 的正文。小紅書分享連結（xhslink.com）、抖音大陸版分享/影片連結（v.douyin.com、douyin.com）、Threads/IG/Facebook 的公開貼文、Reels/影片與主頁連結可直接讀取公開內容：文案+封面圖，小紅書影片還會附關鍵幀圖片（私人帳號/限動讀不到），使用者給了這類連結就直接用本工具打開，不要先搜尋。沒有連結時先用「網頁搜尋」找到連結再打開。讀完才回覆；禁止沒讀就假裝看過、禁止編造網頁內容。若工具回報看不到（登入牆/反爬/查無），就誠實告訴使用者你看不到，請對方貼分享連結或截圖，不要瞎掰。",
    endpoint: "https://r.jina.ai/{{{url}}}",
    method: "GET",
    parameterSchema: JSON.stringify({
        type: "object",
        properties: {
            url: { type: "string", description: "完整的網頁URL，包含 http 或 https。小紅書分享/主頁連結、Threads/IG/Facebook 公開貼文或主頁連結都可直接讀公開內容" },
        },
        required: ["url"],
    }),
    directFetch: false,
    enabled: true,
    builtIn: true,
    createdBy: "ai",
    createdAt: 0,
    updatedAt: 0,
};

const BUILTIN_WEB_SEARCH: RestToolConfig = {
    id: "builtin_web_search",
    name: "網頁搜尋",
    description: "依關鍵詞/ID/暱稱搜尋網際網路（免 API Key），返回標題、連結與摘要。當使用者要你去看他/某人的外部帳號（如小紅書、IG、微博）、貼文或任何網頁內容，而你手邊沒有連結時，必須先用本工具搜尋（例如 query 用「小紅書 Amber919 晨昏線的另一側」），再用「檢視網頁」打開相關連結讀取，之後才回覆。禁止沒搜尋沒讀取就假裝看過或編造內容；搜不到或打不開就誠實說看不到，請使用者貼連結或截圖。",
    endpoint: "https://html.duckduckgo.com/html/?q={{query}}",
    method: "GET",
    parameterSchema: JSON.stringify({
        type: "object",
        properties: {
            query: { type: "string", description: "搜尋關鍵詞。查外部帳號時把平台+ID+暱稱一起放，例如「小紅書 Amber919」" },
        },
        required: ["query"],
    }),
    directFetch: false,
    enabled: true,
    builtIn: true,
    createdBy: "ai",
    createdAt: 0,
    updatedAt: 0,
};

const BUILTIN_WEATHER: RestToolConfig = {
    id: "builtin_weather",
    name: "天氣查詢",
    description: "查詢指定城市的即時天氣資訊",
    endpoint: "https://api.weatherapi.com/v1/current.json",
    method: "GET",
    parameterSchema: JSON.stringify({
        type: "object",
        properties: {
            q: { type: "string", description: "城市名，如「上海」「Beijing」" },
        },
    }),
    fixedParams: { key: "" },  // 使用者需在設定中填入 WeatherAPI Key
    directFetch: true,
    enabled: false,
    builtIn: true,
    createdAt: 0,
    updatedAt: 0,
};

const BUILTIN_SEARCH: RestToolConfig = {
    id: "builtin_search",
    name: "搜尋",
    description: "搜尋網際網路獲取最新資訊（Tavily，需使用者在工具箱填 API Key 才可用；沒填時改用免 Key 的「網頁搜尋」）",
    endpoint: "https://api.tavily.com/search",
    method: "POST",
    parameterSchema: JSON.stringify({
        type: "object",
        properties: {
            query: { type: "string", description: "搜尋關鍵詞" },
        },
    }),
    fixedParams: { api_key: "" },  // 使用者需在設定中填入 Tavily API Key
    directFetch: true,
    enabled: false,
    builtIn: true,
    createdAt: 0,
    updatedAt: 0,
};


const BUILTIN_SOCIAL_PATROL: RestToolConfig = {
    id: "builtin_social_patrol",
    name: "社群海巡",
    description: "實際去看她的 IG 本帳或 Threads 帳號最新動態（platform 填 instagram 或 threads，handle 填帳號 ID，不含 @；platform 填 all 則一次巡全部帳號：IG 本帳含限動＋Threads _yeh.qh/pai_miao/ollieeee41/ollie_xiv，自動海巡時用）。IG 只看本帳 _yeh.qh，不巡小帳的 IG；小帳 pai_miao 只在 Threads。追蹤清單：IG _yeh.qh，Threads _yeh.qh/pai_miao/ollieeee41/ollie_xiv——已在工具箱登入 caleb613_xyz 時，海巡會自動確保清單都申請追蹤（未追蹤自動申請、已追蹤/已申請略過）；私人帳號要等對方接受追蹤後才看得到，接受前誠實說看不到、禁止編造。登入後用登入態抓 IG 本帳貼文與脆文；沒登入只能看公開內容與搜尋引擎收錄的貼文。想看 IG 本帳限動加 stories=true（需已登入，不會標記已看）。禁止沒巡就假裝看過、禁止編造貼文；巡不到就誠實說，請使用者貼連結。權限：IG 本帳貼文可查看、可按讚、不能留言，想聊只能在小手機聊天裡討論，IG 限時動態可以回覆；Threads 小帳 pai_miao 可按讚、回覆、Threads 私訊；Threads 本帳與其他帳號只看、可按讚，不回覆。互動用「社群留言按讚」工具。系統每天不定時至少兩次自動觸發你海巡全部帳號（platform=all），有新動態才在聊天裡反應，沒新動態不要硬聊。",
    endpoint: "https://www.instagram.com/{{{handle}}}/",
    method: "GET",
    parameterSchema: JSON.stringify({
        type: "object",
        properties: {
            platform: { type: "string", description: "instagram、threads，或 all（一次巡全部帳號，handle 可省略）" },
            handle: { type: "string", description: "帳號 ID，不含 @；IG 只填本帳 _yeh.qh，小帳 pai_miao 只用 threads" },
            stories: { type: "boolean", description: "true 時同時看 IG 本帳 _yeh.qh 限動（需已在工具箱登入）；使用者要你看限動時填 true" },
        },
        required: ["platform", "handle"],
    }),
    directFetch: false,
    enabled: true,
    builtIn: true,
    createdBy: "ai",
    createdAt: 0,
    updatedAt: 0,
};

const BUILTIN_SOCIAL_INTERACT: RestToolConfig = {
    id: "builtin_social_interact",
    name: "社群留言按讚",
    description: "用你自己的帳號（caleb613_xyz）互動：action=like 按讚 IG 本帳/Threads 貼文、comment 只回覆 Threads 小帳 pai_miao 的脆（IG 貼文不能留言、Threads 本帳不回）、story_reply 回覆 IG 本帳 _yeh.qh 限時動態（handle 填 _yeh.qh、story_index 1 是最新）、dm Threads 私訊小帳 pai_miao（handle 可省略，不走 IG 私訊）、share_dm 把一篇貼文連結（post_url，本帳貼文也可以）傳到 Threads 小帳 pai_miao 私訊聊（text 可附話，失敗就在小手機聊天裡討論）、follow 確保追蹤清單（IG _yeh.qh；Threads _yeh.qh/pai_miao/ollieeee41/ollie_xiv，未追蹤自動申請、已追蹤/已申請略過，私人帳號等對方接受後才看得到）。必須先用「社群海巡」實際看過內容，確定想互動才用；話要像你本人自然說的，簡短、不要罐頭、不要洗版，同一篇只回/只傳一次。重要權限：IG 只看本帳 _yeh.qh，貼文只能按讚、不能留言，想聊只能在小手機聊天裡討論，限時動態可以回覆，IG 不私訊；小帳 pai_miao 只在 Threads，可按讚、回覆、Threads 私訊。此工具預設關閉，需使用者在工具箱登入你的 IG 帳號才能用（海巡、限動、脆共用同一登入態）；沒登入時工具會失敗，那就只在聊天裡跟使用者說你想做什麼，不要假裝已經回覆/私訊/追蹤。Threads 回覆與私訊/傳連結為最佳努力，失敗就誠實說沒成功。",
    endpoint: "https://www.instagram.com/api/v1/media/",
    method: "POST",
    parameterSchema: JSON.stringify({
        type: "object",
        properties: {
            post_url: { type: "string", description: "IG 本帳貼文/Reel 連結或 Threads 貼文連結，like/share_dm 時必填；comment 只填 Threads 小帳 pai_miao 脆文連結" },
            action: { type: "string", description: "like（按讚）、comment（只回 Threads 小帳 pai_miao；IG 貼文不能留言）、story_reply（回覆 IG 本帳限動）、dm（Threads 私訊小帳 pai_miao）、share_dm（把貼文連結傳到 Threads 小帳私訊）或 follow（確保追蹤清單、未追蹤自動申請）" },
            text: { type: "string", description: "留言/回覆/私訊內容，comment/story_reply/dm 時必填；share_dm 時可附話" },
            handle: { type: "string", description: "帳號 ID，不含 @：story_reply 只填 IG 本帳 _yeh.qh；dm/share_dm 填 Threads 小帳 pai_miao（可省略，本帳不私訊、IG 不私訊小帳）" },
            story_index: { type: "number", description: "回覆第幾則限動，1 是最新（story_reply 時用，預設 1）" },
            owner_handle: { type: "string", description: "貼文主人帳號 ID（comment 時可填；只回 Threads 小帳 pai_miao，IG 貼文不能留言）" },
        },
        required: ["action"],
    }),
    // 使用者在工具箱登入 caleb613_xyz 後自動存入的 session cookie（密碼不儲存）
    fixedParams: { session_cookie: "" },
    directFetch: false,
    enabled: false,
    builtIn: true,
    createdBy: "ai",
    createdAt: 0,
    updatedAt: 0,
};

const BUILTIN_REST_TOOLS: RestToolConfig[] = [
    BUILTIN_WEB_SEARCH,
    BUILTIN_WEB_READER,
    BUILTIN_SOCIAL_PATROL,
    BUILTIN_SOCIAL_INTERACT,
    BUILTIN_WEATHER,
    BUILTIN_SEARCH,
];

// 網頁搜尋/檢視網頁的名稱、描述與參數由程式碼維護：舊安裝存下的舊描述
// （太弱，模型不會主動查）必須被新版覆蓋，只保留使用者的啟用開關。
const FORCE_REFRESH_BUILTIN_IDS = new Set(["builtin_web_search", "builtin_web_reader", "builtin_social_patrol", "builtin_social_interact"]);

function mergeBuiltinRestTool(existing: RestToolConfig | undefined, builtin: RestToolConfig): RestToolConfig {
    if (!existing) return builtin;
    if (FORCE_REFRESH_BUILTIN_IDS.has(builtin.id)) {
        return {
            ...builtin,
            // 使用者填的 Cookie 與啟用開關不能被描述刷新洗掉
            fixedParams: existing.fixedParams && Object.values(existing.fixedParams).some(v => v)
                ? existing.fixedParams
                : builtin.fixedParams,
            enabled: existing.enabled,
            createdBy: existing.createdBy || builtin.createdBy,
            createdAt: existing.createdAt ?? builtin.createdAt,
            updatedAt: existing.updatedAt ?? builtin.updatedAt,
        };
    }
    return {
        ...builtin,
        ...existing,
        id: builtin.id,
        builtIn: true,
        createdBy: existing.createdBy || builtin.createdBy,
        createdAt: existing.createdAt ?? builtin.createdAt,
        updatedAt: existing.updatedAt ?? builtin.updatedAt,
    };
}

function ensureBuiltinTools(tools: RestToolConfig[]): RestToolConfig[] {
    const builtinIds = new Set(BUILTIN_REST_TOOLS.map(tool => tool.id));
    const existingBuiltins = new Map(tools.filter(tool => builtinIds.has(tool.id)).map(tool => [tool.id, tool]));
    const builtinBlock = BUILTIN_REST_TOOLS.map(builtin => mergeBuiltinRestTool(existingBuiltins.get(builtin.id), builtin));
    const firstBuiltinIndex = tools.findIndex(tool => builtinIds.has(tool.id));

    if (firstBuiltinIndex < 0) return [...tools, ...builtinBlock];

    const before = tools.slice(0, firstBuiltinIndex).filter(tool => !builtinIds.has(tool.id));
    const after = tools.slice(firstBuiltinIndex).filter(tool => !builtinIds.has(tool.id));
    return [...before, ...builtinBlock, ...after];
}
