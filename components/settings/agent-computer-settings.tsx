"use client";

// 「角色電腦」設定：一鍵部署（使用者自己的 Cloudflare 賬號）+ 地址/金鑰 + 連線測試。
// 可插拔模組：不配置就等於不存在。

import { useRef, useState } from "react";
import { AlertCircle, Laptop, Loader2, Rocket } from "lucide-react";
import { Input, Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import {
    AGENT_COMPUTER_CONTAINER_DEPLOY_URL,
    AGENT_COMPUTER_DEPLOY_URL,
    loadAgentComputerConfig,
    saveAgentComputerConfig,
    testAgentComputer,
    type AgentComputerStatus,
} from "@/lib/agent-computer";
import {
    AGENT_COMPUTER_CAPABILITY_ID,
    getInternalCapability,
    loadInternalCapabilities,
    saveInternalCapabilities,
} from "@/lib/internal-capability-storage";

export function AgentComputerSettings({ onNotice }: { onNotice?: (msg: string) => void }) {
    const [config, setConfig] = useState(() => loadAgentComputerConfig());
    const [testing, setTesting] = useState(false);
    /** 每次測試、斷開都換號；號碼不同的舊結果不算 */
    const turnRef = useRef(0);
    const configRef = useRef(config);
    configRef.current = config;
    const typeConfig = (patch: Partial<typeof config>) => {
        setStatus(null);
        configRef.current = { ...configRef.current, ...patch };
        setConfig(configRef.current);
    };
    const [confirmDisconnect, setConfirmDisconnect] = useState(false);
    const [status, setStatus] = useState<AgentComputerStatus | null>(null);
    // 部署按鈕的目標：開 = 容器版（container 分支，配置已內建），關 = 普通版
    const [containerDeploy, setContainerDeploy] = useState(false);
    // 電腦歸誰用的兩個開關：小坊存在連線配置裡，角色走內建能力（與舊工具箱開關同一份資料）
    const [connected, setConnected] = useState(() => {
        const saved = loadAgentComputerConfig();
        return Boolean(saved.endpoint && saved.token);
    });
    const [workshopOn, setWorkshopOn] = useState(() => loadAgentComputerConfig().workshopEnabled !== false);
    const [characterOn, setCharacterOn] = useState(() => {
        const capability = getInternalCapability(AGENT_COMPUTER_CAPABILITY_ID);
        return Boolean(capability && capability.enabled && capability.mode !== "off");
    });

    const handleWorkshopToggle = (value: boolean) => {
        const saved = loadAgentComputerConfig();
        saveAgentComputerConfig({ ...saved, workshopEnabled: value });
        setWorkshopOn(value);
    };

    const handleCharacterToggle = (value: boolean) => {
        const items = loadInternalCapabilities().map(item =>
            item.id === AGENT_COMPUTER_CAPABILITY_ID
                ? { ...item, enabled: value, mode: (value ? "auto" : "off") as typeof item.mode, updatedAt: Date.now() }
                : item);
        saveInternalCapabilities(items);
        setCharacterOn(value);
    };

    const handleTest = async () => {
        const draft = { ...config, endpoint: config.endpoint.trim().replace(/\/+$/, ""), token: config.token.trim() };
        if (!draft.endpoint || !draft.token) {
            onNotice?.("請先填寫 Worker 地址和連線金鑰");
            return;
        }
        const turn = ++turnRef.current;
        const typed = config;
        setTesting(true);
        setStatus(null);
        try {
            const result = await testAgentComputer(draft);
            if (turnRef.current !== turn) return;
            // 等的時候又改了地址或金鑰：測過的那組照存，正在打的不蓋掉
            const stillTyped = configRef.current.endpoint === typed.endpoint && configRef.current.token === typed.token;
            if (stillTyped) setStatus(result);
            if (result.ok) {
                // 只換連線這幾欄，工坊的開關照現在存著的
                const saved = { ...draft, mode: result.mode, workshopEnabled: loadAgentComputerConfig().workshopEnabled };
                saveAgentComputerConfig(saved);
                if (stillTyped) setConfig(saved);
                setConnected(true);
                onNotice?.(result.mode === "container"
                    ? "已連線：容器模式（真 Linux）"
                    : result.mode === "shell" ? "已連線：完整模式（硬碟 + shell）" : "已連線：基礎模式（硬碟）");
            }
        } finally {
            if (turnRef.current === turn) setTesting(false);
        }
    };

    const handleDisconnect = () => {
        turnRef.current += 1;
        setTesting(false);
        saveAgentComputerConfig({ endpoint: "", token: "", workshopEnabled: workshopOn });
        setConfig({ endpoint: "", token: "", workshopEnabled: workshopOn });
        setStatus(null);
        setConnected(false);
        onNotice?.("已斷開角色電腦（雲端資料仍在你的 Cloudflare 帳號裡）");
    };

    return (
        <div className="flex flex-col gap-[16px]">
            <div className="ui-group-card !items-stretch">
                <div className="flex items-start gap-3">
                    <div className="ui-icon-circle shrink-0"><Laptop size={20} /></div>
                    <div className="flex-1 flex flex-col gap-1">
                        <span className="menu-label">角色電腦</span>
                        <span className="menu-desc !mt-0">
                            給角色和小坊各配一台雲端小電腦：持久硬碟 + 常用命令。
                            部署在你自己的 Cloudflare 帳號裡（免費方案即可），資料只屬於你。
                        </span>
                    </div>
                </div>
                <div className="flex flex-col gap-3 mt-4">
                    <div className="flex items-center gap-3">
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <span className="menu-label">容器版（真 Linux）</span>
                            <span className="menu-desc !mt-0">可裝軟體、可自由連網；需 Cloudflare 付費方案（$5/月起）</span>
                        </div>
                        <Toggle checked={containerDeploy} onChange={setContainerDeploy} />
                    </div>
                    <button
                        type="button"
                        className="ui-btn ui-btn-primary w-full"
                        onClick={() => window.open(containerDeploy ? AGENT_COMPUTER_CONTAINER_DEPLOY_URL : AGENT_COMPUTER_DEPLOY_URL, "_blank", "noopener")}
                    >
                        <Rocket size={16} /> {containerDeploy ? "一鍵部署（容器版）到 Cloudflare" : "一鍵部署到 Cloudflare"}
                    </button>
                    <span className="menu-desc !mt-0 text-center">
                        {containerDeploy
                            ? "容器版設定已內建，流程與普通部署相同、無需改任何檔案；部署時同樣需要自訂「AGENT_TOKEN」金鑰。"
                            : "部署時需要自訂一段「AGENT_TOKEN」連線金鑰；完成後把 Worker 地址和金鑰填到下面。"}
                    </span>
                    <button
                        type="button"
                        className="menu-desc !mt-0 text-center underline bg-transparent border-none cursor-pointer"
                        onClick={() => window.open("https://github.com/xiaolongbao0709/agent-computer#部署按鈕失敗--想刪掉重新部署", "_blank", "noopener")}
                    >
                        一鍵部署失敗？這裡有另一條路
                    </button>
                </div>
            </div>

            <div className="ui-group-card !items-stretch">
                <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                        <span className="menu-label">Worker 地址</span>
                        <Input
                            value={config.endpoint}
                            placeholder="https://ai-phone-agent-computer.xxx.workers.dev"
                            onChange={e => typeConfig({ endpoint: e.target.value })}
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <span className="menu-label">連線金鑰（AGENT_TOKEN）</span>
                        <Input
                            type="password"
                            value={config.token}
                            placeholder="部署時自訂的那串金鑰"
                            onChange={e => typeConfig({ token: e.target.value })}
                        />
                    </div>
                    <button
                        type="button"
                        className="ui-btn ui-btn-primary w-full"
                        disabled={testing}
                        onClick={() => void handleTest()}
                    >
                        {testing ? <><Loader2 size={16} className="animate-spin" /> 測試中…</> : "連線測試並儲存"}
                    </button>
                    {status && (
                        <span className="menu-desc !mt-0 text-center">
                            {status.ok
                                ? status.mode === "container"
                                    ? "✓ 已連線：容器模式（真 Linux，可 npm/pip、全功能網路）"
                                    : status.mode === "shell"
                                        ? "✓ 已連線：完整模式（硬碟 + shell 命令）"
                                        : "✓ 已連線：基礎模式（硬碟可用；shell 暫不可用，見部署說明）"
                                : `✗ 連線失敗：${status.error}`}
                        </span>
                    )}
                    {(connected || config.endpoint.trim() !== "") && (
                        <button type="button" className="ui-btn w-full text-[var(--c-danger)]" onClick={() => setConfirmDisconnect(true)}>
                            斷開連線
                        </button>
                    )}
                </div>
            </div>

            {connected && (
                <div className="ui-group-card !items-stretch">
                    <span className="menu-label">誰在用這台電腦</span>
                    <div className="flex items-center gap-3 mt-3">
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <span className="menu-label">角色</span>
                            <span className="menu-desc !mt-0">每個角色一台獨立電腦：寫日記、翻舊檔案、發文件、跑命令</span>
                        </div>
                        <Toggle checked={characterOn} onChange={handleCharacterToggle} />
                    </div>
                    <div className="flex items-center gap-3 mt-3">
                        <div className="flex-1 flex flex-col gap-1 min-w-0">
                            <span className="menu-label">小坊（工坊）</span>
                            <span className="menu-desc !mt-0">給小坊一台工作機：讀寫檔案、執行命令，產出檔案交付給你</span>
                        </div>
                        <Toggle checked={workshopOn} onChange={handleWorkshopToggle} />
                    </div>
                </div>
            )}
            {confirmDisconnect && (
                <ConfirmDialog
                    title="斷開角色電腦？"
                    message="這台手機存的 Worker 地址和連線金鑰會清掉，要再連得重新填。雲端資料仍在你的 Cloudflare 帳號裡。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="斷開"
                    onConfirm={() => {
                        setConfirmDisconnect(false);
                        handleDisconnect();
                    }}
                    onCancel={() => setConfirmDisconnect(false)}
                />
            )}
        </div>
    );
}
