#!/usr/bin/env node
/* eslint-disable */
// 介面自動檢查：
//   偏心  字有字距又置中時，最後一個字後面會多出一格，看起來偏左。多出來的一半超過 0.5px 就要補 text-indent（同寬）；
//        會折行的補 padding-inline-start，每一行都算到。
//   玻璃  系統介面（設定、聊天、角色、資源庫、外觀、現實世界）的毛玻璃只能用共用變數，不能自己寫 blur()。
//   被吃掉  同一條規則裡 translate／scale／rotate 寫在 transform 前面，打包時會被整個刪掉（正式站才看得到：短線偏掉、按下去沒反應）。
//          transform 放前面，或改用別的寫法。
//   按鈕大小、返回鍵、彈窗  大小和留白只寫在 tokens.css 和 components.css，頁面不能再改。
//   粗細  系統介面的字重跟著使用者調的 --float-weight，不能自己寫數字。
//   重做元件  開關用 <Toggle>，有開關的一列用 <SettingRow>，不能自己再做一個。
//   折早  text-wrap（含多值）或 text-wrap-style 的 pretty 在 iPhone（WebKit）會整段重新分行，中文每一行都提早換行、右邊空一大截（2027-01-02 更新了什麼彈窗）。
//   擠排  有開關的那一列：連開關最多三顆，多的收進「⋯」；刪除不跟開關擺在一起（2027-01-01 世界書分組那排）。
//
//   node scripts/qa/ui-rules.cjs            印出每條還剩幾處
//   node scripts/qa/ui-rules.cjs --list     逐條列出（檔案:行 選擇器）
//   node scripts/qa/ui-rules.cjs --check    有允許清單以外的就以 1 結束
//   node scripts/qa/ui-rules.cjs --shrink   改掉舊的之後把清單收小；只會變少，多出來的不會寫進去
//
// 還沒改的舊寫法列在 scripts/qa/ui-rules-allowlist.json：規則 → 檔案 → 幾處。

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const LIST_FILE = path.join(__dirname, "ui-rules-allowlist.json");
const MAX_OFF = 0.5;
const GLASS_FILES = new Set(["settings", "home-glass", "system-dialog", "real-world", "character", "character-view", "chat-list", "chat-tabbar", "chat-info-art",
  "chat-sheets-art", "chat-sticker-art", "chat-message-menu", "night-desk", "auto-api", "account", "memory-api", "memory-rooms", "memory-settings"].map(name => `styles/${name}.css`).concat("components/desktop-customizer.css"));

const typeSizes = () => Object.fromEntries([...fs.readFileSync(path.join(ROOT, "styles", "tokens.css"), "utf8").matchAll(/--type-([a-z]+):\s*([\d.]+)px/g)].map(m => [m[1], Number(m[2])]));

/** 拆成一條一條：選擇器、自己那層的宣告（不含裡面再套的）、行號 */
function readRules(text) {
  const css = text.replace(/\/\*[\s\S]*?\*\/|url\("[^"]*"\)/g, c => c.replace(/[^\n]/g, " "));
  const stack = [{ selector: "", body: "", line: 1 }], out = [];
  let start = 0, line = 1;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\n") line++;
    if (c === "{") {
      const head = css.slice(start, i), selector = head.slice(Math.max(head.lastIndexOf(";"), -1) + 1).trim();
      stack.at(-1).body += head.slice(0, head.lastIndexOf(";") + 1);
      stack.push({ selector, body: "", line });
      start = i + 1;
    } else if (c === "}") {
      const rule = stack.pop();
      if (!stack.length) return out;
      rule.body += css.slice(start, i);
      out.push(rule);
      start = i + 1;
    }
  }
  return out;
}
const value = (body, name) => [...body.matchAll(new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+)`, "g"))].at(-1)?.[1].trim();

function offCenter({ body }, sizes) {
  if (!/(?:text-align|justify-content|place-items|place-content)\s*:\s*center/.test(body)) return false;
  const spacing = /^([\d.]+)(em|px)/.exec(value(body, "letter-spacing") ?? "");
  if (!spacing || ["text-indent", "padding-inline-start", "padding-left"].some(name => parseFloat((value(body, name) ?? "0").replace("calc(", "")) > 0)) return false;
  const font = value(body, "font-size") ?? value(body, "font") ?? "";
  const named = /--type-([a-z]+)/.exec(font), px = /([\d.]+)px/.exec(font);
  const size = named ? sizes[named[1]] ?? 13 : px ? Number(px[1]) : 13;
  return Number(spacing[1]) * (spacing[2] === "em" ? size : 1) / 2 > MAX_OFF;
}
const swallowed = ({ body }) => {
  const names = body.split(";").map(part => part.split(":")[0].trim()), last = names.lastIndexOf("transform");
  return last >= 0 && ["translate", "scale", "rotate"].some(name => names.includes(name) && names.lastIndexOf(name) < last);
};
const wrapsEarly = ({ body }) => ["text-wrap", "text-wrap-style"].some(name => /(?:^|\s)pretty(?![\w-])/.test(value(body, name) ?? ""));
const ownGlass = ({ body }) => { const v = value(body, "backdrop-filter"); return Boolean(v) && !/^(?:none|var\(--[\w-]+(?:\s*,.*)?\))(?:\s*!important)?$/s.test(v); };

/** 開關的同一層裡還有哪些按鈕。整列可按的那顆（flex-1）和文字按鈕不算 */
function crowdedRows(text) {
  const lines = text.split("\n"), indent = line => line.length - line.trimStart().length, out = [];
  lines.forEach((line, i) => {
    if (!/^\s*<(?:Toggle|HitToggle)\b/.test(line)) return;
    const depth = indent(line), side = step => { const got = []; for (let j = i + step; lines[j] !== undefined && (!lines[j].trim() || indent(lines[j]) >= depth); j += step) got.push(lines[j]); return step < 0 ? got.reverse() : got; };
    const near = [...side(-1), ...side(1)];
    if (near.length > 60) return;
    // 共用的「⋯」（RowMenu）也是一顆；開關後面還有按得到的就是沒放最後
    const count = list => list.join("\n").split(/<(?:button|RowMenu)\b/).slice(1);
    if (count(side(1)).length) out.push({ line: i + 1, selector: "開關後面還有按鈕，開關要放最後" });
    const buttons = count(near).filter(button => !/\bflex-1\b/.test(button.split("</button>")[0]));
    if (buttons.length > 2 || buttons.some(button => /<Trash2\b/.test(button.split("</button>")[0]))) out.push({ line: i + 1, selector: `開關旁邊 ${buttons.length} 顆` });
  });
  return out;
}

// 共用按鈕只有兩種高度（tokens.css 的 --btn-large、--btn-small）、一種字級（--text-button）。頁面可以換顏色、邊框、字體，不准改大小。通話畫面負責人驗收過，照它自己的
function resizedButton({ selector, body }) {
  const target = selector.replace(/:not\([^()]*\)/g, "");
  if (!/\.(?:ui-btn|settings-pill)(?![\w-])/.test(target) || /::(?:before|after)/.test(target) || /^\[data-call-art\]/.test(target.trim())) return false;
  const tall = ["min-height", "height"].map(name => value(body, name)).filter(Boolean), size = [value(body, "font-size"), value(body, "font")].filter(Boolean);
  return tall.some(v => !/^(?:auto|var\(--btn-(?:large|small)\))$/.test(v)) || size.some(v => !/--text-button\)|^inherit$/.test(v));
}
function resizedButtonClass(text) {
  return text.split("\n").flatMap((line, i) => [...line.matchAll(/(["'`])((?:(?!\1).)*\bui-btn\b(?:(?!\1).)*)\1/g)].filter(m => /(?:^|[\s!])(?:min-h-|h-\[?\d|p-[\d.]|py-|pt-|pb-|ts-\d|text-(?:xs|sm|base|lg)\b|text-\[(?:length|\d))/.test(m[2])).map(m => ({ line: i + 1, selector: m[2] })));
}

// 返回鍵：每個 App 用同一個 <BackIcon />（components/ui/back-icon.tsx），大小粗細只寫在 components.css；頁面自己放箭頭、自己改大小都算。查手機是對方的手機、棲所照自己的，不算
function ownBackIcon(text) {
  return [...text.matchAll(/<button\b(?:(?!<\/?button\b)[\s\S])*?<\/button>/g)].filter(m => /aria-label=(?:"返回|\{[^}]*"返回)/.test(m[0]) && !/返回線上/.test(m[0]) && /<(?:ChevronLeft|ArrowLeft)(?:Icon)?\b|<svg\b|<LineIcon\b|CHEVRON/.test(m[0]))
    .map(m => ({ line: text.slice(0, m.index).split("\n").length, selector: m[0].replace(/\s+/g, " ").slice(0, 80) }));
}
const resizedBack = ({ selector, body }) => /\.ui-back-icon/.test(selector.replace(/:not\([^()]*\)/g, "")) && /(?:^|[;\s])(?:width|height|stroke-width|transform|translate|scale|margin[\w-]*|top|left)\s*:/.test(body);

// 彈窗：留白、上下段距離、標題字級只寫在 tokens.css 的 --dialog-*、--text-dialog；頁面再改共用彈窗的這幾樣就算。通話畫面照它自己的
function resizedDialog({ selector, body }) {
  if (/data-call-art|\.call-/.test(selector)) return false;
  const parts = selector.split(/,(?![^(]*\))/), last = parts.some(one => /\.modal-(?:dialog|title|footer)(?:[:.\[][^\s>]*)?$/.test(one.trim().replace(/:not\([^()]*\)/g, "")));
  const title = parts.some(one => /\.modal-title(?![\w-])[^\s>]*$/.test(one.trim()));
  const space = ["padding", "gap"].map(name => value(body, name)).filter(Boolean), size = title ? [value(body, "font-size"), value(body, "font")].filter(Boolean) : [];
  return last && (space.some(v => !/^0$|var\(--dialog-/.test(v)) || size.some(v => !/--text-dialog\)|^inherit$/.test(v)));
}

// 已經有的元件不准重做：開關用 <Toggle>，有開關的一列用 <SettingRow>（components/ui/setting-row.tsx）
function remade(text) {
  const lines = text.split("\n"), indent = line => line.length - line.trimStart().length, out = [];
  lines.forEach((line, i) => {
    if (/\brole="switch"/.test(line)) out.push({ line: i + 1, selector: "自己做的開關，要用 Toggle" });
    if (!/<(?:div|label|button)\b[^>]*className=(?:"|\{`)menu-item\b/.test(line) || /flexDirection: "column"/.test(line)) return; // 直排的是一張卡，不是一列
    const end = lines.findIndex((next, j) => j > i && next.trim() && indent(next) <= indent(line));
    if (/<(?:Toggle|HitToggle)\b/.test(lines.slice(i, end < 0 ? undefined : end).join("\n"))) out.push({ line: i + 1, selector: "自己排的開關列，要用 SettingRow" });
  });
  return out;
}

// 粗細跟著使用者調的 --float-weight；系統畫面自己寫數字（400 以外）就不會跟著變
const ownWeight = ({ body }) => { const v = value(body, "font-weight") ?? value(body, "font")?.match(/^(\d{3})\s/)?.[1]; return /^\d/.test(v ?? "") && !/^400\b/.test(v); };

function scanText(text, file = "", sizes = typeSizes()) {
  const found = { 偏心: [], 玻璃: [], 被吃掉: [], 按鈕大小: [], 返回鍵: [], 彈窗: [], 粗細: [], 折早: [] };
  for (const rule of readRules(text)) {
    if (offCenter(rule, sizes)) found.偏心.push(rule);
    if (swallowed(rule)) found.被吃掉.push(rule);
    if (wrapsEarly(rule)) found.折早.push(rule);
    if (resizedButton(rule)) found.按鈕大小.push(rule);
    if (file !== "styles/components.css" && resizedDialog(rule)) found.彈窗.push(rule);
    if (file !== "styles/components.css" && resizedBack(rule)) found.返回鍵.push(rule);
    if (GLASS_FILES.has(file) && ownWeight(rule)) found.粗細.push(rule);
    if (GLASS_FILES.has(file) && ownGlass(rule)) found.玻璃.push(rule);
  }
  return found;
}
function files(dir, end = ".css") {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(`${dir}/${entry.name}`, end) : entry.name.endsWith(end) ? [`${dir}/${entry.name}`] : []);
}
function scanAll() {
  const out = { 偏心: {}, 玻璃: {}, 被吃掉: {}, 擠排: {}, 按鈕大小: {}, 返回鍵: {}, 彈窗: {}, 粗細: {}, 重做元件: {}, 折早: {} }, sizes = typeSizes();
  for (const file of files("components", ".tsx").sort()) { const text = fs.readFileSync(path.join(ROOT, file), "utf8"), hits = crowdedRows(text), resized = resizedButtonClass(text); if (hits.length) out.擠排[file] = hits; if (resized.length) out.按鈕大小[file] = resized; const back = /checkphone|dwelling|components\/ui\/back-icon/.test(file) ? [] : ownBackIcon(text); if (back.length) out.返回鍵[file] = back; const again = file.startsWith("components/ui/") ? [] : remade(text); if (again.length) out.重做元件[file] = again; }
  for (const file of ["styles", "components", "app"].flatMap(dir => files(dir)).sort())
    for (const [rule, hits] of Object.entries(scanText(fs.readFileSync(path.join(ROOT, file), "utf8"), file, sizes))) if (hits.length) out[rule][file] = hits;
  return out;
}
/** 比清單多的（新加的）、比清單少的（改掉了，清單要收小） */
function compare(now, allowed) {
  const more = [], less = [];
  for (const rule of Object.keys(now)) for (const file of new Set([...Object.keys(now[rule]), ...Object.keys(allowed[rule] ?? {})])) {
    const a = now[rule][file]?.length ?? 0, b = allowed[rule]?.[file] ?? 0;
    if (a > b) more.push(`${rule} ${file}：多了 ${a - b} 處（${now[rule][file].map(hit => `第 ${hit.line} 行 ${hit.selector.slice(0, 60)}`).join("；")}）`);
    if (a < b) less.push(`${rule} ${file}：剩 ${a}`);
  }
  return { more, less };
}
module.exports = { crowdedRows, resizedButtonClass, ownBackIcon, remade, scanText, scanAll, compare, LIST_FILE };

if (require.main === module) {
  const mode = process.argv[2] ?? "", now = scanAll();
  const allowed = fs.existsSync(LIST_FILE) ? JSON.parse(fs.readFileSync(LIST_FILE, "utf8")) : null;
  if (mode === "--list") for (const [rule, byFile] of Object.entries(now)) for (const [file, hits] of Object.entries(byFile)) for (const hit of hits) console.log(`${rule} ${file}:${hit.line} ${hit.selector.replace(/\s+/g, " ").slice(0, 120)}`);
  else if (mode === "--shrink") {
    const next = Object.fromEntries(Object.entries(now).map(([rule, byFile]) => [rule, Object.fromEntries(Object.entries(byFile)
      .map(([file, hits]) => [file, allowed ? Math.min(hits.length, allowed[rule]?.[file] ?? 0) : hits.length]).filter(([, n]) => n))]));
    fs.writeFileSync(LIST_FILE, `${JSON.stringify(next, null, 2)}\n`);
  } else {
    const { more, less } = compare(now, allowed ?? {});
    for (const [rule, byFile] of Object.entries(now)) console.log(`${rule}：還沒改的 ${Object.values(byFile).flat().length} 處`);
    if (mode === "--check" && more.length) { console.log(more.join("\n")); process.exitCode = 1; }
    if (less.length) console.log(`清單可以用 --shrink 收小：${less.join("、")}`);
  }
}
