// lib/resource-hub-upload.ts
// 資源集市上傳：
//  A) GitHub Token 直傳 —— 有倉庫寫許可權的 token 直接提交 main（立即上架）；
//     普通使用者 token 自動 fork + 開 PR（待管理員稽核）。瀏覽器直連 api.github.com（支援 CORS）。
//  B) 免賬號代傳 —— POST 到獨立部署的上傳服務（share 倉庫裡的 Netlify Function），
//     由機器人 token 代開 PR。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { ensureIdentityKey } from "./resource-hub-identity";
import { RESOURCE_ROOT } from "./resource-hub-client";
import { markAssetImageName, type ResourceHubSource } from "./resource-hub-types";

const UPLOAD_CFG_KEY = "ai_phone_resource_hub_upload_cfg_v1";
const MY_UPLOADS_KEY = "ai_phone_resource_hub_my_uploads_v1";
registerKvMigration(UPLOAD_CFG_KEY);
registerKvMigration(MY_UPLOADS_KEY);

export const DEFAULT_UPLOAD_ENDPOINT = "https://floatshare.netlify.app/.netlify/functions/upload";

export type ResourceHubUploadConfig = {
    /** 方案 A：使用者自己的 GitHub token（可選） */
    githubToken: string;
    /** 方案 B：上傳服務地址 */
    endpoint: string;
};

export function loadUploadConfig(): ResourceHubUploadConfig {
    try {
        const raw = kvGet(UPLOAD_CFG_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<ResourceHubUploadConfig>;
            return {
                githubToken: typeof parsed.githubToken === "string" ? parsed.githubToken : "",
                endpoint: typeof parsed.endpoint === "string" && parsed.endpoint.trim() ? parsed.endpoint : DEFAULT_UPLOAD_ENDPOINT,
            };
        }
    } catch { /* fall through */ }
    return { githubToken: "", endpoint: DEFAULT_UPLOAD_ENDPOINT };
}

export function saveUploadConfig(config: ResourceHubUploadConfig): void {
    kvSet(UPLOAD_CFG_KEY, JSON.stringify({
        githubToken: config.githubToken.trim(),
        endpoint: config.endpoint.trim() || DEFAULT_UPLOAD_ENDPOINT,
    }));
}

export type UploadPayloadFile = { name: string; contentBase64: string };

export type UploadPayload = {
    folder: string;
    name: string;
    author: string;
    description: string;
    /** 資源本體 + 圖片，函式側不區分（圖片靠副檔名被索引識別） */
    files: UploadPayloadFile[];
    /** 作者頭像（64×64 PNG 的純 base64），可選 */
    avatarBase64?: string;
};

/** 作者編輯已上架資源的載荷（路徑不變，只改內容） */
export type EditPayload = {
    /** 標題（可帶貼紙/排版標記） */
    title: string;
    author: string;
    description: string;
    avatarBase64?: string;
    /** 新增或覆蓋的檔案（同名即覆蓋） */
    addFiles: UploadPayloadFile[];
    /** 要刪掉的檔案（傳倉庫路徑或檔名都行） */
    removeFiles: string[];
};

export type UploadResult = {
    /** merged=true 表示已直接進 main（立即上架）；否則為待稽核 PR */
    merged: boolean;
    prUrl?: string;
};

// ── 我的上傳記錄（含自助刪除憑證，只存在本機）──

export type MyUploadRecord = {
    /** 倉庫內路徑：資源/<分類>/<資源名> */
    path: string;
    name: string;
    /** 自助刪除憑證（雜湊已隨投稿寫進倉庫 .owner，憑證本體只在本機） */
    ownerKey: string;
    uploadedAt: string;
};

export function loadMyUploads(): MyUploadRecord[] {
    try {
        const raw = kvGet(MY_UPLOADS_KEY);
        const parsed = raw ? JSON.parse(raw) as MyUploadRecord[] : [];
        return Array.isArray(parsed) ? parsed.filter(r => r && typeof r.path === "string" && typeof r.ownerKey === "string") : [];
    } catch { return []; }
}

function saveMyUploads(records: MyUploadRecord[]): void {
    kvSet(MY_UPLOADS_KEY, JSON.stringify(records.slice(0, 200)));
}

function recordMyUpload(record: MyUploadRecord): void {
    saveMyUploads([record, ...loadMyUploads().filter(r => r.path !== record.path)]);
}

export function removeMyUploadRecord(path: string): void {
    saveMyUploads(loadMyUploads().filter(r => r.path !== path));
}

// ── 找回作品：丟了攤主鑰匙的作者提交證明材料，管理員人工稽核 ──

export type OwnershipClaimInput = {
    endpoint: string;
    /** 倉庫內路徑：資源/<分類>/<資源名> */
    path: string;
    name: string;
    /** 申請人當前攤主鑰匙的指紋（稽核通過後 .owner 會綁到它） */
    ownerHash: string;
    nickname: string;
    note: string;
    files: UploadPayloadFile[];
};

/** 提交找回申請：中轉函式把證明材料開成申請 PR，等管理員在管理中心裁決 */
export async function submitOwnershipClaim(input: OwnershipClaimInput): Promise<{ prNumber: number; prUrl: string }> {
    const res = await fetch(input.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            action: "claim",
            path: input.path,
            name: input.name,
            ownerHash: input.ownerHash,
            nickname: input.nickname,
            note: input.note,
            files: input.files,
        }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; prNumber?: number; prUrl?: string };
    if (!res.ok || !data.ok) throw new Error(data.error || `提交失敗（${res.status}）`);
    return { prNumber: data.prNumber || 0, prUrl: data.prUrl || "" };
}

// 釋出用的鑰匙 = 本機「攤主鑰匙」。以前是一個資源一把隨機鑰匙，換裝置就全丟；
// 現在全部資源共用一把，匯出這一行短碼就能在新裝置上認領回所有釋出。
function generateOwnerKey(): Promise<string> {
    return ensureIdentityKey();
}

/** 匯入鑰匙時把早期的單資源憑證並進本機記錄（同路徑以已有的為準） */
export function mergeMyUploads(records: MyUploadRecord[]): void {
    const existing = loadMyUploads();
    const known = new Set(existing.map(r => r.path));
    saveMyUploads([...existing, ...records.filter(r => !known.has(r.path))]);
}

async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 選中的檔案 → 上傳條目。
 * asset=true 表示投稿人是從「選擇資原始檔」進來的：如果它是圖片，加上 .asset 標記，
 * 索引才知道這張圖是資源本體（PNG 角色卡、表情包），而不是配圖。
 */
export async function fileToUploadEntry(file: File, options?: { asset?: boolean }): Promise<UploadPayloadFile> {
    const buffer = await file.arrayBuffer();
    let binary = "";
    const bytes = new Uint8Array(buffer);
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    const name = options?.asset ? markAssetImageName(file.name) : file.name;
    return { name, contentBase64: btoa(binary) };
}

// ── 方案 B：上傳服務 ──

export async function uploadViaService(endpoint: string, payload: UploadPayload): Promise<UploadResult> {
    const ownerKey = await generateOwnerKey();
    const ownerKeyHash = await sha256Hex(ownerKey);
    const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, ownerKeyHash }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; prUrl?: string; path?: string };
    if (!res.ok || data.ok === false) {
        throw new Error(data.error || `上傳服務返回 HTTP ${res.status}`);
    }
    recordMyUpload({
        // 服務端會把標題安全化成資料夾名，以它返回的真實路徑為準，
        // 否則本機憑證記錄會對不上，日後刪不掉也改不了
        path: data.path || `${RESOURCE_ROOT}/${payload.folder}/${payload.name}`,
        name: payload.name,
        ownerKey,
        uploadedAt: new Date().toISOString(),
    });
    return { merged: false, prUrl: data.prUrl };
}

/** 作者自助編輯（免賬號路徑）：憑本機憑證請求上傳服務改內容。 */
export async function editViaService(endpoint: string, record: MyUploadRecord, payload: EditPayload): Promise<void> {
    const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "edit", path: record.path, ownerKey: record.ownerKey, ...payload }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) {
        throw new Error(data.error || `編輯服務返回 HTTP ${res.status}`);
    }
    // 標題可能改了，本機記錄跟著更新
    saveMyUploads(loadMyUploads().map(r => (r.path === record.path ? { ...r, name: payload.title || r.name } : r)));
}

/** 投稿者自助下架：把本機儲存的刪除憑證發給上傳服務比對後刪除。 */
export async function ownerDeleteViaService(endpoint: string, record: MyUploadRecord): Promise<void> {
    const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", path: record.path, ownerKey: record.ownerKey }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
    if (!res.ok || data.ok === false) {
        throw new Error(data.error || `刪除服務返回 HTTP ${res.status}`);
    }
    removeMyUploadRecord(record.path);
}

// ── 方案 A：GitHub Token 直傳 ──

const GH_API = "https://api.github.com";

async function gh<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${GH_API}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const message = (data as { message?: string })?.message || `GitHub API ${res.status}`;
        throw new Error(message);
    }
    return data as T;
}

/** 倉庫裡某個路徑是否存在（目錄或檔案都算）。查不到、查出錯都當不存在。 */
async function pathExists(token: string, repoPath: string, path: string, ref: string): Promise<boolean> {
    try {
        await gh(token, "GET", `/repos/${repoPath}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`);
        return true;
    } catch { return false; }
}

/**
 * 一次提交寫多個檔案（Git Data API：blobs → tree → commit → 更新 ref）。
 *
 * 原先是每個檔案單獨打一次 contents API，一個資源九個檔案就是九次提交，兩個後果：
 *  1. 撞 GitHub 的樂觀鎖——share 倉庫的 build-index Action 監聽 main，你寫完第一個
 *     檔案它就重建 _index.json 推一格，第二個檔案帶著舊頭過去就是
 *     「main is at X but expected Y」；
 *  2. 沒有原子性——第 N 次失敗時前 N-1 個檔案已經落庫，倉庫裡留下一份沒有 .owner
 *     的空殼資源，作者既看不到（本機沒記上憑證）也刪不掉（憑證比對不上）。
 * 合成一次提交後兩個問題一起消失，Action 也只會被觸發一次。
 */
async function commitFiles(
    token: string,
    repoPath: string,
    branch: string,
    message: string,
    writes: { path: string; contentBase64: string }[],
    deletes: string[] = [],
): Promise<void> {
    if (writes.length === 0 && deletes.length === 0) return;

    // blob 不動分支，先一次性傳完；下面重試時這些 sha 可以直接複用。
    const entries: Record<string, unknown>[] = [];
    for (const item of writes) {
        const blob = await gh<{ sha: string }>(token, "POST", `/repos/${repoPath}/git/blobs`, {
            content: item.contentBase64,
            encoding: "base64",
        });
        entries.push({ path: item.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    // 樹裡 sha 置空表示刪除。呼叫方只塞確實存在的路徑，否則 GitHub 會整棵樹報錯。
    for (const path of deletes) {
        entries.push({ path, mode: "100644", type: "blob", sha: null });
    }

    // 分支頭仍可能在這期間被推進（build-index 機器人、另一臺裝置同時投稿、
    // 管理員正好合了 PR）。更新 ref 會以非快進被拒；重讀分支頭拿新父提交重來即可。
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            const ref = await gh<{ object: { sha: string } }>(token, "GET", `/repos/${repoPath}/git/ref/heads/${branch}`);
            const headSha = ref.object.sha;
            const head = await gh<{ tree: { sha: string } }>(token, "GET", `/repos/${repoPath}/git/commits/${headSha}`);
            const tree = await gh<{ sha: string }>(token, "POST", `/repos/${repoPath}/git/trees`, {
                base_tree: head.tree.sha,
                tree: entries,
            });
            const commit = await gh<{ sha: string }>(token, "POST", `/repos/${repoPath}/git/commits`, {
                message,
                tree: tree.sha,
                parents: [headSha],
            });
            await gh(token, "PATCH", `/repos/${repoPath}/git/refs/heads/${branch}`, { sha: commit.sha });
            return;
        } catch (error) {
            lastError = error;
            if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
        }
    }
    throw lastError instanceof Error ? lastError : new Error("提交失敗，請稍後重試");
}

/** 標題 → 安全的資料夾名（與上傳服務的規則保持一致） */
export function safeSegment(value: string): string {
    return value.trim()
        .replace(/[\\/:*?"<>|#%\x00-\x1f]/g, "")
        .replace(/^\.+|\.+$/g, "")
        .slice(0, 60);
}

export async function uploadViaToken(token: string, source: ResourceHubSource, payload: UploadPayload): Promise<UploadResult> {
    const { owner, repo, branch } = source;
    const dirName = safeSegment(payload.name);
    const dir = `${RESOURCE_ROOT}/${payload.folder}/${dirName}`;

    // 同分類同名 = 同一個資料夾，寫進去就是覆蓋別人的資源。投稿一律不許覆蓋，
    // 在傳任何東西之前就攔下來（判定看上游倉庫，fork 裡的副本不算數）。
    // 作者要更新自己的資源走「編輯」入口，那條路憑 .owner 認人。
    if (await pathExists(token, `${owner}/${repo}`, dir, branch)) {
        throw new Error(`「${payload.folder}」裡已經有叫「${dirName}」的資源了，換個名字再發`);
    }

    const ownerKey = await generateOwnerKey();
    const toWrite: UploadPayloadFile[] = [...payload.files];
    if (payload.description.trim()) {
        toWrite.push({
            name: "說明.txt",
            contentBase64: btoa(unescape(encodeURIComponent(payload.description.trim()))),
        });
    }
    // 刪除憑證雜湊寫進資原始檔夾，憑證本體只留在本機
    toWrite.push({ name: ".owner", contentBase64: btoa(await sha256Hex(ownerKey)) });
    // 投稿人寫進 .author，索引帶上後詳情頁展示
    if (payload.author.trim()) {
        toWrite.push({ name: ".author", contentBase64: btoa(unescape(encodeURIComponent(payload.author.trim()))) });
    }
    // 原始標題（可能帶貼紙標記，與安全化後的資料夾名不同）
    if (payload.name.trim() && payload.name.trim() !== dirName) {
        toWrite.push({ name: ".title", contentBase64: btoa(unescape(encodeURIComponent(payload.name.trim()))) });
    }
    if (payload.avatarBase64) {
        toWrite.push({ name: ".avatar.png", contentBase64: payload.avatarBase64 });
    }
    const writes = toWrite.map(file => ({ path: `${dir}/${file.name}`, contentBase64: file.contentBase64 }));

    // 有寫許可權（倉庫主/協作者）→ 直接提交預設分支，立即上架
    const repoInfo = await gh<{ permissions?: { push?: boolean } }>(token, "GET", `/repos/${owner}/${repo}`);
    if (repoInfo.permissions?.push) {
        await commitFiles(token, `${owner}/${repo}`, branch, `上架：${dir}`, writes);
        recordMyUpload({ path: dir, name: payload.name, ownerKey, uploadedAt: new Date().toISOString() });
        return { merged: true };
    }

    // 普通使用者 → fork + 分支提交 + 跨倉庫 PR
    const me = await gh<{ login: string }>(token, "GET", "/user");
    const fork = await gh<{ full_name: string; default_branch: string }>(token, "POST", `/repos/${owner}/${repo}/forks`, {});
    const [forkOwner, forkRepo] = fork.full_name.split("/");

    // fork 是非同步建立的，輪詢等它就緒
    let forkReady = false;
    for (let i = 0; i < 10; i++) {
        try {
            await gh(token, "GET", `/repos/${forkOwner}/${forkRepo}/git/ref/heads/${fork.default_branch || branch}`);
            forkReady = true;
            break;
        } catch {
            await new Promise(resolve => setTimeout(resolve, 1500));
        }
    }
    if (!forkReady) throw new Error("fork 建立超時，請稍後重試");

    const baseRef = await gh<{ object: { sha: string } }>(token, "GET", `/repos/${forkOwner}/${forkRepo}/git/ref/heads/${fork.default_branch || branch}`);
    const submitBranch = `submit-${Date.now().toString(36)}`;
    await gh(token, "POST", `/repos/${forkOwner}/${forkRepo}/git/refs`, {
        ref: `refs/heads/${submitBranch}`,
        sha: baseRef.object.sha,
    });
    await commitFiles(token, `${forkOwner}/${forkRepo}`, submitBranch, `投稿：${dir}`, writes);
    const pr = await gh<{ html_url: string }>(token, "POST", `/repos/${owner}/${repo}/pulls`, {
        title: `投稿：${dir}`,
        head: `${me.login}:${submitBranch}`,
        base: branch,
        body: `來自資源集市 App 的投稿。\n\n- 分類：${payload.folder}\n- 名稱：${payload.name}\n- 投稿人：${payload.author || me.login}${payload.description.trim() ? `\n\n${payload.description.trim()}` : ""}`,
    });
    recordMyUpload({ path: dir, name: payload.name, ownerKey, uploadedAt: new Date().toISOString() });
    return { merged: false, prUrl: pr.html_url };
}

/** 作者編輯（Token 直傳路徑）：直接改倉庫裡的檔案。 */
export async function editViaToken(token: string, source: ResourceHubSource, record: MyUploadRecord, payload: EditPayload): Promise<void> {
    const { owner, repo, branch } = source;
    const repoPath = `${owner}/${repo}`;
    const dirName = record.path.split("/")[2] || "";

    // 編輯是覆蓋自己的資源，路徑不變，所以不做查重；但刪除項要先確認存在，
    // 否則樹裡那條 sha:null 會讓整次提交被 GitHub 拒掉。
    const writes: { path: string; contentBase64: string }[] = [];
    const deletes: string[] = [];
    const queueWrite = (name: string, contentBase64: string) => {
        writes.push({ path: `${record.path}/${name}`, contentBase64 });
    };
    const queueDelete = async (name: string) => {
        if (await pathExists(token, repoPath, `${record.path}/${name}`, branch)) {
            deletes.push(`${record.path}/${name}`);
        }
    };

    for (const raw of payload.removeFiles) {
        const name = raw.split("/").pop() || "";
        if (name && !name.startsWith(".")) await queueDelete(name);
    }
    for (const file of payload.addFiles) queueWrite(file.name, file.contentBase64);

    const title = payload.title.trim();
    const fields: Array<{ name: string; value: string }> = [
        { name: ".title", value: title && title !== dirName ? title : "" },
        { name: "說明.txt", value: payload.description.trim() },
        { name: ".author", value: payload.author.trim() },
    ];
    for (const field of fields) {
        if (field.value) queueWrite(field.name, btoa(unescape(encodeURIComponent(field.value))));
        else await queueDelete(field.name);
    }
    if (payload.avatarBase64) queueWrite(".avatar.png", payload.avatarBase64);

    // 同名檔案既刪又寫時（刪掉舊圖又傳了同名新圖）只保留寫入：一棵樹裡同路徑
    // 出現兩次的行為沒有保證，與其賭不如在這裡定死。
    const writePaths = new Set(writes.map(item => item.path));
    await commitFiles(token, repoPath, branch, `編輯：${record.path}`, writes, deletes.filter(path => !writePaths.has(path)));

    saveMyUploads(loadMyUploads().map(r => (r.path === record.path ? { ...r, name: title || r.name } : r)));
}

/** 統一入口：配了 token 走直傳，否則走上傳服務。 */
export async function uploadResource(source: ResourceHubSource, payload: UploadPayload): Promise<UploadResult> {
    const config = loadUploadConfig();
    if (config.githubToken.trim()) {
        return uploadViaToken(config.githubToken.trim(), source, payload);
    }
    return uploadViaService(config.endpoint, payload);
}

/** 統一編輯入口：同上，token 優先。 */
export async function editResource(source: ResourceHubSource, record: MyUploadRecord, payload: EditPayload): Promise<void> {
    const config = loadUploadConfig();
    const token = config.githubToken.trim();
    // 與上傳一致：只有對倉庫有寫許可權（倉庫主/協作者）才直連 GitHub 提交；
    // 普通使用者填了自己的 Token 也沒有寫許可權，直連會被 403，退回上傳服務憑鑰匙改。
    // 許可權查不到（網路/Token 失效）也按沒有寫許可權處理，別讓編輯卡死在 Token 上。
    if (token && await hasPushPermission(token, source)) {
        return editViaToken(token, source, record, payload);
    }
    return editViaService(config.endpoint, record, payload);
}

async function hasPushPermission(token: string, source: ResourceHubSource): Promise<boolean> {
    try {
        const info = await gh<{ permissions?: { push?: boolean } }>(token, "GET", `/repos/${source.owner}/${source.repo}`);
        return info.permissions?.push === true;
    } catch {
        return false;
    }
}
