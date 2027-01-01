#!/usr/bin/env node
/* eslint-disable */
// 簡體字掃描：找出原始碼字串與 JSX 文字裡會被 OpenCC（簡→台灣繁體）改動的字。
//
//   node scripts/qa/simplified-scan.cjs            列出命中（file:line、原文 → 建議）
//   node scripts/qa/simplified-scan.cjs --check    有允許清單外的命中就以 1 結束（npm run check:tw）
//   node scripts/qa/simplified-scan.cjs --json     JSON 輸出
//   node scripts/qa/simplified-scan.cjs [路徑…]     只掃指定檔案或資料夾
//   node scripts/qa/simplified-scan.cjs --apply <路徑…>   把命中的字串、JSX 文字改成建議寫法（正則不改，改完要人工看用詞）
//   node scripts/qa/simplified-scan.cjs --vocab          列出 OpenCC 誤譯詞（引數、許可權、繫結…）；--apply-vocab 批次修正
//   node scripts/qa/simplified-scan.cjs --elsewhere      連查手機（別的代理負責）的命中一起列
//
// 只看字串字面值、模板字串片段與 JSX 文字，不看註解。
// 判定用 cn→tw（只換字，不換詞），建議用 cn→twp（含台灣用詞），再保留「台」等台灣通用字。
// 刻意保留的簡體（解析器同時接受兩種寫法的正則、簡體輸入的測試資料、第三方內容）
// 登記在 scripts/qa/simplified-allowlist.json，每條要寫原因。

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
const OpenCC = require("opencc-js");

const ROOT = path.resolve(__dirname, "..", "..");
const ALLOWLIST_FILE = path.join(__dirname, "simplified-allowlist.json");

const SCAN_DIRS = ["app", "components", "lib", "supabase/functions", "tools", "custom-apps", "public"];
const SCAN_FILES = ["middleware.ts"];
const EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".html", ".json"]);
const LINE_EXTS = new Set([".html", ".json"]);
// HTML／JSON 只看會直接顯示的：內建遊戲頁、範例自訂 App、PWA manifest。
const LINE_SCOPE = /^(public\/game-builtins\/|custom-apps\/|public\/manifest\.json$)/;
// 由其他原始檔產生的檔案：改來源即可，不重複列出。
const GENERATED = new Set([
  "public/ai-phone-push/gateway.mjs",
  "public/ai-phone-push/push-generate.mjs",
  "public/ai-phone-push/push-shortcut-result.mjs",
  "public/ai-phone-push/push-bridge.mjs",
  "public/ai-phone-push/screen-chat.mjs",
  "public/weixin-local-assistant/cloud-function.mjs",
  "public/weixin-local-assistant/assistant.mjs",
  "public/weixin-local-assistant/assistant-core.mjs",
  "supabase/functions/weixin-assistant/index.ts",
]);
// 別的代理負責的檔案（查手機），只回報不改；也不算進 --check。
const OWNED_ELSEWHERE = [/^lib\/checkphone/, /^components\/checkphone/];
// 誤譯詞批次修正不碰的檔案：解析器或對照表，裡面的詞是拿來比對的。
const VOCAB_SKIP = new Set(["lib/simplified-normalizer.ts", "lib/rich-message-parser.ts", "lib/provider-error-text.ts"]);

// 這些字詞在台灣也通用，OpenCC 卻會改寫（台→臺、了解→瞭解、只影→隻影、丑時→醜時、干擾→幹擾、家具→傢俱、局部→區域性），保留原樣。
const KEEP = ["只影", "游標", "裡面", "丑時", "丑时", "子丑", "干擾", "干扰", "干涉", "干預", "干预", "若干", "台", "了", "周", "占", "布", "家具", "局部"];
const PUA_BASE = 0xe000;
const CJK = /[\u3400-\u9fff]/;

let _tw, _twp, _t2s;
function converters() {
  if (!_tw) {
    _tw = OpenCC.Converter({ from: "cn", to: "tw" });
    _twp = OpenCC.Converter({ from: "cn", to: "twp" });
    _t2s = OpenCC.Converter({ from: "tw", to: "cn" });
  }
  return { tw: _tw, twp: _twp, t2s: _t2s };
}

const KEEP_RE = new RegExp(KEEP.join("|"), "g");
function protect(s) {
  return s.replace(KEEP_RE, (m) => String.fromCharCode(PUA_BASE + KEEP.indexOf(m)));
}
function unprotect(s) {
  return s.replace(/[\ue000-\ue0ff]/g, (c) => KEEP[c.charCodeAt(0) - PUA_BASE] ?? c);
}

// 有沒有簡體字（只換字的轉換會改到）。
function hasSimplified(text) {
  if (!CJK.test(text)) return false;
  const { tw } = converters();
  const p = protect(text);
  return tw(p) !== p;
}

// OpenCC twp 在本專案常選錯的詞，轉完再修正成台灣慣用說法。
const VOCAB_FIXES = [
  ["引數", "參數"],
  ["許可權", "權限"],
  ["繫結", "綁定"],
  ["例項", "實例"],
  ["全域性", "全域"],
  ["賬號", "帳號"],
  ["隻讀", "唯讀"],
  ["雲函式", "雲端函式"],
  ["輪迴覆", "輪回覆"],
  ["輪迴傳", "輪回傳"],
  ["提示片語裝", "提示詞組裝"],
  ["併合並", "並合併"],
  ["占點陣圖", "佔位圖"],
  ["佔點陣圖", "佔位圖"],
  ["釋出", "發布"],
  ["髮布", "發布"],
];
// 只用在新轉換的字串：既有字串裡這些詞可能被拿來比對（選項值、輸出格式），不批次改。
const SUGGEST_ONLY_FIXES = [
  ["自定義", "自訂"],
  ["賬戶", "帳戶"],
];
function fixVocab(text, list = VOCAB_FIXES) {
  let out = text;
  for (const [from, to] of list) out = out.split(from).join(to);
  return out;
}

// 建議寫法：台灣用詞（OpenCC 結果仍要人工看過）。
function suggest(text) {
  const { twp } = converters();
  return fixVocab(fixVocab(unprotect(twp(protect(text)))), SUGGEST_ONLY_FIXES);
}

function listFiles(args) {
  let files;
  if (args.length) {
    files = [];
    for (const a of args) {
      const abs = path.resolve(ROOT, a);
      if (!fs.existsSync(abs)) continue;
      if (fs.statSync(abs).isDirectory()) {
        walk(abs, files);
      } else files.push(abs);
    }
    files = files.map((f) => path.relative(ROOT, f).split(path.sep).join("/"));
  } else {
    let out = "";
    try {
      out = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "--", ...SCAN_DIRS, ...SCAN_FILES], {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
    } catch {
      const acc = [];
      for (const d of SCAN_DIRS) walk(path.join(ROOT, d), acc);
      out = acc.map((f) => path.relative(ROOT, f).split(path.sep).join("/")).join("\n");
    }
    files = out.split(/\r?\n/).filter(Boolean);
  }
  return files.filter((f) => EXTS.has(path.extname(f)) && (!LINE_EXTS.has(path.extname(f)) || LINE_SCOPE.test(f)) &&!GENERATED.has(f) && !f.includes("node_modules/") && fs.existsSync(path.join(ROOT, f)));
}
function walk(dir, acc) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
}

function scriptKind(file) {
  const ext = path.extname(file);
  if (ext === ".tsx") return ts.ScriptKind.TSX;
  if (ext === ".jsx") return ts.ScriptKind.JSX;
  if (ext === ".ts") return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}

// 回傳檔案內所有含簡體字的文字片段。
function scanSource(file, source) {
  // 先還原 \\uXXXX 再判斷，整檔只用跳脫字寫中文的也要掃到。
  const plain = source.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  if (!CJK.test(plain) || !hasSimplified(plain)) return [];
  if (LINE_EXTS.has(path.extname(file))) {
    // HTML／JSON 逐行看（內建遊戲頁、自訂 App 的 manifest）。
    return source.split(/\r?\n/).flatMap((text, i) =>
      hasSimplified(text) ? [{ file, line: i + 1, kind: "line", text: text.trim(), suggestion: suggest(text.trim()) }] : [],
    );
  }
  const lines = source.split(/\r?\n/);
  // 同一字面值內或上下 3 行內已有對應繁體寫法：是刻意簡繁並列（解析器別名、舊值遷移表），不算漏轉。
  const isPaired = (text, line, kind) => {
    // 正則或「|」分隔的關鍵詞串裡已有繁體寫法：是刻意簡繁並列的解析詞。
    if (kind === "regex" || text.includes("|")) {
      const { t2s } = converters();
      if (t2s(text) !== text) return true;
    }
    const near = lines.slice(Math.max(0, line - 3), line + 4).join("\n");
    const runs = text.match(/[\u3400-\u9fff]+/g) || [];
    return runs.every((run) => {
      if (!hasSimplified(run)) return true;
      const { tw } = converters();
      const trad = unprotect(tw(protect(run)));
      return text.includes(trad) || near.includes(trad);
    });
  };
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const hits = [];
  const push = (node, text, kind) => {
    if (!hasSimplified(text)) return;
    const start = node.getStart(sf);
    const { line } = sf.getLineAndCharacterOfPosition(start);
    hits.push({ file, line: line + 1, kind, text, suggestion: suggest(text), paired: isPaired(text, line, kind), start, end: node.getEnd() });
  };
  const visit = (node) => {
    switch (node.kind) {
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      case ts.SyntaxKind.TemplateHead:
      case ts.SyntaxKind.TemplateMiddle:
      case ts.SyntaxKind.TemplateTail:
        push(node, node.text, "string");
        break;
      case ts.SyntaxKind.RegularExpressionLiteral:
        push(node, node.getText(sf), "regex");
        break;
      case ts.SyntaxKind.JsxText:
        if (node.getText(sf).trim()) push(node, node.getText(sf).trim(), "jsx");
        break;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

// 已是繁體、但留著 OpenCC 誤譯詞（引數、許可權、繫結…）的字串。
// 會被比對的字串（case 標籤、物件鍵、===、includes 等的參數）只回報不自動改。
function scanVocab(file, source) {
  if (LINE_EXTS.has(path.extname(file))) return [];
  if (!VOCAB_FIXES.some(([from]) => source.includes(from))) return [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const out = [];
  const compared = (node) => {
    const parent = node.parent;
    if (!parent) return false;
    if (ts.isCaseClause(parent)) return true;
    if ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isMethodDeclaration(parent)) && parent.name === node) return true;
    if (ts.isElementAccessExpression(parent)) return true;
    if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(parent.operatorToken.kind)) return true;
    if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && /^(includes|startsWith|endsWith|indexOf|lastIndexOf|replace|replaceAll|split|has|get|match|test)$/.test(parent.expression.name.text)) return true;
    if (ts.isNewExpression(parent) && parent.expression.getText(sf) === "RegExp") return true;
    if (ts.isLiteralTypeNode(parent)) return true;
    if (ts.isArrayLiteralExpression(parent)) return "array";
    return false;
  };
  const visit = (node) => {
    let text = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text = node.text;
    else if (node.kind === ts.SyntaxKind.JsxText) text = node.getText(sf);
    if (text != null && fixVocab(text) !== text) {
      const target = ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.parent : node;
      const c = compared(target);
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      out.push({ file, line: line + 1, text, suggestion: fixVocab(text), compared: c === true, start: node.getStart(sf), end: node.getEnd() });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function loadAllowlist() {
  if (!fs.existsSync(ALLOWLIST_FILE)) return [];
  const raw = JSON.parse(fs.readFileSync(ALLOWLIST_FILE, "utf8"));
  return (raw.entries || []).map((e) => ({ ...e, _re: e.pattern ? new RegExp(e.pattern) : null }));
}
function allowed(hit, allow) {
  return allow.some((e) => {
    if (e.kind && e.kind !== hit.kind) return false;
    if (e.file && e.file !== hit.file && !(e.file.endsWith("/") && hit.file.startsWith(e.file))) return false;
    if (e.contains && !hit.text.includes(e.contains)) return false;
    if (e._re && !e._re.test(hit.text)) return false;
    return true;
  });
}

function scan({ paths = [] } = {}) {
  const allow = loadAllowlist().filter((e) => !e.vocab);
  const result = { hits: [], paired: [], allowed: [], elsewhere: [], files: 0 };
  for (const file of listFiles(paths)) {
    result.files += 1;
    const source = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const hit of scanSource(file, source)) {
      if (allowed(hit, allow)) result.allowed.push(hit);
      else if (hit.paired) result.paired.push(hit);
      else if (OWNED_ELSEWHERE.some((re) => re.test(file))) result.elsewhere.push(hit);
      else result.hits.push(hit);
    }
  }
  return result;
}

// 把指定檔案裡未登記、未並列的字串與 JSX 文字改成建議寫法（正則不自動改）。
// \uXXXX 形式的中文先還原成字再轉換。
function apply(paths) {
  const res = scan({ paths });
  const byFile = new Map();
  for (const h of res.hits) {
    if (h.kind === "regex") continue;
    if (!byFile.has(h.file)) byFile.set(h.file, []);
    byFile.get(h.file).push(h);
  }
  let changed = 0;
  for (const [file, hits] of byFile) {
    const abs = path.join(ROOT, file);
    let src = fs.readFileSync(abs, "utf8");
    if (LINE_EXTS.has(path.extname(file))) {
      const out = src.split(/(\r?\n)/).map((seg) => (hasSimplified(seg) ? suggest(seg) : seg)).join("");
      if (out !== src) { fs.writeFileSync(abs, out); changed += hits.length; }
      continue;
    }
    hits.sort((a, b) => b.start - a.start);
    for (const h of hits) {
      const raw = src.slice(h.start, h.end);
      const decoded = raw.replace(/\\u([0-9a-fA-F]{4})/g, (m, hex) => (CJK.test(String.fromCharCode(parseInt(hex, 16))) ? String.fromCharCode(parseInt(hex, 16)) : m));
      const next = suggest(decoded);
      if (next !== raw) { src = src.slice(0, h.start) + next + src.slice(h.end); changed += 1; }
    }
    fs.writeFileSync(abs, src);
  }
  return { changed, files: byFile.size };
}

function vocab({ paths = [], write = false } = {}) {
  const res = { safe: [], compared: [], allowed: [] };
  const allow = loadAllowlist().filter((e) => e.vocab);
  for (const file of listFiles(paths)) {
    if (OWNED_ELSEWHERE.some((re) => re.test(file)) || VOCAB_SKIP.has(file)) continue;
    const abs = path.join(ROOT, file);
    let src = fs.readFileSync(abs, "utf8");
    const hits = scanVocab(file, src).filter((h) => !(allowed(h, allow) && res.allowed.push(h)));
    for (const h of hits) (h.compared ? res.compared : res.safe).push(h);
    if (write) {
      const safe = hits.filter((h) => !h.compared).sort((a, b) => b.start - a.start);
      for (const h of safe) src = src.slice(0, h.start) + fixVocab(src.slice(h.start, h.end)) + src.slice(h.end);
      if (safe.length) fs.writeFileSync(abs, src);
    }
  }
  return res;
}

module.exports = { vocab, scanVocab, scan, scanSource, hasSimplified, suggest, fixVocab, VOCAB_FIXES, loadAllowlist, apply };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const paths = argv.filter((a) => !a.startsWith("--"));
  const t0 = Date.now();
  if (flags.has("--apply")) {
    if (!paths.length) { console.error("--apply 要指定檔案或資料夾"); process.exit(2); }
    const r = apply(paths);
    console.log(`已改 ${r.changed} 處（${r.files} 個檔案），請逐一檢查用詞`);
    process.exit(0);
  }
  if (flags.has("--vocab") || flags.has("--apply-vocab")) {
    const r = vocab({ paths, write: flags.has("--apply-vocab") });
    for (const h of r.compared) console.log(`[比對用，未改] ${h.file}:${h.line}  ${JSON.stringify(h.text.slice(0, 100))}`);
    if (!flags.has("--apply-vocab")) for (const h of r.safe) console.log(`${h.file}:${h.line}  ${JSON.stringify(h.text.slice(0, 100))}`);
    console.log(`誤譯詞：可改 ${r.safe.length} 處，比對用 ${r.compared.length} 處${flags.has("--apply-vocab") ? "（已改可改的部分）" : ""}`);
    process.exit(0);
  }
  const res = scan({ paths });
  if (flags.has("--json")) {
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
  } else {
    const show = (h) => `${h.file}:${h.line}  ${JSON.stringify(h.text.slice(0, 120))}\n    → ${JSON.stringify(h.suggestion.slice(0, 120))}`;
    for (const h of res.hits) console.log(show(h));
    if (flags.has("--elsewhere")) for (const h of res.elsewhere) console.log("[查手機] " + show(h));
    const files = new Set(res.hits.map((h) => h.file)).size;
    console.log(
      `\n簡體掃描：${res.files} 個檔案，${res.hits.length} 處命中（${files} 個檔案），簡繁並列 ${res.paired.length} 處，允許清單 ${res.allowed.length} 處，查手機另計 ${res.elsewhere.length} 處，${Date.now() - t0}ms`,
    );
  }
  if (flags.has("--check")) {
    const v = vocab({ paths });
    for (const h of v.safe) console.log(`[誤譯詞] ${h.file}:${h.line}  ${JSON.stringify(h.text.slice(0, 100))}\n    → ${JSON.stringify(h.suggestion.slice(0, 100))}`);
    if (res.hits.length || v.safe.length) {
      console.error("有新的簡體字串或 OpenCC 誤譯詞。改成台灣繁體，或確實需要保留時登記到 scripts/qa/simplified-allowlist.json 並寫原因。");
      process.exit(1);
    }
  }
}
