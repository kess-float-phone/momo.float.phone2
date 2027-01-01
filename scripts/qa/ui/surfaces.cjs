// 畫面總表：從程式碼自己找出每個 App 的頁面、彈窗、面板、選單，對照驗收真的看過哪些（surfaces.json），列出沒看過的。
//   node scripts/qa/ui/surfaces.cjs            寫出 docs/qa/ui-coverage.md
//   node scripts/qa/ui/surfaces.cjs --check    新的 App、頁面、彈窗沒有驗收案例就不過（PR 會跑）
//   node scripts/qa/ui/ui-audit.cjs 跑完全部之後加 --record，把看過的畫面記進 surfaces.json
const fs = require("node:fs"), path = require("node:path"), ts = require("typescript");
const { APPS, SETS, EXTRA } = require("./pages.cjs"), { reachable } = require("./ui-audit.cjs");
const ROOT = path.join(__dirname, "../../.."), FILE = path.join(__dirname, "surfaces.json"), DOC = path.join(ROOT, "docs/qa/ui-coverage.md");
/** 算一個畫面的元件；ModalVars 只傳顏色，Dialog、Sheet 結尾的都是包好的彈窗 */
const SURFACE = /^(PageShell|RowMenu|(?!ModalVars)Modal\w*|\w*Dialog|\w*Sheet)$/;
/** 負責人指定不改、不驗收的地方：棲所、通話、輸入框、語音條 */
const OFF_LIMITS = [/^components\/dwelling/, /call/i, /voice-bubble|chat-input|keyboard/];
/** 功能關著、畫面上沒有入口的（lib/feature-flags.ts）。打開功能時從這裡拿掉，就會要求補驗收 */
const CLOSED = /^components\/.*note-wall/;
/** 不是畫面：沒有入口的占位、在別的 App 裡看得到的 */
const PLACEHOLDER = { vnplay: "漫卷播放由漫卷開", vnchapters: "章節由漫卷開", group_chat: "聊天的群聊分頁" };

const chinese = t => /[\u4e00-\u9fff]/.test(t);
/** 標題裡有中文就只認中文的（英文的多半是樣式名稱、狀態代號），寫在程式裡的條件代號不算 */
const tidy = titles => { const own = [...new Set(titles)], han = own.filter(chinese); return han.length ? han : own; };
/** 標題整個是資料（那一組的名字）的，認裡面固定的字 */
const INSIDE = { "components/settings/worldbook-manager.tsx｜BottomSheet": ["重新命名", "改名"] };

const words = node => { const out = []; const walk = n => { if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n)) { const t = n.text.trim(); if (/[\p{L}]{2}/u.test(t)) out.push(t); } n.forEachChild(walk); }; if (node) walk(node); return out; };
/** 一個檔案裡有哪些畫面：用了哪個元件、標題寫什麼 */
function inFile(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), out = [];
  const attr = (el, key) => el.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText() === key)?.initializer;
  const heading = root => { let got = []; const find = k => { if (got.length) return; if (ts.isJsxElement(k) && /^(h[1-4]|strong|ModalHeader)$/.test(k.openingElement.tagName.getText())) { got = words(k); return; } k.forEachChild(find); }; find(root); return got; };
  const when = n => { const got = []; for (const k of ["open", "visible", "show", "isOpen"]) { const v = attr(n, k); if (v) got.push(...v.getText().match(/[A-Za-z]\w*/g) ?? []); } for (let p = n.parent, d = 0; p && d < 12; p = p.parent, d++) { if (ts.isBinaryExpression(p)) got.push(...p.left.getText().slice(0, 200).match(/[A-Za-z]\w*/g) ?? []); else if (ts.isConditionalExpression(p)) got.push(...p.condition.getText().slice(0, 200).match(/[A-Za-z]\w*/g) ?? []); else if (ts.isIfStatement(p)) got.push(...p.expression.getText().slice(0, 200).match(/[A-Za-z]\w*/g) ?? []); if (ts.isBlock(p) && d > 6) break; } return [...new Set(got.map(x => x.toLowerCase()))]; };
  const walk = n => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(), dialog = words(attr(n, "role")).includes("dialog");
      // 沒標 role 的自製彈層：樣式名稱結尾是 overlay、drawer、modal、popover 的
      const layer = !dialog && /^[a-z]/.test(tag) && words(attr(n, "className")).flatMap(t => t.split(/\s+/)).find(t => /^[a-z]+-[\w-]*(overlay|drawer|modal|popover)$/.test(t) && !/^modal-|toast/.test(t));
      if (layer && !/role=\{?["']dialog/.test(n.parent.getText()) && !/<\w*(Dialog|Sheet)\b/.test(n.parent.getText())) { let up = n.parent.parent, inner = false; for (; up; up = up.parent) if (ts.isJsxElement(up) && /-(overlay|drawer|modal|popover)\b|role=["']dialog/.test(up.openingElement.getText())) inner = true;
        if (!inner) { const head = heading(n.parent), text = words(n.parent).filter(chinese).slice(0, 2); out.push({ tag: "彈層", titles: tidy(head.length ? head : text.length ? text : [`.${layer}`]), when: when(n) }); } }
      if (SURFACE.test(tag) || dialog) {
        let titles = ["title", "aria-label", "label", "name", "heading"].flatMap(key => words(attr(n, key)));
        if (!titles.length && ts.isJsxOpeningElement(n)) titles = heading(n.parent);
        if (tag === "RowMenu") titles = [...new Set(words(attr(n, "items")))]; // 選單的標題是那一列的名字，認裡面有哪些事可以做
        // 標題是變數的：改認它的樣式名稱
        if (!titles.length) titles = words(n.parent).filter(chinese).slice(0, 2);
        if (!titles.length) titles = words(attr(n, "className")).flatMap(t => t.split(/\s+/)).filter(t => /^[a-z][\w]*-[\w-]+$/.test(t) && !/^(flex|min|max|items|justify|gap|text|ts|p[xytblr]?|m[xytblr]?|modal|page|is|has|w|h)-/.test(t)).slice(0, 1).map(t => `.${t}`);
        if (!titles.length) titles = words(n.parent).filter(t => !/^[\x00-\x7f]*$/.test(t)).slice(0, 2);
        if (!titles.length) titles = INSIDE[`${file}｜${tag}`] ?? [];
        if (!titles.length && dialog) return n.forEachChild(walk); // 外框元件，標題由用它的地方給，那邊會算
        out.push({ tag: dialog && !SURFACE.test(tag) ? "dialog" : tag, titles: tidy(titles), when: when(n) });
      }
    }
    n.forEachChild(walk);
  };
  walk(source);
  // 哪幾顆按鈕會打開它：畫面出不出現看哪個狀態（open={x}、x && …），再找按下去會改那個狀態的按鈕叫什麼
  const acts = new Map(), calls = n => [...n.getText().matchAll(/\bset([A-Z]\w*)\s*\(/g)].map(m => m[1].toLowerCase());
  const fns = n => { if ((ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name && /=>|function/.test(n.getText())) { const set = calls(n); if (set.length && n.getText().length < 6000) acts.set(n.name.getText(), set); } n.forEachChild(fns); }; fns(source);
  const opens = [], press = n => { if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) for (const key of ["onClick", "onPress", "onSelect", "onPointerUp"]) { const does = attr(n, key)?.getText(); if (!does) continue;
    const sets = [...[...does.matchAll(/\bset([A-Z]\w*)\s*\(/g)].map(m => m[1].toLowerCase()), ...[...does.matchAll(/\b([a-z]\w*)\b/g)].flatMap(m => acts.get(m[1]) ?? [])], named = ["aria-label", "title", "label", "name"].flatMap(k => words(attr(n, k))).filter(chinese), text = named.length ? named : ts.isJsxOpeningElement(n) ? words(n.parent).filter(chinese).slice(0, 3) : []; opens.push({ sets, text }); }
    if (ts.isObjectLiteralExpression(n)) { const of = key => n.properties.find(p => p.name?.getText() === key), does = of("onClick") ?? of("onSelect") ?? of("run"), said = of("label") ?? of("title"); if (does && said) opens.push({ sets: [...calls(does), ...[...does.getText().matchAll(/\b([a-z]\w*)\b/g)].flatMap(m => acts.get(m[1]) ?? [])], text: words(said).filter(chinese) }); }
    n.forEachChild(press); }; press(source);
  for (const x of out) x.by = [...new Set(opens.filter(o => o.sets.some(v => x.when.includes(v))).flatMap(o => o.text))];
  return out;
}
function list() {
  const all = new Map(), wrappers = new Set(require("node:child_process").execFileSync("git", ["grep", "-hoE", "(function|const) [A-Z][A-Za-z]*(Dialog|Sheet|Modal)\\b", "--", "components/**/*.tsx", "components/*.tsx", ":!components/ui"], { cwd: ROOT, encoding: "utf8" }).split("\n").map(x => x.split(" ")[1]));
  const owned = new Set(); // 桌面那一份放最後：其他 App 都走不到的檔案（桌面、浮層、公告、來電）全算它的，才不會有漏掉的
  for (const [app, { entry, all: root, rest }] of Object.entries(APPS).sort((a, b) => Boolean(a[1].rest) - Boolean(b[1].rest))) { if (app === "gallery") continue;
    for (const file of reachable(root ?? entry)) { if (rest && owned.has(file)) continue; if (!rest) owned.add(file); if (!/^components\/.*\.tsx$/.test(file) || /^components\/(ui|dev)\//.test(file)) continue;
      const n = new Map(); for (const { tag, titles, by } of inFile(file)) { if (!titles.length && wrappers.has(tag)) continue; // 包好的彈窗，在它自己的檔案裡算過了
         const base = `${file}｜${tag}｜${titles.join("／") || "沒有固定標題"}`, k = n.get(base) ?? 0; n.set(base, k + 1); const id = k ? `${base}（第 ${k + 1} 個）` : base; const item = all.get(id) ?? { id, file, tag, titles, by, apps: [] }; item.apps.push(app); all.set(id, item); } } }
  return [...all.values()];
}
/** 這個畫面有沒有在某一頁驗收裡出現過。seen＝那一頁的標題、彈窗裡的字、樣式名稱（in-page.js 的 surfaces） */
// 小元件在裝扮裡也畫得出來，但真的能點是在桌面
const shows = (item, { app, seen }) => (item.apps.includes(app) || app === "home" && item.file.startsWith("components/widgets/")) && item.titles.filter(t => { const list = t[0] === "." ? seen.classes : item.tag === "PageShell" ? seen.pages : seen.dialogs; return t[0] === "." ? list.includes(t.slice(1)) : list.some(x => x.includes(t)); }).length >= (item.tag === "RowMenu" ? Math.min(2, item.titles.length) : 1) && item.titles.length > 0;
const off = item => CLOSED.test(item.file) || OFF_LIMITS.some(re => re.test(item.file));
const load = () => JSON.parse(fs.readFileSync(FILE, "utf8"));

/** 跑完全部驗收後記下來：每個畫面是哪一條路徑看到的。這次沒走到那條路徑的沿用上次的（可以只跑新加的幾條） */
function record(rows) {
  const old = fs.existsSync(FILE) ? load() : { seen: {}, missing: [] }, ran = new Set(rows.map(r => [r.app, r.set, r.path].filter(Boolean).join("/"))), items = list(), seen = {}, used = new Set(), same = (item, r) => `${r.app}/${r.set}/${r.path}｜${item.tag}｜${item.titles}`;
  // 同一個 App 裡好幾個畫面同標題（「確認刪除？」）：一條路徑只能抵一個，不能打開一次就全部算看過
  for (const item of items) { const row = rows.find(r => !r.error && r.seen && !used.has(same(item, r)) && shows(item, r)); if (row) used.add(same(item, row)); if (row) seen[item.id] = [row.app, row.set, row.path].filter(Boolean).join("/"); else if (old.seen[item.id] && !ran.has(old.seen[item.id])) seen[item.id] = old.seen[item.id]; }
  const missing = items.filter(item => !seen[item.id] && !off(item)).map(item => item.id);
  fs.writeFileSync(FILE, JSON.stringify({ seen, missing }, null, 1) + "\n");
}
/** 新的 App、頁面、彈窗：要嘛有驗收案例看得到，要嘛不准合併。「還沒看過」的清單只能變短 */
function check({ seen, missing } = load(), { ICONS } = appIds()) {
  const bad = [], known = new Set([...Object.keys(seen), ...missing]);
  for (const id of ICONS) if (!APPS[id] && !PLACEHOLDER[id] && id !== "dwelling") bad.push(`App「${id}」沒有驗收案例：在 scripts/qa/ui/pages.cjs 補它的入口和要走到的畫面`);
  for (const item of list()) if (!known.has(item.id) && !off(item)) bad.push(`新的畫面沒有驗收案例：${item.id}。在 pages.cjs 補一條走得到它的路徑，再跑 npm run check:ui -- --app ${item.apps[0]} --record`);
  for (const [id, where] of Object.entries(seen)) { const [app, ...rest] = where.split("/"); if (!APPS[app]) bad.push(`${id} 記的驗收路徑不在了：${where}`); else if (!paths(app).includes(rest.join("/"))) bad.push(`${id} 記的驗收路徑從 pages.cjs 拿掉了：${where}`); }
  return bad;
}
const paths = app => [...APPS[app].paths, ...Object.keys(SETS).flatMap(set => [...SETS[set], ...(EXTRA[set]?.[app] ?? [])].map(p => [set, p].filter(Boolean).join("/")))];
const appIds = () => { const text = fs.readFileSync(path.join(ROOT, "lib/desktop-config.ts"), "utf8"); return { ICONS: [...new Set([...text.slice(text.indexOf("chat: { id")).matchAll(/\bid: "([a-z_]+)",\s*label: "([^"]+)"/g)].map(m => m[1]))], LABEL: Object.fromEntries([...text.matchAll(/\bid: "([a-z_]+)",\s*label: "([^"]+)"/g)].map(m => [m[1], JSON.parse(`"${m[2]}"`)])) }; };
/** 給人看的覆蓋清單：已驗收＝每個找得到的畫面都量過；部分＝還有沒看過的；照實列，不算通過 */
function doc() {
  const { ICONS, LABEL } = appIds(), { seen } = load(), items = list(), out = [], rows = { full: [], part: [], none: [], off: [] };
  for (const id of ICONS) { if (id === "dwelling" || PLACEHOLDER[id]) { rows.off.push(`- ${LABEL[id]}：${PLACEHOLDER[id] ?? "負責人指定不改，不量"}`); continue; }
    const mine = items.filter(x => x.apps[0] === id || x.apps.includes(id) && x.apps.length === 1), open = mine.filter(x => !off(x)), yes = open.filter(x => seen[x.id]), no = open.filter(x => !seen[x.id]), cases = APPS[id] ? paths(id).length : 0;
    const line = `${LABEL[id]}：走 ${cases} 個畫面，頁面和彈窗 ${yes.length}/${open.length}`;
    if (!cases) rows.none.push(`- ${line}`); else if (!no.length) rows.full.push(`- ${line}`); else rows.part.push(`- ${line}\n${no.map(x => `  - 沒看過：${x.titles.slice(0, 3).join("／") || x.tag}（${path.basename(x.file)}）`).join("\n")}`); }
  for (const x of items.filter(off)) rows.off.push(`- ${x.titles.join("／") || x.tag}（${path.basename(x.file)}）${CLOSED.test(x.file) ? "：功能關著，沒有入口" : ""}`);
  out.push("# 介面驗收覆蓋清單", "", "由 `node scripts/qa/ui/surfaces.cjs` 從程式碼和最近一次完整驗收產生，不要手改。每個畫面都量 390、320 寬的淺色和深色。「已驗收」指找得到的頁面和彈窗都量過，不包含真機。", "", "## 已驗收", ...rows.full, "", "## 部分驗收", ...rows.part, "", "## 未驗收", ...(rows.none.length ? rows.none : ["- 沒有整個沒驗收的 App"]), "", "## 禁改、不量", ...rows.off, "- 鍵盤、輸入列、語音條、通話畫面：負責人驗收過，不改", "");
  return out.join("\n");
}
module.exports = { list, record, check, doc, shows, appIds };
if (require.main === module) {
  if (process.argv.includes("--check")) { const bad = check(); console.log(bad.length ? bad.join("\n") : `畫面總表：${list().length} 個都對得上，還沒看過的 ${load().missing.length} 個`); process.exit(bad.length ? 1 : 0); }
  fs.writeFileSync(DOC, doc()); console.log(`寫好 ${path.relative(ROOT, DOC)}`);
}
