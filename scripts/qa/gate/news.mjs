// 更新內容檢查：改到使用者看得到的東西，卻沒在 data/whats-new.json 加新的一版，就擋下。
// 程式看不出一個改動使用者看不看得到，所以會跑進 App 的檔都算；真的只是內部整理，在 PR 說明寫一行「使用者看得到的改變：無（原因）」。
//   node scripts/qa/gate/news.mjs --base 放 main 的資料夾      環境變數：GITHUB_REPOSITORY、PR、GH_TOKEN
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cssMeaning, meaning } from "./code.mjs";
import { SEEN } from "./review.mjs";

export const NEWS = "data/whats-new.json";
const SHIPS = /^(?:(?:app|components|lib|styles|public|data|supabase)\/|(?:middleware\.ts|next\.config\.mjs)$)/;
const CODE = /\.(?:[cm]?[jt]sx?|css)$/;
/** 只改註解、排版不算 */
const plain = (file, text) => (file.endsWith(".css") ? cssMeaning(text) : meaning(file, text));

/** files：[{ path, before, after }]，新增或刪掉的那一邊是空字串 */
export function visible(files) {
  return files.filter(({ path: file, before, after }) => SHIPS.test(file) && file !== NEWS && (!CODE.test(file) || !before || !after || plain(file, before) !== plain(file, after))).map(file => file.path);
}
const numbers = version => String(version).split(/[.-]/).map(Number);
export function newer(a, b) {
  const left = numbers(a), right = numbers(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) > (right[i] || 0);
  return false;
}
/** 跟 lib/float-update.ts 的 readWhatsNew 同一個格式：不符的版本在 App 裡會整版消失 */
export const VERSION = /^[\d.-]{1,20}$/;
const realDate = date => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
const entries = text => { try { const list = JSON.parse(text || "[]"); return Array.isArray(list) ? list : null; } catch { return null; } };
const said = entry => entry.lines.some(line => line.trim());
/** 更新內容檔哪裡不合格；合格回空字串。舊的那幾版可以沒有日期，這次多出來的版本一定要有 */
export function broken(before, after) {
  const list = after ? entries(after) : null, old = entries(before) ?? [];
  if (!list) return "不是看得懂的 JSON 陣列";
  const seen = new Set();
  for (const [i, entry] of list.entries()) {
    const at = `第 ${i + 1} 版`;
    if (typeof entry?.version !== "string" || !VERSION.test(entry.version)) return `${at}的版本號不合格（只能是數字、點、橫線組成的字串）`;
    if (!Array.isArray(entry.lines) || !entry.lines.every(line => typeof line === "string")) return `${at}的內容要是一串文字`;
    if (entry.date !== undefined && !realDate(entry.date)) return `${at}的日期不是真的日期（YYYY-MM-DD）`;
    if (seen.has(entry.version)) return `版本號 ${entry.version} 重複`;
    seen.add(entry.version);
    if (old.some(one => one?.version === entry.version)) continue;
    if (entry.date === undefined) return `${at}是新的版本，要寫日期`;
    if (!said(entry)) return `${at}是新的版本，沒有內容`;
    if (!old.every(one => newer(entry.version, one?.version))) return `${at}的版本號沒有比 main 新`;
  }
  return "";
}
/** 最上面要是實際多出來的一版：main 原有的版本都還在它下面，內容不是照抄舊的 */
export function wrote(before, after) {
  if (broken(before, after)) return false;
  const old = entries(before) ?? [], [top, ...rest] = entries(after);
  return Boolean(top && realDate(top.date) && said(top) && old.every(one => newer(top.version, one.version) && rest.some(kept => kept.version === one.version) && JSON.stringify(one.lines) !== JSON.stringify(top.lines)));
}
/** 畫面上當一般文字的那幾行：程式碼區塊和 HTML 註解裡的不算 */
function prose(body) {
  const out = [];
  let fence = "", comment = false;
  for (let line of body.split(/\r?\n/)) {
    if (fence) { if (new RegExp(`^[\\s>]*${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = ""; continue; }
    if (comment) { const end = line.indexOf("-->"); if (end < 0) continue; line = line.slice(end + 3); comment = false; }
    line = line.replace(/<!--[\s\S]*?-->/g, "");
    const open = line.indexOf("<!--");
    if (open >= 0) { line = line.slice(0, open); comment = true; }
    const mark = line.match(/^[\s>*+-]*(`{3,}(?=[^`]*$)|~{3,})/)?.[1];
    if (mark) fence = mark; else out.push(line);
  }
  return out;
}
/** PR 說明同一行寫了「無」而且有實際原因 */
export function excused(body) {
  // 開頭超過三格空白是程式碼區塊
  const label = new RegExp(`^ {0,3}(?:[>*#-][ \\t>*#-]*)?${SEEN}[* \\t]*[：:][* \\t]*(.*)$`);
  const value = prose(body ?? "").map(line => line.match(label)?.[1]).find(found => found !== undefined) ?? "";
  const count = pattern => value.match(pattern)?.length ?? 0;
  if (count(/[（(]/g) !== count(/[）)]/g)) return false;
  const found = value.match(/^無\s*(?:[（(](.*)[）)]|[，,：:](.*))/), reason = (found?.[1] ?? found?.[2] ?? "").replace(/[^\p{L}\p{N}]/gu, "");
  return [...reason].length >= 2 && reason !== "原因";
}
export async function verdict({ files, before, after, readBody }) {
  const bad = before === after ? "" : broken(before, after);
  if (bad) return { ok: false, why: `${NEWS} 格式不對：${bad}` };
  const seen = visible(files);
  if (!seen.length) return { ok: true, why: "沒有改到會跑進 App 的檔" };
  if (wrote(before, after)) return { ok: true, why: "寫了更新內容" };
  if (excused(await readBody())) return { ok: true, why: "PR 說明寫明使用者看不到改變" };
  return { ok: false, why: `改到使用者看得到的東西，卻沒寫更新內容。在 ${NEWS} 最上面新增一版（版本比 main 新、寫日期、用白話）；只是內部整理的話，在 PR 說明同一行寫「使用者看得到的改變：無（實際原因）」，存檔後會自動重跑`, files: seen };
}

const git = args => { const run = spawnSync("git", ["-c", "core.quotepath=off", ...args], { encoding: "utf8", maxBuffer: 1 << 28 }); if (run.status !== 0) throw new Error(run.stderr); return run.stdout; };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[process.argv.indexOf("--base") + 1], read = (root, file) => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch { return ""; } };
  const names = git(["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"]).split("\0").filter(Boolean);
  // 一定現讀：事件裡帶的那份說明，重跑時還是舊的
  const readBody = async () => {
    const reply = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/pulls/${process.env.PR}`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: "application/vnd.github+json" } });
    if (!reply.ok) throw new Error(`讀不到 PR 說明（${reply.status}）`);
    return (await reply.json()).body;
  };
  const result = await verdict({ files: names.map(file => ({ path: file, before: read(base, file), after: read(".", file) })), before: read(base, NEWS), after: read(".", NEWS), readBody });
  const text = [`### 更新內容`, `${result.ok ? "" : "**擋下** "}${result.why}`, ...(result.files ?? []).slice(0, 20).map(file => `- ${file}`)].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(result.ok ? 0 : 1);
}
