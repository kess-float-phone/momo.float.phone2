// 共用架構檢查：這次新寫了一套已經有的請求、重試、排程、儲存就擋下；看不準的只提醒。
// 測試新加了跳過、待辦、只跑這一條的寫法也擋下，沒有例外清單。
// 跟 main 比，不用留清單：舊的不算，搬到別的檔也不算。元件（開關、返回鍵、彈窗……）由 ui-rules.cjs 查。
//   node scripts/qa/gate/arch.mjs --base 放 main 的資料夾，或 origin/main 這種版本
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uncomment, weakenings } from "./code.mjs";
import { mask } from "./privacy.mjs";
import { git } from "./review.mjs";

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
const isTest = file => /^tests\//.test(file) || /^scripts\/qa\/.*\.test\.\w+$/.test(file);
/** 檢查結果誰都看得到；是哪一個檔，隱私檢查會寫第幾個 */
const called = file => mask(file, "（檔名不能公開，看隱私檢查）");
/** 先看整份有沒有，有才花時間拿掉註解 */
const done = new Map(), plain = (file, text) => { const key = `${file}\0${text}`; if (!done.has(key)) done.set(key, uncomment(file, text)); return done.get(key); };

/** 規則 → 檔案 → 第幾行 */
export function scan(files) {
  return Object.fromEntries(RULES.map(rule => [rule.name, Object.fromEntries(Object.entries(files).filter(([file]) => !isTest(file) && (!rule.only || rule.only.test(file)) && !rule.not?.test(file))
    .map(([file, text]) => { if (text.search(rule.re) < 0) return [file, []]; const code = plain(file, text); return [file, [...code.matchAll(rule.re)].map(m => code.slice(0, m.index).split("\n").length)]; }).filter(([, lines]) => lines.length))]));
}
export function compare(before, now) {
  const old = scan(before), fresh = scan(now), block = [], remind = [], sum = all => Object.values(all).reduce((n, lines) => n + lines.length, 0);
  for (const rule of RULES) {
    if (sum(fresh[rule.name]) <= sum(old[rule.name])) continue;
    for (const [file, lines] of Object.entries(fresh[rule.name])) if (lines.length > (old[rule.name][file]?.length ?? 0)) (rule.block ? block : remind).push(`${rule.name}：${called(file)}（第 ${lines.join("、")} 行）。${rule.use}`);
  }
  return { block: [...block, ...weakened(before, now)], remind };
}
/** 用「寫法＋測試名稱」認，所以搬檔、重新排版、換引號不算，拿掉一個再加另一個還是算 */
export function weakened(before, now) {
  const list = files => Object.entries(files).filter(([file]) => isTest(file)).flatMap(([file, text]) => weakenings(file, text).map(one => ({ ...one, file, key: `${one.how} ${one.title}` }))), old = list(before).map(one => one.key);
  return list(now).filter(({ key }) => { const at = old.indexOf(key); if (at >= 0) old.splice(at, 1); return at < 0; }).map(({ file, how, title, line }) => `測試不能跳過、待辦或只跑一條：${called(file)} 第 ${line} 行（${how}${title && `「${mask(title, "測試名稱不能公開")}」`}）。把測試修好，不要關掉它`);
}
/** 從 git 讀一個版本，不用另外拉一份資料夾 */
export function readRef(ref, dirs = DIRS, cwd) {
  const names = git(["ls-tree", "-r", "-z", "--name-only", ref, "--", ...dirs], cwd).split("\0").filter(wanted);
  const { stdout, status } = spawnSync("git", ["cat-file", "--batch"], { cwd, input: names.map(name => `${ref}:${name}\n`).join(""), maxBuffer: 1 << 29 });
  if (status !== 0) throw new Error(`讀不到 ${ref}`);
  let at = 0;
  return Object.fromEntries(names.map(name => { const end = stdout.indexOf(10, at), size = Number(stdout.toString("utf8", at, end).split(" ").at(-1)); at = end + 1 + size + 1; return [name, stdout.toString("utf8", end + 1, end + 1 + size)]; }));
}
const DIRS = ["lib", "components", "app", "tests", "scripts/qa"], wanted = file => /^(?:tests|scripts)\//.test(file) ? isTest(file) && /\.[cm]?[jt]sx?$/.test(file) : /\.tsx?$/.test(file);
export function read(root, dirs = ["lib", "components", "app"]) {
  const out = {}, walk = dir => { for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const file = `${dir}/${entry.name}`; if (entry.isDirectory()) walk(file); else if (wanted(file)) out[file] = fs.readFileSync(path.join(root, file), "utf8"); } };
  for (const dir of dirs) walk(dir);
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[process.argv.indexOf("--base") + 1], { block, remind } = compare(fs.existsSync(base) ? read(base, DIRS) : readRef(base), read(".", DIRS));
  const text = [`### 共用架構`, block.length ? "**擋下：已經有共用的不要再寫一套，測試不能跳過**" : "沒有新寫的重複機制，測試沒有新加跳過", ...block.map(one => `- ${one}`), ...(remind.length ? ["", "提醒（不擋，看一下用得對不對）", ...remind.map(one => `- ${one}`)] : [])].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(block.length ? 1 : 0);
}
