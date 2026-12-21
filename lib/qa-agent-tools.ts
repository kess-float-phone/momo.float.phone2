import { buildProviderRequest, parseProviderResponse } from "./llm-provider-adapter";
import { loadApiConfigs } from "./settings-storage";
import type { ApiConfig } from "./settings-types";
import type { ToolCall } from "./tool-executor";
import { getQaErrorEntries } from "./qa-error-log";
import { getDebugPromptSnapshot } from "./debug-store";
import {
    loadQaGithubConfig,
    getQaGithubTree,
    readQaGithubFile,
    searchQaGithubCode,
    listQaGithubCommits,
    getQaGithubCommit,
    listQaGithubBranches,
    listQaGithubPulls,
    getQaGithubPull,
    listQaGithubIssues,
    getQaGithubIssue,
} from "./qa-github";
import {
    createQaBranch,
    createQaIssue,
    createQaPullRequest,
    deleteQaBranch,
    mergeQaPullRequest,
    syncQaForkWithUpstream,
    updateQaIssue,
    type QaCommitFile,
} from "./qa-github-write";
import {
    saveQaFeedbackTicket,
    updateQaFeedbackTicket,
    captureQaEnvironment,
    formatQaFeedbackMarkdown,
    type QaFeedbackTicket,
} from "./qa-feedback";
import { QA_COMPUTER_TOOLS, QA_COMPUTER_ALIAS_TOOLS } from "./qa-computer-tools";
import { isWorkshopComputerEnabled } from "./agent-computer";
import {
    QA_CONTENT_TOOLS,
    workbenchWriteLocal,
    workbenchEditLocal,
    workbenchPublishLocal,
    getAppStagingNote,
    readStagedAppFile,
    type QaCreatedContent,
} from "./qa-content-tools";
import { searchQaFaq, readQaFaqPage } from "./qa-faq";
import { kvGet, kvSet } from "./kv-db";
import { getQaPageChars } from "./qa-prefs";

export type { QaCreatedContent } from "./qa-content-tools";

// ── 工坊診斷工具集（P1）──────────────────────────────
// 文本協議與全專案一致：[執行動作:工具名({"引數":"值"})]，解析複用 tool-executor.parseToolCalls。

export type QaProposedCommit = {
    message: string;
    branch?: string;
    files: QaCommitFile[];
    /** 本次提交要刪除的檔案路徑 */
    deletes?: string[];
};

export type QaToolContext = {
    signal?: AbortSignal;
    /** 確認模式下，寫工具通過它把提案交給 UI，返回 true 表示已暫存等待確認。 */
    onStageCommit?: (proposal: QaProposedCommit) => void;
    /** true=全自動模式，寫工具直接提交。 */
    autoCommit?: boolean;
    /**
     * 全自動模式下立即提交併返回結果。必須在工具內同步完成，
     * 否則同一輪裡後續工具（如「建立PR」）會跑在提交之前。
     */
    commitNow?: (proposal: QaProposedCommit) => Promise<{ ok: boolean; htmlUrl?: string; error?: string; branch?: string; redirectedFromDefault?: boolean }>;
    /** 內容工具安裝/更新本機內容後回撥（store 記到會話上，供工坊內預覽）。 */
    onContentCreated?: (item: QaCreatedContent) => void;
};

export type QaToolRunResult = {
    name: string;
    success: boolean;
    resultForModel: string;
};

type QaTool = {
    name: string;
    /** 原生工具協議的穩定英文名（function 名僅允許 ASCII） */
    nativeName: string;
    description: string;
    schemaLines: string[];
    /** 原生工具協議的 JSON Schema 引數定義 */
    parameters: Record<string, unknown>;
    run: (args: Record<string, unknown>, context?: QaToolContext) => Promise<string>;
};

/** 空引數工具的兜底 schema：帶一個無意義可選欄位，避免部分 provider（如 Gemini）拒絕空 properties */
const NOOP_PARAMS: Record<string, unknown> = {
    type: "object",
    properties: { noop: { type: "string", description: "無需引數，忽略" } },
};

const RESULT_CHAR_LIMIT = 2000;

function clip(text: string): string {
    return text.length > RESULT_CHAR_LIMIT ? `${text.slice(0, RESULT_CHAR_LIMIT)}\n…（已截斷）` : text;
}

function formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${Math.round(bytes / 1024)} KB`;
}

// ── 工具 1：檢測 API 連通性 ──

async function pingApiConfig(config: ApiConfig, signal?: AbortSignal): Promise<string> {
    const started = Date.now();
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 20_000);
    const onOuterAbort = () => abort.abort();
    signal?.addEventListener("abort", onOuterAbort);
    try {
        const request = buildProviderRequest(config, null, [{ role: "user", content: "連通性測試，只回復：ok" }]);
        const response = await fetch(request.url, {
            method: "POST",
            headers: request.headers,
            body: JSON.stringify(request.body),
            signal: abort.signal,
        });
        const ms = Date.now() - started;
        if (!response.ok) {
            const bodyText = (await response.text()).slice(0, 300);
            return `✗ 「${config.name || config.provider}」HTTP ${response.status}（${ms}ms）：${bodyText}`;
        }
        const parsed = parseProviderResponse(request.providerKind, await response.json());
        if (!parsed.content) return `⚠ 「${config.name || config.provider}」請求成功但返回空內容（${ms}ms），檢查模型名 ${config.defaultModel} 是否正確`;
        return `✓ 「${config.name || config.provider}」正常，模型 ${config.defaultModel}，耗時 ${ms}ms`;
    } catch (error) {
        const ms = Date.now() - started;
        const message = error instanceof Error ? error.message : String(error);
        if (abort.signal.aborted && !signal?.aborted) return `✗ 「${config.name || config.provider}」超時（>${ms}ms）`;
        return `✗ 「${config.name || config.provider}」連線失敗（${ms}ms）：${message.slice(0, 200)}（常見原因：Base URL 寫錯、網路不通、CORS 被服務商攔截）`;
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onOuterAbort);
    }
}

const apiCheckTool: QaTool = {
    name: "檢測API",
    nativeName: "check_api",
    parameters: {
        type: "object",
        properties: { name: { type: "string", description: "只測指定名稱的 API 配置；不填測全部" } },
    },
    description: "逐個測試使用者已配置的 LLM API 是否可用（真實發送一條極短請求），返回連通狀態、耗時與錯誤詳情。",
    schemaLines: [
        "  引數：",
        "    · name (可選) — 只測指定名稱的 API 配置；不填測全部",
        '  呼叫：[執行動作:檢測API({})] 或 [執行動作:檢測API({"name":"DeepSeek"})]',
    ],
    async run(args, options) {
        const all = loadApiConfigs();
        if (all.length === 0) return "使用者還沒有配置任何 API。請引導使用者到「設定 → API 設定」新增。";
        const filter = typeof args.name === "string" ? args.name.trim() : "";
        const targets = filter ? all.filter((c) => (c.name || "").includes(filter)) : all;
        if (targets.length === 0) return `找不到名稱包含「${filter}」的 API 配置。現有配置：${all.map((c) => c.name || c.provider).join("、")}`;
        const results: string[] = [];
        for (const config of targets) {
            results.push(await pingApiConfig(config, options?.signal));
        }
        return clip(results.join("\n"));
    },
};

// ── 工具 2：儲存體檢 ──

const storageReportTool: QaTool = {
    name: "儲存體檢",
    nativeName: "storage_report",
    parameters: NOOP_PARAMS,
    description: "檢視瀏覽器儲存佔用（配額、已用空間、各資料庫清單），用於排查儲存不足或資料異常。",
    schemaLines: ["  引數：無", "  呼叫：[執行動作:儲存體檢({})]"],
    async run() {
        const lines: string[] = [];
        try {
            const estimate = await navigator.storage?.estimate?.();
            if (estimate) {
                const usage = estimate.usage ?? 0;
                const quota = estimate.quota ?? 0;
                lines.push(`儲存佔用：${formatBytes(usage)} / 配額 ${formatBytes(quota)}（${quota ? ((usage / quota) * 100).toFixed(1) : "?"}%）`);
            }
            const persisted = await navigator.storage?.persisted?.();
            lines.push(`持久化儲存：${persisted ? "已開啟（瀏覽器不會自動清理）" : "未開啟（儲存緊張時瀏覽器可能清資料，建議提醒使用者定期備份）"}`);
        } catch {
            lines.push("無法讀取儲存估算（瀏覽器不支援）。");
        }
        try {
            const dbs = await indexedDB.databases?.();
            if (dbs?.length) lines.push(`IndexedDB 資料庫（${dbs.length} 個）：${dbs.map((d) => d.name).filter(Boolean).join("、")}`);
        } catch {
            // Safari 不支援 databases()
        }
        try {
            lines.push(`localStorage 鍵數量：${localStorage.length}`);
        } catch {
            // ignore
        }
        return clip(lines.join("\n"));
    },
};

// ── 工具 3：最近報錯 ──

const errorLogTool: QaTool = {
    name: "最近報錯",
    nativeName: "recent_errors",
    parameters: NOOP_PARAMS,
    description: "讀取本次會話內頁面捕獲到的 JS 報錯和未處理異常（最多 50 條），以及最近一次 LLM 請求的除錯快照資訊。",
    schemaLines: ["  引數：無", "  呼叫：[執行動作:最近報錯({})]"],
    async run() {
        const lines: string[] = [];
        const errors = getQaErrorEntries();
        if (errors.length === 0) {
            lines.push("本次會話沒有捕獲到執行時報錯。（收集範圍：宿主頁面與本機測試遊戲/劇場 iframe；自定義 APP 內部報錯不在此列，「沒有報錯」不代表你寫的程式碼沒問題——排查程式碼問題請用「讀取」看原始碼。）");
        } else {
            lines.push(`捕獲到 ${errors.length} 條報錯（最近 10 條）：`);
            for (const entry of errors.slice(-10)) {
                const time = new Date(entry.ts).toLocaleTimeString("zh-CN", { hour12: false });
                lines.push(`[${time}] ${entry.kind === "error" ? "JS錯誤" : "未處理異常"} ${entry.source ? `(${entry.source}) ` : ""}${entry.message}`);
            }
        }
        const snapshot = getDebugPromptSnapshot();
        if (snapshot) {
            lines.push("", "最近一次 LLM 請求快照存在（使用者可在除錯面板檢視完整提示詞）。");
        }
        return clip(lines.join("\n"));
    },
};

// ── 工具 4：裝置環境 ──

const deviceInfoTool: QaTool = {
    name: "裝置環境",
    nativeName: "device_info",
    parameters: NOOP_PARAMS,
    description: "讀取裝置與執行環境資訊（瀏覽器、視口、PWA 狀態、網路狀態、通知許可權），用於排查顯示異常和相容問題。",
    schemaLines: ["  引數：無", "  呼叫：[執行動作:裝置環境({})]"],
    async run() {
        const lines: string[] = [];
        lines.push(`UA：${navigator.userAgent.slice(0, 160)}`);
        lines.push(`視口：${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`);
        lines.push(`語言：${navigator.language}；線上：${navigator.onLine ? "是" : "否"}`);
        try {
            const standalone = window.matchMedia("(display-mode: standalone)").matches;
            lines.push(`PWA 獨立視窗：${standalone ? "是（已安裝到桌面）" : "否（瀏覽器內開啟）"}`);
        } catch {
            // ignore
        }
        try {
            lines.push(`Service Worker：${navigator.serviceWorker?.controller ? "已啟用" : "未啟用"}`);
        } catch {
            // ignore
        }
        try {
            lines.push(`通知許可權：${typeof Notification !== "undefined" ? Notification.permission : "不支援"}`);
        } catch {
            // ignore
        }
        return clip(lines.join("\n"));
    },
};

// ── 答疑文件（可檢索、可翻頁的持續補充 FAQ）──────────

const faqTool: QaTool = {
    name: "答疑文件",
    nativeName: "read_faq_doc",
    parameters: {
        type: "object",
        properties: {
            find: { type: "string", description: "關鍵詞（可空格分隔多個，任一命中即返回該問答條目）" },
            page: { type: "number", description: "不帶 find 時按頁順序閱讀全文，預設第 1 頁" },
        },
    },
    description:
        "檢索產品答疑文件（FAQ）——只用於回答使用者的產品使用問題：功能怎麼用、設定在哪、故障怎麼排查。回答沒把握的產品問題前先查這裡；查不到再讀原始碼求證。注意：開發 APP/小遊戲/劇場所需的執行時協議、宿主 API、manifest/許可權/工具宣告等資料全部在「創作指南」裡，創作任務不要來這裡查資料。",
    schemaLines: [
        "  引數：",
        "    · find (可選) — 關鍵詞，任一命中即返回對應問答條目",
        "    · page (可選) — 不帶 find 時分頁通讀，預設第 1 頁",
        '  呼叫：[執行動作:答疑文件({"find":"備份 遷移"})]',
    ],
    async run(args) {
        const find = typeof args.find === "string" ? args.find.trim() : "";
        if (find) {
            const hits = searchQaFaq(find);
            if (hits.length === 0) {
                return `答疑文件裡沒有找到與「${find}」相關的條目。可換關鍵詞再查，或（已連線倉庫時）用「搜尋倉庫程式碼」「讀取倉庫檔案」從原始碼求證；仍無結論就如實告訴使用者並用「記錄反饋」登記。`;
            }
            return `【答疑文件命中 ${hits.length} 條】\n\n${hits.join("\n\n")}`;
        }
        return readQaFaqPage(args.page);
    },
};

// ── GitHub 只讀工具（僅在配置了倉庫時啟用）──────────

const githubTreeTool: QaTool = {
    name: "倉庫檔案樹",
    nativeName: "repo_file_tree",
    parameters: {
        type: "object",
        properties: { filter: { type: "string", description: "只返回路徑包含該關鍵詞的檔案" } },
    },
    description: "列出已連線 GitHub 倉庫的檔案路徑（可按關鍵詞過濾），用於瞭解程式碼結構、定位檔案。",
    schemaLines: [
        "  引數：",
        "    · filter (可選) — 只返回路徑包含該關鍵詞的檔案/目錄",
        '  呼叫：[執行動作:倉庫檔案樹({})] 或 [執行動作:倉庫檔案樹({"filter":"chat"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。請引導使用者在工坊右上角「倉庫」裡配置。";
        const { entries, truncated } = await getQaGithubTree(config, options?.signal);
        const filter = typeof args.filter === "string" ? args.filter.trim().toLowerCase() : "";
        let files = entries.filter((e) => e.type === "blob");
        if (filter) files = files.filter((e) => e.path.toLowerCase().includes(filter));
        const shown = files.slice(0, 200);
        const head = `倉庫 ${config.owner}/${config.repo}${config.branch ? `@${config.branch}` : ""} 共 ${entries.filter((e) => e.type === "blob").length} 個檔案${filter ? `，匹配「${filter}」${files.length} 個` : ""}${truncated ? "（檔案樹被 GitHub 截斷，僅部分）" : ""}：`;
        return clip(`${head}\n${shown.map((e) => e.path).join("\n")}${files.length > shown.length ? `\n…還有 ${files.length - shown.length} 個` : ""}`);
    },
};

const githubReadTool: QaTool = {
    name: "讀取倉庫檔案",
    nativeName: "read_repo_file",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "檔案路徑，如 lib/chat-engine.ts" },
            start: { type: "number", description: "起始行" },
            end: { type: "number", description: "結束行" },
        },
        required: ["path"],
    },
    description: "讀取已連線 GitHub 倉庫中某個檔案的內容，可指定行範圍。用於檢視具體實現回答程式碼問題。",
    schemaLines: [
        "  引數：",
        "    · path (必填) — 檔案路徑，如 lib/chat-engine.ts",
        "    · start (可選) / end (可選) — 只看第 start 到 end 行",
        '  呼叫：[執行動作:讀取倉庫檔案({"path":"package.json"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        const path = typeof args.path === "string" ? args.path.trim() : "";
        if (!path) return "缺少 path 引數。";
        const file = await readQaGithubFile(config, path, options?.signal);
        const lines = file.text.split("\n");
        const start = typeof args.start === "number" ? Math.max(1, args.start) : 1;
        const end = typeof args.end === "number" ? Math.min(lines.length, args.end) : lines.length;
        const slice = lines.slice(start - 1, end);
        const numbered = slice.map((line, i) => `${start + i}\t${line}`).join("\n");
        const body = `${file.path}（${lines.length} 行，顯示 ${start}-${Math.min(end, lines.length)}）：\n${numbered}`;
        // 讀原始碼按「單頁讀取字元數」截斷（工坊配置可調），截斷時提示用行號範圍續讀
        const limit = getQaPageChars();
        return body.length > limit
            ? `${body.slice(0, limit)}\n…（已截斷，用 start/end 行號範圍繼續讀）`
            : body;
    },
};

const githubSearchTool: QaTool = {
    name: "搜尋倉庫程式碼",
    nativeName: "search_repo_code",
    parameters: {
        type: "object",
        properties: { query: { type: "string", description: "搜尋關鍵詞" } },
        required: ["query"],
    },
    description: "在已連線 GitHub 倉庫裡搜尋程式碼或檔案。有 PAT 時用 GitHub 程式碼搜尋（搜內容），否則按檔案路徑匹配。",
    schemaLines: [
        "  引數：",
        "    · query (必填) — 搜尋關鍵詞",
        '  呼叫：[執行動作:搜尋倉庫程式碼({"query":"sendLLMRequest"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        const query = typeof args.query === "string" ? args.query.trim() : "";
        if (!query) return "缺少 query 引數。";
        const { hits, mode } = await searchQaGithubCode(config, query, options?.signal);
        if (hits.length === 0) return `沒搜到「${query}」（${mode === "path-fallback" ? "按路徑匹配，未配 PAT 無法搜檔案內容" : "程式碼搜尋"}）。`;
        const modeNote = mode === "path-fallback" ? "（按檔案路徑匹配，如需搜檔案內容請配置 PAT）" : "（GitHub 程式碼搜尋）";
        return clip(`搜到 ${hits.length} 個結果${modeNote}：\n${hits.map((h) => h.path).join("\n")}`);
    },
};

const githubHistoryTool: QaTool = {
    name: "提交歷史",
    nativeName: "commit_history",
    parameters: {
        type: "object",
        properties: {
            sha: { type: "string", description: "看這個提交改了什麼（含 diff）" },
            branch: { type: "string" },
            path: { type: "string", description: "只看該檔案的歷史" },
            limit: { type: "number", description: "預設 10" },
        },
    },
    description:
        "檢視倉庫提交歷史；給 sha 時顯示該次提交的改動詳情（每個檔案的 diff）。排查「什麼時候改壞的」時先列歷史再看具體提交。",
    schemaLines: [
        "  引數：",
        "    · sha (可選) — 看這個提交改了什麼（含 diff）",
        "    · branch (可選) / path (可選) / limit (可選，預設 10) — 列歷史時過濾",
        '  呼叫：[執行動作:提交歷史({})] 或 [執行動作:提交歷史({"sha":"abc123"})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        const sha = typeof args.sha === "string" ? args.sha.trim() : "";
        if (sha) {
            const detail = await getQaGithubCommit(config, sha, options?.signal);
            const lines = [`提交 ${detail.sha.slice(0, 10)}：${detail.message.split("\n")[0]}`, `改動 ${detail.files.length} 個檔案：`];
            for (const f of detail.files.slice(0, 10)) {
                lines.push(`--- ${f.filename}（${f.status}，+${f.additions}/-${f.deletions}）`);
                if (f.patch) lines.push(f.patch.slice(0, 600));
            }
            if (detail.files.length > 10) lines.push(`…還有 ${detail.files.length - 10} 個檔案`);
            return clip(lines.join("\n"));
        }
        const branch = typeof args.branch === "string" && args.branch.trim() ? args.branch.trim() : undefined;
        const path = typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined;
        const limit = typeof args.limit === "number" ? args.limit : 10;
        const commits = await listQaGithubCommits(config, { branch, path, limit }, options?.signal);
        if (commits.length === 0) return "沒有提交記錄。";
        return clip(
            `最近 ${commits.length} 次提交${branch ? `（${branch}）` : ""}${path ? `（${path}）` : ""}：\n` +
            commits.map((c) => `${c.sha.slice(0, 10)}  ${c.date.slice(0, 10)}  ${c.author}  ${c.message}`).join("\n") +
            "\n\n想看某次改了什麼，用 sha 引數再調一次。",
        );
    },
};

const githubBranchListTool: QaTool = {
    name: "分支列表",
    nativeName: "list_branches",
    parameters: NOOP_PARAMS,
    description: "列出倉庫所有分支（標註預設分支與工坊當前工作分支）。",
    schemaLines: ["  引數：無", "  呼叫：[執行動作:分支列表({})]"],
    async run(_args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        const { branches, defaultBranch } = await listQaGithubBranches(config, options?.signal);
        return clip(
            `共 ${branches.length} 個分支：\n` +
            branches
                .map((b) => {
                    const marks = [b.name === defaultBranch ? "預設" : "", b.name === config.branch ? "工坊工作分支" : ""].filter(Boolean);
                    return `${b.name}${marks.length ? `（${marks.join("、")}）` : ""}  ${b.sha.slice(0, 10)}`;
                })
                .join("\n"),
        );
    },
};

const githubPullReadTool: QaTool = {
    name: "檢視PR",
    nativeName: "view_pull_request",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "PR 編號；不填列出 PR 列表" },
            state: { type: "string", enum: ["open", "closed", "all"], description: "列表時的狀態過濾，預設 open" },
        },
    },
    description: "不帶 number 時列出 PR（預設 open）；帶 number 時看該 PR 的詳情與改動檔案。",
    schemaLines: [
        "  引數：",
        "    · number (可選) — PR 編號",
        "    · state (可選) — open（預設）/ closed / all，僅列表時有效",
        '  呼叫：[執行動作:檢視PR({})] 或 [執行動作:檢視PR({"number":12})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        const number = typeof args.number === "number" ? args.number : 0;
        if (number > 0) {
            const p = await getQaGithubPull(config, number, options?.signal);
            const lines = [
                `PR #${p.number}「${p.title}」（${p.merged ? "已合併" : p.state}）`,
                `${p.head} → ${p.base}${p.mergeable === false ? "（有衝突，不可自動合併）" : ""}`,
                p.body ? `說明：${p.body.slice(0, 300)}` : "",
                `改動 ${p.files.length} 個檔案：`,
                ...p.files.slice(0, 20).map((f) => `  ${f.filename}（${f.status}，+${f.additions}/-${f.deletions}）`),
                p.htmlUrl,
            ].filter(Boolean);
            return clip(lines.join("\n"));
        }
        const state = args.state === "closed" || args.state === "all" ? args.state : "open";
        const pulls = await listQaGithubPulls(config, state, options?.signal);
        if (pulls.length === 0) return `沒有 ${state} 狀態的 PR。`;
        return clip(
            `${state} PR 共 ${pulls.length} 個：\n` +
            pulls.map((p) => `#${p.number}  ${p.title}（${p.head} → ${p.base}）`).join("\n"),
        );
    },
};

const githubIssueReadTool: QaTool = {
    name: "檢視Issue",
    nativeName: "view_issue",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "issue 編號；不填列出 issue 列表" },
            state: { type: "string", enum: ["open", "closed", "all"], description: "列表時的狀態過濾，預設 open" },
        },
    },
    description: "不帶 number 時列出 issue（預設 open，不含 PR）；帶 number 時看詳情與評論。",
    schemaLines: [
        "  引數：",
        "    · number (可選) — issue 編號",
        "    · state (可選) — open（預設）/ closed / all，僅列表時有效",
        '  呼叫：[執行動作:檢視Issue({})] 或 [執行動作:檢視Issue({"number":41})]',
    ],
    async run(args, options) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        const number = typeof args.number === "number" ? args.number : 0;
        if (number > 0) {
            const issue = await getQaGithubIssue(config, number, options?.signal);
            const lines = [
                `Issue #${issue.number}「${issue.title}」（${issue.state}）`,
                issue.body ? `正文：${issue.body.slice(0, 400)}` : "（無正文）",
                issue.comments.length ? `評論 ${issue.comments.length} 條：` : "（無評論）",
                ...issue.comments.slice(-5).map((c) => `  @${c.author}：${c.body.slice(0, 150)}`),
                issue.htmlUrl,
            ].filter(Boolean);
            return clip(lines.join("\n"));
        }
        const state = args.state === "closed" || args.state === "all" ? args.state : "open";
        const issues = await listQaGithubIssues(config, state, options?.signal);
        if (issues.length === 0) return `沒有 ${state} 狀態的 issue。`;
        return clip(`${state} issue 共 ${issues.length} 個：\n` + issues.map((i) => `#${i.number}  ${i.title}`).join("\n"));
    },
};

const githubBranchTool: QaTool = {
    name: "新建分支",
    nativeName: "create_branch",
    parameters: {
        type: "object",
        properties: {
            name: { type: "string", description: "新分支名，如 feature/dark-mode" },
            from: { type: "string", description: "從哪個分支切出，預設倉庫配置分支/預設分支" },
        },
        required: ["name"],
    },
    description:
        "在已連線倉庫建立新分支（從指定分支或預設分支切出）。建完後可用「提交修改」的 branch 引數往新分支提交。分支已存在時不報錯、直接可用。",
    schemaLines: [
        "  引數：",
        "    · name (必填) — 新分支名，如 feature/dark-mode",
        "    · from (可選) — 從哪個分支切出，預設倉庫配置分支/預設分支",
        '  呼叫：[執行動作:新建分支({"name":"feature/dark-mode"})]',
    ],
    async run(args, context) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        if (!config.token) return "寫操作需要 PAT。請引導使用者在工坊「倉庫」裡填入有寫許可權的 fine-grained PAT。";
        const name = typeof args.name === "string" ? args.name.trim() : "";
        if (!name) return "缺少 name（分支名）。";
        const from = typeof args.from === "string" && args.from.trim() ? args.from.trim() : undefined;
        const result = await createQaBranch(config, { name, from }, context?.signal);
        if (!result.created) return `分支「${name}」已存在，可直接往它提交。`;
        return `✓ 已從「${result.from}」建立分支「${name}」。之後「釋出」type=repo 時用 branch 引數即可提交到該分支。`;
    },
};

// ── 提交暫存區（分段寫入 → 提交引用）────────────────
// 與應用包暫存區同思路：往倉庫新寫大檔案時，單次輸出可能被 max_tokens 截斷——
// 先分多輪 append 到記憶體暫存區，再在「提交修改」裡用 {path, fromStaged:true} 引用。
// 改已有檔案不需要它：走「提交修改」的 find/replace 片段替換。

// 與應用暫存區同理：持久化到 kv，頁面過載後分段寫入/編輯的內容不丟
const COMMIT_STAGING_KEY = "ai_phone_qa_commit_staging_v1";
const COMMIT_STAGING_MEM = new Map<string, string>();
let commitStagingLoaded = false;

function commitStaging(): Map<string, string> {
    if (!commitStagingLoaded) {
        commitStagingLoaded = true;
        try {
            const parsed = JSON.parse(kvGet(COMMIT_STAGING_KEY) || "[]") as Array<[string, string]>;
            if (Array.isArray(parsed)) {
                for (const [key, value] of parsed) {
                    if (typeof key === "string" && typeof value === "string") COMMIT_STAGING_MEM.set(key, value);
                }
            }
        } catch {
            // ignore
        }
    }
    return COMMIT_STAGING_MEM;
}

function persistCommitStaging(): void {
    kvSet(COMMIT_STAGING_KEY, JSON.stringify([...commitStaging()]));
}
const COMMIT_STAGE_MAX_FILES = 40;
const COMMIT_STAGE_MAX_FILE_CHARS = 2_000_000;
const COMMIT_STAGE_MAX_TOTAL_CHARS = 10_000_000;

function commitStagingSummary(): string {
    if (commitStaging().size === 0) return "（提交暫存區為空）";
    return [...commitStaging().entries()].map(([path, c]) => `${path}(${c.length})`).join("、");
}

const githubStageFileTool: QaTool = {
    name: "暫存提交檔案",
    nativeName: "stage_commit_file",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "倉庫內路徑，如 src/app.js" },
            content: { type: "string", description: "檔案內容（文本）" },
            append: { type: "boolean", description: "true=追加到該路徑已暫存內容末尾（大檔案分多輪寫）" },
            clear: { type: "boolean", description: "true=清空整個提交暫存區（重來），此時可不傳 path/content" },
        },
    },
    description:
        "把要提交到倉庫的檔案內容寫入暫存區（只在本機記憶體，不動倉庫）。新寫大檔案超過單次輸出上限時分多輪：首輪寫骨架，後續輪 append=true 追加，絕不會被 max_tokens 截斷。寫完後在「提交修改」的 files 裡用 {path, fromStaged:true} 引用即可提交。改已有檔案優先用「提交修改」的 find/replace 片段替換，不必走暫存。",
    schemaLines: [
        "  引數：",
        "    · path (必填) — 倉庫內路徑",
        "    · content (必填) — 檔案內容（文本）",
        "    · append (可選) — true=追加到該路徑已暫存內容末尾（大檔案分輪寫）",
        "    · clear (可選) — true=清空提交暫存區",
        '  呼叫：[執行動作:暫存提交檔案({"path":"src/app.js","content":"…","append":true})]',
    ],
    async run(args) {
        if (args.clear === true) {
            commitStaging().clear();
            persistCommitStaging();
            return "✓ 提交暫存區已清空。";
        }
        const path = typeof args.path === "string" ? args.path.trim().replace(/^\.?\//, "") : "";
        if (!path || path.includes("..") || path.length > 200) return "path 無效（倉庫內相對路徑，不允許 ..）。";
        const content = typeof args.content === "string" ? args.content : "";
        if (!content) return "缺少 content。";
        if (commitStaging().size >= COMMIT_STAGE_MAX_FILES && !commitStaging().has(path)) return `暫存檔案數已達上限 ${COMMIT_STAGE_MAX_FILES}。`;
        const next = args.append === true ? (commitStaging().get(path) ?? "") + content : content;
        if (next.length > COMMIT_STAGE_MAX_FILE_CHARS) return `單檔案暫存超限（${next.length} > ${COMMIT_STAGE_MAX_FILE_CHARS} 字元）。`;
        let total = next.length;
        for (const [k, c] of commitStaging()) { if (k !== path) total += c.length; }
        if (total > COMMIT_STAGE_MAX_TOTAL_CHARS) return `暫存區總量超限（${total} > ${COMMIT_STAGE_MAX_TOTAL_CHARS} 字元）。`;
        commitStaging().set(path, next);
        persistCommitStaging();
        return `✓ 已暫存 ${path}（當前 ${next.length.toLocaleString()} 字元${args.append === true ? "，本次為追加" : ""}）。暫存區：${commitStagingSummary()}。繼續追加或暫存其他檔案；全部寫完後用「釋出」type=repo 提交（需 message）。`;
    },
};

const githubCommitTool: QaTool = {
    name: "提交修改",
    nativeName: "commit_changes",
    parameters: {
        type: "object",
        properties: {
            message: { type: "string", description: "提交說明（一句話，中文）" },
            files: {
                type: "array",
                description: "要修改的檔案。三種形態：整寫 {path, content}；片段替換 {path, find, replace}（改大檔案用，只輸出改動片段）；引用暫存 {path, fromStaged:true}（新寫大檔案先用「暫存提交檔案」分輪寫完）",
                items: {
                    type: "object",
                    properties: {
                        path: { type: "string" },
                        content: { type: "string", description: "整寫：該檔案完整新內容" },
                        find: { type: "string", description: "片段替換：要被替換的原文片段（須在檔案中唯一，含足夠上下文）" },
                        replace: { type: "string", description: "片段替換：替換後的新片段" },
                        all: { type: "boolean", description: "片段替換：true=替換全部匹配處（預設要求唯一匹配）" },
                        fromStaged: { type: "boolean", description: "true=內容取自「暫存提交檔案」暫存區的同路徑檔案（大檔案分段寫完後用）" },
                    },
                    required: ["path"],
                },
            },
            deletes: { type: "array", items: { type: "string" }, description: "要刪除的檔案路徑" },
            branch: { type: "string", description: "目標分支，預設倉庫預設分支；不存在會自動建立" },
        },
        required: ["message"],
    },
    description:
        "把對倉庫檔案的修改（新增/覆蓋/刪除）提交上去。三種改法：新建/整寫用 {path, content}；改已有大檔案優先用片段替換 {path, find, replace}——只輸出改動片段，省 token 且不會被輸出上限截斷；新寫大檔案先用「暫存提交檔案」分輪寫完，再用 {path, fromStaged:true} 引用。確認模式下會先展示給使用者確認再提交；全自動模式下直接提交。片段替換前先用「讀取倉庫檔案」確認原文。",
    schemaLines: [
        "  引數：",
        "    · message (必填) — 提交說明（一句話，中文）",
        "    · files (可選) — 陣列。整寫：{path, content}；片段替換：{path, find, replace[, all]}——改大檔案優先用它，find 須是檔案中唯一的原文片段（帶足夠上下文），all=true 替換全部匹配；引用暫存：{path, fromStaged:true}——新寫大檔案先「暫存提交檔案」分輪寫完再引用",
        "    · deletes (可選) — 要刪除的檔案路徑陣列；重新命名 = 新路徑寫入 files + 舊路徑放 deletes",
        "    · branch (可選) — 目標分支，預設倉庫預設分支；分支不存在會自動從預設分支建立",
        "    · files 與 deletes 至少給一個",
        '  呼叫：[執行動作:提交修改({"message":"更新標題","files":[{"path":"README.md","find":"# 舊標題","replace":"# 新標題"}]})]',
    ],
    async run(args, context) {
        const config = loadQaGithubConfig();
        if (!config) return "尚未連線 GitHub 倉庫。";
        if (!config.token) return "寫操作需要 PAT。請引導使用者在工坊「倉庫」裡填入有寫許可權的 fine-grained PAT。";
        const message = typeof args.message === "string" ? args.message.trim() : "";
        const rawFiles = Array.isArray(args.files) ? args.files : [];
        // 兩種形態：整寫 {path, content}；片段替換 {path, find, replace[, all]}——
        // 替換在此處解析成完整內容（讀當前檔案→替換→交給原提交管線），確認面板展示的即最終內容
        const files: QaCommitFile[] = [];
        const resolved = new Map<string, string>(); // 同文件多條編輯按順序疊加
        const consumedStaged: string[] = []; // 引用了暫存區的路徑：提案落地後才清空（提交失敗可重試）
        for (const raw of rawFiles) {
            if (!raw || typeof raw !== "object") continue;
            const entry = raw as { path?: unknown; content?: unknown; find?: unknown; replace?: unknown; all?: unknown; fromStaged?: unknown };
            const path = typeof entry.path === "string" ? entry.path.trim() : "";
            if (!path) continue;
            if (entry.fromStaged === true) {
                const stagedKey = commitStaging().has(path) ? path : path.replace(/^\.?\//, "");
                const staged = commitStaging().get(stagedKey);
                if (staged == null) return `檔案 ${path}：提交暫存區裡沒有它。先用「暫存提交檔案」寫入。當前暫存區：${commitStagingSummary()}`;
                resolved.set(path, staged);
                consumedStaged.push(stagedKey);
                continue;
            }
            if (typeof entry.content === "string") {
                resolved.set(path, entry.content);
                continue;
            }
            if (typeof entry.find === "string" && typeof entry.replace === "string") {
                if (!entry.find) return `檔案 ${path}：find 不能為空。`;
                let base = resolved.get(path);
                if (base == null) {
                    try {
                        base = (await readQaGithubFile(config, path, context?.signal)).text;
                    } catch (error) {
                        return `片段替換失敗：讀取 ${path} 出錯——${error instanceof Error ? error.message : String(error)}。新檔案請用 {path, content} 整寫。`;
                    }
                }
                const count = base.split(entry.find).length - 1;
                if (count === 0) return `檔案 ${path}：找不到 find 片段。先用「讀取倉庫檔案」核對原文（注意空格與換行須完全一致）。`;
                if (count > 1 && entry.all !== true) return `檔案 ${path}：find 片段匹配了 ${count} 處。加長片段使其唯一，或加 all:true 替換全部。`;
                base = entry.all === true ? base.split(entry.find).join(entry.replace) : base.replace(entry.find, entry.replace);
                resolved.set(path, base);
                continue;
            }
            return `檔案 ${path}：需給 content（整寫）或 find+replace（片段替換）。`;
        }
        for (const [path, content] of resolved) files.push({ path, content });
        const deletes = (Array.isArray(args.deletes) ? args.deletes : [])
            .map((p) => (typeof p === "string" ? p.trim() : ""))
            .filter(Boolean);
        if (!message) return "缺少 message（提交說明）。";
        if (files.length === 0 && deletes.length === 0) return "files 與 deletes 至少給一個（要提交的檔案或要刪除的路徑）。";
        const branch = typeof args.branch === "string" && args.branch.trim() ? args.branch.trim() : undefined;
        const proposal: QaProposedCommit = { message, branch, files, deletes: deletes.length ? deletes : undefined };
        context?.onStageCommit?.(proposal);
        const summary = [
            files.length ? `改 ${files.length} 個：${files.map((f) => f.path).join("、")}` : "",
            deletes.length ? `刪 ${deletes.length} 個：${deletes.join("、")}` : "",
        ].filter(Boolean).join("；");
        const releaseStaged = () => {
            for (const key of consumedStaged) commitStaging().delete(key);
            if (consumedStaged.length) persistCommitStaging();
        };
        if (context?.autoCommit) {
            // 立即提交：後續工具（建立PR 等）依賴提交已經落到分支上
            if (context.commitNow) {
                const result = await context.commitNow(proposal);
                if (!result.ok) return `提交失敗：${result.error ?? "未知錯誤"}${consumedStaged.length ? "（暫存檔案已保留，可修正後重試）" : ""}。請把失敗原因告訴使用者，不要假裝已提交。`;
                releaseStaged();
                const landed = result.branch || branch || "預設分支";
                const redirectNote = result.redirectedFromDefault
                    ? `預設分支一更新就會上正式站，所以這次改提交到新分支「${landed}」，沒有動預設分支；請接著用建立 PR 把「${landed}」合併回預設分支，並告訴使用者合併前不會上線。`
                    : "";
                return `✓ 已提交（${summary}）到 ${landed}：${result.htmlUrl ?? ""}。${redirectNote}請向使用者簡述你做的修改和影響。`;
            }
            releaseStaged();
            return `修改提案已生成（${summary}），當前是全自動模式，系統會直接提交。請向使用者簡述你做的修改和影響。`;
        }
        // 確認模式：內容已複製進提案（使用者點「應用」時用提案裡的內容），暫存區可釋放
        releaseStaged();
        return `已生成修改提案（${summary}），已在介面展示給使用者，等待使用者點「應用」確認。請告訴使用者你準備做的修改和影響，讓他確認。不要假裝已經提交成功。`;
    },
};

function requireWritableConfig(): { config: NonNullable<ReturnType<typeof loadQaGithubConfig>> } | { error: string } {
    const config = loadQaGithubConfig();
    if (!config) return { error: "尚未連線 GitHub 倉庫。" };
    if (!config.token) return { error: "寫操作需要 PAT。請引導使用者在工坊「倉庫」裡填入有寫許可權的 fine-grained PAT。" };
    return { config };
}

const githubBranchDeleteTool: QaTool = {
    name: "刪除分支",
    nativeName: "delete_branch",
    parameters: {
        type: "object",
        properties: { name: { type: "string", description: "要刪除的分支名" } },
        required: ["name"],
    },
    description: "刪除倉庫分支。預設分支與工坊當前工作分支受保護，不能刪。",
    schemaLines: [
        "  引數：",
        "    · name (必填) — 要刪除的分支名",
        '  呼叫：[執行動作:刪除分支({"name":"feature/old"})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const name = typeof args.name === "string" ? args.name.trim() : "";
        if (!name) return "缺少 name（分支名）。";
        await deleteQaBranch(gate.config, name, context?.signal);
        return `✓ 已刪除分支「${name}」。`;
    },
};

const githubPullCreateTool: QaTool = {
    name: "建立PR",
    nativeName: "create_pull_request",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "PR 標題" },
            head: { type: "string", description: "源分支（改動所在分支）" },
            base: { type: "string", description: "目標分支，預設倉庫預設分支" },
            body: { type: "string", description: "PR 描述" },
        },
        required: ["title", "head"],
    },
    description:
        "從某個分支向目標分支發起 Pull Request（僅限當前已連線的這個倉庫內部）。典型流程：新建分支 → 提交修改到該分支 → 建立PR → 使用者審閱或讓你合併。"
        + "注意：使用者想「把改動貢獻給官方/上游倉庫」時不要用本動作——那要走「對比官方版本 → 提交共同建設貢獻」流程。",
    schemaLines: [
        "  引數：",
        "    · title (必填) — PR 標題",
        "    · head (必填) — 源分支（改動所在分支）",
        "    · base (可選) — 目標分支，預設倉庫預設分支",
        "    · body (可選) — PR 描述",
        '  呼叫：[執行動作:建立PR({"title":"深色模式","head":"feature/dark-mode"})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const title = typeof args.title === "string" ? args.title.trim() : "";
        const head = typeof args.head === "string" ? args.head.trim() : "";
        if (!title || !head) return "缺少 title 或 head（源分支）。";
        const base = typeof args.base === "string" && args.base.trim() ? args.base.trim() : undefined;
        const body = typeof args.body === "string" ? args.body : undefined;
        const result = await createQaPullRequest(gate.config, { title, head, base, body }, context?.signal);
        return `✓ 已建立 PR #${result.number}：${result.htmlUrl}。請把連結給使用者。`;
    },
};

const githubPullMergeTool: QaTool = {
    name: "合併PR",
    nativeName: "merge_pull_request",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "PR 編號" },
            method: { type: "string", enum: ["merge", "squash", "rebase"], description: "合併方式，預設 merge" },
        },
        required: ["number"],
    },
    description: "合併一個 Pull Request。合併前建議先用「檢視PR」確認無衝突；使用者沒明確要求時先詢問再合併。",
    schemaLines: [
        "  引數：",
        "    · number (必填) — PR 編號",
        "    · method (可選) — merge（預設）/ squash / rebase",
        '  呼叫：[執行動作:合併PR({"number":12})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const number = typeof args.number === "number" ? args.number : 0;
        if (number <= 0) return "缺少 number（PR 編號）。";
        const method = args.method === "squash" || args.method === "rebase" ? args.method : "merge";
        const result = await mergeQaPullRequest(gate.config, { number, method }, context?.signal);
        if (!result.merged) return `合併失敗：${result.message || "PR 可能有衝突或已關閉"}。可用「檢視PR」檢查狀態。`;
        return `✓ PR #${number} 已合併（${method}），合併提交 ${result.sha?.slice(0, 10) ?? ""}。`;
    },
};

const githubSyncUpstreamTool: QaTool = {
    name: "同步官方更新",
    nativeName: "sync_fork_with_upstream",
    parameters: {
        type: "object",
        properties: {
            branch: { type: "string", description: "要同步的分支，預設用連線倉庫的預設分支" },
        },
    },
    description:
        "把官方（上游）倉庫的最新提交合並進當前連線的 fork（等同 GitHub 網頁的 Sync fork）。"
        + "無衝突時一鍵完成，使用者自己的改動原樣保留；與官方改動衝突時 GitHub 會拒絕、fork 原樣不動，此時按返回的指引處理。"
        + "僅當連線的倉庫是官方專案的 fork 時有效。",
    schemaLines: [
        "  引數：",
        "    · branch (可選) — 要同步的分支，預設用預設分支",
        '  呼叫：[執行動作:同步官方更新({})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const branch = typeof args.branch === "string" && args.branch.trim()
            ? args.branch.trim()
            : (gate.config.branch || "main");
        const result = await syncQaForkWithUpstream(gate.config, branch, context?.signal);
        if (result.ok) {
            const how = result.mergeType === "fast-forward" ? "快進" : result.mergeType === "merge" ? "合併提交" : (result.mergeType || "已是最新");
            return `✓ 已同步官方更新到 ${branch}（${how}${result.baseBranch ? `，上游 ${result.baseBranch}` : ""}）。使用者自己的改動原樣保留；部署平臺會自動重新構建。`;
        }
        if (result.conflict) {
            return [
                `同步被 GitHub 拒絕：${branch} 上的改動與官方新改動存在衝突，fork 保持原樣、沒有被改動。`,
                "推薦的處理順序：",
                "1. 先把使用者的有效改動貢獻給官方——「對比官方版本」→「提交共同建設貢獻」（拼合路徑不受衝突影響）；",
                "2. 官方採納合併後，改動進入主線，使用者的 fork 可直接重置為官方版本（在 GitHub 網頁 Sync fork 裡選 discard commits），衝突自然消失；",
                "3. 若改動只想自用不貢獻，需要在本地手工解決衝突，超出小坊的能力範圍，如實告知使用者。",
            ].join("\n");
        }
        return `同步失敗：${result.message}。常見原因：連線的倉庫不是官方專案的 fork、分支名不存在、或 token 許可權不足。`;
    },
};

const githubIssueUpdateTool: QaTool = {
    name: "更新Issue",
    nativeName: "update_issue",
    parameters: {
        type: "object",
        properties: {
            number: { type: "number", description: "issue 編號" },
            comment: { type: "string", description: "追加的評論內容" },
            state: { type: "string", enum: ["closed", "open"], description: "closed=關閉，open=重開" },
        },
        required: ["number"],
    },
    description: "給 issue 追加評論、關閉或重新開啟。comment / state 至少給一個。",
    schemaLines: [
        "  引數：",
        "    · number (必填) — issue 編號",
        "    · comment (可選) — 追加的評論內容",
        "    · state (可選) — closed（關閉）/ open（重開）",
        '  呼叫：[執行動作:更新Issue({"number":41,"comment":"已在 v2 修復","state":"closed"})]',
    ],
    async run(args, context) {
        const gate = requireWritableConfig();
        if ("error" in gate) return gate.error;
        const number = typeof args.number === "number" ? args.number : 0;
        if (number <= 0) return "缺少 number（issue 編號）。";
        const comment = typeof args.comment === "string" && args.comment.trim() ? args.comment.trim() : undefined;
        const state = args.state === "closed" || args.state === "open" ? args.state : undefined;
        if (!comment && !state) return "comment 與 state 至少給一個。";
        await updateQaIssue(gate.config, { number, comment, state }, context?.signal);
        const did = [comment ? "已評論" : "", state === "closed" ? "已關閉" : state === "open" ? "已重開" : ""].filter(Boolean).join("、");
        return `✓ Issue #${number} ${did}。`;
    },
};

const GITHUB_TOOLS: QaTool[] = [
    githubTreeTool,
    githubReadTool,
    githubSearchTool,
    githubHistoryTool,
    githubBranchListTool,
    githubPullReadTool,
    githubIssueReadTool,
];
const GITHUB_WRITE_TOOLS: QaTool[] = [
    githubBranchTool,
    githubBranchDeleteTool,
    githubStageFileTool,
    githubCommitTool,
    githubPullCreateTool,
    githubPullMergeTool,
    githubIssueUpdateTool,
];

// ── 登錄檔與執行入口 ──────────────────────────────────

// ── 反饋閉環工具 ──

let feedbackSeq = 0;

const feedbackTool: QaTool = {
    name: "記錄反饋",
    nativeName: "record_feedback",
    parameters: {
        type: "object",
        properties: {
            kind: { type: "string", enum: ["feature", "bug", "other"], description: "反饋型別" },
            title: { type: "string", description: "一句話標題" },
            detail: { type: "string", description: "詳細描述；bug 請含復現步驟與期望行為" },
        },
        required: ["kind", "title", "detail"],
    },
    description:
        "當用戶提出你無法直接處理的核心功能需求或產品級 bug（需要改動應用本體程式碼、而非使用者自己的倉庫或本地設定）時，把它整理成結構化反饋單留存；若已連線 GitHub 倉庫並有寫許可權，會同時建立一個 issue。",
    schemaLines: [
        "  引數：",
        "    · kind (必填) — feature（功能建議）/ bug（問題反饋）/ other",
        "    · title (必填) — 一句話標題",
        "    · detail (必填) — 詳細描述；bug 請含復現步驟與期望行為",
        '  呼叫：[執行動作:記錄反饋({"kind":"feature","title":"希望群聊支援訊息撤回","detail":"…"})]',
    ],
    async run(args, context) {
        const kind = args.kind === "bug" || args.kind === "other" ? args.kind : "feature";
        const title = typeof args.title === "string" ? args.title.trim() : "";
        const detail = typeof args.detail === "string" ? args.detail.trim() : "";
        if (!title || !detail) return "缺少 title 或 detail。";
        feedbackSeq += 1;
        const ticket: QaFeedbackTicket = {
            id: `fb-${Date.now().toString(36)}-${feedbackSeq}`,
            ts: Date.now(),
            kind: kind as QaFeedbackTicket["kind"],
            title,
            detail,
            environment: captureQaEnvironment(),
        };
        saveQaFeedbackTicket(ticket);

        // 優雅降級：連了 GitHub 且有寫許可權就開 issue；否則僅本地留存
        const config = loadQaGithubConfig();
        if (config?.token) {
            try {
                const issue = await createQaIssue(
                    config,
                    { title: `[${ticket.kind}] ${title}`, body: formatQaFeedbackMarkdown(ticket), labels: ["工坊反饋"] },
                    context?.signal,
                );
                updateQaFeedbackTicket(ticket.id, { issueUrl: issue.htmlUrl });
                return `✓ 已記錄反饋並建立 issue #${issue.number}：${issue.htmlUrl}。請告訴使用者已提交，附上 issue 連結。`;
            } catch (error) {
                return `已在本地記錄反饋「${title}」。嘗試建立 GitHub issue 失敗：${error instanceof Error ? error.message : String(error)}。可讓使用者稍後在「倉庫」檢查 PAT 的 Issues 寫許可權。`;
            }
        }
        return `✓ 已在本地記錄反饋「${title}」。當前未連線可寫的 GitHub 倉庫，反饋暫存在本機（使用者可在需要時複製反饋內容發給開發者）。請告知使用者已記錄。`;
    },
};

// ── 統一 CRUD 工具集 ─────────────────────────────────
// 主流 agent 形態：內容與倉庫統一定址（type + name/path + field），每個動作只有
// 一個入口——清單 / 讀取 / 寫入(append 分段) / 編輯(find/replace) / 釋出，再加
// 歸類後的輔助工具。舊工具全部保留為隱藏別名（仍可執行，相容舊會話回放與弱模型
// 記憶裡的舊指令），但不再出現在系統提示裡。

function contentToolByNative(native: string): QaTool {
    const tool = QA_CONTENT_TOOLS.find((t) => t.nativeName === native);
    if (!tool) throw new Error(`內容工具缺失：${native}`);
    return tool;
}

const listTool: QaTool = {
    name: "清單",
    nativeName: "list_items",
    parameters: {
        type: "object",
        properties: {
            scope: { type: "string", enum: ["local", "repo"], description: "local=本機內容（預設）；repo=已連線倉庫的檔案樹" },
            filter: { type: "string", description: "scope=repo 時按路徑關鍵詞過濾" },
        },
    },
    description:
        "看看有什麼。scope=local（預設）：本機自定義 APP、遊戲/劇場草稿箱、本機測試內容、兩個暫存區的狀態；scope=repo：已連線 GitHub 倉庫的檔案樹（可 filter 過濾路徑）。",
    schemaLines: [
        "  引數：",
        "    · scope (可選) — local（預設，本機內容與暫存區）/ repo（倉庫檔案樹）",
        "    · filter (可選) — repo 檔案樹按路徑關鍵詞過濾",
        '  呼叫：[執行動作:清單({})] 或 [執行動作:清單({"scope":"repo","filter":"chat"})]',
    ],
    async run(args, context) {
        if (args.scope === "repo") return githubTreeTool.run({ filter: args.filter }, context);
        const local = await contentToolByNative("list_local_content").run({}, context);
        return `${local}\n${getAppStagingNote()}\n提交暫存區：${commitStaging().size === 0 ? "（空）" : commitStagingSummary()}`;
    },
};

const readTool: QaTool = {
    name: "讀取",
    nativeName: "read_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "內容型別" },
            name: { type: "string", description: "app/game/theater：APP 名 / 遊戲標題 / 劇場檔案名" },
            path: { type: "string", description: "repo：倉庫檔案路徑；app：讀應用暫存區的包檔案（分段寫入時核實進度用）" },
            page: { type: "number", description: "本機內容/暫存檔案較長時分頁，預設第 1 頁（最後一頁可看結尾）" },
            start: { type: "number", description: "repo：起始行" },
            end: { type: "number", description: "repo：結束行" },
        },
        required: ["type"],
    },
    description:
        "讀取一條內容的完整原始碼與欄位：本機 APP/遊戲/劇場用 type+name（可分頁）；倉庫檔案用 type=repo + path（可 start/end 行號範圍，暫存區有未提交修改時讀到的是暫存版本）；應用暫存區的包檔案用 type=app + path。修改前/續寫前先讀，基於真實內容再動手。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app / game / theater / repo",
        "    · name — 本機內容的名稱（type=app/game/theater 已裝內容用）",
        "    · path — 倉庫檔案路徑（type=repo）/ 應用暫存區包檔案路徑（type=app，分段寫入時核實進度）",
        "    · page (可選) — 本機內容/暫存檔案分頁；start/end (可選) — 倉庫檔案行號範圍",
        '  呼叫：[執行動作:讀取({"type":"game","name":"五子棋"})] 或 [執行動作:讀取({"type":"app","path":"index.html","page":2})]',
    ],
    async run(args, context) {
        if (args.type === "repo") {
            // 提交暫存區的工作副本優先：分段寫入/編輯過的檔案，續寫要基於暫存版本而不是倉庫舊版
            const path = typeof args.path === "string" ? args.path.trim().replace(/^\.?\//, "") : "";
            const staged = path ? commitStaging().get(path) : undefined;
            if (staged != null) {
                const lines = staged.split("\n");
                const start = typeof args.start === "number" ? Math.max(1, args.start) : 1;
                const end = typeof args.end === "number" ? Math.min(lines.length, args.end) : lines.length;
                const numbered = lines.slice(start - 1, end).map((line, i) => `${start + i}\t${line}`).join("\n");
                const body = `${path}（提交暫存區的未提交版本，共 ${lines.length} 行，顯示 ${start}-${Math.min(end, lines.length)}）：\n${numbered}`;
                const limit = getQaPageChars();
                return body.length > limit ? `${body.slice(0, limit)}\n…（已截斷，用 start/end 行號範圍繼續讀）` : body;
            }
            return githubReadTool.run({ path: args.path, start: args.start, end: args.end }, context);
        }
        if (args.type === "app" && typeof args.path === "string" && args.path.trim()) {
            return readStagedAppFile(args.path, args.page, args.start, args.end);
        }
        const result = await contentToolByNative("read_local_content").run({ type: args.type, name: args.name, page: args.page }, context);
        if (args.type === "app" && result.startsWith("沒有找到名為") && !getAppStagingNote().includes("（暫存區為空）")) {
            return `${result}\n${getAppStagingNote()}——暫存區檔案還沒安裝，讀它們要用 path 引數（如 {"type":"app","path":"index.html"}）。`;
        }
        return result;
    },
};

const writeTool: QaTool = {
    name: "寫入",
    nativeName: "write_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "寫入目標" },
            name: { type: "string", description: "game/theater：草稿標題（沒有會新建）" },
            path: { type: "string", description: "app：包內路徑（如 index.html / manifest.json）；repo：倉庫檔案路徑" },
            field: { type: "string", description: "game/theater：欄位名。game 預設 gameHtml（還有 pickerHtml/roleSlots/subtitle/synopsis/playNote/tags）；theater 預設 openingHtml（還有 aiInstruction/outputContract/renderRules/renderCss/memorySummaryPrompt/subtitle/synopsis/storyText/tags）" },
            content: { type: "string", description: "內容（roleSlots/renderRules 傳 JSON 陣列文本）" },
            append: { type: "boolean", description: "true=追加到已有內容末尾——大檔案分多輪寫，每段自然收尾，絕不會被輸出上限截斷" },
            base64: { type: "boolean", description: "僅 app：content 是 base64 二進位制（如圖示）" },
        },
        required: ["type", "content"],
    },
    description:
        "寫內容（新建或整體覆蓋，append=true 則分段追加）：app 按包內 path 寫應用暫存區（單檔案應用只需 index.html；完整包加 manifest.json）；game/theater 按 name+field 寫草稿（可逐欄位分多輪寫）；repo 按 path 寫提交暫存區。大檔案必須分段 append，寫完用「釋出」。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app（暫存區，配 path）/ game / theater（草稿，配 name+field）/ repo（提交暫存區，配 path）",
        "    · name / path — 見 type 說明；field (可選) — game 預設 gameHtml，theater 預設 openingHtml",
        "    · content (必填) — 內容；append (可選) — true=追加（大檔案分輪寫）",
        '  呼叫：[執行動作:寫入({"type":"game","name":"五子棋","content":"<!doctype html>…","append":true})]',
    ],
    async run(args, context) {
        if (args.type === "repo") return githubStageFileTool.run({ path: args.path, content: args.content, append: args.append, clear: args.clear }, context);
        if (args.type === "app") return contentToolByNative("stage_app_file").run({ path: args.path, content: args.content, append: args.append, base64: args.base64 }, context);
        return workbenchWriteLocal(args as Record<string, unknown>);
    },
};

const editTool: QaTool = {
    name: "編輯",
    nativeName: "edit_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "編輯目標" },
            name: { type: "string", description: "app：已裝應用名；game/theater：標題（只在本機測試時會自動轉成草稿再改）" },
            path: { type: "string", description: "app：暫存檔案路徑；repo：倉庫檔案路徑" },
            field: { type: "string", description: "game/theater：欄位名，game 預設 gameHtml，theater 預設 openingHtml" },
            find: { type: "string", description: "要被替換的原文片段（須唯一，含足夠上下文；空格換行須與原文完全一致）" },
            replace: { type: "string", description: "替換後的新片段" },
            all: { type: "boolean", description: "true=替換全部匹配處（預設要求唯一匹配）" },
        },
        required: ["type", "find", "replace"],
    },
    description:
        "改已有內容的首選方式（find/replace 片段替換）：只輸出改動片段，省 token 且不會被輸出上限截斷，絕不要整體重寫大檔案。可改：已裝 APP（name）、應用暫存檔案（path）、遊戲/劇場草稿欄位（name+field）、倉庫檔案（type=repo + path，改動進提交暫存區，「釋出」時才提交）。改前先「讀取」核對原文。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app / game / theater / repo",
        "    · name / path / field — 定位目標，見引數說明",
        "    · find (必填) / replace (必填) / all (可選) — 原文片段須唯一，all=true 替換全部",
        '  呼叫：[執行動作:編輯({"type":"game","name":"五子棋","find":"const SIZE = 15","replace":"const SIZE = 19"})]',
    ],
    async run(args, context) {
        if (args.type === "repo") {
            const config = loadQaGithubConfig();
            if (!config) return "尚未連線 GitHub 倉庫。";
            const path = typeof args.path === "string" ? args.path.trim().replace(/^\.?\//, "") : "";
            if (!path) return "編輯 repo 需要 path（倉庫檔案路徑）。";
            const find = typeof args.find === "string" ? args.find : "";
            const replace = typeof args.replace === "string" ? args.replace : "";
            if (!find) return "缺少 find（要被替換的原文片段）。";
            let base = commitStaging().get(path);
            const fromStaging = base != null;
            if (base == null) {
                try {
                    base = (await readQaGithubFile(config, path, context?.signal)).text;
                } catch (error) {
                    return `讀取 ${path} 失敗：${error instanceof Error ? error.message : String(error)}。新檔案請用「寫入」type=repo。`;
                }
            }
            const count = base.split(find).length - 1;
            if (count === 0) return `檔案 ${path}：找不到 find 片段。先用「讀取」type=repo 核對原文（空格與換行須完全一致）。`;
            if (count > 1 && args.all !== true) return `檔案 ${path}：find 片段匹配了 ${count} 處。加長片段使其唯一，或加 all:true 替換全部。`;
            const next = args.all === true ? base.split(find).join(replace) : base.replace(find, replace);
            commitStaging().set(path, next);
            persistCommitStaging();
            return `✓ 已替換 ${path} 的 ${args.all === true ? count : 1} 處並暫存（${fromStaging ? "基於暫存內容" : "基於倉庫當前內容"}，現 ${next.length.toLocaleString()} 字元）。全部修改就緒後用「釋出」type=repo 提交。`;
        }
        return workbenchEditLocal(args as Record<string, unknown>, context);
    },
};

const publishTool: QaTool = {
    name: "釋出",
    nativeName: "publish_item",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater", "repo"], description: "釋出目標" },
            name: { type: "string", description: "app 單檔案時的應用名；game/theater：草稿標題" },
            message: { type: "string", description: "repo：提交說明（必填）" },
            branch: { type: "string", description: "repo：目標分支，預設倉庫預設分支，不存在會自動建立" },
            deletes: { type: "array", items: { type: "string" }, description: "repo：要刪除的檔案路徑" },
            description: { type: "string", description: "app：一句話簡介" },
            permissions: { type: "array", items: { type: "string" }, description: "app：覆蓋預設許可權集" },
            clear: { type: "boolean", description: "true=不釋出，只清空對應暫存區（app/repo）" },
        },
        required: ["type"],
    },
    description:
        "把寫好的內容落地：app=用應用暫存區組包安裝到桌面（有 manifest.json 走完整包，只有 index.html 時配 name 走單檔案）；game/theater=把草稿裝進本機測試（遊戲大廳/黑市劇場）；repo=把提交暫存區的全部修改提交到倉庫（需 message，確認模式會先給使用者確認）。app/game 釋出前會做結構體檢（文件收尾位置、script 配平、內聯指令碼語法試編譯），不過會返回具體問題——按提示「編輯」修復後重新發布即可。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app / game / theater / repo",
        "    · name — app 單檔案應用名 / game、theater 草稿標題",
        "    · message (repo 必填) / branch / deletes — 提交說明、目標分支、要刪除的路徑",
        "    · clear (可選) — true=只清空對應暫存區",
        '  呼叫：[執行動作:釋出({"type":"game","name":"五子棋"})] 或 [執行動作:釋出({"type":"repo","message":"修復計分"})]',
    ],
    async run(args, context) {
        if (args.type === "repo") {
            if (args.clear === true) {
                commitStaging().clear();
                persistCommitStaging();
                return "✓ 提交暫存區已清空。";
            }
            const deletes = Array.isArray(args.deletes) ? args.deletes : [];
            if (commitStaging().size === 0 && deletes.length === 0) return "提交暫存區為空，也沒有 deletes。先用「寫入」或「編輯」type=repo 修改檔案。";
            const message = typeof args.message === "string" ? args.message.trim() : "";
            if (!message) return "釋出 repo 需要 message（提交說明）。";
            const files = [...commitStaging().keys()].map((path) => ({ path, fromStaged: true }));
            return githubCommitTool.run({ message, branch: args.branch, files, deletes: deletes.length ? deletes : undefined }, context);
        }
        return workbenchPublishLocal(args as Record<string, unknown>, context);
    },
};

const diagnoseTool: QaTool = {
    name: "環境體檢",
    nativeName: "env_check",
    parameters: {
        type: "object",
        properties: {
            scope: { type: "string", enum: ["api", "storage", "errors", "device"], description: "檢查什麼：api=LLM API 連通性；storage=瀏覽器儲存佔用；errors=執行時報錯收集（見工具說明的覆蓋範圍）；device=裝置與執行環境" },
            name: { type: "string", description: "scope=api 時只測指定名稱的配置" },
        },
        required: ["scope"],
    },
    description:
        "檢查執行環境本身是否健康：api=逐個真實測試已配置的 LLM API 連通性；storage=儲存配額與佔用；device=瀏覽器/視口/PWA/通知許可權；errors=本次會話收集到的執行時報錯（宿主頁面 + 本機測試遊戲/劇場 iframe）與 LLM 請求快照。它只看環境，不分析任何內容程式碼——某個 APP/遊戲自身功能不對，用「讀取」看它的原始碼。",
    schemaLines: [
        "  引數：",
        "    · scope (必填) — api / storage / errors / device",
        "    · name (可選) — scope=api 時只測該名稱的配置",
        '  呼叫：[執行動作:環境體檢({"scope":"api"})]',
    ],
    async run(args, context) {
        if (args.scope === "api") return apiCheckTool.run({ name: args.name }, context);
        if (args.scope === "storage") return storageReportTool.run({}, context);
        if (args.scope === "errors") return errorLogTool.run({}, context);
        if (args.scope === "device") return deviceInfoTool.run({}, context);
        return "scope 需為 api / storage / errors / device 之一。";
    },
};

// 「診斷」舊名別名：改名「環境體檢」前的會話回放/弱模型舊指令仍可執行（隱藏，不進提示詞）
const diagnoseLegacyAliasTool: QaTool = {
    name: "診斷",
    nativeName: "run_diagnostics",
    parameters: diagnoseTool.parameters,
    description: diagnoseTool.description,
    schemaLines: diagnoseTool.schemaLines,
    run: (args, context) => diagnoseTool.run(args, context),
};

const repoQueryTool: QaTool = {
    name: "倉庫查詢",
    nativeName: "repo_query",
    parameters: {
        type: "object",
        properties: {
            kind: { type: "string", enum: ["commits", "branches", "pulls", "issues"], description: "查什麼，預設 commits" },
            sha: { type: "string", description: "commits：看該提交的改動詳情（含 diff）" },
            number: { type: "number", description: "pulls/issues：編號，不填列出列表" },
            state: { type: "string", enum: ["open", "closed", "all"], description: "pulls/issues 列表狀態過濾，預設 open" },
            branch: { type: "string", description: "commits：按分支過濾" },
            path: { type: "string", description: "commits：只看該檔案的歷史" },
            limit: { type: "number", description: "commits：條數，預設 10" },
        },
    },
    description:
        "查倉庫狀態：kind=commits（預設）看提交歷史或某次提交的 diff（sha）；branches 列分支；pulls 列 PR 或看詳情（number）；issues 列 issue 或看詳情與評論（number）。",
    schemaLines: [
        "  引數：",
        "    · kind (可選) — commits（預設）/ branches / pulls / issues",
        "    · sha / number / state / branch / path / limit — 按 kind 取用",
        '  呼叫：[執行動作:倉庫查詢({"kind":"pulls"})] 或 [執行動作:倉庫查詢({"sha":"abc123"})]',
    ],
    async run(args, context) {
        const kind = typeof args.kind === "string" ? args.kind : "";
        if (kind === "branches") return githubBranchListTool.run({}, context);
        if (kind === "pulls") return githubPullReadTool.run({ number: args.number, state: args.state }, context);
        if (kind === "issues") return githubIssueReadTool.run({ number: args.number, state: args.state }, context);
        return githubHistoryTool.run({ sha: args.sha, branch: args.branch, path: args.path, limit: args.limit }, context);
    },
};

const branchOpsTool: QaTool = {
    name: "分支管理",
    nativeName: "branch_ops",
    parameters: {
        type: "object",
        properties: {
            action: { type: "string", enum: ["create", "delete"], description: "create=新建分支；delete=刪除分支" },
            name: { type: "string", description: "分支名" },
            from: { type: "string", description: "create：從哪個分支切出，預設倉庫配置分支/預設分支" },
        },
        required: ["action", "name"],
    },
    description:
        "管理倉庫分支：create 新建（已存在不報錯，之後「釋出」type=repo 用 branch 引數提交過去）；delete 刪除（預設分支與工坊工作分支受保護）。",
    schemaLines: [
        "  引數：",
        "    · action (必填) — create / delete",
        "    · name (必填) — 分支名；from (可選) — create 時的源分支",
        '  呼叫：[執行動作:分支管理({"action":"create","name":"feature/dark-mode"})]',
    ],
    async run(args, context) {
        if (args.action === "delete") return githubBranchDeleteTool.run({ name: args.name }, context);
        if (args.action === "create") return githubBranchTool.run({ name: args.name, from: args.from }, context);
        return "action 需為 create / delete。";
    },
};

// ── 登錄檔 ───────────────────────────────────────────

// 舊工具分組（隱藏別名：仍可執行，不進系統提示）
const BASE_TOOLS: QaTool[] = [apiCheckTool, storageReportTool, errorLogTool, deviceInfoTool, feedbackTool, faqTool, ...QA_CONTENT_TOOLS];

// 暴露給模型的統一工具集
const UNIFIED_BASE_TOOLS: QaTool[] = [
    listTool,
    readTool,
    writeTool,
    editTool,
    publishTool,
    contentToolByNative("read_creation_guide"),
    faqTool,
    contentToolByNative("export_local_content"),
    // 共同建設：貢獻改動給官方倉庫（讀側公共介面，提交走集市中轉，與「連線倉庫」無關）
    contentToolByNative("compare_with_official"),
    contentToolByNative("read_contrib_diff"),
    contentToolByNative("submit_contribution"),
    diagnoseTool,
    feedbackTool,
];
const UNIFIED_GITHUB_READ_TOOLS: QaTool[] = [githubSearchTool, repoQueryTool];
const UNIFIED_GITHUB_WRITE_TOOLS: QaTool[] = [branchOpsTool, githubPullCreateTool, githubPullMergeTool, githubIssueUpdateTool, githubSyncUpstreamTool];

/** 當前可用工具集：統一 CRUD + 輔助 + （已連線倉庫）查詢 + （有 PAT）寫入 + （已連線角色電腦）工作機。 */
export function getQaTools(): QaTool[] {
    const config = loadQaGithubConfig();
    const tools = [...UNIFIED_BASE_TOOLS];
    if (config) tools.push(...UNIFIED_GITHUB_READ_TOOLS);
    if (config?.token) tools.push(...UNIFIED_GITHUB_WRITE_TOOLS);
    if (isWorkshopComputerEnabled()) tools.push(...QA_COMPUTER_TOOLS);
    return tools;
}

// 全量登錄檔（store 裡用於工具名對映與執行查詢）：統一工具 + 全部舊工具隱藏別名，
// Set 去重（部分工具兩邊都在）
export const QA_TOOLS: QaTool[] = [...new Set([
    ...UNIFIED_BASE_TOOLS,
    ...UNIFIED_GITHUB_READ_TOOLS,
    ...UNIFIED_GITHUB_WRITE_TOOLS,
    ...QA_COMPUTER_TOOLS,
    ...QA_COMPUTER_ALIAS_TOOLS,
    diagnoseLegacyAliasTool,
    ...BASE_TOOLS,
    ...GITHUB_TOOLS,
    ...GITHUB_WRITE_TOOLS,
])];

// ── 原生工具協議（function calling）────────────────────

export type QaNativeToolDefinition = { name: string; description: string; parameters: Record<string, unknown> };

/** 當前可用工具的原生定義（供請求體 tools 欄位用）。 */
export function getQaNativeToolDefinitions(): QaNativeToolDefinition[] {
    return getQaTools().map((tool) => ({
        name: tool.nativeName,
        description: tool.description,
        parameters: tool.parameters,
    }));
}

/** 原生英文名 → 中文工具名（執行與 UI 展示都用中文名）。 */
export function buildQaNativeNameMap(): Map<string, string> {
    return new Map(QA_TOOLS.map((tool) => [tool.nativeName, tool.name]));
}

export function buildQaToolsPrompt(): string {
    const tools = getQaTools();
    const lines: string[] = [];
    lines.push("===== 你的工具 =====");
    lines.push("排查使用者問題先分診，再選工具，不要憑空猜測、也不要把工具挨個跑一遍：");
    lines.push("· 某個 APP/遊戲/劇場自身行為不對（介面不顯示、按鈕沒反應、資料不對）→ 這是它的程式碼問題，「讀取」它的原始碼定位邏輯，與環境無關；");
    lines.push("· 環境問題（API 連不上、儲存滿、整個頁面崩潰報錯、裝置相容）→「環境體檢」對應 scope；");
    lines.push("· 產品用法問題（功能怎麼用、設定在哪）→「答疑文件」。");
    lines.push("可用工具：");
    lines.push("");
    for (const tool of tools) {
        lines.push(`【${tool.name}】${tool.description}`);
        lines.push(...tool.schemaLines);
        lines.push("");
    }
    lines.push("===== 呼叫規則 =====");
    lines.push('· 執行動作：使用 [執行動作:工具名({"引數":"值"})] 格式，無引數時用 [執行動作:工具名({})]');
    lines.push("· 一條回覆裡可以呼叫多個工具；呼叫後等待系統返回工具結果再繼續分析");
    lines.push("· 產品問題沒把握時先用「答疑文件」按關鍵詞檢索；文件查不到且已連線倉庫時再查原始碼；仍無結論就如實說明");
    lines.push("· 回答程式碼問題時，先用「清單」scope=repo 或「搜尋倉庫程式碼」定位，再用「讀取」type=repo 看具體實現，基於真實程式碼作答");
    lines.push("· 使用者想要新 APP/小遊戲/劇場時：先用「創作指南」讀對應型別的製作說明（可分頁），用「寫入」寫內容（可能超出輸出預算的大檔案才分段 append），寫完「釋出」裝進本機，最後告訴使用者去哪裡開啟；同名會更新。創作所需的協議/API/宣告資料一律以「創作指南」為準，不要查「答疑文件」——那是給使用者答疑用的");
    lines.push("· 改已有內容（本機或倉庫）一律先「讀取」核對原文，再用「編輯」find/replace 只改動片段，絕不整體重寫大檔案；改完本機內容重新「釋出」生效");
    lines.push("· 收到工具結果後，用人話向用戶解釋結論和建議，不要原樣羅列");
    lines.push("· 不需要工具時直接回覆文字");
    return lines.join("\n");
}

/**
 * 工具行副標題：從引數裡提煉一句人能看懂的摘要（統一工具名太泛，"讀取/寫入"
 * 不帶引數沒有資訊量）。規則通用，舊工具的 title/query/path 也能覆蓋。
 * 例：讀取 → repo:lib/chat-engine.ts 1-80行；寫入 → app:index.html 3.2k字·追加。
 */
export function formatQaToolSubtitle(name: string, args?: Record<string, unknown>): string {
    void name;
    if (!args || typeof args !== "object") return "";
    const str = (v: unknown): string => (typeof v === "string" && v.trim() ? v.trim() : "");
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const clipText = (v: string, max: number): string => (v.length > max ? `${v.slice(0, max)}…` : v);

    const kind = str(args.type) || str(args.scope) || str(args.kind) || str(args.action);
    const target = str(args.path) || str(args.name) || str(args.title);
    const field = str(args.field);
    const parts: string[] = [];
    if (kind && target) parts.push(`${kind}:${clipText(target, 36)}${field ? `·${field}` : ""}`);
    else if (kind) parts.push(kind + (field ? `·${field}` : ""));
    else if (target) parts.push(clipText(target, 36) + (field ? `·${field}` : ""));

    const query = str(args.query) || (!target ? str(args.find) : "");
    if (query) parts.push(clipText(query, 24));
    const sha = str(args.sha);
    if (sha) parts.push(sha.slice(0, 8));
    const number = num(args.number);
    if (number != null) parts.push(`#${number}`);
    const page = num(args.page);
    if (page != null && page > 1) parts.push(`第${page}頁`);
    const start = num(args.start);
    const end = num(args.end);
    if (start != null || end != null) parts.push(`${start ?? 1}-${end ?? ""}行`);

    const contentLen = typeof args.content === "string" ? args.content.length : 0;
    if (contentLen > 0) {
        const size = contentLen >= 1000 ? `${(contentLen / 1000).toFixed(1)}k` : String(contentLen);
        parts.push(`${size}字${args.append === true ? "·追加" : ""}`);
    } else if (args.append === true) {
        parts.push("追加");
    }
    if (args.fromDraft === true) parts.push("從草稿");
    if (args.fromStaged === true) parts.push("從暫存");
    if (args.clear === true) parts.push("清空");
    const message = str(args.message);
    if (message) parts.push(clipText(message, 20));
    return parts.join(" ");
}

export async function runQaToolCall(call: ToolCall, context?: QaToolContext): Promise<QaToolRunResult> {
    const tool = QA_TOOLS.find((t) => t.name === call.name);
    if (!tool) {
        return { name: call.name, success: false, resultForModel: `未知工具「${call.name}」。可用工具：${getQaTools().map((t) => t.name).join("、")}` };
    }
    try {
        const result = await tool.run(call.args ?? {}, context);
        return { name: call.name, success: true, resultForModel: result };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { name: call.name, success: false, resultForModel: `工具執行失敗：${message.slice(0, 300)}` };
    }
}
