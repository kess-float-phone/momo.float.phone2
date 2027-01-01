// lib/float-update.ts — 設定 › 更新 Float：給 fork 出去自己架的人，把來源的新版同步到自己的 fork。
// GitHub 的讀寫都用工坊那一套（qa-github、qa-github-write），這裡只管「是不是 fork、有沒有新版、說哪句話」。
// 鑰匙跟工坊的分開存：工坊那把會進備份、工坊的工具也會用；這把只在存鑰匙和按下「更新」時送給 GitHub。
import whatsNew from "@/data/whats-new.json";
import { kvGet, kvReload, kvRemove, kvSet, kvSetAsync, registerKvMigration } from "./kv-db";
import { countQaCommitsBehind, readQaGithubFile, validateQaGithubConfig, type QaGithubConfig } from "./qa-github";
import { syncQaForkWithUpstream } from "./qa-github-write";
import { normalizeForkRepo } from "./community-contrib";

export const UPDATE_KEY_KEY = "float_update_key_v1";
export const UPDATE_STATE_KEY = "float_update_state_v1";
registerKvMigration(UPDATE_KEY_KEY);
registerKvMigration(UPDATE_STATE_KEY);

/** 來源倉庫。它自己也是別人的 fork，所以不能只看「是不是 fork」，要看上一層是不是它 */
export const SOURCE = { id: 1493101377, owner: "kess-float-phone", repo: "momo.float.phone2", branch: "main" } as const;
const NEWS_PATH = "data/whats-new.json";
const DAY = 24 * 60 * 60_000;
const READ_TIMEOUT = 20_000;
const SYNC_TIMEOUT = 60_000;
/** 同步後等這麼久還沒換好，就請她自己去看部署 */
export const DEPLOY_WAIT = 15 * 60_000;

export type WhatsNewEntry = { version: string; lines: string[] };
export type UpdateState = {
    /** 她自己填的倉庫（部署的地方沒有告訴我們時才需要） */
    repo?: string;
    /** 上次查的時間與查的是哪個倉庫；沒查成也算一次 */
    checkedAt?: number;
    checkedRepo?: string;
    /** 上一層是不是來源倉庫；還沒查到是 undefined */
    fork?: boolean;
    behind?: number;
    news?: WhatsNewEntry[];
    /** 同步好了，等網站換成新版；from 是當時正在跑的那一次提交 */
    synced?: { at: number; from: string };
    /** 這把鑰匙是照有 Workflows 的步驟建的，或她已經去加開過；以前存的沒有這個記號 */
    keyWorkflows?: boolean;
};

// next.config.mjs 在建置時寫進來的，一定要整個名字寫出來才會被換掉
const deployed = () => ({
    repo: normalizeForkRepo(process.env.NEXT_PUBLIC_FLOAT_REPO || "") ?? "",
    branch: process.env.NEXT_PUBLIC_FLOAT_BRANCH || "",
    commit: process.env.NEXT_PUBLIC_FLOAT_COMMIT || "",
});

/** 只收得下正常的樣子：版本是短字串，每版最多六行 */
export function readWhatsNew(raw: unknown): WhatsNewEntry[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item: { version?: unknown; lines?: unknown } | null) =>
        item && typeof item.version === "string" && /^[\d.-]{1,20}$/.test(item.version) && Array.isArray(item.lines)
            ? [{ version: item.version, lines: item.lines.filter((line): line is string => typeof line === "string" && line.trim() !== "").map(line => line.trim().slice(0, 80)).slice(0, 6) }]
            : []);
}

export function currentVersion(): string {
    return readWhatsNew(whatsNew)[0]?.version ?? "";
}

export function loadUpdateState(): UpdateState {
    try {
        const data: unknown = JSON.parse(kvGet(UPDATE_STATE_KEY) ?? "{}");
        return data && typeof data === "object" && !Array.isArray(data) ? data as UpdateState : {};
    } catch {
        return {};
    }
}
function patchState(patch: Partial<UpdateState>): void {
    kvSet(UPDATE_STATE_KEY, JSON.stringify({ ...loadUpdateState(), ...patch }));
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export function updateRepo(): string {
    return deployed().repo || loadUpdateState().repo || "";
}
const isSource = (repo: string) => same(repo, `${SOURCE.owner}/${SOURCE.repo}`);
/** 這個網站就是從來源倉庫部署的：擁有者自己的 Float */
export const isOwnerFloat = (): boolean => isSource(updateRepo());
const configOf = (repo: string): QaGithubConfig => {
    const [owner, name] = repo.split("/");
    return { owner, repo: name };
};

/** 這一列放哪：來源自己、確定不是它的 fork → 不顯示；有新版 → 首頁最上面；其餘（含看不出來）→ 進階與關於 */
export function updatePlace(): "hidden" | "top" | "about" {
    const repo = updateRepo();
    if (!repo) return "about";
    if (isSource(repo)) return "hidden";
    const state = loadUpdateState();
    if (!state.checkedRepo || !same(state.checkedRepo, repo) || state.fork === undefined) return "about";
    if (!state.fork) return "hidden";
    return (state.behind ?? 0) > 0 ? "top" : "about";
}

function timeout(ms: number): AbortSignal {
    const stop = new AbortController();
    const timer: unknown = setTimeout(() => stop.abort(), ms);
    (timer as { unref?: () => void }).unref?.();
    return stop.signal;
}

// ── 每種狀況一句白話。GitHub 的原文不顯示也不記 ──
export type UpdateProblem = "offline" | "unsure" | "conflict" | "key" | "scope" | "workflow" | "busy" | "notFork" | "refused";
export const SAY: Record<UpdateProblem, string> = {
    offline: "現在連不上 GitHub，還沒開始更新。等有網路再按一次。",
    unsure: "等不到 GitHub 的回覆，不確定更新了沒。再按一次就會知道，不會重複更新。",
    conflict: "你改過的地方跟新版撞在一起，這次沒有更新，你的版本原封不動。",
    key: "鑰匙過期或失效了，換一把就好。你的版本沒有動。",
    scope: "這把鑰匙的權限不夠，看看倉庫有沒有選對，Contents 和 Workflows 都要開 Read and write。你的版本沒有動。",
    workflow: "這次新版改到自動流程，鑰匙要加開 Workflows，開好再按一次更新。你的版本沒有動。",
    busy: "GitHub 說太頻繁了，過一小時再試。你的版本沒有動。",
    notFork: "這個倉庫不是從 Float 的來源 fork 出來的，沒辦法從這裡更新。",
    refused: "GitHub 沒有接受這次更新，晚點再試。你的版本沒有動。",
};

export function explainSyncFailure(status: number, message: string): UpdateProblem {
    if (status === 409) return "conflict";
    if (status === 401) return "key";
    if (status === 429 || (status === 403 && /rate limit/i.test(message))) return "busy";
    if ((status === 403 || status === 422) && /workflow/i.test(message)) return "workflow";
    if (status === 403 || status === 404) return "scope";
    return status >= 500 ? "unsure" : "refused";
}
const limited = (status?: number) => status === 403 || status === 429;

// ── 鑰匙 ──
export const hasUpdateKey = (): boolean => Boolean(kvGet(UPDATE_KEY_KEY));
export const clearUpdateKey = (): void => kvRemove(UPDATE_KEY_KEY);

/** 存起來前先問 GitHub 認不認得；回傳要說的那句話，存好了回 null */
export async function saveUpdateKey(input: string): Promise<string | null> {
    const key = input.trim();
    if (/^gh[a-z]_/.test(key)) return "這是舊式鑰匙，會開到你全部的倉庫。請照上面的步驟建新的。";
    if (!/^github_pat_\w{20,}$/.test(key)) return "這看起來不是鑰匙，要貼 github_pat_ 開頭那一整串。";
    const noLine = "現在連不上 GitHub，還沒存起來。等有網路再按一次。";
    if (navigator.onLine === false) return noLine;
    const seen = await validateQaGithubConfig({ ...configOf(updateRepo()), token: key }, timeout(READ_TIMEOUT));
    if (seen.status === 401) return "GitHub 不認得這把鑰匙。再複製一次，或重新建一把。";
    if (!seen.ok) return limited(seen.status) ? "GitHub 說太頻繁了，過一小時再存。" : seen.status === 404 ? "這把鑰匙看不到你的倉庫，看看有沒有選對。" : noLine;
    try {
        await kvSetAsync(UPDATE_KEY_KEY, key);
        patchState({ keyWorkflows: true });
        return null;
    } catch {
        clearUpdateKey();
        return "沒有存起來，手機空間可能滿了。清出空間再貼一次。";
    }
}

/** 以前的步驟沒有開 Workflows：新版改到自動流程時會更新不了 */
export const keyNeedsWorkflows = (): boolean => hasUpdateKey() && !loadUpdateState().keyWorkflows;
export const noteWorkflowsOpened = (): void => patchState({ keyWorkflows: true });
/** GitHub 列出她所有鑰匙的那頁；每一把自己的網址只有 GitHub 知道 */
export const KEY_LIST_URL = "https://github.com/settings/personal-access-tokens";

/** GitHub 官方的預先填好網址：只開 Contents 和 Workflows 讀寫、一年到期；倉庫沒辦法先選好，要自己選 */
export function newKeyUrl(): string {
    const params = new URLSearchParams({ name: "Float update", expires_in: "365", contents: "write", workflows: "write" });
    const owner = updateRepo().split("/")[0];
    if (owner) params.set("target_name", owner);
    return `https://github.com/settings/personal-access-tokens/new?${params}`;
}

// ── 查新版：一天最多一次，不帶鑰匙 ──
let checking: Promise<void> | null = null;
export function checkForUpdate(now = Date.now()): Promise<void> {
    checking ??= runCheck(now).catch(() => { /* 沒查成：明天再查，畫面照上次的 */ }).finally(() => { checking = null; });
    return checking;
}

async function runCheck(now: number): Promise<void> {
    const repo = updateRepo();
    if (!repo || isSource(repo) || navigator.onLine === false) return;
    await kvReload(UPDATE_STATE_KEY); // 別的分頁可能剛查過
    const last = loadUpdateState();
    const age = now - (last.checkedAt ?? 0);
    const known = last.checkedRepo !== undefined && same(last.checkedRepo, repo);
    if (known && age >= 0 && age < DAY) return;
    // 先記下來再查：查到一半關掉也算今天查過了
    patchState({ checkedAt: now, checkedRepo: repo, ...(known ? {} : { fork: undefined, behind: undefined, news: undefined }) });
    const seen = await validateQaGithubConfig(configOf(repo), timeout(READ_TIMEOUT));
    if (!seen.ok) return;
    if (seen.id === SOURCE.id || seen.parentId !== SOURCE.id) {
        patchState({ fork: false, behind: 0, news: undefined });
        return;
    }
    patchState({ fork: true });
    const branch = deployed().branch || seen.defaultBranch || SOURCE.branch;
    const behind = await countQaCommitsBehind({ ...SOURCE }, `${repo.split("/")[0]}:${branch}`, timeout(READ_TIMEOUT));
    patchState({ behind, news: behind > 0 ? await fetchNews() : [] });
}

/** 比現在這份新的那幾版；拿不到就空的，畫面會照實說 */
async function fetchNews(): Promise<WhatsNewEntry[]> {
    try {
        const all = readWhatsNew(JSON.parse((await readQaGithubFile({ ...SOURCE }, NEWS_PATH, timeout(READ_TIMEOUT))).text));
        const mine = all.findIndex(entry => entry.version === currentVersion());
        return all.slice(0, mine < 0 ? 3 : Math.min(mine, 3));
    } catch {
        return [];
    }
}

/** 部署的地方沒說是哪個倉庫時，由她填一次；回傳要說的話，成功回 null */
export async function saveUpdateRepo(input: string): Promise<string | null> {
    const repo = normalizeForkRepo(input);
    if (!repo) return "要填「帳號/倉庫名稱」，或貼上倉庫的網址。";
    const noLine = "現在連不上 GitHub，等有網路再按一次。";
    if (navigator.onLine === false) return noLine;
    const seen = await validateQaGithubConfig(configOf(repo), timeout(READ_TIMEOUT));
    if (!seen.ok) return seen.status === 404 ? "找不到這個倉庫，看看有沒有打錯。" : limited(seen.status) ? "GitHub 說太頻繁了，過一小時再試。" : noLine;
    if (seen.id === SOURCE.id || seen.parentId !== SOURCE.id) return SAY.notFork;
    patchState({ repo });
    await checkForUpdate();
    return null;
}

// ── 更新 ──
export type UpdateResult = { ok: true; already: boolean } | { ok: false; problem: UpdateProblem };
let updating: Promise<UpdateResult> | null = null;
export const isUpdating = (): boolean => updating !== null;
/** 離開這頁再回來，拿到的是同一次 */
export function runUpdate(): Promise<UpdateResult> {
    updating ??= syncFork().finally(() => { updating = null; });
    return updating;
}

async function syncFork(): Promise<UpdateResult> {
    const fail = (problem: UpdateProblem): UpdateResult => ({ ok: false, problem });
    const token = kvGet(UPDATE_KEY_KEY), repo = updateRepo();
    if (!token) return fail("key");
    if (!repo || isSource(repo)) return fail("notFork");
    if (navigator.onLine === false) return fail("offline");
    // GitHub 是照「上一層」合併的：上一層不是來源就不送，免得拉進別人的東西
    const seen = await validateQaGithubConfig(configOf(repo), timeout(READ_TIMEOUT));
    if (!seen.ok) return fail(limited(seen.status) ? "busy" : seen.status === 404 ? "notFork" : "offline");
    if (seen.id === SOURCE.id || seen.parentId !== SOURCE.id) return fail("notFork");
    let result: Awaited<ReturnType<typeof syncQaForkWithUpstream>>;
    try {
        result = await syncQaForkWithUpstream({ ...configOf(repo), token }, deployed().branch || seen.defaultBranch || SOURCE.branch, timeout(SYNC_TIMEOUT));
    } catch {
        return fail("unsure"); // 已經送出去了，不能說「沒有動」
    }
    if (!result.ok) return fail(explainSyncFailure(result.status, result.message));
    patchState({ behind: 0, synced: { at: Date.now(), from: deployed().commit } });
    return { ok: true, already: result.mergeType === "none" };
}

// ── 等部署：只問自己的網站現在是哪一次提交 ──
export type DeployProgress = "waiting" | "ready" | "late" | "unknown";

/** 還在等部署嗎；已經在跑新版（或過了一天）就不等了 */
export function pendingDeploy(): NonNullable<UpdateState["synced"]> | null {
    const { synced } = loadUpdateState();
    if (!synced || Date.now() - synced.at > DAY) return null;
    const { commit } = deployed();
    return commit && commit !== synced.from ? null : synced;
}

export async function checkDeploy(synced: { at: number; from: string }, now = Date.now()): Promise<DeployProgress> {
    if (!synced.from) return "unknown";
    try {
        const response = await fetch("/api/version", { cache: "no-store", signal: timeout(READ_TIMEOUT) });
        const { commit } = await response.json() as { commit?: unknown };
        if (response.ok && typeof commit === "string" && commit && commit !== synced.from) return "ready";
    } catch { /* 沒問到，等一下再問 */ }
    return now - synced.at > DEPLOY_WAIT ? "late" : "waiting";
}
