// 共用架構檢查：這次新寫了一套已經有的請求、重試、排程、儲存就擋下；看不準的只提醒。
// 跟 main 比數量，不用留清單：舊的不算，搬到別的檔也不算。元件（開關、返回鍵、彈窗……）由 ui-rules.cjs 查。
//   node scripts/qa/gate/arch.mjs --base 放 main 的資料夾
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uncomment } from "./code.mjs";

/** only：只看哪裡；not：共用的那一份自己 */
export const RULES = [
  { name: "另外開一個資料庫", block: true, use: "存設定和小資料用 lib/kv-db.ts；要開新資料庫先走 lib/idb-open.ts，並登記進備份", re: /\bindexedDB\.open\(|\bnew Dexie\(|\bextends Dexie\b/g, not: /^lib\/(?:kv-db|idb-open)\.ts$/ },
  { name: "自己送模型請求", block: true, use: "用 lib/llm-http.ts 的 fetchLlmPayload，或 simpleLLMCall", re: /["'`}][^"'`\n]*(?:\/chat\/completions|\/v1\/messages|:generateContent|\/api\/llm-proxy)/g, not: /^lib\/(?:llm-http|llm-provider-adapter|google-image-api)\.ts$/ },
  { name: "自己寫重試", block: true, use: "背景工作用 lib/background-retry.ts，模型請求已經有自動重試", re: /\b(?:function|const)\s+\w*(?:[wW]ithRetry|[rR]etryFetch|fetchRetry|retryRequest)\b/g },
  { name: "自己排程", block: true, use: "背景用 lib/bg-timer.ts，畫面上用 lib/use-visible-timer.ts", re: /\b(?:window\.|globalThis\.)?setInterval\(/g, only: /^lib\//, not: /^lib\/(?:bg-timer|use-visible-timer)\.ts$/ },
  { name: "畫面自己計時", use: "會一直跑的用 lib/use-visible-timer.ts，切到背景才會停", re: /\bsetInterval\(/g, only: /^(?:components|app)\// },
  { name: "重試迴圈", use: "先看 lib/background-retry.ts 合不合用", re: /\bfor \(let (?:attempt|retry|tries)\b/g },
  { name: "直接寫 localStorage", use: "用 lib/kv-db.ts 的 kvSet，才會進備份", re: /\blocalStorage\.setItem\(/g },
  { name: "自己做彈窗", use: "用 components/ui/modal.tsx", re: /\brole="(?:dialog|alertdialog)"/g, only: /^(?:components|app)\//, not: /^components\/ui\// },
];
/** 先看整份有沒有，有才花時間拿掉註解 */
const done = new Map(), plain = (file, text) => { const key = `${file}\0${text}`; if (!done.has(key)) done.set(key, uncomment(file, text)); return done.get(key); };

/** 規則 → 檔案 → 第幾行 */
export function scan(files) {
  return Object.fromEntries(RULES.map(rule => [rule.name, Object.fromEntries(Object.entries(files).filter(([file]) => (!rule.only || rule.only.test(file)) && !rule.not?.test(file))
    .map(([file, text]) => { if (text.search(rule.re) < 0) return [file, []]; const code = plain(file, text); return [file, [...code.matchAll(rule.re)].map(m => code.slice(0, m.index).split("\n").length)]; }).filter(([, lines]) => lines.length))]));
}
export function compare(before, now) {
  const old = scan(before), fresh = scan(now), block = [], remind = [], sum = all => Object.values(all).reduce((n, lines) => n + lines.length, 0);
  for (const rule of RULES) {
    if (sum(fresh[rule.name]) <= sum(old[rule.name])) continue;
    for (const [file, lines] of Object.entries(fresh[rule.name])) if (lines.length > (old[rule.name][file]?.length ?? 0)) (rule.block ? block : remind).push(`${rule.name}：${file}（第 ${lines.join("、")} 行）。${rule.use}`);
  }
  return { block, remind };
}
export function read(root, dirs = ["lib", "components", "app"]) {
  const out = {}, walk = dir => { for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const file = `${dir}/${entry.name}`; if (entry.isDirectory()) walk(file); else if (/\.tsx?$/.test(file)) out[file] = fs.readFileSync(path.join(root, file), "utf8"); } };
  for (const dir of dirs) walk(dir);
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { block, remind } = compare(read(process.argv[process.argv.indexOf("--base") + 1]), read("."));
  const text = [`### 共用架構`, block.length ? "**擋下：已經有共用的，不要再寫一套**" : "沒有新寫的重複機制", ...block.map(one => `- ${one}`), ...(remind.length ? ["", "提醒（不擋，看一下用得對不對）", ...remind.map(one => `- ${one}`)] : [])].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(block.length ? 1 : 0);
}
