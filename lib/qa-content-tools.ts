// ── 工坊內容開發工場（P2b）──────────────────────────
// 讓工坊 agent 把寫好的內容直接裝進本機：自定義 APP、小遊戲（遊戲大廳·本機測試）、
// 黑市劇場（工作室·本機測試）。全部只寫瀏覽器本地儲存，可在對應 UI 裡刪除，不碰遠端。

import { getQaPageChars } from "./qa-prefs";
import { createCustomAppPackageFile } from "./custom-app-package";
import { downloadFile } from "./download-utils";
import {
    parseGameRoleSlots,
    upsertLocalTestGame,
    isLocalTestGameId,
    loadGameState,
    loadGameDrafts,
    saveGameDrafts,
} from "./game-storage";
import type { GameHallDraft, GameRoleSlot, GameTemplate, GameTemplateDraft } from "./game-types";
import { kvGet, kvSet } from "./kv-db";
import { GAME_CREATOR_GUIDE_MD, GAME_EMPTY_PICKER_HTML } from "./game-creator-guide";
import {
    upsertLocalTestTheater,
    isLocalTestTheaterId,
    loadBlackMarketState,
} from "./black-market-storage";
import type { BlackMarketTheaterTemplate } from "./black-market-types";
import {
    loadInstalledCustomApps,
    saveInstalledCustomAppsAsync,
    installCustomAppAsync,
    generateCustomAppRuntimeId,
    normalizeCustomAppManifestId,
    loadCustomAppPackage,
    CUSTOM_APP_PLACE_DESKTOP_EVENT,
} from "./custom-app-storage";
import { applyCustomAppRegistrationsAsync, formatCustomAppRegistrationSummary } from "./custom-app-registration";
import {
    UPSTREAM_REPO,
    compareForkWithUpstream,
    fetchForkFileText,
    fetchUpstreamFileText,
    loadContribFork,
    normalizeForkRepo,
    saveContribFork,
    submitContribution,
    type ContribCompareResult,
} from "./community-contrib";
import { loadQaGithubConfig } from "./qa-github";
import { loadUploadConfig } from "./resource-hub-upload";
import { CUSTOM_APP_CREATOR_GUIDE_MD } from "./custom-app-creator-guide";
import { fetchCustomAppMarketItems, fetchMyCustomAppMarketItems } from "./custom-app-market-client";
import { buildMarketItemByAppId, classifyInstalledApp, type MarketOwnershipData } from "./custom-app-ownership";
import type { CustomAppPermission, InstalledCustomApp } from "./custom-app-types";

/** 本輪對話建立的內容條目（供工坊內預覽開啟） */
export type QaCreatedContent = {
    type: "app" | "game" | "theater";
    /** app→安裝應用 id；game/theater→本機測試 localId */
    refId: string;
    title: string;
};

// 與 qa-agent-tools 的 QaTool 結構保持一致（避免迴圈依賴，這裡重複宣告最小形狀）
type QaContentTool = {
    name: string;
    /** 原生工具協議的穩定英文名（function 名僅允許 ASCII） */
    nativeName: string;
    description: string;
    schemaLines: string[];
    /** 原生工具協議的 JSON Schema 引數定義 */
    parameters: Record<string, unknown>;
    run: (
        args: Record<string, unknown>,
        context?: { signal?: AbortSignal; onContentCreated?: (item: QaCreatedContent) => void },
    ) => Promise<string>;
};

// ── 小工具 ──

function text(value: unknown, max = 4000): string {
    return typeof value === "string" ? value.slice(0, max).trim() : "";
}

/** 由標題生成穩定 slug：同名內容反覆安裝會更新同一條目（冪等）。 */
function stableSlug(seed: string): string {
    let hash = 5381;
    for (let i = 0; i < seed.length; i++) hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
    return hash.toString(36);
}

function normalizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => text(item, maxLen))
        .filter(Boolean)
        .slice(0, maxItems);
}

// ── 創作指南（按需取文件，模型寫內容前先讀）──

const THEATER_GUIDE_MD = `# 黑市劇場（夜間檔案）製作說明

一個劇場 = 一段有開場、有回合限制、有輸出規則的互動小劇。執行時由場景引擎驅動：
你寫的 aiInstruction 會作為系統提示詞交給使用者選定角色的 LLM，逐回合生成劇情。

## 欄位
- title（必填）：檔案名
- aiInstruction（必填，核心）：給 AI 的完整演出指令。寫清世界觀、角色行為規則、
  每回合輸出什麼。支援宏：{{char}}=角色名、{{user}}=使用者名稱。
- openingHtml（必填）：開場畫面 HTML（純靜態展示，無 JS 互動協議），
  使用者點開檔案先看到它，再進入正戲。
- outputContract（可選）：輸出契約，會附在指令後，用於約束每回合輸出格式
  （例如固定段落結構、必須包含的標記）。
- durationTurns（可選，預設 8，1-30）：回合數上限，到達後劇場收檔。
- renderRules（可選陣列）：正則渲染規則 {pattern, flags, className, template}，
  把 AI 輸出裡匹配的文本包裝成帶樣式的片段（template 裡 $1 引用捕獲組）。
- renderCss（可選）：配合 renderRules 的自定義 CSS。
- memorySummaryPrompt（可選）：收檔時把劇情總結寫入角色記憶用的提示詞。
- subtitle / synopsis / storyText / tags / rarity(common|rare|legend|encrypted) / glyph：陳列資訊。

## 建議
- aiInstruction 用分節結構：【背景】【你扮演】【每回合規則】【禁止】。
- 想要花字/特效：renderRules 匹配 AI 按 outputContract 輸出的標記，renderCss 上樣式。
- 寫完用「上架本機劇場」裝進 黑市劇場 → 工作室 → 本機測試，可反覆試演（寫記憶、可刪除）。`;

// ── 釋出前結構體檢 ────────────────────────────────────
// 攔下"裝上才發現全按鈕失靈"的兩類事故：①分段接縫把文件提前收尾（</html> 後
// 還掛著幾萬字，瀏覽器當純文本）；②內聯指令碼語法錯誤（一個多餘的大括號讓整塊
// 指令碼被拒絕執行）。體檢不過 → 拒絕安裝並返回具體問題，模型用「編輯」修復。

const SCRIPT_BLOCK_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

function validateGeneratedHtml(html: string, fileLabel: string): string | null {
    const problems: string[] = [];
    const lower = html.toLowerCase();
    const htmlClose = lower.lastIndexOf("</html>");
    if (htmlClose !== -1) {
        const after = html.slice(htmlClose + "</html>".length).trim();
        if (after) {
            problems.push(`</html> 之後還有 ${after.length.toLocaleString()} 字元內容——文件被提前收尾（分段接縫常見錯誤），這些內容會被瀏覽器當純文本，程式碼不執行`);
        }
    }
    // 配平檢查基於"完整塊剝離後是否還有孤立標籤"：字串裡出現 </script> 時
    // 真實瀏覽器同樣會提前終止指令碼，標出來是正確行為
    const withoutBlocks = html.replace(SCRIPT_BLOCK_RE, "");
    if (/<script\b/i.test(withoutBlocks) || /<\/script>/i.test(withoutBlocks)) {
        problems.push("存在未配對的 <script> 標籤（多餘的開/閉標籤，或指令碼字串裡出現了 </script>）");
    }
    // 內聯指令碼試編譯：語法錯誤會讓整塊指令碼被瀏覽器靜默拒絕執行
    let match: RegExpExecArray | null;
    let blockIndex = 0;
    SCRIPT_BLOCK_RE.lastIndex = 0;
    while ((match = SCRIPT_BLOCK_RE.exec(html)) !== null) {
        blockIndex += 1;
        const attrs = match[1] ?? "";
        if (/\bsrc\s*=/i.test(attrs)) continue;
        const typeAttr = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
        if (typeAttr && !/javascript/i.test(typeAttr)) continue; // module/json 等語法不同，跳過
        const code = match[2] ?? "";
        if (!code.trim()) continue;
        try {
            // eslint-disable-next-line no-new-func
            new Function(code);
        } catch (error) {
            const line = html.slice(0, match.index).split("\n").length;
            problems.push(`第 ${blockIndex} 個指令碼塊（約第 ${line} 行起）語法錯誤：${error instanceof Error ? error.message : String(error)}——整塊指令碼會被瀏覽器拒絕執行，所有互動失靈`);
        }
    }
    if (problems.length === 0) return null;
    return `${fileLabel} 釋出體檢未通過，已拒絕安裝：\n${problems.map((p) => `· ${p}`).join("\n")}\n用「讀取」核對對應位置原文，用「編輯」修復後重新發布。`;
}

const contentGuideTool: QaContentTool = {
    name: "創作指南",
    nativeName: "read_creation_guide",
    description:
        "讀取三類本機內容的官方製作說明（自定義APP / 小遊戲 / 黑市劇場）。動手寫內容前必讀：包含執行時協議、可用 API、欄位含義與限制。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app / game / theater",
        "    · page (可選) — 指南較長時分頁返回，預設第 1 頁",
        '  呼叫：[執行動作:創作指南({"type":"game"})]',
    ],
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater"], description: "內容型別" },
            page: { type: "number", description: "頁碼，預設 1" },
        },
        required: ["type"],
    },
    async run(args) {
        const type = text(args.type, 20);
        const guide =
            type === "app" ? CUSTOM_APP_CREATOR_GUIDE_MD
            : type === "game" ? GAME_CREATOR_GUIDE_MD
            : type === "theater" ? THEATER_GUIDE_MD
            : null;
        if (!guide) return "type 需為 app / game / theater 之一。";
        const pageSize = getQaPageChars();
        const pages = Math.max(1, Math.ceil(guide.length / pageSize));
        const page = Math.min(pages, Math.max(1, typeof args.page === "number" ? Math.floor(args.page) : 1));
        const slice = guide.slice((page - 1) * pageSize, page * pageSize);
        const head = `【${type} 創作指南 第 ${page}/${pages} 頁】${pages > 1 ? `（還有內容，用 page 引數翻頁）` : ""}`;
        return `${head}\n${slice}`;
    },
};

// ── 安裝自定義 APP ──

const SINGLE_HTML_APP_PERMISSIONS: CustomAppPermission[] = [
    "app.data.read",
    "app.data.write",
    "app.manifest.read",
    "characters.read",
    "user.persona.read",
    "memory.readCore",
    "memory.readLongTerm",
    "memory.readShortTerm",
    "memory.search",
    "ai.generate",
    "chat.read",
    "chat.sendMessage",
    "chat.sendCard",
    "chat.requestReply",
    "chat.contacts.write",
    "ui.toast",
    "notifications.read",
    "notifications.write",
    "tasks.schedule",
    "wallet.read",
    "wallet.pay",
];

const installAppTool: QaContentTool = {
    name: "安裝本機應用",
    nativeName: "install_local_app",
    parameters: {
        type: "object",
        properties: {
            name: { type: "string", description: "應用名（顯示在桌面）" },
            html: { type: "string", description: "完整單檔案 HTML（含內聯 CSS/JS）" },
            description: { type: "string", description: "一句話簡介" },
            permissions: { type: "array", items: { type: "string" }, description: "可選：覆蓋預設許可權集（如需要 chat.tools 等）。不填用單檔案預設許可權" },
        },
        required: ["name", "html"],
    },
    description:
        "把寫好的單檔案 HTML 自定義 APP 直接安裝到使用者的小手機桌面（等同使用者手動匯入單 HTML）。同名應用會原地更新（保留應用資料）。寫之前先讀「創作指南」type=app 瞭解宿主 API。",
    schemaLines: [
        "  引數：",
        "    · name (必填) — 應用名（會顯示在桌面）",
        "    · html (必填) — 完整單檔案 HTML（含內聯 CSS/JS）",
        "    · description (可選) — 一句話簡介",
        "    · permissions (可選) — 許可權陣列，覆蓋預設許可權集（如 chat.tools）；不填用單檔案預設許可權",
        '  呼叫：[執行動作:安裝本機應用({"name":"番茄鍾","html":"<!doctype html>…"})]',
    ],
    async run(args, context) {
        const name = text(args.name, 60);
        const html = typeof args.html === "string" ? args.html : "";
        if (!name) return "缺少 name（應用名）。";
        if (!html.trim()) return "缺少 html（完整單檔案 HTML 內容）。";
        const problem = validateGeneratedHtml(html, `應用「${name}」的 HTML`);
        if (problem) return problem;
        const description = text(args.description, 200);
        // 可選自定義許可權：透傳字串，讀取時 normalizeInstalledApp 會過濾無效項
        const customPerms = Array.isArray(args.permissions)
            ? ([...new Set(args.permissions.filter((v): v is string => typeof v === "string" && v.length < 60))] as CustomAppPermission[])
            : null;
        const perms = customPerms?.length ? customPerms : SINGLE_HTML_APP_PERMISSIONS;
        const now = new Date().toISOString();

        const apps = loadInstalledCustomApps();
        const existing = apps.find((app) => app.name.trim().toLowerCase() === name.toLowerCase());
        if (existing) {
            const denial = await denyIfOthersMarketApp(existing, "覆蓋");
            if (denial) return `${denial}\n想建立自己的應用請換一個名稱。`;
            const updated: InstalledCustomApp = {
                ...existing,
                entryHtml: html,
                permissions: customPerms?.length ? perms : existing.permissions,
                manifest: customPerms?.length ? { ...existing.manifest, permissions: perms } : existing.manifest,
                description: description || existing.description,
                // 關聯市場版的 APP 被改動：與 UI 編輯/換包一致，標記有未釋出改動
                hasUnpublishedChanges: existing.marketItemId ? true : existing.hasUnpublishedChanges,
                updatedAt: now,
            };
            await saveInstalledCustomAppsAsync([updated, ...apps.filter((app) => app.id !== existing.id)]);
            context?.onContentCreated?.({ type: "app", refId: existing.id, title: name });
            const linkedNote = existing.marketItemId ? "該 APP 已上架，本地測試卡片會顯示「有未釋出改動」，使用者點「釋出」即可提交更新到市場。" : "";
            return `✓ 已更新本機應用「${name}」（應用資料保留）。${linkedNote}請告訴使用者：點輸入框旁的預覽按鈕即可直接開啟，或到桌面找「${name}」。`;
        }

        const app: InstalledCustomApp = {
            id: generateCustomAppRuntimeId(name),
            name,
            version: "1.0.0",
            description: description || undefined,
            entryHtml: html,
            permissions: perms,
            manifest: {
                id: normalizeCustomAppManifestId(name),
                name,
                version: "1.0.0",
                entry: "index.html",
                permissions: perms,
            },
            assets: {},
            installedAt: now,
            updatedAt: now,
        };
        await installCustomAppAsync(app);
        // 請求桌面為新應用擺放圖示（應用市場安裝走同一落位邏輯）
        window.dispatchEvent(new CustomEvent(CUSTOM_APP_PLACE_DESKTOP_EVENT, { detail: { appId: app.id } }));
        context?.onContentCreated?.({ type: "app", refId: app.id, title: name });
        return `✓ 已安裝本機應用「${name}」。請告訴使用者：點輸入框旁的預覽按鈕即可直接開啟測試；應用圖示也已放到桌面，長按可解除安裝。`;
    },
};

// ── 應用包暫存區（分段寫入 → 組包安裝）──────────────
// 解決兩個問題：① 模型單次輸出有 max_tokens 上限，大 HTML 一次寫不完——分多輪
// 追加暫存；② 單檔案安裝沒有 manifest 宣告（許可權 / chat.tools 工具）——暫存區
// 支援完整應用包（manifest.json + 入口 + presets.json + 資源），組包後與上傳 zip 等價。

type StagedAppFile = { text?: string; base64?: string };

// 暫存區持久化到 kv（IndexedDB）：手機上切後臺/改設定隨時可能觸發頁面過載，
// 純記憶體 Map 會把已分段寫入的幾萬字直接蒸發。懶載入 + 每次變更整份落盤。
const APP_STAGING_KEY = "ai_phone_qa_app_staging_v1";
const APP_STAGING_MEM = new Map<string, StagedAppFile>();
let appStagingLoaded = false;

function appStaging(): Map<string, StagedAppFile> {
    if (!appStagingLoaded) {
        appStagingLoaded = true;
        try {
            const parsed = JSON.parse(kvGet(APP_STAGING_KEY) || "[]") as Array<[string, StagedAppFile]>;
            if (Array.isArray(parsed)) {
                for (const [key, file] of parsed) {
                    if (typeof key === "string" && file && typeof file === "object") APP_STAGING_MEM.set(key, file);
                }
            }
        } catch {
            // ignore
        }
    }
    return APP_STAGING_MEM;
}

function persistAppStaging(): void {
    kvSet(APP_STAGING_KEY, JSON.stringify([...appStaging()]));
}
const STAGE_MAX_FILES = 40;
const STAGE_MAX_FILE_CHARS = 2_000_000;
const STAGE_MAX_TOTAL_CHARS = 10_000_000;

function stagePath(value: unknown): string {
    return String(value ?? "").replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").trim();
}

function stagingSummary(): string {
    if (appStaging().size === 0) return "（暫存區為空）";
    return [...appStaging().entries()]
        .map(([path, f]) => `${path}(${(f.text ?? f.base64 ?? "").length})`)
        .join("、");
}

const stageAppFileTool: QaContentTool = {
    name: "暫存應用檔案",
    nativeName: "stage_app_file",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "包內路徑，如 manifest.json / index.html / presets.json / icon.png" },
            content: { type: "string", description: "檔案內容（文本；二進位制檔案傳 base64 並置 base64=true）" },
            append: { type: "boolean", description: "true=追加到該檔案已暫存內容末尾（大 HTML 分多輪寫入用）" },
            base64: { type: "boolean", description: "true=content 是 base64 編碼的二進位制（如圖示）" },
        },
        required: ["path", "content"],
    },
    description:
        "把應用包檔案寫入暫存區（不落盤）。大 HTML 超過單次輸出上限時分多輪寫：第一輪寫骨架，後續輪 append=true 追加，絕不會被 max_tokens 截斷。完整包需要 manifest.json（含 id/name/version/entry/permissions，可宣告 chat.tools 等許可權與 extensions.tools 工具）+ 入口 HTML；presets.json、圖示等資原始檔也可暫存。全部就緒後用「安裝暫存應用」組包安裝。",
    schemaLines: [
        "  引數：",
        "    · path (必填) — 包內路徑（manifest.json / index.html / presets.json / icon.png…）",
        "    · content (必填) — 檔案內容；二進位制傳 base64 並置 base64=true",
        "    · append (可選) — true=追加到已暫存內容末尾（大檔案分輪寫）",
        '  呼叫：[執行動作:暫存應用檔案({"path":"index.html","content":"<!doctype html>…","append":true})]',
    ],
    async run(args) {
        const path = stagePath(args.path);
        if (!path || path.includes("..") || path.length > 100) return "path 無效（相對包內路徑，不允許 ..）。";
        const content = typeof args.content === "string" ? args.content : "";
        if (!content) return "缺少 content。";
        if (appStaging().size >= STAGE_MAX_FILES && !appStaging().has(path)) return `暫存檔案數已達上限 ${STAGE_MAX_FILES}。`;
        const isBase64 = args.base64 === true;
        const existing = appStaging().get(path);
        let next: StagedAppFile;
        if (args.append === true && existing?.text != null && !isBase64) {
            next = { text: existing.text + content };
        } else if (args.append === true && existing?.base64 != null) {
            return `${path} 是二進位制暫存，不支援追加。`;
        } else {
            next = isBase64 ? { base64: content.replace(/\s+/g, "") } : { text: content };
        }
        const size = (next.text ?? next.base64 ?? "").length;
        if (size > STAGE_MAX_FILE_CHARS) return `單檔案暫存超限（${size} > ${STAGE_MAX_FILE_CHARS} 字元）。`;
        let total = size;
        for (const [k, f] of appStaging()) { if (k !== path) total += (f.text ?? f.base64 ?? "").length; }
        if (total > STAGE_MAX_TOTAL_CHARS) return `暫存區總量超限（${total} > ${STAGE_MAX_TOTAL_CHARS} 字元）。`;
        appStaging().set(path, next);
        persistAppStaging();
        return `✓ 已暫存 ${path}（當前 ${size.toLocaleString()} 字元${args.append === true ? "，本次為追加" : ""}）。暫存區：${stagingSummary()}。繼續追加或暫存其他檔案；全部就緒後用「釋出」type=app 組包安裝。`;
    },
};

const installStagedAppTool: QaContentTool = {
    name: "安裝暫存應用",
    nativeName: "install_staged_app",
    parameters: {
        type: "object",
        properties: { clear: { type: "boolean", description: "true=不安裝，只清空暫存區（重來）" } },
    },
    description:
        "把暫存區的檔案組成應用包並安裝到本機（等價上傳 zip：manifest 宣告的許可權 / chat.tools / extensions.tools / presets 全部生效）。要求暫存區已有 manifest.json 與入口 HTML。同名/同 manifest id 應用會原地更新（保留應用資料與市場關聯）。安裝成功後暫存區自動清空。",
    schemaLines: [
        "  引數：",
        "    · clear (可選) — true=不安裝，只清空暫存區",
        '  呼叫：[執行動作:安裝暫存應用({})]',
    ],
    async run(args, context) {
        if (args.clear === true) {
            appStaging().clear();
            persistAppStaging();
            return "✓ 暫存區已清空。";
        }
        if (appStaging().size === 0) return "暫存區為空。先用「寫入」type=app 寫入 manifest.json 與入口 HTML（單檔案應用只需 index.html）。";
        if (!appStaging().has("manifest.json")) return `暫存區缺少 manifest.json。當前：${stagingSummary()}`;
        for (const [path, staged] of appStaging()) {
            if (staged.text == null || !/\.html?$/i.test(path)) continue;
            const problem = validateGeneratedHtml(staged.text, `暫存檔案 ${path}`);
            if (problem) return problem;
        }
        try {
            const JSZip = (await import("jszip")).default;
            const zip = new JSZip();
            for (const [path, f] of appStaging()) {
                if (f.base64 != null) {
                    const binary = atob(f.base64);
                    const bytes = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
                    zip.file(path, bytes);
                } else {
                    zip.file(path, f.text ?? "");
                }
            }
            const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" });
            const loaded = await loadCustomAppPackage(new File([blob], "staged-app.zip", { type: "application/zip" }));

            // 同名 / 同 manifest id 原地更新：保留執行時 id（應用資料不丟）與市場關聯
            const apps = loadInstalledCustomApps();
            const existing = apps.find(
                (a) => a.manifest?.id === loaded.manifest?.id || a.name.trim().toLowerCase() === loaded.name.trim().toLowerCase(),
            );
            if (existing) {
                const denial = await denyIfOthersMarketApp(existing, "覆蓋安裝");
                if (denial) return `${denial}\n想釋出自己的應用請改用不同的名稱與 manifest id 後重新組包。`;
            }
            let installed: InstalledCustomApp;
            if (existing) {
                installed = {
                    ...loaded,
                    id: existing.id,
                    installedAt: existing.installedAt,
                    marketItemId: existing.marketItemId,
                    hasUnpublishedChanges: existing.marketItemId ? true : existing.hasUnpublishedChanges,
                };
                await saveInstalledCustomAppsAsync([installed, ...apps.filter((a) => a.id !== existing.id)]);
            } else {
                installed = await installCustomAppAsync(loaded);
                window.dispatchEvent(new CustomEvent(CUSTOM_APP_PLACE_DESKTOP_EVENT, { detail: { appId: installed.id } }));
            }
            // 應用 manifest 宣告（presets 等註冊）
            let regNote = "";
            try {
                const summary = await applyCustomAppRegistrationsAsync(installed);
                const formatted = formatCustomAppRegistrationSummary(summary);
                if (formatted) regNote = `已登記：${formatted}。`;
            } catch {
                // 註冊失敗不阻塞安裝
            }
            appStaging().clear();
            persistAppStaging();
            context?.onContentCreated?.({ type: "app", refId: installed.id, title: installed.name });
            const toolCount = installed.manifest?.extensions?.tools?.length ?? 0;
            const toolNote = toolCount > 0 ? `聲明瞭 ${toolCount} 個聊天工具。` : "";
            return `✓ 已${existing ? "更新" : "安裝"}應用「${installed.name}」（完整應用包）。${toolNote}${regNote}請告訴使用者：點輸入框旁的預覽按鈕可直接開啟，或到桌面找「${installed.name}」。`;
        } catch (error) {
            return `組包安裝失敗：${error instanceof Error ? error.message : String(error)}。暫存區已保留，可修正後重試（清空用 clear=true）。`;
        }
    },
};

// ── 安裝本機遊戲（遊戲大廳 · 本機測試）──

function normalizeRoleSlots(value: unknown): GameRoleSlot[] {
    if (!Array.isArray(value)) return [];
    const slots: GameRoleSlot[] = [];
    for (const item of value.slice(0, 12)) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const id = text(record.id, 64) || `slot_${slots.length + 1}`;
        const label = text(record.label, 40) || id;
        const min = Math.max(0, Math.min(12, Number(record.min) || 0));
        const max = Math.max(min || 1, Math.min(12, Number(record.max) || Math.max(min, 1)));
        slots.push({
            id,
            label,
            description: text(record.description, 200),
            required: record.required !== false,
            min,
            max,
        });
    }
    return slots;
}

const installGameTool: QaContentTool = {
    name: "安裝本機遊戲",
    nativeName: "install_local_game",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "遊戲名" },
            gameHtml: { type: "string", description: "遊戲正體單檔案 HTML" },
            roleSlots: {
                type: "array",
                description: "角色槽位；不填則為無角色遊戲",
                items: {
                    type: "object",
                    properties: {
                        id: { type: "string" }, label: { type: "string" }, description: { type: "string" },
                        required: { type: "boolean" }, min: { type: "number" }, max: { type: "number" },
                    },
                },
            },
            pickerHtml: { type: "string", description: "角色選擇介面 HTML（啟用 roleSlots 時必填）" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, playNote: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            fromDraft: { type: "boolean", description: "true=從同標題草稿讀取全部內容安裝（分段寫完大遊戲後用，不必重新傳 gameHtml）" },
        },
        required: ["title"],
    },
    description:
        "把寫好的小遊戲安裝到 遊戲大廳 → 創作工坊 → 本機測試（不釋出市場）。同標題重複安裝會更新同一條目。寫之前先讀「創作指南」type=game 瞭解遊戲 HTML 與宿主的通訊協議。",
    schemaLines: [
        "  引數：",
        "    · title (必填) — 遊戲名",
        "    · gameHtml (必填) — 遊戲正體單檔案 HTML",
        "    · roleSlots (可選) — 角色槽位陣列 [{id,label,description,required,min,max}]；不填則為無角色遊戲",
        "    · pickerHtml (啟用 roleSlots 時必填) — 角色選擇介面 HTML",
        "    · subtitle / synopsis / playNote / tags (可選) — 陳列資訊",
        "    · fromDraft (可選) — true=從同標題草稿讀取全部內容安裝（大遊戲先分段存草稿再用它）",
        '  呼叫：[執行動作:安裝本機遊戲({"title":"五子棋","gameHtml":"<!doctype html>…"})] 或 [執行動作:安裝本機遊戲({"title":"五子棋","fromDraft":true})]',
    ],
    async run(args, context) {
        const title = text(args.title, 80);
        if (!title) return "缺少 title（遊戲名）。";
        // fromDraft：從同標題草稿取內容（大遊戲分段存草稿後安裝，不必重新傳大欄位）
        let sourceDraft: GameTemplateDraft | null = null;
        if (args.fromDraft === true) {
            const found = loadGameDrafts().find((item) => norm(item.title) === norm(title));
            if (!found) return `草稿箱裡沒有「${title}」。先用「寫入」type=game 寫入草稿（大遊戲可分段追加），再發布。`;
            sourceDraft = found.draft;
        }
        const gameHtml = sourceDraft ? sourceDraft.gameHtml : typeof args.gameHtml === "string" ? args.gameHtml : "";
        // fromDraft 時陳列欄位與 tags 也取自草稿（否則 fromDraft 安裝會丟掉草稿裡的標籤）
        const draftTags = sourceDraft ? sourceDraft.tagsText.split(/[\s,，]+/).filter(Boolean).slice(0, 8) : null;
        if (!gameHtml.trim()) return "缺少 gameHtml（遊戲單檔案 HTML）。大遊戲先用「寫入」type=game field=gameHtml 分段寫進草稿，再發布。";
        const gameHtmlProblem = validateGeneratedHtml(gameHtml, `遊戲「${title}」的 gameHtml`);
        if (gameHtmlProblem) return gameHtmlProblem;
        const roleSlots = sourceDraft ? parseGameRoleSlots(sourceDraft.roleSlotsText) : normalizeRoleSlots(args.roleSlots);
        const pickerHtml = sourceDraft ? sourceDraft.pickerHtml.trim() : typeof args.pickerHtml === "string" ? args.pickerHtml.trim() : "";
        if (roleSlots.length > 0 && !pickerHtml) return "啟用 roleSlots 時必須提供 pickerHtml（角色選擇介面）。";

        const slug = stableSlug(title);
        const now = new Date().toISOString();
        const template: GameTemplate = {
            id: `qa_game_${slug}`,
            title,
            codeName: `QA-${slug.toUpperCase()}`,
            subtitle: sourceDraft ? text(sourceDraft.subtitle, 160) : text(args.subtitle, 160),
            synopsis: sourceDraft ? text(sourceDraft.synopsis, 600) : text(args.synopsis, 600),
            playNote: sourceDraft ? text(sourceDraft.playNote, 3000) : text(args.playNote, 3000),
            coverImage: "",
            tags: draftTags ?? normalizeStringArray(args.tags, 8, 24),
            authorId: "qa_workshop",
            authorName: "工坊",
            authorAvatar: "",
            source: "local",
            version: 1,
            roleSlots,
            pickerHtml: roleSlots.length > 0 ? pickerHtml : GAME_EMPTY_PICKER_HTML,
            gameHtml,
            allowExternalControl: false,
            purchaseCount: 0,
            rating: 0,
            likeCount: 0,
            favoriteCount: 0,
            commentCount: 0,
            createdAt: now,
            updatedAt: now,
        };
        const result = upsertLocalTestGame(`qa_${slug}`, template);
        if (!result.ok) return `安裝失敗：${result.error ?? "遊戲包無效"}。檢查 gameHtml 是否為完整 HTML。`;
        context?.onContentCreated?.({ type: "game", refId: result.installedGame?.localId ?? `localtest_game_qa_${slug}`, title });
        return `✓ 已安裝本機遊戲「${title}」。請告訴使用者：點輸入框旁的預覽按鈕即可直接遊玩；遊戲也在 遊戲大廳 → 創作工坊 → 本機測試；重複安裝同名遊戲會自動更新。`;
    },
};

// ── 上架本機劇場（黑市劇場 · 工作室 · 本機測試）──

const installTheaterTool: QaContentTool = {
    name: "上架本機劇場",
    nativeName: "install_local_theater",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "檔案名" },
            aiInstruction: { type: "string", description: "給 AI 的完整演出指令，支援 {{char}}/{{user}} 宏" },
            openingHtml: { type: "string", description: "開場畫面 HTML" },
            outputContract: { type: "string" },
            renderRules: { type: "array", items: { type: "object", properties: { pattern: { type: "string" }, flags: { type: "string" }, className: { type: "string" }, template: { type: "string" } } } },
            renderCss: { type: "string" }, memorySummaryPrompt: { type: "string" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, storyText: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            rarity: { type: "string", enum: ["common", "rare", "legend", "encrypted"] },
            glyph: { type: "string" }, durationTurns: { type: "number", description: "回合數上限 1-30，預設 8" },
            fromDraft: { type: "boolean", description: "true=從同標題草稿讀取內容上架（分段寫完超長開場後用，不必重新傳大欄位）" },
        },
        required: ["title"],
    },
    description:
        "把寫好的黑市劇場（夜間檔案）上架到 黑市劇場 → 工作室 → 本機測試（不釋出市場、不扣錢）。同標題重複上架會更新同一條目。寫之前先讀「創作指南」type=theater。",
    schemaLines: [
        "  引數：",
        "    · title (必填) — 檔案名",
        "    · aiInstruction (必填) — 給 AI 的完整演出指令（支援 {{char}}/{{user}} 宏）",
        "    · openingHtml (必填) — 開場畫面 HTML",
        "    · outputContract / renderRules / renderCss / memorySummaryPrompt (可選) — 輸出與渲染控制",
        "    · subtitle / synopsis / storyText / tags / rarity / glyph / durationTurns (可選) — 陳列與回合數",
        "    · fromDraft (可選) — true=從同標題草稿讀取內容上架（大欄位先分段存草稿再用它）",
        '  呼叫：[執行動作:上架本機劇場({"title":"雨夜檔案","aiInstruction":"…","openingHtml":"<div>…</div>"})] 或 [執行動作:上架本機劇場({"title":"雨夜檔案","fromDraft":true})]',
    ],
    async run(args, context) {
        const title = text(args.title, 80);
        if (!title) return "缺少 title（檔案名）。";
        // fromDraft：從同標題草稿取內容（超長欄位分段存草稿後上架）
        let theaterDraft: Record<string, unknown> | null = null;
        if (args.fromDraft === true) {
            const found = loadBmDrafts().find((item) => norm(item.title) === norm(title));
            if (!found) return `劇場草稿箱裡沒有「${title}」。先用「寫入」type=theater 寫入草稿（大欄位可分段追加），再發布。`;
            theaterDraft = found.draft as unknown as Record<string, unknown>;
        }
        const pick = (key: string, arg: unknown): string =>
            typeof arg === "string" && arg.trim() ? arg.trim() : theaterDraft ? String(theaterDraft[key] ?? "").trim() : "";
        const aiInstruction = pick("aiInstruction", args.aiInstruction);
        const openingHtml = pick("openingHtml", args.openingHtml);
        if (!aiInstruction) return "缺少 aiInstruction（演出指令）。";
        if (!openingHtml) return "缺少 openingHtml（開場畫面）。";

        const slug = stableSlug(title);
        const now = new Date().toISOString();
        const rarity = args.rarity === "rare" || args.rarity === "legend" || args.rarity === "encrypted" ? args.rarity : "common";
        const durationTurns = Math.min(30, Math.max(1, Number(args.durationTurns) || 8));
        const template: BlackMarketTheaterTemplate = {
            id: `qa_theater_${slug}`,
            title,
            codeName: `QA-${slug.toUpperCase()}`,
            subtitle: text(args.subtitle, 160) || pick("subtitle", ""),
            synopsis: text(args.synopsis, 600) || pick("synopsis", ""),
            storyText: text(args.storyText, 2000) || pick("storyText", ""),
            tags: normalizeStringArray(args.tags, 8, 24).length
                ? normalizeStringArray(args.tags, 8, 24)
                : theaterDraft
                    ? String(theaterDraft.tagsText ?? "").split(/[\s,，]+/).filter(Boolean).slice(0, 8)
                    : [],
            rarity,
            glyph: text(args.glyph, 8) || "◆",
            price: 0,
            authorId: "qa_workshop",
            authorName: "工坊",
            source: "local",
            version: 1,
            durationTurns,
            allowExternalControl: false,
            openingHtml,
            aiInstruction,
            outputContract: text(args.outputContract, 12000) || pick("outputContract", "").slice(0, 12000),
            renderRules: Array.isArray(args.renderRules)
                ? (args.renderRules as BlackMarketTheaterTemplate["renderRules"])
                : theaterDraft
                    ? ((): BlackMarketTheaterTemplate["renderRules"] => {
                        try { const r = JSON.parse(String(theaterDraft.renderRulesText ?? "[]")); return Array.isArray(r) ? r : []; } catch { return []; }
                    })()
                    : [],
            renderCss: text(args.renderCss, 20000) || pick("renderCss", "").slice(0, 20000),
            memorySummaryPrompt: text(args.memorySummaryPrompt, 12000) || pick("memorySummaryPrompt", "").slice(0, 12000),
            purchaseCount: 0,
            rating: 0,
            createdAt: now,
            updatedAt: now,
        };
        const result = upsertLocalTestTheater(`qa_${slug}`, template);
        if (!result.ok) return `上架失敗：${result.error ?? "夜間檔案無效"}。`;
        context?.onContentCreated?.({ type: "theater", refId: result.ownedTheater?.localId ?? `localtest_theater_qa_${slug}`, title });
        return `✓ 已上架本機劇場「${title}」。請告訴使用者：點輸入框旁的預覽按鈕即可直接試演；劇場也在 黑市劇場 → 工作室 → 本機測試；重複上架同名劇場會自動更新。`;
    },
};

// ── 草稿箱訪問（遊戲走 game-storage；黑市草稿儲存在元件內，這裡按同一 kv 鍵與記錄形狀讀寫）──

const BM_DRAFTS_KEY = "ai_phone_black_market_studio_drafts_v1";

type BmStudioDraftRecord = {
    id: string;
    title: string;
    draft: Record<string, unknown>;
    sourceTemplateId?: string;
    sourceTemplateTitle?: string;
    hasUnpublishedChanges?: boolean;
    /** 資源集市來源標記：別人的作品，不能上架（與 black-market-app 同欄位） */
    importedFrom?: string;
    createdAt: string;
    updatedAt: string;
};

function loadBmDrafts(): BmStudioDraftRecord[] {
    try {
        const parsed = JSON.parse(kvGet(BM_DRAFTS_KEY) || "[]") as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item): item is BmStudioDraftRecord =>
            Boolean(item && typeof item === "object" && text((item as Record<string, unknown>).id, 160)));
    } catch {
        return [];
    }
}

function saveBmDrafts(drafts: BmStudioDraftRecord[]): void {
    kvSet(BM_DRAFTS_KEY, JSON.stringify(drafts.slice(0, 80)));
}

function norm(value: unknown): string {
    return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

// ── 讀取本機內容（本機測試 / 草稿箱，分頁）──

function paginate(doc: string, pageArg: unknown, head: string): string {
    const pageSize = getQaPageChars();
    const pages = Math.max(1, Math.ceil(doc.length / pageSize));
    const page = Math.min(pages, Math.max(1, typeof pageArg === "number" ? Math.floor(pageArg) : 1));
    const slice = doc.slice((page - 1) * pageSize, page * pageSize);
    return `【${head} 第 ${page}/${pages} 頁】${pages > 1 ? "（還有內容，用 page 引數翻頁）" : ""}\n${slice}`;
}

function section(label: string, value: string): string {
    return value.trim() ? `\n=== ${label} ===\n${value}` : "";
}

// 版權護欄：從市場安裝的他人應用，原始碼讀取/匯出/修改僅限作者本人。
// 歸類邏輯與市場 UI 的"本地測試"分割槽共用同一實現（lib/custom-app-ownership），
// 保證"本地測試裡看不到的，小坊也碰不到"。市場資料短暫快取，連續操作不反覆拉介面。
let marketOwnershipCache: { at: number; data: MarketOwnershipData } | null = null;

async function fetchMarketOwnershipData(): Promise<MarketOwnershipData> {
    if (marketOwnershipCache && Date.now() - marketOwnershipCache.at < 60_000) return marketOwnershipCache.data;
    const [publicItems, myItems] = await Promise.all([fetchCustomAppMarketItems(), fetchMyCustomAppMarketItems()]);
    const data: MarketOwnershipData = { myItems, itemByAppId: buildMarketItemByAppId(publicItems, myItems) };
    marketOwnershipCache = { at: Date.now(), data };
    return data;
}

async function denyIfOthersMarketApp(app: InstalledCustomApp, action: string): Promise<string | null> {
    // 資源集市匯入的應用不依賴服務端判定，離線也照樣拒絕
    if (app.resourceHubPath) {
        return `「${app.name}」是從資源集市匯入的他人作品，只能在本機使用，${action}僅限作者本人。`;
    }
    let data: MarketOwnershipData;
    try {
        data = await fetchMarketOwnershipData();
    } catch {
        // 失敗策略與市場 UI 相反（UI 寬容防創作區被離線鎖死，這裡嚴格防洩露）：
        // 帶市場標記的一律拒絕，寧可等聯網確認；僅無標記應用放行——
        // 剛在本機寫出的新應用不能因斷網而無法繼續迭代。
        if (!app.marketItemId) return null;  // 集市匯入的已在函式開頭攔下，這裡只剩純本地創作
        return `「${app.name}」關聯了應用市場條目，當前無法確認你是否為其作者（未登入或網路異常），為保護創作者版權，暫不能${action}。請聯網並登入後重試；如果這是你自己釋出的應用，屆時即可正常操作。`;
    }
    if (classifyInstalledApp(app, data) === "others") {
        return `「${app.name}」是從應用市場安裝的他人作品，為保護創作者版權，${action}僅限作者本人。如需二次創作，請聯絡原作者或在市場中檢視其授權說明。`;
    }
    return null;
}

const readContentTool: QaContentTool = {
    name: "讀取本機內容",
    nativeName: "read_local_content",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater"], description: "內容型別" },
            name: { type: "string", description: "APP 名 / 遊戲標題 / 劇場檔案名（先用「清單」查有什麼）" },
            page: { type: "number", description: "內容較長時分頁返回，預設第 1 頁" },
        },
        required: ["type", "name"],
    },
    description:
        "讀取一條本機內容的完整原始碼與欄位：自定義 APP（含 HTML）、遊戲（草稿箱優先，其次本機測試）、劇場（草稿箱優先，其次本機測試）。修改前先讀，改完用對應的儲存/安裝工具寫回。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app / game / theater",
        "    · name (必填) — APP 名 / 遊戲標題 / 劇場檔案名",
        "    · page (可選) — 內容較長時分頁，預設第 1 頁",
        '  呼叫：[執行動作:讀取本機內容({"type":"game","name":"五子棋"})]',
    ],
    async run(args) {
        const type = text(args.type, 20);
        const name = text(args.name, 80);
        if (!name) return "缺少 name。先用「清單」看看本機有什麼。";

        if (type === "app") {
            const app = loadInstalledCustomApps().find((item) => norm(item.name) === norm(name));
            if (!app) return `沒有找到名為「${name}」的自定義 APP。先用「清單」確認名稱。`;
            const denial = await denyIfOthersMarketApp(app, "讀取原始碼");
            if (denial) return denial;
            const assets = Object.values(app.assets).map((a) => a.path);
            const doc = [
                `名稱：${app.name} · v${app.version}`,
                `簡介：${app.description || "（無）"}`,
                `許可權：${app.permissions.join("、") || "（無）"}`,
                `市場關聯：${app.marketItemId ? `已上架（條目 ${app.marketItemId}${app.hasUnpublishedChanges ? "，有未釋出改動" : ""}）` : "未上架"}`,
                `附帶資源：${assets.length ? assets.join("、") : "（無，單檔案應用）"}`,
                section("entryHtml", app.entryHtml),
            ].join("\n");
            return paginate(doc, args.page, `APP「${app.name}」`);
        }

        if (type === "game") {
            const draft = loadGameDrafts().find((item) => norm(item.title) === norm(name));
            if (draft) {
                const d = draft.draft;
                const doc = [
                    `來源：草稿箱（標題「${draft.title}」）`,
                    `釋出關聯：${draft.publishedTemplateId ? `已釋出（條目 ${draft.publishedTemplateId}${draft.hasUnpublishedChanges ? "，有未釋出改動" : ""}）` : "未釋出"}`,
                    `subtitle：${d.subtitle || "（無）"}`,
                    `synopsis：${d.synopsis || "（無）"}`,
                    `playNote：${d.playNote || "（無）"}`,
                    `tags：${d.tagsText || "（無）"}`,
                    `roleSlots：${d.roleSlotsText || "[]"}`,
                    section("gameHtml", d.gameHtml),
                    section("pickerHtml", d.pickerHtml),
                ].join("\n");
                return paginate(doc, args.page, `遊戲草稿「${draft.title}」`);
            }
            const installed = loadGameState().installedGames
                .find((g) => isLocalTestGameId(g.localId) && norm(g.templateSnapshot.title) === norm(name));
            if (!installed) return `草稿箱和本機測試裡都沒有找到「${name}」。先用「清單」確認名稱。`;
            const t = installed.templateSnapshot;
            const doc = [
                `來源：本機測試（localId ${installed.localId}）`,
                `subtitle：${t.subtitle || "（無）"}`,
                `synopsis：${t.synopsis || "（無）"}`,
                `tags：${t.tags.join("、") || "（無）"}`,
                `roleSlots：${JSON.stringify(t.roleSlots)}`,
                section("gameHtml", t.gameHtml),
                section("pickerHtml", t.pickerHtml),
            ].join("\n");
            return paginate(doc, args.page, `本機測試遊戲「${t.title}」`);
        }

        if (type === "theater") {
            const draft = loadBmDrafts().find((item) => norm(item.title) === norm(name));
            if (draft) {
                const d = draft.draft;
                const doc = [
                    `來源：草稿箱（標題「${draft.title}」）`,
                    `釋出關聯：${draft.sourceTemplateId ? `已釋出（檔案 ${draft.sourceTemplateId}${draft.hasUnpublishedChanges ? "，有未釋出改動" : ""}）` : "未釋出"}`,
                    `subtitle：${text(d.subtitle, 300) || "（無）"}`,
                    `synopsis：${text(d.synopsis, 1000) || "（無）"}`,
                    `storyText：${text(d.storyText, 3000) || "（無）"}`,
                    `tags：${text(d.tagsText, 200) || "（無）"}`,
                    section("aiInstruction", String(d.aiInstruction ?? "")),
                    section("openingHtml", String(d.openingHtml ?? "")),
                    section("outputContract", String(d.outputContract ?? "")),
                    section("renderRules(JSON)", String(d.renderRulesText ?? "")),
                    section("renderCss", String(d.renderCss ?? "")),
                    section("memorySummaryPrompt", String(d.memorySummaryPrompt ?? "")),
                ].join("\n");
                return paginate(doc, args.page, `劇場草稿「${draft.title}」`);
            }
            const owned = loadBlackMarketState().ownedTheaters
                .find((t) => isLocalTestTheaterId(t.localId) && norm(t.templateSnapshot.title) === norm(name));
            if (!owned) return `草稿箱和本機測試裡都沒有找到「${name}」。先用「清單」確認名稱。`;
            const t = owned.templateSnapshot;
            const doc = [
                `來源：本機測試（localId ${owned.localId}）`,
                `subtitle：${t.subtitle || "（無）"}`,
                `synopsis：${t.synopsis || "（無）"}`,
                `durationTurns：${t.durationTurns}`,
                section("aiInstruction", t.aiInstruction),
                section("openingHtml", t.openingHtml),
                section("outputContract", t.outputContract),
                section("renderRules(JSON)", JSON.stringify(t.renderRules)),
                section("renderCss", t.renderCss),
                section("memorySummaryPrompt", t.memorySummaryPrompt),
            ].join("\n");
            return paginate(doc, args.page, `本機測試劇場「${t.title}」`);
        }

        return "type 需為 app / game / theater 之一。";
    },
};

// ── 儲存遊戲草稿（改草稿箱；只傳要改的欄位，未傳的沿用原值）──

const saveGameDraftTool: QaContentTool = {
    name: "儲存遊戲草稿",
    nativeName: "save_game_draft",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "草稿標題（匹配現有草稿則更新，否則新建）" },
            gameHtml: { type: "string", description: "遊戲正體單檔案 HTML（新建時必填；整體覆蓋）" },
            gameHtmlAppend: { type: "string", description: "追加到草稿現有 gameHtml 末尾（大遊戲分多輪寫，繞開單次輸出上限）" },
            roleSlots: { type: "array", description: "角色槽位；傳 [] 表示無角色遊戲", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" }, description: { type: "string" }, required: { type: "boolean" }, min: { type: "number" }, max: { type: "number" } } } },
            pickerHtml: { type: "string", description: "角色選擇介面 HTML" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, playNote: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
        },
        required: ["title"],
    },
    description:
        "把遊戲寫進 遊戲大廳 → 創作工坊 → 草稿箱：同標題草稿會被更新（只覆蓋傳入的欄位，保留髮布關聯，卡片會提示有未釋出改動），沒有則新建。改使用者已有的草稿前先用「讀取本機內容」看當前內容。",
    schemaLines: [
        "  引數：",
        "    · title (必填) — 草稿標題（匹配現有草稿則更新，否則新建）",
        "    · gameHtml (新建時必填) — 遊戲正體單檔案 HTML（整體覆蓋）",
        "    · gameHtmlAppend (可選) — 追加到現有 gameHtml 末尾：大遊戲第一輪用 gameHtml 寫骨架，後續輪用它分段續寫",
        "    · roleSlots / pickerHtml / subtitle / synopsis / playNote / tags (可選) — 只傳要改的欄位",
        '  呼叫：[執行動作:儲存遊戲草稿({"title":"五子棋","synopsis":"新簡介"})]',
    ],
    async run(args) {
        const title = text(args.title, 80);
        if (!title) return "缺少 title（草稿標題）。";
        const drafts = loadGameDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(title));
        const appendHtml = typeof args.gameHtmlAppend === "string" ? args.gameHtmlAppend : "";
        let gameHtml = typeof args.gameHtml === "string" && args.gameHtml.trim() ? args.gameHtml : existing?.draft.gameHtml ?? "";
        if (appendHtml) gameHtml = (gameHtml || "") + appendHtml;
        if (!gameHtml.trim()) return `草稿箱裡沒有「${title}」，新建草稿必須提供 gameHtml。`;
        if (gameHtml.length > 2_000_000) return "gameHtml 超過 2MB 上限。";

        const base: GameTemplateDraft = existing?.draft ?? {
            title, codeName: "QA", subtitle: "", synopsis: "", playNote: "", coverImage: "",
            tagsText: "互動", authorName: "工坊", roleSlotsText: "[]", pickerHtml: "", gameHtml: "",
            allowExternalControl: false,
        };
        const next: GameTemplateDraft = {
            ...base,
            title,
            gameHtml,
            pickerHtml: typeof args.pickerHtml === "string" ? args.pickerHtml : base.pickerHtml,
            roleSlotsText: Array.isArray(args.roleSlots) ? JSON.stringify(normalizeRoleSlots(args.roleSlots)) : base.roleSlotsText,
            subtitle: typeof args.subtitle === "string" ? text(args.subtitle, 160) : base.subtitle,
            synopsis: typeof args.synopsis === "string" ? text(args.synopsis, 600) : base.synopsis,
            playNote: typeof args.playNote === "string" ? text(args.playNote, 3000) : base.playNote,
            tagsText: Array.isArray(args.tags) ? normalizeStringArray(args.tags, 8, 24).join(" ") : base.tagsText,
        };
        const now = new Date().toISOString();
        const record: GameHallDraft = {
            id: existing?.id ?? `qa_draft_${stableSlug(title)}`,
            title,
            draft: next,
            publishedTemplateId: existing?.publishedTemplateId,
            // 關聯已釋出條目的草稿被改動：與 UI 存草稿一致，標記有未釋出改動
            hasUnpublishedChanges: existing?.publishedTemplateId ? true : undefined,
            // 集市來源標記必須原樣保留，否則讓小坊改一次就把出處洗掉了
            importedFrom: existing?.importedFrom,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
        };
        saveGameDrafts([record, ...drafts.filter((item) => item.id !== record.id)]);
        const linked = existing?.publishedTemplateId
            ? "該草稿關聯了已釋出條目，卡片會顯示「有未釋出改動」，使用者在草稿編輯器點「更新發布」即可同步到共享大廳。"
            : "使用者可在草稿編輯器裡點「本機測試」試玩或「釋出共享」上架。";
        const appendNote = appendHtml ? `本次追加 ${appendHtml.length.toLocaleString()} 字元，gameHtml 當前共 ${gameHtml.length.toLocaleString()} 字元。寫完後可用「安裝本機遊戲」fromDraft 上架試玩。` : "";
        return `✓ 已${existing ? "更新" : "新建"}遊戲草稿「${title}」（遊戲大廳 → 創作工坊 → 草稿箱）。${appendNote}${linked}`;
    },
};

// ── 儲存劇場草稿（改草稿箱；只傳要改的欄位，未傳的沿用原值）──

const saveTheaterDraftTool: QaContentTool = {
    name: "儲存劇場草稿",
    nativeName: "save_theater_draft",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "檔案名（匹配現有草稿則更新，否則新建）" },
            aiInstruction: { type: "string", description: "給 AI 的完整演出指令（新建時必填）" },
            openingHtml: { type: "string", description: "開場畫面 HTML（新建時必填；整體覆蓋）" },
            openingHtmlAppend: { type: "string", description: "追加到草稿現有 openingHtml 末尾（超長開場分多輪寫）" },
            outputContract: { type: "string" },
            renderRules: { type: "array", items: { type: "object", properties: { pattern: { type: "string" }, flags: { type: "string" }, className: { type: "string" }, template: { type: "string" } } } },
            renderCss: { type: "string" }, memorySummaryPrompt: { type: "string" },
            subtitle: { type: "string" }, synopsis: { type: "string" }, storyText: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
        },
        required: ["title"],
    },
    description:
        "把劇場寫進 黑市劇場 → 工作室 → 草稿箱：同名草稿會被更新（只覆蓋傳入的欄位，保留髮布關聯，卡片會提示有未釋出改動），沒有則新建。改使用者已有的草稿前先用「讀取本機內容」看當前內容。",
    schemaLines: [
        "  引數：",
        "    · title (必填) — 檔案名（匹配現有草稿則更新，否則新建）",
        "    · aiInstruction / openingHtml (新建時必填) — 演出指令 / 開場畫面",
        "    · openingHtmlAppend (可選) — 追加到現有 openingHtml 末尾（超長開場分多輪寫）",
        "    · outputContract / renderRules / renderCss / memorySummaryPrompt / subtitle / synopsis / storyText / tags (可選) — 只傳要改的欄位",
        '  呼叫：[執行動作:儲存劇場草稿({"title":"雨夜檔案","synopsis":"新簡介"})]',
    ],
    async run(args) {
        const title = text(args.title, 80);
        if (!title) return "缺少 title（檔案名）。";
        const drafts = loadBmDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(title));
        const base = existing?.draft ?? {
            title, codeName: "QA", subtitle: "", synopsis: "", storyText: "", tagsText: "",
            price: "0", authorName: "工坊", openingHtml: "", allowExternalControl: false,
            aiInstruction: "", outputContract: "", renderRulesText: "[]", renderCss: "", memorySummaryPrompt: "",
        };
        const aiInstruction = typeof args.aiInstruction === "string" && args.aiInstruction.trim() ? args.aiInstruction : String(base.aiInstruction ?? "");
        const openingAppend = typeof args.openingHtmlAppend === "string" ? args.openingHtmlAppend : "";
        let openingHtml = typeof args.openingHtml === "string" && args.openingHtml.trim() ? args.openingHtml : String(base.openingHtml ?? "");
        if (openingAppend) openingHtml = (openingHtml || "") + openingAppend;
        if (openingHtml.length > 2_000_000) return "openingHtml 超過 2MB 上限。";
        if (!aiInstruction.trim() || !openingHtml.trim()) {
            return `草稿箱裡沒有「${title}」，新建草稿必須同時提供 aiInstruction 和 openingHtml。`;
        }
        const next = {
            ...base,
            title,
            aiInstruction,
            openingHtml,
            outputContract: typeof args.outputContract === "string" ? args.outputContract : base.outputContract,
            renderRulesText: Array.isArray(args.renderRules) ? JSON.stringify(args.renderRules) : String(base.renderRulesText ?? "[]"),
            renderCss: typeof args.renderCss === "string" ? args.renderCss : base.renderCss,
            memorySummaryPrompt: typeof args.memorySummaryPrompt === "string" ? args.memorySummaryPrompt : base.memorySummaryPrompt,
            subtitle: typeof args.subtitle === "string" ? text(args.subtitle, 160) : base.subtitle,
            synopsis: typeof args.synopsis === "string" ? text(args.synopsis, 600) : base.synopsis,
            storyText: typeof args.storyText === "string" ? text(args.storyText, 2000) : base.storyText,
            tagsText: Array.isArray(args.tags) ? normalizeStringArray(args.tags, 8, 24).join(",") : base.tagsText,
        };
        const now = new Date().toISOString();
        const record: BmStudioDraftRecord = {
            id: existing?.id ?? `qa_draft_${stableSlug(title)}`,
            title,
            draft: next,
            sourceTemplateId: existing?.sourceTemplateId,
            sourceTemplateTitle: existing?.sourceTemplateTitle,
            // 關聯已釋出檔案的草稿被改動：與 UI 存草稿一致，標記有未釋出改動
            hasUnpublishedChanges: existing?.sourceTemplateId ? true : undefined,
            // 集市來源標記必須原樣保留，否則讓小坊改一次就把出處洗掉了
            importedFrom: existing?.importedFrom,
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
        };
        saveBmDrafts([record, ...drafts.filter((item) => item.id !== record.id)]);
        const linked = existing?.sourceTemplateId
            ? "該草稿關聯了已釋出檔案，卡片會顯示「有未釋出改動」，使用者在編輯器點「更新發布」即可同步到共享市場。"
            : "使用者可在編輯器裡點「本機測試」試演或「釋出共享」上架。";
        return `✓ 已${existing ? "更新" : "新建"}劇場草稿「${title}」（黑市劇場 → 工作室 → 草稿箱）。${linked}`;
    },
};

// ── 本機內容清單 ──

/** 關鍵詞匹配：對一組欄位做包含匹配，返回命中的欄位標籤；keyword 為空時返回 null（不過濾，列出全部）。 */
function keywordHits(fields: Array<[label: string, value: string]>, keyword: string): string[] | null {
    const lower = keyword.toLowerCase();
    if (!lower) return null;
    const hits: string[] = [];
    for (const [label, value] of fields) {
        if (value && value.toLowerCase().includes(lower)) hits.push(label);
    }
    return hits;
}

const listContentTool: QaContentTool = {
    name: "本機內容清單",
    nativeName: "list_local_content",
    parameters: {
        type: "object",
        properties: {
            keyword: { type: "string", description: "可選：按關鍵詞過濾（匹配名稱、簡介、標籤、原始碼等），不填列出全部" },
            noop: { type: "string", description: "無需引數，忽略" },
        },
    },
    description:
        "列出當前本機的自定義 APP、遊戲/劇場草稿箱、本機測試遊戲與劇場，用於確認安裝結果或決定讀取/修改哪個。傳 keyword 可按關鍵詞檢索：只列出名稱/簡介/標籤/原始碼等欄位包含該詞的條目，並標註命中欄位。",
    schemaLines: [
        "  引數：",
        "    · keyword (可選) — 按關鍵詞過濾，只列出命中的條目；不填列出全部",
        '  呼叫：[執行動作:本機內容清單({})] 或 [執行動作:本機內容清單({"keyword":"五子棋"})]',
    ],
    async run(args) {
        const keyword = typeof args.keyword === "string" ? args.keyword.trim() : "";
        const draftMark = (linked: boolean, dirty?: boolean) =>
            linked ? `（已釋出${dirty ? "，有未釋出改動" : ""}）` : "（未釋出）";
        const hitMark = (hits: string[] | null) => (hits ? ` ← 命中：${hits.join("、")}` : "");
        const lines: string[] = [];
        let total = 0;

        const apps = loadInstalledCustomApps();
        const appHits = apps
            .map((a) => ({
                item: `${a.name}${a.marketItemId ? draftMark(true, a.hasUnpublishedChanges) : ""}`,
                hits: keywordHits([["名稱", a.name], ["簡介", a.description || ""], ["原始碼", a.entryHtml]], keyword),
            }))
            .filter((r) => !r.hits || r.hits.length > 0);
        total += appHits.length;
        lines.push(`自定義 APP（${keyword ? `命中 ${appHits.length}/${apps.length} 個` : `${apps.length} 個`}）：${appHits.length ? appHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "無"}`);

        const gameDrafts = loadGameDrafts();
        const gameDraftHits = gameDrafts
            .map((d) => ({
                item: `${d.title}${draftMark(Boolean(d.publishedTemplateId), d.hasUnpublishedChanges)}`,
                hits: keywordHits([["標題", d.title], ["subtitle", d.draft.subtitle || ""], ["synopsis", d.draft.synopsis || ""], ["標籤", d.draft.tagsText || ""], ["gameHtml", d.draft.gameHtml || ""], ["pickerHtml", d.draft.pickerHtml || ""]], keyword),
            }))
            .filter((r) => !r.hits || r.hits.length > 0);
        total += gameDraftHits.length;
        lines.push(`遊戲草稿箱（${keyword ? `命中 ${gameDraftHits.length}/${gameDrafts.length} 個` : `${gameDrafts.length} 個`}）：${gameDraftHits.length ? gameDraftHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "無"}`);

        const games = loadGameState().installedGames.filter((g) => isLocalTestGameId(g.localId));
        const gameHits = games
            .map((g) => {
                const t = g.templateSnapshot;
                return {
                    item: t.title,
                    hits: keywordHits([["標題", t.title], ["subtitle", t.subtitle || ""], ["synopsis", t.synopsis || ""], ["標籤", (t.tags || []).join("、")], ["gameHtml", t.gameHtml || ""], ["pickerHtml", t.pickerHtml || ""]], keyword),
                };
            })
            .filter((r) => !r.hits || r.hits.length > 0);
        total += gameHits.length;
        lines.push(`本機測試遊戲（${keyword ? `命中 ${gameHits.length}/${games.length} 個` : `${games.length} 個`}）：${gameHits.length ? gameHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "無"}`);

        const bmDrafts = loadBmDrafts();
        const bmDraftHits = bmDrafts
            .map((d) => ({
                item: `${d.title}${draftMark(Boolean(d.sourceTemplateId), d.hasUnpublishedChanges)}`,
                hits: keywordHits([["標題", d.title], ["subtitle", text(d.draft.subtitle, 300) || ""], ["synopsis", text(d.draft.synopsis, 1000) || ""], ["storyText", text(d.draft.storyText, 3000) || ""], ["標籤", text(d.draft.tagsText, 200) || ""], ["aiInstruction", String(d.draft.aiInstruction ?? "")], ["openingHtml", String(d.draft.openingHtml ?? "")]], keyword),
            }))
            .filter((r) => !r.hits || r.hits.length > 0);
        total += bmDraftHits.length;
        lines.push(`劇場草稿箱（${keyword ? `命中 ${bmDraftHits.length}/${bmDrafts.length} 個` : `${bmDrafts.length} 個`}）：${bmDraftHits.length ? bmDraftHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "無"}`);

        const theaters = loadBlackMarketState().ownedTheaters.filter((t) => isLocalTestTheaterId(t.localId));
        const theaterHits = theaters
            .map((t) => {
                const tmpl = t.templateSnapshot;
                return {
                    item: tmpl.title,
                    hits: keywordHits([["標題", tmpl.title], ["subtitle", tmpl.subtitle || ""], ["synopsis", tmpl.synopsis || ""], ["storyText", tmpl.storyText || ""], ["標籤", (tmpl.tags || []).join("、")], ["aiInstruction", tmpl.aiInstruction || ""], ["openingHtml", tmpl.openingHtml || ""]], keyword),
                };
            })
            .filter((r) => !r.hits || r.hits.length > 0);
        total += theaterHits.length;
        lines.push(`本機測試劇場（${keyword ? `命中 ${theaterHits.length}/${theaters.length} 個` : `${theaters.length} 個`}）：${theaterHits.length ? theaterHits.map((r) => `${r.item}${hitMark(r.hits)}`).join("、") : "無"}`);

        if (keyword) {
            lines.unshift(`【關鍵詞「${keyword}」命中 ${total} 條】`);
        }
        lines.push("用「讀取」檢視某條內容的完整原始碼；小改用「編輯」（find/replace），大改/新寫用「寫入」，寫完「釋出」。");
        return lines.join("\n");
    },
};

// ── 匯出檔案（分享給別人）──

const exportContentTool: QaContentTool = {
    name: "匯出檔案",
    nativeName: "export_local_content",
    parameters: {
        type: "object",
        properties: {
            type: { type: "string", enum: ["app", "game", "theater"], description: "內容型別" },
            name: { type: "string", description: "APP 名 / 遊戲草稿標題 / 劇場草稿標題" },
        },
        required: ["type", "name"],
    },
    description:
        "把一條本機內容匯出為檔案下載（blob 下載，不重新整理頁面），使用者可發給別人匯入：APP 匯出市場同款 zip 安裝包（對方從應用市場上傳匯入）；遊戲/劇場匯出草稿 JSON（對方從草稿箱「從檔案匯入」）。遊戲/劇場只支援草稿——本機測試內容先用對應的存草稿工具轉成草稿再匯出。",
    schemaLines: [
        "  引數：",
        "    · type (必填) — app / game / theater",
        "    · name (必填) — APP 名 / 遊戲草稿標題 / 劇場草稿標題",
        '  呼叫：[執行動作:匯出檔案({"type":"app","name":"番茄鍾"})]',
    ],
    async run(args) {
        const type = text(args.type, 20);
        const name = text(args.name, 80);
        if (!name) return "缺少 name。先用「清單」看看本機有什麼。";
        try {
            if (type === "app") {
                const app = loadInstalledCustomApps().find((item) => norm(item.name) === norm(name));
                if (!app) return `沒找到名為「${name}」的本機 APP。用「清單」核對名稱。`;
                const denial = await denyIfOthersMarketApp(app, "匯出安裝包");
                if (denial) return denial;
                const file = await createCustomAppPackageFile(app);
                await downloadFile(file, file.name);
                return `已匯出「${app.name}」安裝包（${file.name}）。對方在 應用市場 → 釋出 → 上傳安裝包 即可匯入。`;
            }
            if (type === "game") {
                const draft = loadGameDrafts().find((item) => norm(item.title) === norm(name));
                if (!draft) return `遊戲草稿箱裡沒有「${name}」。如果它在本機測試裡，先用「編輯」改一處（會自動轉成草稿）再匯出。`;
                const payload = { type: "ai-phone-game-draft", version: 1, title: draft.title, draft: draft.draft };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                await downloadFile(blob, `${draft.title.trim() || "遊戲草稿"}.json`);
                return `已匯出遊戲草稿「${draft.title}」。對方在 遊戲大廳 → 創作工坊 → 建立頁 →「上傳 HTML / 草稿」選擇該檔案即可匯入。`;
            }
            if (type === "theater") {
                const draft = loadBmDrafts().find((item) => norm(item.title) === norm(name));
                if (!draft) return `劇場草稿箱裡沒有「${name}」。如果它在本機測試裡，先用「編輯」改一處（會自動轉成草稿）再匯出。`;
                const payload = { type: "ai-phone-theater-draft", version: 1, title: draft.title, draft: draft.draft };
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
                await downloadFile(blob, `${draft.title.trim() || "劇場草稿"}.json`);
                return `已匯出劇場草稿「${draft.title}」。對方在 黑市 → 工作室 → 建立釋出 →「匯入草稿檔案」選擇該檔案即可匯入。`;
            }
            return "type 需為 app / game / theater 之一。";
        } catch (error) {
            return `匯出失敗：${error instanceof Error ? error.message : String(error)}`;
        }
    },
};

// ── 統一工作臺（清單/讀取/寫入/編輯/釋出 的本機半邊）──────
// 供 qa-agent-tools 的統一 CRUD 工具路由呼叫：按 type+name+field 定址草稿欄位，
// 允許逐欄位建草稿（釋出時才校驗必填），並支援對草稿/暫存/已裝 APP 的 find/replace 編輯。

type WbContext = { signal?: AbortSignal; onContentCreated?: (item: QaCreatedContent) => void };

const WB_FIELD_CHAR_LIMIT = 2_000_000;

/** game 對外欄位名 → 草稿內部欄位 */
const GAME_FIELD_MAP: Record<string, keyof GameTemplateDraft> = {
    gameHtml: "gameHtml",
    pickerHtml: "pickerHtml",
    roleSlots: "roleSlotsText",
    subtitle: "subtitle",
    synopsis: "synopsis",
    playNote: "playNote",
    tags: "tagsText",
};

/** theater 對外欄位名 → 草稿內部欄位 */
const THEATER_FIELD_MAP: Record<string, string> = {
    openingHtml: "openingHtml",
    aiInstruction: "aiInstruction",
    outputContract: "outputContract",
    renderRules: "renderRulesText",
    renderCss: "renderCss",
    memorySummaryPrompt: "memorySummaryPrompt",
    subtitle: "subtitle",
    synopsis: "synopsis",
    storyText: "storyText",
    tags: "tagsText",
};

const EMPTY_GAME_DRAFT: Omit<GameTemplateDraft, "title"> = {
    codeName: "QA", subtitle: "", synopsis: "", playNote: "", coverImage: "",
    tagsText: "互動", authorName: "工坊", roleSlotsText: "[]", pickerHtml: "", gameHtml: "",
    allowExternalControl: false,
};

const EMPTY_THEATER_DRAFT: Record<string, unknown> = {
    codeName: "QA", subtitle: "", synopsis: "", storyText: "", tagsText: "",
    price: "0", authorName: "工坊", openingHtml: "", allowExternalControl: false,
    aiInstruction: "", outputContract: "", renderRulesText: "[]", renderCss: "", memorySummaryPrompt: "",
};

function applyReplace(baseText: string, find: string, replace: string, all: boolean): { next: string; count: number } | { error: string } {
    const count = baseText.split(find).length - 1;
    if (count === 0) return { error: "找不到 find 片段。先用「讀取」核對原文（空格與換行須完全一致）。" };
    if (count > 1 && !all) return { error: `find 片段匹配了 ${count} 處。加長片段使其唯一，或加 all:true 替換全部。` };
    return { next: all ? baseText.split(find).join(replace) : baseText.replace(find, replace), count: all ? count : 1 };
}

/** 找遊戲草稿；只有本機測試時自動物化成草稿（編輯已裝內容的前置步驟） */
function findOrMaterializeGameDraft(name: string): { record: GameHallDraft; materialized: boolean } | { error: string } {
    const existing = loadGameDrafts().find((item) => norm(item.title) === norm(name));
    if (existing) return { record: existing, materialized: false };
    const installed = loadGameState().installedGames
        .find((g) => isLocalTestGameId(g.localId) && norm(g.templateSnapshot.title) === norm(name));
    if (!installed) return { error: `草稿箱和本機測試裡都沒有「${name}」。先用「清單」確認名稱。` };
    const t = installed.templateSnapshot;
    const now = new Date().toISOString();
    return {
        materialized: true,
        record: {
            id: `qa_draft_${stableSlug(t.title)}`,
            title: t.title,
            draft: {
                title: t.title, codeName: t.codeName || "QA", subtitle: t.subtitle, synopsis: t.synopsis,
                playNote: t.playNote, coverImage: t.coverImage || "", tagsText: t.tags.join(" "),
                authorName: t.authorName || "工坊", roleSlotsText: JSON.stringify(t.roleSlots),
                pickerHtml: t.pickerHtml, gameHtml: t.gameHtml, allowExternalControl: t.allowExternalControl,
            },
            createdAt: now,
            updatedAt: now,
        },
    };
}

/** 找劇場草稿；只有本機測試時自動物化成草稿 */
function findOrMaterializeTheaterDraft(name: string): { record: BmStudioDraftRecord; materialized: boolean } | { error: string } {
    const existing = loadBmDrafts().find((item) => norm(item.title) === norm(name));
    if (existing) return { record: existing, materialized: false };
    const owned = loadBlackMarketState().ownedTheaters
        .find((t) => isLocalTestTheaterId(t.localId) && norm(t.templateSnapshot.title) === norm(name));
    if (!owned) return { error: `草稿箱和本機測試裡都沒有「${name}」。先用「清單」確認名稱。` };
    const t = owned.templateSnapshot;
    const now = new Date().toISOString();
    return {
        materialized: true,
        record: {
            id: `qa_draft_${stableSlug(t.title)}`,
            title: t.title,
            draft: {
                title: t.title, codeName: t.codeName || "QA", subtitle: t.subtitle, synopsis: t.synopsis,
                storyText: t.storyText, tagsText: t.tags.join(","), price: "0", authorName: t.authorName || "工坊",
                openingHtml: t.openingHtml, allowExternalControl: t.allowExternalControl,
                aiInstruction: t.aiInstruction, outputContract: t.outputContract,
                renderRulesText: JSON.stringify(t.renderRules), renderCss: t.renderCss,
                memorySummaryPrompt: t.memorySummaryPrompt,
            },
            createdAt: now,
            updatedAt: now,
        },
    };
}

function saveGameDraftRecord(record: GameHallDraft, draft: GameTemplateDraft): void {
    const now = new Date().toISOString();
    const next: GameHallDraft = {
        ...record,
        draft,
        hasUnpublishedChanges: record.publishedTemplateId ? true : record.hasUnpublishedChanges,
        updatedAt: now,
    };
    saveGameDrafts([next, ...loadGameDrafts().filter((item) => item.id !== record.id)]);
}

function saveBmDraftRecord(record: BmStudioDraftRecord, draft: Record<string, unknown>): void {
    const now = new Date().toISOString();
    const next: BmStudioDraftRecord = {
        ...record,
        draft,
        hasUnpublishedChanges: record.sourceTemplateId ? true : record.hasUnpublishedChanges,
        updatedAt: now,
    };
    saveBmDrafts([next, ...loadBmDrafts().filter((item) => item.id !== record.id)]);
}

/** 統一「寫入」的 game/theater 半邊：按欄位寫草稿，允許逐欄位建稿、append 分段追加 */
export async function workbenchWriteLocal(args: Record<string, unknown>): Promise<string> {
    const type = text(args.type, 20);
    const name = text(args.name, 80);
    const content = typeof args.content === "string" ? args.content : "";
    const append = args.append === true;
    if (!name) return "寫入 game/theater 需要 name（草稿標題）。";
    if (!content) return "缺少 content。";

    if (type === "game") {
        const key = text(args.field, 40) || "gameHtml";
        const mapped = GAME_FIELD_MAP[key];
        if (!mapped) return `game 沒有欄位「${key}」。可用：${Object.keys(GAME_FIELD_MAP).join("、")}。`;
        if (key === "roleSlots") {
            try { if (!Array.isArray(JSON.parse(content))) throw new Error(); } catch { return "roleSlots 需為 JSON 陣列文本，如 [{\"id\":\"hero\",\"label\":\"主角\"}]。"; }
        }
        const drafts = loadGameDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(name));
        const base: GameTemplateDraft = existing?.draft ?? { title: name, ...EMPTY_GAME_DRAFT };
        const prev = String(base[mapped] ?? "");
        const next = append ? prev + content : content;
        if (next.length > WB_FIELD_CHAR_LIMIT) return `${key} 超過 ${WB_FIELD_CHAR_LIMIT.toLocaleString()} 字元上限。`;
        const now = new Date().toISOString();
        const record: GameHallDraft = existing ?? { id: `qa_draft_${stableSlug(name)}`, title: name, draft: base, createdAt: now, updatedAt: now };
        saveGameDraftRecord(record, { ...base, title: name, [mapped]: next });
        return `✓ 已寫入遊戲草稿「${name}」的 ${key}（當前 ${next.length.toLocaleString()} 字元${append ? "，本次為追加" : ""}）。繼續寫其他欄位或分段追加；全部寫完後用「釋出」type=game 裝進本機測試。`;
    }

    if (type === "theater") {
        const key = text(args.field, 40) || "openingHtml";
        const mapped = THEATER_FIELD_MAP[key];
        if (!mapped) return `theater 沒有欄位「${key}」。可用：${Object.keys(THEATER_FIELD_MAP).join("、")}。`;
        if (key === "renderRules") {
            try { if (!Array.isArray(JSON.parse(content))) throw new Error(); } catch { return "renderRules 需為 JSON 陣列文本。"; }
        }
        const drafts = loadBmDrafts();
        const existing = drafts.find((item) => norm(item.title) === norm(name));
        const base: Record<string, unknown> = existing?.draft ?? { title: name, ...EMPTY_THEATER_DRAFT };
        const prev = String(base[mapped] ?? "");
        const next = append ? prev + content : content;
        if (next.length > WB_FIELD_CHAR_LIMIT) return `${key} 超過 ${WB_FIELD_CHAR_LIMIT.toLocaleString()} 字元上限。`;
        const now = new Date().toISOString();
        const record: BmStudioDraftRecord = existing ?? { id: `qa_draft_${stableSlug(name)}`, title: name, draft: base, createdAt: now, updatedAt: now };
        saveBmDraftRecord(record, { ...base, title: name, [mapped]: next });
        return `✓ 已寫入劇場草稿「${name}」的 ${key}（當前 ${next.length.toLocaleString()} 字元${append ? "，本次為追加" : ""}）。繼續寫其他欄位或分段追加；全部寫完後用「釋出」type=theater 上架本機測試。`;
    }

    return "type 需為 game / theater（app 走包內 path 寫入，repo 走倉庫路徑寫入）。";
}

/** 統一「編輯」的本機半邊：find/replace 改草稿欄位 / 應用暫存檔案 / 已裝 APP */
export async function workbenchEditLocal(args: Record<string, unknown>, context?: WbContext): Promise<string> {
    const type = text(args.type, 20);
    const name = text(args.name, 80);
    const find = typeof args.find === "string" ? args.find : "";
    const replace = typeof args.replace === "string" ? args.replace : "";
    const all = args.all === true;
    if (!find) return "缺少 find（要被替換的原文片段）。";

    if (type === "app") {
        const path = stagePath(args.path);
        if (path && appStaging().has(path)) {
            const staged = appStaging().get(path)!;
            if (staged.text == null) return `${path} 是二進位制暫存，不支援編輯。`;
            const result = applyReplace(staged.text, find, replace, all);
            if ("error" in result) return `暫存檔案 ${path}：${result.error}`;
            appStaging().set(path, { text: result.next });
            persistAppStaging();
            return `✓ 已替換暫存檔案 ${path} 的 ${result.count} 處（現 ${result.next.length.toLocaleString()} 字元）。就緒後「釋出」type=app 組包安裝。`;
        }
        if (!name) return "編輯 app 需要 name（已裝應用名）或 path（暫存檔案路徑）。";
        const apps = loadInstalledCustomApps();
        const app = apps.find((item) => norm(item.name) === norm(name));
        if (!app) return `沒找到已安裝應用「${name}」${path ? `，暫存區也沒有 ${path}` : ""}。先用「清單」確認。`;
        const denial = await denyIfOthersMarketApp(app, "修改");
        if (denial) return denial;
        const result = applyReplace(app.entryHtml, find, replace, all);
        if ("error" in result) return `應用「${app.name}」：${result.error}`;
        const updated: InstalledCustomApp = {
            ...app,
            entryHtml: result.next,
            hasUnpublishedChanges: app.marketItemId ? true : app.hasUnpublishedChanges,
            updatedAt: new Date().toISOString(),
        };
        await saveInstalledCustomAppsAsync([updated, ...apps.filter((item) => item.id !== app.id)]);
        context?.onContentCreated?.({ type: "app", refId: app.id, title: app.name });
        return `✓ 已修改應用「${app.name}」（替換 ${result.count} 處，立即生效）。請告訴使用者可直接開啟測試。`;
    }

    if (type === "game") {
        if (!name) return "缺少 name（遊戲標題）。";
        const key = text(args.field, 40) || "gameHtml";
        const mapped = GAME_FIELD_MAP[key];
        if (!mapped) return `game 沒有欄位「${key}」。可用：${Object.keys(GAME_FIELD_MAP).join("、")}。`;
        const found = findOrMaterializeGameDraft(name);
        if ("error" in found) return found.error;
        const base = found.record.draft;
        const result = applyReplace(String(base[mapped] ?? ""), find, replace, all);
        if ("error" in result) return `遊戲「${name}」的 ${key}：${result.error}`;
        saveGameDraftRecord(found.record, { ...base, [mapped]: result.next });
        const note = found.materialized ? "（該遊戲原本只在本機測試，已自動轉為草稿）" : "";
        return `✓ 已替換遊戲草稿「${name}」${key} 的 ${result.count} 處${note}。改完用「釋出」type=game 重新安裝生效。`;
    }

    if (type === "theater") {
        if (!name) return "缺少 name（劇場檔案名）。";
        const key = text(args.field, 40) || "openingHtml";
        const mapped = THEATER_FIELD_MAP[key];
        if (!mapped) return `theater 沒有欄位「${key}」。可用：${Object.keys(THEATER_FIELD_MAP).join("、")}。`;
        const found = findOrMaterializeTheaterDraft(name);
        if ("error" in found) return found.error;
        const base = found.record.draft;
        const result = applyReplace(String(base[mapped] ?? ""), find, replace, all);
        if ("error" in result) return `劇場「${name}」的 ${key}：${result.error}`;
        saveBmDraftRecord(found.record, { ...base, [mapped]: result.next });
        const note = found.materialized ? "（該劇場原本只在本機測試，已自動轉為草稿）" : "";
        return `✓ 已替換劇場草稿「${name}」${key} 的 ${result.count} 處${note}。改完用「釋出」type=theater 重新上架生效。`;
    }

    return "type 需為 app / game / theater（repo 編輯由倉庫路由處理）。";
}

/** 統一「釋出」的本機半邊：暫存組包 / 單檔案安裝 / 草稿安裝上架 */
export async function workbenchPublishLocal(args: Record<string, unknown>, context?: WbContext): Promise<string> {
    const type = text(args.type, 20);
    const name = text(args.name, 80);
    const findTool = (native: string) => QA_CONTENT_TOOLS.find((tool) => tool.nativeName === native)!;

    if (type === "app") {
        if (args.clear === true) return findTool("install_staged_app").run({ clear: true }, context);
        if (appStaging().has("manifest.json")) return findTool("install_staged_app").run({}, context);
        // 單檔案應用：暫存裡的 index.html（或唯一的 .html）+ name 走單檔案安裝
        const htmlEntries = [...appStaging().entries()].filter(([p, f]) => p.endsWith(".html") && f.text != null);
        const html = appStaging().get("index.html")?.text ?? (htmlEntries.length === 1 ? htmlEntries[0][1].text : undefined);
        if (html != null) {
            if (!name) return "單檔案應用釋出需要 name（應用名）。";
            const result = await findTool("install_local_app").run(
                { name, html, description: args.description, permissions: args.permissions },
                context,
            );
            if (result.startsWith("✓")) {
                appStaging().clear();
                persistAppStaging();
            }
            return result;
        }
        return `應用暫存區沒有可釋出的內容（當前：${stagingSummary()}）。先用「寫入」type=app 寫 index.html（單檔案）或 manifest.json + 入口 HTML（完整包）。`;
    }
    if (type === "game") {
        if (!name) return "缺少 name（草稿標題）。";
        return findTool("install_local_game").run({ title: name, fromDraft: true }, context);
    }
    if (type === "theater") {
        if (!name) return "缺少 name（草稿標題）。";
        return findTool("install_local_theater").run({ title: name, fromDraft: true }, context);
    }
    return "type 需為 app / game / theater（repo 由倉庫路由處理）。";
}

/** 應用暫存區狀態（統一「清單」附加顯示用） */
export function getAppStagingNote(): string {
    return `應用暫存區：${stagingSummary()}`;
}

/** 讀取應用暫存區檔案（分頁）：分段寫大檔案時核實進度/續寫銜接用 */
export function readStagedAppFile(pathArg: unknown, pageArg: unknown, startArg?: unknown, endArg?: unknown): string {
    const path = stagePath(pathArg);
    if (!path) return "缺少 path。";
    const staged = appStaging().get(path);
    if (!staged) return `應用暫存區裡沒有 ${path}。當前：${stagingSummary()}`;
    if (staged.base64 != null) return `${path} 是二進位制暫存（base64 ${staged.base64.length.toLocaleString()} 字元），不支援讀取內容。`;
    const content = staged.text ?? "";
    const start = typeof startArg === "number" && Number.isFinite(startArg) ? Math.max(1, Math.floor(startArg)) : null;
    const end = typeof endArg === "number" && Number.isFinite(endArg) ? Math.floor(endArg) : null;
    if (start != null || end != null) {
        const lines = content.split("\n");
        const from = start ?? 1;
        const to = Math.min(lines.length, end ?? lines.length);
        const numbered = lines.slice(from - 1, to).map((line, i) => `${from + i}\t${line}`).join("\n");
        const body = `暫存檔案 ${path}（共 ${lines.length} 行，顯示 ${from}-${to}）：\n${numbered}`;
        const limit = getQaPageChars();
        return body.length > limit ? `${body.slice(0, limit)}\n…（已截斷，縮小行範圍繼續讀）` : body;
    }
    return paginate(content, pageArg, `暫存檔案 ${path}`);
}

// ── 共同建設：把使用者 fork 裡的改動貢獻回官方倉庫 ──
// 讀側走 GitHub 公共介面（無金鑰），寫側走集市中轉函式（機器人開 community PR）。
// 對比結果快取在記憶體裡，供讀差異/提交複用，避免重複打介面。

let _contribCompareCache: ContribCompareResult | null = null;

/** 私有 fork 支援：工坊「連線倉庫」連的恰好是這個 fork 時，讀取帶上她的 token。
 *  公開 fork 依舊全程匿名（零金鑰開箱即用）。 */
function contribForkToken(forkRepo: string): string | undefined {
    try {
        const config = loadQaGithubConfig();
        if (config?.token && `${config.owner}/${config.repo}`.toLowerCase() === forkRepo.toLowerCase()) {
            return config.token;
        }
    } catch { /* 讀不到配置就按匿名走 */ }
    return undefined;
}

const contribCompareTool: QaContentTool = {
    name: "對比官方版本",
    nativeName: "compare_with_official",
    parameters: {
        type: "object",
        properties: {
            fork: { type: "string", description: "可選：使用者 fork 的倉庫（owner/repo 或完整 GitHub 地址）。首次告知後會記住，之後可不填" },
            branch: { type: "string", description: "可選：fork 上改動所在的分支，預設用 fork 的預設分支" },
        },
    },
    description:
        "對比使用者自部署 fork 與官方倉庫的差異，列出改動過的檔案（標註哪些在貢獻白名單內）。"
        + "首次使用需要使用者提供自己 fork 的 GitHub 地址。這是「貢獻改動給官方」流程的第一步。",
    schemaLines: [
        "  引數：",
        "    · fork (可選) — 使用者 fork 的倉庫地址（首次提供後記住）",
        "    · branch (可選) — 改動所在分支，預設用 fork 預設分支",
        '  呼叫：[執行動作:對比官方版本({"fork":"某人/ai-virtual-phone"})] 或 [執行動作:對比官方版本({})]',
    ],
    async run(args) {
        const provided = typeof args.fork === "string" ? normalizeForkRepo(args.fork) : null;
        if (typeof args.fork === "string" && String(args.fork).trim() && !provided) {
            return "fork 地址格式不對，應是 owner/repo 或完整 GitHub 連結。";
        }
        const forkRepo = provided || loadContribFork();
        if (!forkRepo) {
            return "還不知道使用者的 fork 地址。請向使用者詢問其 GitHub fork 倉庫地址（形如 owner/ai-virtual-phone），拿到後再次呼叫本動作並帶上 fork 引數。若使用者用的是官方站（沒有自部署），請說明貢獻程式碼需要自部署版本。fork 是私有倉庫的話，需先在工坊「連線倉庫」裡連線它（token 能讀該倉庫即可）。";
        }
        if (provided) saveContribFork(provided);
        const branch = typeof args.branch === "string" ? args.branch.trim() : "";
        const result = await compareForkWithUpstream(forkRepo, branch || undefined, contribForkToken(forkRepo));
        _contribCompareCache = result;
        const allowed = result.files.filter(file => file.inAllowlist && file.status !== "removed");
        const skipped = result.files.filter(file => !file.inAllowlist || file.status === "removed");
        const lines: string[] = [];
        lines.push(`fork：${forkRepo}（分支 ${result.forkBranch}）領先官方 ${result.aheadBy} 個提交、落後 ${result.behindBy} 個提交。`);
        if (result.behindBy > 50) lines.push("⚠️ fork 落後官方較多：整檔案提交可能帶入對官方新改動的回退，提交前請只挑與使用者目標相關的改動，必要時基於官方當前版本重新拼合。");
        if (result.behindBy > 0) lines.push("提示：GitHub 對比介面有幾分鐘快取——如果剛執行過「同步官方更新」且已成功，這裡的落後數可能是舊值，稍等幾分鐘再對比一次即可，不影響正常貢獻流程。");
        lines.push(`可貢獻的改動檔案（${allowed.length} 個）：`);
        for (const file of allowed) lines.push(`  · ${file.path}（${file.status}，+${file.additions}/-${file.deletions}）`);
        if (allowed.length === 0) lines.push("  （沒有落在貢獻白名單內的改動）");
        if (skipped.length > 0) lines.push(`白名單外/已刪除的改動 ${skipped.length} 個（不可經此通道貢獻）：${skipped.slice(0, 8).map(file => file.path).join("、")}${skipped.length > 8 ? " 等" : ""}`);
        lines.push("下一步：和使用者確認要貢獻哪個改動，用「讀取貢獻差異」檢視具體內容。");
        return lines.join("\n");
    },
};

const contribDiffTool: QaContentTool = {
    name: "讀取貢獻差異",
    nativeName: "read_contrib_diff",
    parameters: {
        type: "object",
        properties: {
            path: { type: "string", description: "要檢視差異的檔案路徑（來自「對比官方版本」的結果）" },
        },
        required: ["path"],
    },
    description: "檢視某個改動檔案的逐行差異（相對官方與 fork 的共同基準），用於確認使用者想貢獻的具體是哪部分改動。",
    schemaLines: [
        "  引數：",
        "    · path — 檔案路徑",
        '  呼叫：[執行動作:讀取貢獻差異({"path":"lib/xxx.ts"})]',
    ],
    async run(args) {
        const path = String(args.path ?? "").trim();
        if (!path) return "缺少 path。";
        if (!_contribCompareCache) return "請先執行「對比官方版本」。";
        const file = _contribCompareCache.files.find(item => item.path === path);
        if (!file) return `對比結果裡沒有 ${path}，先重新「對比官方版本」確認檔案清單。`;
        if (!file.patch) {
            return `${path} 的差異過大，GitHub 未返回逐行對比（+${file.additions}/-${file.deletions}）。可用「讀取本機內容」思路處理：把 fork 版本作為整檔案貢獻，但務必先向使用者確認該檔案不含無關私改。`;
        }
        const MAX = 6000;
        const patch = file.patch.length > MAX ? `${file.patch.slice(0, MAX)}\n……（差異過長已截斷，共 ${file.patch.length} 字元）` : file.patch;
        return `${path}（${file.status}，+${file.additions}/-${file.deletions}）：\n${patch}`;
    },
};

const contribSubmitTool: QaContentTool = {
    name: "提交共同建設貢獻",
    nativeName: "submit_contribution",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "改動標題（說清改了什麼，4~80 字）" },
            summary: { type: "string", description: "改動說明：做了什麼、為什麼、怎麼驗證的" },
            paths: { type: "array", items: { type: "string" }, description: "整檔案貢獻：直接取 fork 裡這些檔案的當前內容提交（檔案內容必須全部與本次貢獻相關）" },
            files: {
                type: "array",
                items: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } } },
                description: "拼合貢獻：當 fork 檔案混有無關私改時，以官方當前版本為底、只併入相關改動後的完整檔案內容",
            },
            contributor: { type: "string", description: "貢獻者署名（問使用者想用什麼名字）" },
            githubUser: { type: "string", description: "可選：使用者的 GitHub 使用者名稱（用於 Co-authored-by 正式署名）" },
            confirm: { type: "boolean", description: "必須先向使用者展示提交預覽並獲得明確同意後，才允許帶 confirm:true 提交" },
        },
        required: ["title", "summary"],
    },
    description:
        "把選定的改動作為 PR 提交到官方倉庫（community 標籤，管理員稽核後合併）。"
        + "硬性流程：第一次呼叫不帶 confirm（返回預覽），把預覽展示給使用者、使用者明確同意後，再帶 confirm:true 提交。"
        + "paths 和 files 二選一：檔案乾淨用 paths；檔案混有使用者私改時，先讀官方版本與差異，拼出只含相關改動的完整檔案走 files。",
    schemaLines: [
        "  引數：",
        "    · title / summary — 標題與說明（必填）",
        "    · paths 或 files — 整檔案 或 拼合後的檔案內容",
        "    · contributor / githubUser — 署名",
        "    · confirm — 使用者明確同意後才能為 true",
        '  呼叫：[執行動作:提交共同建設貢獻({"title":"…","summary":"…","paths":["lib/x.ts"],"confirm":true})]',
    ],
    async run(args) {
        if (!_contribCompareCache) return "請先執行「對比官方版本」。";
        const title = String(args.title ?? "").trim();
        const summary = String(args.summary ?? "").trim();
        if (title.length < 4 || !summary) return "title（≥4 字）和 summary 都是必填。";
        const paths = Array.isArray(args.paths) ? args.paths.map(String).filter(Boolean) : [];
        const provided = Array.isArray(args.files)
            ? (args.files as Array<{ path?: unknown; content?: unknown }>)
                .map(file => ({ path: String(file?.path ?? "").trim(), content: String(file?.content ?? "") }))
                .filter(file => file.path && file.content)
            : [];
        if (paths.length === 0 && provided.length === 0) return "paths 和 files 至少提供一個。";

        const files: Array<{ path: string; content: string }> = [...provided];
        for (const path of paths) {
            const known = _contribCompareCache.files.find(item => item.path === path && item.inAllowlist && item.status !== "removed");
            if (!known) return `「${path}」不在可貢獻清單裡（先「對比官方版本」確認）。`;
            files.push({ path, content: await fetchForkFileText(_contribCompareCache.forkRepo, _contribCompareCache.forkBranch, path, contribForkToken(_contribCompareCache.forkRepo)) });
        }

        if (args.confirm !== true) {
            const lines = [
                "【提交預覽 —— 未提交，需使用者確認】",
                `標題：${title}`,
                `說明：${summary}`,
                `署名：${String(args.contributor ?? "").trim() || "匿名"}${args.githubUser ? `（GitHub: ${args.githubUser}）` : ""}`,
                `將提交 ${files.length} 個檔案到官方倉庫（${UPSTREAM_REPO}）：`,
                ...files.map(file => `  · ${file.path}（${file.content.split("\n").length} 行）`),
                "請把以上內容展示給使用者；使用者明確同意後，再次呼叫本動作並帶 confirm:true。",
            ];
            return lines.join("\n");
        }

        const endpoint = loadUploadConfig().endpoint;
        const result = await submitContribution({
            endpoint,
            title,
            summary,
            contributor: String(args.contributor ?? "").trim(),
            githubUser: String(args.githubUser ?? "").trim(),
            files,
        });
        return `已提交！PR #${result.prNumber}：${result.prUrl}\n官方稽核通過後，這個貢獻會出現在資源集市「共同建設」的貢獻牆上。`;
    },
};

export const QA_CONTENT_TOOLS = [
    contentGuideTool,
    listContentTool,
    readContentTool,
    installAppTool,
    stageAppFileTool,
    installStagedAppTool,
    installGameTool,
    installTheaterTool,
    saveGameDraftTool,
    saveTheaterDraftTool,
    exportContentTool,
    contribCompareTool,
    contribDiffTool,
    contribSubmitTool,
];
