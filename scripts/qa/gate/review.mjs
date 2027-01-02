// 改動檢查：PR 標題、說明、分支名有沒有寫齊、有沒有私人資料；標出一定要獨立審查仔細看的檔（既有測試答案、快照、例外清單、驗收程式、GitHub 流程、換掉的禁令）。
// 只讀，不核准、不寫任何東西到 GitHub：核准和 check-review 由 Kess Engineering App 簽，main 的 Ruleset 只認它。
//   node scripts/qa/gate/review.mjs --base HEAD^1 --pr 編號       check-all 用
//   node scripts/qa/gate/review.mjs --verify-local [--pr 編號]    本機或審查的人用，連這次新增的內容一起查，只印一份 JSON
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { onlyAddsTests, weakenings } from "./code.mjs";
import { changes, check as checkPrivacy, checkWords, mask } from "./privacy.mjs";

export const LINES = ["找過哪些現有功能", "沿用或擴充了什麼", "影響哪些功能", "移除了哪些舊程式", "沒驗證的"];
export const WHY = "改到測試或驗收的理由";
/** 更新內容那一行由 news.mjs 看；這裡只要認得它是另一行，不能算成上一行的內容 */
export const SEEN = "使用者看得到的改變";

/** PR 說明少了哪幾行（有標題但後面空白也算少） */
export function missingLines(body, need) {
  const lines = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/), bare = line => line.replace(/^[\s>*#-]+|\*\*/g, "");
  const label = line => [...LINES, SEEN, WHY].find(name => new RegExp(`^${name}\\s*[：:]`).test(bare(line)));
  return need.filter(name => {
    const at = lines.findIndex(line => label(line) === name);
    if (at < 0) return true;
    const end = lines.findIndex((line, i) => i > at && (label(line) || /^(?:#|---)/.test(line)));
    return ![bare(lines[at]).replace(/^[^：:]*[：:]/, ""), ...lines.slice(at + 1, end < 0 ? undefined : end).map(bare)].join("").trim();
  });
}

const isTest = file => /^tests\//.test(file) || /^scripts\/qa\/prompt-(?:health|scenes|sites|dump)/.test(file) || /^scripts\/qa\/(?:memory-exam\.test|memory-sim)\.ts$/.test(file);
const isCheck = file => /^(?:scripts\/qa\/|scripts\/check-|\.github\/|tsconfig[^/]*\.json$|next\.config\.)|-allowlist\.json$/.test(file);
/** 清單只變少（改掉舊的）不算降低標準 */
export function onlyShrinks(before, after) {
  if (typeof before === "number" && typeof after === "number") return after <= before;
  if (Array.isArray(before) && Array.isArray(after)) { const had = before.map(one => JSON.stringify(one)); return after.every(one => had.includes(JSON.stringify(one))); }
  if (before && after && typeof before === "object" && typeof after === "object" && !Array.isArray(before) && !Array.isArray(after)) return Object.keys(after).every(key => key in before && onlyShrinks(before[key], after[key]));
  return before === after;
}
/** package.json 裡跑測試、打包、檢查的指令有沒有動 */
const scriptsOf = text => { try { return JSON.stringify(JSON.parse(text).scripts ?? {}); } catch { return text; } };
const bans = text => (text ?? "").split(/^## /m).find(part => part.startsWith("換掉的禁令")) ?? "";

/** 一個檔需不需要覆核；回原因，不用就回 null。file：{ path, from, status, removed, added, before, after } */
export function needsReview({ path, from = path, status, removed = [], added = [], before = "", after = "" }) {
  if (path === "package.json") return scriptsOf(before) !== scriptsOf(after) ? "改了測試或打包的指令" : null;
  if (path === "docs/decisions.md") return bans(before) !== bans(after) ? "記了換掉的禁令" : null;
  const test = isTest(path) || isTest(from), check = isCheck(path) || isCheck(from);
  if (!test && !check) return null;
  if (status === "D") return test ? "刪了測試" : "刪了驗收程式或流程";
  if (status === "R" && !removed.length && !added.length) return "搬了測試或驗收程式";
  if (!test) {
    if (/-allowlist\.json$/.test(path) && status === "M") { try { if (onlyShrinks(JSON.parse(before), JSON.parse(after))) return null; } catch { /* 讀不懂就要看 */ } return "放寬了例外清單"; }
    return path.startsWith(".github/") ? "改了 GitHub 流程" : "改了驗收程式";
  }
  const code = /\.[cm]?tsx?$/.test(path);
  if (status === "A") return code && (weakenings(path, after).length || /process\.exit\(/.test(after)) ? "加了會跳過測試的寫法" : null;
  if (/prompt-sites\.txt$/.test(path) && !removed.some(line => line.trim()) && !added.some(line => line.includes("沒測"))) return null;
  return code && onlyAddsTests(path, before, after) ? null : "動到既有的測試或答案";
}

export const git = (args, cwd) => { const run = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 29 }); if (run.status !== 0) throw new Error(`git ${args.join(" ")}：${run.stderr}`); return run.stdout; };
export function changedFiles(base, head, cwd) {
  const show = (ref, file) => { const run = spawnSync("git", ["show", `${ref}:${file}`], { cwd, encoding: "utf8", maxBuffer: 1 << 28 }); return run.status === 0 ? run.stdout : ""; };
  return git(["diff", "--name-status", "-z", "-M", base, head], cwd).split("\0").filter(Boolean).reduce((out, part) => {
    const open = out.at(-1);
    if (open && open.want) { open.names.push(part); open.want--; } else out.push({ status: part[0], names: [], want: /^[RC]/.test(part) ? 2 : 1 });
    return out;
  }, []).map(({ status, names }) => {
    const path = names.at(-1), from = names[0], care = isTest(path) || isTest(from) || isCheck(path) || isCheck(from) || ["package.json", "docs/decisions.md"].includes(path);
    if (!care) return { path, from, status };
    const body = git(["diff", "-M", "-U0", base, head, "--", ...new Set(names)], cwd).split("\n").filter(line => !/^(?:---|\+\+\+) /.test(line));
    return { path, from, status, removed: body.filter(line => line[0] === "-").map(line => line.slice(1)), added: body.filter(line => line[0] === "+").map(line => line.slice(1)), before: show(base, from), after: show(head, path) };
  });
}
/** 整個 PR「改了什麼」的指紋：行號不算，併了 main 也不會變；docs 的說明不算，決策紀錄要算 */
export function fingerprint(main, head, cwd) {
  const base = git(["merge-base", main, head], cwd).trim(), files = git(["diff", "--no-renames", "--name-only", "-z", base, head], cwd).split("\0").filter(file => file && (!/^docs\/.*\.md$/.test(file) || file === "docs/decisions.md"));
  const text = files.length ? git(["diff", "--no-renames", "--binary", "-U0", base, head, "--", ...files], cwd) : "";
  return createHash("sha256").update(text.split("\n").filter(line => !/^(?:index |@@ )/.test(line)).join("\n")).digest("hex");
}

export function judge({ title, branch, body, flagged }) {
  const problems = checkWords({ title, branch, body }).map(one => `${one}，換成虛構的（倉庫是公開的）`), lost = missingLines(body, flagged.length ? [...LINES, WHY] : LINES);
  if (lost.length) problems.push(`PR 說明少了：${lost.join("、")}（沒有就寫「無」）`);
  return problems;
}

export function report({ problems, flagged, pr }) {
  return ["### 改動檢查", problems.length ? "**擋下**" : pr ? "PR 說明寫齊了" : "沒有指定 PR，說明沒有查", ...problems.map(one => `- ${one}`), ...(problems.length && pr ? ["", "改好 PR 標題或說明就會自動重跑。"] : []),
    "", flagged.length ? `**高風險，獨立審查要逐檔看前後差異（${flagged.length}）**` : "沒有改到既有的測試答案、驗收程式或 GitHub 流程。", ...flagged.map(({ path, why }) => `- \`${path}\`：${why}`)].join("\n");
}

/** 這次（併好的 HEAD）跟 base 比；pr 是 GitHub 給的那一份，沒有就只看差異 */
export function inspect({ base, pr, local = false, cwd }) {
  const from = git(["merge-base", base, "HEAD"], cwd).trim(), head = git(["rev-parse", "HEAD"], cwd).trim();
  const files = changedFiles(from, head, cwd), order = [...files.filter(file => file.status !== "D"), ...files.filter(file => file.status === "D")];
  // 名字不能公開的檔用「第幾個」代替，編號跟隱私檢查的一樣：它不看刪掉的，所以刪掉的排最後
  const flagged = files.map(file => ({ path: mask(file.path, `這次的第 ${order.indexOf(file) + 1} 個檔`), why: needsReview(file) })).filter(file => file.why);
  const problems = [...(local && pr && pr.head.sha !== head ? [`現在簽出的不是 PR ${pr.number} 的最新提交 ${pr.head.sha}，先切過去再查`] : []), ...(pr ? judge({ title: pr.title, branch: pr.head.ref, body: pr.body, flagged }) : []), ...(local ? checkPrivacy(changes(from, cwd)) : [])];
  return { base: from, head, fingerprint: fingerprint(from, head, cwd), pr: pr?.number ?? null, highRisk: flagged.length > 0, flagged, problems, ok: !problems.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; }, local = process.argv.includes("--verify-local"), number = arg("--pr");
  let pr;
  if (number) {
    // 每次重新讀，改過說明再跑才看得到最新的。公開倉庫不用鑰匙也讀得到
    const repo = process.env.GITHUB_REPOSITORY ?? git(["remote", "get-url", "origin"]).trim().match(/github\.com[:/](.+?)(?:\.git)?$/)?.[1], token = process.env.GH_TOKEN;
    const res = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}`, { headers: { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
    if (!res.ok) throw new Error(`讀不到 PR ${number}：${res.status}`);
    pr = await res.json();
  }
  const result = inspect({ base: arg("--base") ?? "origin/main", pr, local });
  console.log(local ? JSON.stringify(result, null, 2) : report(result));
  if (!local && process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report(result)}\n`);
  process.exitCode = result.ok ? 0 : 1;
}
