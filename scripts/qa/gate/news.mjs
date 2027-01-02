// 更新內容檢查：改到使用者看得到的東西，卻沒在 data/whats-new.json 加新的一版，就擋下。
// 程式看不出一個改動使用者看不看得到，所以會跑進 App 的檔都算；真的只是內部整理，在 PR 說明寫一行「使用者看得到的改變：無（原因）」。
//   node scripts/qa/gate/news.mjs --base 放 main 的資料夾      環境變數：GITHUB_REPOSITORY、PR、GH_TOKEN
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import { cssMeaning, meaning } from "./code.mjs";
import { mask } from "./privacy.mjs";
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
/** 跟 lib/whats-new.ts 的 readWhatsNew 同一個格式：不符的版本在 App 裡會整版消失 */
export const VERSION = /^[\d.-]{1,20}$/;
/** 再嚴一點：一段一段的數字，中間只隔一個點或橫線，不然比不出新舊 */
const SEGMENTS = /^\d+(?:[.-]\d+)*$/;
const realDate = date => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
const entries = text => { try { const list = JSON.parse(text || "[]"); return Array.isArray(list) ? list : null; } catch { return null; } };
/** 空白和看不見的字（零寬空白之類） */
const BLANK = /[\s\p{Default_Ignorable_Code_Point}\u2800]+/gu;
/** 同 lib/whats-new.ts：每版最多留 KEPT 行（更新紀錄看得到），跳出來的重點只取 POPUP 行 */
const KEPT = 12, POPUP = 6;
/** App 畫面上看得到的字：先照 readWhatsNew 的順序（trim、去空行、每行 80 字、取前幾行），才拿掉看不見的字。
 *  順序不能反：六行零寬空白照樣佔掉彈窗的六行，第七行跳不出來 */
const kept = entry => (Array.isArray(entry?.lines) ? entry.lines : []).filter(line => typeof line === "string" && line.trim() !== "").map(line => line.trim().slice(0, 80)).slice(0, KEPT);
const seen = lines => lines.map(line => line.replace(BLANK, "")).filter(Boolean);
const shown = (entry, max = KEPT) => seen(kept(entry).slice(0, max));
/** 彈窗實際跳出來、看得到的字（同 highlights()）：這次新增的幾版共用 POPUP 行，一版一行輪流拿 */
const popup = added => {
  const lines = added.map(kept), take = lines.map(() => 0);
  let left = Math.min(POPUP, lines.flat().length);
  while (left > 0) lines.forEach((one, i) => { if (left > 0 && take[i] < one.length) { take[i]++; left--; } });
  return seen(lines.flatMap((one, i) => one.slice(0, take[i])));
};
/** 更新內容檔哪裡不合格；合格回空字串。
 *  main 原有的版本要原順序留在最後面，這次多出來的只能排在它們前面（從第 1 版起）。舊版可以沒有日期，新版一定要有。 */
export function broken(before, after) {
  const list = after ? entries(after) : null, old = entries(before) ?? [];
  if (!list) return "不是看得懂的 JSON 陣列";
  for (const [i, entry] of list.entries()) {
    const at = `第 ${i + 1} 版`;
    if (typeof entry?.version !== "string" || !VERSION.test(entry.version) || !SEGMENTS.test(entry.version)) return `${at}的版本號不合格（數字，中間用一個點或橫線隔開）`;
    if (!Array.isArray(entry.lines) || !entry.lines.every(line => typeof line === "string")) return `${at}的內容要是一串文字`;
    if (entry.date !== undefined && !realDate(entry.date)) return `${at}的日期不是真的日期（YYYY-MM-DD）`;
  }
  const count = list.length - old.length;
  if (count < 0 || !old.every((one, i) => list[count + i].version === one?.version)) return "原有的版本被刪掉、改號或換了順序；新版只能加在最上面";
  if (!old.every((one, i) => !shown(one).length || shown(list[count + i]).length)) return "原有版本的內容被清空";
  if (count && !popup(list.slice(0, count)).length) return "這次新增的版本，跳出來的那幾行沒有看得到的字";
  for (const [i, entry] of list.slice(0, count).entries()) {
    const at = `第 ${i + 1} 版`;
    if (entry.date === undefined) return `${at}是新的版本，要寫日期`;
    if (!shown(entry, POPUP).length) return `${at}是新的版本，前 ${POPUP} 行沒有內容`;
    if (!old.every(one => newer(entry.version, one?.version)) || (list[i + 1] && !newer(entry.version, list[i + 1].version))) return `${at}的版本號要比下面每一版新`;
  }
  return "";
}
/** 要有這次多出來的版本，而且彈窗裡至少有一行不是照抄舊的（只多空白也算照抄） */
export function wrote(before, after) {
  if (broken(before, after)) return false;
  const old = entries(before) ?? [], list = entries(after);
  const said = new Set(old.flatMap(one => shown(one)));
  return list.length > old.length && popup(list.slice(0, list.length - old.length)).some(line => !said.has(line));
}
/** PR 說明的正文那幾行。只讀認得的 Markdown 結構：段落、標題、清單裡的一般字、粗體、斜體、連結。
 *  其他（圖片替代文字、刪除線、程式碼、引用、HTML）一律不讀；句子中間的留一個記號，免得前後接成別的意思 */
const BLOCKS = new Set(["paragraph", "heading", "text"]), INLINE = new Set(["text", "escape", "strong", "em", "link"]);
function prose(body) {
  const inline = tokens => tokens.map(token => {
    if (token.type === "br") return "\n";
    if (token.type === "html" && /^<!--[\s\S]*-->\s*$/.test(token.raw)) return ""; // 看不見的註解
    if (!INLINE.has(token.type)) return "\uFFFC";
    return token.tokens ? inline(token.tokens) : token.text;
  }).join("");
  const blocks = tokens => tokens.flatMap(token => {
    if (token.type === "list") return token.items.flatMap(item => blocks(item.tokens));
    return BLOCKS.has(token.type) ? inline(token.tokens ?? []).split("\n") : [];
  });
  return blocks(marked.lexer(body.replace(/\r\n?/g, "\n")));
}
/** 範本和錯誤提示裡的佔位字，照抄不算原因 */
const PLACEHOLDER = /^(?:請?(?:填寫|填入|填上|寫上|換成)?(?:實際)?的?(?:原因|理由)|原因換成實際理由|待補|待填|todo|tbd|x+)$/i;
/** 括號要成對，而且不能中途就收掉外面那一層 */
const balanced = text => { let depth = 0; for (const char of text) { if (/[（(]/.test(char)) depth++; else if (/[）)]/.test(char) && --depth < 0) return false; } return depth === 0; };
/** PR 說明同一行整行就是「無（實際的原因）」 */
export function excused(body) {
  const label = new RegExp(`^\\s*${SEEN}\\s*[：:](.*)$`);
  const value = prose(body ?? "").map(line => line.match(label)?.[1]).find(found => found !== undefined)?.trim() ?? "";
  const found = value.match(/^無\s*(?:[（(](.*)[）)]\s*[。.]?|[，,：:](.*))$/), text = found?.[1] ?? found?.[2] ?? "";
  const reason = text.replace(BLANK, "").replace(/[^\p{L}\p{N}]/gu, "");
  return balanced(text) && [...reason].length >= 2 && !PLACEHOLDER.test(reason);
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
  const text = [`### 更新內容`, `${result.ok ? "" : "**擋下** "}${result.why}`, /* 檢查結果誰都看得到 */ ...(result.files ?? []).slice(0, 20).map(file => `- ${mask(file, "（檔名不能公開，看隱私檢查）")}`)].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(result.ok ? 0 : 1);
}
