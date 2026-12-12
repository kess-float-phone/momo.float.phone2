// 共同建設：自部署使用者把自己 fork 裡的改動貢獻回官方倉庫。
// 讀側全部走 GitHub 公共介面（compare API 直接給出"相對合並基準的差異"，
// 換檔案清單和逐行 patch 都不用自己算）；寫側走資源集市的上傳中轉函式
// （action=contribute），由它持機器人 token 在官方倉庫開 community PR。
// 本模組零金鑰：任何自部署站點開箱即用。

export const UPSTREAM_REPO = "xiaolongbao0709/ai-virtual-phone";

// 與中轉函式的白名單保持一致（netlify/functions/upload.mjs CONTRIB_PATH_RE）
export const CONTRIB_PATH_RE = /^(components|lib|styles|docs|hooks)\/[A-Za-z0-9_\-./一-鿿]+\.(ts|tsx|css|md|js|mjs)$/;

const FORK_STORE_KEY = "ai_phone_contrib_fork_v1";

export function loadContribFork(): string {
    try {
        return localStorage.getItem(FORK_STORE_KEY) || "";
    } catch {
        return "";
    }
}

export function saveContribFork(repo: string): void {
    try {
        localStorage.setItem(FORK_STORE_KEY, repo);
    } catch { /* 忽略 */ }
}

/** 把使用者隨手粘的 fork 地址清洗成 owner/repo（支援完整 URL / owner/repo / 帶 .git） */
export function normalizeForkRepo(input: string): string | null {
    const trimmed = String(input || "").trim()
        .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
        .replace(/\.git$/i, "")
        .replace(/\/+$/, "");
    return /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(trimmed) ? trimmed : null;
}

export type ContribChangedFile = {
    path: string;
    status: string;           // modified | added | removed …
    inAllowlist: boolean;
    additions: number;
    deletions: number;
    patch?: string;           // GitHub 給的 unified diff（大檔案可能預設）
};

export type ContribCompareResult = {
    forkRepo: string;
    forkBranch: string;
    aheadBy: number;
    behindBy: number;
    files: ContribChangedFile[];
};

async function ghPublic(path: string, token?: string): Promise<Record<string, unknown>> {
    const res = await fetch(`https://api.github.com${path}`, {
        headers: {
            Accept: "application/vnd.github+json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });
    if (!res.ok) {
        if (res.status === 403) throw new Error("GitHub 介面觸發臨時頻率限制，請一小時後再試");
        if (res.status === 404) throw new Error("倉庫或分支不存在（fork 地址對嗎？私有 fork 需先在工坊「連線倉庫」裡連線它）");
        throw new Error(`GitHub 介面錯誤 ${res.status}`);
    }
    return await res.json() as Record<string, unknown>;
}

/** fork 與官方 main 的差異（GitHub compare API，按合併基準算，天然處理 fork 落後的情況）。
 *  branch 預設用 fork 的預設分支；私有 fork 傳 token（能讀該 fork 即可）。 */
export async function compareForkWithUpstream(forkRepo: string, branch?: string, token?: string): Promise<ContribCompareResult> {
    const forkInfo = await ghPublic(`/repos/${forkRepo}`, token);
    const forkBranch = String(branch || "").trim() || String(forkInfo.default_branch || "main");
    const forkOwner = forkRepo.split("/")[0];
    const compare = await ghPublic(
        `/repos/${UPSTREAM_REPO}/compare/main...${encodeURIComponent(forkOwner)}:${encodeURIComponent(forkBranch)}`,
        token,
    );
    const rawFiles = Array.isArray(compare.files) ? compare.files as Array<Record<string, unknown>> : [];
    return {
        forkRepo,
        forkBranch,
        aheadBy: Number(compare.ahead_by) || 0,
        behindBy: Number(compare.behind_by) || 0,
        files: rawFiles.map(file => {
            const path = String(file.filename || "");
            return {
                path,
                status: String(file.status || "modified"),
                inAllowlist: CONTRIB_PATH_RE.test(path),
                additions: Number(file.additions) || 0,
                deletions: Number(file.deletions) || 0,
                patch: typeof file.patch === "string" ? file.patch : undefined,
            };
        }),
    };
}

/** contents API 的 JSON 後設資料信封：有些映象/代理會無視 raw 媒體型別原樣返回它。
 *  若命中就解出真正的檔案內容——否則"信封"會被當成原始碼一路走到 PR（社群 #103 事故）。 */
export function unwrapContentsApiEnvelope(text: string): string {
    const trimmed = text.trim();
    if (!trimmed.startsWith("{") || !trimmed.includes('"content"')) return text;
    try {
        const data = JSON.parse(trimmed) as { type?: string; encoding?: string; content?: string };
        if (data && data.type === "file" && data.encoding === "base64" && typeof data.content === "string") {
            const binary = atob(data.content.replace(/\n/g, ""));
            try {
                return new TextDecoder("utf-8").decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
            } catch {
                return binary;
            }
        }
    } catch { /* 不是 JSON 或不是信封 → 原樣返回 */ }
    return text;
}

/** 讀 fork 裡某個檔案的當前內容。公開 fork 走 raw 域名（帶 CORS 可直連）；
 *  私有 fork 帶 token 走 contents API 的 raw 媒體型別（api 域名對帶鑑權的跨域請求友好）。 */
export async function fetchForkFileText(forkRepo: string, branch: string, path: string, token?: string): Promise<string> {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const res = token
        ? await fetch(`https://api.github.com/repos/${forkRepo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`, {
            headers: { Accept: "application/vnd.github.raw+json", Authorization: `Bearer ${token}` },
        })
        : await fetch(`https://raw.githubusercontent.com/${forkRepo}/${encodeURIComponent(branch)}/${encodedPath}`);
    if (!res.ok) throw new Error(`讀取 fork 檔案失敗 ${res.status}（${path}）`);
    return unwrapContentsApiEnvelope(await res.text());
}

/** 讀官方 main 某個檔案的當前內容 */
export async function fetchUpstreamFileText(path: string): Promise<string> {
    const res = await fetch(`https://raw.githubusercontent.com/${UPSTREAM_REPO}/main/${path.split("/").map(encodeURIComponent).join("/")}`);
    if (!res.ok) throw new Error(`讀取官方檔案失敗 ${res.status}（${path}）`);
    return await res.text();
}

function toBase64Utf8(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
}

export type ContribSubmitInput = {
    endpoint: string;         // 集市上傳服務地址（loadUploadConfig().endpoint）
    title: string;
    summary: string;
    contributor?: string;
    githubUser?: string;
    files: Array<{ path: string; content: string }>;
};

/** 提交貢獻：中轉函式在官方倉庫開 community PR，返回 PR 連結 */
/** 內容像 contents API 信封 → 說明讀取環節拿錯了層，絕不能進 PR */
function looksLikeContentsEnvelope(content: string): boolean {
    const trimmed = content.trim();
    if (!trimmed.startsWith("{")) return false;
    try {
        const data = JSON.parse(trimmed) as Record<string, unknown>;
        return Boolean(data && data.type === "file" && typeof data.content === "string"
            && (data.encoding === "base64" || "_links" in data || "download_url" in data));
    } catch {
        return false;
    }
}

export async function submitContribution(input: ContribSubmitInput): Promise<{ prNumber: number; prUrl: string }> {
    for (const file of input.files) {
        if (looksLikeContentsEnvelope(file.content)) {
            throw new Error(`${file.path} 的內容是 GitHub API 後設資料而不是原始碼——通常是讀取檔案時映象源返回了 JSON 信封。請重新用「讀取檔案」獲取該檔案的真實內容後再提交。`);
        }
    }
    const res = await fetch(input.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            action: "contribute",
            title: input.title,
            summary: input.summary,
            contributor: input.contributor || "",
            githubUser: input.githubUser || "",
            files: input.files.map(file => ({ path: file.path, contentBase64: toBase64Utf8(file.content) })),
        }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; prNumber?: number; prUrl?: string };
    if (!res.ok || !data.ok) throw new Error(data.error || `提交失敗（${res.status}）`);
    return { prNumber: data.prNumber || 0, prUrl: data.prUrl || "" };
}

// ── 貢獻牆：官方倉庫已合併的 community PR ──

export type MergedContribution = {
    number: number;
    title: string;
    contributor: string;
    mergedAt: string;
    url: string;
};

/** 貢獻牆靜態快照在 share 倉庫裡的路徑（GitHub Action 定時生成，見 share 倉
 *  .github/workflows/contrib-wall.yml）。客戶端優先經集市三映象讀它——國內可達、
 *  免限流、零函式額度；讀不到或格式不對再退回下方的直連 search 兜底。 */
export const CONTRIB_WALL_PATH = "_wall.json";

/** 解析 _wall.json 快照；形狀不對返回 null（呼叫方退回直連兜底） */
export function parseContribWallJson(text: string): MergedContribution[] | null {
    try {
        const data = JSON.parse(text) as { items?: unknown };
        if (!data || !Array.isArray(data.items)) return null;
        return data.items
            .map((raw) => {
                const item = raw as Record<string, unknown>;
                const number = Number(item.number) || 0;
                const title = typeof item.title === "string" ? item.title.trim() : "";
                if (!number || !title) return null;
                return {
                    number,
                    title,
                    contributor: (typeof item.contributor === "string" && item.contributor.trim()) || "匿名",
                    mergedAt: typeof item.mergedAt === "string" ? item.mergedAt : "",
                    url: typeof item.url === "string" ? item.url : "",
                };
            })
            .filter((entry): entry is MergedContribution => Boolean(entry))
            .sort((a, b) => (b.mergedAt || "").localeCompare(a.mergedAt || ""));
    } catch {
        return null;
    }
}

/** 已採納的社群貢獻（只取已合併；稽核中/未採納一律不展示） */
export async function fetchMergedContributions(): Promise<MergedContribution[]> {
    // 上牆的兩類：① 已合併的社群 PR；② 「設計被採納、程式碼由維護側移植」的 PR——
    // 這類因分支基座過期沒法直接合並，維護者按其設計在 main 重新實現後關閉原 PR
    // 並打上「已採納」標籤。功勞同樣算貢獻者的，日期用關閉時間兜底（下方已有該回退）。
    const searches = [
        `repo:${UPSTREAM_REPO} is:pr is:merged label:community`,
        `repo:${UPSTREAM_REPO} is:pr is:closed is:unmerged label:已採納`,
    ];
    const results = await Promise.all(searches.map(q =>
        ghPublic(`/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=50`),
    ));
    const seen = new Set<number>();
    const items: Array<Record<string, unknown>> = [];
    for (const data of results) {
        for (const item of (Array.isArray(data.items) ? data.items as Array<Record<string, unknown>> : [])) {
            const number = Number(item.number) || 0;
            if (seen.has(number)) continue;
            seen.add(number);
            items.push(item);
        }
    }
    return items.map(item => {
        const body = String(item.body || "");
        const match = body.match(/^貢獻者[:：]\s*([^\n（(]+)/m);
        const user = item.user as Record<string, unknown> | undefined;
        return {
            number: Number(item.number) || 0,
            title: String(item.title || ""),
            contributor: (match ? match[1].trim() : String(user?.login || "匿名")) || "匿名",
            mergedAt: String((item.pull_request as Record<string, unknown> | undefined)?.merged_at || item.closed_at || ""),
            url: String(item.html_url || ""),
        };
    }).sort((a, b) => (b.mergedAt || "").localeCompare(a.mergedAt || ""));
}
