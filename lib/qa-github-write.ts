import type { QaGithubConfig } from "./qa-github";

// ── 工坊 GitHub 寫入（P4）───────────────────────────
// 瀏覽器端經 Git Data API 提交多檔案到分支。所有寫操作都需要 PAT 且
// 由使用者在 UI 確認後觸發（確認模式），或使用者顯式開啟全自動後由 agent 觸發。

function apiBase(config: QaGithubConfig): string {
    return (config.apiBase || "https://api.github.com").replace(/\/+$/, "");
}

function writeHeaders(config: QaGithubConfig): Record<string, string> {
    if (!config.token) throw new Error("寫操作需要 PAT。請在工坊「倉庫」裡填入有 Contents: Read and write 許可權的 fine-grained PAT。");
    return {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
    };
}

async function ghJson<T>(config: QaGithubConfig, path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
    const response = await fetch(`${apiBase(config)}${path}`, { ...init, headers: writeHeaders(config), signal });
    if (!response.ok) {
        const body = await response.text();
        throw new Error(`GitHub ${init.method || "GET"} ${path} → ${response.status}: ${body.slice(0, 200)}`);
    }
    return (await response.json()) as T;
}

export type QaCommitFile = { path: string; content: string };

export type QaCommitResult = {
    sha: string;
    branch: string;
    /** 原本要寫預設分支、被改到新工作分支時為 true */
    redirectedFromDefault?: boolean;
    parentSha: string;
    htmlUrl: string;
    fileCount: number;
};

async function resolveBranch(config: QaGithubConfig, signal?: AbortSignal): Promise<string> {
    if (config.branch) return config.branch;
    const repo = await ghJson<{ default_branch: string }>(config, `/repos/${config.owner}/${config.repo}`, { method: "GET" }, signal);
    return repo.default_branch || "main";
}

async function getRef(config: QaGithubConfig, branch: string, signal?: AbortSignal): Promise<string> {
    const ref = await ghJson<{ object: { sha: string } }>(
        config,
        `/repos/${config.owner}/${config.repo}/git/ref/heads/${encodeURIComponent(branch)}`,
        { method: "GET" },
        signal,
    );
    return ref.object.sha;
}

function isMissingRefError(error: unknown): boolean {
    return error instanceof Error && /→ 404/.test(error.message);
}

export type QaBranchResult = { name: string; from: string; sha: string; created: boolean };

/** 從指定分支（預設倉庫配置分支/預設分支）建立新分支。已存在時返回 created: false。 */
export async function createQaBranch(
    config: QaGithubConfig,
    input: { name: string; from?: string },
    signal?: AbortSignal,
): Promise<QaBranchResult> {
    const name = input.name.trim();
    if (!name) throw new Error("分支名不能為空。");
    const base = `/repos/${config.owner}/${config.repo}`;
    try {
        const existing = await getRef(config, name, signal);
        return { name, from: name, sha: existing, created: false };
    } catch (error) {
        if (!isMissingRefError(error)) throw error;
    }
    let from = input.from?.trim() || (await resolveBranch(config, signal));
    if (from === name) {
        // 配置分支本身就是要建的分支：改從倉庫預設分支切出
        const repo = await ghJson<{ default_branch: string }>(config, base, { method: "GET" }, signal);
        from = repo.default_branch || "main";
    }
    const fromSha = await getRef(config, from, signal);
    await ghJson(
        config,
        `${base}/git/refs`,
        { method: "POST", body: JSON.stringify({ ref: `refs/heads/${name}`, sha: fromSha }) },
        signal,
    );
    return { name, from, sha: fromSha, created: true };
}

/**
 * 提交多個檔案到指定分支（預設目標分支）。走 Git Data API：
 * 為每個檔案建 blob → 建 tree（base_tree 保留其它檔案）→ 建 commit → 更新 ref。
 * 目標分支不存在時自動從配置分支/預設分支建立。
 */
export async function commitQaFiles(
    config: QaGithubConfig,
    input: { message: string; files: QaCommitFile[]; deletes?: string[]; branch?: string },
    signal?: AbortSignal,
): Promise<QaCommitResult> {
    const deletes = (input.deletes ?? []).map((p) => p.replace(/^\/+/, "")).filter(Boolean);
    if (!input.files.length && !deletes.length) throw new Error("沒有要提交的檔案。");
    const base = `/repos/${config.owner}/${config.repo}`;
    let branch = input.branch || (await resolveBranch(config, signal));
    // 預設分支（Float 的 main）一更新就會上正式站：工坊一律不直接寫進去，
    // 改提交到新的工作分支，之後走 PR 合併。
    const repoInfo = await ghJson<{ default_branch: string }>(config, base, { method: "GET" }, signal);
    const defaultBranch = repoInfo.default_branch || "main";
    let redirected = false;
    if (branch === defaultBranch) {
        const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
        branch = `workshop/${stamp}`;
        redirected = true;
    }

    let parentSha: string;
    try {
        parentSha = await getRef(config, branch, signal);
    } catch (error) {
        if (!isMissingRefError(error) || (!input.branch && !redirected)) throw error;
        // 指定的目標分支不存在：從配置分支/預設分支自動建立
        parentSha = (await createQaBranch(config, { name: branch, from: redirected ? defaultBranch : undefined }, signal)).sha;
    }
    const parentCommit = await ghJson<{ tree: { sha: string } }>(config, `${base}/git/commits/${parentSha}`, { method: "GET" }, signal);

    const treeItems: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
    for (const file of input.files) {
        const blob = await ghJson<{ sha: string }>(
            config,
            `${base}/git/blobs`,
            { method: "POST", body: JSON.stringify({ content: file.content, encoding: "utf-8" }) },
            signal,
        );
        treeItems.push({ path: file.path.replace(/^\/+/, ""), mode: "100644", type: "blob", sha: blob.sha });
    }
    // 刪除：tree 條目 sha 為 null 即從 base_tree 中移除該檔案
    for (const path of deletes) {
        treeItems.push({ path, mode: "100644", type: "blob", sha: null });
    }

    const tree = await ghJson<{ sha: string }>(
        config,
        `${base}/git/trees`,
        { method: "POST", body: JSON.stringify({ base_tree: parentCommit.tree.sha, tree: treeItems }) },
        signal,
    );

    const commit = await ghJson<{ sha: string; html_url?: string }>(
        config,
        `${base}/git/commits`,
        { method: "POST", body: JSON.stringify({ message: input.message, tree: tree.sha, parents: [parentSha] }) },
        signal,
    );

    await ghJson(
        config,
        `${base}/git/refs/heads/${encodeURIComponent(branch)}`,
        { method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false }) },
        signal,
    );

    return {
        sha: commit.sha,
        branch,
        redirectedFromDefault: redirected,
        parentSha,
        htmlUrl: commit.html_url || `https://github.com/${config.owner}/${config.repo}/commit/${commit.sha}`,
        fileCount: input.files.length + deletes.length,
    };
}

/** 刪除分支（預設分支與配置分支受保護，拒絕刪除）。 */
export async function deleteQaBranch(config: QaGithubConfig, name: string, signal?: AbortSignal): Promise<void> {
    const branch = name.trim();
    if (!branch) throw new Error("分支名不能為空。");
    const repo = await ghJson<{ default_branch: string }>(config, `/repos/${config.owner}/${config.repo}`, { method: "GET" }, signal);
    if (branch === repo.default_branch) throw new Error(`「${branch}」是預設分支，拒絕刪除。`);
    if (config.branch && branch === config.branch) throw new Error(`「${branch}」是工坊當前配置的工作分支，先在倉庫設定裡切走再刪。`);
    const response = await fetch(
        `${apiBase(config)}/repos/${config.owner}/${config.repo}/git/refs/heads/${encodeURIComponent(branch)}`,
        { method: "DELETE", headers: writeHeaders(config), signal },
    );
    if (response.status === 404 || response.status === 422) throw new Error(`分支「${branch}」不存在。`);
    if (!response.ok) throw new Error(`刪除分支失敗：HTTP ${response.status}`);
}

export type QaPullResult = { number: number; htmlUrl: string };

/** 建立 Pull Request。 */
export async function createQaPullRequest(
    config: QaGithubConfig,
    input: { title: string; head: string; base?: string; body?: string },
    signal?: AbortSignal,
): Promise<QaPullResult> {
    const base = input.base?.trim() || (await resolveBranch(config, signal));
    const pull = await ghJson<{ number: number; html_url?: string }>(
        config,
        `/repos/${config.owner}/${config.repo}/pulls`,
        { method: "POST", body: JSON.stringify({ title: input.title, head: input.head, base, body: input.body || "" }) },
        signal,
    );
    return {
        number: pull.number,
        htmlUrl: pull.html_url || `https://github.com/${config.owner}/${config.repo}/pull/${pull.number}`,
    };
}

/** 合併 Pull Request。 */
export async function mergeQaPullRequest(
    config: QaGithubConfig,
    input: { number: number; method?: "merge" | "squash" | "rebase" },
    signal?: AbortSignal,
): Promise<{ merged: boolean; sha?: string; message: string }> {
    const result = await ghJson<{ merged?: boolean; sha?: string; message?: string }>(
        config,
        `/repos/${config.owner}/${config.repo}/pulls/${input.number}/merge`,
        { method: "PUT", body: JSON.stringify({ merge_method: input.method || "merge" }) },
        signal,
    );
    return { merged: Boolean(result.merged), sha: result.sha, message: result.message || "" };
}

/** 同步官方更新：等同網頁上的 Sync fork（merge-upstream）。
 *  返回 conflict=true 表示與上游改動衝突，GitHub 拒絕自動合併（fork 原樣未動）。 */
export async function syncQaForkWithUpstream(
    config: QaGithubConfig,
    branch: string,
    signal?: AbortSignal,
): Promise<{ ok: boolean; conflict: boolean; mergeType?: string; baseBranch?: string; message: string }> {
    const response = await fetch(
        `${apiBase(config)}/repos/${config.owner}/${config.repo}/merge-upstream`,
        { method: "POST", headers: writeHeaders(config), body: JSON.stringify({ branch }), signal },
    );
    const data = await response.json().catch(() => ({})) as { message?: string; merge_type?: string; base_branch?: string };
    if (response.ok) {
        return { ok: true, conflict: false, mergeType: data.merge_type, baseBranch: data.base_branch, message: data.message || "" };
    }
    if (response.status === 409) {
        return { ok: false, conflict: true, message: data.message || "merge conflict" };
    }
    return { ok: false, conflict: false, message: `GitHub ${response.status}: ${(data.message || "").slice(0, 200)}` };
}

/** 更新 issue：追加評論和/或開關狀態。 */
export async function updateQaIssue(
    config: QaGithubConfig,
    input: { number: number; comment?: string; state?: "open" | "closed" },
    signal?: AbortSignal,
): Promise<void> {
    const base = `/repos/${config.owner}/${config.repo}/issues/${input.number}`;
    if (input.comment?.trim()) {
        await ghJson(config, `${base}/comments`, { method: "POST", body: JSON.stringify({ body: input.comment }) }, signal);
    }
    if (input.state) {
        await ghJson(config, base, { method: "PATCH", body: JSON.stringify({ state: input.state }) }, signal);
    }
}

export type QaIssueResult = { number: number; htmlUrl: string };

/** 建立 GitHub issue（反饋閉環用）。 */
export async function createQaIssue(
    config: QaGithubConfig,
    input: { title: string; body: string; labels?: string[] },
    signal?: AbortSignal,
): Promise<QaIssueResult> {
    const issue = await ghJson<{ number: number; html_url?: string }>(
        config,
        `/repos/${config.owner}/${config.repo}/issues`,
        { method: "POST", body: JSON.stringify({ title: input.title, body: input.body, labels: input.labels }) },
        signal,
    );
    return {
        number: issue.number,
        htmlUrl: issue.html_url || `https://github.com/${config.owner}/${config.repo}/issues/${issue.number}`,
    };
}

/**
 * 撤銷一次提交：把分支強制回退到該提交的父提交。
 * 僅當分支 HEAD 仍是該提交時才安全（否則報錯，避免覆蓋後續提交）。
 */
export async function revertQaCommit(config: QaGithubConfig, commit: QaCommitResult, signal?: AbortSignal): Promise<void> {
    const base = `/repos/${config.owner}/${config.repo}`;
    const currentHead = await getRef(config, commit.branch, signal);
    if (currentHead !== commit.sha) {
        throw new Error("分支已有更新的提交，無法安全撤銷這一次（避免覆蓋後來的改動）。請到 GitHub 手動處理。");
    }
    await ghJson(
        config,
        `${base}/git/refs/heads/${encodeURIComponent(commit.branch)}`,
        { method: "PATCH", body: JSON.stringify({ sha: commit.parentSha, force: true }) },
        signal,
    );
}
