// 隱私檢查：這個 PR 新增的內容和 PR 說明有金鑰、信箱、電話、身分證字號、精確座標、不能公開的名字，或把截圖、影片、壓縮檔放進文件和測試，就擋下。
// 倉庫是公開的，檢查結果誰都看得到：只寫檔案、第幾行、哪一種，禁止把內容印出來。
// 只看新增的，舊的不算。擋不住的：不在名單上的名字、從真實對話改寫的句子、圖片裡的字、提交訊息；這些靠覆核看。
//   node scripts/qa/gate/privacy.mjs --base HEAD^1
import { createHash } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { git } from "./review.mjs";

/** 不能公開的名字只放雜湊，避免直接寫在這裡；算得回來，不能當成保密。加名字：node scripts/qa/gate/privacy.mjs --hash 名字 */
const WORDS = new Set(["2004dee69a66", "05a734e26ce5", "d83f1a385220", "50f44dd0d609", "b330aecd46a8", "9ab0e4bca217", "7abf81f3e21c", "f50d48b3fce6", "4d3213fc21f9", "ff17852799e8", "d254dca856b3", "115ef40b29bb", "a5c6d36bd5e2", "64f400029820", "741b377231de", "f8901e207da4", "ae8b25d885f3", "df4c1014b4c9", "9ef523919865", "801988351072", "0c3e17cbad95", "722afd6ea5d6", "e039f78db895", "fdfaf22c86f0", "75a8cc93199d", "3e08e209a50b"]);
export const hash = word => createHash("sha256").update(`float-privacy:${word.toLowerCase()}`).digest("hex").slice(0, 12);

const KEYS = [
  /\bsk-[A-Za-z0-9_-]{24,}/g, /\bAIza[0-9A-Za-z_-]{35}/g, /\bAQ\.[A-Za-z0-9_-]{30,}/g, /\bgh[pousr]_[A-Za-z0-9]{30,}/g, /\bgithub_pat_[A-Za-z0-9_]{30,}/g, /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY/g, /\bsb_secret_[A-Za-z0-9_-]{15,}/g, /\bsbp_[a-f0-9]{30,}/g,
  /\bvc[pkar]_[A-Za-z0-9]{20,}/g, /\b(?:gsk|r8|hf)_[A-Za-z0-9]{30,}/g, /\b[0-9]{8,10}:AA[A-Za-z0-9_-]{32,}/g, /\b(?:postgres(?:ql)?|mysql|mongodb|redis)(?:\+srv)?:\/\/[^\s"':]+:[^\s"'@]+@/g,
];
/** 一看就是假的：字元種類很少（xxxx、1111） */
const dull = text => new Set(text.replace(/^[a-z]+[-_]/i, "")).size < 8;
const SAFE_MAIL = /@(?:[\w-]+\.)*(?:example(?:\.\w+)?|test|invalid|localhost|local|users\.noreply\.github\.com)$|^(?:noreply|no-reply|git)@/i;
/** 身分證字號的檢查碼對得上才算 */
const isId = text => { const n = "ABCDEFGHJKLMNPQRSTUVXYWZIO".indexOf(text[0]) + 10, d = [Math.floor(n / 10), n % 10, ...text.slice(1)].map(Number); return d.reduce((sum, one, i) => sum + one * [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1][i], 0) % 10 === 0; };
/** 公開地標，測試定位用這一個 */
const LANDMARK = "25.03396,121.56447";
const PAIR = /(?<![\d.])(-?\d{1,2}\.\d{4,})["'\s]*[,，;|][^\d\n-]{0,25}(-?\d{1,3}\.\d{4,})(?![\d.])/g;
/** 圖形的路徑也是一對一對的數字，不是座標 */
const DRAWN = /\b(?:d|points|transform|viewBox)\s*=\s*\{?["'`][^"'`]*["'`]/g;
const some = (text, re, ok) => [...text.matchAll(re)].some(ok);

function named(text) {
  for (const word of text.match(/[A-Za-z]+/g) ?? []) if (/^[A-Z]/.test(word) && WORDS.has(hash(word))) return true;
  for (const run of text.match(/[\u3400-\u9fff]{2,}/g) ?? []) for (let size = 2; size <= 4; size++) for (let i = 0; i + size <= run.length; i++) if (known(run.slice(i, i + size))) return true;
  return false;
}
const seen = new Map();
const known = word => { let hit = seen.get(word); if (hit === undefined) seen.set(word, hit = WORDS.has(hash(word))); return hit; };

/** 一行裡有哪幾種，不回內容 */
export function kinds(text) {
  const out = [];
  if (KEYS.some(re => some(text, re, m => !dull(m[0])))) out.push("像金鑰或密碼");
  if (some(text, /[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, m => !SAFE_MAIL.test(m[0]))) out.push("信箱");
  if (some(text, /(?<![\w.])(?:09\d{2}|\+?886-?9\d{2})-?\d{3}-?\d{3}(?![\w.])/g, m => !/(\d)\1\1/.test(m[0].replace(/\D/g, "")))) out.push("手機號碼");
  if (some(text, /(?<!\w)[A-Z][12]\d{8}(?!\w)/g, m => isId(m[0]))) out.push("身分證字號");
  if (some(text.replace(DRAWN, ""), PAIR, m => Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180 && `${m[1]},${m[2]}` !== LANDMARK)) out.push("精確座標");
  if (named(text)) out.push("不能公開的名字");
  return out;
}

/** 內建劇情的角色是產品內容；字型、向量圖、套件清單不是人寫的 */
const NO_NAMES = /^lib\/vn-builtin-scenes\.ts$/, SKIP = /^(?:package-lock\.json|public\/fonts\/)|\.svg$|\.geo\.json$/;
const MEDIA = /\.(?:png|jpe?g|webp|gif|heic|heif|avif|bmp|tiff?|mp4|mov|webm|m4a|mp3|wav|zip|rar|7z|pdf|docx?|xlsx?|sqlite|db)$/i;

/** added：{ file, line, text }[]；files：新增或改過的檔名；pr：{ title, body, branch } */
export function check({ added = [], files = [], pr = {} }) {
  const out = [];
  const put = (where, text, file = "") => { for (const kind of kinds(text)) if (!(kind === "不能公開的名字" && NO_NAMES.test(file))) out.push(`${where}：${kind}`); };
  for (const { file, line, text } of added) if (!SKIP.test(file)) put(`${file} 第 ${line} 行`, text, file);
  files.forEach((file, i) => {
    if (kinds(file).length) out.push(`這次的第 ${i + 1} 個檔：檔名有${kinds(file).join("、")}`);
    else if (MEDIA.test(file) && /^(?:docs|tests|scripts|\.github)\//.test(file)) out.push(`${file}：圖片、影音、文件檔和壓縮檔不進 main`);
  });
  for (const [name, text] of [["PR 標題", pr.title], ["PR 分支名", pr.branch]]) put(name, text ?? "");
  (pr.body ?? "").split(/\r?\n/).forEach((text, i) => put(`PR 說明第 ${i + 1} 行`, text));
  return out;
}

/** 讀這次新增的行和檔名 */
export function changes(base, cwd = ".") {
  const added = []; let file = "", line = 0, head = false;
  for (const text of git(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--unified=0", "--no-prefix", "-M", base, "HEAD"], cwd).split("\n")) {
    if (text.startsWith("diff --git ")) head = true;
    else if (head && text.startsWith("+++ ")) file = text.slice(4).replace(/\t$/, "");
    else if (text.startsWith("@@ ")) { head = false; line = Number(/\+(\d+)/.exec(text)[1]); }
    else if (!head && text.startsWith("+")) added.push({ file, line: line++, text: text.slice(1) });
  }
  return { added, files: git(["diff", "--name-only", "-z", "--diff-filter=ACMR", "-M", base, "HEAD"], cwd).split("\0").filter(Boolean) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = name => process.argv[process.argv.indexOf(name) + 1];
  if (process.argv.includes("--hash")) { console.log(hash(arg("--hash"))); process.exit(0); }
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).pull_request : null;
  const found = check({ ...changes(arg("--base")), pr: { title: event?.title, body: event?.body, branch: event?.head?.ref } });
  const text = ["### 隱私", found.length ? "**擋下：倉庫是公開的，換成虛構資料再推。已經推上去的金鑰要馬上換掉**" : "新增的內容沒有查到私人資料", ...found.slice(0, 50).map(one => `- ${one}`), ...(found.length > 50 ? [`- 還有 ${found.length - 50} 處`] : [])].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(found.length ? 1 : 0);
}
