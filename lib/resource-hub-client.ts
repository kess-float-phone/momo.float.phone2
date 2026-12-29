// lib/resource-hub-client.ts
// 資源集市客戶端：CDN 多映象拉取 + 目錄索引 + 各目的地的匯入落庫。
// 瀏覽走 jsDelivr（國內可達、免限流），失敗逐級回退，全程不經過自家服務端。

import { connectionErrorText } from "./connection-error-text";
import { serverErrorText } from "./server-error-text";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import {
    RESOURCE_HUB_DEFAULT_SOURCE,
    isPreviewImagePath,
    stripAssetImageMark,
    type ImportDestination,
    type ResourceHubSource,
    type ShareIndex,
    type ShareIndexEntry,
    type ShareIndexFolder,
} from "./resource-hub-types";
import { createCharacter, loadCharacters, parseCharacterFromJson, parseCharacterFromPng, readCharacterJsonFromPng, saveCharacters } from "./character-storage";
import { readCardWorldBooks, restoreCharacterWorldBooks } from "./character-worldbook-transfer";
import {
    loadPresets, savePresets, parsePresetFromJson,
    loadWorldBooks, saveWorldBooks, parseWorldBookFromJson, createWorldBook,
    loadRegexes, saveRegexes, parseRegexFromJson,
} from "./settings-storage";
import { saveScheme } from "./css-scheme-storage";
import { STATUS_REGION_SCHEME_TARGET } from "./chat-status-region";
import { createOrGetSession, loadChatSessions, saveChatSessions } from "./chat-storage";
import { readThemeProfile, writeThemeProfile } from "./theme-storage";
import type { Prompt } from "./settings-types";
import type { MixMaterial } from "./mixology/types";

const SOURCE_KEY = "ai_phone_resource_hub_source_v1";
registerKvMigration(SOURCE_KEY);

const FETCH_TIMEOUT_MS = 15000;

// ── 源配置 ──

export function loadResourceHubSource(): ResourceHubSource {
    try {
        const raw = kvGet(SOURCE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<ResourceHubSource>;
            if (parsed.owner && parsed.repo) {
                return { owner: parsed.owner, repo: parsed.repo, branch: parsed.branch || "main" };
            }
        }
    } catch { /* fall through */ }
    return { ...RESOURCE_HUB_DEFAULT_SOURCE };
}

export function saveResourceHubSource(source: ResourceHubSource): void {
    kvSet(SOURCE_KEY, JSON.stringify(source));
}

// ── CDN 拉取（多映象回退）──

function encodePath(path: string): string {
    return path.replace(/^\/+/, "").split("/").map(encodeURIComponent).join("/");
}

// 已解析的最新 commit：@main 的 CDN 快取可能滯後數小時，@commit 則永遠精確。
// 每次拉目錄時先問 GitHub 拿 main 的最新 commit 號，之後所有檔案都按 commit 定位。
let _resolvedRef: { key: string; sha: string } | null = null;

function sourceKey(source: ResourceHubSource): string {
    return `${source.owner}/${source.repo}@${source.branch}`;
}

function effectiveRef(source: ResourceHubSource): string {
    return _resolvedRef?.key === sourceKey(source) ? _resolvedRef.sha : source.branch;
}

// 中轉站 endpoint（與上傳/送花同一個;不能 import resource-hub-upload,會迴圈依賴,直接讀同一份配置）
const RELAY_ENDPOINT_FALLBACK = "https://floatshare.netlify.app/.netlify/functions/upload";
function relayEndpoint(): string {
    try {
        const parsed = JSON.parse(kvGet("ai_phone_resource_hub_upload_cfg_v1") || "{}") as { endpoint?: string };
        if (parsed && typeof parsed.endpoint === "string" && parsed.endpoint.trim()) return parsed.endpoint.trim();
    } catch { /* 用預設 */ }
    return RELAY_ENDPOINT_FALLBACK;
}

async function resolveLatestSha(source: ResourceHubSource): Promise<string | null> {
    try {
        const res = await fetchWithTimeout(
            `https://api.github.com/repos/${source.owner}/${source.repo}/commits/${encodeURIComponent(source.branch)}`,
            { headers: { Accept: "application/vnd.github.sha" } },
        );
        if (res.ok) {
            const sha = (await res.text()).trim();
            if (/^[0-9a-f]{40}$/i.test(sha)) return sha;
        }
    } catch { /* 走中轉站兜底 */ }
    // GitHub API 匿名配額（60 次/小時）耗盡時,請中轉站代查——否則退回分支名,
    // jsDelivr 對分支的快取可滯後數小時,剛上傳/更新的資源會一直顯示舊版
    try {
        const res = await fetchWithTimeout(relayEndpoint(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "head" }),
        });
        if (res.ok) {
            const data = await res.json() as { ok?: boolean; sha?: string; repo?: string };
            if (data.ok && data.repo === `${source.owner}/${source.repo}` && /^[0-9a-f]{40}$/i.test(data.sha || "")) {
                return (data.sha as string);
            }
        }
    } catch { /* 兜底也失敗就退回分支名 */ }
    return null;
}

function buildMirrorUrls(source: ResourceHubSource, path: string): string[] {
    const { owner, repo } = source;
    const ref = effectiveRef(source);
    const clean = encodePath(path);
    return [
        `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${clean}`,
        `https://fastly.jsdelivr.net/gh/${owner}/${repo}@${ref}/${clean}`,
        `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${clean}`,
    ];
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        return await fetch(url, { ...init, signal: controller.signal, cache: "no-cache" });
    } finally {
        clearTimeout(timer);
    }
}

async function fetchMirrored(source: ResourceHubSource, path: string): Promise<Response> {
    let lastError: Error = new Error("無可用映象");
    for (const url of buildMirrorUrls(source, path)) {
        try {
            const res = await fetchWithTimeout(url);
            if (res.ok) return res;
            lastError = new Error(serverErrorText("", res.status));
        } catch (err) {
            const text = connectionErrorText(err);
            lastError = text ? new Error(text) : err instanceof Error ? err : new Error(String(err));
        }
    }
    throw lastError;
}

/** 逐映象嘗試拉取文本；全部失敗拋最後一個錯誤。 */
export async function fetchResourceHubText(source: ResourceHubSource, path: string): Promise<string> {
    return (await fetchMirrored(source, path)).text();
}

/** 二進位制拉取（角色卡 PNG、應用 zip）。 */
export async function fetchResourceHubBinary(source: ResourceHubSource, path: string): Promise<ArrayBuffer> {
    return (await fetchMirrored(source, path)).arrayBuffer();
}

/** 圖片等資源的展示 URL（倉庫相對路徑轉 CDN 主映象）。 */
export function resolveResourceHubAssetUrl(source: ResourceHubSource, pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    return buildMirrorUrls(source, pathOrUrl)[0];
}

// ── 目錄索引 ──

function normalizeIndex(raw: unknown): ShareIndex {
    const record = (raw ?? {}) as Record<string, unknown>;
    if (record.schema !== "ai_phone_share_index" || !Array.isArray(record.entries) || !Array.isArray(record.folders)) {
        throw new Error("索引格式不正確");
    }
    const folders: ShareIndexFolder[] = [];
    for (const f of record.folders) {
        const item = (f ?? {}) as Record<string, unknown>;
        if (typeof item.name !== "string") continue;
        folders.push({ name: item.name, count: typeof item.count === "number" ? item.count : 0 });
    }
    const entries: ShareIndexEntry[] = [];
    for (const e of record.entries) {
        const item = (e ?? {}) as Record<string, unknown>;
        if (typeof item.folder !== "string" || typeof item.name !== "string" || typeof item.path !== "string") continue;
        entries.push({
            folder: item.folder,
            name: item.name,
            type: item.type === "dir" ? "dir" : "file",
            path: item.path,
            files: Array.isArray(item.files) ? item.files.filter((v): v is string => typeof v === "string") : [],
            images: Array.isArray(item.images) ? item.images.filter((v): v is string => typeof v === "string") : [],
            description: typeof item.description === "string" ? item.description : "",
            author: typeof item.author === "string" ? item.author : "",
            avatar: typeof item.avatar === "string" ? item.avatar : "",
            ownerHash: typeof item.ownerHash === "string" ? item.ownerHash.toLowerCase() : "",
            updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : null,
        });
    }
    return {
        schema: "ai_phone_share_index",
        schemaVersion: typeof record.schemaVersion === "number" ? record.schemaVersion : 1,
        generatedAt: typeof record.generatedAt === "string" ? record.generatedAt : undefined,
        folders,
        entries,
    };
}

const DESC_NAME_RE = /^(說明\.txt|readme\.(md|txt))$/i;
// 基建目錄（上傳服務/索引指令碼等），不是資源，不進市場。
// 索引指令碼同樣會跳過它們；這裡再過濾一層，防禦舊索引快取。
const HIDDEN_FOLDERS = new Set(["netlify", "scripts", "node_modules", ".github", ".git"]);

function stripHiddenFolders(index: ShareIndex): ShareIndex {
    return {
        ...index,
        folders: index.folders.filter(f => !HIDDEN_FOLDERS.has(f.name)),
        entries: index.entries.filter(e => !HIDDEN_FOLDERS.has(e.folder)),
    };
}

/** 資源統一存放的倉庫根目錄 */
export const RESOURCE_ROOT = "資源";

/** 兜底：_index.json 不可用時，用 jsDelivr data API 的檔案樹現場構建索引（無時間與說明）。 */
async function buildIndexFromTree(source: ResourceHubSource): Promise<ShareIndex> {
    const { owner, repo, branch } = source;
    const res = await fetchWithTimeout(`https://data.jsdelivr.com/v1/packages/gh/${owner}/${repo}@${branch}?structure=flat`);
    if (!res.ok) throw new Error(`檔案樹取得失敗（HTTP ${res.status}）`);
    const data = await res.json() as { files?: Array<{ name?: string }> };
    // 只認 資源/ 下的內容：資源/<分類>/<資源子資料夾或孤立檔案>
    const paths = (data.files ?? [])
        .map(f => (f.name || "").replace(/^\/+/, ""))
        .filter(p => p.startsWith(`${RESOURCE_ROOT}/`));

    const folderMap = new Map<string, Map<string, ShareIndexEntry>>();
    for (const p of paths) {
        const segments = p.split("/");
        if (segments.length < 3) continue; // 資源/ 下的孤立檔案不算資源
        const folder = segments[1];
        if (!folder || folder.startsWith(".") || HIDDEN_FOLDERS.has(folder)) continue;
        const base = segments[segments.length - 1];
        if (base.startsWith(".")) continue; // .owner 等隱藏檔案
        if (!folderMap.has(folder)) folderMap.set(folder, new Map());
        const entryMap = folderMap.get(folder)!;
        if (segments.length === 3) {
            // 孤立檔案式資源
            const key = `file:${p}`;
            entryMap.set(key, {
                folder,
                name: segments[2].replace(/\.[^.]+$/, ""),
                type: "file",
                path: p,
                files: [p],
                images: [],
                description: "",
                updatedAt: null,
            });
        } else {
            // 子資料夾式資源（取第三層為資源名，深層檔案歸併進來）
            const entryPath = `${segments[0]}/${segments[1]}/${segments[2]}`;
            const key = `dir:${entryPath}`;
            if (!entryMap.has(key)) {
                entryMap.set(key, {
                    folder,
                    name: segments[2],
                    type: "dir",
                    path: entryPath,
                    files: [],
                    images: [],
                    description: "",
                    updatedAt: null,
                });
            }
            const entry = entryMap.get(key)!;
            // 帶 .asset 標記的圖片是資源本體（PNG 角色卡等），要進可下載的 files
            if (isPreviewImagePath(base)) entry.images.push(p);
            else if (!DESC_NAME_RE.test(base)) entry.files.push(p);
        }
    }

    const folders: ShareIndexFolder[] = [];
    const entries: ShareIndexEntry[] = [];
    for (const [name, entryMap] of folderMap) {
        folders.push({ name, count: entryMap.size });
        entries.push(...entryMap.values());
    }
    return { schema: "ai_phone_share_index", schemaVersion: 0, folders, entries };
}

/** 強刷 CDN 快取（fire-and-forget；no-cors 下拿不到響應但清快取已生效）。 */
export function purgeShareIndexCache(source: ResourceHubSource): void {
    if (typeof fetch === "undefined") return;
    const url = `https://purge.jsdelivr.net/gh/${source.owner}/${source.repo}@${source.branch}/_index.json`;
    fetch(url, { mode: "no-cors" }).catch(() => { /* 盡力而為 */ });
}

export async function fetchShareIndex(source: ResourceHubSource): Promise<ShareIndex> {
    // 先解析最新 commit，命中後本次會話的所有檔案都按 commit 定位（免疫 CDN 快取滯後）
    const sha = await resolveLatestSha(source);
    _resolvedRef = sha ? { key: sourceKey(source), sha } : null;
    try {
        const text = await fetchResourceHubText(source, "_index.json");
        return stripHiddenFolders(normalizeIndex(JSON.parse(text)));
    } catch {
        // 索引缺失/壞掉時退化為現場掃樹（無時間排序與說明摘要）
        return stripHiddenFolders(await buildIndexFromTree(source));
    }
}

// ── 下載 ──

export async function downloadResourceHubFile(source: ResourceHubSource, path: string): Promise<void> {
    const buffer = await fetchResourceHubBinary(source, path);
    const filename = stripAssetImageMark(path.split("/").pop() || "resource");
    const { downloadFile } = await import("./download-utils");
    await downloadFile(new Blob([buffer]), filename);
}

// ── 匯入 ──

const CHAT_APP_CSS_KEY = "chat-app-custom-css";

function fileBaseName(path: string): string {
    const name = stripAssetImageMark(path.split("/").pop() || path);
    return name.replace(/\.[^.]+$/, "");
}

/** 目的地對檔案型別的基本校驗；返回錯誤文案或 null。 */
export function checkImportFileForDestination(destination: ImportDestination, path: string): string | null {
    const lower = path.toLowerCase();
    const isJson = lower.endsWith(".json");
    switch (destination) {
        case "preset":
        case "regex":
        case "worldbook":
        case "game":
        case "theater":
        case "status_bar":
            return isJson ? null : "該目的地需要 JSON 檔案";
        case "character":
            return isJson || lower.endsWith(".png") ? null : "角色卡需要 JSON 或 PNG 檔案";
        case "chat_session_css":
        case "chat_app_css":
        case "global_css":
            return lower.endsWith(".css") || lower.endsWith(".txt") ? null : "CSS 目的地需要 .css 或 .txt 檔案";
        case "custom_app":
            return lower.endsWith(".zip") || lower.endsWith(".html") || lower.endsWith(".htm") ? null : "應用需要 zip 安裝包或單 HTML 檔案";
        case "plugin":
            return lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".txt") ? null : "外掛需要 JS 原始碼檔案";
        case "preset_entry":
            return isJson ? null : "預設條目需要 JSON 檔案";
        case "theme":
            // 現在匯出的就是 .zip；.ai-theme 是舊版字尾，留作相容。
            // 真正的校驗在 installThemePackageFile 裡按包內 manifest.json 做，
            // 這裡只是個便宜的前置過濾。
            return lower.endsWith(".zip") || lower.endsWith(".ai-theme") ? null : "主題包需要 zip 檔案（舊版 .ai-theme 也可以）";
        case "mixology":
            return isJson || lower.endsWith(".png") ? null : "特調材料需要 JSON 或 PNG 檔案（獨家特調的匯出格式）";
    }
}

/**
 * 取一條預設條目（供集市的「預設條目」流程用）。
 * 單獨暴露是因為這條路要先讓使用者選預設和位置，不能一步到底。
 */
export async function fetchPresetEntry(source: ResourceHubSource, path: string): Promise<Prompt> {
    const { ensureSettingsStorageHydrated } = await import("./settings-storage");
    await ensureSettingsStorageHydrated();
    const { parseSinglePromptEntry } = await import("./preset-entry-import");
    const parsed = parseSinglePromptEntry(await fetchResourceHubText(source, path));
    if (parsed.ok) return parsed.prompt;
    if (parsed.reason === "multiple") {
        throw new Error(`這個檔案裡有 ${parsed.count} 條條目，不是單條。整份預設請改用「預設」目的地匯入。`);
    }
    throw new Error("解析失敗，請確認這是預設條目左滑「匯出」生成的 JSON");
}

/** 把取到的條目插入/覆蓋進指定預設，落盤並返回給使用者看的說明。 */
export async function applyPresetEntry(
    prompt: Prompt,
    presetId: string,
    mode: "insert" | "replace",
    anchorIdentifier: string | null,
): Promise<string> {
    const { ensureSettingsStorageHydrated } = await import("./settings-storage");
    await ensureSettingsStorageHydrated();
    const { insertPromptAfter, replacePromptEntry } = await import("./preset-entry-import");
    const presets = loadPresets();
    const target = presets.find(p => p.id === presetId);
    if (!target) throw new Error("目標預設不存在，可能已被刪除");
    const next = mode === "replace" && anchorIdentifier
        ? replacePromptEntry(target, anchorIdentifier, prompt)
        : insertPromptAfter(target, anchorIdentifier, prompt);
    savePresets(presets.map(p => p.id === presetId ? next : p));
    dispatch("settings-presets-updated");
    const label = prompt.name || prompt.identifier;
    return mode === "replace"
        ? `已覆蓋預設「${target.name}」裡的一條條目為「${label}」`
        : `條目「${label}」已插入預設「${target.name}」`;
}

function dispatch(eventName: string): void {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(eventName));
}

function dispatchWith(eventName: string, detail: unknown): void {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(eventName, { detail }));
}

/** PNG 位元組 → data URL（角色卡的畫像就是這張圖本身）。 */
function bytesToPngDataUrl(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return `data:image/png;base64,${btoa(binary)}`;
}

/**
 * 解析器拋的是內部哨兵串（UNSUPPORTED_IMPORT_FORMAT / CHAR_BLOCKED_FIELDS），
 * 各管理頁都會翻譯成人話，集市原本直接甩給使用者看，會顯示成
 * 「匯入失敗：UNSUPPORTED_IMPORT_FORMAT」。
 */
function translateParseError<T>(run: () => T): T {
    try {
        return run();
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message === "UNSUPPORTED_IMPORT_FORMAT") throw new Error("不支援該檔案的格式，請確認它是本應用匯出的");
        if (message === "CHAR_BLOCKED_FIELDS") throw new Error("不支援包含開場白或場景的角色卡");
        throw err;
    }
}

/**
 * 把資原始檔匯入到指定目的地。chat_session_css 必須傳 contactId（選中的角色會話）。
 * 返回給使用者看的結果說明。
 */
export async function importResourceHubFile(
    source: ResourceHubSource,
    path: string,
    destination: ImportDestination,
    options?: {
        contactId?: string;
        authorName?: string;
        /**
         * 特調材料裡夾著信任模式機括（不進沙盒、直接在頁面裡跑）時，落庫前先問使用者。
         * 收到名單，返回 true 才繼續；沒傳這個回撥就一律拒絕，別靜默放行。
         */
        confirmTrusted?: (names: string[]) => Promise<boolean>;
    },
): Promise<string> {
    // 下面全是"讀出來 → 加一條 → 整份寫回"。kv 的 kvSet 是無條件覆蓋、kvGet 在
    // 水合前一律返回 null，搶在載入完成前寫會把整份舊資料（角色庫/主題/草稿/外掛）
    // 抹掉。settings 與 chat 兩層自帶增量兜底，kv 沒有，所以這裡統一先等齊。
    const { hydrateKvDb } = await import("./kv-db");
    const { hydrateChatStorage } = await import("./chat-storage");
    const { ensureSettingsStorageHydrated } = await import("./settings-storage");
    await Promise.all([hydrateKvDb(), hydrateChatStorage(), ensureSettingsStorageHydrated()]);

    const lower = path.toLowerCase();
    const displayName = fileBaseName(path);
    switch (destination) {
        case "preset": {
            const presetText = await fetchResourceHubText(source, path);
            const preset = translateParseError(() => parsePresetFromJson(presetText, displayName));
            if (!preset) throw new Error("預設解析失敗，請確認檔案是預設管理頁匯出的 JSON");
            // 與各管理頁一致：新匯入的排在最前，別沉到長列表底部
            savePresets([preset, ...loadPresets()]);
            dispatch("settings-presets-updated");
            return `預設「${preset.name}」已匯入`;
        }
        case "status_bar": {
            const statusText = await fetchResourceHubText(source, path);
            let statusParsed: Record<string, unknown>;
            try { statusParsed = JSON.parse(statusText) as Record<string, unknown>; }
            catch { throw new Error("狀態列解析失敗，請確認檔案是聊天資訊頁匯出的 JSON"); }
            const statusContract = typeof statusParsed.contract === "string" ? statusParsed.contract : "";
            const statusRender = typeof statusParsed.renderHtml === "string" ? statusParsed.renderHtml : "";
            if (!statusContract.trim() || !statusRender.trim()) throw new Error("狀態列解析失敗，缺少輸出契約或渲染程式碼");
            const statusPreview = typeof statusParsed.previewRaw === "string" ? statusParsed.previewRaw : "";
            saveScheme(STATUS_REGION_SCHEME_TARGET, displayName, JSON.stringify({ contract: statusContract, renderHtml: statusRender, previewRaw: statusPreview }));
            return `狀態列方案「${displayName}」已存入方案庫，在聊天資訊 → 自定義狀態列中應用`;
        }
        case "regex": {
            const regexText = await fetchResourceHubText(source, path);
            const regex = translateParseError(() => parseRegexFromJson(regexText, displayName));
            if (!regex) throw new Error("正則解析失敗，請確認檔案是正則管理頁匯出的 JSON");
            saveRegexes([regex, ...loadRegexes()]);  // saveRegexes 自帶事件派發
            return `正則組「${regex.name}」已匯入`;
        }
        case "worldbook": {
            const bookText = await fetchResourceHubText(source, path);
            const book = translateParseError(() => parseWorldBookFromJson(bookText));
            if (!book) throw new Error("世界書解析失敗，請確認檔案是世界書管理頁匯出的 JSON");
            saveWorldBooks([book, ...loadWorldBooks()]);
            dispatch("settings-worldbooks-updated");
            return `世界書「${book.name}」已匯入`;
        }
        case "character": {
            let avatar = "";
            let data;
            let cardJson: string | null = null;
            if (lower.endsWith(".png")) {
                const buffer = await fetchResourceHubBinary(source, path);
                data = translateParseError(() => parseCharacterFromPng(buffer));
                cardJson = readCharacterJsonFromPng(buffer);
                // PNG 角色卡的畫就是這張圖本身，匯出時 avatar 被有意寫成 "none"，
                // 不把圖片補回去，導進來的角色就是個空白頭像。
                avatar = bytesToPngDataUrl(buffer);
            } else {
                const charText = await fetchResourceHubText(source, path);
                data = translateParseError(() => parseCharacterFromJson(charText));
                cardJson = charText;
            }
            if (!data) throw new Error("角色卡解析失敗");
            if (!avatar && typeof data.avatar === "string" && data.avatar.trim()) avatar = data.avatar;
            const character = createCharacter(avatar ? { ...data, avatar } : data);
            saveCharacters([character, ...loadCharacters()]);
            // 卡裡帶的世界書一併建立並綁回（同名同內容沿用、同名不同內容另存）
            const cardBooks = readCardWorldBooks(cardJson);
            const restored = cardBooks.length > 0 ? restoreCharacterWorldBooks(character.id, cardBooks, createWorldBook) : null;
            const bookCount = restored ? restored.created + restored.reused : 0;
            return bookCount > 0
                ? `角色「${character.name}」已加入角色庫，含 ${bookCount} 本世界書`
                : `角色「${character.name}」已加入角色庫`;
        }
        case "chat_session_css": {
            const contactId = options?.contactId;
            if (!contactId) throw new Error("請選擇要應用的角色");
            const css = await fetchResourceHubText(source, path);
            const session = createOrGetSession(contactId);
            const sessions = loadChatSessions().map(s => s.id === session.id ? { ...s, customCSS: css } : s);
            saveChatSessions(sessions);
            window.dispatchEvent(new CustomEvent("chat-session-css-updated", { detail: { sessionId: session.id, css } }));
            saveScheme("chat_session", displayName, css);
            return `聊天室 CSS 已應用，並存入方案庫「${displayName}」`;
        }
        case "chat_app_css": {
            const css = await fetchResourceHubText(source, path);
            kvSet(CHAT_APP_CSS_KEY, css);
            window.dispatchEvent(new CustomEvent("chat-app-css-updated"));
            saveScheme("chat_app", displayName, css);
            return `聊天主頁 CSS 已應用，並存入方案庫「${displayName}」`;
        }
        case "global_css": {
            const css = await fetchResourceHubText(source, path);
            writeThemeProfile({ ...readThemeProfile(), globalCustomCSS: css });
            window.dispatchEvent(new CustomEvent("theme-css-updated"));
            saveScheme("global", displayName, css);
            return `全域 CSS 已應用（外觀頁可調整），並存入方案庫「${displayName}」`;
        }
        case "custom_app": {
            const buffer = await fetchResourceHubBinary(source, path);
            const filename = path.split("/").pop() || "app.zip";
            const file = new File([buffer], filename);
            const { loadCustomAppPackage, loadSingleHtmlCustomApp, installCustomAppAsync, CUSTOM_APP_PLACE_DESKTOP_EVENT } = await import("./custom-app-storage");
            const { applyCustomAppRegistrationsAsync } = await import("./custom-app-registration");
            const app = lower.endsWith(".zip") ? await loadCustomAppPackage(file) : await loadSingleHtmlCustomApp(file);
            // 打來源標記：別人的作品，本機能玩，但不進本地測試、不能再發布到應用廣場
            const tagged = { ...app, resourceHubPath: path };
            // 重複匯入（作者更新了資源）：包每次都會拿到新的隨機執行時 id，直接裝必然
            // 撞名報錯，而報錯文案指向的「換包」入口對集市應用是關著的。這裡比照小坊
            // 的做法原地更新，保住 id 與安裝時間，應用資料不丟。
            const { loadInstalledCustomApps, saveInstalledCustomAppsAsync } = await import("./custom-app-storage");
            const apps = loadInstalledCustomApps();
            const existing = apps.find(a =>
                a.resourceHubPath === path
                || (a.resourceHubPath && a.name.trim().toLowerCase() === tagged.name.trim().toLowerCase()));
            let installed;
            if (existing) {
                installed = { ...tagged, id: existing.id, installedAt: existing.installedAt };
                await saveInstalledCustomAppsAsync([installed, ...apps.filter(a => a.id !== existing.id)]);
            } else {
                installed = await installCustomAppAsync(tagged);
            }
            // 註冊（預設/正則等附帶宣告）失敗不阻塞安裝：應用已經裝上了，
            // 丟擲去會顯示成「匯入失敗」，還會順帶跳過下面的擺圖示。
            let registerWarning = "";
            try {
                await applyCustomAppRegistrationsAsync(installed);
            } catch (err) {
                registerWarning = `（附帶內容註冊失敗：${err instanceof Error ? err.message : String(err)}）`;
            }
            // 請桌面擺圖示：應用廣場走 onInstallToDesktop 回撥，我們夠不著它，
            // 改派同一套事件（小坊裝應用也是這麼做的）。漏了這步圖示不會出現在桌面。
            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent(CUSTOM_APP_PLACE_DESKTOP_EVENT, { detail: { appId: installed.id } }));
            }
            return existing
                ? `應用「${installed.name}」已更新（原有資料保留）${registerWarning}`
                : `應用「${installed.name}」已安裝，桌面可找到圖示（集市來的作品僅供本機使用，不能再發布）${registerWarning}`;
        }
        case "game": {
            const payload = JSON.parse(await fetchResourceHubText(source, path)) as { type?: string; title?: string; draft?: unknown };
            if (payload?.type !== "ai-phone-game-draft" || !payload.draft || typeof payload.draft !== "object") {
                throw new Error("不是有效的遊戲草稿檔案（需要遊戲草稿箱「匯出檔案」生成）");
            }
            // 別人的作品直接進「我的櫃子」當成品玩，不進草稿箱——草稿是可編輯
            // 可釋出的，落草稿等於開了二次編輯與轉發布的口子。
            // 欄位逐個安全取值：檔案是外來的，任何欄位都可能不是字串
            const gameDraft = payload.draft as Record<string, unknown>;
            const gstr = (key: string): string => (typeof gameDraft[key] === "string" ? (gameDraft[key] as string).trim() : "");
            const { parseGameRoleSlots, upsertLocalTestGame } = await import("./game-storage");
            const { GAME_EMPTY_PICKER_HTML } = await import("./game-creator-guide");
            const title = (typeof payload.title === "string" && payload.title.trim()) || gstr("title") || displayName;
            const roleSlots = parseGameRoleSlots(gstr("roleSlotsText"));
            const now = new Date().toISOString();
            // 穩定 key 來自集市路徑：作者更新資源後重復匯入，原地更新同一件
            const hubSlug = `hub_${path.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(-80)}`;
            const gameResult = upsertLocalTestGame(hubSlug, {
                id: hubSlug,
                title,
                codeName: gstr("codeName"),
                subtitle: gstr("subtitle"),
                synopsis: gstr("synopsis"),
                playNote: gstr("playNote"),
                coverImage: gstr("coverImage"),
                tags: gstr("tagsText").split(/[\s,，、]+/).filter(Boolean).slice(0, 8),
                authorId: "resource_hub",
                authorName: gstr("authorName") || options?.authorName?.trim() || "集市投稿人",
                authorAvatar: "",
                source: "local",
                version: 1,
                roleSlots,
                pickerHtml: roleSlots.length > 0 ? gstr("pickerHtml") : GAME_EMPTY_PICKER_HTML,
                gameHtml: gstr("gameHtml"),
                allowExternalControl: gameDraft.allowExternalControl === true,
                purchaseCount: 0,
                rating: 0,
                likeCount: 0,
                favoriteCount: 0,
                commentCount: 0,
                createdAt: now,
                updatedAt: now,
            });
            if (!gameResult.ok) throw new Error(gameResult.error || "遊戲包無效");
            return `遊戲「${title}」已進我的櫃子，直接可玩（集市來的作品不能編輯，也不能發布到大廳）`;
        }
        case "theater": {
            const payload = JSON.parse(await fetchResourceHubText(source, path)) as { type?: string; title?: string; draft?: unknown };
            if (payload?.type !== "ai-phone-theater-draft" || !payload.draft || typeof payload.draft !== "object") {
                throw new Error("不是有效的劇場草稿檔案（需要劇場草稿箱「匯出檔案」生成）");
            }
            // 別人的作品直接進「本地暗櫃」當成品演，不進草稿箱——理由同遊戲：
            // 草稿可編輯可上架，落草稿等於開了二次編輯與轉發布的口子。
            const theaterDraft = payload.draft as Record<string, unknown>;
            const str = (key: string): string => (typeof theaterDraft[key] === "string" ? (theaterDraft[key] as string).trim() : "");
            const theaterTitle = (typeof payload.title === "string" && payload.title.trim()) || str("title") || displayName;
            const aiInstruction = str("aiInstruction");
            const openingHtml = str("openingHtml");
            if (!aiInstruction || !openingHtml) throw new Error("劇場草稿缺少演出指令或開場畫面");
            let renderRules: unknown[] = [];
            try {
                const parsedRules = JSON.parse(str("renderRulesText") || "[]");
                if (Array.isArray(parsedRules)) renderRules = parsedRules;
            } catch { renderRules = []; }
            const { upsertLocalTestTheater } = await import("./black-market-storage");
            const theaterNow = new Date().toISOString();
            const theaterSlug = `hub_${path.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(-80)}`;
            const theaterResult = upsertLocalTestTheater(theaterSlug, {
                id: theaterSlug,
                title: theaterTitle,
                codeName: str("codeName"),
                subtitle: str("subtitle"),
                synopsis: str("synopsis"),
                storyText: str("storyText"),
                tags: str("tagsText").split(/[\s,，、]+/).filter(Boolean).slice(0, 8),
                rarity: "common",
                glyph: "◆",
                price: 0,
                authorId: "resource_hub",
                authorName: str("authorName") || options?.authorName?.trim() || "集市投稿人",
                source: "local",
                version: 1,
                durationTurns: 8,
                allowExternalControl: theaterDraft.allowExternalControl === true,
                openingHtml,
                aiInstruction,
                outputContract: str("outputContract"),
                renderRules: renderRules as never,
                renderCss: str("renderCss"),
                memorySummaryPrompt: str("memorySummaryPrompt"),
                purchaseCount: 0,
                rating: 0,
                createdAt: theaterNow,
                updatedAt: theaterNow,
            });
            if (!theaterResult.ok) throw new Error(theaterResult.error || "夜間檔案無效");
            return `劇場「${theaterTitle}」已進本地暗櫃，可直接開演（集市來的作品不能編輯，也不能上架）`;
        }
        case "theme": {
            const buffer = await fetchResourceHubBinary(source, path);
            const filename = path.split("/").pop() || "theme.zip";
            const { installThemePackageFile, THEME_PACKAGE_INSTALLED_EVENT } = await import("./theme-package");
            // installThemePackageFile 自己就把資源/主題檔案/元件/佈局都落盤了，
            // 但桌面上那些 React 狀態還是舊的，得派事件讓 shell 重新落地一次。
            const result = await installThemePackageFile(new File([buffer], filename));
            dispatchWith(THEME_PACKAGE_INSTALLED_EVENT, result);
            return `主題包已應用：${result.summary.assetCount} 個資源，${result.summary.widgetCount} 個桌面元件`;
        }
        case "preset_entry":
            // 這條目的地要先選預設和位置，走 fetchPresetEntry + applyPresetEntry 兩步，
            // 不經過這裡。留個明確的兜底，免得以後有人直接調進來靜默什麼都不做。
            throw new Error("預設條目需要先選擇目標預設與位置");
        case "mixology": {
            const { importMixRecipePack, mixTrustedMechanismNames, parseMixMaterialsFromJson, parseMixMaterialsFromPng, parseMixRecipeFile } = await import("./mixology/transfer");
            const { loadMixCabinet, loadMixRecipes, saveMixMaterial, MIX_CABINET_UPDATED_EVENT } = await import("./mixology/storage");
            const { MIX_KIND_LABELS } = await import("./mixology/types");
            // 信任模式機括與聊天外掛同許可權：集市來的必然是陌生人寫的程式碼，落庫前必須問過
            const gateTrusted = async (list: MixMaterial[]): Promise<void> => {
                const names = mixTrustedMechanismNames(list);
                if (!names.length) return;
                const ok = options?.confirmTrusted ? await options.confirmTrusted(names) : false;
                if (!ok) throw new Error("已取消：這份資源裡有信任模式的機括，未入櫃");
            };
            let materials;
            if (lower.endsWith(".png")) {
                materials = parseMixMaterialsFromPng(await fetchResourceHubBinary(source, path));
            } else {
                const text = await fetchResourceHubText(source, path);
                // 配方檔案（整杯打包）：配方與材料一起落庫，規矩同下
                const pack = parseMixRecipeFile(text);
                if (pack) {
                    await gateTrusted(pack.materials);
                    const message = importMixRecipePack(pack, options?.authorName);
                    // 缺角色卡時什麼都沒寫：不能當成匯入成功
                    if (!loadMixRecipes().some(r => r.id === pack.recipe.id)) throw new Error(message);
                    return message;
                }
                materials = parseMixMaterialsFromJson(text);
            }
            if (!materials.length) throw new Error("沒有解析到特調材料，請確認檔案是獨家特調匯出的 JSON 或 PNG");
            await gateTrusted(materials);
            // 種類與件數檔案自帶，全部自動入櫃，使用者不用選。集市來源打 imported 標記，
            // 與酒材大廳入櫃同一套規矩：不能釋出、不能編輯，角色卡正文封存，小卷工具拒改。
            // 同名同類的舊匯入件就地更新（作者更新資源再導，不堆一櫃副本）；
            // 自己的原件 id 不同，永遠不會被動到。
            let updated = 0;
            for (const material of materials) {
                const prior = loadMixCabinet().find(
                    (m) => m.imported && m.kind === material.kind && m.name.trim() === material.name.trim(),
                );
                if (prior) updated += 1;
                saveMixMaterial({
                    ...material,
                    id: prior?.id ?? material.id,
                    imported: true,
                    author: options?.authorName?.trim() || material.author,
                    createdAt: prior?.createdAt ?? material.createdAt,
                });
            }
            dispatch(MIX_CABINET_UPDATED_EVENT);
            const listed = materials.slice(0, 4).map((m) => `${MIX_KIND_LABELS[m.kind]}「${m.name}」`).join("、");
            const more = materials.length > 4 ? ` 等 ${materials.length} 件` : "";
            const updatedNote = updated ? `，其中 ${updated} 件是櫃中匯入件的更新` : "";
            return `${listed}${more}已入櫃${updatedNote}（集市來的作品不能發布，角色卡不可編輯）`;
        }
        case "plugin": {
            const code = await fetchResourceHubText(source, path);
            const { installChatPluginFromCode } = await import("./chat-plugin-loader");
            // 裝外掛即執行程式碼（模組頂層在校驗階段就會跑），與外掛管理頁同樣的告知不能省
            const result = await installChatPluginFromCode(code);
            if (!result.ok) throw new Error(result.error || "外掛安裝失敗");
            // persistChatPlugin 對新外掛直接 enabled: true，裝完就已經在跑了
            return result.upgraded
                ? `外掛「${result.name}」已升級（${result.fromVersion} → ${result.toVersion}）`
                : `外掛「${result.name}」已安裝並啟用，可在聊天設定的外掛管理裡關閉`;
        }
    }
}
