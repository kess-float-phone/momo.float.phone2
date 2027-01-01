// 覆核關卡（check-review）：PR 說明要有固定幾行；改到測試答案、快照、驗收程式、GitHub 流程的，要另一個帳號按同意才過。
// 一定跑 main 上的這一份，不跑 PR 自己帶的；只讀差異，不執行 PR 的程式。
// 只新增測試自動通過。同意之後又改了這些檔，要再同意一次；只是併了最新 main 不用。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const REVIEWERS = ["kess-float-phone", "Evan-ClaudeDuet"];
export const LINES = ["找過哪些現有功能", "沿用或擴充了什麼", "影響哪些功能", "移除了哪些舊程式", "沒驗證的"];
export const WHY = "改到測試或驗收的理由";
const MARK = "<!-- check-review -->";

/** PR 說明少了哪幾行（有標題但後面空白也算少） */
export function missingLines(body, need) {
  const lines = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/), bare = line => line.replace(/^[\s>*#-]+|\*\*/g, "");
  const label = line => [...LINES, WHY].find(name => new RegExp(`^${name}\\s*[：:]`).test(bare(line)));
  return need.filter(name => {
    const at = lines.findIndex(line => label(line) === name);
    if (at < 0) return true;
    const end = lines.findIndex((line, i) => i > at && (label(line) || /^(?:#|---)/.test(line)));
    return ![bare(lines[at]).replace(/^[^：:]*[：:]/, ""), ...lines.slice(at + 1, end < 0 ? undefined : end).map(bare)].join("").trim();
  });
}

const isTest = file => /^tests\//.test(file) || /^scripts\/qa\/prompt-(?:health|scenes|sites|dump)/.test(file) || /^scripts\/qa\/(?:memory-exam\.test|memory-sim)\.ts$/.test(file);
const isCheck = file => /^(?:scripts\/qa\/|scripts\/check-|\.github\/|tsconfig[^/]*\.json$|next\.config\.)/.test(file);
const IMPORT = /^\s*import\b[^"']*["']([^"']+)["']/;
const names = line => line.match(/[\w$]+/g) ?? [];
/** 加進去就會讓測試少跑的寫法 */
const WEAKENS = /\b(?:test|it|describe)\.(?:skip|todo|only)\b|\b(?:skip|todo|only)\s*:\s*(?:true|["'`])|\bt\.(?:skip|todo)\(|process\.exit\(|^\s*return;/;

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
  if (added.some(line => WEAKENS.test(line))) return "加了會跳過測試的寫法";
  if (status === "A") return null;
  const lost = removed.filter(line => line.trim()).filter(line => {
    const from = line.match(IMPORT)?.[1];
    return !from || !added.some(next => next.match(IMPORT)?.[1] === from && names(line).every(name => names(next).includes(name)));
  });
  return lost.length ? "改了既有的答案" : null;
}

/** 誰的同意還算數：別的帳號按的、是他最後的意見、同意之後這些檔沒再變 */
export function approval({ author, reviews, same, reviewers = REVIEWERS }) {
  const lower = name => (name ?? "").toLowerCase(), last = new Map();
  for (const one of reviews) if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(one.state)) last.set(lower(one.user?.login), one);
  const counted = [...last.values()].filter(one => lower(one.user?.login) !== lower(author) && reviewers.some(name => lower(name) === lower(one.user?.login)));
  if (counted.some(one => one.state === "CHANGES_REQUESTED")) return { ok: false, why: "覆核的人要求修改" };
  const yes = counted.filter(one => one.state === "APPROVED"), good = yes.find(one => same(one.commit_id));
  if (good) return { ok: true, by: good.user.login };
  return yes.length ? { ok: false, why: "同意之後又改了這些檔，只要看新的差異再同意一次", since: yes.at(-1).commit_id } : { ok: false, why: `等另一個帳號覆核（${reviewers.filter(name => lower(name) !== lower(author)).join("、")}）` };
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
/** 這些檔「改了什麼」的指紋：行號不算，併了 main 也不會變 */
export function fingerprint(main, head, files, cwd) {
  const base = git(["merge-base", main, head], cwd).trim();
  return createHash("sha256").update(files.map(file => `${file}\n${git(["diff", "--no-renames", "-U0", base, head, "--", file], cwd).split("\n").filter(line => !/^(?:index |@@ )/.test(line)).join("\n")}`).join("\n")).digest("hex");
}

export function judge({ body, author, flagged, reviews, same }) {
  const problems = [], lost = missingLines(body, flagged.length ? [...LINES, WHY] : LINES);
  if (lost.length) problems.push(`PR 說明少了：${lost.join("、")}（沒有就寫「無」）`);
  const said = flagged.length ? approval({ author, reviews, same }) : { ok: true };
  if (!said.ok) problems.push(said.why);
  return { problems, said };
}

export function comment({ problems, said, flagged, diffs, repo, head }) {
  const cut = text => text.length > 3000 ? `${text.slice(0, 3000)}\n…（太長，其餘看 Files changed）` : text, fence = text => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1)));
  let room = 45_000;
  return [MARK, problems.length ? "### 覆核：還不能合併" : "### 覆核：通過", ...problems.map(one => `- ${one}`), ...(said.by ? [`- ${said.by} 已同意`] : []),
    ...(said.since ? [`- 只看新的差異：https://github.com/${repo}/compare/${said.since.slice(0, 12)}...${head.slice(0, 12)}`] : []),
    ...(flagged.length ? ["", `**改到測試答案或驗收的檔（${flagged.length}）**`, ...flagged.map(({ path, why }) => `- \`${path}\`：${why}`),
      ...flagged.map(({ path }) => { const text = cut(diffs(path)), mark = fence(text); if ((room -= text.length) < 0) return ""; return `\n<details><summary>${path} 前後差異</summary>\n\n${mark}diff\n${text}\n${mark}\n</details>`; })] : ["", "沒有改到既有的測試答案、驗收程式或 GitHub 流程。"])].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY, number = process.env.PR, main = process.env.MAIN ?? "origin/main";
  const api = async (path, init = {}) => {
    const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, { ...init, headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(`GitHub ${path}：${res.status} ${await res.text()}`);
    return res.json();
  };
  const every = async path => { const out = []; for (let page = 1; ; page++) { const got = await api(`${path}?per_page=100&page=${page}`); out.push(...got); if (got.length < 100) return out; } };
  // 說明和同意都重新讀，重跑這一關時才看得到最新的
  const pr = await api(`pulls/${number}`), head = pr.head.sha;
  git(["fetch", "--no-tags", "origin", head]);
  const base = git(["merge-base", main, head]).trim();
  const flagged = changedFiles(base, head).map(file => ({ path: file.path, from: file.from, why: needsReview(file) })).filter(file => file.why);
  const files = [...new Set(flagged.flatMap(file => [file.path, file.from]))].sort();
  const same = commit => { if (commit === head) return true; try { git(["fetch", "--no-tags", "origin", commit]); return fingerprint(main, commit, files) === fingerprint(main, head, files); } catch { return false; } };
  const result = judge({ body: pr.body, author: pr.user.login, flagged, reviews: await every(`pulls/${number}/reviews`), same });
  const text = comment({ ...result, flagged, repo, head, diffs: path => git(["diff", "-M", base, head, "--", path, ...flagged.filter(file => file.path === path).map(file => file.from)]) });
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (!process.env.DRY) try {
    const old = (await every(`issues/${number}/comments`)).find(one => one.user?.type === "Bot" && one.body?.startsWith(MARK));
    if (!old) await api(`issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body: text }) });
    else if (old.body !== text) await api(`issues/comments/${old.id}`, { method: "PATCH", body: JSON.stringify({ body: text }) });
  } catch (error) { console.log(`留言沒貼上：${error.message}`); }
  process.exit(result.problems.length ? 1 : 0);
}
