// 覆核關卡（check-review）：PR 說明要有固定幾行；每個 PR 都要另一個 GitHub 帳號覆核通過，改到測試答案、快照、驗收程式、GitHub 流程的還要寫理由。
// 覆核的帳號要在 REVIEWERS 裡，而且沒開這個 PR、沒寫過裡面的提交、沒推過會改變內容的東西。帳號由 GitHub 記錄，不看留言自己填的。
// 在 GitHub 按一次 Approve 並寫看了什麼，main 的「要有人核可」和這一關會一起過；照格式留言只過這一關。
// 一定跑 main 上的這一份，不跑 PR 自己帶的；只讀差異，不執行 PR 的程式。
// 覆核之後又改了東西要再覆核一次；只是併了最新 main、只改 docs 的說明，這一關不用（GitHub 自己的「舊核可失效」比較嚴，照它的）。
// 擋不住的：同一個人或同一個 AI 登入兩個帳號、沒看就按通過，程式看不出來。能寫入倉庫的人也能在自己的分支加流程，冒充 github-actions 寫狀態，
// 所以 main 一定要同時開 GitHub 的「要另一個帳號核可」，不能只靠這一關。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { onlyAddsTests } from "./code.mjs";

/** 倉庫是公開的，誰都能留言；只認這兩個帳號的覆核：審查端、負責人的管理帳號。開發端的帳號禁止加進來 */
export const REVIEWERS = ["Rafayel-Phone", "kess-float-phone"];
export const FORM = ["覆核結果：通過（或「要改」）", "覆核的提交：完整 40 碼", "看了什麼：逐項寫看過的檔和判斷的依據"];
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
  if (status === "A") return code && /\b(?:test|it|describe)\.(?:skip|todo|only)\b|\b(?:skip|todo|only)\s*:\s*(?:true|["'`])|\bt\.(?:skip|todo)\(|process\.exit\(/.test(after) ? "加了會跳過測試的寫法" : null;
  if (/prompt-sites\.txt$/.test(path) && !removed.some(line => line.trim()) && !added.some(line => line.includes("沒測"))) return null;
  return code && onlyAddsTests(path, before, after) ? null : "動到既有的測試或答案";
}

const SESSION = /\bsession_\w+/g, lower = name => name?.toLowerCase();
/** 做這次修改的帳號：開 PR 的、寫提交的、推過東西的。只是併最新 main（內容沒變）不算。changed(before, after)：這次推送有沒有改變 PR 的內容 */
export function makersOf({ pr, commits, pushes, changed }) {
  const wrote = commits.filter(one => one.parents.length < 2).flatMap(one => [one.author?.login, one.committer?.login]);
  const pushed = pushes.filter(one => REVIEWERS.some(name => lower(name) === lower(one.actor?.login)) && changed(one.before, one.after)).map(one => one.actor.login);
  return [...new Set([pr.user?.login, ...wrote, ...pushed].filter(Boolean))];
}
/** 讀一則覆核：GitHub 正式的 Review（有 state），或照格式寫的留言；不是就回 null。正式的以 GitHub 記的提交為準，不看內文填的 */
export function readReview({ body, user, state, commit_id, submitted_at, created_at, updated_at }) {
  if (user?.type === "Bot" || !REVIEWERS.some(name => lower(name) === lower(user?.login))) return null;
  const text = (body ?? "").replace(/<!--[\s\S]*?-->/g, ""), line = name => text.match(new RegExp(`^[\\s>*#-]*${name}[*\\s]*[：:][*\\s]*(.*)$`, "m"))?.[1].trim() ?? "", result = line("覆核結果");
  if (state ? !/^(?:APPROVED|CHANGES_REQUESTED|DISMISSED)$/i.test(state) : !/^(?:通過|要改)/.test(result)) return null;
  const at = text.search(/^[\s>*#-]*看了什麼[*\s]*[：:]/m), plain = state && !/^[\s>*#-]*覆核(?:結果|端|的提交|的工作階段)[*\s]*[：:]/m.test(text) ? text : "";
  return { by: user.login, formal: Boolean(state), at: submitted_at ?? created_at ?? "", pass: (!state || /^APPROVED$/i.test(state)) && !result.startsWith("要改"),
    // 能寫入倉庫的人都改得到別人的留言，改過的不算；被撤掉的核可也不算，不會退回更早的那一次
    gone: state ? /^DISMISSED$/i.test(state) && "核可已經失效（被撤掉，或之後又推了東西），要再核可一次" : created_at !== updated_at && "覆核留言被改過，請覆核的人重新留一則",
    commit: state ? commit_id : line("覆核的提交").match(/\b[0-9a-f]{40}\b/)?.[0], session: line("(?:覆核端|覆核的工作階段)").match(SESSION)?.[0],
    seen: (at < 0 ? plain : text.slice(at).replace(/^[^：:]*[：:]/, "").split(/^---/m)[0]).replace(/[*\s]/g, "").replace(FORM[2].replace(/^.*：/, ""), "") };
}
/** 覆核還算不算數：每個帳號只看最後一次；有人說要改就擋（正式的「要改」不能用留言解除），要有一個沒參與修改的帳號看過現在這一版並寫了看什麼。made：這個 PR 的提交和說明全文 */
export function approval({ makers, reviews, comments, made, same }) {
  const all = [...comments, ...reviews].map(readReview).filter(Boolean).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0).reverse();
  const latest = list => list.filter((one, i) => list.findIndex(other => lower(other.by) === lower(one.by)) === i), outside = list => list.filter(one => !makers.some(name => lower(name) === lower(one.by)));
  const last = latest(all), others = outside(last), formal = outside(latest(all.filter(one => one.formal)));
  if (!makers.length) return { ok: false, why: "查不到這個 PR 是誰做的，不能判斷覆核的是不是另一個帳號" };
  if (!others.length) return { ok: false, why: last.length ? `${last[0].by} 參與過這次修改，不能自己過自己的，要另一個 GitHub 帳號覆核` : "等另一個 GitHub 帳號覆核" };
  if ([...others, ...formal].some(one => !one.gone && !one.pass)) return { ok: false, why: "覆核結果是「要改」，改好後請同一個帳號再覆核一次" };
  const said = others.map(one => {
    const lost = [["commit", "覆核的提交"], ["seen", "看了什麼"]].filter(([key]) => !one[key]).map(([, name]) => name);
    if (one.gone) return { ok: false, why: one.gone };
    if (lost.length) return { ok: false, why: `覆核少了：${lost.join("、")}` };
    if (one.session && (made.match(SESSION) ?? []).includes(one.session)) return { ok: false, why: "覆核的工作階段做過這次修改，不能自己過自己的" };
    return same(one.commit) ? { ok: true, by: one.by } : { ok: false, why: "覆核之後又改了，只要看新的差異再覆核一次", since: one.commit };
  });
  return said.find(one => one.ok) ?? said[0];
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

export function judge({ body, flagged, ...who }) {
  const problems = [], lost = missingLines(body, flagged.length ? [...LINES, WHY] : LINES);
  if (lost.length) problems.push(`PR 說明少了：${lost.join("、")}（沒有就寫「無」）`);
  const said = approval(who);
  if (!said.ok) problems.push(said.why);
  return { problems, said };
}

export function comment({ problems, said, flagged, diffs, repo, head }) {
  const cut = text => text.length > 3000 ? `${text.slice(0, 3000)}\n…（太長，其餘看 Files changed）` : text, fence = text => "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1)));
  let room = 45_000;
  return [MARK, problems.length ? "### 覆核：還不能合併" : "### 覆核：通過", ...problems.map(one => `- ${one}`), ...(said.by ? [`- 覆核的帳號：${said.by}`] : []),
    ...(!said.ok ? ["", `能覆核的帳號：${REVIEWERS.join("、")}（參與過這次修改的不算）。到 Files changed 按 Review changes → Approve，內容寫看過的檔和判斷的依據，GitHub 的核可和這一關會一起過。`, "", "也可以照這個格式留言，但只過這一關：", "```", ...FORM, "```"] : []),
    ...(said.since ? [`- 只看新的差異：https://github.com/${repo}/compare/${said.since.slice(0, 12)}...${head.slice(0, 12)}`] : []),
    ...(flagged.length ? ["", `**改到測試答案或驗收的檔（${flagged.length}）**`, ...flagged.map(({ path, why }) => `- \`${path}\`：${why}`),
      ...flagged.map(({ path }) => { const text = cut(diffs(path)), mark = fence(text); if ((room -= text.length) < 0) return ""; return `\n<details><summary>${path} 前後差異</summary>\n\n${mark}diff\n${text}\n${mark}\n</details>`; })] : ["", "沒有改到既有的測試答案、驗收程式或 GitHub 流程。"])].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY, main = process.env.MAIN ?? "origin/main";
  const call = async (url, init = {}) => {
    const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: "application/vnd.github+json" } });
    if (!res.ok) throw new Error(`GitHub ${url}：${res.status} ${await res.text()}`);
    return res;
  };
  const api = async (path, init) => (await call(`https://api.github.com/repos/${repo}/${path}`, init)).json();
  /** 一頁一頁讀完；推送紀錄沒有頁碼，所以都照 GitHub 給的下一頁走 */
  const every = async (path, out = []) => {
    for (let next = `https://api.github.com/repos/${repo}/${path}${path.includes("?") ? "&" : "?"}per_page=100`; next;) { const res = await call(next); out.push(...await res.json()); next = res.headers.get("link")?.match(/<([^>]+)>; rel="next"/)?.[1]; }
    return out;
  };
  // 從別人的複本開的 PR，事件裡沒有編號，用提交去找
  const number = process.env.PR || (await api(`commits/${process.env.SHA}/pulls`)).find(one => one.state === "open" && one.head.sha === process.env.SHA)?.number;
  if (!number) { console.log("這個提交沒有開著的 PR，或已經有更新的提交"); process.exit(0); }
  // 說明和覆核留言都重新讀，重跑這一關時才看得到最新的
  const pr = await api(`pulls/${number}`), head = pr.head.sha;
  /** 先寫「還在看」，中途壞掉就停在這裡，不會留著舊的通過 */
  const mark = (state, description) => process.env.DRY || api(`statuses/${head}`, { method: "POST", body: JSON.stringify({ state, context: "check-review", description: [...description].slice(0, 130).join(""), target_url: process.env.RUN }) });
  await mark("pending", "正在看這個 PR 的說明和覆核");
  git(["fetch", "--no-tags", "origin", head]);
  const base = git(["merge-base", main, head]).trim();
  const flagged = changedFiles(base, head).map(file => ({ path: file.path, from: file.from, why: needsReview(file) })).filter(file => file.why);
  const made = `${git(["log", "--format=%B", `${base}..${head}`])}\n${pr.body ?? ""}`;
  /** 兩個提交「改了什麼」一不一樣；讀不到就當作不一樣 */
  const alike = (a, b) => { if (a === b) return true; try { git(["fetch", "--no-tags", "origin", a, b]); return fingerprint(main, a) === fingerprint(main, b); } catch { return false; } };
  // 分支推送紀錄只有 GitHub 寫得進去；提交上的作者可以自己填，所以兩種都看。只讀得到這個倉庫的，從別人的複本開的就只看開 PR 的和提交
  const pushes = pr.head.repo?.full_name === repo ? await every(`activity?ref=${encodeURIComponent(`refs/heads/${pr.head.ref}`)}`) : [];
  const makers = makersOf({ pr, commits: await every(`pulls/${number}/commits`), pushes, changed: (before, after) => !alike(/^0+$/.test(before) ? base : before, after) });
  const result = judge({ body: pr.body, flagged, makers, reviews: await every(`pulls/${number}/reviews`), comments: await every(`issues/${number}/comments`), made, same: commit => alike(commit, head) });
  const text = comment({ ...result, flagged, repo, head, diffs: path => git(["diff", "-M", base, head, "--", path, ...flagged.filter(file => file.path === path).map(file => file.from)]) });
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (!process.env.DRY) try {
    const old = (await every(`issues/${number}/comments`)).find(one => one.user?.type === "Bot" && one.body?.startsWith(MARK));
    if (!old) await api(`issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body: text }) });
    else if (old.body !== text) await api(`issues/comments/${old.id}`, { method: "PATCH", body: JSON.stringify({ body: text }) });
  } catch (error) { console.log(`留言沒貼上：${error.message}`); }
  await mark(result.problems.length ? "failure" : "success", result.problems.join("；") || `覆核通過：${result.said.by}`);
  process.exit(process.env.DRY && result.problems.length ? 1 : 0);
}
