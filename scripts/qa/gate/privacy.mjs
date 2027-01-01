// 隱私檢查：這個 PR 新增的內容有金鑰、信箱、電話、身分證字號、精確座標、不能公開的名字，或放進截圖、影片、壓縮檔，就擋下。
// PR 標題、說明、分支名由 review.mjs 查，它每次重新讀，改了標題或說明會自動重跑。
// 倉庫是公開的，檢查結果誰都看得到：只寫檔案、第幾行、哪一種，禁止把內容印出來。
// 只看新增的，舊的不算。擋不住的：不在名單上的名字、全小寫或黏在變數名裡的英文名字、從真實對話改寫的句子、圖片裡的字、提交訊息；這些靠覆核看。
//   node scripts/qa/gate/privacy.mjs --base HEAD^1
import { createHash } from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { git } from "./review.mjs";

/** 不能公開的名字只放雜湊，避免直接寫在這裡；算得回來，不能當成保密，所以只放公開歷史裡本來就有的。加名字：node scripts/qa/gate/privacy.mjs --hash 名字 */
const WORDS = new Set(["2004dee69a66", "05a734e26ce5", "d83f1a385220", "50f44dd0d609", "b330aecd46a8", "9ab0e4bca217", "7abf81f3e21c", "f50d48b3fce6", "ff17852799e8", "d254dca856b3", "115ef40b29bb", "a5c6d36bd5e2", "741b377231de", "f8901e207da4", "ae8b25d885f3", "df4c1014b4c9", "9ef523919865", "0c3e17cbad95", "e039f78db895", "fdfaf22c86f0", "75a8cc93199d", "3e08e209a50b"]);
export const hash = word => createHash("sha256").update(`float-privacy:${word.toLowerCase()}`).digest("hex").slice(0, 12);

const KEYS = [
  /\bsk-[A-Za-z0-9_-]{24,}/g, /\b[sr]k_(?:live_|test_)?[A-Za-z0-9]{20,}/g, /\bxai-[A-Za-z0-9]{20,}/g, /\bAIza[0-9A-Za-z_-]{35}/g, /\bAQ\.[A-Za-z0-9_-]{30,}/g, /\bgh[pousr]_[A-Za-z0-9]{30,}/g, /\bgithub_pat_[A-Za-z0-9_]{30,}/g, /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/g, /-----BEGIN [A-Z ]*PRIVATE KEY/g, /\bsb_secret_[A-Za-z0-9_-]{15,}/g, /\bsbp_[a-f0-9]{30,}/g,
  /\bvc[pkar]_[A-Za-z0-9]{20,}/g, /\b(?:gsk|r8|hf)_[A-Za-z0-9]{30,}/g, /\b[0-9]{8,10}:AA[A-Za-z0-9_-]{32,}/g, /\b(?:postgres(?:ql)?|mysql|mongodb|redis)(?:\+srv)?:\/\/[^\s"':]+:[^\s"'@]+@/g,
];
/** 一看就是假的：字元種類很少（xxxx、1111） */
const dull = text => new Set(text.replace(/^[a-z]+[-_]/i, "")).size < 8;
/** 亂數產生的：字母和數字一直交錯。儲存用的鍵名、變數名不會這樣 */
const random = text => !dull(text) && (text.replace(/[^A-Za-z0-9]/g, "").match(/[A-Za-z](?=\d)|\d(?=[A-Za-z])/g) ?? []).length >= 4;
/** 名字帶 KEY、SECRET、TOKEN、PASSWORD，後面直接寫一長串。全大寫的密鑰名稱配引號，不是亂數也算；明寫是假的、全大寫的代號不算 */
const ASSIGNED = /(?<!\w)(\w{0,60}(?:key|secret|token|password|passwd|pwd))["'\]]{0,3}\s{0,4}(?::\s?string\s?)?(?:=|:|：|\?\?|\|\|)\s{0,4}(["'`]?)([\w+/=-]{16,})(?![\w(.$[])/gi;
const given = ([, name, quote, value]) => random(value) || (quote && /^[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD)$/.test(name) && !dull(value) && !/^[A-Z0-9_]+$/.test(value) && !/fake|test|example|dummy|placeholder|your/i.test(value));
const BEARER = /\bBearer\s{1,4}([\w.~+/=-]{20,})/gi;
const SAFE_MAIL = /@(?:[\w-]+\.)*(?:example(?:\.\w+)?|test|invalid|localhost|local|users\.noreply\.github\.com)$|^(?:noreply|no-reply|git)@/i;
/** 身分證字號的檢查碼對得上才算 */
const isId = text => { const n = "ABCDEFGHJKLMNPQRSTUVXYWZIO".indexOf(text[0]) + 10, d = [Math.floor(n / 10), n % 10, ...text.slice(1)].map(Number); return d.reduce((sum, one, i) => sum + one * [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1][i], 0) % 10 === 0; };
/** 公開地標，測試定位用這一個 */
const LANDMARK = [25.03396, 121.56447];
/** 兩個小數四位以上的數字靠在一起，先後、分行、網址參數都算 */
const PAIR = /(?<![\d.])(-?\d{1,3}\.\d{4,})(?![\d.%]|px|r?em|v[hw]|deg)(?=([^\d-]{1,40})(-?\d{1,3}\.\d{4,})(?![\d.%]|px|r?em|v[hw]|deg))/g;
const place = ([, one, , two]) => {
  const [a, b] = [one, two].map(Number), near = (x, y) => Math.abs(x - LANDMARK[0]) < 0.001 && Math.abs(y - LANDMARK[1]) < 0.001;
  return Math.min(Math.abs(a), Math.abs(b)) <= 90 && Math.max(Math.abs(a), Math.abs(b)) <= 180 && Math.max(Math.abs(a), Math.abs(b)) >= 3 && !near(a, b) && !near(b, a);
};
/** 圖形的路徑和變形也是一對一對的數字，不是座標 */
const DRAWN = /\b(?:d|points|transform|viewBox)\s*=\s*\{?\\?["'`][^"'`]*["'`]|\b(?:matrix|path|polygon|translate|scale)\w*\([^)]*\)/g;
const some = (text, re, ok) => [...text.matchAll(re)].some(ok);

function named(text) {
  for (const word of text.match(/[A-Za-z]+/g) ?? []) if (/^[A-Z]/.test(word) && WORDS.has(hash(word))) return true;
  for (const run of text.match(/[\u3400-\u9fff]{2,}/g) ?? []) for (let size = 2; size <= 4; size++) for (let i = 0; i + size <= run.length; i++) if (known(run.slice(i, i + size))) return true;
  return false;
}
const seen = new Map();
const known = word => { let hit = seen.get(word); if (hit === undefined) seen.set(word, hit = WORDS.has(hash(word))); return hit; };

/** 一行裡有哪幾種，不回內容；after 是緊接著的下兩行，只用來認分行寫的座標 */
export function kinds(text, after = []) {
  const out = [];
  if (KEYS.some(re => some(text, re, m => !dull(m[0]))) || some(text, ASSIGNED, given) || some(text, BEARER, m => random(m[1]))) out.push("像金鑰或密碼");
  if (some(text, /(?<![\w.%+-])[\w.%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,5}[A-Za-z]{2,}/g, m => !SAFE_MAIL.test(m[0]))) out.push("信箱");
  if (some(text, /(?<![\w.-])(?:09\d{2}[- ]?\d{3}[- ]?\d{3}|09[- ]?\d{4}[- ]?\d{4}|\+?886[- ]?(?:\(0\)|0)?9\d{2}[- ]?\d{3}[- ]?\d{3}|\(?0[2-8]\)?[- ]\d{3,4}-\d{4})(?![\w.])/g, m => new Set(m[0].replace(/\D/g, "")).size > 4)) out.push("電話號碼");
  if (some(text, /(?<!\w)[A-Z][12]\d{8}(?!\w)/g, m => isId(m[0]))) out.push("身分證字號");
  const first = text.replace(DRAWN, "").trim(), joined = [first, ...after.map(one => one.replace(DRAWN, "").trim())].join(" ");
  if (some(joined, PAIR, m => m.index < first.length && place(m))) out.push("精確座標");
  if (named(text)) out.push("不能公開的名字");
  return out;
}

/** 檔名、分支名、測試名稱：號碼常直接黏著副檔名、底線、連字號，所以原樣、去掉副檔名、拆開各看一次 */
export const nameKinds = name => [...new Set([name, name.replace(/(?:\.[A-Za-z]\w*)+$/, ""), name.replace(/[._/]|(?<!\d)-/g, " ")].flatMap(one => kinds(one)))];
/** 要印出來的名字：裡面有不能公開的就換成代號 */
export const mask = (name, instead) => nameKinds(name).length ? instead : name;

/** 內建劇情的角色是產品內容；字型、向量圖、套件清單不是人寫的 */
const NO_NAMES = /^lib\/vn-builtin-scenes\.ts$/, SKIP = /^(?:package-lock\.json|public\/fonts\/)|\.svg$|\.geo\.json$/;
const MEDIA = /\.(?:png|jpe?g|webp|gif|heic|heif|avif|bmp|tiff?|mp4|mov|webm|m4a|mp3|wav)$/i, PACKED = /\.(?:zip|rar|7z|tar|t?gz|pdf|docx?|xlsx?|pptx?|sqlite3?|db|keystore|jks|p12|pfx|pem)$/i;
/** App 真的會用到圖和聲音的地方 */
const ART = /^(?:public|custom-apps|android-shell\/app\/src|scripts\/art-src)\//, BINARY = /\.(?:woff2?|ttf|otf|ico|icns|glb|wasm|bin|jar)$/i;

/** added：{ file, line, text }[]，照順序；files：新增或改過的檔名；unread：git 當成二進位、讀不到內容的檔名 */
export function check({ added = [], files = [], unread = [] }) {
  const out = [], called = file => mask(file, `這次的第 ${files.indexOf(file) + 1} 個檔`);
  added.forEach(({ file, line, text }, i) => {
    if (SKIP.test(file)) return;
    const after = [1, 2].map(step => added[i + step]).filter((one, step) => one?.file === file && one.line === line + step + 1).map(one => one.text);
    for (const kind of kinds(text, after)) if (!(kind === "不能公開的名字" && NO_NAMES.test(file))) out.push(`${called(file)} 第 ${line} 行：${kind}`);
  });
  for (const file of files) {
    if (nameKinds(file).length) out.push(`${called(file)}：檔名有${nameKinds(file).join("、")}`);
    if (PACKED.test(file)) out.push(`${called(file)}：壓縮檔、文件檔、資料庫檔和憑證不進 main`);
    else if (MEDIA.test(file) && !ART.test(file)) out.push(`${called(file)}：圖片和影音只放 App 用得到的資料夾`);
    else if (unread.includes(file) && !MEDIA.test(file) && !BINARY.test(file)) out.push(`${called(file)}：讀不到內容，存成一般的 UTF-8 文字`);
  }
  return out;
}

/** PR 標題、說明、分支名 */
export function checkWords({ title = "", body = "", branch = "" }) {
  const lines = (body ?? "").split(/\r?\n/);
  return [...kinds(title).map(kind => `PR 標題：${kind}`), ...nameKinds(branch).map(kind => `PR 分支名：${kind}`), ...lines.flatMap((text, i) => kinds(text, lines.slice(i + 1, i + 3)).map(kind => `PR 說明第 ${i + 1} 行：${kind}`))];
}

/** 讀這次新增的行和檔名 */
export function changes(base, cwd = ".") {
  const added = [], names = (...args) => git(["diff", "-z", "--diff-filter=ACMR", ...args, base, "HEAD"], cwd).split("\0").filter(Boolean); let file = "", line = 0, head = false;
  if (!git(["diff", "--name-only", base, "HEAD"], cwd).trim()) throw new Error("沒有讀到這次的差異");
  for (const text of git(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--unified=0", "--no-prefix", "-M", base, "HEAD"], cwd).split("\n")) {
    if (text.startsWith("diff --git ")) head = true;
    else if (head && text.startsWith("+++ ")) file = text.slice(4).replace(/\t$/, "");
    else if (text.startsWith("@@ ")) { head = false; line = Number(/\+(\d+)/.exec(text)[1]); }
    else if (!head && text.startsWith("+")) added.push({ file, line: line++, text: text.slice(1) });
  }
  return { added, files: names("--name-only", "-M"), unread: names("--numstat", "--no-renames").filter(one => one.startsWith("-\t-\t")).map(one => one.slice(4)) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = name => process.argv[process.argv.indexOf(name) + 1];
  if (process.argv.includes("--hash")) { console.log(hash(arg("--hash"))); process.exit(0); }
  const found = check(changes(arg("--base")));
  const text = ["### 隱私", found.length ? "**擋下：倉庫是公開的，換成虛構資料再推。已經推上去的金鑰要馬上換掉**" : "新增的內容沒有查到私人資料", ...found.slice(0, 50).map(one => `- ${one}`), ...(found.length > 50 ? [`- 還有 ${found.length - 50} 處`] : [])].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  process.exit(found.length ? 1 : 0);
}
