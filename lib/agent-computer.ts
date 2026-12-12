// 「角色電腦」客戶端：連線使用者自部署的 agent-computer Worker
//（模板在獨立倉庫 xiaolongbao0709/agent-computer，基於 @cloudflare/computer）。
// 可插拔模組：未配置時相關功能一律不出現，主站零依賴。

import { kvGet, kvSet } from "./kv-db";

const CONFIG_KEY = "ai_phone_agent_computer_cfg_v1";

/** 一鍵部署跳轉地址（模板為獨立小倉庫，部署嚮導不支援子目錄） */
export const AGENT_COMPUTER_DEPLOY_URL =
    "https://deploy.workers.cloudflare.com/?url=https://github.com/xiaolongbao0709/agent-computer";

/** 容器版一鍵部署（獨立倉庫：真 Linux，需 Workers 付費計劃；配置已開好，零改動。
 *  獨立成倉庫而非分支——部署嚮導對 /tree/ 形式的 URL 時靈時不靈，根路徑最穩） */
export const AGENT_COMPUTER_CONTAINER_DEPLOY_URL =
    "https://deploy.workers.cloudflare.com/?url=https://github.com/xiaolongbao0709/agent-computer-container";

export type AgentComputerMode = "container" | "shell" | "fs-only";

export type AgentComputerConfig = {
    /** Worker 地址，如 https://ai-phone-agent-computer.xxx.workers.dev */
    endpoint: string;
    /** 部署時自定的 AGENT_TOKEN */
    token: string;
    /** 小坊（工坊）是否使用這臺電腦；預設視為開 */
    workshopEnabled?: boolean;
    /** 最近一次連線測試探到的模式（container=真 Linux；用於工具說明的措辭） */
    mode?: AgentComputerMode;
};

export function loadAgentComputerConfig(): AgentComputerConfig {
    try {
        const raw = kvGet(CONFIG_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<AgentComputerConfig>;
            return {
                endpoint: typeof parsed.endpoint === "string" ? parsed.endpoint : "",
                token: typeof parsed.token === "string" ? parsed.token : "",
                workshopEnabled: parsed.workshopEnabled !== false,
                mode: parsed.mode === "container" || parsed.mode === "shell" || parsed.mode === "fs-only" ? parsed.mode : undefined,
            };
        }
    } catch { /* fall through */ }
    return { endpoint: "", token: "", workshopEnabled: true };
}

export function saveAgentComputerConfig(config: AgentComputerConfig): void {
    kvSet(CONFIG_KEY, JSON.stringify({
        endpoint: config.endpoint.trim().replace(/\/+$/, ""),
        token: config.token.trim(),
        workshopEnabled: config.workshopEnabled !== false,
        ...(config.mode ? { mode: config.mode } : {}),
    }));
}

/** 當前電腦是否為容器模式（真 Linux）；來自最近一次連線測試的記錄 */
export function isContainerComputer(): boolean {
    return loadAgentComputerConfig().mode === "container";
}

export function isAgentComputerConfigured(): boolean {
    const config = loadAgentComputerConfig();
    return Boolean(config.endpoint && config.token);
}

/** 小坊是否可用這臺電腦（已連線且開關開啟） */
export function isWorkshopComputerEnabled(): boolean {
    const config = loadAgentComputerConfig();
    return Boolean(config.endpoint && config.token) && config.workshopEnabled !== false;
}

/** workspace 命名約定：角色一人一機，工坊單獨一臺 */
export function characterWorkspace(characterId: string): string {
    // workspace 只允許 [A-Za-z0-9:_-]；角色 id 裡可能有別的字元，統一轉十六進位制
    const clean = /^[A-Za-z0-9_-]+$/.test(characterId)
        ? characterId
        : Array.from(new TextEncoder().encode(characterId)).map(byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 100);
    return `char:${clean}`;
}

export const WORKSHOP_WORKSPACE = "workshop";

export type AgentComputerStatus = {
    ok: boolean;
    fs?: boolean;
    shell?: boolean;
    mode?: AgentComputerMode;
    error?: string;
};

type ActionPayload = Record<string, unknown>;

export async function agentComputerRequest<T = Record<string, unknown>>(
    action: string,
    workspace: string,
    payload: ActionPayload = {},
    config = loadAgentComputerConfig(),
): Promise<T> {
    if (!config.endpoint || !config.token) throw new Error("角色電腦未配置（設定 → 角色電腦）");
    const res = await fetch(config.endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.token}`,
        },
        body: JSON.stringify({ action, workspace, ...payload }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string } & T;
    if (!res.ok || data.ok !== true) throw new Error(data.error || `角色電腦請求失敗（${res.status}）`);
    return data;
}

/** 連線測試：返回工作模式（shell / fs-only） */
export async function testAgentComputer(config: AgentComputerConfig): Promise<AgentComputerStatus> {
    try {
        const data = await agentComputerRequest<AgentComputerStatus>("status", "connect-test", {}, config);
        return { ok: true, fs: data.fs, shell: data.shell, mode: data.mode };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}
