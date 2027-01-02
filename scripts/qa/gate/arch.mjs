// 共用架構檢查：這次新寫了一套已經有的請求、重試、排程、儲存就擋下；看不準的只提醒。
// 測試新加了跳過、待辦、只跑這一條的寫法也擋下，沒有例外清單。
// 跟 main 比，不用留清單：舊的不算，搬到別的檔也不算。元件（開關、返回鍵、彈窗……）由 ui-rules.cjs 查。
//   node scripts/qa/gate/arch.mjs --base 放 main 的資料夾，或 origin/main 這種版本
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOUNDARIES } from "./boundaries.mjs";
import { parse, testsNamed, uncomment, weakenings } from "./code.mjs";
import { mask } from "./privacy.mjs";
import { git } from "./review.mjs";
import { matcher } from "./syntax.mjs";

/** 記憶引擎自己的檔案：存、整理、合併、復原、考題。只列真的要碰原始資料的，新檔要加進來得先說明為什麼不能走 memory-access */
const MEMORY_INSIDE = /^lib\/(?:memory-(?:access|storage|service|boxes|box-runner|cognition|consolidation|digest|duplicates-runner|import-runner|rescore-runner|revise-runner|summarizer|text-merge-runner|unbox-runner|vector-backfill|exam\/run)|core-memory-(?:builder|restore)|core-retract-marks|forget-with-messages|outside-memory)\.ts$/;
/** 記憶庫畫面：她自己看、自己改的那幾頁，一頁一頁列。components/memory 裡新加的頁一樣要走入口 */
const MEMORY_PAGES = { "components/memory/memory-bank-page.tsx": 6, "components/memory/memory-cognition-panel.tsx": 7, "components/memory/memory-import-row.tsx": 2, "components/memory/memory-usage-sheet.tsx": 3, "components/memory/rescore-row.tsx": 2, "components/memory/unbox-row.tsx": 2 };
/** 整份內容只有他和她看得到的功能，和自己會判斷有沒有別人的（傳變數進去）：檔案 → 最多幾處 */
const ONLY_TWO = { "lib/app-character-context.ts": 2, "lib/black-market-scene-engine.ts": 2, "lib/calendar-engine.ts": 2, "lib/chat-engine.ts": 3, "lib/checkphone-engine.ts": 4, "lib/cocreate-engine.ts": 4, "lib/custom-app-host-api.ts": 1, "lib/diary-entry-engine.ts": 2, "lib/dream-theatre.ts": 2, "lib/dwelling-engine.ts": 2, "lib/float-invites.ts": 1, "lib/game-engine.ts": 1, "lib/map-rpg-engine.ts": 1, "lib/mood-tracker.ts": 1, "lib/reading-engine.ts": 1, "lib/story-engine.ts": 1, "lib/strategy-book.ts": 2, "lib/vn-engine.ts": 2, "lib/weixin-cloud-sync.ts": 3 };
const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 共用模組邊界的宣告變成一般規則：owners 自己不算，only 是要看的資料夾（寫法見 boundaries.mjs） */
export function boundaryRules(boundaries) {
  const paths = (list, end) => new RegExp(`^(?:${list.map(literal).join("|")})${end}`);
  return boundaries.map(({ name, use, owners, only, patterns, syntax }) => ({
    name, use, block: true,
    ...(syntax ? matcher(syntax) : { re: new RegExp(patterns.map(one => `(?:${one.source})`).join("|"), "g") }),
    not: paths(owners, "$"),
    ...(only && { only: paths(only, "") }),
  }));
}
/**
 * only：只看哪裡；not：共用的那一份自己。
 * always：不跟 main 比，現在有就擋；allow：檔案 → 最多幾處（含 import 那一行），多一處也擋
 */
export const RULES = [
  { name: "另外開一個資料庫", block: true, use: "存設定和小資料用 lib/kv-db.ts；要開新資料庫先走 lib/idb-open.ts，並登記進備份", re: /\bindexedDB\??\.open\s*\(|\bnew Dexie\(|\bextends Dexie\b/g, not: /^lib\/(?:kv-db|idb-open)\.ts$/ },
  { name: "自己送模型請求", block: true, use: "用 lib/llm-http.ts 的 fetchLlmPayload，或 simpleLLMCall", re: /["'`}][^"'`\n]*(?:\/chat\/completions|\/v1\/messages|:generateContent|\/api\/llm-proxy)/g, not: /^lib\/(?:llm-http|llm-provider-adapter|google-image-api)\.ts$/ },
  { name: "自己寫重試", block: true, use: "背景工作用 lib/background-retry.ts，模型請求已經有自動重試", re: /\b(?:function|const)\s+\w*(?:[wW]ithRetry|[rR]etryFetch|fetchRetry|retryRequest)\b/g },
  { name: "自己排程", block: true, use: "背景用 lib/bg-timer.ts，畫面上用 lib/use-visible-timer.ts", re: /\b(?:window\.|globalThis\.)?setInterval\(/g, only: /^lib\//, not: /^lib\/(?:bg-timer|use-visible-timer)\.ts$/ },
  { name: "畫面自己計時", use: "會一直跑的用 lib/use-visible-timer.ts，切到背景才會停", re: /\bsetInterval\(/g, only: /^(?:components|app)\// },
  { name: "重試迴圈", use: "先看 lib/background-retry.ts 合不合用", re: /\bfor \(let (?:attempt|retry|tries)\b/g },
  { name: "直接寫 localStorage", use: "用 lib/kv-db.ts 的 kvSet，才會進備份", re: /\blocalStorage\.setItem\(/g },
  { name: "自己做彈窗", use: "用 components/ui/modal.tsx", re: /\brole="(?:dialog|alertdialog)"/g, only: /^(?:components|app)\//, not: /^components\/ui\// },
  { name: "直接讀記憶庫", block: true, always: true, use: "用 lib/memory-access.ts 的 memoriesFor(有沒有別人看得到)：收回的、過期的事件盒、私下的都在那裡處理", re: /\b(?:loadMemoryEntries(?:ByType)?|loadProfile|loadCognitionState|cognitionEntriesForPrompt|usableMemories|recallPool|withoutStaleBoxes)\b/g, not: MEMORY_INSIDE, allow: { "lib/memory-mood-context.ts": 2, "lib/character-delete.ts": 2, "lib/cocreate-memory.ts": 2, "lib/group-topic-share-runner.ts": 2, "lib/tool-executor.ts": 2, "components/phone-resources-app.tsx": 3, ...MEMORY_PAGES } },
  { name: "整包借用記憶的檔案", block: true, always: true, use: "寫明要用的是哪個函式（import { memoriesFor }），整包借過去就看不出讀了什麼", re: /\*\s*as\s+\w+\s+from\s*["'][^"'\n]*\/(?:memory-(?:access|storage|service|cognition|boxes|private-scale)|prompt-preview-recall)["']/g },
  { name: "直接用預覽的那份想起記憶", block: true, always: true, use: "recallForPreview 沒有過濾：只能交給 memoriesFor(有沒有別人看得到, recallForPreview)，禁止自己呼叫、改名、存起來", re: /\brecallForPreview\b(?=\s*(?:\(|\?\.|\.|\bas\b|[;}\]]))(?!\s*\}\s*from\b)|(?<=(?:[=:[{]|\breturn|\.\.\.)\s*)\brecallForPreview\b(?!(?:\s*,[^}]*)?\s*\}\s*from\b)/g, not: /^lib\/prompt-preview-recall\.ts$/ },
  { name: "拿到沒過濾的想起記憶自己叫", block: true, always: true, use: "參數收到的 recall 要交給 memoriesFor(有沒有別人看得到, recall)，禁止自己呼叫", re: /\b(\w+)\??:\s*(?:RecallMemories|typeof\s+recallForPreview)\b(?=[\s\S]*?(?<![.\w])\1\s*(?:\?\.)?\()/g, not: /^lib\/memory-access\.ts$/ },
  { name: "繞過有沒有別人在的判斷", block: true, always: true, use: "用 lib/memory-access.ts 的 memoriesFor(有沒有別人看得到)，不要自己查、自己接過濾", re: /\b(?:retrieve(?:Core)?MemoriesForPrompt|forSharedScene)\b/g, not: /^lib\/(?:memory-(?:access|service|private-scale)|prompt-preview-recall)\.ts$/ },
  { name: "沒有當成有別人在", block: true, always: true, use: "別人也看得到就寫 memoriesFor(true)；確定整份只有他和她看得到，才把檔案加進 arch.mjs 的 ONLY_TWO", re: /\bmemoriesFor\b(?!\s*\(\s*true\s*[,)])(?:(?=\s+as\b)|(?<!\bimport\s*\{[^}]*))/g, not: /^lib\/memory-access\.ts$/, allow: ONLY_TWO },
  { name: "借用只有兩個人的那份記憶", block: true, always: true, use: "loadAppMemories 沒有拿掉私下的，只給時光信用；其他用 memoriesFor", re: /\bloadAppMemories\b/g, not: /^lib\/app-character-context\.ts$/, allow: { "lib/future-letters.ts": 2 } },
  ...boundaryRules(BOUNDARIES),
];
const isTest = file => /^tests\//.test(file) || /^scripts\/qa\/.*\.test\.\w+$/.test(file);
/** 檢查結果誰都看得到；是哪一個檔，隱私檢查會寫第幾個 */
const called = file => mask(file, "（檔名不能公開，看隱私檢查）");
/** 先看整份有沒有，有才花時間拿掉註解 */
const trees = new Map(), tree = (file, text) => { const key = `${file}\0${text}`; if (!trees.has(key)) trees.set(key, parse(file, text)); return trees.get(key); };
const done = new Map(), plain = (file, text) => { const key = `${file}\0${text}`; if (!done.has(key)) done.set(key, uncomment(file, text)); return done.get(key); };

/** 一條規則在一個檔裡中了哪幾行；有 find 的看語法樹（re 只先篩），沒有的直接比拿掉註解的字 */
function linesOf(rule, file, text) {
  if (text.search(rule.re) < 0) return [];
  const code = rule.find ? text : plain(file, text), at = rule.find ? rule.find(tree(file, text)) : [...code.matchAll(rule.re)].map(m => m.index);
  return at.map(index => code.slice(0, index).split("\n").length);
}
/** 規則 → 檔案 → 第幾行 */
export function scan(files) {
  return Object.fromEntries(RULES.map(rule => [rule.name, Object.fromEntries(Object.entries(files).filter(([file]) => !isTest(file) && (!rule.only || rule.only.test(file)) && !rule.not?.test(file))
    .map(([file, text]) => [file, linesOf(rule, file, text)]).filter(([, lines]) => lines.length))]));
}
export function compare(before, now) {
  const old = scan(before), fresh = scan(now), block = [], remind = [], sum = all => Object.values(all).reduce((n, lines) => n + lines.length, 0);
  for (const rule of RULES) {
    if (rule.always) {
      for (const [file, lines] of Object.entries(fresh[rule.name])) if (lines.length > (rule.allow?.[file] ?? 0)) block.push(`${rule.name}：${called(file)}（第 ${lines.join("、")} 行）。${rule.use}`);
      continue;
    }
    if (sum(fresh[rule.name]) <= sum(old[rule.name])) continue;
    for (const [file, lines] of Object.entries(fresh[rule.name])) if (lines.length > (old[rule.name][file]?.length ?? 0)) (rule.block ? block : remind).push(`${rule.name}：${called(file)}（第 ${lines.join("、")} 行）。${rule.use}`);
  }
  return { block: [...block, ...weakened(before, now)], remind };
}
/**
 * 同一個檔認「寫法、測試名稱、同名的第幾個」，所以重新排版、換引號不算，同名的兩個互換要算。
 * 換了檔，要那個測試真的從舊檔搬到新檔（舊檔少一個、新檔多一個同名的）才不算。
 */
export function weakened(before, now) {
  const list = files => Object.entries(files).filter(([file]) => isTest(file)).flatMap(([file, text]) => weakenings(file, text).map(one => ({ ...one, file })));
  const old = list(before), take = same => { const at = old.findIndex(same); if (at >= 0) old.splice(at, 1); return at >= 0; };
  const count = (files, file, title) => files[file] === undefined ? 0 : testsNamed(file, files[file], title), grew = (file, title) => count(now, file, title) - count(before, file, title);
  return list(now).filter(one => !take(was => ["file", "how", "title", "nth"].every(key => was[key] === one[key])))
    .filter(one => !take(was => was.file !== one.file && was.how === one.how && was.title === one.title && (!one.title || grew(was.file, one.title) < 0 && grew(one.file, one.title) > 0)))
    .map(({ file, how, title, line }) => `測試不能跳過、待辦或只跑一條：${called(file)} 第 ${line} 行（${how}${title && `「${mask(title, "測試名稱不能公開")}」`}）。把測試修好，不要關掉它`);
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
