// 工坊的「電腦」工具：小坊的雲端工作機（使用者自部署的 agent-computer Worker）。
// 只在設定裡連線了角色電腦、且「小坊使用」開關開啟時才注入（getQaTools 裡按 isWorkshopComputerEnabled 判斷），
// 未配置時這些工具對模型完全不可見。
// 小坊固定使用 workshop 工作區，與各角色的電腦相互隔離。
//
// 暴露給模型的只有兩個工具（電腦檔案 + 電腦執行命令），控制提示詞體積；
// 早期的四個單操作工具保留為隱藏別名（可執行、不進提示詞），舊呼叫不報錯。

import {
    WORKSHOP_WORKSPACE,
    agentComputerRequest,
    isContainerComputer,
} from "./agent-computer";

// 與 qa-agent-tools 的 QaTool 結構保持一致（避免迴圈依賴，重複宣告最小形狀）
type QaComputerTool = {
    name: string;
    nativeName: string;
    description: string;
    schemaLines: string[];
    parameters: Record<string, unknown>;
    run: (args: Record<string, unknown>) => Promise<string>;
};

// ── 檔案卡標記：op=send 的結果裡攜帶，工坊 UI 解析後渲染可儲存的檔案卡 ──
// 標記隨工具結果持久化，重新整理後卡片仍在；內容按需從工作機拉取，不佔儲存。

export type QaFileCardInfo = { workspace: string; path: string; name: string };

const QA_FILE_MARKER_RE = /\n?\[\[qa-file:(\{.*?\})\]\]/;

export function parseQaFileMarker(result: string): { text: string; file: QaFileCardInfo | null } {
    const match = result.match(QA_FILE_MARKER_RE);
    if (!match) return { text: result, file: null };
    try {
        const parsed = JSON.parse(match[1]) as QaFileCardInfo;
        if (parsed && typeof parsed.workspace === "string" && typeof parsed.path === "string" && typeof parsed.name === "string") {
            return { text: result.replace(QA_FILE_MARKER_RE, ""), file: parsed };
        }
    } catch { /* 落回原文 */ }
    return { text: result, file: null };
}

function text(value: unknown, max = 4000): string {
    return typeof value === "string" ? value.slice(0, max).trim() : "";
}

// ── 四種檔案操作的實現（統一工具與隱藏別名共用）──

async function runList(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path) || "/";
    const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>(
        "list", WORKSHOP_WORKSPACE, { path });
    if (!data.entries.length) return `${path} 是空目錄。`;
    return `${path} 下共 ${data.entries.length} 項：\n` + data.entries
        .map(entry => `  ${entry.dir ? "📁" : "📄"} ${entry.name}`)
        .join("\n");
}

async function runRead(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "缺少 path。";
    const maxChars = typeof args.maxChars === "number" ? args.maxChars : undefined;
    const data = await agentComputerRequest<{ content: string; truncated: boolean }>(
        "read", WORKSHOP_WORKSPACE, { path, ...(maxChars ? { maxChars } : {}) });
    return `${path} 的內容：\n${data.content}${data.truncated ? "\n…（檔案較長已截斷，可用 maxChars 調整）" : ""}`;
}

async function runWrite(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "缺少 path。";
    const content = typeof args.content === "string" ? args.content : "";
    await agentComputerRequest("write", WORKSHOP_WORKSPACE, { path, content });
    return `✓ 已寫入 ${path}（${content.length} 字元）。`;
}

async function runDelete(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "缺少 path。";
    await agentComputerRequest("delete", WORKSHOP_WORKSPACE, { path });
    return `✓ 已刪除 ${path}。`;
}

async function runSend(args: Record<string, unknown>): Promise<string> {
    const path = text(args.path);
    if (!path) return "缺少 path。";
    const name = path.split("/").pop() || path;
    // lastIndexOf 無斜槓時返回 -1，slice(0,-1) 會把末位字元切掉——必須先判界
    const slashIndex = path.lastIndexOf("/");
    const parent = slashIndex <= 0 ? "/" : path.slice(0, slashIndex);
    const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>(
        "list", WORKSHOP_WORKSPACE, { path: parent });
    const hit = data.entries.find(entry => entry.name === name && !entry.dir);
    if (!hit) return `${path} 不存在或不是檔案（先用 op=list 確認路徑）。`;
    const marker = `\n[[qa-file:${JSON.stringify({ workspace: WORKSHOP_WORKSPACE, path, name })}]]`;
    return `✓ 已把 ${name} 遞給使用者：對話裡出現了檔案卡，使用者可預覽和儲存。${marker}`;
}

// ── 暴露給模型的統一工具 ──

const computerFilesTool: QaComputerTool = {
    name: "電腦檔案",
    nativeName: "computer_files",
    description:
        "操作工作機（雲端電腦）上的檔案：op=list 列目錄 / read 讀檔案 / write 寫檔案（整檔案覆蓋，父目錄自動建立）/ delete 刪除（遞迴，刪了找不回）/ send 把檔案遞給使用者（對話中出現可預覽儲存的檔案卡，交付成果用它）。"
        + "硬碟是持久的，適合儲存指令碼、中間結果、要交付的檔案。",
    schemaLines: [
        "  參數：",
        "    · op (必填) — list / read / write / delete / send",
        "    · path — 檔案或目錄路徑（list 預設為 /）",
        "    · content — 寫入的完整內容（op=write 必填）",
        "    · maxChars (可選) — 讀取上限（op=read）",
        '  呼叫：[執行動作:電腦檔案({"op":"write","path":"/notes.md","content":"…"})]',
    ],
    parameters: {
        type: "object",
        properties: {
            op: { type: "string", enum: ["list", "read", "write", "delete", "send"], description: "操作型別" },
            path: { type: "string", description: "檔案或目錄路徑" },
            content: { type: "string", description: "寫入內容（op=write 必填）" },
            maxChars: { type: "number", description: "讀取上限（op=read）" },
        },
        required: ["op"],
    },
    async run(args) {
        switch (text(args.op, 20)) {
            case "list": return runList(args);
            case "read": return runRead(args);
            case "write": return runWrite(args);
            case "delete": return runDelete(args);
            case "send": return runSend(args);
            default: return "op 需為 list / read / write / delete / send 之一。";
        }
    },
};

const computerExecTool: QaComputerTool = {
    name: "電腦執行命令",
    nativeName: "computer_exec",
    // 描述按連線測試探到的模式動態措辭：容器 = 真 Linux；否則 = 內嵌工具集
    get description() {
        if (isContainerComputer()) {
            return "在工作機上執行 shell 命令。工作機是真 Linux 容器：bash 完整、可 npm/pip 裝軟體、網路全功能（curl 不限方法）、"
                + "硬碟掛載在 /workspace（持久儲存）。適合跑指令碼、裝工具、生成文件等真實任務。";
        }
        return "在工作機上執行 shell 命令。內嵌 POSIX 工具集：ls/cat/grep/sed/awk/find/sort/wc/xargs、jq/sqlite3/yq、tar/gzip、curl（只讀 GET/HEAD）等，"
            + "支援管道/重定向/迴圈/函式。不是完整 Linux：沒有 ps/top 等系統命令，裝不了軟體包（npm/pip 不可用），跑不了任意二進位制。"
            + "注意：基礎模式的電腦沒有 shell（會返回明確提示），此時改用「電腦檔案」完成任務。";
    },
    schemaLines: [
        "  參數：",
        "    · command (必填) — 要執行的命令",
        '  呼叫：[執行動作:電腦執行命令({"command":"ls /"})]',
    ],
    parameters: {
        type: "object",
        properties: {
            command: { type: "string", description: "shell 命令" },
        },
        required: ["command"],
    },
    async run(args) {
        const command = text(args.command);
        if (!command) return "缺少 command。";
        try {
            const data = await agentComputerRequest<{ exitCode: number; stdout: string; stderr: string }>(
                "exec", WORKSHOP_WORKSPACE, { command });
            const parts = [`$ ${command}`, `退出碼：${data.exitCode}`];
            if (data.stdout) parts.push(`stdout：\n${data.stdout}`);
            if (data.stderr) parts.push(`stderr：\n${data.stderr}`);
            if (!data.stdout && !data.stderr) parts.push("（無輸出）");
            return parts.join("\n");
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (/shell 不可用|execution backend/i.test(message)) {
                return "這臺工作機是基礎模式（沒有 shell），無法執行命令。請改用「電腦檔案」完成任務，需要計算或轉換時在對話裡自行完成後寫回檔案。";
            }
            throw err;
        }
    },
};

export const QA_COMPUTER_TOOLS = [computerFilesTool, computerExecTool];

// ── 隱藏別名（可執行、不進提示詞）：相容早期的四個單操作工具名 ──

function alias(name: string, nativeName: string, run: (args: Record<string, unknown>) => Promise<string>): QaComputerTool {
    return {
        name,
        nativeName,
        description: `（隱藏別名）等價於 電腦檔案 的對應操作`,
        schemaLines: [],
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" }, maxChars: { type: "number" } } },
        run,
    };
}

export const QA_COMPUTER_ALIAS_TOOLS = [
    alias("電腦列目錄", "computer_list_dir", runList),
    alias("電腦讀檔案", "computer_read_file", runRead),
    alias("電腦寫檔案", "computer_write_file", runWrite),
    alias("電腦刪除檔案", "computer_delete", runDelete),
];
