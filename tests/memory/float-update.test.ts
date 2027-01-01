// 設定 › 更新 Float：放哪裡、一天查一次、每種錯誤的那句話、衝突不動 fork、鑰匙不外流。全部假網路、假鑰匙。
import "./helpers/memory-kit";
import JSZip from "jszip";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as update from "../../lib/float-update";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { BACKUP_EXCLUDED_KV_KEYS, DATA_MODULES } from "../../lib/data-management/modules";
import { createBackupBlob } from "../../lib/data-management/backup";
import { listLocalDataDirectory, readLocalDataFile, searchLocalDataRecords } from "../../lib/local-data-fs";
import { buildQaSystemPrompt } from "../../lib/qa-knowledge";
import { buildQaToolsPrompt, getQaTools } from "../../lib/qa-agent-tools";
import { getQaErrorEntries } from "../../lib/qa-error-log";
import { listQaGithubCommits } from "../../lib/qa-github";
import { mount, tick } from "./helpers/mini-mount";
import "./helpers/fake-idb";

// JSZip 讀 Blob 要用瀏覽器的 FileReader；測試環境沒有，補一個夠用的
(globalThis as { FileReader?: unknown }).FileReader ??= class {
    onload?: (event: unknown) => void; onerror?: (error: unknown) => void;
    readAsArrayBuffer(blob: Blob) { void blob.arrayBuffer().then(result => this.onload?.({ target: { result } }), error => this.onerror?.(error)); }
};
(globalThis as { location?: unknown }).location ??= { origin: "https://float.test" };
const FAKE = `github_pat_${"FAKE0nothing".repeat(3)}`;
const SOURCE_ID = 1493101377;
const FORK = "xiaoqing-float/momo.float.phone2";
type Call = { url: string; method: string; auth: string; body: string };
let calls: Call[] = [];
type Reply = { status?: number; body?: unknown } | "斷線";
/** 每種請求回什麼；沒寫的用正常的 fork、落後 3 個、有一版新的 */
let web: { repo?: Reply; compare?: Reply; news?: Reply; merge?: Reply; version?: Reply } = {};
const newer = [{ version: "2027.1.2", lines: ["信可以寫得更長"] }, { version: update.currentVersion(), lines: ["現在這版"] }];
const NORMAL = {
    repo: { body: { id: 7, full_name: FORK, default_branch: "main", parent: { id: SOURCE_ID } } },
    compare: { body: { ahead_by: 3, behind_by: 0 } },
    news: { body: { type: "file", encoding: "base64", content: Buffer.from(JSON.stringify(newer)).toString("base64") } },
    merge: { body: { merge_type: "fast-forward", base_branch: "kess-float-phone:main" } },
    version: { body: { commit: "aaa" } },
};
const kindOf = (url: string): keyof typeof NORMAL => url.includes("/merge-upstream") ? "merge" : url.includes("/compare/") ? "compare" : url.includes("/contents/") ? "news" : url.endsWith("/api/version") ? "version" : "repo";
const seen = (kind: string) => calls.filter(call => kindOf(call.url) === kind);
const online = (value: boolean) => Object.defineProperty(globalThis, "navigator", { value: { onLine: value }, configurable: true, writable: true });

beforeEach(() => {
    kvRemove(update.UPDATE_STATE_KEY); kvRemove(update.UPDATE_KEY_KEY);
    calls = []; web = {}; online(true);
    process.env.NEXT_PUBLIC_FLOAT_REPO = FORK; process.env.NEXT_PUBLIC_FLOAT_BRANCH = "main"; process.env.NEXT_PUBLIC_FLOAT_COMMIT = "aaa";
    (globalThis as { fetch: unknown }).fetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
        calls.push({ url: String(url), method: init.method ?? "GET", auth: init.headers?.Authorization ?? "", body: init.body ?? "" });
        const kind = kindOf(String(url)), reply: Reply = web[kind] ?? NORMAL[kind];
        if (reply === "斷線") throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: { "content-type": "application/json" } });
    };
});

test("來源自己：不顯示，也不連網路（它本身也是別人的 fork）", async () => {
    process.env.NEXT_PUBLIC_FLOAT_REPO = "Kess-Float-Phone/momo.float.phone2";
    await update.checkForUpdate();
    assert.equal(update.updatePlace(), "hidden");
    assert.equal(calls.length, 0);
});

test("來源改過名字也認得出是自己；上一層不是來源的、根本不是 fork 的都不顯示", async () => {
    for (const body of [{ id: SOURCE_ID, default_branch: "main", parent: { id: 5 } }, { id: 8, default_branch: "main", parent: { id: 9 } }, { id: 8, default_branch: "main" }]) {
        kvRemove(update.UPDATE_STATE_KEY); calls = []; web = { repo: { body } };
        await update.checkForUpdate();
        assert.equal(update.updatePlace(), "hidden");
        assert.equal(seen("compare").length, 0);
    }
});

test("判斷不出來：不知道倉庫、GitHub 沒回好 → 只在進階與關於", async () => {
    process.env.NEXT_PUBLIC_FLOAT_REPO = "";
    await update.checkForUpdate();
    assert.equal(update.updatePlace(), "about");
    assert.equal(calls.length, 0);
    process.env.NEXT_PUBLIC_FLOAT_REPO = FORK;
    for (const repo of ["斷線", { status: 403 }, { status: 500 }] as Reply[]) {
        kvRemove(update.UPDATE_STATE_KEY); web = { repo };
        await update.checkForUpdate();
        assert.equal(update.updatePlace(), "about");
    }
});

test("有新版：移到最上面，只列比現在新的那幾版；沒有新版留在進階與關於", async () => {
    await update.checkForUpdate();
    assert.equal(update.updatePlace(), "top");
    assert.deepEqual(update.loadUpdateState().news, [newer[0]]);
    kvRemove(update.UPDATE_STATE_KEY); web = { compare: { body: { ahead_by: 0 } } };
    await update.checkForUpdate();
    assert.equal(update.updatePlace(), "about");
});

test("新版說明拿不到或格式怪：照樣說有新版，不顯示怪東西", async () => {
    web = { news: { status: 404 } };
    await update.checkForUpdate();
    assert.equal(update.updatePlace(), "top");
    assert.deepEqual(update.loadUpdateState().news, []);
    assert.deepEqual(update.readWhatsNew([{ version: "feat: x", lines: ["a"] }, null, { version: "1.2", lines: ["甲", 3, " "] }]), [{ version: "1.2", lines: ["甲"] }]);
});

test("一天最多查一次：查失敗也算，同時打開也只查一次；離線不算；不帶鑰匙", async () => {
    kvSet(update.UPDATE_KEY_KEY, FAKE);
    const now = 1_800_000_000_000;
    online(false); await update.checkForUpdate(now); assert.equal(calls.length, 0); online(true);
    await Promise.all([update.checkForUpdate(now), update.checkForUpdate(now)]);
    assert.deepEqual([seen("repo").length, seen("compare").length, seen("news").length], [1, 1, 1]);
    assert.ok(calls.every(call => call.auth === "" && call.method === "GET"));
    await update.checkForUpdate(now + 23 * 3_600_000);
    assert.equal(calls.length, 3);
    web = { repo: "斷線" };
    await update.checkForUpdate(now + 25 * 3_600_000);
    await update.checkForUpdate(now + 26 * 3_600_000);
    assert.equal(calls.length, 4);
    assert.equal(update.updatePlace(), "top", "昨天查到的還在");
});

test("更新：只送分支名稱給自己的 fork，成功後不再說有新版，等網站換", async () => {
    await update.checkForUpdate(); calls = [];
    kvSet(update.UPDATE_KEY_KEY, FAKE);
    const [one, two] = await Promise.all([update.runUpdate(), update.runUpdate()]);
    assert.deepEqual([one, two], [{ ok: true, already: false }, { ok: true, already: false }]);
    const writes = calls.filter(call => call.method !== "GET");
    assert.deepEqual(writes.map(call => [call.url, call.method, call.body]), [[`https://api.github.com/repos/${FORK}/merge-upstream`, "POST", '{"branch":"main"}']]);
    assert.equal(update.updatePlace(), "about");
    const synced = update.pendingDeploy()!;
    assert.equal(await update.checkDeploy(synced), "waiting");
    assert.equal(await update.checkDeploy(synced, synced.at + update.DEPLOY_WAIT + 1), "late");
    web = { version: { status: 500 } }; assert.equal(await update.checkDeploy(synced), "waiting");
    web = { version: { body: { commit: "bbb" } } }; assert.equal(await update.checkDeploy(synced), "ready");
    assert.equal(await update.checkDeploy({ ...synced, from: "" }), "unknown", "看不出來就說看不出來");
    process.env.NEXT_PUBLIC_FLOAT_COMMIT = "bbb"; assert.equal(update.pendingDeploy(), null, "換好就不等了");
});

test("每種錯誤各一句；除了衝突那次請求，不再送任何寫入；GitHub 的原文和鑰匙不出現", async () => {
    const cases: Array<[typeof web, update.UpdateProblem, RegExp]> = [
        [{ merge: { status: 409, body: { message: "merge conflict" } } }, "conflict", /原封不動/],
        [{ merge: { status: 401, body: { message: "Bad credentials" } } }, "key", /換一把/],
        [{ merge: { status: 403, body: { message: "Resource not accessible by personal access token" } } }, "scope", /權限不夠/],
        [{ merge: { status: 404 } }, "scope", /權限不夠/],
        [{ merge: { status: 422, body: { message: "refusing to allow a Personal Access Token to create or update workflow `.github/workflows/a.yml` without `workflow` scope" } } }, "workflow", /Workflows/],
        [{ merge: { status: 403, body: { message: "API rate limit exceeded" } } }, "busy", /太頻繁/],
        [{ merge: { status: 422, body: { message: "other" } } }, "refused", /沒有動/],
        [{ merge: "斷線" }, "unsure", /不確定/],
        [{ merge: { status: 502 } }, "unsure", /不確定/],
        [{ repo: "斷線" }, "offline", /還沒開始/],
        [{ repo: { body: { id: 7, default_branch: "main", parent: { id: 9 } } } }, "notFork", /fork/],
    ];
    await update.checkForUpdate();
    kvSet(update.UPDATE_KEY_KEY, FAKE);
    for (const [reply, problem, words] of cases) {
        web = reply; calls = [];
        const before = kvGet(update.UPDATE_STATE_KEY);
        const result = await update.runUpdate();
        assert.deepEqual(result, { ok: false, problem });
        assert.match(update.SAY[problem], words);
        assert.ok(calls.filter(call => call.method !== "GET").length <= 1 && calls.every(call => call.method === "GET" || call.url.endsWith("/merge-upstream")), problem);
        assert.equal(kvGet(update.UPDATE_STATE_KEY), before, "還是有新版可以更新");
        assert.ok(!JSON.stringify(result).includes("FAKE"));
    }
    online(false); calls = [];
    assert.deepEqual(await update.runUpdate(), { ok: false, problem: "offline" });
    assert.equal(calls.length, 0);
    assert.ok(!JSON.stringify(getQaErrorEntries()).includes(FAKE));
});

test("不強推、不丟掉改動：更新用到的程式沒有改分支、強推、刪除", () => {
    const code = readFileSync("lib/float-update.ts", "utf8");
    assert.doesNotMatch(code, /force|PATCH|DELETE|git\/refs|revertQaCommit|commitQaFiles/);
});

test("存鑰匙：舊式的、亂貼的、GitHub 不認得的都不存；認得才存", async () => {
    assert.match((await update.saveUpdateKey(`ghp_${"a".repeat(36)}`))!, /舊式/);
    assert.match((await update.saveUpdateKey("隨便"))!, /github_pat_/);
    assert.equal(calls.length, 0);
    web = { repo: { status: 401 } };
    assert.match((await update.saveUpdateKey(FAKE))!, /不認得/);
    assert.equal(update.hasUpdateKey(), false);
    web = {};
    assert.equal(await update.saveUpdateKey(` ${FAKE}\n`), null);
    assert.equal(kvGet(update.UPDATE_KEY_KEY), FAKE);
    const url = new URL(update.newKeyUrl());
    assert.deepEqual([url.hostname, url.searchParams.get("contents"), url.searchParams.get("target_name"), url.searchParams.get("workflows")], ["github.com", "write", "xiaoqing-float", "write"]);
    assert.equal(update.keyNeedsWorkflows(), false, "照新步驟建的不用再加開");
});

test("自己填倉庫：不是來源的 fork 不收；收了就查一次", async () => {
    process.env.NEXT_PUBLIC_FLOAT_REPO = "";
    assert.match((await update.saveUpdateRepo("小晴的倉庫"))!, /帳號\/倉庫名稱/);
    web = { repo: { status: 404 } }; assert.match((await update.saveUpdateRepo(FORK))!, /找不到/);
    web = { repo: { body: { id: 3, default_branch: "main" } } }; assert.equal(await update.saveUpdateRepo(FORK), update.SAY.notFork);
    assert.equal(update.updateRepo(), "");
    web = {}; assert.equal(await update.saveUpdateRepo(`https://github.com/${FORK}`), null);
    assert.equal(update.updateRepo(), FORK);
    assert.equal(update.updatePlace(), "top");
});

test("鑰匙不進備份（本機、雲端都不帶），本地資料工具、工坊的提示詞和工具都看不到", async () => {
    kvSet(update.UPDATE_KEY_KEY, FAKE);
    localStorage.setItem(update.UPDATE_KEY_KEY, FAKE); // 寫不進資料庫時會暫放在這
    await new Promise<void>(resolve => { const open = indexedDB.open("AiPhoneKvDB", 1); open.onupgradeneeded = () => open.result.createObjectStore("entries", { keyPath: "key" }); open.onsuccess = () => { const tx = open.result.transaction(["entries"], "readwrite"); tx.objectStore("entries").put({ key: update.UPDATE_KEY_KEY, value: FAKE }); tx.objectStore("entries").put({ key: "ai_phone_tts_x", value: "看得到的" }); tx.oncomplete = () => resolve(); }; });
    for (const options of [{ includeCloudCredentials: true }, { forCloud: true }]) {
        const { blob } = await createBackupBlob(["settings", "cache"], options);
        const zip = await JSZip.loadAsync(await blob.arrayBuffer());
        const all = (await Promise.all(Object.values(zip.files).filter(file => !file.dir).map(file => file.async("string")))).join("\n");
        assert.ok(all.includes("看得到的"), "真的有匯出東西");
        assert.ok(!all.includes(FAKE) && !all.includes(update.UPDATE_KEY_KEY));
    }
    for (const key of [update.UPDATE_KEY_KEY, update.UPDATE_STATE_KEY]) assert.ok(BACKUP_EXCLUDED_KV_KEYS.includes(key));
    for (const module of DATA_MODULES) for (const type of ["kv", "localStorage"]) {
        if (!module.sources.some(source => source.type === type)) continue;
        assert.ok(!JSON.stringify(await listLocalDataDirectory({ path: `/${module.id}/${type}`, limit: 200 })).includes(update.UPDATE_KEY_KEY), module.id);
        const read = await readLocalDataFile({ path: `/${module.id}/${type}/${update.UPDATE_KEY_KEY}.json` }).catch(error => String(error));
        assert.ok(!JSON.stringify(read ?? null).includes("FAKE"), module.id);
    }
    assert.ok(!JSON.stringify(await searchLocalDataRecords({ path: "/", query: "FAKE0nothing" })).includes(FAKE));
    const names = getQaTools().map(tool => tool.nativeName);
    assert.ok(!names.includes("sync_fork_with_upstream"), "存了這把，工坊的寫入工具也不會打開");
    assert.ok(!`${buildQaSystemPrompt("更新")}${buildQaToolsPrompt()}`.includes("FAKE0nothing"));
    calls = []; await listQaGithubCommits({ owner: "a", repo: "b", branch: "main" }, {}).catch(() => { });
    assert.ok(calls.every(call => call.auth === ""));
    localStorage.removeItem(update.UPDATE_KEY_KEY);
});

test("只有設定頁和這頁讀得到：組角色提示詞、角色工具的程式都沒有引用鑰匙", () => {
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    const hits: string[] = [];
    const walk = (dir: string) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const path = `${dir}/${entry.name}`; if (entry.isDirectory()) walk(path); else if (/\.tsx?$/.test(path) && /float-update"|float_update_key/.test(readFileSync(path, "utf8"))) hits.push(path); } };
    walk("lib"); walk("components");
    assert.deepEqual(hits.sort(), ["components/phone-settings-app.tsx", "components/settings/update-page.tsx", "lib/data-management/modules.ts", "lib/float-update.ts"]);
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const text = (node: any): string => node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(text).join("") : node.type?.name === "Say" ? node.props.children : text(node.props?.children);
test("畫面：先問備份，確定了才更新；去備份不會更新；衝突時說原封不動", async () => {
    await update.checkForUpdate();
    kvSet(update.UPDATE_KEY_KEY, FAKE);
    let backups = 0;
    const draw = mount("components/settings/update-page.tsx", "UpdatePage", { "@/lib/float-update": update, "@/components/ui/modal": { ConfirmDialog: "Confirm" } });
    const page = () => draw({ onOpenBackup: () => { backups++; } });
    const press = (label: string) => page().find(node => node.type === "button" && text(node) === label)!.props.onClick();
    assert.match(text(page()[0]), /新版 2027\.1\.2.*信可以寫得更長/);
    calls = []; press("更新");
    let dialog = page().find(node => node.type === "Confirm")!;
    dialog.props.extraAction.onClick();
    assert.deepEqual([backups, calls.length, page().some(node => node.type === "Confirm")], [1, 0, false]);
    web = { merge: { status: 409 } }; press("更新");
    dialog = page().find(node => node.type === "Confirm")!; dialog.props.onConfirm();
    assert.match(text(page()[0]), /更新中/);
    for (let i = 0; i < 20; i++) await tick();
    assert.match(text(page()[0]), /原封不動.*先別按/);
    assert.ok(page().some(node => node.type === "button" && text(node) === "更新"), "可以再試");
});

test("以前存的鑰匙：給一顆去加開權限，按過就收起來；更新時還是說沒開，就再出現", async () => {
    await update.checkForUpdate();
    kvSet(update.UPDATE_KEY_KEY, FAKE);
    const draw = mount("components/settings/update-page.tsx", "UpdatePage", { "@/lib/float-update": update, "@/components/ui/modal": { ConfirmDialog: "Confirm" } });
    const section = () => { const node = draw({ onOpenBackup() {} }).find(item => item.type?.name === "KeySection")!; return mount("components/settings/update-page.tsx", "KeySection", { "@/lib/float-update": update, "@/components/ui/modal": { ConfirmDialog: "Confirm" } })(node.props); };
    const open = () => section().find(node => node.type === "a" && text(node) === "去加開權限");
    assert.equal(open()!.props.href, "https://github.com/settings/personal-access-tokens");
    open()!.props.onClick(); assert.equal(open(), undefined);
    web = { merge: { status: 422, body: { message: "refusing to update workflow without `workflow` scope" } } };
    draw({ onOpenBackup() {} }).find(node => node.type === "button" && text(node) === "更新")!.props.onClick();
    draw({ onOpenBackup() {} }).find(node => node.type === "Confirm")!.props.onConfirm();
    for (let i = 0; i < 20; i++) await tick();
    assert.ok(open());
});
