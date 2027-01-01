// 更新內容檢查：改到使用者看得到的東西，卻沒在 data/whats-new.json 加新的一版，就擋下。
// 程式看不出一個改動使用者看不看得到，所以會跑進 App 的檔都算；真的只是內部整理，在 PR 說明寫一行「使用者看得到的改變：無（原因）」。
//   node scripts/qa/gate/news.mjs --base 放 main 的資料夾      環境變數：GITHUB_REPOSITORY、PR、GH_TOKEN
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uncomment } from "./code.mjs";
import { SEEN } from "./review.mjs";

export const NEWS = "data/whats-new.json";
const SHIPS = /^(?:app|components|lib|styles|public|data|supabase)\//;
const CODE = /\.(?:[cm]?[jt]sx?|css)$/;
/** 只改註解、空白不算 */
const plain = (file, text) => (file.endsWith(".css") ? text.replace(/\/\*[\s\S]*?\*\//g, " ") : uncomment(file, text)).replace(/\s+/g, " ").trim();

/** files：[{ path, before, after }]，新增或刪掉的那一邊是空字串 */
export function visible(files) {
  return files.filter(({ path: file, before, after }) => SHIPS.test(file) && file !== NEWS && (!CODE.test(file) || plain(file, before) !== plain(file, after))).map(file => file.path);
}
const numbers = version => String(version).split(/[.-]/).map(Number);
export function newer(a, b) {
  const left = numbers(a), right = numbers(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) > (right[i] || 0);
  return false;
}
/** 最上面要有一版是 main 沒有、比 main 新、有日期也有內容的；只改舊的那幾版不算 */
export function wrote(before, after) {
  const old = JSON.parse(before || "[]"), top = JSON.parse(after || "[]")[0];
  return Boolean(top && /^\d{4}-\d{2}-\d{2}$/.test(top.date ?? "") && top.lines?.some(line => line.trim()) && old.every(entry => newer(top.version, entry.version)));
}
/** PR 說明寫了「無」而且有原因 */
export function excused(body) {
  const line = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").match(new RegExp(`^[\\s>*#-]*${SEEN}[*\\s]*[：:][*\\s]*(.*)$`, "m"))?.[1] ?? "";
  return /^無\s*[（(，,：:]\s*[^\s）)]{2,}/.test(line);
}
export async function verdict({ files, before, after, readBody }) {
  const seen = visible(files);
  if (!seen.length) return { ok: true, why: "沒有改到會跑進 App 的檔" };
  if (wrote(before, after)) return { ok: true, why: "寫了更新內容" };
  if (excused(await readBody())) return { ok: true, why: "PR 說明寫明使用者看不到改變" };
  return { ok: false, why: `改到使用者看得到的東西，卻沒寫更新內容。在 ${NEWS} 最上面加一版（版本比 main 新、寫日期、用白話）；只是內部整理的話，在 PR 說明寫「使用者看得到的改變：無（原因）」，再重跑這一項就好`, files: seen };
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
